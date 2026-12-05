"""TrafficLens desktop planner. Analytical state belongs to the local Workflow."""

from html import escape
from pathlib import Path
from math import atan2, degrees

import streamlit as st
import streamlit.components.v1 as components
from trafficlens import intent
from trafficlens.model import explain, load_data
from trafficlens.workflow import State, advance
from trafficlens.ui.presentation import (
    briefing,
    direction,
    impact_title,
    losses,
    volume,
)

ROOT = Path(__file__).parent
st.set_page_config(page_title="TrafficLens · Bukit Bintang", layout="wide")
road_map = components.declare_component("road_map", path=str(ROOT / "trafficlens/map"))


@st.cache_resource
def inputs():
    return load_data()


try:
    network, study = inputs()
except (OSError, ValueError) as exc:
    st.error(f"Cannot load district inputs: {exc}")
    st.stop()

session = st.session_state
if "workflow" not in session:
    session.workflow = State()
    session.version = 0
    session.history = []
if "next_inspect" in session:
    session.inspect = session.pop("next_inspect")
state = session.workflow
result = state.result
blocks = {s.street: s for s in study.segments}
allowed = {i: s.street for s in study.segments for i in s.closed}
by_id = {r["id"]: r for r in result["links"]} if result else {}
topics = ["Largest increases", "Trip totals", "Demand", "Method"]


def record(role, message):
    session.history.append((role, message))


def dispatch(action, value="", *, selection=False, fresh=False, refresh=True):
    try:
        current = session.workflow
        if selection and current.result:
            current = advance(current, "revise", "", network, study)
        with st.spinner("Running closure…" if action == "confirm" else "Updating…"):
            updated = advance(current, action, value, network, study)
    except (ValueError, OSError) as exc:
        record(
            "assistant",
            f"The request could not finish. {exc} Start a new request or choose a block.",
        )
        session.workflow = State()
        session.version += 1
        session.pop("saved_answer", None)
        if refresh:
            st.rerun()
        return
    if fresh:
        session.history = []
        session.pop("composer", None)
    elif state.result:
        record(
            "assistant",
            state.result["block"]
            + " · "
            + impact_title(state.result)
            + " "
            + explain(state.result, "Trip totals"),
        )
        for question, answer in session.get("saved_answer", []):
            record("user", question)
            record("assistant", answer)
    if selection:
        record("event", "Selected on map · " + value)
    if action == "ask":
        record("user", value)
    if updated.message:
        record("assistant", updated.message)
    elif updated.phase == "preview":
        record(
            "assistant",
            f"Review the {updated.street} block and modeled period on the map.",
        )
    elif action == "reset" and not fresh:
        record("event", "Selection cleared")
    session.workflow = updated
    session.version += 1
    for key in ("inspect", "map_mode", "saved_answer", "topic"):
        session.pop(key, None)
    if refresh:
        st.rerun()


def inspect(link_id):
    session.inspect = link_id


def render_history():
    for role, message in session.history:
        label = {
            "user": "You",
            "assistant": "TrafficLens",
            "event": "Selection update",
        }[role]
        st.html(
            f'<div class="turn {role}" aria-label="{label}">{escape(message)}</div>'
        )


def result_card():
    st.subheader(impact_title(result))
    st.html(
        '<div class="rank-head"><span>Largest modeled increases</span><span>Change</span></div>'
    )
    for row in result["gainers"]:
        (x1, y1), (x2, y2) = row["xy"]
        compass = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")[
            round(degrees(atan2(x2 - x1, y2 - y1)) / 45) % 8
        ]
        st.button(
            f"{row['street']} · {compass} **{volume(row['change'], signed=True)}**",
            help=f"Inspect {direction(row)}",
            key="gain_" + row["id"],
            on_click=inspect,
            args=(row["id"],),
            use_container_width=True,
        )
    if declines := losses(result):
        row = declines[0]
        st.write(
            f"Largest open-link decrease · {row['street']} {volume(row['change'], signed=True)}"
        )
    st.caption("Vehicles per modeled period")
    after = result["after"]
    if (
        after["input"] > 0
        and after["unserved"] == 0
        and result["before"]["unserved"] == 0
    ):
        st.write(
            f"All {volume(after['input'])} modeled trips still reach their destination."
        )
    else:
        st.write(
            f"{volume(after['served'])} of {volume(after['input'])} modeled trips have a route after closure."
        )
    if result["route"]:
        st.write(" → ".join(result["route"]))
    st.caption(result["period"] + " · Synthetic demand")
    with st.expander("Run details"):
        st.metric(
            "Modeled trips with a route",
            f"{volume(after['served'])} / {volume(after['input'])}",
        )
        st.write(result["block"])
        st.write(explain(result, "Trip totals"))
        st.write(explain(result, "Demand"))
        st.write(explain(result, "Method"))
        st.caption(f"© OpenStreetMap contributors · {result['snapshot']}")
        st.code(briefing(result), language=None, wrap_lines=True)
    copy_template = (ROOT / "trafficlens/ui/copy.html").read_text()
    components.html(
        copy_template.replace("{{BRIEFING}}", escape(briefing(result))), height=42
    )
    if session.get("saved_answer"):
        for question, answer in session.saved_answer:
            st.html(f'<div class="turn user">{escape(question)}</div>')
            st.write(answer)
    with st.container(key="result_actions", horizontal=True):
        with st.popover("Ask about this result"):
            topic = st.selectbox("Explore the saved run", topics, key="topic")
            st.write(explain(result, topic))
        st.button(
            "Revise closure or period",
            on_click=dispatch,
            args=("revise",),
            kwargs={"refresh": False},
        )
        st.button(
            "New question",
            on_click=dispatch,
            args=("reset",),
            kwargs={"fresh": True, "refresh": False},
        )


