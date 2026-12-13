# HiveGPT voices service (route B of the studio voices): OpenVoice v2 tone-colour converter on
# CPU. It takes Persian speech from the separate `piper` service (HTTP only) and moves its
# timbre to a recording the owner uploaded in the back office.
# Build from the repository root or from this folder:
#   docker build -f deploy/voices/Dockerfile deploy/voices -t hivegpt-voices
# The network is used only while building (pip, OpenVoice source, converter checkpoint). At run
# time the container sits on an internal network with no route out and needs nothing.
FROM python:3.11-slim-bookworm

# OpenVoice commit and converter files are pinned; the build fails if a checksum differs.
ARG OPENVOICE_COMMIT=74a1d147b17a8c3092dd5430504bd83ef6c7eb23
ARG CONVERTER_REV=f36e7edfe1684461a8343844af60babc2efbb727
ARG CHECKPOINT_SHA256=9652c27e92b6b2a91632590ac9962ef7ae2b712e5c5b7f4c34ec55ee2b37ab9e
ARG CONFIG_SHA256=9dfff60350b8c63f2c664efd92a61b2516efb22671466960f0e5dfebd881fa47

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg libsndfile1 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu \
  && pip install --no-cache-dir -r requirements.txt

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
# Fails the build when ffmpeg/ffprobe reject the arguments app.py uses (see smoke.py)
RUN python smoke.py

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
