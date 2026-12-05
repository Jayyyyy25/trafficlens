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
from queue import SimpleQueue
from urllib.parse import urlsplit, parse_qs

ROOT = Path(__file__).resolve().parent
KL_PATH = ROOT / "data/kuala-lumpur.json"
NDJSON = "application/x-ndjson"
ASSETS = {
    "index.html", "style.css", "app.js", "map.js", "planning.js", "network.js",
    "model-parameters.js", "model.js", "reporter.js", "solver-worker.js",
    "map-context.js", "examples.js",
}


def workflow_status():
    status = {"ai": False, "reason": "", "orchestration": "LangGraph",
              "model": os.getenv("OPENAI_MODEL", "gpt-4.1-mini"),
              "city_catalog": KL_PATH.is_file(), "landmark_lookup": True}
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
            from workflow import GRAPH  # Import also compiles the checkpointed graph.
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

    def start_analysis(self, request, emit=None):
        from workflow import advance
        task = asyncio.wait_for(advance(request, emit=emit), timeout=210)
        return asyncio.run_coroutine_threadsafe(task, self.agent_loop)

    def analyze(self, request):
        future = self.start_analysis(request)
        try:
            return future.result(timeout=215)
        except TimeoutError:
            future.cancel()
            raise

    def server_close(self):
        super().server_close()
        if not hasattr(self, "agent_loop") or self.agent_loop.is_closed():
            return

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
    """The client already has the map, including segments with zero assigned flow."""
    compact = {key: value for key, value in result.items() if key != "links"}
    compact["linkFlows"] = [
        [link["id"], link["before"], link["after"]] for link in result["links"]
        if link["before"] or link["after"]
    ]
    return compact


@lru_cache(maxsize=1)
def compressed_network(mtime):
    return gzip.compress((ROOT / "network.js").read_bytes(), compresslevel=5, mtime=0)


@lru_cache(maxsize=2)
def city_network(mtime, compress):
    content = b"const NETWORK = " + KL_PATH.read_bytes() + b";\n"
    return gzip.compress(content, compresslevel=5, mtime=0) if compress else content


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
        url = urlsplit(self.path)
        city = parse_qs(url.query).get("catalog") == ["kl"]
        if url.path == "/api/status":
            return self.json(200, workflow_status())
        name = url.path.lstrip("/") or "index.html"
        if name not in ASSETS or not (ROOT / name).is_file():
            return self.send_error(404)
        path = ROOT / name
        mime = mimetypes.guess_type(name)[0]
        if city and name in {"index.html", "network.js"}:
            if not KL_PATH.is_file():
                return self.send_error(404, "Build the Kuala Lumpur catalogue with tools/prepare_kl.py.")
            if name == "index.html":
                page = path.read_bytes().replace(b'src="network.js"', b'src="network.js?catalog=kl"')
                return self.send(200, page, mime)
            compress = self.accepts_gzip()
            return self.send(200, city_network(KL_PATH.stat().st_mtime_ns, compress), mime,
                             "gzip" if compress else None)
        if name == "network.js" and self.accepts_gzip():
            return self.send(200, compressed_network(path.stat().st_mtime_ns), mime, "gzip")
        self.send(200, path.read_bytes(), mime)

    def do_POST(self):
        if self.path not in ("/api/analyze", "/api/intent", "/api/landmark"):
            return self.send_error(404)
        port = self.server.server_port
        origins = [f"http://{host}:{port}" for host in ("127.0.0.1", "localhost")]
        origin = self.headers.get("Origin")
        if (origin not in origins or origin != "http://" + self.headers.get("Host", "")
                or self.headers.get_content_type() != "application/json"):
            return self.json(403, {"code": "invalid_origin", "error": "Open TrafficLens on localhost and submit a JSON request from its own page."})
        if self.path != "/api/landmark":
            status = workflow_status()
            if not status["ai"]:
                return self.json(503, {"error": status["reason"], "code": "workflow_unavailable"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 24000:
                raise ValueError()
            request = json.loads(self.rfile.read(length))
            if not isinstance(request, dict):
                raise ValueError()
        except (TypeError, ValueError, RecursionError):
            return self.json(400, {"code": "invalid_request", "error": "Provide a JSON planning request."})
        if self.path == "/api/landmark":
            question = request.get("question")
            context = request.get("place_context")
            if not isinstance(question, str) or not 0 < len(question.strip()) <= 4000:
                return self.json(400, {"code": "invalid_request", "error": "Enter a question of up to 4,000 characters."})
            if context is not None and not isinstance(context, dict):
                return self.json(400, {"code": "invalid_request", "error": "Place context must be an object."})
            from landmarks import landmark_turn
            return self.json(200, landmark_turn(question.strip(), context))
        if self.path == "/api/analyze" and self.headers.get("Accept") == NDJSON:
            return self.stream_analysis(request)
        code, outcome = self.analysis_response(lambda: self.server.analyze(request))
        self.json(code, outcome)

    def analysis_response(self, analyze):
        try:
            outcome = analyze()
            if self.path == "/api/intent" and "result" in outcome:
                outcome = outcome["result"]["spec"]
            elif "result" in outcome:
                outcome = {**outcome, "result": compact_result(outcome["result"])}
            return 200, outcome
        except ValueError as error:
            return 400, {"code": "invalid_request", "error": str(error)}
        except LookupError as error:
            return 409, {"code": "expired_session", "error": str(error)}
        except Exception as exc:
            code, failure = workflow_failure(exc)
            self.log_error("Workflow failure %s (%s)", failure["code"], type(exc).__name__)
            return code, failure

    def stream_analysis(self, request):
        events = SimpleQueue()
        future = self.server.start_analysis(
            request, lambda event: events.put({"event": "progress", **event})
        )
        future.add_done_callback(lambda _: events.put(None))
        self.close_connection = True

        def write_event(event):
            self.wfile.write((json.dumps(event, ensure_ascii=False) + "\n").encode())
            self.wfile.flush()

        try:
            self.send_response(200)
            self.send_header("Content-Type", NDJSON)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            for event in iter(events.get, None):
                write_event(event)
            status, outcome = self.analysis_response(future.result)
            write_event({"event": "result" if status == 200 else "error",
                         "status": status, "outcome": outcome})
        except (BrokenPipeError, ConnectionResetError):
            future.cancel()

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with TrafficServer(("127.0.0.1", args.port), Handler) as server:
        print(f"TrafficLens at http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
