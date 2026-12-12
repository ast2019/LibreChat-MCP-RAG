"""Real OpenVoice conversion on CPU. Skipped unless VOICES_E2E=1 and the engine is installed
(OPENVOICE_DIR, CONVERTER_DIR, ffmpeg, torch). It needs real recordings, so it also reads
VOICES_E2E_REFERENCE and VOICES_E2E_SOURCE (wav/mp3 paths). Not run in the build of this change."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


@unittest.skipUnless(os.environ.get("VOICES_E2E") == "1", "set VOICES_E2E=1 to run the real conversion")
class RealConversion(unittest.TestCase):
    def test_convert(self):
        from engine import OpenVoiceEngine

        engine = OpenVoiceEngine(os.environ["OPENVOICE_DIR"], os.environ["CONVERTER_DIR"], 4)
        with tempfile.TemporaryDirectory() as tmp:
            target = engine.embed(os.environ["VOICES_E2E_REFERENCE"], os.path.join(tmp, "a"))
            source = engine.embed(os.environ["VOICES_E2E_SOURCE"], os.path.join(tmp, "b"))
            out = os.path.join(tmp, "out.wav")
            engine.convert(os.environ["VOICES_E2E_SOURCE"], source, target, out)
            self.assertGreater(os.path.getsize(out), 1000)


if __name__ == "__main__":
    unittest.main()
