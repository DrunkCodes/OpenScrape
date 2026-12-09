# Runtime image with the bundled engine and the matching Playwright version.
# The Playwright version here must stay in sync with `playwright` in package.json.
FROM apify/actor-node-playwright-chrome:22-1.63.0

# Install dependencies first so they are cached between builds.
COPY --chown=myuser:myuser package*.json ./

RUN npm --quiet set progress=false \
    && npm install --include=dev --no-audit --no-fund \
    && echo "Installed NPM packages:" \
    && (npm list --include=dev || true) \
    && echo "Node.js version:" \
    && node --version

COPY --chown=myuser:myuser . ./

# Compile TypeScript to dist/ so the entrypoint can load it.
RUN npm run build

CMD ["node", "scripts/apify-entrypoint.mjs"]
