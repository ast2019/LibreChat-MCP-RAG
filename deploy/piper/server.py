"""Piper base-voice service. POST /v1/speak {text, voice} -> audio/wav.

This container is the only place piper-tts (GPL-3.0-or-later) runs. The voices service reaches
it over HTTP; nothing imports it. Bearer token PIPER_SERVICE_TOKEN (constant-time compare).
Text and audio are never logged. The piper CLI is started by argv, never through a shell.
"""
import hmac
import json
import os
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VOICES = ("amir", "ganji")  # fa_IR, CC0 datasets; gyro and magnoliasis are deliberately absent


class Config:
    def __init__(self, env=None):
        env = os.environ if env is None else env
        self.token = (env.get("PIPER_SERVICE_TOKEN") or "").strip()
        self.port = int(env.get("PIPER_PORT") or 3500)
        self.models_dir = env.get("PIPER_MODELS_DIR") or "/opt/voices"
        self.command = (env.get("PIPER_COMMAND") or "python -m piper").split()
        self.max_text_chars = int(env.get("PIPER_MAX_TEXT_CHARS") or 6000)
        self.timeout_s = float(env.get("PIPER_TIMEOUT_S") or 120)
        self.max_concurrent = max(1, int(env.get("PIPER_MAX_CONCURRENT") or 2))
        self.socket_timeout_s = float(env.get("PIPER_SOCKET_TIMEOUT_S") or 30)


def synthesize(config, text, voice, run=subprocess.run):
    model = os.path.join(config.models_dir, f"fa_IR-{voice}-medium.onnx")
    with tempfile.TemporaryDirectory(prefix="piper-") as tmp:
        out = os.path.join(tmp, "out.wav")
        run(
            [*config.command, "--model", model, "--output_file", out],
            input=text.encode(), check=True, capture_output=True, timeout=config.timeout_s,
        )
        with open(out, "rb") as handle:
            return handle.read()


def make_server(config, run=subprocess.run, host="0.0.0.0"):
    slots = threading.BoundedSemaphore(config.max_concurrent)

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = config.socket_timeout_s

        def log_message(self, *_):
            pass

        def _send(self, status, body, content_type="application/json"):
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            if status >= 400 and self.command == "POST":
                self.send_header("Connection", "close")
                self.close_connection = True
            self.end_headers()
            self.wfile.write(data)
            print(f"{self.command} {'speak' if self.path == '/v1/speak' else 'other'} {status}", flush=True)

        def do_GET(self):
            if self.path == "/health":
                # The voices service's deep health shows these; names only, no paths
                self._send(200, {"ok": True, "voices": list(VOICES)})
            else:
                self._send(404, {"error": {"code": "not_found"}})

        def do_POST(self):
            if self.path != "/v1/speak":
                self._send(404, {"error": {"code": "not_found"}})
                return
            header = (self.headers.get("Authorization") or "").encode("utf-8", "replace")
            if not config.token or not hmac.compare_digest(header, f"Bearer {config.token}".encode()):
                self._send(401, {"error": {"code": "unauthorized"}})
                return
            raw = self.headers.get("Content-Length") or ""
            if not raw.isdigit() or int(raw) > 64 * 1024:
                self._send(413 if raw.isdigit() else 411, {"error": {"code": "bad_length"}})
                return
            try:
                payload = json.loads(self.rfile.read(int(raw)))
            except (ValueError, OSError):
                self._send(400, {"error": {"code": "bad_json"}})
                return
            text = payload.get("text") if isinstance(payload, dict) else None
            voice = payload.get("voice") if isinstance(payload, dict) else None
            if not isinstance(text, str) or not text.strip() or len(text) > config.max_text_chars:
                self._send(400, {"error": {"code": "bad_text"}})
                return
            if voice not in VOICES:
                self._send(400, {"error": {"code": "bad_voice"}})
                return
            if not slots.acquire(blocking=False):
                self._send(429, {"error": {"code": "busy"}})
                return
            try:
                audio = synthesize(config, text, voice, run)
            except (subprocess.SubprocessError, OSError):
                self._send(502, {"error": {"code": "synthesis_failed"}})
                return
            finally:
                slots.release()
            if not audio:
                self._send(502, {"error": {"code": "synthesis_failed"}})
                return
            self._send(200, audio, "audio/wav")

    return ThreadingHTTPServer((host, config.port), Handler)


def main():
    config = Config()
    if len(config.token) < 32:
        sys.exit("PIPER_SERVICE_TOKEN must be at least 32 characters")
    for voice in VOICES:
        if not os.path.exists(os.path.join(config.models_dir, f"fa_IR-{voice}-medium.onnx")):
            sys.exit(f"missing voice model {voice}")
    print(f"piper service listening on {config.port}", flush=True)
    make_server(config).serve_forever()


if __name__ == "__main__":
    main()
