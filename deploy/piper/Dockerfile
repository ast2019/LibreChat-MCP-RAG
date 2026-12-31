# HiveGPT piper service: Persian base speech (Piper TTS, GPL-3.0-or-later) for the voices service.
# Piper runs only in this container; the voices service calls it over HTTP and never imports it.
# Build:  docker build -f deploy/piper/Dockerfile deploy/piper -t hivegpt-piper
# The network is needed only while building (pip, voice models); at run time the service needs
# nothing outside the compose network. It is NOT isolated: since 0.40.63 compose has no internal
# network (Coolify gives every service outbound access), so its token is what protects it.
FROM python:3.11-slim-bookworm

ARG PIPER_VERSION=1.9.1
# fa_IR voices from https://huggingface.co/rhasspy/piper-voices (both CC0 datasets). gyro and
# magnoliasis are NOT downloaded. The build fails if a checksum differs.
ARG VOICES_REV=5e5cbfd83ff2692b1220d72e3effc4a4a62c6dd7
ARG AMIR_ONNX_SHA256=e8c2f4c8381bec787bec81cedf6d0b32ddeb5eaeb136cc1c554014614eefe443
ARG AMIR_JSON_SHA256=fd8f253ea8b1233416d13fecc224ac72aede19e6eaf10a8ec9002dae46969130
ARG GANJI_ONNX_SHA256=6a98504bb77dc2fd3a863c977d37e67a6a525fdf661917385d569a3ff78e6cae
ARG GANJI_JSON_SHA256=9d3e0c0cf00156d8bf38fb7f96bdfbcb21911b37e062a328da0632e3c2cbc465

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir "piper-tts==${PIPER_VERSION}"

RUN mkdir -p /opt/voices && cd /opt/voices \
  && for v in amir ganji; do \
    for f in "fa_IR-${v}-medium.onnx" "fa_IR-${v}-medium.onnx.json"; do \
      curl -fsSL -O "https://huggingface.co/rhasspy/piper-voices/resolve/${VOICES_REV}/fa/fa_IR/${v}/medium/${f}"; \
    done; \
  done \
  && echo "${AMIR_ONNX_SHA256}  fa_IR-amir-medium.onnx" | sha256sum -c - \
  && echo "${AMIR_JSON_SHA256}  fa_IR-amir-medium.onnx.json" | sha256sum -c - \
  && echo "${GANJI_ONNX_SHA256}  fa_IR-ganji-medium.onnx" | sha256sum -c - \
  && echo "${GANJI_JSON_SHA256}  fa_IR-ganji-medium.onnx.json" | sha256sum -c -

WORKDIR /app
COPY server.py LICENSES.md ./

RUN useradd --system --uid 10002 --no-create-home piper
USER piper

ENV PIPER_MODELS_DIR=/opt/voices \
  PIPER_PORT=3500 \
  PYTHONUNBUFFERED=1 \
  PYTHONDONTWRITEBYTECODE=1
EXPOSE 3500
CMD ["python", "server.py"]
