# Runtime image with the bundled collection engine. Runs stay light: one
# page at a time, rows stream to the dataset as collected.
FROM apify/actor-node-playwright:22

COPY --chown=myuser:myuser package*.json ./

RUN rm -rf node_modules \
    && npm --quiet set progress=false \
    && npm install --include=dev --no-audit \
    && npx -y playwright-core@1.49.1 install chromium \
    && echo "Installed NPM packages:" \
    && (npm list --include=dev || true)

COPY --chown=myuser:myuser . ./

RUN npm run build

USER myuser

CMD ["node", "scripts/apify-entrypoint.mjs"]