st.html("<style>" + (ROOT / "trafficlens/ui/workspace.css").read_text() + "</style>")
st.html(
    '<header class="brand"><strong>TrafficLens</strong><span>Bukit Bintang</span></header>'
)
map_column, chat = st.columns([0.62, 0.38], gap=None)
with map_column, st.container(key="map_pane"):
    edges = (
        result["links"]
        if result
        else [
            dict(
                **e.model_dump(),
                change=0,
                closed=bool(state.street) and allowed.get(e.id) == state.street,
            )
            for e in network.links
        ]
    )
    with st.container(key="map_tools"):
        if not result:
            choice = st.selectbox(
                "Find a street",
                list(blocks),
                index=None,
                placeholder="Find a street",
                label_visibility="collapsed",
                key=f"street_{session.version}",
            )
            if choice:
                dispatch("select", choice, selection=True)
        else:
            mode = st.radio(
                "Map view",
                ["Baseline", "With closure", "Change"],
                index=2,
                horizontal=True,
                key="map_mode",
                label_visibility="collapsed",
            )
    with st.container(key="inspector"):
        if result:
            link_id = st.selectbox(
                "Inspect a directed link",
                list(by_id),
                index=None,
                key="inspect",
                placeholder="Inspect a directed link",
                label_visibility="collapsed",
                format_func=lambda i: f"{by_id[i]['street']} · {direction(by_id[i])}",
            )
            if link_id:
                link = by_id[link_id]
                st.write(
                    f"Baseline {volume(link['baseline'])} → With closure {volume(link['scenario'])} "
                    f"({volume(link['change'], signed=True)} vehicles per modeled period)"
                )
                if link_id in allowed and st.button("Preview closure here"):
                    dispatch("select", allowed[link_id], selection=True)
    block = blocks.get(state.street)
    markers = []
    if block:
        for cross in block.cross:
            nodes = {n for e in network.links if e.street == cross for n in (e.u, e.v)}
            point = next(
                (
                    p
                    for e in network.links
                    if e.id in block.closed
                    for n, p in zip((e.u, e.v), e.xy)
                    if n in nodes
                ),
                None,
            )
            if point:
                markers.append([point, cross])
    event = road_map(
        edges=[dict(**row, pick=row["id"] in allowed) for row in edges],
        markers=markers,
        complete=bool(result),
        mode=mode if result else "",
        inspected=link_id if result else None,
        version=session.version,
        key="district",
        default=None,
    )
    if (
        event
        and event.get("version") == session.version
        and event.get("nonce") != session.get("last_click")
    ):
        session.last_click = event["nonce"]
        clicked = event.get("id")
        if result and clicked in by_id:
            # Set widget state before its next instantiation.
            session.next_inspect = clicked
            st.rerun()
        elif not result and clicked in allowed:
            dispatch("select", allowed[clicked], selection=True)
    if state.phase == "preview" and block:
        with st.container(key="review"):
            st.subheader(block.street)
            st.write("Between " + " and ".join(block.cross))
            pairs = {(e.u, e.v) for e in network.links if e.id in block.closed}
            scope = (
                "Both directions"
                if any((v, u) in pairs for u, v in pairs)
                else "One way"
            )
            st.write(f"Full car closure · {scope} · {len(block.closed)} directed links")
            st.write(study.period)
            st.caption(
                "Synthetic demand"
                + (f" · Requested: {state.requested}" if state.requested else "")
            )
            run, clear = st.columns(2)
            if run.button(
                "Run closure",
                key=state.preview,
                type="primary",
                use_container_width=True,
            ):
                dispatch("confirm", state.preview)
            if clear.button("Clear selection", use_container_width=True):
                dispatch("reset")
    elif state.accept_period and state.street:
        with st.container(key="review"):
            st.write(state.message)
            if st.button("Use Saturday 09:00–10:00"):
                dispatch("accept")

with chat, st.container(key="conversation"):
    with st.container(key="thread"):
        if not session.history and not result:
            with st.container(key="welcome"):
                st.subheader("Which road would you like to close?")
                if st.button(
                    "Close Jalan Mesui on Saturday", key="example", use_container_width=True
                ):
                    session.composer = "Close Jalan Mesui on Saturday"
        else:
            render_history()
        if result:
            result_card()
    prompt = st.chat_input(
        "Ask a follow-up…" if result else "Describe a road closure…", key="composer"
    )
    if prompt and prompt.strip():
        if not result:
            dispatch("ask", prompt.strip())
        previous = list(session.get("saved_answer", []))
        parsed = intent.parse(prompt, "", study.period, question=True)
        answer = (
            explain(result, parsed.topic)
            if parsed and parsed.topic in topics
            else (
                "Choose Largest increases, Trip totals, Demand or Method under Ask about this result."
            )
        )
        session.saved_answer = previous + [(prompt, answer)]
        st.rerun()
