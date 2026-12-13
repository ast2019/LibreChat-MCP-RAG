"""probe_seconds and split_segments with the real ffmpeg/ffprobe binaries. The fakes in
test_app.py cannot tell whether the binaries accept the arguments (ffprobe rejected -nostdin and
every recording failed as bad_audio). Skipped when the binaries are not on PATH; the Dockerfile
runs smoke.py, which makes the same calls, during the image build."""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app import probe_seconds, split_segments  # noqa: E402


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg and ffprobe are not on PATH")
class RealTools(unittest.TestCase):
    def tone(self, folder, name, seconds):
        path = os.path.join(folder, name)
        subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", f"sine=frequency=220:duration={seconds}", path],
            check=True, capture_output=True,
        )
        return path

    def test_probe_and_split_wav(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = self.tone(tmp, "in.wav", 20)
            self.assertAlmostEqual(probe_seconds(path), 20, delta=0.5)
            self.assertEqual(len(split_segments(path, os.path.join(tmp, "seg"))), 2)

    def test_probe_without_extension(self):
        """The service stores the upload as in.bin, so the type comes from the bytes."""
        with tempfile.TemporaryDirectory() as tmp:
            path = self.tone(tmp, "in.mp3", 5)
            renamed = os.path.join(tmp, "in.bin")
            os.rename(path, renamed)
            self.assertAlmostEqual(probe_seconds(renamed), 5, delta=0.5)


if __name__ == "__main__":
    unittest.main()
