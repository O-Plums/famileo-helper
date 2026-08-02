# Famileo Gazette Automation — setup

Small Node.js app, meant to run in **Docker** (Compose or Portainer):

1. Relatives add photos to one shared Google Drive folder (JPG, PNG, WEBP, GIF, **HEIC/HEIF** from iPhone).
2. The container imports new images into a private review dashboard. Apple HEIC files are converted to JPEG automatically.
3. You add a caption and click Publish.
4. The app posts to your Famileo family wall using a saved browser session.

## Requirements

- Docker Engine + Docker Compose (or Portainer)
- One shared Google Drive folder for the contributors
- One Famileo account that can post to the family wall
- A machine with a browser for the **one-time** Famileo login (reCAPTCHA)

## 1. Google Drive (service account)

1. In Google Cloud Console, create a project and enable the **Google Drive API**.
2. Create a **service account**, download its JSON key as `credentials.json` in the project root.
3. Create a Drive folder (for example `Famileo inbox`) and share it with the service-account email as **Viewer** (or Content Manager if you prefer).
4. Open the folder and copy the folder ID from the URL (`…/folders/<FOLDER_ID>`).
5. Share that same folder with family members so they can upload photos.

## 2. Environment

```bash
cp .env.example .env
chmod 600 .env
```

Edit `.env`:

| Variable | Purpose |
| --- | --- |
| `PORT` | Host port mapped to the dashboard (default `3210`) |
| `DASHBOARD_PASSWORD` | Strong password for the review UI |
| `DRIVE_FOLDER_ID` | Shared Drive folder ID |
| `FAMILEO_PAD_NAMES` | Comma-separated Famileo gazette names |
| `UI_LANG` | Default dashboard language (`fr` or `en`). Users can still switch with the flag buttons. |

Paths inside the container are set by Compose (`/data`, `/auth`, `/secrets/credentials.json`). You do not need to change those in `.env` when using Docker.

Keep `credentials.json`, `.env`, `auth/`, and `data/` off public remotes (already listed in `.gitignore`).

## 3. Famileo login (once, on a host with a display)

Login is interactive because Famileo uses reCAPTCHA. You do **not** store the password in this app.

On your laptop (or any machine with Node + a display):

```bash
npm install
npx playwright install chromium
cp .env.example .env   # at least fill secrets needed by the login script
npm run famileo:login
```

Sign in in the opened browser. When the family wall loads, the session is saved to `auth/famileo-state.json`.

Verify later without republishing:

```bash
npm run famileo:verify
```

If verify fails or publishes start redirecting to login, run `npm run famileo:login` again, then restart the container so it picks up the new file.

### Publishing approach

After login, publishing uses Famileo’s authenticated HTTP APIs that the wall itself uses:

1. `POST /api/v1/presigned_urls` with type `post.image`
2. Upload the image bytes to the returned storage form
3. `POST /api/families/{pad_id}/posts` with `text`, `image`, and `published_at`

If Famileo changes those endpoints, update [`src/famileo.js`](../src/famileo.js). Failure screenshots land in `data/artifacts/` (volume).

## 4. Docker Compose

From the project root (with `.env`, `credentials.json`, and `auth/famileo-state.json` present):

```bash
docker compose up -d --build
```

Dashboard: `http://<host-ip>:3210`

Useful commands:

```bash
docker compose logs -f famileo-auto
docker compose restart famileo-auto
docker compose down
```

## 5. Portainer

1. In Portainer → **Stacks** → **Add stack**.
2. Name it `famileo-auto`.
3. Paste the contents of [`docker-compose.yml`](../docker-compose.yml), or point the stack at this Git repository.
4. Ensure these files exist on the Portainer host (same directory as the stack / bind mounts):
   - `.env`
   - `credentials.json`
   - `auth/famileo-state.json` (from the login step)
5. Deploy the stack. Build may take a few minutes the first time (Playwright image + Chromium).

If Portainer builds from Git, keep secrets as **bind mounts** or Portainer env/files on the host — do not commit them.

Example host layout next to the compose file:

```text
.env
credentials.json
auth/famileo-state.json
docker-compose.yml
```

## 6. Local Node (optional, without Docker)

```bash
npm install
npx playwright install chromium
npm start
```

## 7. Backup and renewal

- Backup regularly: `.env`, `credentials.json`, `auth/famileo-state.json`, and the Docker volume `famileo_data` (SQLite + inbox photos)
- Re-login when the Famileo session expires, then restart the stack
- After upgrading Playwright in `package.json`, bump the image tag in `Dockerfile` to match

## 8. Verification checklist

- [ ] Family members can upload images into the shared Drive folder
- [ ] Poll imports each new file once (no duplicates after restart)
- [ ] Dashboard shows the photo; empty caption cannot publish
- [ ] Skip and failed→retry work
- [ ] One disposable test photo publishes once to Famileo with the expected caption, for example:
      `FAMILEO_E2E=1 npm run famileo:e2e -- ./sample.jpg "Gazette test"`
      Then confirm exactly one matching post on the wall.
- [ ] `docker compose restart` recovers interrupted `publishing` rows as `failed` for manual review
- [ ] Dashboard is not exposed on the public internet

## Security notes

- Prefer LAN-only access or a reverse proxy with auth; avoid exposing port `3210` to the open internet
- Family contributors only need Drive upload access, not the dashboard password
- Famileo session cookies are as sensitive as a password — keep `auth/` private
