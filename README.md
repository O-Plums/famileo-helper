# Famileo Gazette Automation

Self-hosted Node.js app: drop family photos in a shared **Google Drive** folder, caption them in a private dashboard, then publish to [Famileo](https://www.famileo.com/) gazettes.

```text
Google Drive → poller → review queue → dashboard → Famileo wall(s)
```

## Quick start (Docker)

```bash
git clone https://github.com/O-Plums/famileo-helper.git
cd famileo-helper
```

Put these **3 things** in the project root:

| File | What |
| --- | --- |
| `.env` | `cp .env.example .env` then fill password, Drive folder ID, pad names |
| `credentials.json` | Google service-account key (rename the downloaded JSON) |
| `auth/famileo-state.json` | Famileo session (see below) |

Then:

```bash
docker compose up -d --build
```

Open **http://localhost:3210**

```bash
docker compose logs -f      # follow logs
docker compose down         # stop
```

### Famileo session (once, on a machine with a browser)

```bash
npm install
npx playwright install chromium
npm run famileo:login
```

Creates `auth/famileo-state.json`. Copy that file into the cloned project if you logged in elsewhere. Re-run when publishes redirect to login.

**Easier renewal:** after `npm run famileo:login` on your Mac, open the dashboard and upload `auth/famileo-state.json` via **Importer la session Famileo** (no `scp` needed).

### Google Drive

1. [Google Cloud Console](https://console.cloud.google.com/) → enable **Drive API**
2. Service account → **Keys** → JSON → save as `credentials.json`
3. Share the inbox Drive folder with the service-account email
4. Put the folder ID in `.env` as `DRIVE_FOLDER_ID`

### Layout after setup

```text
famileo-helper/
├── .env
├── credentials.json
├── auth/famileo-state.json
├── docker-compose.yml
└── Dockerfile
```

Do not commit `.env`, `credentials.json`, or `auth/` (already in `.gitignore`).

## Useful commands

| Command | Purpose |
| --- | --- |
| `docker compose up -d --build` | Start |
| `npm run famileo:login` | Save Famileo session |
| `npm run famileo:verify` | Check session / pads |
| `npm start` | Run without Docker |
| `npm test` | Unit tests |

More detail: [docs/setup.md](docs/setup.md)

## License

[MIT](LICENSE)
