# Deploying TubeFetch outside the sandbox

The app is a self-contained Next.js project. Everything it needs at runtime:

- **Node.js ≥ 20** (build) / ≥ 20 (run)
- **PostgreSQL** (any recent version)
- **`yt-dlp`** on PATH — `pip3 install yt-dlp` or the standalone binary
- **`ffmpeg` + `ffprobe`** on PATH — `apt install ffmpeg` / `brew install ffmpeg`

The Docker setup below installs the last two automatically, and creates the
database table on first boot (no manual migration step).

---

## 0. Getting the code out of the sandbox

Any of these works:

- **Platform export**: use your sandbox/IDE's download-as-zip or export option.
- **Git**: `git init && git add -A && git commit -m "TubeFetch"` then add a
  remote on your machine/GitHub and push.
- **scp/rsync** if you have SSH access to the sandbox.

The project is small — no generated artifacts needed (exclude `node_modules/`,
`.next/`, and `.env`).

---

## 1. Run on your own computer (recommended)

Best option for personal use: **your home IP is residential, so YouTube's
bot-checks almost never trigger.**

```bash
# 1. prerequisites: Node 20+, PostgreSQL, yt-dlp, ffmpeg
pip3 install yt-dlp            # or: brew install yt-dlp
sudo apt install ffmpeg        # or: brew install ffmpeg

# 2. the project
cd tubefetch
npm install

# 3. database
echo "DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/app_db" > .env
#    (adjust credentials; create the database first: createdb app_db)
npx drizzle-kit push           # creates the downloads table
#    — or skip this: the app auto-creates the table on first boot

# 4. run
npm run build && npm start     # production, http://localhost:3000
# or: npm run dev              # development
```

---

## 2. Run anywhere with Docker (easiest on a server)

```bash
docker compose up -d --build
# → http://localhost:3000  (web + PostgreSQL, schema auto-created)
```

The image bakes in `ffmpeg`, `yt-dlp`, **and** the bgutil PO-token server
(+ matching yt-dlp plugin), so the datacenter-IP bot-check defenses work
out of the box — no cookies, no proxy. `yt-dlp` self-updates to the latest
release at every container boot, so periodic rebuilds are no longer required
(occasional `docker compose build --no-cache web && docker compose up -d web`
never hurts).

---

## 3. VPS / PaaS (Render, Railway, Fly.io, Hetzner, …)

Use the Dockerfile (most platforms support it directly):

- **Build**: `docker build -t tubefetch .`
- **Run**: expose port 3000, provide `DATABASE_URL` (managed Postgres addon
  or a `postgres:16` sidecar container).
- Optional env vars (see table below).

### ⚠️ The datacenter-IP caveat

YouTube bot-checks ("Sign in to confirm you're not a bot", HTTP 403 on
streams) target **datacenter IPs** — VPS and PaaS included. TubeFetch
deploys its defenses automatically; no cookies or residential proxy needed:

1. **Always-fresh yt-dlp.** The Docker image self-updates yt-dlp at every
   boot (stale extractors often masquerade as IP blocks — they're the #1
   cause). Bare-metal: `pip3 install -U yt-dlp` periodically or via cron.
2. **PO-token provider (baked into the Docker image).** For bare-metal
   deploys, install it manually — the app auto-starts the server on boot:
   ```bash
   git clone -b 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider
   cd bgutil-ytdlp-pot-provider/server && npm ci && npx tsc
   pip3 install bgutil-ytdlp-pot-provider==2.0.2   # version must match the server
   BGUTIL_SERVER_HOME=/path/to/bgutil-ytdlp-pot-provider/server
   ```
   Or run the provider as a separate service (e.g. a second free Render
   service from image `brainicism/bgutil-ytdlp-pot-provider:2.0.2-deno`,
   same region) and set `POT_SERVER_URL` in TubeFetch.
3. **Automatic retries.** Blocked requests are retried with different player
   clients and short backoff; rate-limit-style blocks usually clear within
   ~an hour on their own.

If challenges persist for *hours*, IP reputation is the remaining wall:

4. **Change region / recreate the service.** On Render, move Oregon → Ohio →
   Frankfurt (or delete & recreate the service): a fresh egress IP range is
   often not flagged. Retest after each change.
