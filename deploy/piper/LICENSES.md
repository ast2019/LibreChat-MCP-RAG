# Bundled code and assets in the piper service

This container is separate from the voices service on purpose: Piper is GPL-3.0-or-later, so it
runs only here and is reached over HTTP (`POST /v1/speak`). No other HiveGPT code imports or links it.

| Asset | Where | Source | License |
| --- | --- | --- | --- |
| piper-tts 1.9.1 | pip, in the image | https://pypi.org/project/piper-tts/ , source: https://github.com/OHF-Voice/piper1-gpl | GPL-3.0-or-later |
| Voice `fa_IR-amir-medium` (`.onnx`, `.onnx.json`) | `/opt/voices` | https://huggingface.co/rhasspy/piper-voices/tree/main/fa/fa_IR/amir/medium | Dataset licence CC0 (model card: dataset https://datacula.com/tts-databases, finetuned from the CC0 `rdh` nl_BE base) |
| Voice `fa_IR-ganji-medium` (`.onnx`, `.onnx.json`) | `/opt/voices` | https://huggingface.co/rhasspy/piper-voices/tree/main/fa/fa_IR/ganji/medium | Dataset licence CC0 (model card: dataset https://tts.datacula.com/, finetuned from `amir`) |

SHA-256 of the files (checked at build): `amir` onnx `e8c2f4c8...efe443`, json `fd8f253e...969130`;
`ganji` onnx `6a98504b...78e6cae`, json `9d3e0c0c...c465`. The full values are in the Dockerfile.

Not bundled, never to be added: `gyro` and `magnoliasis` (the other fa_IR voices; their datasets
are not CC0, so they are left out), and `ganji_adabi`, `reza_ibrahim` (not reviewed).
The server accepts only `amir` and `ganji` and a test fails if that list grows.

## GPL notice and source

Piper is free software under the GNU General Public License, version 3 or (at your option) any
later version, and comes with no warranty. The licence text is at
https://www.gnu.org/licenses/gpl-3.0.html. The corresponding source of the installed version is
the `piper-tts` 1.9.1 sdist on PyPI (https://pypi.org/project/piper-tts/1.9.1/#files) and the
repository above. If you ship this image to anyone outside the company, offer them that source.
The HTTP server in `server.py` is a separate program that starts Piper as a command and talks to it
through files and standard input; it is part of this container only.
