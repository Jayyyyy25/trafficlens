"""Resolve district streets, junctions and places against locally bundled evidence."""

import difflib
import json
import re
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel
from demand_profiles import Period
from landmarks import EDIT, FRONT, load_places, normalize, place_index

from domain_knowledge import retrieve_guidance

ROOT = Path(__file__).resolve().parent
PERIOD_LABELS = {
    "am": "weekday morning peak",
    "pm": "weekday evening peak",
    "weekend": "weekend midday",
    "weekend_am": "weekend morning",
    "weekend_pm": "weekend evening",
    "offpeak": "weekday off-peak",
    "night": "night",
}


class Proposal(BaseModel):
    topic: Literal[
        "simulate",
        "baseline_flow",
        "busiest",
        "road_facts",
        "roads",
        "sources",
        "method",
        "place",
        "unsupported",
    ]
    street: str
    place: str
    additional_streets: list[str]
    endpoint_a: str
    endpoint_b: str
    segment_id: str
    change: Literal["closure", "capacity", "speed", "bus", "unclear"]
    value: float | None
    period: Period | Literal["unclear"]
    uncertainty: str


@lru_cache(maxsize=1)
def catalog_info():
    return json.loads((ROOT / "data/catalog-info.json").read_text())


@lru_cache(maxsize=1)
def load_catalog():
    catalog = json.loads((ROOT / "data/scenarios.json").read_text())
    info = catalog_info()
    streets = {name: key for key, (name, _) in catalog.items() if key.startswith("street:")}
    blocks = defaultdict(list)
    lookup = defaultdict(set)
    for key, (name, _) in catalog.items():
        if not key.startswith(("street:", "block:")):
            blocks[name].append(key)
    for name in streets:
        full = normalize(name)
        lookup[full].add(name)
        lookup[re.sub(r"^(?:jalan|lorong|persiaran|lebuh) ", "", full)].add(name)
    return catalog, streets, blocks, lookup, set(info["busEligible"])


@lru_cache(maxsize=1)
def mapped_attributes():
    # The importer packages JSON into a script so the offline map also works over file://.
    source = (ROOT / "network.js").read_text()
    data = json.loads(source[source.index("{") : source.rindex("}") + 1])
    fields = [
        "a",
        "b",
        "name",
        "meters",
        "oneway",
        "roadClass",
        "taggedLanes",
        "taggedForwardLanes",
        "taggedBackwardLanes",
        "taggedSpeed",
        "taggedForwardSpeed",
        "taggedBackwardSpeed",
    ]
    return {link["id"]: {k: link.get(k) for k in fields} for link in data["links"]}


def mapped_road_summary(ids):
    attrs = mapped_attributes()
    rows = [attrs[i] for i in ids if i in attrs]
    if not rows:
        return ""
    length = sum(row["meters"] for row in rows)
    oneway = sum(1 for row in rows if row["oneway"])
    classes = ", ".join(sorted({row["roadClass"] for row in rows}))
    lines = [
        f"Mapped carriageway length across these segments: {length/1000:.2f} km. "
        f"Classes: {classes}. One-way segments: {oneway} of {len(rows)}."
    ]
    junctions = {row[edge] for row in rows for edge in ("a", "b")}
    target_names = {row["name"] for row in rows}
    neighbors = sorted(
        {
            r["name"]
            for r in attrs.values()
            if r["name"]
            and r["name"] not in target_names
            and r["name"] != "Unnamed street"
            and (r["a"] in junctions or r["b"] in junctions)
        }
    )
    if neighbors:
        lines.append("Mapped connecting streets: " + ", ".join(neighbors) + ".")
    lanes = Counter(row["taggedLanes"] for row in rows if row["taggedLanes"] is not None)
    speed = Counter(row["taggedSpeed"] for row in rows if row["taggedSpeed"] is not None)
    for label, counts, unit in [
        ("Lane-count tags", lanes, "lanes"),
        ("General speed-limit tags", speed, "km/h"),
    ]:
        present = sum(counts.values())
        values = ", ".join(f"{k:g} {unit} on {v} segment(s)" for k, v in sorted(counts.items()))
        lines.append(f"{label} cover {present} of {len(rows)} segments. " + (values + "." if values else ""))
    for field, label in [("taggedForwardSpeed", "Forward"), ("taggedBackwardSpeed", "Reverse")]:
        values = sorted({r[field] for r in rows if r[field] is not None})
        if values:
            lines.append(
                label + " directional speed-limit tags: " + ", ".join(f"{v:g} km/h" for v in values) + "."
            )
    return "\n".join(lines)


