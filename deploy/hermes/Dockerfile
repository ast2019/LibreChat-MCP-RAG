# HiveGPT's Hermes Agent supervisor: one `hermes gateway` per enabled user, each under its own
# uid and home, in a container without a network (compose: network_mode none). The users' Hermes
# reach the model and the web only through loopback bridges to the hermes_egress service.
#
# Hermes Agent v1.1.2 (NousResearch, MIT), pinned by digest. Update the tag and digest together
# on purpose, then check docs/saas/hermes-fa.md («به‌روزرسانی Hermes»).
# Node for the supervisor comes from the official image of the same Debian (trixie).
FROM node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS node

FROM nousresearch/hermes-agent:v1.1.2@sha256:9f8dd7b15c93167a77a9fc0b72eca822d1ff35c322f5cdd0381c3bb18ca3d312
USER root
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /srv/supervisor
COPY package.json ./
COPY src ./src
ENV NODE_ENV=production \
    HERMES_BIN=/opt/hermes/.venv/bin/hermes \
    HERMES_DATA_DIR=/data \
    HERMES_RUN_DIR=/run/hermes
# Root only to give each user their own uid (SETUID/SETGID); compose drops every other
# capability. The users' processes never run as root.
ENTRYPOINT ["/usr/local/bin/node", "/srv/supervisor/src/server.mjs"]
CMD []
