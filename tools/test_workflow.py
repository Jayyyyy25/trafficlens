"""Offline checks for the agents' deterministic catalogue and clarification tools."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from workflow import Proposal, check_proposal, place_info, planner_turns, verify_request


def proposal(**fields):
    defaults = dict(topic="simulate",street="Jalan Alor",additional_streets=[],place="",endpoint_a="",endpoint_b="",
                    segment_id="",change="closure",value=None,period="weekend",uncertainty="")
    return Proposal(**(defaults | fields))


class BukitBintangWorkflow(unittest.TestCase):
    def test_event_is_not_implicitly_a_closure(self):
        _, question = verify_request(proposal(), ["Could we use Jalan Alor for a marathon on Saturday midday?"])
        self.assertTrue(question)
        history = "Could we hold a marathon?\nReviewer: Should the road be closed?\nPlanner: Saturday midday."
        _, question = verify_request(proposal(), planner_turns(history))
        self.assertTrue(question)
        _, question = verify_request(proposal(), planner_turns(history + "\nPlanner: No cars during that hour."))
        self.assertIsNone(question)

    def test_cross_streets_form_a_bounded_edit(self):
        target, problem = check_proposal(proposal(endpoint_a="Changkat Bukit Bintang",endpoint_b="Jalan Bukit Bintang"))
        self.assertIsNone(problem)
        self.assertEqual(8,len(target.link_ids))

    def test_shared_edit_keeps_both_roads(self):
        target, problem = check_proposal(proposal(additional_streets=["Jalan Mesui"]))
        self.assertIsNone(problem)
        self.assertEqual(set(target.segments),{"street:Jalan Alor","street:Jalan Mesui"})

    def test_nearby_roads_use_landmark_evidence(self):
        p, problem = verify_request(proposal(topic="roads",street=""),["Which mapped roads are near Pavilion Kuala Lumpur?"])
        self.assertIsNone(problem)
        self.assertEqual(p.topic,"place")
        answer,problem=place_info(p.place)
        self.assertIsNone(problem)
        self.assertIn("Jalan Raja Chulan (about 78 m)",answer)
        _,problem=place_info("Pavilion")
        self.assertTrue(problem)

    def test_limits_and_unmatched_street(self):
        for p in [proposal(street="Unmapped Example Street"),proposal(period="unclear"),proposal(change="capacity",value=150)]:
            _,question=check_proposal(p)
            self.assertTrue(question)


if __name__=="__main__":
    unittest.main()
