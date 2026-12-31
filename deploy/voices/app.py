"""HTTP front of the voices service (route B). No torch import here: the converter is an `engine`
object (engine.py in production, a fake in the tests).

Contract (packages/api/src/clip/studio/selfhosted.ts):
  GET    /health                      no auth
  GET    /health?deep=1               token; library versions, converter checkpoint, piper reachability
  PUT    /v1/reference/<sha256>       body = raw recording; the body must hash to <sha256>
  DELETE /v1/reference/<sha256>       404 when unknown
  POST   /v1/speak                    JSON {text, lang, reference, voice} -> audio/wav
All but the plain /health need `Authorization: Bearer <VOICES_SERVICE_TOKEN>`. A caller may send
`X-Request-Timeout-Ms` (its own deadline): the queue wait is then cut to half of it, so a busy
service answers 503 queue_timeout before the caller gives up.

The service never logs text, audio or hashes: the access log line is "METHOD ROUTE STATUS", plus the short error code on a failure.
"""
import hashlib
import hmac
import json
import os
import re
import subprocess
import tempfile
import threading
import urllib.error
import urllib.parse
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HASH = re.compile(r"^[a-f0-9]{64}$")
VOICES = ("amir", "ganji")
LANGS = ("fa",)  # only Persian base voices are bundled; "en" is refused (see README)
SEGMENT_SECONDS = 15
# OpenVoice's spectrogram_torch reflect-pads each piece by (n_fft - hop) / 2 = 384 samples at
# 22.05 kHz, which fails on a piece of 384 samples (about 17 ms) or less. ffmpeg's segmenter can
# leave such a tail (a 30.01 s recording gives 15 s, 15 s and 10 ms), so a tail shorter than this
# is joined to the piece before it, and a recording that is shorter than MIN_PIECE_SECONDS in
# total is bad_audio.
MIN_TAIL_SECONDS = 1.0
MIN_PIECE_SECONDS = 0.1


class BadAudio(Exception):
    pass


class Busy(Exception):
    def __init__(self, status):
        super().__init__(status)
        self.status = status


class Config:
    def __init__(self, env=None):
        env = os.environ if env is None else env
        self.token = (env.get("VOICES_SERVICE_TOKEN") or "").strip()
        self.piper_url = (env.get("PIPER_SERVICE_URL") or "http://piper:3500").rstrip("/")
        self.piper_token = (env.get("PIPER_SERVICE_TOKEN") or "").strip()
        self.ref_dir = env.get("VOICES_REF_DIR") or "/tmp/refs"
        self.port = int(env.get("VOICES_PORT") or 3400)
        self.max_concurrent = max(1, int(env.get("VOICES_MAX_CONCURRENT") or 1))
        self.max_queue = max(0, int(env.get("VOICES_MAX_QUEUE") or 4))
        self.threads = int(env.get("VOICES_THREADS") or 0)
        self.max_reference_bytes = int(env.get("VOICES_MAX_REFERENCE_MB") or 100) * 1024 * 1024
        self.max_text_chars = int(env.get("VOICES_MAX_TEXT_CHARS") or 6000)
        # Must stay below the api's clipTools.studioVoices.selfhosted.timeoutSec (default 120 s);
        # callers that send X-Request-Timeout-Ms get at most half of their deadline.
        self.queue_timeout_s = float(env.get("VOICES_QUEUE_TIMEOUT_S") or 60)
        self.health_timeout_s = float(env.get("VOICES_HEALTH_TIMEOUT_S") or 3)
        self.piper_timeout_s = float(env.get("VOICES_PIPER_TIMEOUT_S") or 120)
        self.ffmpeg_timeout_s = float(env.get("VOICES_FFMPEG_TIMEOUT_S") or 300)
        self.socket_timeout_s = float(env.get("VOICES_SOCKET_TIMEOUT_S") or 30)


