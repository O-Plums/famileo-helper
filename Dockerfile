# Playwright base image includes Chromium + system deps.
# Keep the tag in sync with package-lock.json playwright version.
FROM mcr.microsoft.com/playwright:v1.62.1-jammy

WORKDIR /app

COPY package.json package-lock.json ./
# better-sqlite3 needs a native compile (no prebuild for this Node yet)
RUN apt-get update \
  && apt-get install -y --no-install-recommends build-essential python3 \
  && npm ci --omit=dev \
  && apt-get purge -y --auto-remove build-essential \
  && rm -rf /var/lib/apt/lists/*

COPY src ./src
COPY public ./public
COPY scripts ./scripts

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3210 \
    DATA_DIR=/data \
    FAMILEO_AUTH_STATE_FILE=/auth/famileo-state.json \
    GOOGLE_SERVICE_ACCOUNT_FILE=/secrets/credentials.json \
    FAMILEO_HEADLESS=true \
    UI_LANG=fr

EXPOSE 3210

CMD ["node", "src/index.js"]
