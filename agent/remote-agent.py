#!/usr/bin/env python3
"""
TubeFetch Remote Download Agent
===============================
Runs yt-dlp on YOUR machine (home connection = clean IP) and lets a hosted
TubeFetch instance use it as its download engine — the cookie-free,
no-paid-proxy fix for YouTube datacenter-IP bot checks. YouTube only ever
sees *your* IP; the hosted app just streams the finished file to you.

Setup (one time):
    pip3 install -U yt-dlp        # the only dependency (ffmpeg optional)

Run:
    python3 remote-agent.py --secret "a-long-random-string"

Expose it to your hosted app (pick ONE — both free, no credit card):
    Option 1 — Tailscale Funnel (stable URL):
        install from https://tailscale.com, sign in, then:
        tailscale funnel --bg 8200
        agent URL = https://<machine>.<tailnet>.ts.net
    Option 2 — Cloudflare quick tunnel (no account; URL changes each run):
        cloudflared tunnel --url http://127.0.0.1:8200

Then set on your hosted TubeFetch (and redeploy):
    YTDLP_REMOTE_URL=https://<your-agent-url>
    YTDLP_REMOTE_SECRET=a-long-random-string   (same value as --secret)

Security: the agent binds to 127.0.0.1 (only the tunnel can reach it),
requires the shared secret on every request, accepts YouTube URLs only,
and whitelists the yt-dlp format flags it will run — it cannot be turned
into an open downloader or command executor.
"""

import argparse
import hmac
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

AGENT_VERSION = "1"
YOUTUBE_RE = re.compile(r"^(https?://)?(www\.|music\.|m\.)?(youtube\.com|youtu\.be)/", re.I)

# Format flags the hosted app may ask for (from TubeFetch's buildFormatArgs).
# Anything else is refused — this is what keeps the agent from being abused
# as an open downloader/command executor if the tunnel URL leaks.
ALLOWED_FLAGS = {
    "-f",
    "-x",
    "--audio-format",
    "--audio-quality",
    "--merge-output-format",
}


def format_args_ok(flags: object) -> bool:
    """Validate the flag list: whitelisted flags only, each value-taking flag
    followed by exactly one value. Values (format selectors) are free-form —
    subprocess runs without a shell, so they cannot inject anything."""
    if not isinstance(flags, list) or not (1 <= len(flags) <= 12):
        return False
    expect_value = False
    for f in flags:
        if not isinstance(f, str) or len(f) > 400:
            return False
        if f.startswith("-"):
            if f not in ALLOWED_FLAGS:
                return False
            expect_value = f != "-x"  # -x (extract audio) is a boolean flag
        elif not expect_value:
            return False  # value with no preceding flag
        else:
            expect_value = False
    return not expect_value  # dangling flag at the end

SECRET = ""
DOWNLOAD_TIMEOUT = 20 * 60
INFO_TIMEOUT = 90


def log(msg: str) -> None:
    print(f"[agent {time.strftime('%H:%M:%S')}] {msg}", flush=True)


def yt_dlp_version() -> str | None:
    try:
        import yt_dlp  # noqa: PLC0415

        return yt_dlp.version.__version__
    except Exception:
        return None


def base_cmd() -> list[str]:
    """yt-dlp invocation matching the hosted app's CLI usage."""
    cmd = [sys.executable, "-m", "yt_dlp", "--no-playlist", "--no-warnings"]
    if shutil.which("node"):
        cmd += ["--js-runtimes", "node"]
    ffmpeg = shutil.which("ffmpeg") or shutil.which("ffmpeg.exe")
    if ffmpeg:
        cmd += ["--ffmpeg-location", os.path.dirname(ffmpeg)]
    return cmd


