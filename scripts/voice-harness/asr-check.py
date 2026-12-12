"""Round-trip intelligibility check: Whisper transcribes each sample and the word error rate against the source text is printed.

This is a proxy, not the listening test: Whisper makes its own mistakes, it ignores prosody, naturalness and voice
likeness, and numbers or Latin names are written in forms that count as errors. Use it to catch a voice that is plainly
unintelligible before spending listeners' time, and compare voices with each other, not with a threshold.

  pip install faster-whisper
  python3 scripts/voice-harness/asr-check.py DIR [DIR ...] [--model small]

Each DIR holds samples.json and texts.json written by `harness.mjs samples`. Prints one line per voice and text,
then the mean per voice with and without the numbers text.
"""
import json
import re
import sys
from pathlib import Path

DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")


def normalize(text: str) -> list[str]:
    text = text.translate(DIGITS).replace("\u200c", " ").replace("ي", "ی").replace("ك", "ک")
    text = re.sub(r"[\u064b-\u0652\u0640]", "", text)
    text = re.sub(r"[.,،؛:؟?!«»\"'()\-/٬٫]", " ", text)
    return text.lower().split()


def wer(ref: list[str], hyp: list[str]) -> float:
    d = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        prev, d[0] = d[0], i
        for j, h in enumerate(hyp, 1):
            cur = min(d[j] + 1, d[j - 1] + 1, prev + (r != h))
            prev, d[j] = d[j], cur
    return d[len(hyp)] / max(1, len(ref))


def main(argv: list[str]) -> None:
    model_name = "small"
    if "--model" in argv:
        i = argv.index("--model")
        model_name = argv[i + 1]
        argv = argv[:i] + argv[i + 2:]
    from faster_whisper import WhisperModel

    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    print(f"model: whisper {model_name} (int8, CPU), language fa, beam 5")
    for d in map(Path, argv):
        texts = {t["id"]: t["text"] for t in json.loads((d / "texts.json").read_text(encoding="utf-8"))}
        samples = [s for s in json.loads((d / "samples.json").read_text(encoding="utf-8")) if s["status"] == "ok"]
        scores: dict[str, float] = {}
        for s in samples:
            segments, _ = model.transcribe(str(d / s["file"]), language="fa", beam_size=5, vad_filter=False)
            hyp = normalize(" ".join(seg.text for seg in segments))
            w = wer(normalize(texts[s["textId"]]), hyp)
            scores[s["textId"]] = w
            print(f'{s["voice"]:16} {s["textId"]:10} WER {w:5.2f}')
        if scores:
            rest = [v for k, v in scores.items() if k != "numbers-1"]
            print(f'{samples[0]["voice"]:16} mean WER {sum(scores.values()) / len(scores):.2f}, without numbers-1 {sum(rest) / max(1, len(rest)):.2f}')


if __name__ == "__main__":
    main(sys.argv[1:])
