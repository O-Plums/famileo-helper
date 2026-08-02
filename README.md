# Famileo Gazette Automation

Self-hosted **Node.js** tool that turns family photos into [Famileo](https://www.famileo.com/) gazette posts with almost no busywork.

You (and relatives) drop photos into a shared **Google Drive** folder. The app imports them, shows a private caption dashboard, then publishes approved stories to one or more Famileo family walls—keeping EXIF **date/time** when available, converting **HEIC** from iPhones to JPEG, and showing live **gazette photo quotas**.

```text
Google Drive folder
    → poller (every few minutes)
    → SQLite review queue
    → private caption dashboard
    → Famileo wall(s) / printed gazette
```

## Why this exists

[Famileo](https://www.famileo.com/) prints a paper family newspaper (“gazette”). Posting from the website is fine once in a while, but tedious when several people send photos. This project automates the boring parts while keeping a human in the loop for captions.

> **Note:** Google Photos albums cannot be polled the same way anymore (API limited after March 2025). This project uses **Google Drive** as the inbox on purpose.

## Features

- Watch a shared Drive folder for new images (JPG, PNG, WEBP, GIF, **HEIC/HEIF**)
- Convert Apple HEIC → JPEG automatically
- Read photo EXIF date/time (and show GPS on the dashboard when present)
- Private password-protected review UI
- Publish to **multiple Famileo gazettes** (e.g. Mimose, Paul, Marie-emmanuelle)
- Live Famileo quota meters (places left before the paper limit)
- Single-flight publish + retry-safe queue states
- Runs as a **Docker** stack (Compose / Portainer)

## Get your secrets (short tutorial)

These files stay local (listed in `.gitignore`). Do not commit them.

### 1. `.env` (dashboard password + Drive folder)

```bash
cp .env.example .env
```

Edit at least:

| Variable | How to get it |
| --- | --- |
| `DASHBOARD_PASSWORD` | Invent a long random password for the review UI |
| `DRIVE_FOLDER_ID` | Open the shared Drive folder in the browser; copy the ID from `…/folders/<THIS_PART>` |
| `FAMILEO_PAD_NAMES` | Exact Famileo gazette names (comma-separated), as shown in your account |

### 2. Google service-account JSON (Drive access)

1. Open [Google Cloud Console](https://console.cloud.google.com/) → create (or pick) a project.
2. Enable **Google Drive API**.
3. **IAM & Admin** → **Service accounts** → create one → **Keys** → **Add key** → JSON.
4. Save the downloaded file as `credentials.json` in the project root  
   (or keep the Google name like `gen-lang-client-….json` and set `GOOGLE_SERVICE_ACCOUNT_FILE` in `.env`).
5. In Google Drive, share your inbox folder with the service-account email (`…@….iam.gserviceaccount.com`) as **Viewer** or **Content manager**.
6. Share that same folder with family members so they can upload photos.

### 3. Famileo session (`auth/famileo-state.json`)

Famileo uses reCAPTCHA, so login is interactive once (no password stored in `.env`):

```bash
npm install
npx playwright install chromium
npm run famileo:login
```

Sign in in the opened browser. When the family wall loads, cookies are saved under `auth/`. Re-run login later if publishes start failing with a login redirect.

### Files that must never be committed

| Path | What it contains |
| --- | --- |
| `.env` | Dashboard password, folder ID, paths |
| `credentials.json` / `gen-lang-client-*.json` | Google private key |
| `auth/famileo-state.json` | Famileo session cookies |
| `data/` | Photos + SQLite DB |

## Quick start (Docker)

```bash
cp .env.example .env
# Fill secrets (see tutorial above)

npm install && npx playwright install chromium
npm run famileo:login

docker compose up -d --build
# dashboard → http://<host>:3210
```

Portainer and full setup: [docs/setup.md](docs/setup.md)

## How it works

1. Family members upload photos to the shared Drive folder  
2. The poller downloads each new file once (deduped by Drive file ID)  
3. You open the dashboard, write a caption, click publish (or skip)  
4. The app reuses a saved Famileo browser session and posts via Famileo’s authenticated APIs  
5. The same story can be duplicated to several family pads / gazettes  

## Scripts

| Command | Purpose |
| --- | --- |
| `npm start` | Run Drive poller + review dashboard (local Node) |
| `npm run dev` | Same with `--watch` |
| `npm run famileo:login` | Interactive Famileo login; saves session cookies |
| `npm run famileo:verify` | Check saved session and pad access |
| `npm run famileo:e2e` | Opt-in real publish (`FAMILEO_E2E=1 …`) |
| `npm test` | Unit tests |
| `npm run check` | Syntax check |
| `docker compose up -d --build` | Build and run the stack |

## Stack

- Node.js 20+
- Express (dashboard)
- better-sqlite3 (queue)
- Google Drive API (service account)
- Playwright (Famileo session + API calls)
- heic-convert, exifr
- Docker / Portainer for deployment

## Security

Prefer LAN-only access or a reverse proxy. Do not expose the dashboard port to the public internet. All token/key files above are covered by `.gitignore`.

## GitHub topics / keywords

Suggested repository topics (add under GitHub → About → Topics):

`famileo` `gazette` `family-newspaper` `family-photos` `google-drive` `google-drive-api` `docker` `portainer` `nodejs` `playwright` `browser-automation` `photo-automation` `heic` `exif` `sqlite` `self-hosted` `family-sharing` `printed-photos` `photo-caption`

Search-friendly phrases for the README / description:

- Famileo automation  
- Famileo gazette bot  
- auto publish photos to Famileo  
- Google Drive to Famileo  
- Famileo Docker Portainer  
- HEIC to Famileo  
- shared Drive photo inbox  

## License

Private / personal use unless you add a license file.
