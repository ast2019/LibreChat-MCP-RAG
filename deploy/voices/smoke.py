"""Build-time check (Dockerfile): the image's ffmpeg and ffprobe accept the exact arguments
app.py passes. A wrong option fails the build instead of every recording at run time."""
import os
import subprocess
import tempfile

from app import probe_seconds, split_segments


def main():
    with tempfile.TemporaryDirectory() as tmp:
        source = os.path.join(tmp, "tone.mp3")
        subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=20", source],
            check=True, capture_output=True,
        )
        stored = os.path.join(tmp, "in.bin")
        os.rename(source, stored)
        seconds = probe_seconds(stored)
        pieces = split_segments(stored, os.path.join(tmp, "seg"))
        assert 19 < seconds < 21, seconds
        assert len(pieces) == 2, pieces
    print("voices smoke ok", flush=True)


if __name__ == "__main__":
    main()
