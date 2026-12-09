# Playwright + Chrome base (WORKDIR /home/myuser, user myuser)
# https://docs.apify.com/sdk/js/docs/guides/docker-images
FROM apify/actor-node-playwright-chrome:22 AS builder

COPY --chown=myuser:myuser package*.json ./

# Install all deps (including TypeScript) for the build
RUN npm --quiet set progress=false \
    && npm install --include=dev --omit=optional --no-audit

COPY --chown=myuser:myuser . ./

RUN npm run build

# ── Runtime image ──────────────────────────────────────────────────
FROM apify/actor-node-playwright-chrome:22

COPY --chown=myuser:myuser package*.json ./

# Production deps only; browsers come from the base image
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm --quiet set progress=false \
    && npm install --omit=dev --omit=optional --no-audit \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && rm -rf ~/.npm

# Compiled JS from builder
COPY --from=builder --chown=myuser:myuser /home/myuser/dist ./dist

# Source, scripts, .actor metadata
COPY --chown=myuser:myuser . ./

CMD ["node", "scripts/apify-entrypoint.mjs"]
