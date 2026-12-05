from dataclasses import dataclass, replace
from uuid import uuid4

from . import intent
from .model import build_run_plan, run_simulation


@dataclass(frozen=True)
class State:
    phase: str = "select"
    street: str = ""
    preview: str = ""
    requested: str = ""
    accept_period: bool = False
    result: dict | None = None
    message: str = ""
    revising: bool = False
    pending: str = ""
    turns: int = 0


def advance(state, action, value, network, study, parser=intent.parse):
    segments = {s.street: s for s in study.segments}
    if action == "reset":
        return State()
    if action == "revise" and state.phase == "complete":
        return advance(
            replace(state, phase="select", result=None, revising=True),
            "select",
            state.street,
            network,
            study,
        )
    if action == "ask" and state.phase in {"select", "preview"}:
        prompt = value
        if state.revising:
            prompt = f"Revise the existing full closure of {state.street}. Keep the street if omitted. Change requested: {value}"
        if state.pending:
            prompt = f"{state.pending}\nClarification requested: {state.message}\nPlanner reply: {value}"
        parsed = parser(prompt, [s.label for s in segments.values()], study.period)
        if parsed is None:
            return State(
                message="Choose the block and review the available Saturday profile."
            )
        if parsed.action == "unclear" and state.turns < 3:
            return replace(
                state,
                phase="select",
                preview="",
                pending=prompt,
                turns=state.turns + 1,
                message="Which block should be fully closed to cars? Enter a clarification or choose a street.",
            )
        if parsed.action != "closure":
            return State(
                message="Choose a full car closure on one of the available blocks."
            )
        draft = State(
            revising=state.revising,
            requested=parsed.requested_period
            or (state.requested if state.revising else ""),
            accept_period=parsed.period_match == "unavailable",
        )
        matches = [
            s
            for s in segments.values()
            if s.street.casefold() == (parsed.street or "").casefold()
            and all(
                c.casefold() in [k.casefold() for k in s.cross]
                for c in parsed.cross_streets
            )
        ]
        if len(matches) != 1:
            return replace(
                draft,
                pending=prompt if state.turns < 3 else "",
                turns=state.turns + 1,
                message="Choose the intended block from the available streets.",
            )
        return advance(draft, "select", matches[0].street, network, study)
    if (
        action == "select"
        and state.phase in {"select", "preview"}
        and value in segments
    ):
        if state.accept_period:
            return replace(
                state,
                street=value,
                phase="select",
                preview="",
                message="The requested period is unavailable. Accept the Saturday profile to continue.",
            )
        return replace(
            state,
            street=value,
            phase="preview",
            preview=uuid4().hex,
            message="",
            pending="",
            turns=0,
        )
    if (
        action == "accept"
        and state.phase == "select"
        and state.accept_period
        and state.street
    ):
        return advance(
            replace(state, accept_period=False), "select", state.street, network, study
        )
    if action == "confirm" and state.phase == "preview" and value == state.preview:
        plan = build_run_plan(network, study, segments[state.street], state.requested)
        return replace(
            state, phase="complete", preview="", result=run_simulation(plan), message=""
        )
    raise ValueError(
        "This action is no longer available. Review the current selection."
    )
