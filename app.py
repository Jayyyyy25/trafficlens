from pathlib import Path
import streamlit as st
import streamlit.components.v1 as components
from trafficlens import intent
from trafficlens.model import load_data, explain
from trafficlens.workflow import State, advance

st.set_page_config(page_title="TrafficLens · Bukit Bintang", layout="wide")
road_map = components.declare_component(
    "road_map", path=str(Path(__file__).parent / "trafficlens/map")
)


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
state = session.workflow
result = state.result
blocks = {s.street: s for s in study.segments}
allowed = {i: s.street for s in study.segments for i in s.closed}


def act(action, value=""):
    try:
        session.workflow = advance(state, action, value, network, study)
    except ValueError as exc:
        st.error(str(exc))
        st.stop()
    session.version += 1
    session.pop("answer", None)
    session.pop("inspect", None)
    st.rerun()


st.caption("KUALA LUMPUR   /   BUKIT BINTANG")
st.title("TrafficLens")
control, map_col = st.columns([0.37, 0.63], gap="large")
with control:
    st.subheader("Closure impact" if result else "Which block would you like to close?")
    if state.message:
        st.info(state.message)
    if result:
        st.write(result["block"])
        st.metric(
            "Trips with a route",
            f"{result['after']['served']} / {result['after']['input']}",
        )
        if result["route"]:
            st.markdown("**Modeled route after closure**")
            st.write(" → ".join(result["route"]))
        st.write(explain(result, "Trip totals"))
        st.caption(explain(result, "Demand"))
        if st.button("Revise closure or period"):
            act("revise")
        if st.button("Start a new analysis"):
            act("reset")
    else:
        with st.form("request", clear_on_submit=True):
            text = st.text_input(
                "Describe a full closure", placeholder="Close Jalan Mesui on Saturday"
            )
            if st.form_submit_button("Review request") and text.strip():
                act("ask", text.strip())
        choice = st.selectbox(
            "Find a street",
            list(blocks),
            index=None,
            placeholder="Choose a block",
            key=f"block{session.version}",
        )
        if choice:
            act("select", choice)
        if state.accept_period and state.street:
            if st.button("Use Saturday 09:00–10:00"):
                act("accept")
        if state.phase == "preview":
            block = blocks[state.street]
            with st.container(border=True):
                st.subheader(block.street)
                st.write(" ↔ ".join(block.cross))
                st.write(f"Full car closure · {len(block.closed)} directed links")
                selected = [e for e in network.links if e.id in block.closed]
                both = any((a.u, a.v) == (b.v, b.u) for a in selected for b in selected)
                st.caption(
                    "Both directions"
                    if both
                    else f"One way · {block.cross[0]} → {block.cross[1]}"
                )
                st.write(study.period)
                st.caption("Synthetic demand · 80 car trips")
                if state.requested:
                    st.caption("Requested period · " + state.requested)
                if st.button("Run closure", type="primary", key=state.preview):
                    act("confirm", state.preview)
                if st.button("Clear selection"):
                    act("reset")
with map_col:
    st.subheader("Modeled volume change" if result else "District road network")
    edges = (
        result["links"]
        if result
        else [
            dict(**e.model_dump(), change=0, closed=allowed.get(e.id) == state.street)
            for e in network.links
        ]
    )
    rendered = [dict(**e, pick=e["id"] in allowed) for e in edges]
    markers = []
    if state.street:
        block = blocks[state.street]
        for cross in block.cross:
            cross_nodes = {
                node
                for edge in network.links
                if edge.street == cross
                for node in (edge.u, edge.v)
            }
            junction = next(
                (
                    (point, cross)
                    for edge in network.links
                    if edge.id in block.closed
                    for node, point in zip((edge.u, edge.v), edge.xy)
                    if node in cross_nodes
                ),
                None,
            )
            if junction:
                markers.append(junction)
    event = road_map(
        markers=markers,
        edges=rendered,
        complete=bool(result),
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
        if result and event["id"] in {e["id"] for e in edges}:
            session.inspect = event["id"]
        elif event["id"] in allowed:
            act("select", allowed[event["id"]])
    st.caption(
        "Dark dashed · closure　 Orange · increase　 Blue dashed · decrease　 Gray · unchanged"
        if result
        else "Green · selectable block　 Dark dashed · selected closure　 Drag to pan"
    )
    if result:
        by_id = {e["id"]: e for e in edges}
        lid = st.selectbox(
            "Inspect a directed link",
            list(by_id),
            index=None,
            key="inspect",
            format_func=lambda i: f"{by_id[i]['street']} · {by_id[i]['u']} → {by_id[i]['v']}",
        )
        if lid:
            e = by_id[lid]
            st.write(
                f"Baseline {e['baseline']} → Closure {e['scenario']} ({e['change']:+} vehicles per modeled period)"
            )
if result:
    st.divider()
    a, b = st.columns(2)
    with a:
        st.subheader("Largest increases")
        st.markdown(explain(result, "Largest increases"))
        st.caption(
            "Each row is one directed link. A vehicle may traverse several links."
        )
    with b:
        st.subheader("Ask about this result")
        topic = st.selectbox(
            "Explore the saved run",
            ["Method", "Demand", "Trip totals", "Largest increases"],
        )
        st.write(explain(result, topic))
        with st.form("followup"):
            q = st.text_input("Result question")
            if st.form_submit_button("Ask") and q.strip():
                parsed = intent.parse(q, "", study.period, question=True)
                session.answer = (
                    explain(result, parsed.topic)
                    if parsed and parsed.topic != "Other"
                    else "Choose a topic above to explore the saved result."
                )
        if session.get("answer"):
            st.write(session.answer)
with st.expander("Data sources and assumptions"):
    st.write(
        f"Roads: © OpenStreetMap contributors · snapshot {network.snapshot}. Four selected named streets. "
        f"Demand: {study.profile}, 80 synthetic cars between the two ends of Jalan Mesui. "
        f"Routing: shortest free-flow time, assumed {study.speed_kmh:g} km/h. "
        "Turn restrictions, traffic signals, queues and congestion are omitted."
    )
    st.markdown(
        "[OpenStreetMap attribution and license](https://www.openstreetmap.org/copyright)"
    )
