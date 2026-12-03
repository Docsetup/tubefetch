import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";

/**
 * Optional access gate for public deployment (Next 16 `proxy` convention,
 * formerly `middleware`).
 *
 * The key comes from PUBLIC_ACCESS_KEY (env) or a persistent `.access-key`
 * file in the project root (survives environment resets that rewrite .env).
 * When no key is configured, every request must carry the key — either as
 * `?key=...` once (which sets a 90-day cookie) or via that cookie
 * afterwards. With no key configured at all the gate is disabled (local dev).
 */
function resolveAccessKey(): string | null {
  const fromEnv = process.env.PUBLIC_ACCESS_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    const fromFile = fs.readFileSync(path.join(process.cwd(), ".access-key"), "utf8").trim();
    return fromFile || null;
  } catch {
    return null;
  }
}

export function proxy(req: NextRequest) {
  const key = resolveAccessKey();
  if (!key) return NextResponse.next();

  const { pathname, searchParams } = req.nextUrl;

  // Always-open paths
  if (
    pathname === "/api/health" ||
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname === "/icon.svg"
  ) {
    return NextResponse.next();
  }

  const provided = req.cookies.get("tf_key")?.value ?? searchParams.get("key");

  if (provided !== key) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Unauthorized. Open the site once with ?key=<access key>." },
        { status: 401 }
      );
    }
    return new NextResponse(gatePage(), {
      status: 401,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }

  // Key presented via query string → set cookie and clean the URL
  if (searchParams.get("key") === key) {
    const res = NextResponse.redirect(new URL(pathname, req.url));
    res.cookies.set("tf_key", key, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 90,
    });
    return res;
  }

  return NextResponse.next();
}

function gatePage(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>TubeFetch — access key required</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#08080d;
       font-family:ui-sans-serif,system-ui,sans-serif;color:#e4e4e7}
  .card{width:min(92vw,380px);background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);
        border-radius:16px;padding:28px;text-align:center}
  h1{font-size:18px;margin:0 0 6px}
  p{font-size:13px;color:#a1a1aa;margin:0 0 18px;line-height:1.5}
  input{width:100%;box-sizing:border-box;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.15);
        border-radius:10px;padding:10px 12px;color:#fff;font-size:14px;outline:none;margin-bottom:12px}
  input:focus{border-color:rgba(244,63,94,.6)}
  button{width:100%;background:linear-gradient(90deg,#e11d48,#f43f5e);color:#fff;border:0;border-radius:10px;
         padding:11px;font-size:14px;font-weight:600;cursor:pointer}
  button:active{transform:scale(.98)}
</style></head>
<body><form class="card" onsubmit="go(event)">
  <h1>🔒 TubeFetch</h1>
  <p>This instance is access-protected.<br/>Enter the access key to continue.</p>
  <input type="password" id="k" placeholder="Access key" autocomplete="off" autofocus/>
  <button type="submit">Unlock</button>
</form>
<script>
function go(e){e.preventDefault();
  var k=document.getElementById('k').value.trim();
  if(k) location.search='?key='+encodeURIComponent(k);}
</script></body></html>`;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};