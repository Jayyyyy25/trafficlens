"""Exercise the checkpointed planning API over HTTP with local maps and the real solver."""

import gzip
import json
import re
import threading
import unittest
from contextlib import ExitStack
from http.client import HTTPConnection
from unittest.mock import patch

import serve
import workflow


async def model_reply(schema, instructions, data):
    """Replace only the hosted model. Grounding, graph routing and reporting still run."""
    if schema is workflow.Brief:
        return workflow.Brief(
            headline="Traffic changes on the selected street",
            findings=[workflow.Finding(evidence_id="target", explanation="Check the selected street.")],
        )
    if schema is workflow.DataDecision:
        return schema(decision="use_evidence", question="")
    if schema is workflow.ScenarioParameters:
        intent = data["intent"]
        return schema(change=intent["change"], period=intent["period"], value=intent["value"])
    assert schema is workflow.Proposal
    conversation = " ".join(turn["text"] for turn in data["conversation"]).lower()
    place = "Pavilion Kuala Lumpur" if "pavilion" in conversation else ""
    bounded = "between changkat bukit bintang and jalan bukit bintang" in conversation
    return schema(
        topic="place" if place else "simulate",
        street="" if place else "Jalan Alor", place=place, additional_streets=[],
        endpoint_a="Changkat Bukit Bintang" if bounded else "",
        endpoint_b="Jalan Bukit Bintang" if bounded else "",
        segment_id="", change="unclear" if place else "closure",
        value=None, period="unclear" if place else "weekend", uncertainty="",
    )


class PlanningHTTPTest(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(ExitStack())
        stack.enter_context(patch.object(serve, "workflow_status", return_value={"ai": True}))
        stack.enter_context(patch.object(workflow, "openai_output", side_effect=model_reply))
        stack.enter_context(patch.object(workflow, "GRAPH", workflow.build_graph()))
        stack.enter_context(patch.object(workflow, "LOCKS", {}))
        self.server = stack.enter_context(serve.TrafficServer(("127.0.0.1", 0), serve.Handler))
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        stack.callback(thread.join)
        stack.callback(self.server.shutdown)

    def request(self, path, payload=None, **headers):
        port = self.server.server_port
        connection = HTTPConnection("127.0.0.1", port, timeout=60)
        try:
            body = json.dumps(payload) if payload is not None else None
            connection.request("POST" if body else "GET", path, body, {
                "Origin": f"http://127.0.0.1:{port}", "Content-Type": "application/json",
                "Accept-Encoding": "gzip", **headers,
            })
            response = connection.getresponse()
            content = response.read()
            if response.getheader("Content-Encoding") == "gzip":
                content = gzip.decompress(content)
            return response.status, content
        finally:
            connection.close()

    def action(self, expected_status=200, **request):
        status, content = self.request("/api/analyze", request)
        self.assertEqual(status, expected_status, content[:500])
        return json.loads(content)

    def test_clarify_compare_explain_and_lookup(self):
        pending = self.action(action="analyze", question="Could we use Jalan Alor for a marathon on Saturday midday?")
        self.assertTrue(pending["clarification"])
        reply = dict(action="resume", thread_id=pending["thread_id"], interrupt_id=pending["interrupt_id"],
                     question="Close the entire mapped street to all cars.")
        self.action(409, **{**reply, "interrupt_id": "stale"})
        resolved = self.action(**reply)
        self.assertEqual(resolved["thread_id"], pending["thread_id"])
        result = resolved["result"]
        self.assertEqual(result["spec"]["segment"], "street:Jalan Alor")
        self.assertEqual(len(result["targetIds"]), 9)
        self.assertAlmostEqual(result["after"]["unservedTrips"], 3.4755, places=3)
        self.assertNotIn("links", result)
        self.assertNotIn("flow", result["base"])
        self.assertTrue(result["linkFlows"])
        self.assertTrue(all(len(row) == 3 for row in result["linkFlows"]))
        self.assertTrue(all(row[2] == 0 for row in result["linkFlows"] if row[0] in result["targetIds"]))
        self.action(409, **reply)

        compare = dict(action="compare", thread_id=pending["thread_id"],
                       alternative={"change": "earlier", "trip_count": 1800})
        compared = self.action(**compare)
        self.assertEqual(compared["result"], result)
        self.assertIn("1,800", compared["report"]["evidence"]["alternative_scope"])
        self.assertEqual(self.action(**compare), compared)
        followup = self.action(action="explain", thread_id=pending["thread_id"], question="Which street gains traffic?")
        self.assertEqual(followup["result"], result)
        self.assertIn("comparison", followup["report"]["evidence"])
        lookup = self.action(action="analyze", question="Which roads are near Pavilion Kuala Lumpur?")
        self.assertIn("Jalan Raja Chulan", lookup["answer"])
        self.assertNotIn("result", lookup)

    def test_resume_with_a_narrower_extent(self):
        pending = self.action(action="analyze", question="Could we use the whole street for a marathon on Jalan Alor on Saturday?")
        self.assertTrue(pending["clarification"])
        resolved = self.action(
            action="resume", thread_id=pending["thread_id"], interrupt_id=pending["interrupt_id"],
            question="Actually close only the section between Changkat Bukit Bintang and Jalan Bukit Bintang.",
        )
        result = resolved["result"]
        self.assertEqual(len(result["targetIds"]), 8)
        self.assertEqual(set(result["targetIds"]), set(result["spec"]["linkIds"]))

    def test_manual_numeric_edit_and_served_assets(self):
        spec = {"segment": "street:Jalan Imbi", "change": "speed", "value": 15, "period": "pm"}
        response = self.action(action="manual", spec=spec)
        self.assertEqual(len(response["result"]["targetIds"]), 52)
        self.assertAlmostEqual(response["result"]["after"]["minutes"] / 60, 219.59, places=2)
        status, _ = self.request("/api/analyze", {"action": "manual", "spec": spec}, Origin="http://example.org")
        self.assertEqual(status, 403)
        self.action(400, action="manual", spec={**spec, "value": 999})
        status, document = self.request("/")
        self.assertEqual(status, 200)
        self.assertIn(b'id="composer"', document)
        browser_assets = re.findall(r'<(?:script[^>]+src|link[^>]+href)="([^"]+)"', document.decode())
        required = {name for name in browser_assets if not name.startswith("data:")}
        for name in required | {"solver-worker.js"}:
            with self.subTest(name=name):
                status, content = self.request("/" + name)
                self.assertEqual(status, 200)
                self.assertTrue(content)

    def test_stream_events_and_compact_result(self):
        spec = {"segment": "street:Jalan Alor", "change": "closure", "period": "weekend"}
        status, content = self.request("/api/analyze", {"action": "manual", "spec": spec},
                                       Accept="application/x-ndjson")
        self.assertEqual(status, 200)
        events = [json.loads(line) for line in content.splitlines()]
        stages = [(event["stage"], event["status"]) for event in events if event["event"] == "progress"]
        self.assertEqual(stages, [
            ("selection", "done"), ("network", "done"), ("scenario", "done"),
            ("simulation", "running"), ("simulation", "done"), ("briefing", "running"),
        ])
        final = events[-1]
        self.assertEqual(final["event"], "result")
        self.assertEqual(len(final["outcome"]["result"]["targetIds"]), 9)
        self.assertIn("linkFlows", final["outcome"]["result"])


if __name__ == "__main__":
    unittest.main()