class Limiter:
    """`max_concurrent` jobs run, up to `max_queue` more wait; beyond that: 429. A job that waits
    longer than `timeout_s` gets 503."""

    def __init__(self, max_concurrent, max_queue, timeout_s):
        self._slots = threading.BoundedSemaphore(max_concurrent)
        self._lock = threading.Lock()
        self._max_waiting = max_queue
        self._waiting = 0
        self._timeout = timeout_s

    def __call__(self, timeout_s=None):
        """A slot with its own wait (shorter than the default when the caller has a deadline)."""
        return _Slot(self, self._timeout if timeout_s is None else min(self._timeout, timeout_s))

    def acquire(self, timeout_s):
        if self._slots.acquire(blocking=False):
            return
        with self._lock:
            if self._waiting >= self._max_waiting:
                raise Busy(429)
            self._waiting += 1
        try:
            if not self._slots.acquire(timeout=timeout_s):
                raise Busy(503)
        finally:
            with self._lock:
                self._waiting -= 1

    def release(self):
        self._slots.release()

    def __enter__(self):
        self.acquire(self._timeout)
        return self

    def __exit__(self, *_):
        self.release()


class _Slot:
    def __init__(self, limiter, timeout_s):
        self._limiter = limiter
        self._timeout = timeout_s

    def __enter__(self):
        self._limiter.acquire(self._timeout)
        return self

    def __exit__(self, *_):
        self._limiter.release()


def queue_wait_for(config, header):
    """Seconds a request may wait for a slot: half of the caller's deadline, at most the default."""
    try:
        deadline_s = int(header) / 1000 if header is not None and str(header).isdigit() else None
    except ValueError:
        deadline_s = None
    if not deadline_s:
        return config.queue_timeout_s
    return max(0.5, min(config.queue_timeout_s, deadline_s / 2))


def _wav_frames(path):
    """(frames, rate) of a PCM wav piece, or None when it cannot be read as one."""
    try:
        with wave.open(path, "rb") as handle:
            return handle.getnframes(), handle.getframerate()
    except (wave.Error, EOFError, OSError):
        return None


def _join_wavs(first, second):
    """Appends `second` to `first` (same format, as ffmpeg's segmenter writes them) and removes it."""
    with wave.open(first, "rb") as a, wave.open(second, "rb") as b:
        params = a.getparams()
        frames = a.readframes(a.getnframes()) + b.readframes(b.getnframes())
    joined = f"{first}.join"
    with wave.open(joined, "wb") as out:
        out.setparams(params)
        out.writeframes(frames)
    os.replace(joined, first)
    os.remove(second)


def merge_short_tail(pieces, min_tail_s=MIN_TAIL_SECONDS, min_piece_s=MIN_PIECE_SECONDS):
    """Joins a last piece shorter than `min_tail_s` to the one before it. A single piece shorter
    than `min_piece_s` is bad_audio (too short to embed). Pieces that are not readable wavs (the
    tests' empty fakes) are left as they are."""
    if len(pieces) >= 2:
        last, before = _wav_frames(pieces[-1]), _wav_frames(pieces[-2])
        if last and before and last[1] and last[0] < min_tail_s * last[1]:
            _join_wavs(pieces[-2], pieces[-1])
            pieces = pieces[:-1]
    if len(pieces) == 1:
        only = _wav_frames(pieces[0])
        if only and only[1] and only[0] < min_piece_s * only[1]:
            raise BadAudio()
    return pieces


def split_segments(path, folder, run=subprocess.run, timeout=300):
    """15 s mono 22.05 kHz wav pieces of any audio file, by argv (never a shell); a tail shorter
    than MIN_TAIL_SECONDS is joined to the piece before it (see merge_short_tail)."""
    os.makedirs(folder, exist_ok=True)
    try:
        run(
            ["ffmpeg", "-nostdin", "-v", "error", "-i", path, "-ac", "1", "-ar", "22050",
             "-f", "segment", "-segment_time", str(SEGMENT_SECONDS), os.path.join(folder, "%03d.wav")],
            check=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=timeout,
        )
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as error:
        raise BadAudio() from error
    pieces = sorted(os.path.join(folder, name) for name in os.listdir(folder))
    if not pieces:
        raise BadAudio()
    try:
        return merge_short_tail(pieces)
    except (wave.Error, EOFError, OSError) as error:
        raise BadAudio() from error


