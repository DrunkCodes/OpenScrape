FROM apify/actor-node:22

COPY --chown=myuser:myuser package*.json ./

RUN npm --quiet set progress=false \
    && npm install --omit=dev --no-audit \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev || true)

COPY --chown=myuser:myuser . ./

# TypeScript is a devDependency; install it briefly for the build, then prune.
RUN npm install --include=dev --no-audit --no-fund \
    && npm run build \
    && npm prune --omit=dev

CMD ["node", "scripts/apify-entrypoint.mjs"]
