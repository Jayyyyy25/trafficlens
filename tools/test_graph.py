"""Exercise the production graph and traffic solver, replacing only hosted model responses."""

import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import planning_graph as graph
import workflow
from test_workflow import proposal


class WorkflowGraphTests(unittest.IsolatedAsyncioTestCase):
    async def run_graph(self, question, intent, *, build=None, review=None, outline=None):
        # Dispatch on role and insist on that role's real structured contract.
        calls = []
        handoffs = {}
        review = review or graph.DataDecision(decision="use_evidence", question="")
        outline = outline or graph.ReportOutline(
            evidence_order=["invented_fact", "time", "flow", "mechanism"]
        )
        replies = {
            "Intent Agent": intent,
            "Data Agent": review,
            "Scenario Builder Agent": build,
            "Reporter Agent": outline,
        }

        async def reply(name, instructions, handoff, schema):
            calls.append(name)
            handoffs[name] = handoff
            if name == "Scenario Builder Agent":
                self.assertEqual(handoff["checked_target"], handoffs["Data Agent"]["mapped_target"])
            answer = replies[name]
            self.assertIsInstance(answer, schema)
            return answer

        with patch.object(graph, "ask_agent", reply):
            outcome = await workflow.resolve_question(question)
        self.assertEqual([s["name"] for s in outcome["stages"] if s["kind"] == "agent"], calls)
        return outcome

    async def test_closure_runs_four_agents_and_real_assignment(self):
        question = "Reserve every mapped section of Jalan Alor exclusively for runners on Saturday midday."
        output = await self.run_graph(
            question,
            proposal(),
            review=graph.DataDecision(decision="explain_scope", question=""),
            build=graph.ScenarioParameters(change="closure", period="weekend", value=None),
        )
        self.assertEqual([s["name"] for s in output["stages"]], list(graph.AGENT_NAMES.values()))
        result = output["result"]
        self.assertEqual(
            result["spec"], {"segment": "street:Jalan Alor", "change": "closure", "period": "weekend"}
        )
        ids = set(result["targetIds"])
        selected = [link for link in result["links"] if link["id"] in ids]
        self.assertEqual(len(selected), 9)
        self.assertTrue(any(link["before"] > 1 for link in selected))
        self.assertTrue(all(link["after"] == 0 for link in selected))
        self.assertGreater(result["after"]["unservedTrips"] - result["base"]["unservedTrips"], 3)
        self.assertIn("connected route", result["agentBriefing"])
        self.assertNotIn("invented_fact", result["agentBriefing"])

    async def test_named_baseline_renders_map_and_single_period_estimate(self):
        output = await self.run_graph(
            "Estimated baseline traffic on Jalan Pudu on a weekday morning?",
            proposal(topic="baseline_flow", street="Jalan Pudu", change="unclear", period="am"),
            build=graph.ScenarioParameters(change="baseline", period="am", value=None),
        )
        result = output["result"]
        self.assertEqual(result["spec"]["change"], "baseline")
        self.assertEqual(result["trips"], 3600)
        self.assertIn("highest baseline flow", result["agentBriefing"])
        self.assertIn("synthetic", result["agentBriefing"])
        self.assertNotIn("afterwards", result["agentBriefing"])

    async def test_lookup_and_clarification_skip_the_solver(self):
        with patch.object(workflow, "compute", new_callable=AsyncMock) as solver:
            first = await self.run_graph(
                "Which roads are near Pavilion Kuala Lumpur?",
                proposal(topic="roads", street="", place="Pavilion Kuala Lumpur"),
            )
            second = await self.run_graph(
                "Could we use Jalan Alor for a marathon on Saturday midday?", proposal()
            )
        self.assertEqual(
            [s["name"] for s in first["stages"]], ["Intent Agent", "Data Agent", "Reporter Agent"]
        )
        self.assertIn("Jalan Raja Chulan", first["answer"])
        self.assertEqual([s["name"] for s in second["stages"]], ["Intent Agent", "Data Agent"])
        self.assertIn("affect cars", second["clarification"])
        solver.assert_not_awaited()

    async def test_marathon_capacity_requires_a_planner_supplied_value(self):
        question = "Could we use Jalan Alor for a marathon on Saturday midday?"
        candidate = proposal(change="capacity", value=50)
        with patch.object(workflow, "compute", new_callable=AsyncMock) as solver:
            for history in (question, question + "\nReviewer: Reduce capacity by 50% or close the road?\nPlanner: Saturday."):
                outcome = await self.run_graph(history, candidate)
                self.assertIn("clarification", outcome)
                self.assertIn("car access unspecified", outcome["stages"][0]["detail"])
            solver.assert_not_awaited()
        outcome = await self.run_graph(
            question + "\nReviewer: How should car access change?\nPlanner: 50 percent capacity",
            candidate, build=graph.ScenarioParameters(change="capacity", period="weekend", value=50),
        )
        self.assertEqual([s["name"] for s in outcome["stages"]], list(graph.AGENT_NAMES.values()))
        self.assertEqual(outcome["result"]["spec"]["value"], 50)
        self.assertEqual(outcome["result"]["spec"]["change"], "capacity")
        self.assertEqual(len(outcome["result"]["targetIds"]), 9)

    def test_dataset_coverage_matches_whole_bounded_and_multiple_road_selections(self):
        bounded = proposal(endpoint_a="Changkat Bukit Bintang", endpoint_b="Jalan Bukit Bintang")
        multi = proposal(additional_streets=["Jalan Mesui"])
        for p, count, lane_coverage in [(proposal(), 9, 6), (bounded, 8, 5), (multi, 10, 7)]:
            with self.subTest(p=p):
                target, reason = workflow.check_proposal(p)
                self.assertIsNone(reason)
                record, rules = graph.selection_record(p, target)
                self.assertEqual(record["mapped_segments"], count)
                self.assertEqual(record["segments_with_mapped_lane_tags"], lane_coverage)
                self.assertEqual(record["segments_with_mapped_speed_tags"], 0)
                self.assertEqual(record["demand"]["synthetic_car_trips"], 2400)
                self.assertIn("openstreetmap.org", record["roads_source"])
                self.assertEqual(set(rules["periods"]), {"weekend"})

    async def test_explicit_measured_counts_request_keeps_scope_answer(self):
        with patch.object(workflow, "compute", new_callable=AsyncMock) as solver:
            output = await self.run_graph(
                "Give me measured traffic counts collected at Jalan Pudu in the last hour.",
                proposal(topic="unsupported", street="Jalan Pudu"),
                review=graph.DataDecision(decision="explain_scope", question=""),
            )
        self.assertIn("other evidence", output["answer"])
        solver.assert_not_awaited()

    async def test_mismatched_builder_parameters_prevent_simulation(self):
        with patch.object(workflow, "compute", new_callable=AsyncMock) as solver:
            with self.assertRaises(workflow.WorkflowStageError) as raised:
                await self.run_graph(
                    "Reduce car capacity on Jalan Alor by 30% at weekend midday.",
                    proposal(change="capacity", value=30),
                    build=graph.ScenarioParameters(change="capacity", period="weekend", value=35),
                )
        self.assertEqual(raised.exception.stage, "Scenario Builder Agent")
        self.assertEqual([s["name"] for s in raised.exception.stages], ["Intent Agent", "Data Agent"])
        solver.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
