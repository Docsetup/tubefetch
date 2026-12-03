# 🏆 The ONE best way: GitHub → free Oracle VM → permanent 24/7

Total cost: **$0** (Oracle Always Free). Total time: **~20 minutes, one time**.
After this, your downloader has a permanent URL, never sleeps, never resets,
and isn't tied to any sandbox or tunnel.

You need: a GitHub account, an Oracle Cloud account (card is used for
identity verification only — Always Free never charges), and 20 minutes.

---

## Step 1 — Get the project source

Pick either:

- **From the running app**: open TubeFetch (preview or tunnel URL) → scroll to
  the footer → click **"Download project source (.tar.gz)"** → extract the
  archive on your computer. (No secrets are included.)
- **From the sandbox platform**: use its file browser/export to download the project.

## Step 2 — Put it on GitHub

1. github.com → **New repository** → name it `tubefetch` → **Public** → Create.
2. On the empty repo page, click **uploading an existing file** (drag & drop).
3. Drag **all extracted files/folders** into the browser (package.json, src/,
   Dockerfile, docker-compose.yml, deploy.sh, README.md, .gitignore,
   .env.example, next.config.ts, tsconfig.json, drizzle.config.json,
   postcss.config.ts, eslint.config.mjs). Commit.

> **Shortcut — let the AI agent do this step:** create a **classic** personal
> access token (github.com → Settings → Developer settings → **Tokens (classic)**
> → Generate new token → check the **`repo`** scope only) and paste it to the
> agent. The agent will create the repository and push the committed code
> itself (the sandbox project already has a clean git history prepared).
> Revoke the token afterwards.
> ⚠️ **Fine-grained tokens do NOT work for this**: they cannot create
> repositories via the API, and they only see the specific repositories you
> select at generation time. Use classic + `repo` scope, or do the manual
> upload above.
>
> **Shortcut — the VM half too:** after Step 3 (Oracle console), give the
> agent the VM's public IP and the SSH private key, and it will log in and
> run the deployment (clone + `deploy.sh`) for you. The Oracle account/VM
> creation itself is the one part that requires a human: email, phone and
> card verification exist precisely so that no automated agent can do it.

> Done? Your code is now at `https://github.com/Docsetup/tubefetch`

## Step 3 — Create the free Oracle VM (~10 min)

1. <https://signup.cloud.oracle.com> → create a **Home Region** account
   (card required for verification; Always Free resources are never charged).
2. Console → **Compute → Instances → Create Instance**:
   - Name: `tubefetch`
   - Image: **Ubuntu 24.04** (or 22.04)
   - Shape: **Ampere** → `VM.Standard.A1.Flex` → 1–4 OCPU / 6–24 GB
     (tick "Always free-eligible"; if "out of capacity", retry later or use
     the AMD `VM.Standard.E2.1.Micro` free shape instead)
   - SSH key: **Generate SSH key pair** → download the private key
     (`ssh-key` file) — keep it safe.
   - Create.
3. Copy the instance's **public IP**.
4. Open the port: instance page → attached **VNIC** → attached **VCN/Subnet** →
   **Security List** (or NSG) → **Add Ingress Rules**:
   - TCP destination port **3000**, source **0.0.0.0/0**. (Port 22 is open already.)

## Step 4 — Install (two commands on the VM)

```bash
ssh -i ~/path/to/ssh-key ubuntu@YOUR_VM_IP
```

```bash
git clone https://github.com/Docsetup/tubefetch && cd tubefetch
ACCESS_KEY=choose-your-own-key bash deploy.sh
```

`deploy.sh` installs Docker if missing, builds the image (ffmpeg + yt-dlp are
baked in), starts the app + PostgreSQL. The DB table creates itself.

## Step 5 — Use it forever

```
http://YOUR_VM_IP:3000/?key=choose-your-own-key
```

Open that once (sets a cookie), then just `http://YOUR_VM_IP:3000`.
Paste a YouTube link → Fetch → Video/Audio → Download. **24/7, permanently.**

---

## Managing it later

```bash
ssh -i ssh-key ubuntu@YOUR_VM_IP
cd tubefetch
docker compose logs -f        # watch logs
docker compose restart web    # restart app
docker compose down           # stop everything
pip3 install -U yt-dlp 2>/dev/null || docker compose build --no-cache web && docker compose up -d web
                              # ^ refresh yt-dlp if YouTube ever blocks it (or rebuild)
```

## If YouTube bot-checks the Oracle IP (possible, not guaranteed)

Downloads need YouTube to trust the server's IP. Cloud VMs are datacenter
IPs, so occasionally you'll see "YouTube is currently challenging requests".
Fixes, best first (all in `docker-compose.yml` env → then `docker compose up -d`):

1. `YTDLP_PROXY=http://user:pass@residential-proxy:port` (paid residential proxy)
2. `YTDLP_COOKIES=/cookies/cookies.txt` + mount a cookies.txt from a
   **throwaway** logged-in Google account (uncomment the volume line)
3. Wait an hour and retry (rate-limit blocks often clear by themselves)

## GCP alternative (same idea)

console.cloud.google.com → Free Tier → Compute Engine → create
**e2-micro** (us-west1/us-central1/us-east1, always-free eligible) →
firewall rule allowing TCP 3000 → SSH in → run the same two commands from
Step 4. (Oracle's free ARM box is much stronger if you can get it.)

## Why not anything else?

- **Sandbox tunnels (trycloudflare / lhr.life)** — die on every reset; URL
  changes; localhost.run free tier throttles to ~3 KB/s. Fine for demos only.
- **Render/Fly free tiers** — sleep when idle → not 24/7.
- **Vercel/Netlify** — serverless can't run yt-dlp/ffmpeg processes.
- **GitHub itself** — hosts code and CI, not long-running apps; Pages/Actions
  can't serve this. GitHub is the *transport*, the VM is the *home*.