FROM apify/actor-node-playwright:22

COPY --chown=myuser:myuser package*.json ./

RUN npm --quiet set progress=false \
    && npm install --include=dev --no-audit \
    && echo "Installed NPM packages:" \
    && (npm list --include=dev || true)

COPY --chown=myuser:myuser . ./

RUN rm -rf dist tsconfig.tsbuildinfo && npm run build

CMD ["node", "scripts/apify-entrypoint.mjs"]
