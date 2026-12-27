"""The local web server. It listens on this computer only and answers only the browser that the app opened."""

import hmac
import json
import mimetypes
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.resources import files
from urllib.parse import parse_qs, urlsplit

HOST = "127.0.0.1"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; "
       "img-src 'self' https://avatars.githubusercontent.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
TYPES = {".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".woff2": "font/woff2", ".svg": "image/svg+xml"}
CLOSED = "<!doctype html><title>GitHub inbox</title><p>Start GitHub inbox from your terminal with <b>github-inbox</b> to open it in this browser."


def make_server(engine, key, port):
    web = files("github_inbox") / "web"
    pages = {"/" + ("" if name == "index.html" else name): (web / name) for name in ("index.html", "style.css", "logic.js", "app.js", "icon.svg")}
    pages |= {"/vendor/" + f.name: f for f in (web / "vendor").iterdir()}

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version, sys_version = "github-inbox", ""

        def log_message(self, *args):
            pass

        def reply(self, status, body=b"", kind="application/json", **headers):
            if not isinstance(body, bytes):
                body = (body if isinstance(body, str) else json.dumps(body)).encode()
            self.send_response(status)
            self.send_header("Content-Type", kind + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cache-Control", "no-store")
            for name, value in headers.items():
                self.send_header(name.replace("_", "-"), value)
            self.end_headers()
            self.wfile.write(body)

        def local(self):
            """Refuse other host names, so that a website can't reach the app by pointing its own name at this computer."""
            return self.headers.get("Host") == f"{HOST}:{self.server.server_port}"

        def signed_in(self):
            cookie = SimpleCookie(self.headers.get("Cookie", "")).get("github_inbox")
            return bool(cookie) and hmac.compare_digest(cookie.value.encode(), key.encode())

        def do_GET(self):
            url = urlsplit(self.path)
            ask = parse_qs(url.query)
            if not self.local():
                return self.reply(403)
            if url.path == "/api/hello":
                return self.reply(200, {"app": "github-inbox"})
            if url.path == "/" and "key" in ask:
                if hmac.compare_digest(ask["key"][0].encode(), key.encode()):
                    return self.reply(303, Location="/", Set_Cookie=f"github_inbox={key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=34560000")
                return self.reply(403, CLOSED, "text/html")
            if not self.signed_in():
                return self.reply(403, CLOSED, "text/html")
            if url.path == "/api/state":
                since = ask.get("since", ["0"])[0]
                return self.reply(200, engine.view(int(since) if since.isdigit() else 0, wait=25))
            if page := pages.get(url.path):
                return self.reply(200, page.read_bytes(), TYPES.get("." + page.name.rsplit(".", 1)[-1]) or mimetypes.guess_type(page.name)[0] or "text/plain")
            self.reply(404)

        def do_POST(self):
            size = int(self.headers.get("Content-Length") or 0)
            if not self.local() or not self.signed_in() or self.headers.get("Origin") != f"http://{HOST}:{self.server.server_port}" or size > 2_000_000:
                self.close_connection = True
                return self.reply(403)
            try:
                body = json.loads(self.rfile.read(size) or b"{}")
                answer = {}
                match self.path:
                    case "/api/actions": answer = engine.act(body["action"], body["threads"], body.get("until", ""))
                    case "/api/undo": answer = engine.undo(body["undo"])
                    case "/api/rules": engine.set_rules(body)
                    case "/api/layout": engine.set_layout(body)
                    case "/api/sync": engine.sync_now()
                    case "/api/refresh": engine.refresh(body["id"])
                    case _: return self.reply(404)
            except (ValueError, KeyError, TypeError, AttributeError) as e:
                return self.reply(400, {"error": str(e)})
            self.reply(200, answer)

    class Server(ThreadingHTTPServer):
        daemon_threads = True
        allow_reuse_address = __import__("os").name == "posix"  # on Windows this would let two copies share the port

        def handle_error(self, request, client_address):
            pass  # a closed tab drops its connection

    return Server((HOST, port), Handler)
