"""Exercise the checkpointed district workflow using the real solver and a fake model."""

import unittest
import re
from pathlib import Path
import sys
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import workflow
import kl_catalog


def proposal(**fields):
    defaults = dict(
        topic="simulate", street="Jalan Alor", additional_streets=[], place="",
        endpoint_a="", endpoint_b="", segment_id="", change="closure", value=None,
        period="weekend", uncertainty="",
    )
    return workflow.Proposal(**(defaults | fields))


class DistrictValidationTest(unittest.TestCase):
    def select(self, question, intent):
        return workflow.validate_proposal({
            "turns": [{"role": "planner", "text": question}], "draft": intent.model_dump()
        })

    def test_full_street_bounded_and_multiple_extents(self):
        alor = "street:Jalan Alor"
        full = self.select("Reserve all mapped sections of Jalan Alor for runners only.", proposal())
        self.assertEqual(full["verified_spec"], {"segment": alor, "change": "closure", "period": "weekend"})
        bounded = self.select(
            "Limit the section of Jalan Alor between Changkat Bukit Bintang and Jalan Bukit Bintang.",
            proposal(endpoint_a="Changkat Bukit Bintang", endpoint_b="Jalan Bukit Bintang", change="speed", value=15),
        )["verified_spec"]
        self.assertEqual((bounded["segment"], bounded["value"], len(bounded["linkIds"])), (alor, 15, 8))
        multi = self.select("Reduce car capacity on both roads by 35%.", proposal(
            change="capacity", value=35, additional_streets=["Jalan Mesui"]))["verified_spec"]
        self.assertEqual(multi["segments"], [alor, "street:Jalan Mesui"])
        self.assertEqual(multi["extent"], "Jalan Alor + Jalan Mesui")

    def test_raw_segment_is_used_only_when_explicitly_named(self):
        intent = proposal(segment_id="182295691-0")
        explicit = self.select("On Jalan Alor, close segment 182295691-0.", intent)
        self.assertEqual(explicit["verified_spec"]["segment"], "182295691-0")
        whole = self.select("Close Jalan Alor.", intent)
        self.assertEqual(whole["verified_spec"]["segment"], "street:Jalan Alor")

    def test_latest_whole_street_request_overrides_earlier_block(self):
        first = "Close the Jalan Alor block, preset block:182295691-0 (segment 182295691-0)."
        for correction in ("Actually close all of Jalan Alor.", "Close the whole of Jalan Alor."):
            for stale_id in ("", "block:182295691-0", "182295691-0"):
                with self.subTest(correction=correction, stale_id=stale_id):
                    decision = workflow.validate_proposal({
                        "turns": [{"role": "planner", "text": first},
                                  {"role": "reviewer", "text": "Which scope should I use?"},
                                  {"role": "planner", "text": correction}],
                        "draft": proposal(segment_id=stale_id).model_dump(),
                    })
                    self.assertEqual(decision["verified_spec"]["segment"], "street:Jalan Alor")

    def test_scope_corrections_keep_the_latest_geography(self):
        a, b = "Changkat Bukit Bintang", "Jalan Bukit Bintang"
        whole = "Could we run a marathon on the whole of Jalan Alor on Saturday?"
        bounded = f"Actually close only the section between {a} and {b}."
        multi = "Close both Jalan Alor and Jalan Mesui to cars."
        block = "Close the listed block on Jalan Alor."
        explicit = "Close only Alor segment 182295691-0."
        whole_reply = "Actually close the whole of Jalan Alor to cars."
        details = {"endpoint_a": a, "endpoint_b": b}
        cases = [
            (whole, bounded, details, "street:Jalan Alor", 8),
            (bounded, whole_reply, details, "street:Jalan Alor", 9),
            (bounded, block, details, "block:182295691-0", 4),
            (bounded, explicit, {**details, "segment_id": "182295691-0"}, "182295691-0", 1),
            (explicit, bounded, {**details, "segment_id": "182295691-0"}, "street:Jalan Alor", 8),
            (multi, whole_reply, {"additional_streets": ["Jalan Mesui"]}, "street:Jalan Alor", 9),
            (bounded, multi, {**details, "additional_streets": ["Jalan Mesui"]}, "street:Jalan Alor", 10),
            (multi, bounded, {**details, "additional_streets": ["Jalan Mesui"]}, "street:Jalan Alor", 8),
        ]
        for first, last, fields, target, count in cases:
            with self.subTest(first=first, last=last):
                decision = workflow.validate_proposal({
                    "turns": [{"role": "planner", "text": first},
                              {"role": "reviewer", "text": "What should change?"},
                              {"role": "planner", "text": last}],
                    "draft": proposal(**fields).model_dump(),
                })
                self.assertEqual(decision["clarification"], "")
                spec = decision["verified_spec"]
                self.assertEqual(spec["segment"], target)
                selected = workflow.Selection(target, spec.get("linkIds", ()), spec.get("segments", ()))
                self.assertEqual(len(selected.selected_ids()), count)

    def test_single_block_without_preset_requires_location(self):
        intent = proposal(street="Jalan Imbi")
        decision = self.select("Close a single block of Jalan Imbi on Saturday.", intent)
        self.assertIn("junction", decision["clarification"].lower())
        self.assertNotIn("spec", decision)

    def test_parameter_and_catalogue_checks(self):
        for intent in [
            proposal(endpoint_a="Changkat Bukit Bintang"),
            proposal(street="Unknown Test Road"),
            proposal(period="unclear"),
            proposal(change="capacity", value=150),
            proposal(change="bus"),
            proposal(uncertainty="Which supported profile covers the specified hour?"),
        ]:
            with self.subTest(intent=intent):
                self.assertTrue(self.select("Change car traffic on Jalan Alor.", intent)["clarification"])
        for fields in [{"linkIds": ["not-a-link"]}, {"value": 30}, {"tripCount": True}]:
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                workflow.validate_spec(workflow.ScenarioSpec(
                    segment="street:Jalan Alor", period="weekend", change="closure", **fields
                ))

    def test_comparisons_preserve_extents_and_demand(self):
        original = self.select("Reduce capacity from one junction to the other.", proposal(
            change="capacity", value=30, endpoint_a="Changkat Bukit Bintang", endpoint_b="Jalan Bukit Bintang"
        ))["verified_spec"] | {"tripCount": 1234}
        for option, fields in [
            ({"change": "earlier", "trip_count": 900}, {"tripCount": 900, "change": "capacity", "value": 30}),
            ({"change": "capacity", "value": 45}, {"tripCount": 1234, "change": "capacity", "value": 45}),
            ({"change": "speed", "value": 15}, {"tripCount": 1234, "change": "speed", "value": 15}),
        ]:
            candidate, _ = workflow.alternative_spec(original, option)
            self.assertEqual(candidate, original | fields)
        closure, _ = workflow.alternative_spec(original, {"change": "closure"})
        self.assertNotIn("value", closure)
        self.assertEqual(closure["linkIds"], original["linkIds"])
        with self.assertRaises(ValueError):
            workflow.alternative_spec(original, {"change": "capacity", "value": 30})


class PlanningWorkflowTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.object(workflow, "GRAPH", workflow.build_graph()))
        self.enterContext(patch.object(workflow, "LOCKS", {}))

    async def test_pavilion_frontage_nearby_roads_and_explicit_edit(self):
        async def model(schema, _, data):
            if schema is workflow.Proposal:
                # An informational lookup must still work if the model guesses a scenario.
                grounded = "Jalan Bukit Bintang" in data["conversation"][-1]["text"]
                return proposal(street="Jalan Bukit Bintang" if grounded else "",
                                place="" if grounded else "Pavilion Mall", period="unclear")
            if schema is workflow.DataDecision:
                return schema(decision="use_evidence", question="")
            raise AssertionError(schema)

        with patch.object(workflow, "openai_output", side_effect=model):
            front = await workflow.advance({"question": "i wanna know about the road in front of pavilion mall"})
            self.assertIn("Jalan Bukit Bintang", front.get("answer", ""))
            self.assertEqual(front["place_context"]["street"], "Jalan Bukit Bintang")
            nearby = await workflow.advance({"question": "let me know what roads available",
                                             "place_context": front["place_context"]})
            self.assertEqual(set(nearby["nearby_roads"]), {"Jalan Raja Chulan", "Jalan Conlay", "Jalan Bukit Bintang"})
            self.assertNotIn("545", nearby["answer"])
            self.assertNotIn("interrupt_id", nearby)
            closure = await workflow.advance({"question": "close that road", "place_context": front["place_context"]})
            self.assertIn("time", closure["clarification"].lower())

    async def test_landmark_switch_and_unknown_frontage(self):
        with patch.object(workflow, "openai_output", side_effect=ValueError("model unavailable")):
            first = await workflow.advance({"question": "Which roads are near Pavilion KL?"})
            second = await workflow.advance({"question": "What road is in front of Pavilion Hotel?",
                                             "place_context": first["place_context"]})
            self.assertIn("Pavilion Hotel", second["answer"])
            self.assertIn("entrance", second["answer"])
            self.assertEqual(second["place_context"]["street"], "")
            ambiguous = await workflow.advance({"question": "close that road", "place_context": second["place_context"]})
            self.assertNotIn("result", ambiguous)
            self.assertIn("Which", ambiguous["answer"])

    def test_ambiguous_road_selection_keeps_the_requested_edit(self):
        from landmarks import landmark_turn
        area = landmark_turn("What roads are near Suria KLCC?")
        choose = landmark_turn("Close that road", area["place_context"])
        reply = landmark_turn("Use Jalan Ampang on Saturday at 11pm please", choose["place_context"])
        self.assertIn("Close Jalan Ampang", reply.get("planning_question", ""))
        self.assertIn("11pm", reply["planning_question"])
        info = landmark_turn("Is Jalan Ampang closed?", choose["place_context"])
        self.assertNotIn("planning_question", info)

    async def test_conversational_place_reference_cannot_invent_a_closure(self):
        with patch.object(workflow, "openai_output", side_effect=[
            proposal(place="Pavilion Kuala Lumpur", street=""),
            workflow.DataDecision(decision="ask_planner", question="Which road should I close?"),
        ]):
            place = await workflow.advance({"question": "Which roads are near Pavilion KL?"})
            followup = await workflow.advance({"question": "And on the other side?",
                                               "place_context": place["place_context"]})
            self.assertIn("Jalan Conlay", followup.get("answer", ""))
            self.assertNotIn("interrupt_id", followup)

    async def test_district_list_is_searchable_without_a_transcript_dump(self):
        with patch.object(workflow, "openai_output", side_effect=[
            proposal(topic="roads", street=""), workflow.DataDecision(decision="use_evidence", question="")
        ]):
            answer = await workflow.advance({"question": "What roads are available across the district?"})
            self.assertIn("545", answer["answer"])
            self.assertIn("search", answer["answer"].lower())
            self.assertLess(len(answer["answer"]), 400)

    async def test_city_block_clarification_and_weekend_morning(self):
        street = "Jalan Bukit Bintang"
        cross = "Jalan Imbi"
        first, second = "kl:123-0-0", "kl:456-0-0"
        links = {
            first: {"id": first, "name": street, "cross": [cross], "limits": "Jalan Imbi – OSM node 1234"},
            second: {"id": second, "name": street, "cross": [cross], "limits": "OSM node 5678 – Jalan Imbi"},
        }
        index = (links, {"jalan bukit bintang": [first, second], "jalan imbi": []},
                 re.compile(r"\b(?:jalan bukit bintang|jalan imbi)\b"), set())

        async def compute(payload):
            if payload["operation"] == "evidence":
                return {"target": "The selected block is closed."}
            spec = payload["spec"]
            return {"spec": spec, "targetIds": [spec["segment"]], "links": []}

        async def model(schema, _, data):
            if schema is workflow.DataDecision:
                return schema(decision="use_evidence", question="")
            if schema is workflow.ScenarioParameters:
                self.assertEqual(data["checked_target"]["id"], first)
                self.assertEqual(data["checked_target"]["demand"]["synthetic_car_trips"], 1800)
                return schema(change="closure", period="weekend_am", value=None)
            return workflow.Brief(headline="", findings=[])

        with (
            patch.object(workflow, "load_city_catalog", return_value=index),
            patch.object(kl_catalog, "load_city_catalog", return_value=index),
            patch.object(workflow, "compute", side_effect=compute),
            patch.object(workflow, "openai_output", side_effect=model),
        ):
            pending = await workflow.advance({
                "catalog": "kl", "question": "Close Jalan Bukit Bintang for a marathon next Saturday."
            })
            self.assertEqual(len(pending["block_options"]), 2)
            thread = pending["thread_id"]
            for reply in ("Jalan Imbi", "Use the block Jalan Imbi – OSM node 1234", "weekend morning"):
                pending = await workflow.advance({
                    "action": "resume", "thread_id": thread,
                    "interrupt_id": pending["interrupt_id"], "question": reply,
                })
                if reply == "Jalan Imbi":
                    self.assertIn("2 blocks of Jalan Bukit Bintang", pending["clarification"])
                if "OSM node" in reply:
                    self.assertIn("What time", pending["clarification"])
            self.assertEqual(pending["result"]["spec"], {
                "catalog": "kl", "period": "weekend_am", "segment": first, "change": "closure"
            })

    async def test_clarification_comparison_and_follow_up(self):
        async def model(schema, _, data):
            if schema is workflow.Proposal:
                return proposal()
            if schema is workflow.DataDecision:
                return schema(decision="use_evidence", question="")
            if schema is workflow.ScenarioParameters:
                return schema(change="closure", period="weekend", value=None)
            return workflow.Brief(
                headline="Traffic shifts across the network",
                findings=[
                    workflow.Finding(evidence_id="invented", explanation="Unknown"),
                    workflow.Finding(evidence_id="travel_time", explanation="Made-up figure 999"),
                    workflow.Finding(evidence_id="target", explanation="The selected block is closed."),
                ],
            )

        with (
            patch.object(workflow, "openai_output", AsyncMock(side_effect=model)) as ai,
            patch.object(workflow, "compute", wraps=workflow.compute) as solver,
        ):
            pending = await workflow.advance({"question": "Could we run a marathon on Jalan Alor on Saturday midday?"})
            self.assertIn("affect cars", pending["clarification"])
            self.assertNotIn("result", pending)
            solver.assert_not_awaited()
            reply = {
                "action": "resume", "thread_id": pending["thread_id"],
                "interrupt_id": pending["interrupt_id"], "question": "No cars on that block.",
            }
            with self.assertRaises(LookupError):
                await workflow.advance(dict(reply, interrupt_id="stale"))
            done = await workflow.advance(reply)
            self.assertEqual(done["thread_id"], pending["thread_id"])
            result = done["result"]
            self.assertEqual(result["spec"]["segment"], "block:182295691-0")
            self.assertEqual(result["trips"], 2400)
            self.assertEqual(len(result["targetIds"]), 4)
            self.assertEqual(set(result["links"][0]), {"id", "name", "before", "after", "delta"})
            self.assertNotIn("flow", result["base"])
            self.assertIn("4 segments", done["report"]["evidence"]["target"])
            self.assertEqual(done["report"]["findings"], [
                {"evidence_id": "travel_time", "explanation": ""},
                {"evidence_id": "target", "explanation": "The selected block is closed."},
            ])
            self.assertEqual([call.args[0] for call in ai.await_args_list], [
                workflow.Proposal, workflow.DataDecision,
                workflow.Proposal, workflow.DataDecision, workflow.ScenarioParameters, workflow.Brief,
            ])
            review = ai.await_args_list[3].args[2]["mapped_target"]
            self.assertEqual(review["mapped_segments"], 4)
            self.assertEqual(review, ai.await_args_list[4].args[2]["checked_target"])
            self.assertEqual(review["demand"]["synthetic_car_trips"], 2400)
            self.assertEqual(solver.await_count, 2)
            with self.assertRaises(LookupError):
                await workflow.advance(reply)
            request = {
                "action": "compare", "thread_id": done["thread_id"],
                "alternative": {"change": "earlier", "trip_count": 1800},
            }
            compared = await workflow.advance(request)
            self.assertEqual(compared["result"], result)
            self.assertIn("1,800 trips", compared["report"]["evidence"]["alternative_scope"])
            evidence_input = solver.await_args.args[0]
            self.assertLessEqual(len(evidence_input["primary"]["links"]), 7)
            self.assertLessEqual(len(evidence_input["alternative"]["run"]["links"]), 7)
            self.assertEqual(await workflow.advance(request), compared)
            self.assertEqual(solver.await_count, 4)
            explained = await workflow.advance({
                "action": "explain", "thread_id": done["thread_id"], "question": "Where does traffic go?",
            })
            self.assertEqual(explained["result"], result)
            self.assertEqual([call.args[0] for call in ai.await_args_list[6:]], [workflow.Brief, workflow.Brief])
            self.assertEqual(solver.await_count, 4)
            with patch.object(workflow, "compute", side_effect=RuntimeError):
                failed = await workflow.advance(dict(request, alternative={"change": "earlier", "trip_count": 1500}))
            self.assertIn("primary result is still available", failed["comparison_error"])
            self.assertNotIn("alternative_scope", failed["report"]["evidence"])
            self.assertEqual(failed["result"], result)
            retried = await workflow.advance(request)
            self.assertIn("1,800 trips", retried["report"]["evidence"]["alternative_scope"])

    async def test_data_agent_can_pause_a_valid_request_and_resume_into_a_lookup(self):
        ask = workflow.DataDecision(decision="ask_planner", question="Do you want a run or just the road facts?")
        accept = workflow.DataDecision(decision="use_evidence", question="")
        with (
            patch.object(workflow, "openai_output", side_effect=[
                proposal(), ask, proposal(topic="road_facts"), accept,
            ]) as model,
            patch.object(workflow, "compute", new_callable=AsyncMock) as solver,
        ):
            pending = await workflow.advance({"question": "Close Jalan Alor on Saturday."})
            self.assertEqual(pending["clarification"], ask.question)
            answer = await workflow.advance({
                "action": "resume", "thread_id": pending["thread_id"],
                "interrupt_id": pending["interrupt_id"], "question": "Just the mapped road facts.",
            })
            self.assertIn("Lane-count tags", answer["answer"])
            self.assertNotIn("result", answer)
            self.assertEqual(model.await_count, 4)
            solver.assert_not_awaited()

    async def test_builder_cannot_change_validated_parameters(self):
        parameters = workflow.ScenarioParameters(change="speed", period="pm", value=35)
        with (
            patch.object(workflow, "openai_output", side_effect=[
                proposal(change="speed", period="pm", value=15),
                workflow.DataDecision(decision="use_evidence", question=""), parameters,
            ]) as model,
            patch.object(workflow, "compute", new_callable=AsyncMock) as solver,
        ):
            with self.assertRaisesRegex(RuntimeError, "Scenario Builder"):
                await workflow.advance({"question": "Limit Jalan Alor to 15 km/h in the evening peak."})
            self.assertEqual(model.await_count, 3)
            solver.assert_not_awaited()

    async def test_legacy_manual_block_and_current_raw_segment(self):
        spec = {"segment": "182295691-0", "change": "closure", "period": "weekend", "tripCount": 2000}
        request = {"action": "manual", "spec": spec}
        with patch.object(workflow, "openai_output", side_effect=ValueError("offline")):
            legacy = await workflow.advance(request)
            current = await workflow.advance(dict(request, catalog="p120"))
        self.assertEqual(legacy["result"]["spec"]["segment"], "block:182295691-0")
        self.assertEqual(len(legacy["result"]["targetIds"]), 4)
        self.assertEqual(current["result"]["spec"], spec)
        self.assertEqual(current["result"]["targetIds"], [spec["segment"]])
        self.assertEqual(current["result"]["trips"], 2000)

    async def test_lookups_use_verified_evidence_without_assignment(self):
        cases = [
            ("Which roads are near Pavilion Kuala Lumpur?", proposal(topic="roads", street=""), "Jalan Raja Chulan"),
            ("What is the data source?", proposal(topic="sources"), "Department of Statistics Malaysia"),
            ("Which tags exist on Jalan Alor?", proposal(topic="road_facts"), "Lane-count tags"),
        ]
        with patch.object(workflow, "compute", new_callable=AsyncMock) as solver:
            for question, intent, expected in cases:
                with patch.object(workflow, "openai_output", side_effect=[intent, workflow.DataDecision(decision="use_evidence", question="")]):
                    answer = await workflow.advance({"question": question})
                    self.assertIn(expected, answer["answer"])
                    self.assertNotIn("result", answer)
            solver.assert_not_awaited()

    async def test_district_busiest_and_named_baseline(self):
        with patch.object(workflow, "openai_output", side_effect=[
            proposal(topic="busiest", street=""), workflow.DataDecision(decision="use_evidence", question=""),
            workflow.ScenarioParameters(change="baseline", period="weekend", value=None),
        ]):
            answer = await workflow.advance({"question": "Which named segment has the highest baseline flow?"})
        self.assertIn("district's named segments", answer["answer"])
        self.assertIn("synthetic car trips", answer["answer"])
        self.assertNotIn("result", answer)
        intent = proposal(topic="baseline_flow", street="Jalan Pudu", period="am", change="unclear")
        with patch.object(workflow, "openai_output", side_effect=[
            intent, workflow.DataDecision(decision="use_evidence", question=""),
            workflow.ScenarioParameters(change="baseline", period="am", value=None), ValueError("unavailable"),
        ]):
            baseline = await workflow.advance({"question": "How busy is Jalan Pudu on weekday mornings?"})
        self.assertEqual(baseline["result"]["spec"]["change"], "baseline")
        self.assertEqual(baseline["result"]["trips"], 3600)
        self.assertFalse(baseline["report"]["ai"])
        self.assertIn("baseline", baseline["report"]["evidence"]["target"])


if __name__ == "__main__":
    unittest.main()