def place_info(name):
    query = normalize(name)
    if not query:
        return None, "Which named place or landmark should I look up?"
    places = load_places()
    by_id, names, _ = place_index()
    exact = [by_id[i] for i in names.get(query, ())] or [r for r in places if normalize(r["osm"]) == query]
    if len(exact) == 1:
        row = exact[0]
        nearby = ", ".join(f"{road['name']} (about {round(road['meters']):,} m)" for road in row["nearby"])
        return (
            f"{row['name']} is mapped as {row['category']} at {row['lat']:.5f}, {row['lon']:.5f}. "
            f"Nearby mapped roads: {nearby or 'none returned'}. Distances are straight-line estimates "
            f"from its mapped location. OpenStreetMap feature {row['osm']}."
        ), None
    if exact:
        examples = ", ".join(f"{r['name']} ({r['category']}, {r['osm']})" for r in exact[:4])
        return None, f"Several mapped places share this name. Please specify the feature ID: {examples}."
    names = {normalize(r["name"]): r["name"] for r in places}
    similar = sorted(n for n in names if query in n)[:4] or difflib.get_close_matches(
        query, names, n=4, cutoff=0.65
    )
    if similar:
        return None, "Which of these mapped places do you mean? " + ", ".join(names[n] for n in similar) + "."
    return (
        None,
        f"I could not match “{name}” to a named place in the study extract. Could you give the mapped name or a nearby mapped street?",
    )


@dataclass(frozen=True)
class Selection:
    key: str
    link_ids: tuple = ()
    segments: tuple = ()
    extent: str = ""

    def selected_ids(self):
        """Expand this validated selection using the same in-district catalogue as the solver."""
        if self.link_ids:
            return self.link_ids
        catalog, _, blocks, _, _ = load_catalog()
        selected = []
        for key in self.segments or (self.key,):
            if key.startswith("street:"):
                selected.extend(blocks[catalog[key][0]])
            elif key.startswith("block:"):
                selected.extend(catalog_info()["blockTargets"][key])
            else:
                selected.append(key)
        return tuple(dict.fromkeys(selected))

    def configure(self, spec):
        if self.link_ids:
            spec["linkIds"] = list(self.link_ids)
        if self.segments:
            spec["segments"] = list(self.segments)
        if self.extent:
            spec["extent"] = self.extent
        return spec


def selection_record(proposal, target):
    if target is None:
        return {}, {}
    catalog, streets, blocks, _, _ = load_catalog()
    meta = catalog_info()["meta"]
    if proposal.topic == "busiest" and not proposal.street and not proposal.segment_id:
        ids = [key for name in streets for key in blocks[name]]
        record = {"name": meta["region"], "extent": "All named segments in the study area"}
    else:
        name, extent = catalog[target.key]
        ids = target.selected_ids()
        record = {"id": target.key, "name": name, "extent": target.extent or extent}
    attrs = mapped_attributes()
    rows = [attrs[i] for i in ids]
    return selected_road_evidence(proposal, record, rows, meta)


