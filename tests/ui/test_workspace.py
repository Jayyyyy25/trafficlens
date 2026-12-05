"""Interaction tests for the planner UI against the local workflow."""

from unittest.mock import patch

from streamlit.testing.v1 import AppTest
from trafficlens import workflow
from trafficlens.intent import Intent, Topic


def button(app, label):
    return next(b for b in app.button if b.label == label)


def test_conversation_preview_result_and_revision():
    real_advance = workflow.advance

    def parse_closure(*_):
        return Intent(
            action="closure",
            street="Jalan Mesui",
            cross_streets=[],
            period_match="unavailable",
            requested_period="Sunday",
        )

    def advance(state, action, value, network, study):
        return real_advance(state, action, value, network, study, parser=parse_closure)

    with (
        patch.object(workflow, "advance", advance),
        patch.object(
            workflow, "run_simulation", wraps=workflow.run_simulation
        ) as solver,
        patch("trafficlens.intent.parse", return_value=Topic(topic="Trip totals")),
    ):
        app = AppTest.from_file("app.py").run()
        app.chat_input[0].set_value("Close Jalan Mesui on Sunday").run()
        assert not any(b.label == "Run closure" for b in app.button)
        button(app, "Use Saturday 09:00–10:00").click().run()
        assert solver.call_count == 0
        button(app, "Run closure").click().run()
        result = app.session_state.workflow.result
        assert result["requested"] == "Sunday"
        assert app.metric[0].value == "80 / 80"
        app.radio[0].set_value("Baseline").run()
        app.chat_input[0].set_value("How many trips were served?").run()
        assert "80 served" in app.session_state.saved_answer[0][1]
        assert app.session_state.workflow.result == result
        button(app, "Revise closure or period").click().run()
        assert any(
            "How many trips" in message for _, message in app.session_state.history
        )
        assert solver.call_count == 1
        button(app, "Run closure").click().run()
        assert solver.call_count == 2
        button(app, "New question").click().run()
        assert not app.session_state.history
        assert not app.exception


def test_failed_confirmation_keeps_chat_and_offers_fresh_selection():
    app = AppTest.from_file("app.py").run()
    app.selectbox[0].select("Jalan Mesui").run()
    with patch.object(
        workflow, "run_simulation", side_effect=ValueError("Invalid input bundle")
    ):
        button(app, "Run closure").click().run()
    assert any(
        "Invalid input bundle" in message for _, message in app.session_state.history
    )
    assert app.session_state.workflow.result is None
    assert app.selectbox[0].value is None
    assert app.chat_input and not app.exception