def run_ytdlp(args: list[str], timeout: int) -> tuple[int, str, str]:
    proc = subprocess.run(
        base_cmd() + args,
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    return proc.returncode, proc.stdout, proc.stderr


def last_error(stderr: str) -> str:
    lines = [l.strip() for l in (stderr or "").splitlines() if l.strip() and not l.startswith("[debug]")]
    errors = [l for l in lines if l.startswith("ERROR:")]
    return (errors[-1] if errors else (lines[-1] if lines else "unknown yt-dlp error")).replace("ERROR:", "").strip()[:400]


class Handler(BaseHTTPRequestHandler):
    server_version = f"TubeFetchAgent/{AGENT_VERSION}"

    # ---- helpers -------------------------------------------------------
    def _send_json(self, obj: dict, status: int = 200) -> None:
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self) -> bool:
        if not SECRET:
            return True
        supplied = self.headers.get("X-Tubefetch-Secret", "")
        if not supplied:
            from urllib.parse import urlparse, parse_qs  # noqa: PLC0415

            supplied = (parse_qs(urlparse(self.path).query).get("secret") or [""])[0]
        return hmac.compare_digest(supplied, SECRET)

    def _body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            length = 0
        if length <= 0 or length > 1_000_000:
            return None
        try:
            data = json.loads(self.rfile.read(length))
            return data if isinstance(data, dict) else None
        except Exception:
            return None

    def log_message(self, fmt: str, *args) -> None:  # quieter default logging
        log(f"{self.address_string()} {fmt % args}")

    # ---- routes ----------------------------------------------------------
    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0].rstrip("/")
        if path == "/health":
            if not self._authorized():
                return self._send_json({"ok": False, "error": "unauthorized"}, 401)
            return self._send_json(
                {
                    "ok": True,
                    "agent": "tubefetch-remote-agent",
                    "agentVersion": AGENT_VERSION,
                    "ytDlpVersion": yt_dlp_version(),
                    "ffmpeg": bool(shutil.which("ffmpeg") or shutil.which("ffmpeg.exe")),
                    "node": bool(shutil.which("node")),
                }
            )
        if path in ("", "/"):
            return self._send_json(
                {"ok": True, "agent": "tubefetch-remote-agent", "hint": "POST /info and /download (see remote-agent.py docstring)"}
            )
        return self._send_json({"ok": False, "error": "not found"}, 404)

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0].rstrip("/")
        if not self._authorized():
            return self._send_json({"ok": False, "error": "unauthorized"}, 401)
        if path == "/info":
            return self._handle_info()
        if path == "/download":
            return self._handle_download()
        return self._send_json({"ok": False, "error": "not found"}, 404)

    # ---- /info -------------------------------------------------------------
    def _handle_info(self) -> None:
        body = self._body() or {}
        url = str(body.get("url", ""))
        if not YOUTUBE_RE.match(url):
            return self._send_json({"ok": False, "error": "only YouTube URLs are accepted"}, 400)
        try:
            code, stdout, stderr = run_ytdlp(["-J", url], INFO_TIMEOUT)
        except subprocess.TimeoutExpired:
            return self._send_json({"ok": False, "error": "yt-dlp timed out"}, 504)
        if code != 0:
            return self._send_json({"ok": False, "error": last_error(stderr)}, 502)
        try:
            data = json.loads(stdout)
        except Exception:
            return self._send_json({"ok": False, "error": "failed to parse yt-dlp output"}, 502)
        return self._send_json({"ok": True, "json": data})

    # ---- /download ----------------------------------------------------------
    def _handle_download(self) -> None:
        body = self._body() or {}
        url = str(body.get("url", ""))
        flags = body.get("args", [])
        if not YOUTUBE_RE.match(url):
            return self._send_json({"ok": False, "error": "only YouTube URLs are accepted"}, 400)
        if not format_args_ok(flags):
            return self._send_json({"ok": False, "error": "refused: format args outside the whitelist"}, 400)

        tmpdir = tempfile.mkdtemp(prefix="tubefetch-agent-")
        try:
            log(f"download start: {url}")
            code, _stdout, stderr = run_ytdlp(
                ["--newline", *flags, "-P", tmpdir, "-o", "%(id)s.%(ext)s", url], DOWNLOAD_TIMEOUT
            )
            if code != 0:
                return self._send_json({"ok": False, "error": last_error(stderr)}, 502)
            produced = [f for f in os.listdir(tmpdir) if not f.endswith((".part", ".ytdl", ".temp"))]
            if not produced:
                return self._send_json({"ok": False, "error": "no output file was produced"}, 502)
            name = produced[0]
            full = os.path.join(tmpdir, name)
            size = os.path.getsize(full)
            log(f"download done: {name} ({size} bytes) — streaming back")
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Disposition", f'attachment; filename="{name}"')
            self.send_header("Content-Length", str(size))
            self.end_headers()
            with open(full, "rb") as fh:
                shutil.copyfileobj(fh, self.wfile, 256 * 1024)
        except (BrokenPipeError, ConnectionResetError):
            log("client went away mid-stream; stopping")
        except subprocess.TimeoutExpired:
            self._send_json({"ok": False, "error": "yt-dlp timed out on the agent"}, 504)
        finally:
            shutil.rmtree(tmpdir, ignore_errors=True)


def main() -> None:
    global SECRET, DOWNLOAD_TIMEOUT
    parser = argparse.ArgumentParser(description="TubeFetch remote download agent")
    parser.add_argument("--secret", required=True, help="shared secret (must match YTDLP_REMOTE_SECRET on the hosted app)")
    parser.add_argument("--port", type=int, default=8200)
    parser.add_argument("--host", default="127.0.0.1", help="bind address (keep 127.0.0.1; the tunnel fronts it)")
    parser.add_argument("--timeout", type=int, default=DOWNLOAD_TIMEOUT, help="per-download timeout in seconds")
    args = parser.parse_args()

    if yt_dlp_version() is None:
        print("ERROR: yt-dlp is not installed for this Python. Run:  pip3 install -U yt-dlp", file=sys.stderr)
        sys.exit(1)

    SECRET = args.secret
    DOWNLOAD_TIMEOUT = args.timeout
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    log(f"TubeFetch remote agent v{AGENT_VERSION} | yt-dlp {yt_dlp_version()} | "
        f"ffmpeg {'yes' if shutil.which('ffmpeg') else 'no (mp3/merging unavailable)'} | "
        f"listening on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("shutting down")


if __name__ == "__main__":
    main()