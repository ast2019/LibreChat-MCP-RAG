"""Build-time checks (Dockerfile), so a broken image fails at build and not in production.

  python smoke.py           the image's ffmpeg and ffprobe accept the exact arguments app.py passes
  python smoke.py --engine  torch, numpy and librosa import together, the pinned converter
                            checkpoint loads into the model with no missing key, and one tiny
                            conversion of a generated tone gives audio (the full extract_se and
                            convert path, including the reflect padding of a short tail)
"""
import argparse
import os
import subprocess
import tempfile
import wave

from app import probe_seconds, split_segments


def tone(folder, name, seconds, frequency=220):
    path = os.path.join(folder, name)
    subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", f"sine=frequency={frequency}:duration={seconds}", path],
        check=True, capture_output=True,
    )
    return path


def tools():
    with tempfile.TemporaryDirectory() as tmp:
        stored = os.path.join(tmp, "in.bin")
        os.rename(tone(tmp, "tone.mp3", 20), stored)
        seconds = probe_seconds(stored)
        pieces = split_segments(stored, os.path.join(tmp, "seg"))
        assert 19 < seconds < 21, seconds
        assert len(pieces) == 2, pieces
        # 30.01 s splits into 15 s, 15 s and 10 ms; the 10 ms tail must be joined, not embedded alone
        tail = os.path.join(tmp, "tail.wav")
        os.rename(tone(tmp, "tail-src.wav", 30.01), tail)
        assert len(split_segments(tail, os.path.join(tmp, "seg-tail"))) == 2
    print("voices smoke ok", flush=True)


def engine(openvoice_dir, converter_dir):
    from engine import OpenVoiceEngine

    voices = OpenVoiceEngine(openvoice_dir, converter_dir, threads=2)
    info = voices.info()
    assert info["checkpoint"] and info["torch"] and info["numpy"] and info["librosa"], info
    with tempfile.TemporaryDirectory() as tmp:
        reference = voices.embed(tone(tmp, "reference.wav", 16, 180), os.path.join(tmp, "ref"))
        source = tone(tmp, "source.wav", 2, 240)
        origin = voices.embed(source, os.path.join(tmp, "src"))
        stored = os.path.join(tmp, "reference.pth")
        voices.save(reference, stored)
        output = os.path.join(tmp, "out.wav")
        voices.convert(source, origin, voices.load(stored), output)
        with wave.open(output, "rb") as handle:
            seconds = handle.getnframes() / handle.getframerate()
        assert 1.5 < seconds < 2.5, seconds
    print(f"voices engine smoke ok: torch {info['torch']}, numpy {info['numpy']}, librosa {info['librosa']}", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", action="store_true")
    parser.add_argument("--openvoice", default=os.environ.get("OPENVOICE_DIR", "/opt/openvoice"))
    parser.add_argument("--converter", default=os.environ.get("CONVERTER_DIR", "/opt/converter"))
    args = parser.parse_args()
    if args.engine:
        engine(args.openvoice, args.converter)
    else:
        tools()


if __name__ == "__main__":
    main()
