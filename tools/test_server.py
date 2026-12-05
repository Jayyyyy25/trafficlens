"""Exercise the real HTTP handlers against deterministic graph outcomes without API calls."""
import io
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import serve


def request(body, analyze, origin="http://localhost:8766"):
    data = json.dumps(body).encode()
    raw = (f"POST /api/analyze HTTP/1.1\r\nHost: localhost:8766\r\nOrigin: {origin}\r\n"
           f"Content-Type: application/json\r\nContent-Length: {len(data)}\r\n\r\n").encode() + data
    reader, writer = io.BytesIO(raw), io.BytesIO()

    class TestHandler(serve.Handler):
        def setup(self):
            self.rfile, self.wfile = reader, writer

        def finish(self):
            pass

        def log_message(self, *_):
            pass

    with patch.object(serve, "workflow_status", return_value={"ai": True, "reason": ""}):
        TestHandler(None, ("127.0.0.1", 9172), SimpleNamespace(server_port=8766, analyze=analyze))
    headers, _, payload = writer.getvalue().partition(b"\r\n\r\n")
    return int(headers.split()[1]), json.loads(payload)


class ServerContract(unittest.TestCase):
    def test_preserves_graph_metadata_in_compact_result(self):
        output = {"minutes": 1.0, "flow": [100], "volumes": {"a": 100}}
        stages = [{"name": "Simulation", "kind": "solver", "detail": "Completed."}]
        outcome = {"stages": stages, "result": {"spec": {"change": "closure"}, "base": output,
                   "after": {**output, "minutes": 1.1}, "agentBriefing": "Road closure modelled.",
                   "links": [{"id": "a", "before": 100, "after": 0}, {"id": "b", "before": 0, "after": 100},
                             {"id": "c", "before": 0, "after": 0}]}}
        code, answer = request({"question": "Close a road."}, lambda q: outcome)
        self.assertEqual(code, 200)
        self.assertEqual(answer["stages"], stages)
        self.assertEqual(answer["result"]["linkFlows"], [["a", 100, 0], ["b", 0, 100]])
        self.assertEqual(answer["result"]["after"], {"minutes": 1.1})
        self.assertEqual(answer["result"]["agentBriefing"], "Road closure modelled.")

    def test_provider_failure_keeps_safe_stage_information(self):
        class FailedStage(RuntimeError):
            stage = "Intent Agent"
            stages = [{"name": "Intent Agent", "kind": "agent", "detail": "Failed"}]

        def limited(_):
            cause = RuntimeError("secret-bearing upstream diagnostic")
            cause.status_code = 429
            raise FailedStage("Private prompt") from cause

        code, error = request({"question": "Check flow."}, limited)
        self.assertEqual((code, error["code"]), (503, "upstream_limit"))
        self.assertEqual(error["stages"], FailedStage.stages)
        self.assertIn(FailedStage.stage, error["error"])
        self.assertNotIn("secret-bearing", str(error))
        self.assertNotIn("Private prompt", str(error))

    def test_rejects_invalid_requests_without_agent_calls(self):
        analyze = Mock()
        self.assertEqual(request({"question": " "}, analyze)[0], 400)
        self.assertEqual(request({"question": "Check flow."}, analyze, origin="https://example.org")[0], 403)
        analyze.assert_not_called()


if __name__ == "__main__":
    unittest.main()
