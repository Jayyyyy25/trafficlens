"""Local TrafficLens server with optional OpenAI planning agents."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import json
import mimetypes
import os
import asyncio
import importlib.util
import threading

ROOT = Path(__file__).resolve().parent
ASSETS = {"index.html", "style.css", "network.js", "model.js", "reporter.js", "app.js"}


def ai_enabled():
    if not os.environ.get("OPENAI_API_KEY"):
        path = ROOT / ".env.trafficlens.local"
        if path.is_file() and not path.is_symlink():
            for line in path.read_text().splitlines():
                name, sep, value = line.partition("=")
                if name == "OPENAI_API_KEY" and sep and value.strip():
                    os.environ.setdefault(name, value.strip())
    return bool(
        os.getenv("OPENAI_API_KEY")
        and importlib.util.find_spec("openai")
        and importlib.util.find_spec("langgraph")
    )


class TrafficServer(ThreadingHTTPServer):
    def __init__(self, address, handler):
        super().__init__(address, handler)
        self.agent_loop = asyncio.new_event_loop()
        self.agent_thread = threading.Thread(
            target=self.agent_loop.run_forever, daemon=True
        )
        self.agent_thread.start()

    def analyze(self, request):
        from workflow import advance

        task = asyncio.wait_for(advance(request), timeout=90)
        return asyncio.run_coroutine_threadsafe(task, self.agent_loop).result()

    def server_close(self):
        super().server_close()
        if hasattr(self, "agent_loop"):
            self.agent_loop.call_soon_threadsafe(self.agent_loop.stop)
            self.agent_thread.join()
            self.agent_loop.close()


class Handler(BaseHTTPRequestHandler):
    def send(self, code, content, mime):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)

    def json(self, code, data):
        self.send(code, json.dumps(data).encode(), "application/json")

    def do_GET(self):
        if self.path == "/api/status":
            return self.json(200, {"ai": ai_enabled()})
        name = self.path.split("?", 1)[0].lstrip("/") or "index.html"
        if name not in ASSETS:
            return self.send_error(404)
        self.send(200, (ROOT / name).read_bytes(), mimetypes.guess_type(name)[0])

    def do_POST(self):
        if self.path not in ("/api/analyze", "/api/intent"):
            return self.send_error(404)
        port = self.server.server_port
        origins = [f"http://{host}:{port}" for host in ("127.0.0.1", "localhost")]
        if (
            self.headers.get("Origin") not in origins
            or self.headers.get_content_type() != "application/json"
        ):
            return self.send_error(403)
        if not ai_enabled():
            return self.json(
                503,
                {
                    "clarification": "Use the built-in offline interpreter or scenario controls."
                },
            )
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 24000:
                return self.send_error(400)
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                return self.send_error(400)
        except (TypeError, ValueError):
            return self.send_error(400)
        try:
            outcome = self.server.analyze(payload)
            if self.path == "/api/intent" and "result" in outcome:
                outcome = outcome["result"]["spec"]
            self.json(200, outcome)
        except ValueError as error:
            self.json(400, {"error": str(error)})
        except LookupError as error:
            self.json(409, {"error": str(error)})
        except Exception:
            self.json(
                502,
                {
                    "clarification": "Analysis could not finish. Retry or use the manual scenario controls."
                },
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    server = TrafficServer(("127.0.0.1", args.port), Handler)
    print(f"TrafficLens at http://127.0.0.1:{server.server_port}", flush=True)
    server.serve_forever()