5. Last resorts (the only *guaranteed* fixes for a hard-flagged IP):
   - **Residential proxy** — `YTDLP_PROXY=http://user:pass@host:port`
   - **Account cookies** — export `cookies.txt` (Netscape format) from a
     *throwaway* logged-in account; set `YTDLP_COOKIES=/path/cookies.txt`
     (raw cookie text also works — useful on hosts without writable mounts)

### 3.1 Remote download agent — guaranteed fix, free, no cookies/proxy

If the host IP stays hard-flagged, let **your own machine do the downloading**:
a tiny agent (`agent/remote-agent.py`) runs yt-dlp on your home connection
(clean residential IP) and streams finished files to the hosted app. YouTube
only ever sees *your* IP; the PaaS host just serves the UI and relays bytes.

**On the machine that stays on (old laptop / Pi / NAS / your PC):**

```bash
pip3 install -U yt-dlp        # ffmpeg optional (needed for mp3 + merging)
python3 agent/remote-agent.py --secret "a-long-random-string"
```

Expose it publicly — pick one (both free, no credit card):

- **Tailscale Funnel** — stable URL. Install from https://tailscale.com,
  sign in, then `tailscale funnel --bg 8200`.
  Agent URL = `https://<machine>.<tailnet>.ts.net`
- **Cloudflare quick tunnel** — no account at all:
  `cloudflared tunnel --url http://127.0.0.1:8200`
  (URL is random and changes every run — update the env var below each time)

**On the hosted app (Render → Environment), then redeploy:**

```
YTDLP_REMOTE_URL=https://<your-agent-url>
YTDLP_REMOTE_SECRET=a-long-random-string    # same value as --secret
```

Verify via `GET /api/debug?url=...` — it should report `"engine": "remote"`
plus the agent's yt-dlp version. Unset both vars to return to the local engine.

Notes: the agent must be running whenever you download (it's your machine —
fine for personal use); large video files travel over your upload connection
(audio is instant); the agent binds to 127.0.0.1, requires the shared secret,
accepts YouTube URLs only, and whitelists its yt-dlp flags, so a leaked
tunnel URL can't turn it into an open downloader.

### Why not Vercel / Netlify / Cloudflare Pages?

Serverless platforms don't fit this app: downloads need long-lived spawned
processes (yt-dlp/ffmpeg), writable temp storage for media files, and system
binaries that can't be bundled as serverless functions. You'd hit timeout,
size, and read-only-FS walls. Use a container host instead.

---

## 4. Free 24/7 hosting (no credit card, no bill)

Two realistic routes — pick based on whether you have an always-on home machine.

### Route A (recommended): home machine + free tunnel

The only free setup where **YouTube downloads actually work**, because traffic
exits through your residential IP (no datacenter bot-checks).

```bash
# on the always-on machine (old laptop, Pi, NAS…), in the project folder:
docker compose up -d --build        # or: npm run build && npm start

# expose it publicly, free + stable URL (needs free tailscale account):
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale funnel 3000               # → https://<device>.<tailnet>.ts.net
```

- **Tailscale Funnel**: free Personal plan, stable `*.ts.net` URL, real TLS,
  ports 443/8443/10000. Personal plan is "non-commercial use" — fine for personal use.
- **Cloudflare quick tunnel** (no account at all):
  `cloudflared tunnel --url http://localhost:3000` → random `trycloudflare.com`
  URL that changes on every restart. A **named** Cloudflare tunnel (free, needs
  your own domain on Cloudflare) gives a stable hostname too.
- Funnel/quick-tunnel traffic has bandwidth limits — fine for personal downloads.
- Keep the machine asleep-proof: `sudo loginctl enable-linger $USER` isn't
  needed for Docker, but disable suspend (`systemctl mask suspend.target`).

⚠️ **Public internet = strangers can use your instance.** The app has no auth;
if you expose it beyond yourself, put it behind Cloudflare Access (free, 50
users) or add your own password proxy. Your IP also bears the download traffic.

### Route A0: zero hardware? `bash deploy.sh` on a free cloud VM