def selected_road_evidence(proposal, record, rows, meta):
    record.update(
        {
            "mapped_segments": len(rows),
            "road_classes": sorted({r.get("roadClass") or "default" for r in rows}),
            "roads_source": meta["source"],
            "boundary_source": meta["boundarySource"],
        }
    )
    # A segment is covered if at least one modelled direction has a usable OSM tag.
    for prop, field in [
        ("Lanes", "segments_with_mapped_lane_tags"),
        ("Speed", "segments_with_mapped_speed_tags"),
    ]:
        record[field] = sum(
            bool(
                row.get("tagged" + prop)
                or row.get("taggedForward" + prop)
                or (not row.get("oneway") and row.get("taggedBackward" + prop))
            )
            for row in rows
        )
    if proposal.topic not in ("simulate", "baseline_flow", "busiest"):
        return record, {}
    change = proposal.change if proposal.topic == "simulate" else "baseline"
    if change == "unclear" or proposal.period == "unclear":
        return record, {}
    guidance = retrieve_guidance(change)
    period = guidance["periods"][proposal.period]
    record["demand"] = {
        "period": period[0],
        "synthetic_car_trips": period[1],
        "duration_hours": 1,
        "source": "TrafficLens synthetic demo profile",
    }
    defaults = guidance["classDefaults"]
    applicable = {road if road in defaults else "default" for road in record["road_classes"]}
    scoped_guidance = {
        **guidance,
        "periods": {proposal.period: period},
        "classDefaults": {road: defaults[road] for road in sorted(applicable)},
    }
    return record, scoped_guidance


def corridor(street, endpoint_a, endpoint_b):
    """Find the uniquely defined route between two actual junctions on one named road."""
    _, streets, blocks, lookup, _ = load_catalog()
    attrs = mapped_attributes()
    adjacency = defaultdict(list)
    for key in blocks[street]:
        a, b = attrs[key]["a"], attrs[key]["b"]
        adjacency[a].append((b, key))
        adjacency[b].append((a, key))

    def junctions(label):
        query = normalize(label)
        explicit = re.fullmatch(r"(?:junction |node |osm node )?(\d+)", query)
        if explicit and explicit.group(1) in adjacency:
            return {explicit.group(1)}
        candidates = lookup.get(query, ()) or (label,)
        return {
            node
            for row in attrs.values()
            if row["name"] in candidates
            for node in (row["a"], row["b"])
            if node in adjacency
        }

    starts, ends = junctions(endpoint_a), junctions(endpoint_b)
    if len(starts) != 1 or len(ends) != 1 or starts == ends:
        return None, (
            f"I could not identify two unique mapped junctions on {street}. "
            "Specify their OSM node IDs, one segment ID, or the full mapped street."
        )
    start, end = next(iter(starts)), next(iter(ends))

    def path(skip=None):
        parents = {start: None}
        queue = deque([start])
        while queue:
            node = queue.popleft()
            if node == end:
                ids = []
                while node != start:
                    node, link = parents[node]
                    ids.append(link)
                return ids[::-1]
            for nxt, key in adjacency[node]:
                if key != skip and nxt not in parents:
                    parents[nxt] = (node, key)
                    queue.append(nxt)
        return []

    ids = path()
    if not ids or any(path(key) for key in ids):
        return None, (
            f"The mapped sections of {street} do not form a unique path between those junctions. "
            "Select a segment ID or give more specific junctions."
        )
    return Selection(streets[street], tuple(ids), extent=f"{endpoint_a} – {endpoint_b}"), None


def resolve_target(proposal):
    """Resolve one target exactly. Approximate matches are suggestions only."""
    catalog, streets, blocks, lookup, _ = load_catalog()
    name = normalize(proposal.street)
    if proposal.segment_id:
        key = proposal.segment_id.strip()
        if key not in catalog:
            return (
                None,
                "That segment ID is absent from the bundled network. Which mapped street do you mean?",
            )
        if name and catalog[key][0] not in lookup.get(name, set()):
            return None, "The supplied street name and segment ID differ. Which should I use?"
        if proposal.endpoint_a or proposal.endpoint_b:
            return (
                None,
                "Please specify either a mapped segment ID or its two junctions so I can resolve the exact extent.",
            )
        return Selection(key), None
    if not name:
        return None, "Which Bukit Bintang road should I use?"
    matches = lookup.get(name, set())
    if len(matches) != 1:
        close = difflib.get_close_matches(name, lookup.keys(), n=4, cutoff=0.65)
        suggestions = sorted(matches or {candidate for alias in close for candidate in lookup[alias]})[:4]
        if suggestions:
            return (
                None,
                "Please confirm the mapped street name. Possible matches include "
                + ", ".join(suggestions)
                + ".",
            )
        return (
            None,
            f"I could not match “{proposal.street}” to a selectable road in the study boundary. Could you give its mapped street name?",
        )
    street = next(iter(matches))
    if not (proposal.endpoint_a or proposal.endpoint_b):
        return Selection(streets[street]), None
    if not (proposal.endpoint_a and proposal.endpoint_b):
        return None, "Which two junctions bound the section? You can also specify the full mapped street."
    return corridor(street, proposal.endpoint_a, proposal.endpoint_b)


