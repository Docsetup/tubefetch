#!/usr/bin/env bash
# =============================================================================
# TubeFetch — one-command deploy to a fresh Ubuntu/Debian server
# (works on free tiers too: Oracle Cloud Always Free, Google Cloud e2-micro)
#
# Usage:  bash deploy.sh
# What it does: installs Docker if missing, builds the image (which bakes in
# ffmpeg + yt-dlp), starts the app + PostgreSQL via docker compose.
# =============================================================================
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v docker >/dev/null 2>&1; then
  echo ">> Docker not found — installing (needs sudo)…"
  curl -fsSL https://get.docker.com | sh
  sudo usermod -aG docker "$USER" 2>/dev/null || true
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "!! docker compose plugin is missing. Install it, then re-run." >&2
  exit 1
fi

# Optional access key: ACCESS_KEY=yourkey bash deploy.sh
if [ -n "${ACCESS_KEY:-}" ]; then
  export PUBLIC_ACCESS_KEY="$ACCESS_KEY"
  echo ">> Access key configured — unlock the site with ?key=$ACCESS_KEY"
fi

echo ">> Building and starting TubeFetch + PostgreSQL…"
sudo docker compose up -d --build 2>/dev/null || docker compose up -d --build

IP=$(curl -s --max-time 10 ifconfig.me 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')

echo ""
echo "=============================================================="
echo " ✅ TubeFetch is live!"
echo ""
echo "    Local:   http://localhost:3000"
[ -n "${IP:-}" ] && echo "    Public:  http://${IP}:3000"
echo ""
echo " NOTE: on Oracle Cloud, also open port 3000 in the VCN"
echo "       Security List (ingress rule) via the web console."
echo "       For HTTPS + a domain, put Caddy/Nginx in front."
echo "=============================================================="