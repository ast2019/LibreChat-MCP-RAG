import hashlib
import json
import os
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app import (  # noqa: E402
    BadAudio,
    Busy,
    Config,
    Limiter,
    VoicesApp,
    merge_short_tail,
    probe_seconds,
    queue_wait_for,
    split_segments,
)
import wave  # noqa: E402

TOKEN = "t" * 40
WAV = b"RIFF....WAVEfake"


class FakeEngine:
    def __init__(self):
        self.calls = []
        self.gate = None

    def embed(self, path, workdir):
        with open(path, "rb") as handle:
            data = handle.read()
        if data.startswith(b"BAD"):
            raise BadAudio()
        self.calls.append(("embed", data[:8]))
        return {"se": data[:8]}

    def save(self, embedding, path):
        self.calls.append(("save",))
        with open(path, "w") as handle:
            json.dump({"se": embedding["se"].decode("latin1")}, handle)

    def load(self, path):
        self.calls.append(("load",))
        return {"se": "target"}

    def convert(self, source, source_se, target_se, output):
        self.calls.append(("convert", target_se["se"]))
        if self.gate:
            self.gate.wait(5)
        with open(output, "wb") as handle:
            handle.write(b"CONVERTED")


def make(tmp, **env):
    base = {
        "VOICES_SERVICE_TOKEN": TOKEN,
        "VOICES_REF_DIR": os.path.join(tmp, "refs"),
        "VOICES_PORT": "0",
        "VOICES_MAX_REFERENCE_MB": "1",
        "VOICES_MAX_TEXT_CHARS": "50",
        "VOICES_QUEUE_TIMEOUT_S": "0.3",
    }
    base.update(env)
    return Config(base)