def check_proposal(proposal):
    if proposal.topic not in ("simulate", "baseline_flow", "road_facts", "busiest"):
        return None, None
    catalog, streets, _, _, bus_eligible = load_catalog()
    if proposal.topic == "busiest" and not proposal.street and not proposal.segment_id:
        # The baseline is identical across target choices; no network edit is made.
        target = Selection(next(iter(streets.values())))
    else:
        target, problem = resolve_target(proposal)
        if problem:
            return None, problem
    if proposal.additional_streets:
        if proposal.topic != "simulate" or not target.key.startswith("street:") or target.link_ids or proposal.endpoint_a or proposal.endpoint_b:
            return (
                None,
                "For a simultaneous change, specify whole named streets with the same change and period.",
            )
        all_keys = [target.key]
        for name in proposal.additional_streets:
            item, problem = resolve_target(
                proposal.model_copy(
                    update={"street": name, "endpoint_a": "", "endpoint_b": "", "segment_id": ""}
                )
            )
            if problem:
                return None, problem
            if item.key not in all_keys:
                all_keys.append(item.key)
        target = Selection(
            target.key, segments=tuple(all_keys), extent=" + ".join(catalog[k][0] for k in all_keys)
        )
    if proposal.topic == "road_facts":
        return target, None
    if proposal.period == "unclear":
        return (
            None,
            "What time should I model? For example, Saturday morning or weekday evening.",
        )
    if proposal.topic != "simulate":
        return target, None
    if proposal.change == "unclear":
        return (
            None,
            "What should change for cars on this road: a full closure, a percentage capacity reduction, a speed limit, or a bus lane?",
        )
    if proposal.change in ("speed", "capacity"):
        bounds, units = ((5, 120), "km/h") if proposal.change == "speed" else ((1, 99), "% reduction")
        if proposal.value is None or not bounds[0] <= proposal.value <= bounds[1]:
            return None, f"What value should I use for this intervention ({bounds[0]}–{bounds[1]} {units})?"
    if proposal.change == "bus":
        selected = target.link_ids or target.segments or (target.key,)
        if any(key not in bus_eligible for key in selected):
            return (
                None,
                "Lane data do not support a one-lane conversion across the selected extent. Choose an eligible mapped segment or specify a capacity reduction.",
            )
    return target, None


def model_flow(result, ids, period, district=False):
    rows = [row for row in result["links"] if row["id"] in ids]
    if district:
        catalog = load_catalog()[0]
        rows = [
            r for r in result["links"] if r["id"] in catalog and r["name"] and r["name"] != "Unnamed street"
        ]
    if not rows:
        return "This selection has no mapped segment with a modelled flow."
    busiest = max(rows, key=lambda row: row["before"])
    count = len(rows)
    scope = "the district's named segments" if district else busiest["name"]
    units = "vehicles per hour"
    return (
        f"For {PERIOD_LABELS[period]}, the highest baseline flow across {scope} is "
        f"{busiest['before']:,.1f} {units} on {busiest['name']} (segment {busiest['id']}). "
        f"The range across {count:,} mapped segment(s) is {min(r['before'] for r in rows):,.1f} to "
        f"{busiest['before']:,.1f} {units}. Segment counts can include the same trip on multiple blocks. "
        f"The model assigns {result['trips']:,} synthetic car trips for this hour. These flows are estimates."
    )


