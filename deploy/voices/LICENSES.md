# Bundled code and assets in the voices service

| Asset | Where | Source | License |
| --- | --- | --- | --- |
| OpenVoice (Python package `openvoice`, commit `74a1d147b17a`) | `/opt/openvoice` | https://github.com/myshell-ai/OpenVoice | MIT, Copyright 2024 MyShell.ai |
| OpenVoice v2 tone-colour converter (`converter/checkpoint.pth`, `converter/config.json`, repo revision `f36e7edf`) | `/opt/converter` | https://huggingface.co/myshell-ai/OpenVoiceV2 | MIT (model card) |
| PyTorch (CPU wheels) | pip | https://pytorch.org | BSD-3-Clause |
| librosa, soundfile, scipy, numba, numpy, inflect, Unidecode, eng_to_ipa, pypinyin, cn2an, jieba | pip, see `requirements.txt` | PyPI | permissive licences (ISC, BSD, MIT); eng_to_ipa is MIT; check `pip show` for the exact text |
| ffmpeg / ffprobe | Debian package | https://ffmpeg.org | LGPL/GPL as built by Debian; run as a separate program by argv, never linked |

The checkpoint and config are verified by SHA-256 at build (values in the Dockerfile).
The WavMark watermark that OpenVoice adds to every conversion is switched off (the MIT licence
does not require it), so wavmark is not installed. Output is therefore unmarked.

Piper (GPL-3.0-or-later) is NOT part of this image: Persian base speech comes from the `piper`
service over HTTP. See `deploy/piper/LICENSES.md`.
