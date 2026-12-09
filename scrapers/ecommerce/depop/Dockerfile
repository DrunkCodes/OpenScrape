FROM apify/actor-node-playwright-chrome:22

COPY --chown=myuser:myuser package*.json ./

RUN rm -rf node_modules \
    && npm --quiet set progress=false \
    && npm install --include=dev --no-audit \
    && echo "Installed NPM packages:" \
    && (npm list --include=dev || true)

COPY --chown=myuser:myuser . ./

RUN npm run build

USER myuser

CMD ["node", "scripts/apify-entrypoint.mjs"]