def facts(topic, target):
    catalog, streets, blocks, _, _ = load_catalog()
    if topic == "roads":
        return (
            f"The Bukit Bintang study catalogue contains {len(streets):,} named roads. "
            "Search the map for a street or ask which roads are near a landmark."
        )
    if topic == "sources":
        return (
            "Mapped streets, geometry, connectivity, directions and available road tags come from OpenStreetMap. "
            "The Department of Statistics Malaysia boundary defines P.120 Bukit Bintang. The model uses mapped "
            "junctions as trip endpoints. Their selection, hourly trip totals and origin–destination weights are "
            "synthetic. Lane and speed defaults and effective capacity are assumptions. The solver calculates "
            "flows, distances and travel times. The demo has no observed traffic counts or real-time traffic feed."
        )
    if topic == "method":
        return (
            "LangGraph keeps the planning conversation and validated scenario together. The Intent Agent interprets the "
            "request, the Data Agent reviews mapped evidence, and the Scenario Builder prepares the solver inputs. "
            "The Reporter explains the computed results. "
            "The built-in JavaScript Frank–Wolfe traffic solver assigns the same hourly car demand before "
            "and after the intervention. Cars choose available routes using travel time, which rises with assigned "
            "volume relative to capacity. Changes show the estimated effects of the scenario on car travel."
        )
    if topic == "road_facts":
        key = target.key
        name, limits = catalog[key]
        limits = target.extent or limits
        choices = blocks.get(name, [])
        lines = [
            f"{name} has {len(choices):,} selectable mapped segments in the study boundary. Selected extent: {limits}."
        ]
        selected = target.selected_ids()
        lines.append(mapped_road_summary(selected))
        lines += [f"{i} ({catalog[i][1]})" for i in selected[:12]]
        if len(selected) > 12:
            lines.append("The manual segment selector lists the remaining segments.")
        return "\n".join(lines)
    return (
        "This workspace answers traffic-planning questions about mapped streets in Bukit Bintang. Ask about "
        "a road, modelled flow for an hour, sources, or a closure, bus lane, speed or capacity change. "
        "Live traffic, forecasts for specific dates, event attendance, safety and permit decisions require other evidence."
    )


def verify_request(proposal, turns):
    text = " ".join(turns)
    # Anchor nearby-road listings in the actual POI names rather than dumping a district-wide catalogue.
    near = FRONT.search(text) or re.search(
        r"\b(?:near|nearby|around|beside|close to|adjacent to|surrounding|dekat|berhampiran|sekitar)\b",
        text,
        re.I,
    )
    roads = re.search(r"\b(?:roads?|streets?|jalans?|lorong)\b", text, re.I)
    information_only = proposal.topic == "simulate" and proposal.place and not EDIT.search(text)
    if near and roads and (proposal.topic in ("roads", "road_facts", "place") or information_only):
        normalized = " " + normalize(text) + " "
        names = {p["name"] for p in load_places() if " " + normalize(p["name"]) + " " in normalized}
        maximal = [
            n
            for n in names
            if not any(
                normalize(n) != normalize(m) and (" " + normalize(n) + " ") in (" " + normalize(m) + " ")
                for m in names
            )
        ]
        if len(maximal) == 1:
            named = maximal[0]
        else:
            named = proposal.place or text[near.end() :].strip(" .?!,")
        return proposal.model_copy(update={"topic": "place", "place": named}), None
    if proposal.topic != "simulate":
        return proposal, None
    # A race, market or other event can run with several different access plans.
    # Never infer a change to car access from an event noun or a reviewer's question.
    event = re.search(
        r"\b(marathon|race|runners?|market|festival|fair|parade|event|fun run|carnival|lumba|larian|perarakan|pesta|pasar|acara)\b",
        text,
        re.I,
    )
    if not event:
        return proposal, None
    full = (
        r"\b(?:clos(?:e|ed|ing|ure)|shut(?:ting)?|pedestrianis\w*|pedestrianiz\w*|car[- ]free|"
        r"pedestrian[- ]only|runners?[- ]only|exclusive(?:ly)?|tutup|ditutup|penutupan|khas untuk pelari|"
        r"no (?:through )?(?:cars|vehicles|car access|traffic)|without (?:cars|traffic)|"
        r"(?:exclude|excluding|ban|divert|block)(?:ning|ed)? (?:all )?(?:cars|traffic|vehicles)|"
        r"(?:cars|traffic|vehicles) (?:will be |are )?(?:excluded|diverted|banned|prohibited)|"
        r"tiada (?:kereta|kenderaan)|tanpa (?:kereta|kenderaan))\b"
    )
    evidence = {
        "closure": full,
        "capacity": r"half|halv|separuh|\d+(?:\.\d+)?\s*(?:%|percent|per cent|peratus)",
        "speed": r"\d+(?:\.\d+)?\s*(?:km[/ ]?h|kph|kilomet|km/j)",
        "bus": r"bus[- ]lane|lorong bas",
    }
    pattern = evidence.get(proposal.change)
    if pattern and any(re.search(pattern, turn, re.I) for turn in turns):
        return proposal, None
    return (
        proposal,
        "How would the event affect cars on this street: a full closure, a specified percentage capacity reduction, or another access arrangement?",
    )


