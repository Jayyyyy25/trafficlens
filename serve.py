"""Local TrafficLens server with optional OpenAI planning agents."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import json
import mimetypes
import os
import asyncio
import shutil
import threading
import gzip
from functools import lru_cache

ROOT = Path(__file__).resolve().parent
ASSETS = {"index.html", "style.css", "network.js", "model.js", "app.js", "report.js", "report.css", "planning.js", "map.js", "examples.js", "solver-worker.js", "model-parameters.js"}


def workflow_status():
    status = {"ai": False, "reason": "", "orchestration": "LangGraph",
              "model": os.getenv("OPENAI_MODEL", "gpt-4.1-mini")}
    if not os.getenv("OPENAI_API_KEY"):
        path = ROOT / ".env.trafficlens.local"
        try:
            if path.is_file() and not path.is_symlink():
                for line in path.read_text().splitlines():
                    name, sep, value = line.partition("=")
                    if name == "OPENAI_API_KEY" and sep and value.strip():
                        os.environ[name] = value.strip()
                        break
        except (OSError, UnicodeError):
            status["reason"] = "The server could not read the local OpenAI credentials file."
            return status
    if not os.getenv("OPENAI_API_KEY"):
        status["reason"] = "OpenAI agents need a server-side OPENAI_API_KEY."
    elif not shutil.which("node"):
        status["reason"] = "The server needs Node.js on PATH to run the traffic solver."
    else:
        try:
            from workflow import get_graph
            get_graph()
        except ImportError:
            status["reason"] = "The agent dependencies are missing or incompatible. Install requirements.txt in the project environment and restart the server with that Python interpreter."
        except Exception:
            status["reason"] = "The server could not initialise the planning graph. Check its installation and restart TrafficLens."
        else:
            status["ai"] = True
    return status


def workflow_failure(exc):
    """Return actionable HTTP errors without serializing provider responses, keys or prompts."""
    cause = exc
    stage = getattr(exc, "stage", None)
    completed = getattr(exc, "stages", [])
    while (cause.__cause__ is not None and not getattr(cause, "status_code", None)
           and not isinstance(cause, TimeoutError) and "Timeout" not in type(cause).__name__):
        cause = cause.__cause__

    upstream = getattr(cause, "status_code", None)
    if isinstance(cause, TimeoutError) or "Timeout" in type(cause).__name__:
        http, code, message = 504, "timeout", "The workflow timed out. Retry the question."
    elif upstream in (401, 403):
        http, code, message = 502, "upstream_access", "OpenAI rejected access. Check the server key, project permissions and configured model."
    elif upstream == 429:
        http, code, message = 503, "upstream_limit", "OpenAI reported a rate or usage limit. Check project quota or retry later."
    elif upstream == 404:
        http, code, message = 502, "upstream_model", "OpenAI could not find or access the configured model. Check OPENAI_MODEL and project access."
    elif isinstance(cause, ConnectionError) or type(cause).__name__ in ("ConnectError", "APIConnectionError"):
        http, code, message = 503, "upstream_connection", "The server could not reach OpenAI. Check network access and retry."
    elif upstream and upstream >= 500:
        http, code, message = 503, "upstream_unavailable", "OpenAI is temporarily unavailable. Retry the question."
    else:
        http, code, message = 502, "workflow_failed", "The workflow could not finish. Retry or use the manual scenario controls."
    error = {"error": f"{stage}: {message}" if stage else message, "code": code}
    if completed:
        error["stages"] = completed
    return http, error


class TrafficServer(ThreadingHTTPServer):
    def __init__(self, address, handler):
        super().__init__(address, handler)
        self.agent_loop = asyncio.new_event_loop()
        self.agent_thread = threading.Thread(target=self.agent_loop.run_forever, daemon=True)
        self.agent_thread.start()

    def analyze(self, question):
        from workflow import resolve_question
        task = asyncio.wait_for(resolve_question(question), timeout=210)
        future = asyncio.run_coroutine_threadsafe(task, self.agent_loop)
        try:
            return future.result(timeout=215)
        except TimeoutError:
            future.cancel()
            raise

    def server_close(self):
        super().server_close()
        async def cancel_requests():
            requests = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
            for task in requests:
                task.cancel()
            if requests:
                await asyncio.gather(*requests, return_exceptions=True)
        asyncio.run_coroutine_threadsafe(cancel_requests(), self.agent_loop).result()
        self.agent_loop.call_soon_threadsafe(self.agent_loop.stop)
        self.agent_thread.join()
        self.agent_loop.close()


def compact_result(result):
    """Send assignment values once; the browser already holds the same mapped links."""
    compact = {k: v for k, v in result.items() if k not in ("links", "base", "after")}
    compact["linkFlows"] = [[link["id"], link["before"], link["after"]] for link in result["links"]
                            if link["before"] or link["after"]]
    for key in ("base", "after"):
        compact[key] = {k: v for k, v in result[key].items() if k not in ("flow", "volumes")}
    return compact


@lru_cache(maxsize=1)
def compressed_network(mtime):
    return gzip.compress((ROOT / "network.js").read_bytes(), compresslevel=5, mtime=0)


class Handler(BaseHTTPRequestHandler):
    def send(self, code, content, mime, encoding=None):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        if encoding:
            self.send_header("Content-Encoding", encoding)
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(content)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def json(self, code, data):
        payload = json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()
        if len(payload) > 2048 and self.accepts_gzip():
            return self.send(code, gzip.compress(payload, compresslevel=3, mtime=0), "application/json", "gzip")
        self.send(code, payload, "application/json")

    def accepts_gzip(self):
        for item in self.headers.get("Accept-Encoding", "").lower().split(","):
            coding, _, quality = item.strip().partition(";")
            if coding == "gzip":
                try:
                    return not quality or float(quality.strip().removeprefix("q=")) > 0
                except ValueError:
                    return False
        return False

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/api/status":
            return self.json(200, workflow_status())
        name = self.path.split("?", 1)[0].lstrip("/") or "index.html"
        if name not in ASSETS or not (ROOT / name).is_file():
            return self.send_error(404)
        path = ROOT / name
        mime = mimetypes.guess_type(name)[0]
        if name == "network.js" and self.accepts_gzip():
            return self.send(200, compressed_network(path.stat().st_mtime_ns), mime, "gzip")
        self.send(200, path.read_bytes(), mime)

    def do_POST(self):
        if self.path not in ("/api/analyze", "/api/intent"):
            return self.send_error(404)
        port = self.server.server_port
        origins = [f"http://{host}:{port}" for host in ("127.0.0.1", "localhost")]
        if self.headers.get("Origin") not in origins or self.headers.get_content_type() != "application/json":
            return self.json(403, {"code": "invalid_origin", "error": "Open TrafficLens on localhost and submit a JSON request from its own page."})
        status = workflow_status()
        if not status["ai"]:
            return self.json(503, {"error": status["reason"], "code": "workflow_unavailable"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 24000:
                return self.json(400, {"code": "invalid_request", "error": "Provide a planning question of 1–4,000 characters."})
            question = json.loads(self.rfile.read(length))["question"]
            if not isinstance(question, str) or not 0 < len(question.strip()) <= 4000:
                return self.json(400, {"code": "invalid_request", "error": "Provide a planning question of 1–4,000 characters."})
        except (TypeError, ValueError, KeyError, RecursionError):
            return self.json(400, {"code": "invalid_request", "error": "Provide a planning question of 1–4,000 characters."})
        try:
            outcome = self.server.analyze(question)
            if self.path == "/api/intent" and "result" in outcome:
                outcome = outcome["result"]["spec"]
            elif "result" in outcome:
                outcome = {**outcome, "result": compact_result(outcome["result"])}
            self.json(200, outcome)
        except Exception as exc:
            code, failure = workflow_failure(exc)
            self.log_error("Workflow failure %s (%s)", failure["code"], type(exc).__name__)
            self.json(code, failure)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    with TrafficServer(("127.0.0.1", args.port), Handler) as server:
        print(f"TrafficLens at http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
