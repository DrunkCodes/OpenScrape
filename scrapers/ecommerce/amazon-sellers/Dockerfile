FROM apify/actor-node:22

COPY --chown=myuser:myuser package*.json ./

RUN rm -rf node_modules \
    && npm --quiet set progress=false \
    && npm install --include=dev --no-audit \
    && echo "Installed NPM packages:" \
    && (npm list --include=dev || true) \
    && chown -R myuser:myuser /usr/src/app

COPY --chown=myuser:myuser . ./

RUN npm run build \
    && chown -R myuser:myuser /usr/src/app

USER myuser

CMD ["node", "scripts/apify-entrypoint.mjs"]
