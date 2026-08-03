# Famileo Gazette Automation — setup

1. Relatives add photos to one shared Google Drive folder (JPG, PNG, WEBP, GIF, **HEIC/HEIF**).
2. The container imports them into a private review dashboard (HEIC → JPEG).
3. You caption and publish to Famileo.

## Requirements

- Docker + Docker Compose
- Shared Google Drive folder
- Famileo account
- One machine with a browser for the one-time Famileo login (reCAPTCHA)

## Quick start

```bash
git clone https://github.com/O-Plums/famileo-helper.git
cd famileo-helper
cp .env.example .env
```

### 1. Edit `.env`

| Variable | Purpose |
| --- | --- |
| `DASHBOARD_PASSWORD` | Review UI password |
| `DRIVE_FOLDER_ID` | From Drive URL `…/folders/<ID>` |
| `FAMILEO_PAD_NAMES` | Exact gazette names, comma-separated |
| `UI_LANG` | `fr` or `en` |
| `PORT` | Host port (default `3210`) |

### 2. Google `credentials.json`

1. Google Cloud → enable **Drive API**
2. Service account → Keys → JSON
3. Save as **`credentials.json`** in the project root
4. Share the Drive inbox folder with the service-account email

### 3. Famileo session → `auth/famileo-state.json`

```bash
npm install
npx playwright install chromium
npm run famileo:login
```

Or copy an existing `auth/famileo-state.json` into the project.

**Renewal without SSH:** on your Mac run `npm run famileo:login`, open the dashboard in the browser, then use **Importer la session Famileo** / **Renouveler la session** and pick the new `auth/famileo-state.json`.

### 4. Run

```text
famileo-helper/
├── .env
├── credentials.json
├── auth/famileo-state.json
├── docker-compose.yml
└── Dockerfile
```

```bash
docker compose up -d --build
```

Dashboard: `http://localhost:3210`

```bash
docker compose logs -f famileo-auto
docker compose restart famileo-auto
docker compose down
```

## Without Docker (optional)

```bash
npm install && npx playwright install chromium && npm start
```

## Backup

Keep copies of `.env`, `credentials.json`, `auth/famileo-state.json`, and the Docker volume `famileo_data`. Re-run `npm run famileo:login` when the session expires, then upload the new file from the dashboard (or `docker compose restart` if you replaced the file on disk).

Famileo controls session length (their `REMEMBERME` cookie is typically about a week). This app cannot force a 1-month session. It does: check **Remember me** at login, and re-save cookies after each successful Famileo call so renewals stick. When it expires, use the dashboard upload.

## Security

Prefer LAN-only access. Do not commit secrets (see `.gitignore`). Famileo session cookies are as sensitive as a password.
