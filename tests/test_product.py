import pytest
from pydantic import ValidationError
from streamlit.testing.v1 import AppTest
from trafficlens.model import load_data, build_run_plan, run_simulation, validate, Link
from trafficlens.workflow import State, advance
from trafficlens.intent import Intent, parse
from tools.check_demo import check

network, study = load_data()


def step(state, action, value="", **kwargs):
    return advance(state, action, value, network, study, **kwargs)


def test_demo():
    r = check()
    assert len(r["links"]) == len(network.links)
    assert sorted(r["gainers"], key=lambda e: (-e["change"], e["id"])) == r["gainers"]


@pytest.mark.parametrize(
    "trips,baseline,closure",
    [
        ([("1657066287", "1657066288", 10)], 10, 0),
        ([("1657066288", "1657066287", 5)], 0, 0),
        ([("1657066287", "1657066287", 7)], 7, 7),
        ([("1657066287", "1657066288", 0)], 0, 0),
    ],
)
def test_trip_accounting(trips, baseline, closure):
    block = study.segments[0]
    n = network.model_copy(
        update={"links": tuple(e for e in network.links if e.id in block.closed)}
    )
    s = study.model_copy(update={"segments": (block,), "trips": trips})
    r = run_simulation(build_run_plan(n, s, block))
    for totals, served in [(r["before"], baseline), (r["after"], closure)]:
        assert totals == {
            "input": trips[0][2],
            "served": served,
            "unserved": trips[0][2] - served,
        }


def test_invalid_inputs():
    with pytest.raises(ValueError):
        validate(network, study.model_copy(update={"snapshot": "wrong"}))
    with pytest.raises(ValueError):
        validate(
            network, study.model_copy(update={"trips": [("missing", "missing", 10)]})
        )
    with pytest.raises(ValidationError):
        Link.model_validate(dict(network.links[0].model_dump(), meters=float("nan")))


def test_confirm_and_revision(monkeypatch):
    s = step(State(), "select", "Jalan Mesui")
    revision = step(s, "select", "Jalan Nagasari")
    with pytest.raises(ValueError):
        step(revision, "confirm", s.preview)
    done = step(s, "confirm", s.preview)
    assert done.result["after"]["served"] == 80
    with pytest.raises(ValueError):
        step(done, "confirm", s.preview)
    revised = step(done, "revise")
    assert (
        revised.street == s.street
        and revised.preview != s.preview
        and revised.result is None
    )
    assert step(done, "reset") == State()


def test_missing_key(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    assert parse("close Mesui", "", "") is None
    assert step(State(), "ask", "Close Jalan Mesui").phase == "select"


def test_unavailable_period():
    def parser(*_):
        return Intent(
            action="closure",
            street="Jalan Mesui",
            cross_streets=[],
            requested_period="Sunday",
            period_match="unavailable",
        )

    s = step(State(), "ask", "Sunday", parser=parser)
    assert s.phase == "select" and s.accept_period
    s = step(s, "accept")
    r = step(s, "confirm", s.preview).result
    assert r["requested"] == "Sunday" and r["period"].startswith("Saturday")


def test_ui():
    at = AppTest.from_file("app.py", default_timeout=25).run()
    at.selectbox[0].select("Jalan Mesui").run()
    next(b for b in at.button if b.label == "Run closure").click().run()
    assert at.metric[0].value == "80 / 80"
    at.selectbox[-1].select("Demand").run()
    assert not at.exception
    next(b for b in at.button if b.label == "Revise closure or period").click().run()
    assert any(b.label == "Run closure" for b in at.button)
    assert not at.exception


def test_clarification_retains_original_constraint():
    calls = []

    def parser(text, catalog, period):
        calls.append(text)
        return Intent(
            action="closure",
            street=None if len(calls) == 1 else "Jalan Mesui",
            cross_streets=[],
            requested_period="Sunday",
            period_match="unavailable",
        )

    state = step(State(), "ask", "Close a street on Sunday", parser=parser)
    assert state.pending
    state = step(state, "ask", "Jalan Mesui", parser=parser)
    assert (
        "Sunday" in calls[1] and state.accept_period and state.street == "Jalan Mesui"
    )


def test_provider_contract_without_network(monkeypatch):
    from unittest.mock import MagicMock
    from trafficlens import intent

    fake = MagicMock()
    endpoint = fake.return_value.__enter__.return_value.responses.parse
    endpoint.return_value.output_parsed = intent.Topic(topic="Demand")
    monkeypatch.setenv("OPENAI_API_KEY", "test-only")
    monkeypatch.setattr(intent, "OpenAI", fake)
    assert parse("Where are the trips from?", "", "", question=True).topic == "Demand"
    assert endpoint.call_args.kwargs["store"] is False
    endpoint.side_effect = ValueError("Invalid response")
    assert parse("close Mesui", "", "") is None
