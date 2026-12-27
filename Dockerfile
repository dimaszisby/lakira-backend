# Every stage starts from one exact Node release, by digest (ADR-0147). Dependabot proposes the
# next release (.github/dependabot.yml); a change by hand changes all three lines.

# ── Stage 1: build ──────────────────────────────────────────────────────────
FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ── Stage 2: the packages the app runs ──────────────────────────────────────
FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS dependencies
WORKDIR /app
COPY package*.json ./
# `prepare` runs husky, a devDependency that --omit=dev does not install, so it
# fails with 127. Drop only that script here; --ignore-scripts would also skip
# bcrypt's install step and ship an image without its native binary.
RUN npm pkg delete scripts.prepare && npm ci --omit=dev

# ── Stage 3: runtime ────────────────────────────────────────────────────────
FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS runtime
# Fail safe (ADR-0050): without this, NODE_ENV defaults to development and every
# ADR-0036 startup refusal is off. A runtime value still wins, so staging sets
# NODE_ENV=staging. Runtime stage only: the build stage's npm ci needs devDependencies.
ENV NODE_ENV=production
# Alpine's fixes since the base was built. The package managers go: the app runs none, and
# most of the flaws a scan listed were in npm's own packages.
RUN apk upgrade --no-cache \
  && apk add --no-cache dumb-init \
  && rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=dependencies /app/package.json ./
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
ENTRYPOINT ["dumb-init", "--"]
# The preload does nothing until OTEL_EXPORTER_OTLP_ENDPOINT is set (ADR-0149).
CMD ["node", "--import", "./dist/instrument.js", "dist/server.js"]