def _finite_seconds(text):
    """Largest positive finite number among the lines of ffprobe output ("N/A", "inf", "" are skipped)."""
    best = 0.0
    for line in text.splitlines():
        for part in line.split(","):
            try:
                value = float(part.strip())
            except ValueError:
                continue
            if value == value and value != float("inf") and value > best:
                best = value
    return best


def _decoded_seconds(path, run, timeout):
    """Length found by decoding the whole file: the last `out_time=HH:MM:SS.ffffff` of ffmpeg -progress."""
    out = run(
        ["ffmpeg", "-nostdin", "-v", "error", "-nostats", "-progress", "pipe:1", "-i", path, "-vn", "-f", "null", "-"],
        check=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=timeout,
    ).stdout.decode(errors="replace")
    seconds = 0.0
    for line in out.splitlines():
        match = re.fullmatch(r"out_time=(\d+):(\d\d):(\d\d(?:\.\d+)?)", line.strip())
        if match:
            hours, minutes, secs = match.groups()
            seconds = int(hours) * 3600 + int(minutes) * 60 + float(secs)
    return seconds


def probe_seconds(path, run=subprocess.run, timeout=60):
    """Length in seconds. Browser recordings (MediaRecorder webm/opus) and some streamed mp3/m4a carry
    no container duration: ffprobe prints "N/A", which used to be rejected as bad_audio. Then the
    stream duration is tried, then a full decode."""
    try:
        out = run(
            # No -nostdin: that is an ffmpeg option; ffprobe rejects it and exits 1, which made every
            # recording bad_audio (0.40.53 to 0.40.63). stdin is closed by DEVNULL instead.
            ["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=duration", "-of", "csv=p=0", path],
            check=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=timeout,
        ).stdout
        seconds = _finite_seconds(out.decode(errors="replace"))
        if not seconds > 0:
            seconds = _decoded_seconds(path, run, max(timeout, 300))
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError, ValueError) as error:
        raise BadAudio() from error
    if not seconds > 0:
        raise BadAudio()
    return seconds


def call_piper(config, text, voice):
    """Base Persian speech from the piper container, over HTTP only."""
    request = urllib.request.Request(
        f"{config.piper_url}/v1/speak",
        data=json.dumps({"text": text, "voice": voice}).encode(),
        method="POST",
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {config.piper_token}"},
    )
    with urllib.request.urlopen(request, timeout=config.piper_timeout_s) as response:  # noqa: S310 (fixed internal URL)
        body = response.read(64 * 1024 * 1024 + 1)
    if not body or len(body) > 64 * 1024 * 1024:
        raise ValueError("bad piper response")
    return body


def check_piper(config):
    """Whether the piper service answers its /health (no token there), with the voices it lists."""
    try:
        with urllib.request.urlopen(f"{config.piper_url}/health", timeout=config.health_timeout_s) as response:  # noqa: S310
            body = json.loads(response.read(64 * 1024) or b"{}")
        voices = body.get("voices") if isinstance(body, dict) else None
        result = {"reachable": response.status == 200}
        if isinstance(voices, list):
            result["voices"] = [v for v in voices if isinstance(v, str) and re.fullmatch(r"[a-z_]{1,30}", v)]
        return result
    except (urllib.error.URLError, OSError, ValueError):
        return {"reachable": False}


