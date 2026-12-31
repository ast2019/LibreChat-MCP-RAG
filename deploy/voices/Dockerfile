# HiveGPT voices service (route B of the studio voices): OpenVoice v2 tone-colour converter on
# CPU. It takes Persian speech from the separate `piper` service (HTTP only) and moves its
# timbre to a recording the owner uploaded in the back office.
# Build from the repository root or from this folder:
#   docker build -f deploy/voices/Dockerfile deploy/voices -t hivegpt-voices
# The network is needed only while building (pip, OpenVoice source, converter checkpoint); at run
# time the service needs nothing outside the compose network. The container is NOT isolated:
# since 0.40.63 compose has no internal network (Coolify puts every service on one network with
# outbound access), so the token and the api being its only caller are what protect it.
FROM python:3.11-slim-bookworm

# OpenVoice commit and converter files are pinned; the build fails if a checksum differs.
ARG OPENVOICE_COMMIT=74a1d147b17a8c3092dd5430504bd83ef6c7eb23
ARG CONVERTER_REV=f36e7edfe1684461a8343844af60babc2efbb727
ARG CHECKPOINT_SHA256=9652c27e92b6b2a91632590ac9962ef7ae2b712e5c5b7f4c34ec55ee2b37ab9e
ARG CONFIG_SHA256=9dfff60350b8c63f2c664efd92a61b2516efb22671466960f0e5dfebd881fa47
# CPU torch, pinned. 2.6.0 is the first release that loads with weights_only=True by default (the
# pinned checkpoint's pickle needs nothing else, see engine.py) and fixes CVE-2025-32434; it is built
# against the numpy 2 ABI (numpy 2.4.6 in requirements.txt) and still has the APIs this OpenVoice
# commit calls (torch.stft(return_complex=False), torch.nn.utils.weight_norm), both deprecated
# later. torchaudio is not installed: neither OpenVoice at this commit nor this service imports it.
# `python smoke.py --engine` below fails the build when this set does not convert.
ARG TORCH_VERSION=2.6.0

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg libsndfile1 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir "torch==${TORCH_VERSION}+cpu" --index-url https://download.pytorch.org/whl/cpu \
  && pip install --no-cache-dir -r requirements.txt \
  && python -c "import torch, sys; v = torch.__version__; sys.exit(0 if v.split('+')[0] == '${TORCH_VERSION}' else 'torch ' + v + ' is not the pinned ${TORCH_VERSION}')"

# OpenVoice (MIT): only its Python package is used, from a pinned commit.
RUN mkdir -p /opt/openvoice \
  && curl -fsSL "https://github.com/myshell-ai/OpenVoice/archive/${OPENVOICE_COMMIT}.tar.gz" \
    | tar -xz -C /opt/openvoice --strip-components=1 \
  && test -f /opt/openvoice/openvoice/api.py

# Converter checkpoint and config (MIT), https://huggingface.co/myshell-ai/OpenVoiceV2
RUN mkdir -p /opt/converter \
  && curl -fsSL -o /opt/converter/checkpoint.pth "https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/${CONVERTER_REV}/converter/checkpoint.pth" \
  && curl -fsSL -o /opt/converter/config.json "https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/${CONVERTER_REV}/converter/config.json" \
  && echo "${CHECKPOINT_SHA256}  /opt/converter/checkpoint.pth" | sha256sum -c - \
  && echo "${CONFIG_SHA256}  /opt/converter/config.json" | sha256sum -c -

COPY app.py engine.py server.py smoke.py LICENSES.md ./
# Fails the build when ffmpeg/ffprobe reject the arguments app.py uses, or when torch, numpy and
# librosa do not load the converter and convert one generated tone (see smoke.py). NUMBA_CACHE_DIR
# points at a throwaway folder so the build leaves no cache in the image.
RUN python smoke.py \
  && NUMBA_CACHE_DIR=/tmp/numba-build python smoke.py --engine --openvoice /opt/openvoice --converter /opt/converter \
  && rm -rf /tmp/numba-build

RUN useradd --system --uid 10001 --no-create-home voices
USER voices

ENV OPENVOICE_DIR=/opt/openvoice \
  CONVERTER_DIR=/opt/converter \
  VOICES_REF_DIR=/tmp/refs \
  VOICES_PORT=3400 \
  PYTHONUNBUFFERED=1 \
  PYTHONDONTWRITEBYTECODE=1 \
  OMP_NUM_THREADS=4 \
  NUMBA_CACHE_DIR=/tmp/numba
EXPOSE 3400
CMD ["python", "server.py"]
