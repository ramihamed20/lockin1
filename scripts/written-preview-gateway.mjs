import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";

const state = process.argv[2];
const password = readFileSync(join(state, "preview.code"), "utf8").trim();
const digest = (value) => createHash("sha256").update(value).digest();
const session = digest("lock-in preview session:" + password).toString("hex");
const cookieName = "__Host-lockin_preview";
const djangoPort = 55180;
const vitePort = 55173;

function previewOrigin(req) {
  try {
    const value = readFileSync(join(state, "tunnel.url"), "utf8").trim();
    if (/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(value) && value === `https://${req.headers.host}`) {
      return value;
    }
  } catch {
    // The tunnel has not acquired its public hostname yet.
  }
  return null;
}

function allowed(req) {
  return (req.headers.cookie || "").split(/;\s*/).some((entry) => {
    const prefix = `${cookieName}=`;
    return entry.startsWith(prefix) && timingSafeEqual(digest(entry.slice(prefix.length)), digest(session));
  });
}

function upstreamHeaders(req, origin) {
  const headers = { ...req.headers, "x-forwarded-proto": "https" };
  delete headers.forwarded;
  delete headers["x-forwarded-host"];
  delete headers["x-forwarded-for"];
  delete headers.authorization;
  const cookies = (headers.cookie || "").split(/;\s*/).filter((cookie) => !cookie.startsWith(`${cookieName}=`));
  headers.cookie = cookies.join("; ");
  if (req.headers.origin && req.headers.origin !== origin) delete headers.origin;
  return headers;
}

const gate = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>معاينة Lock-in</title>
<body style="font:1.15rem system-ui;max-width:24rem;margin:12vh auto;padding:1rem">
<h1>معاينة Lock-in</h1>
<form method="post" action="/__preview_access">
<label for="code">رمز الدخول إلى المعاينة</label>
<input id="code" name="code" type="password" autocomplete="off" required maxlength="128"
 style="display:block;width:100%;margin:1rem 0;padding:.6rem">
<button type="submit">دخول</button>
</form></body></html>`;

const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const origin = previewOrigin(req);
  if (!origin || !req.url?.startsWith("/") || req.url.startsWith("//")) {
    res.writeHead(421).end();
    return;
  }
  const path = req.url.split("?")[0];
  const safe = req.method === "GET" || req.method === "HEAD";
  if (!safe && req.headers.origin !== origin) {
    res.writeHead(403).end();
    return;
  }
  if (path === "/__preview_access" && req.method === "POST") {
    if (!req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) {
      res.writeHead(415).end();
      return;
    }
    let body = "";
    try {
      for await (const chunk of req) {
        body += chunk.toString();
        if (body.length > 512) {
          res.writeHead(413).end();
          return;
        }
      }
    } catch {
      return;
    }
    const attempted = new URLSearchParams(body).get("code") || "";
    if (!timingSafeEqual(digest(attempted), digest(password))) {
      res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" }).end(gate);
      return;
    }
    res.writeHead(303, {
      Location: "/",
      "Set-Cookie": `${cookieName}=${session}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400`,
    }).end();
    return;
  }
  if (!allowed(req)) {
    const html = safe && path === "/";
    if (html) res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
    res.writeHead(html ? 200 : 401, { "Content-Type": "text/html; charset=utf-8" }).end(html ? gate : "");
    return;
  }
  const api = path.startsWith("/api/v1/");
  if (!api && (!safe || /^\/(?:@fs|\.git|\.env|backend|scripts|\.runtime)(?:[/.]|$)/i.test(path))) {
    res.writeHead(404).end();
    return;
  }
  const upstream = request({
    hostname: "127.0.0.1",
    port: api ? djangoPort : vitePort,
    path: req.url,
    method: req.method,
    headers: upstreamHeaders(req, origin),
  }, (reply) => {
    res.writeHead(reply.statusCode || 502, { ...reply.headers, "Cache-Control": "no-store" });
    reply.pipe(res);
  });
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502).end("Lock-in service is unavailable.");
    else res.destroy();
  });
  req.on("aborted", () => upstream.destroy());
  req.pipe(upstream);
});

server.on("upgrade", (req, socket, head) => {
  const origin = previewOrigin(req);
  if (!origin || req.headers.origin !== origin || !allowed(req) ||
      req.url?.split("?")[0] !== "/__hmr" || req.headers["sec-websocket-protocol"] !== "vite-hmr") {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  const upstream = request({
    hostname: "127.0.0.1", port: vitePort, path: req.url, headers: upstreamHeaders(req, origin),
  });
  upstream.on("upgrade", (reply, peer, data) => {
    const headers = [];
    for (let index = 0; index < reply.rawHeaders.length; index += 2) {
      headers.push(`${reply.rawHeaders[index]}: ${reply.rawHeaders[index + 1]}`);
    }
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers.join("\r\n")}\r\n\r\n`);
    if (head.length) peer.write(head);
    if (data.length) socket.write(data);
    socket.on("error", () => peer.destroy());
    peer.on("error", () => socket.destroy());
    socket.pipe(peer).pipe(socket);
  });
  upstream.on("response", (reply) => {
    reply.resume();
    socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
  });
  upstream.on("error", () => socket.destroy());
  socket.on("close", () => upstream.destroy());
  upstream.end();
});

server.listen(55181, "127.0.0.1");