class VoicesApp:
    def __init__(self, config, engine, piper=call_piper, probe=probe_seconds, piper_health=check_piper):
        self.config = config
        self.engine = engine
        self.piper = piper
        self.probe = probe
        self.piper_health = piper_health
        self.limiter = Limiter(config.max_concurrent, config.max_queue, config.queue_timeout_s)
        os.makedirs(config.ref_dir, exist_ok=True)

    def authorized(self, header):
        if not self.config.token or not header:
            return False
        expected = f"Bearer {self.config.token}".encode()
        return hmac.compare_digest(header.encode("utf-8", "replace"), expected)

    def ref_path(self, sha):
        return os.path.join(self.config.ref_dir, f"{sha}.pth")

    def deep_health(self):
        """Library versions, whether the converter checkpoint loaded, and piper reachability.
        Versions only, never paths, text or audio."""
        info = getattr(self.engine, "info", None)
        try:
            engine = info() if callable(info) else {}
        except Exception:  # noqa: BLE001 a broken engine is reported, not raised
            engine = {"checkpoint": False}
        piper = self.piper_health(self.config)
        ok = bool(engine.get("checkpoint")) and bool(piper.get("reachable"))
        return 200, {"ok": ok, "engine": engine, "piper": piper, "voices": list(VOICES)}

    def put_reference(self, sha, body, wait_s=None):
        if hashlib.sha256(body).hexdigest() != sha:
            return 400, {"error": {"code": "hash_mismatch"}}
        with self.limiter(wait_s):
            with tempfile.TemporaryDirectory(prefix="ref-") as tmp:
                source = os.path.join(tmp, "in.bin")
                with open(source, "wb") as handle:
                    handle.write(body)
                seconds = self.probe(source)
                embedding = self.engine.embed(source, os.path.join(tmp, "seg"))
                final = self.ref_path(sha)
                partial = f"{final}.{os.getpid()}.{threading.get_ident()}.tmp"
                self.engine.save(embedding, partial)
                os.replace(partial, final)
        return 200, {"sha256": sha, "seconds": round(seconds, 2)}

    def delete_reference(self, sha):
        try:
            os.remove(self.ref_path(sha))
        except FileNotFoundError:
            return 404, {"error": {"code": "not_found"}}
        return 200, {"ok": True}

    def speak(self, payload, wait_s=None):
        text, lang = payload.get("text"), payload.get("lang")
        reference, voice = payload.get("reference"), payload.get("voice")
        if not isinstance(text, str) or not text.strip() or len(text) > self.config.max_text_chars:
            return 400, {"error": {"code": "bad_text"}}
        if lang not in LANGS:
            return 422, {"error": {"code": "unsupported_lang"}}
        if voice not in VOICES:
            return 400, {"error": {"code": "bad_voice"}}
        if not isinstance(reference, str) or not HASH.match(reference):
            return 400, {"error": {"code": "bad_reference"}}
        if not os.path.exists(self.ref_path(reference)):
            return 404, {"error": {"code": "reference_missing"}}
        with self.limiter(wait_s):
            try:
                base = self.piper(self.config, text, voice)
            except (urllib.error.URLError, OSError, ValueError):
                return 502, {"error": {"code": "base_voice_failed"}}
            with tempfile.TemporaryDirectory(prefix="speak-") as tmp:
                source = os.path.join(tmp, "base.wav")
                with open(source, "wb") as handle:
                    handle.write(base)
                try:
                    target = self.engine.load(self.ref_path(reference))
                    origin = self.engine.embed(source, os.path.join(tmp, "seg"))
                except BadAudio:
                    return 502, {"error": {"code": "base_voice_failed"}}
                output = os.path.join(tmp, "out.wav")
                self.engine.convert(source, origin, target, output)
                with open(output, "rb") as handle:
                    audio = handle.read()
        if not audio:
            return 500, {"error": {"code": "convert_failed"}}
        return 200, audio

    def make_server(self, host="0.0.0.0"):
        return ThreadingHTTPServer((host, self.config.port), make_handler(self))


