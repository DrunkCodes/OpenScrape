FROM apify/actor-node-playwright:20

# Copy package files first
COPY package*.json ./

# Run npm installs and Playwright browser installation as root.
# The base image runs as non-root "myuser" by default.
# Playwright's `--with-deps` needs to install system packages, which requires root.
# Running as root avoids "su: Authentication failure" during browser install.
USER root

# Install all dependencies (prod + dev) as root so that
# - devDependencies like typescript are available for `npm run build`
# - playwright system deps can be installed without su failures
RUN npm --quiet set progress=false \
 && npm install --include=dev \
 && npx playwright install-deps chromium \
 && npx playwright install chromium

# Switch back to non-root user
USER myuser

# Copy the rest of the source code with correct ownership
COPY --chown=myuser:myuser . ./

# Make start.sh executable
RUN chmod +x start.sh

RUN npm run build

CMD ./start.sh