INTENT_INSTRUCTIONS = """You are the Intent Agent in a hypothetical traffic-scenario simulator.
                    Every supported proposed road change is a SIMULATION REQUEST, whether phrased as a question,
                    suggestion or imperative command. "Reduce car capacity", "reserve the road exclusively for runners",
                    "reserve a lane for buses" and "cap the speed" all mean run the corresponding scenario.
                    Users do not need to say "simulate" or "what if". These commands never enact real-world changes.
                    A weekend or morning profile is an ordinary simulation input. Classify a request about whether
                    counts are measured or synthetic as sources. Only requests explicitly requiring measured observations,
                    permits or capabilities outside this model are unsupported. Missing simulation parameters call
                    for clarification under topic simulate. Interpret the planner's English or Malay conversation including
                    any clarification. Extract only explicitly supported facts. Preserve street names verbatim; an
                    abbreviation is acceptable. Never guess the closest street or invent an ID. Put cross-streets in
                    endpoint_a/b only for explicit from/to extents on the primary street. For a single shared intervention
                    on multiple entire named roads, put the first in street and the rest in additional_streets.
                    Never treat bounding cross streets as additional_streets. When no others use []. keep missing strings empty. Named street alone
                    means its entire mapped extent in the constituency. A user-supplied segment ID goes in segment_id. The listed block presets may be selected when the planner explicitly asks for that block or preset; use its block: ID. Catalogue street names alone select their full mapped street. Never invent a segment ID.
                    Use place for informational landmark questions, including the street in front of a mall,
                    a named entrance, or nearby road choices. A question about a location or a reply naming
                    a place does not request a simulation. Request scenario details only after the planner asks
                    for a change or traffic estimate. Fill place with the supplied place name or OSM feature ID.
                    Use previous_place to resolve follow-ups like "there" or "the other side"; an explicitly
                    named new location takes precedence. Only a verified frontage identifies an entrance road.
                    For interventions at a landmark alone fill place and leave street empty unless the user
                    identifies the road. Never silently choose the nearest street. Empty place if no named
                    landmark is mentioned. Topics: roads for district-wide names/coverage; road_facts for mapped segments of a street;
                    baseline_flow for estimated traffic on a road; busiest for highest baseline flow;
                    sources and method for data provenance or modelling. Use simulate for a what-if. Unsupported
                    requests include real-time counts, weather, tourism, event permits, safety assessments, timing
                    of traffic signals, mode shift, new roads or real measured counts. For such requests use unsupported.
                    A street event alone leaves access unclear; reserving a street exclusively for runners implies
                    closure. Capacity is percentage REDUCTION: halving = 50, remaining at 60 percent = 40. Lane
                    conversion is bus only for an explicit bus lane. Speed is a specified new limit in km/h.
                    Never invent a missing number. Supported profiles are weekday am, pm and offpeak, weekend,
                    weekend_am, weekend_pm and night. The app maps clock windows to a profile for one modeled hour.
                    Use the resolved_period from the app when present. A named profile such as weekend midday fully
                    specifies the model timing. Leave uncertainty empty for a missing time or block because the app asks
                    for those details. Use uncertainty for a rolling closure, a directional-only intervention or a
                    conflicting extent that needs an explicit choice.
                    If the user asks only about baseline flow, do not assign a road change. Use unclear or null and
                    empty strings for absent fields; do not copy the reviewer's clarification question as a user fact."""
