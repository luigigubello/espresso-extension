# Development environment. The host only needs Docker: use ./dev, not this file directly.
#
# Dependencies live in /work/node_modules and the repository is mounted on
# /work/app. Node, npm and tsc look for node_modules in parent directories, so
# nothing is ever installed in the repository itself.

# The hash covers every architecture. Dependabot updates it, or by hand:
# docker buildx imagetools inspect node:26-trixie-slim
FROM node:26-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS dev
RUN apt-get update \
  && apt-get install -y --no-install-recommends zip \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /work
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
ENV HOME=/tmp NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /work/app
USER node

# Adds Chromium (the build pinned by playwright-core) for ./dev e2e.
FROM dev AS e2e
USER root
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
RUN /work/node_modules/.bin/playwright-core install --with-deps --no-shell chromium \
  && rm -rf /var/lib/apt/lists/*
USER node

# Adds Mozilla's add-on linter for ./dev lint-firefox.
FROM dev AS lint
ARG WEB_EXT_VERSION=10.10.0
USER root
RUN npm install --global --ignore-scripts --no-audit --no-fund "web-ext@${WEB_EXT_VERSION}"
USER node

# Trains and checks the neural network of model/, for ./dev train and model-check.
# The logos to learn come from two collections in the public domain (CC0), at a
# fixed commit. Nothing of this image ships with the extension, except the result.
FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS model
RUN apt-get update \
  && apt-get install -y --no-install-recommends libcairo2 fonts-dejavu-core fonts-liberation2 fonts-noto-core \
  && rm -rf /var/lib/apt/lists/*
COPY model/requirements.txt /tmp/
RUN pip install --no-cache-dir --require-hashes --only-binary=:all: -r /tmp/requirements.txt
ADD https://github.com/gilbarbara/logos.git#875d71c5a8e4aa90a33f8b3ea15b8945de9cc183 /data/logos
ADD https://github.com/simple-icons/simple-icons.git#a56f8babc90e9b2b3c86197e2f3e65a9cd08f49f /data/simple-icons
ENV HOME=/tmp PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /work/app
