"""Exercise the LangGraph workflow with the real solver and a fake model."""

import unittest
from unittest.mock import AsyncMock, patch

import workflow


class PlanningWorkflowTest(unittest.IsolatedAsyncioTestCase):
    async def test_clarification_comparison_and_follow_up(self):
        async def model(schema, _, data):
            if schema is workflow.Proposal:
                resolved = len(data["conversation"]) > 1
                return workflow.Proposal(
                    status="ready" if resolved else "needs_clarification",
                    street="Jalan Alor",
                    change="closure" if resolved else None,
                    period="weekend",
                    clarification=None if resolved else "Will cars be excluded?",
                )
            return workflow.Brief(
                headline="Traffic shifts across the network",
                findings=[
                    workflow.Finding(evidence_id="invented", explanation="Unknown"),
                    workflow.Finding(
                        evidence_id="travel_time", explanation="Fake figure: 999"
                    ),
                    workflow.Finding(
                        evidence_id="target",
                        explanation="The selected link loses its flow.",
                    ),
                ],
            )

        with (
            patch.object(workflow, "GRAPH", workflow.build_graph()),
            patch.object(workflow, "LOCKS", {}),
            patch.object(workflow, "openai_output", AsyncMock(side_effect=model)) as ai,
            patch.object(workflow, "compute", wraps=workflow.compute) as solver,
        ):
            pending = await workflow.advance(
                {
                    "question": "Could we run a marathon on Jalan Alor on Saturday midday?",
                }
            )
            self.assertEqual(pending["clarification"], "Will cars be excluded?")
            self.assertNotIn("result", pending)
            self.assertEqual(solver.await_count, 0)
            reply = {
                "action": "resume",
                "thread_id": pending["thread_id"],
                "interrupt_id": pending["interrupt_id"],
                "question": "No cars on that block.",
            }
            with self.assertRaises(LookupError):
                await workflow.advance(dict(reply, interrupt_id="stale"))
            done = await workflow.advance(reply)
            self.assertEqual(done["thread_id"], pending["thread_id"])
            self.assertEqual(done["result"]["spec"]["segment"], "182295691-0")
            self.assertEqual(done["result"]["trips"], 2400)
            self.assertIn("375 to 0", done["report"]["evidence"]["target"])
            self.assertEqual(
                done["report"]["findings"],
                [
                    {"evidence_id": "travel_time", "explanation": ""},
                    {
                        "evidence_id": "target",
                        "explanation": "The selected link loses its flow.",
                    },
                ],
            )
            self.assertEqual(ai.await_count, 3)
            self.assertEqual(solver.await_count, 2)
            with self.assertRaises(LookupError):
                await workflow.advance(reply)

            request = {
                "action": "compare",
                "thread_id": done["thread_id"],
                "alternative": {"change": "earlier", "trip_count": 1800},
            }
            compared = await workflow.advance(request)
            self.assertEqual(compared["result"], done["result"])
            self.assertIn(
                "+7.31 to +3.44", compared["report"]["evidence"]["comparison"]
            )
            self.assertIn(
                "1,800 trips", compared["report"]["evidence"]["alternative_scope"]
            )
            self.assertEqual(solver.await_count, 4)
            self.assertEqual(ai.await_count, 4)
            self.assertEqual(await workflow.advance(request), compared)
            self.assertEqual(solver.await_count, 4)

            explained = await workflow.advance(
                {
                    "action": "explain",
                    "thread_id": done["thread_id"],
                    "question": "Which road gains the most traffic?",
                }
            )
            self.assertEqual(explained["result"], done["result"])
            self.assertEqual(ai.await_count, 5)
            self.assertEqual(solver.await_count, 5)
            self.assertEqual(solver.await_args.args[0]["operation"], "evidence")

            with patch.object(workflow, "compute", side_effect=RuntimeError):
                failed = await workflow.advance(
                    dict(request, alternative={"change": "earlier", "trip_count": 1500})
                )
            self.assertIn(
                "primary result is still available", failed["comparison_error"]
            )
            self.assertEqual(failed["result"], done["result"])
            retried = await workflow.advance(request)
            self.assertIn(
                "1,800 trips", retried["report"]["evidence"]["alternative_scope"]
            )


if __name__ == "__main__":
    unittest.main()