class Server(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.engine = FakeEngine()
        self.piper_calls = []

        def piper(config, text, voice):
            self.piper_calls.append((text, voice))
            self.engine.calls.append(("piper",))
            return WAV

        self.piper_up = True
        self.app = VoicesApp(
            make(self.tmp.name),
            self.engine,
            piper=piper,
            probe=lambda path: 12.5,
            piper_health=lambda config: {"reachable": self.piper_up, "voices": ["amir", "ganji"]},
        )
        self.start(self.app)

    def start(self, app):
        self.httpd = app.make_server("127.0.0.1")
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.shutdown)
        self.addCleanup(self.httpd.server_close)

    def tearDown(self):
        self.tmp.cleanup()

    def req(self, method, path, body=None, token=TOKEN, headers=None):
        h = dict(headers or {})
        if token:
            h["Authorization"] = f"Bearer {token}"
        data = body
        if isinstance(body, dict):
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        request = urllib.request.Request(self.base + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return response.status, response.read(), response.headers
        except urllib.error.HTTPError as error:
            return error.code, error.read(), error.headers

    def put_ref(self, data=b"voice-recording"):
        sha = hashlib.sha256(data).hexdigest()
        return sha, self.req("PUT", f"/v1/reference/{sha}", data)

    def test_health_needs_no_token(self):
        status, body, _ = self.req("GET", "/health", token=None)
        self.assertEqual((status, json.loads(body)), (200, {"ok": True}))

    def test_deep_health_needs_the_token_and_reports_versions_checkpoint_and_piper(self):
        self.assertEqual(self.req("GET", "/health?deep=1", token=None)[0], 401)
        self.assertEqual(self.req("GET", "/health?deep=1", token="wrong")[0], 401)
        self.engine.info = lambda: {"torch": "2.6.0+cpu", "numpy": "2.4.6", "librosa": "0.11.0", "checkpoint": True}
        status, body, _ = self.req("GET", "/health?deep=1")
        report = json.loads(body)
        self.assertEqual(status, 200)
        self.assertTrue(report["ok"])
        self.assertEqual(report["engine"]["torch"], "2.6.0+cpu")
        self.assertEqual(report["piper"], {"reachable": True, "voices": ["amir", "ganji"]})
        self.assertEqual(report["voices"], ["amir", "ganji"])
        self.piper_up = False
        report = json.loads(self.req("GET", "/health?deep=1")[1])
        self.assertFalse(report["ok"])
        self.assertFalse(report["piper"]["reachable"])
        # the plain check stays open and cheap
        self.assertEqual(json.loads(self.req("GET", "/health?x=1", token=None)[1]), {"ok": True})

    def test_deep_health_reports_a_broken_engine_without_raising(self):
        def broken():
            raise RuntimeError("secret path /opt/x")

        self.engine.info = broken
        status, body, _ = self.req("GET", "/health?deep=1")
        self.assertEqual(status, 200)
        self.assertNotIn(b"secret", body)
        self.assertFalse(json.loads(body)["ok"])

    def test_auth(self):
        sha = "a" * 64
        for token in (None, "wrong", TOKEN[:-1], TOKEN + "x"):
            self.assertEqual(self.req("PUT", f"/v1/reference/{sha}", b"x", token=token)[0], 401)
            self.assertEqual(self.req("POST", "/v1/speak", {}, token=token)[0], 401)
            self.assertEqual(self.req("DELETE", f"/v1/reference/{sha}", token=token)[0], 401)

    def test_empty_server_token_never_authorizes(self):
        app = VoicesApp(make(self.tmp.name, VOICES_SERVICE_TOKEN=""), self.engine)
        self.assertFalse(app.authorized("Bearer "))
        self.assertFalse(app.authorized(""))

    def test_reference_cached_by_sha_and_deleted(self):
        sha, (status, body, _) = self.put_ref()
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"sha256": sha, "seconds": 12.5})
        self.assertTrue(os.path.exists(os.path.join(self.app.config.ref_dir, f"{sha}.pth")))
        self.assertEqual(self.req("DELETE", f"/v1/reference/{sha}")[0], 200)
        self.assertEqual(self.req("DELETE", f"/v1/reference/{sha}")[0], 404)

    def test_reference_hash_must_match_body(self):
        status, body, _ = self.req("PUT", "/v1/reference/" + "b" * 64, b"other")
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error"]["code"], "hash_mismatch")
        self.assertEqual(self.engine.calls, [])

    def test_bad_audio_is_400_and_not_cached(self):
        data = b"BAD audio"
        sha, (status, body, _) = self.put_ref(data)
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error"]["code"], "bad_audio")
        self.assertFalse(os.path.exists(os.path.join(self.app.config.ref_dir, f"{sha}.pth")))

    def test_oversize_reference_is_413_before_reading(self):
        sha = "c" * 64
        try:
            status = self.req("PUT", f"/v1/reference/{sha}", b"x" * (1024 * 1024 + 1))[0]
        except (urllib.error.URLError, ConnectionError):
            status = 413  # the server answered and closed before the client finished sending
        self.assertEqual(status, 413)
        self.assertEqual(self.engine.calls, [])

    def test_bad_sha_in_path_is_404(self):
        self.assertEqual(self.req("PUT", "/v1/reference/../etc", b"x")[0], 404)
        self.assertEqual(self.req("PUT", "/v1/reference/ABC", b"x")[0], 404)

    def test_speak_pipeline_order_and_output(self):
        sha, _ = self.put_ref()
        self.engine.calls.clear()
        status, body, headers = self.req(
            "POST", "/v1/speak", {"text": "سلام دنیا", "lang": "fa", "reference": sha, "voice": "ganji"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(body, b"CONVERTED")
        self.assertEqual(headers["Content-Type"], "audio/wav")
        self.assertEqual(self.piper_calls, [("سلام دنیا", "ganji")])
        self.assertEqual(
            [c[0] for c in self.engine.calls], ["piper", "load", "embed", "convert"]
        )
        self.assertEqual(self.engine.calls[-1], ("convert", "target"))

    def test_speak_validation(self):
        sha, _ = self.put_ref()
        good = {"text": "x", "lang": "fa", "reference": sha, "voice": "amir"}
        cases = [
            ({**good, "text": ""}, 400),
            ({**good, "text": "a" * 51}, 400),
            ({**good, "text": 5}, 400),
            ({**good, "lang": "en"}, 422),
            ({**good, "voice": "gyro"}, 400),
            ({**good, "voice": "magnoliasis"}, 400),
            ({**good, "reference": "zz"}, 400),
            ({**good, "reference": "d" * 64}, 404),
        ]
        for payload, expected in cases:
            self.assertEqual(self.req("POST", "/v1/speak", payload)[0], expected, payload)
        self.assertEqual(self.req("POST", "/v1/speak", b"not json")[0], 400)
        self.assertEqual(self.piper_calls, [])

    def test_error_bodies_never_echo_text(self):
        sha, _ = self.put_ref()
        secret = "SECRET-SENTENCE"
        _, body, _ = self.req(
            "POST", "/v1/speak", {"text": secret, "lang": "en", "reference": sha, "voice": "amir"}
        )
        self.assertNotIn(secret.encode(), body)

    def test_piper_failure_is_502(self):
        def broken(config, text, voice):
            raise urllib.error.URLError("down")

        app = VoicesApp(make(self.tmp.name), self.engine, piper=broken, probe=lambda p: 1)
        self.start(app)
        sha, _ = self.put_ref()
        status, body, _ = self.req(
            "POST", "/v1/speak", {"text": "x", "lang": "fa", "reference": sha, "voice": "amir"}
        )
        self.assertEqual(status, 502)
        self.assertEqual(json.loads(body)["error"]["code"], "base_voice_failed")

    def test_access_log_has_no_text(self):
        import contextlib
        import io

        sha, _ = self.put_ref()
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            self.req("POST", "/v1/speak", {"text": "PRIVATE", "lang": "fa", "reference": sha, "voice": "amir"})
        self.assertNotIn("PRIVATE", buffer.getvalue())
        self.assertNotIn(sha, buffer.getvalue())

    def test_access_log_names_the_failure_code(self):
        import contextlib
        import io

        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            self.req("PUT", f"/v1/reference/{'a' * 64}", b"x", token="wrong")
            self.req("PUT", f"/v1/reference/{'b' * 64}", b"BAD")
        lines = buffer.getvalue().splitlines()
        self.assertIn("PUT reference 401 unauthorized", lines)
        self.assertIn("PUT reference 400 hash_mismatch", lines)


class Queue(unittest.TestCase):
    def test_limiter_429_when_queue_full_and_503_on_wait_timeout(self):
        limiter = Limiter(1, 1, 0.2)
        with limiter:
            waiter_result = []

            def wait():
                try:
                    with limiter:
                        waiter_result.append("ran")
                except Busy as busy:
                    waiter_result.append(busy.status)

            thread = threading.Thread(target=wait)
            thread.start()
            time.sleep(0.05)
            with self.assertRaises(Busy) as full:
                with limiter:
                    pass
            self.assertEqual(full.exception.status, 429)
            thread.join()
            self.assertEqual(waiter_result, [503])
        with limiter:  # the slot is free again
            pass

    def test_queue_wait_is_half_the_callers_deadline_at_most_the_default(self):
        config = make(tempfile.mkdtemp(), VOICES_QUEUE_TIMEOUT_S="60")
        self.assertEqual(queue_wait_for(config, None), 60)
        self.assertEqual(queue_wait_for(config, "120000"), 60)
        self.assertEqual(queue_wait_for(config, "60000"), 30)
        self.assertEqual(queue_wait_for(config, "200"), 0.5)
        self.assertEqual(queue_wait_for(config, "-5"), 60)
        self.assertEqual(queue_wait_for(config, "abc"), 60)

    def test_default_queue_wait_fits_inside_the_api_timeout(self):
        """The api waits 120 s by default (clipTools.studioVoices.selfhosted.timeoutSec)."""
        self.assertLess(Config({}).queue_timeout_s, 120)

    def test_a_call_with_a_short_deadline_waits_less(self):
        limiter = Limiter(1, 1, 5)
        with limiter:
            started = time.monotonic()
            with self.assertRaises(Busy) as waited:
                with limiter(0.1):
                    pass
            self.assertEqual(waited.exception.status, 503)
            self.assertLess(time.monotonic() - started, 2)

    def test_speak_returns_429_over_http_when_full(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        engine = FakeEngine()
        engine.gate = threading.Event()
        config = make(tmp.name, VOICES_MAX_CONCURRENT="1", VOICES_MAX_QUEUE="0", VOICES_QUEUE_TIMEOUT_S="5")
        app = VoicesApp(config, engine, piper=lambda c, t, v: WAV, probe=lambda p: 1)
        httpd = app.make_server("127.0.0.1")
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        base = f"http://127.0.0.1:{httpd.server_address[1]}"
        data = b"voice"
        sha = hashlib.sha256(data).hexdigest()

        def send(method, path, body):
            raw = body if isinstance(body, bytes) else json.dumps(body).encode()
            request = urllib.request.Request(
                base + path, data=raw, method=method, headers={"Authorization": f"Bearer {TOKEN}"}
            )
            try:
                with urllib.request.urlopen(request, timeout=10) as response:
                    return response.status
            except urllib.error.HTTPError as error:
                return error.code

        self.assertEqual(send("PUT", f"/v1/reference/{sha}", data), 200)
        payload = {"text": "x", "lang": "fa", "reference": sha, "voice": "amir"}
        first = []
        thread = threading.Thread(target=lambda: first.append(send("POST", "/v1/speak", payload)))
        thread.start()
        time.sleep(0.3)
        self.assertEqual(send("POST", "/v1/speak", payload), 429)
        engine.gate.set()
        thread.join()
        self.assertEqual(first, [200])


class Ffmpeg(unittest.TestCase):
    def test_segments_use_argv_without_shell(self):
        seen = {}

        def run(argv, **kwargs):
            seen["argv"], seen["kwargs"] = argv, kwargs
            folder = os.path.dirname(argv[-1])
            open(os.path.join(folder, "000.wav"), "wb").close()

        with tempfile.TemporaryDirectory() as tmp:
            pieces = split_segments("/x/in; rm -rf /.wav", os.path.join(tmp, "s"), run=run)
        self.assertIsInstance(seen["argv"], list)
        self.assertNotIn("shell", seen["kwargs"])
        self.assertIn("/x/in; rm -rf /.wav", seen["argv"])
        self.assertEqual(seen["argv"][seen["argv"].index("-segment_time") + 1], "15")
        self.assertEqual(len(pieces), 1)

    def test_ffmpeg_failure_is_bad_audio(self):
        import subprocess

        def run(argv, **kwargs):
            raise subprocess.CalledProcessError(1, argv)

        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(BadAudio):
                split_segments("in.wav", tmp, run=run)


def write_wav(path, seconds, rate=22050):
    with wave.open(path, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"\x01\x00" * int(seconds * rate))


def frames(path):
    with wave.open(path, "rb") as handle:
        return handle.getnframes()


class Segments(unittest.TestCase):
    """OpenVoice's reflect padding fails on a piece of 384 samples (about 17 ms) or less."""

    def test_a_tiny_tail_is_joined_to_the_piece_before_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            pieces = [os.path.join(tmp, f"{i:03d}.wav") for i in range(3)]
            for path, seconds in zip(pieces, (15, 15, 0.01)):
                write_wav(path, seconds)
            merged = merge_short_tail(pieces)
            self.assertEqual(merged, pieces[:2])
            self.assertFalse(os.path.exists(pieces[2]))
            self.assertEqual(frames(pieces[1]), 15 * 22050 + int(0.01 * 22050))

    def test_split_segments_never_returns_a_piece_under_the_padding(self):
        def run(argv, **kwargs):
            folder = os.path.dirname(argv[-1])
            for i, seconds in enumerate((15, 15, 0.015)):
                write_wav(os.path.join(folder, f"{i:03d}.wav"), seconds)

        with tempfile.TemporaryDirectory() as tmp:
            pieces = split_segments("in.wav", os.path.join(tmp, "s"), run=run)
            self.assertEqual(len(pieces), 2)
            self.assertTrue(all(frames(p) > 384 for p in pieces))

    def test_a_long_enough_tail_stays_its_own_piece(self):
        with tempfile.TemporaryDirectory() as tmp:
            pieces = [os.path.join(tmp, f"{i:03d}.wav") for i in range(2)]
            write_wav(pieces[0], 15)
            write_wav(pieces[1], 2)
            self.assertEqual(merge_short_tail(pieces), pieces)

    def test_a_recording_too_short_to_embed_is_bad_audio(self):
        with tempfile.TemporaryDirectory() as tmp:
            only = os.path.join(tmp, "000.wav")
            write_wav(only, 0.01)
            with self.assertRaises(BadAudio):
                merge_short_tail([only])


class Probe(unittest.TestCase):
    """ffprobe prints N/A for the container duration of browser recordings (MediaRecorder webm)."""

    @staticmethod
    def fake(probe_out, decode_out=b"", fail_decode=False):
        import subprocess

        calls = []

        def run(argv, **kwargs):
            calls.append(argv[0])
            if argv[0] == "ffprobe":
                return subprocess.CompletedProcess(argv, 0, stdout=probe_out)
            if fail_decode:
                raise subprocess.CalledProcessError(1, argv)
            return subprocess.CompletedProcess(argv, 0, stdout=decode_out)

        return run, calls

    def test_plain_duration(self):
        run, calls = self.fake(b"12.5\n")
        self.assertEqual(probe_seconds("x", run=run), 12.5)
        self.assertEqual(calls, ["ffprobe"])

    def test_ffprobe_gets_no_ffmpeg_only_options(self):
        """ffprobe exits 1 on -nostdin (an ffmpeg option); that rejected every recording."""
        import subprocess

        argvs = []

        def run(argv, **kwargs):
            argvs.append(argv)
            return subprocess.CompletedProcess(argv, 0, stdout=b"3.0\n")

        probe_seconds("x", run=run)
        self.assertEqual(argvs[0][0], "ffprobe")
        self.assertNotIn("-nostdin", argvs[0])

    def test_na_format_duration_uses_stream_duration(self):
        run, calls = self.fake(b"7.25\nN/A\n")
        self.assertEqual(probe_seconds("x", run=run), 7.25)
        self.assertEqual(calls, ["ffprobe"])

    def test_na_everywhere_falls_back_to_decoding(self):
        run, calls = self.fake(b"N/A\nN/A\n", b"out_time=00:00:03.500000\nprogress=continue\nout_time=00:01:02.250000\nprogress=end\n")
        self.assertEqual(probe_seconds("x", run=run), 62.25)
        self.assertEqual(calls, ["ffprobe", "ffmpeg"])

    def test_undecodable_is_bad_audio(self):
        run, _ = self.fake(b"N/A\n", fail_decode=True)
        with self.assertRaises(BadAudio):
            probe_seconds("x", run=run)

    def test_silent_zero_length_is_bad_audio(self):
        run, _ = self.fake(b"N/A\n", b"out_time=00:00:00.000000\n")
        with self.assertRaises(BadAudio):
            probe_seconds("x", run=run)


class Contract(unittest.TestCase):
    """The api client (packages/api/src/clip/studio/selfhosted.ts) must keep calling these routes."""

    def test_client_matches_service(self):
        path = os.path.join(os.path.dirname(__file__), "..", "..", "..", "packages", "api", "src", "clip", "studio", "selfhosted.ts")
        if not os.path.exists(path):
            self.skipTest("api sources not in the build context")
        source = open(path).read()
        for needle in (
            "/v1/reference/${hashed(sha256)}",
            "method: 'PUT'",
            "method: 'DELETE'",
            "/v1/speak",
            "reference: hashed(sha256), voice: piperVoice",
            "Bearer ${target().token}",
            "lang: 'fa' | 'en'",
        ):
            self.assertIn(needle, source)
        from app import LANGS, VOICES

        self.assertEqual(VOICES, ("amir", "ganji"))
        self.assertIn("fa", LANGS)


if __name__ == "__main__":
    unittest.main()
