"""Route B, step 2: change the tone color of a spoken file to the voice of a reference recording (OpenVoice v2, CPU).

Step 1 is any Persian speech (Edge or Piper); OpenVoice keeps its words, rhythm and pronunciation and only moves the
timbre toward the reference. It does not control tone (news, warm) and it does not read Persian itself.

  git clone https://github.com/myshell-ai/OpenVoice.git        # MIT
  pip install torch --index-url https://download.pytorch.org/whl/cpu
  pip install librosa soundfile pydub faster-whisper whisper-timestamped wavmark inflect unidecode eng_to_ipa pypinyin cn2an jieba langid
  # the checkpoint link in the OpenVoice docs (an S3 bucket) no longer exists; the converter is on Hugging Face (MIT):
  #   https://huggingface.co/myshell-ai/OpenVoiceV2  -> converter/checkpoint.pth and converter/config.json
  python3 scripts/voice-harness/openvoice-convert.py --openvoice OpenVoice --converter DIR_WITH_CHECKPOINT_AND_CONFIG \\
      --reference owner-voice.wav --source dilara-news-1.mp3 --out converted.wav

The reference should be 30 to 90 seconds of the owner's clean recording. Prints the CPU seconds used for the two steps.
"""
import argparse
import os
import subprocess
import sys
import tempfile
import time


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--openvoice", required=True, help="path of the OpenVoice checkout")
    ap.add_argument("--converter", required=True, help="folder with checkpoint.pth and config.json")
    ap.add_argument("--reference", required=True)
    ap.add_argument("--source", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--message", default="default", help="text hidden in the output by the library's WavMark watermark (it always adds one)")
    ap.add_argument("--threads", type=int, default=0, help="torch CPU threads (0 = default)")
    args = ap.parse_args()

    sys.path.insert(0, args.openvoice)
    import torch
    from openvoice.api import ToneColorConverter

    if args.threads:
        torch.set_num_threads(args.threads)
    converter = ToneColorConverter(os.path.join(args.converter, "config.json"), device="cpu")
    converter.load_ckpt(os.path.join(args.converter, "checkpoint.pth"))

    def embedding(path: str, tmp: str, tag: str):
        # OpenVoice's own se_extractor splits with silero VAD (torch.hub, needs GitHub) or with a Whisper model it
        # hard-codes to CUDA. Clean speech needs neither: cut it into 15 s wav pieces with ffmpeg and embed those.
        folder = os.path.join(tmp, tag)
        os.makedirs(folder)
        subprocess.run(
            ["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", "22050", "-f", "segment", "-segment_time", "15", os.path.join(folder, "%03d.wav")],
            check=True,
        )
        pieces = sorted(os.path.join(folder, f) for f in os.listdir(folder))
        return converter.extract_se(pieces)

    with tempfile.TemporaryDirectory() as tmp:
        t = time.time()
        target_se = embedding(args.reference, tmp, "ref")
        t_target = time.time() - t
        t = time.time()
        source_se = embedding(args.source, tmp, "src")
        t_source = time.time() - t
        t = time.time()
        converter.convert(
            audio_src_path=args.source,
            src_se=source_se,
            tgt_se=target_se,
            output_path=args.out,
            message=args.message,
        )
        t_convert = time.time() - t
    print(f"reference embedding {t_target:.1f} s, source embedding {t_source:.1f} s, conversion {t_convert:.1f} s")


if __name__ == "__main__":
    main()
