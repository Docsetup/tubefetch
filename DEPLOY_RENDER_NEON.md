# 🚀 Deploy to Render + Neon (the path you chose)

Free, no credit card for either service. ~10 minutes total.
The repo already contains everything: `render.yaml` (blueprint), `Dockerfile`
(ffmpeg + yt-dlp baked in), and the app auto-creates its DB table on boot.

---

## Part 1 — Neon (database, 3 minutes)

1. <https://neon.com> → **Sign up** (use "Continue with GitHub" — fastest).
2. Dashboard → **Create project**:
   - Name: `tubefetch`
   - Region: pick one near Oregon/US West (matches Render's default region)
   - Postgres version: default
3. After provisioning, open the project → **Connection Details** → copy the
   connection string. It looks like:
   ```
   postgresql://OWNER_PASSWORD@ep-xxxx-xxxx.us-west-2.aws.neon.tech/neondb?sslmode=require
   ```
   ⚠️ Use the **direct** connection string (host WITHOUT `-pooler` in it).
   A long-running server works best with direct connections.
4. Keep this string handy — you paste it into Render in Part 2.

> Neon free tier: 0.5 GB storage, compute auto-suspends when idle and wakes
> in ~a second on the first query. Plenty for download history.

## Part 2 — Render (app hosting, 5 minutes)

1. <https://render.com> → **Sign up** with GitHub (no card needed for Free).
2. First time: authorize Render to access your GitHub account when prompted
   (grant access to the `tubefetch` repository — "All repositories" is fine).
3. Dashboard → **New** → **Blueprint** → pick `Docsetup/tubefetch`.
4. Render reads `render.yaml` and shows the plan:
   - `DATABASE_URL` → **paste your Neon connection string**
   - `PUBLIC_ACCESS_KEY` → auto-generated (leave as is)
5. Click **Apply / Create** → build starts (~3–6 min: Docker image with
   ffmpeg + yt-dlp, npm install, Next.js build).
6. When the deploy goes green, your app is at:
   ```
   https://tubefetch.onrender.com/?key=<THE-GENERATED-KEY>
   ```
   Find the generated key: service page → **Environment** tab →
   `PUBLIC_ACCESS_KEY`. Open that URL once — it sets a 90-day cookie.

**That's it.** Permanent URL, auto-redeploys on every `git push`, DB table
created automatically, zero maintenance beyond keeping yt-dlp fresh.

## Part 3 — Verify

1. Open the URL (with `?key=` once) → paste any YouTube link → Fetch.
2. Download something small first (360p/480p video or an MP3) to confirm the
   pipeline end-to-end on the new host.

---

## ⚠️ What to expect on Render's free tier (be aware, not alarmed)

| Behavior | Why | Workaround |
|---|---|---|
| First visit after >15 min idle takes ~30–60 s | Free services spin down; Render shows a loading page then boots it | Normal — keep using it and it stays awake; downloads hold it awake |
| Slow merges/conversions on big files | Free plan = 0.1 CPU / 512 MB RAM | Prefer 360p–720p and shorter videos; MP3 extraction is fine |
| Large downloads may stall near the end | Free-tier request/time limits on very long transfers | Smaller files stream fine |
| ~5 GB outbound bandwidth/month, then suspension | New Hobby workspace limits (no card on file) | Personal use is far below this |
| "YouTube is challenging requests" error | Render's IP is a datacenter IP — YouTube bot-checks those | Retry later (often clears); or set `YTDLP_COOKIES` / `YTDLP_PROXY` in Render → Environment (see DEPLOYMENT.md §4) |
| 750 free instance-hours/month | Always-ON use ≈ 730 h — tight but spin-down works in your favor | Upgrade to Starter ($7/mo) if you ever need true always-on |

## 🔒 If you see "YouTube is currently challenging requests from this server"

Render's IPs are datacenter IPs, so YouTube bot-checks them sometimes. Fixes,
in order:

1. **Redeploy for a fresh IP** (free, 1 min): service → **Manual Deploy** →
   *Deploy latest commit*. A new instance often gets a different egress IP —
   some are already trusted. Also worth simply retrying at a different time
   of day; flags rotate.
2. **Cookies (free, reliable)**: use a **throwaway** Google account (never
   your main one — YouTube can lock accounts used for automation), log in to
   youtube.com in your browser, export cookies with an extension like
   "Get cookies.txt LOCALLY", then in Render → **Environment** → add
   `YTDLP_COOKIES` = **paste the entire cookies.txt content** (the app also
   accepts a file path). Save → redeploys → downloads authenticate as a real
   session.
3. **Residential proxy (paid, bulletproof)**: Render → Environment →
   `YTDLP_PROXY=http://user:pass@host:port` from any residential-proxy
   provider.

## Updating later

```bash
# any machine with the repo
git pull && git add -A && git commit -m "changes" && git push
# Render auto-redeploys on push to main.

# If YouTube ever blocks the Render IP: refresh yt-dlp by rebuilding the image
# (Edit → Manual Deploy → latest commit, or push any change).
```

## Alternative within Render (if you'd rather not use Neon)

Render also offers a free Postgres — but it **expires after 30 days**, which
is why Neon (permanent free tier) is the better half of this pairing. If you
ever switch: add a `databases:` block to render.yaml and point
`DATABASE_URL` at `fromDatabase`.