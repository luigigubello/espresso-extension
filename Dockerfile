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
