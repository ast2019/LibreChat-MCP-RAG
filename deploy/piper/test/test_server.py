import json
import os
import stat
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import server  # noqa: E402

TOKEN = "p" * 40


class Piper(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        # A fake piper binary: records argv and stdin, writes the "wav" named by --output_file.
        self.log = os.path.join(self.tmp.name, "log.json")
        self.fake = os.path.join(self.tmp.name, "fake-piper")
        with open(self.fake, "w") as handle:
            handle.write(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "a = sys.argv[1:]\n"
                f"json.dump({{'argv': a, 'stdin': sys.stdin.read()}}, open({self.log!r}, 'w'))\n"
                "if 'FAIL' in open(%r).read(): sys.exit(3)\n"
                "open(a[a.index('--output_file') + 1], 'wb').write(b'RIFFwav')\n" % self.log
            )
        os.chmod(self.fake, os.stat(self.fake).st_mode | stat.S_IEXEC)
        self.config = server.Config(
            {
                "PIPER_SERVICE_TOKEN": TOKEN,
                "PIPER_PORT": "0",
                "PIPER_COMMAND": self.fake,
                "PIPER_MODELS_DIR": "/models",
                "PIPER_MAX_TEXT_CHARS": "40",
            }
        )
        self.httpd = server.make_server(self.config, host="127.0.0.1")
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.shutdown)
        self.addCleanup(self.httpd.server_close)

    def post(self, payload, token=TOKEN):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        request = urllib.request.Request(
            self.base + "/v1/speak", data=json.dumps(payload).encode(), method="POST", headers=headers
        )
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return response.status, response.read(), response.headers
        except urllib.error.HTTPError as error:
            return error.code, error.read(), error.headers

    def test_speak_runs_binary_by_argv_with_text_on_stdin(self):
        status, body, headers = self.post({"text": "سلام; $(touch x)", "voice": "amir"})
        self.assertEqual((status, body, headers["Content-Type"]), (200, b"RIFFwav", "audio/wav"))
        seen = json.load(open(self.log))
        self.assertEqual(seen["stdin"], "سلام; $(touch x)")
        self.assertEqual(seen["argv"][:2], ["--model", "/models/fa_IR-amir-medium.onnx"])

    def test_auth(self):
        for token in (None, "bad", TOKEN + "x"):
            self.assertEqual(self.post({"text": "x", "voice": "amir"}, token=token)[0], 401)
        self.assertFalse(os.path.exists(self.log))

    def test_only_cc0_voices(self):
        for voice in ("gyro", "magnoliasis", "../amir", None):
            self.assertEqual(self.post({"text": "x", "voice": voice})[0], 400, voice)
        self.assertFalse(os.path.exists(self.log))
        self.assertEqual(server.VOICES, ("amir", "ganji"))

    def test_text_limits(self):
        self.assertEqual(self.post({"text": "", "voice": "amir"})[0], 400)
        self.assertEqual(self.post({"text": "a" * 41, "voice": "amir"})[0], 400)

    def test_binary_failure_is_502_without_echo(self):
        status, body, _ = self.post({"text": "FAIL secret", "voice": "ganji"})
        self.assertEqual(status, 502)
        self.assertNotIn(b"secret", body)

    def test_health(self):
        with urllib.request.urlopen(self.base + "/health", timeout=5) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(json.loads(response.read()), {"ok": True, "voices": ["amir", "ganji"]})

    def test_voices_service_never_imports_piper(self):
        root = os.path.join(os.path.dirname(__file__), "..", "..", "voices")
        for name in ("app.py", "engine.py", "server.py"):
            source = open(os.path.join(root, name)).read()
            self.assertNotRegex(source, r"(?m)^\s*(import|from)\s+piper\b")


if __name__ == "__main__":
    unittest.main()
