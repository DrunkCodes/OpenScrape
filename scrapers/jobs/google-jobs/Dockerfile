FROM apify/actor-node-playwright:22

# Browsers are pre-installed in the base image; skip redundant download on npm install.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

COPY --chown=myuser:myuser package*.json ./

RUN rm -rf node_modules \
    && npm --quiet set progress=false \
    && npm install --include=dev --no-audit \
    && echo "Installed NPM packages:" \
    && (npm list --include=dev || true) \
    && chown -R myuser:myuser .

COPY --chown=myuser:myuser . ./

RUN npm run build \
    && chown -R myuser:myuser .

USER myuser

CMD ["node", "scripts/apify-entrypoint.mjs"]