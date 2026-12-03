# TubeFetch — YouTube Video & Audio Downloader

A fullstack Next.js (App Router) web app that downloads YouTube videos as **MP4** (up to 4K)
or extracts **MP3 / M4A** audio, with live progress, download history (PostgreSQL + Drizzle),
and a dark, modern UI.

## Features

- Paste any YouTube link (watch / youtu.be / Shorts / live) → preview title, channel, thumbnail, duration
- **Video**: MP4 at Best / 2160p / 1440p / 1080p / 720p / 480p / 360p (video+audio auto-merged via ffmpeg)
- **Audio**: MP3 (converted, VBR ~Q0) or M4A (original stream, no re-encode)
- Job-based downloads with live progress (%, speed, ETA), processing phases, and auto-save
- Download history persisted in PostgreSQL, shown on the homepage
- Clean, descriptive error messages (incl. YouTube bot-check guidance)

## Architecture

| Piece | Where |
| --- | --- |
| UI | `src/components/Downloader.tsx`, `HistoryList.tsx`, `HomeClient.tsx` |
| Page (SSR history) | `src/app/page.tsx` |
| yt-dlp wrapper, job manager, progress parser | `src/lib/ytdlp.ts` |
| POT-server autostart (Next instrumentation) | `src/instrumentation.ts`, `src/lib/pot-server.ts` |
| API | `src/app/api/info`, `/api/download`, `/api/download/status`, `/api/download/file`, `/api/history`, `/api/health` |
| DB schema | `src/db/schema.ts` (`downloads` table) |

Flow: `POST /api/info` extracts metadata via `yt-dlp -J` (10-min cache) →
`POST /api/download` spawns a background `yt-dlp` job (progress parsed from its stderr) →
client polls `/api/download/status` → on completion the browser fetches
`/api/download/file`, which streams the file with proper `Content-Disposition`.
Finished jobs are recorded in the `downloads` table.

## Requirements

- Node.js ≥ 22
- PostgreSQL (set `DATABASE_URL` in `.env`), then `npx drizzle-kit push`
- `yt-dlp` on PATH (pip or standalone binary) — keep it updated (`yt-dlp -U`);
  the Docker image does this automatically at every boot
- `ffmpeg` + `ffprobe` on PATH (for merging and MP3 conversion)
- The Docker image also bakes in the [bgutil PO-token provider](https://github.com/Brainicism/bgutil-ytdlp-pot-provider)
  server + the matching yt-dlp plugin (see "bot checks" below)

## Environment variables (all optional)

| Var | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection (required) |
| `YTDLP_PATH` | Path to the yt-dlp binary (default: `yt-dlp` from PATH) |
| `YTDLP_COOKIES` | Path to a Netscape-format `cookies.txt` for login-walled videos |
| `YTDLP_PROXY` | Proxy URL, e.g. a residential proxy — the most effective fix for bot checks |
| `YTDLP_PLAYER_CLIENTS` | Force a player-client chain, e.g. `tv,mweb,android_vr` (default: yt-dlp's tuned chain) |
| `BGUTIL_SERVER_HOME` | Dir containing the bgutil POT server `build/main.js`; auto-started on boot (baked into the Docker image) |
| `BGUTIL_PORT` | POT server port (default `4416`) |
| `POT_SERVER_URL` | Use an *external* PO-token server instead of the built-in one (bare `host:port` or URL) |

### YouTube bot checks on servers

Datacenter IPs are frequently challenged by YouTube ("Sign in to confirm you're not a bot").
TubeFetch fights this automatically — **no cookies, no proxy**:

1. **Fresh yt-dlp everywhere.** The Docker image self-updates yt-dlp at every
   boot; outdated extractors are the #1 cause of errors that look like IP bans.
2. **Proof-of-origin (PO) tokens.** The image bakes in the
   [bgutil PO-token provider](https://github.com/Brainicism/bgutil-ytdlp-pot-provider)
   (server + yt-dlp plugin); tokens are minted locally at boot — no Google
   account involved. On bare-metal deploys, install it yourself and set
   `BGUTIL_SERVER_HOME` (commands in DEPLOYMENT.md §3).
3. **Automatic retries.** Blocked requests are retried with different player
   clients (and metadata fetches too), with short backoff.

If challenges still persist for hours: they usually rotate on their own —
redeploy in a different Render region (fresh egress IP), or as last resorts
use `YTDLP_COOKIES` (throwaway account) / `YTDLP_PROXY` (residential).

## Development

```bash
npm install
npx drizzle-kit push   # apply schema
npm run dev
```

## Production

```bash
npm run build
npm run start
```

**Deploying elsewhere?** See [DEPLOYMENT.md](./DEPLOYMENT.md) — includes a
`docker compose up -d --build` one-command setup (image bakes in ffmpeg +
yt-dlp and auto-creates the DB table), local-machine instructions, VPS/PaaS
notes, and the datacenter-IP bot-check playbook.

> Use responsibly: only download content you have the rights to save, and respect
> YouTube's Terms of Service and applicable copyright laws.