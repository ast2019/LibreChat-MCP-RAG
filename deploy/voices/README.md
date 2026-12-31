# Voices service (route B of the studio voices)

OpenVoice v2 tone-colour converter on CPU, behind a small HTTP server. The api (`packages/api/src/clip/studio/selfhosted.ts`) uploads the owner's recording once, then asks for speech: the `piper` service (`deploy/piper`, GPL, separate container) makes base Persian speech with the CC0 voice `amir` or `ganji`, and this service moves its timbre to the recording. It does not control tone (news, warm) and it does not read Persian itself.

## Contract

| Call | Meaning |
| --- | --- |
| `GET /health` | no token |
| `GET /health?deep=1` | token; `{ok, engine:{torch, numpy, librosa, checkpoint}, piper:{reachable, voices}, voices}`; `ok` is true when the converter checkpoint loaded and piper answers. Shown in the back office «صداها» («بررسی سرویس») and in the debug share (`voices`) |
| `PUT /v1/reference/<sha256>` | body is the raw recording; must hash to `<sha256>`; answers `{sha256, seconds}`; speaker embedding cached as `<sha256>.pth` on the tmpfs |
| `DELETE /v1/reference/<sha256>` | 404 when unknown |
| `POST /v1/speak` | `{text, lang:'fa', reference, voice:'amir'\|'ganji'}` answers `audio/wav` |

Bearer token `VOICES_SERVICE_TOKEN` (32+ characters, constant-time compare). Errors are `{error:{code}}`: 401, 400 (`bad_audio`, `bad_text`, `hash_mismatch`), 404 `reference_missing`, 413, 422 `unsupported_lang`, 429 `busy` (queue full), 503 `queue_timeout`, 502 `base_voice_failed`. Text, audio and hashes are never logged; the access log is `METHOD route status`. ffmpeg is called by argv, never through a shell.

Limits (environment): `VOICES_MAX_CONCURRENT` (default 1), `VOICES_MAX_QUEUE` (4), `VOICES_THREADS` (torch threads), `VOICES_MAX_REFERENCE_MB` (100), `VOICES_MAX_TEXT_CHARS` (6000), `VOICES_QUEUE_TIMEOUT_S` (60), `VOICES_FFMPEG_TIMEOUT_S`, `VOICES_PIPER_TIMEOUT_S`, `VOICES_HEALTH_TIMEOUT_S` (3, the piper check of the deep health).

Timeouts fit inside each other: the api gives each call `clipTools.studioVoices.selfhosted.timeoutSec` (120 s) and sends it as `X-Request-Timeout-Ms`; the service waits for a slot at most half of that (and never more than `VOICES_QUEUE_TIMEOUT_S`), so a busy service answers 503 `queue_timeout` while the api is still listening. Before 0.40.74 the setting was not read (the api always waited 120 s) and the queue waited 120 s too.

Things to know:
- Only Persian (`lang: 'fa'`) is served: no English base voice is bundled, so `en` answers 422 and that route-B voice cannot read English text.
- The embeddings live on the tmpfs, so after a container restart `speak` answers 404 `reference_missing` until the recording is uploaded again (use "build" in the back office).
- The WavMark watermark OpenVoice adds is switched off (see `LICENSES.md`).
- ffmpeg cuts the recording into 15 s pieces. A last piece under 1 s is joined to the one before it (a 30.01 s file used to leave a 10 ms piece, and OpenVoice's reflect padding fails on 384 samples or less); a whole recording under 0.1 s is `bad_audio`.
- torch is pinned (`ARG TORCH_VERSION=2.6.0`, CPU wheel) and the build runs `smoke.py --engine`: the converter checkpoint must load with no missing key and convert a generated tone, or the image is not built. torchaudio is not installed: nothing imports it.
- The checkpoint is loaded with `torch.load(weights_only=True)`; its pickle holds only `OrderedDict`, `FloatStorage` and `_rebuild_tensor_v2` (checked on the pinned file).

## Tests

```
cd deploy/voices && python3 -m unittest discover test      # fakes only, no model, no network
cd deploy/piper  && python3 -m unittest discover test      # fake piper binary
VOICES_E2E=1 OPENVOICE_DIR=... CONVERTER_DIR=... VOICES_E2E_REFERENCE=ref.wav VOICES_E2E_SOURCE=base.wav \
  python3 -m unittest test.test_e2e                        # real conversion, skipped by default
```

## Run on production

1. Set `SERVICE_HEX_64_VOICES` and `SERVICE_HEX_64_PIPER` (`openssl rand -hex 32`); optional limits `VOICES_CPUS` (8), `VOICES_MEMORY` (16g), `VOICES_THREADS` (8), `PIPER_CPUS` (2), `PIPER_MEMORY` (2g).
2. Build and start: `docker compose build voices piper && docker compose up -d voices piper api`.
3. Network: since 0.40.63 the containers are not on an internal network (Coolify puts every service on one network with outbound access). They need nothing outside at run time; what protects them is the token (`SERVICE_HEX_64_VOICES`, `SERVICE_HEX_64_PIPER`) and having no public domain. Leave their domains empty in Coolify.
4. Health: `docker compose exec voices python -c "import os,urllib.request as u;r=u.Request('http://localhost:3400/health?deep=1',headers={'Authorization':'Bearer '+os.environ['VOICES_SERVICE_TOKEN']});print(u.urlopen(r).read().decode())"` must print `"ok": true`, the torch, numpy and librosa versions, `"checkpoint": true` and `"piper": {"reachable": true, ...}`. The same is in the back office «صداها» («بررسی سرویس»).
5. In the back office, turn on `clipTools.studioVoices`, upload a 30 to 90 s clean recording, press build, and listen to sample A (ElevenLabs) and sample B (this service); choose a route and publish.
6. Measure: CPU seconds for the reference embedding and for a 10 s sample (`scripts/voice-harness/openvoice-convert.py` prints them for the same code). Set `VOICES_MAX_CONCURRENT` and `VOICES_THREADS` from the result.

## Not verified when this was written

No container image was built and `docker compose up` was not run (no docker daemon). No real OpenVoice conversion ran, so quality, CPU time and the memory of the 16g limit are unmeasured, and the pinned set (torch 2.6.0 CPU with `requirements.txt`) has not been installed in an image. Since 0.40.74 the image build itself runs one real conversion (`smoke.py --engine`), so a broken set fails `docker compose build voices` instead of every build in production. The piper command line was run locally with the real `amir` model (piper-tts 1.9.1) and produced audio. Everything else is covered by unit tests with fakes.

## Backups

The uploaded recordings live in the `clip-voices` volume (api only, `/data/clip-voices`). Database rows point at those files, so back the volume up together with the database. Losing it leaves voices that cannot be rebuilt.
