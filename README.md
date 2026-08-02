# Famileo Gazette Automation

Self-hosted Node.js app: drop family photos in a shared **Google Drive** folder, caption them in a private dashboard, then publish to [Famileo](https://www.famileo.com/) gazettes.

```text
Google Drive → poller → review queue → dashboard → Famileo wall(s)
```

HEIC (iPhone) → JPEG, EXIF date/time kept when present, live gazette quotas. Google Photos albums are not supported as an inbox (API limited after March 2025).

## Features

- Shared Drive inbox (JPG, PNG, WEBP, GIF, HEIC/HEIF)
- Password-protected caption UI (🇫🇷 / 🇬🇧)
- Multi-gazette publish + quota meters
- Docker / Portainer ready (`UI_LANG=fr|en`)

## Setup secrets

Do not commit these files (see `.gitignore`).

### 1. `.env`

```bash
cp .env.example .env
```

| Variable | Value |
| --- | --- |
| `DASHBOARD_PASSWORD` | Strong password for the review UI |
| `DRIVE_FOLDER_ID` | ID from the Drive URL: `…/folders/<ID>` |
| `FAMILEO_PAD_NAMES` | Exact gazette names, comma-separated |
| `UI_LANG` | Default UI language: `fr` or `en` (flags in the UI still switch) |

### 2. Google service account

1. [Google Cloud Console](https://console.cloud.google.com/) → enable **Drive API**
2. Create a service account → **Keys** → JSON
3. Save as `credentials.json` (or set `GOOGLE_SERVICE_ACCOUNT_FILE` to the downloaded path)
4. Share the Drive inbox folder with the service-account email, and with family members who upload photos

### 3. Famileo session

One interactive login (reCAPTCHA). Password is not stored in `.env`:

```bash
npm install
npx playwright install chromium
npm run famileo:login
```

Session cookies go to `auth/famileo-state.json`. Re-run if publishes redirect to login.

| Keep private | Contains |
| --- | --- |
| `.env` | Passwords and IDs |
| `credentials.json` / `gen-lang-client-*.json` | Google private key |
| `auth/` | Famileo session |
| `data/` | Photos + SQLite DB |

## Run (Docker)

```bash
cp .env.example .env   # fill secrets above
npm run famileo:login
docker compose up -d --build
```

Dashboard: `http://<host>:3210`  
Portainer and full details: [docs/setup.md](docs/setup.md)

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm start` | Run locally (no Docker) |
| `npm run famileo:login` | Save Famileo session |
| `npm run famileo:verify` | Check session / pads |
| `npm test` | Unit tests |
| `docker compose up -d --build` | Start the stack |

## License

[MIT](LICENSE)