`deploy.sh` (repo root) automates everything after the VM exists: installs
Docker if needed, builds the image (ffmpeg + yt-dlp baked in), and starts the
app + Postgres with `docker compose`. The **only** manual step anywhere is
creating the free account/VM itself (Oracle Always Free or GCP e2-micro),
because signup requires your email/phone/card verification — that step cannot
be automated by anyone, for any project.

```bash
# on the fresh VM (after creating it in the provider console):
git clone https://github.com/Docsetup/tubefetch && cd tubefetch
bash deploy.sh
# then open port 3000 in the provider's firewall/security list
```

### Route B: free cloud VM — 24/7, but downloads will likely be blocked

| Provider | Free compute (2026) | Notes |
| --- | --- | --- |
| **Oracle Cloud** | 2× AMD micro (1 GB) + Arm A1 Flex (2 OCPU/12 GB), 200 GB block | Best specs; card required; "out of capacity" is common; idle instances can be reclaimed |
| **Google Cloud** | 1× e2-micro + 30 GB disk, US regions | No end date; 1 GB egress/month; card required |

Both run the Docker image fine (`docker compose up -d --build`, open port 3000
in the firewall / VPC rules). **The catch:** cloud VMs are datacenter IPs, so
YouTube's bot-check applies — the UI works but stream downloads usually fail
with 403s (the same wall the sandbox hit). The fixes (residential proxy,
account cookies) cost money or effort, which defeats "free."

### Not viable for this app

- **Render free / Fly free / HF Spaces** — instances sleep on inactivity → not
  24/7; system binaries often restricted; ephemeral disks.
- **Railway** — no longer free.
- **Vercel / Netlify / Cloudflare Workers/Pages** — serverless can't spawn
  yt-dlp/ffmpeg or hold temp media files.

## 5. Environment variables

| Var | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | — | **Required.** PostgreSQL connection string |
| `YTDLP_PATH` | `yt-dlp` | Path to the yt-dlp binary |
| `YTDLP_COOKIES` | — | Netscape `cookies.txt` **path or raw text** (raw works on hosts without writable mounts, e.g. Render free) |
| `YTDLP_PROXY` | — | Proxy URL (residential proxies beat bot-checks) |
| `YTDLP_PLAYER_CLIENTS` | yt-dlp defaults | Force a client chain, e.g. `tv,mweb,android_vr` |
| `BGUTIL_SERVER_HOME` | baked in (`/opt/bgutil/server`) | bgutil POT server dir; auto-started on boot |
| `BGUTIL_PORT` | `4416` | POT server port |
| `POT_SERVER_URL` | — | External PO-token server (bare `host:port` or URL); wins over the built-in one |

## 6. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| "Failed to start yt-dlp … ENOENT" | yt-dlp not installed or not on PATH |
| "YouTube is currently challenging requests…" | datacenter-IP bot check — see §3 |
| Merge/conversion errors | ffmpeg missing or outdated |
| Downloads stop working after weeks | usually self-heals: Docker boots self-update yt-dlp (check Render logs for the `[ytdlp] engine:` line). Bare metal: `pip3 install -U yt-dlp` |
| Blank history after deploy | check `DATABASE_URL`; table is auto-created on boot |
## 7. Ephemeral/sandbox hosting notes (this project's dev sandbox)

- **Vendored tools**: working `yt-dlp`, `ffmpeg`, `ffprobe` and `cloudflared`
  binaries can live in `tools/` (git-ignored). `src/lib/ytdlp.ts` prefers
  `tools/` over system PATH, so downloads keep working even if the environment
  is reset and system packages are wiped. Populate with:
  ```bash
  mkdir -p tools
  curl -L -o tools/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp && chmod +x tools/yt-dlp
  curl -L -o tools/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x tools/cloudflared
  # ffmpeg/ffprobe: extract from https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz into tools/
  ```
- **Public URL**: when `ENABLE_PUBLIC_TUNNEL=1`, the app auto-starts an
  anonymous Cloudflare quick-tunnel on boot and shows the URL on the homepage
  (`GET /api/public-url`). The URL is random per restart — fine for sharing
  temporarily, not for permanence.
- **Access gate**: with `PUBLIC_ACCESS_KEY` set, visitors must open the site
  once with `?key=<key>` (sets a 90-day cookie). Set this whenever the tunnel
  exposes the app publicly.