def make_handler(app):
    config = app.config
    route_ref = re.compile(r"^/v1/reference/([a-f0-9]{64})$")

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = config.socket_timeout_s

        def log_message(self, *_):  # silence the default line (it carries the path)
            pass

        def _path(self):
            return urllib.parse.urlsplit(self.path).path

        def _route(self):
            if self._path() == "/health":
                return "health"
            if self.path == "/v1/speak":
                return "speak"
            if route_ref.match(self.path):
                return "reference"
            return "other"

        def _send(self, status, body, content_type="application/json"):
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", content_type if isinstance(body, bytes) else "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if status >= 400 and self.command in ("PUT", "POST"):
                self.send_header("Connection", "close")
                self.close_connection = True
            self.end_headers()
            self.wfile.write(data)
            reason = ""
            if status >= 400 and not isinstance(body, bytes):
                code = body.get("error", {}).get("code", "")
                reason = f" {code}" if isinstance(code, str) and re.fullmatch(r"[a-z_]{1,40}", code) else ""
            print(f"{self.command} {self._route()} {status}{reason}", flush=True)

        def _read_body(self, limit):
            raw = self.headers.get("Content-Length")
            if raw is None or not raw.isdigit():
                self._send(411 if raw is None else 400, {"error": {"code": "length_required"}})
                return None
            length = int(raw)
            if length > limit:
                self._send(413, {"error": {"code": "too_large"}})
                return None
            chunks, left = [], length
            try:
                while left > 0:
                    chunk = self.rfile.read(min(left, 1 << 20))
                    if not chunk:
                        break
                    chunks.append(chunk)
                    left -= len(chunk)
            except (OSError, TimeoutError):
                self._send(408, {"error": {"code": "timeout"}})
                return None
            if left:
                self._send(400, {"error": {"code": "short_body"}})
                return None
            return b"".join(chunks)

        def _guard(self):
            if not app.authorized(self.headers.get("Authorization")):
                self._send(401, {"error": {"code": "unauthorized"}})
                return False
            return True

        def _run(self, work):
            try:
                result = work()
            except Busy as busy:
                self._send(busy.status, {"error": {"code": "busy" if busy.status == 429 else "queue_timeout"}})
                return
            except BadAudio:
                self._send(400, {"error": {"code": "bad_audio"}})
                return
            except Exception:  # noqa: BLE001 never echo internals (they may hold text)
                self._send(500, {"error": {"code": "internal"}})
                return
            status, body = result
            if isinstance(body, bytes):
                self._send(status, body, "audio/wav")
            else:
                self._send(status, body)

        def _wait(self):
            return queue_wait_for(config, self.headers.get("X-Request-Timeout-Ms"))

        def do_GET(self):
            parts = urllib.parse.urlsplit(self.path)
            if parts.path != "/health":
                self._send(404, {"error": {"code": "not_found"}})
                return
            deep = urllib.parse.parse_qs(parts.query).get("deep", [""])[0] in ("1", "true")
            if not deep:
                self._send(200, {"ok": True})
                return
            if not self._guard():
                return
            self._run(app.deep_health)

        def do_PUT(self):
            match = route_ref.match(self.path)
            if not match:
                self._send(404, {"error": {"code": "not_found"}})
                return
            if not self._guard():
                return
            body = self._read_body(config.max_reference_bytes)
            if body is None:
                return
            wait = self._wait()
            self._run(lambda: app.put_reference(match.group(1), body, wait))

        def do_DELETE(self):
            match = route_ref.match(self.path)
            if not match:
                self._send(404, {"error": {"code": "not_found"}})
                return
            if not self._guard():
                return
            self._run(lambda: app.delete_reference(match.group(1)))

        def do_POST(self):
            if self.path != "/v1/speak":
                self._send(404, {"error": {"code": "not_found"}})
                return
            if not self._guard():
                return
            body = self._read_body(64 * 1024)
            if body is None:
                return
            try:
                payload = json.loads(body)
                if not isinstance(payload, dict):
                    raise ValueError
            except ValueError:
                self._send(400, {"error": {"code": "bad_json"}})
                return
            wait = self._wait()
            self._run(lambda: app.speak(payload, wait))

    return Handler



