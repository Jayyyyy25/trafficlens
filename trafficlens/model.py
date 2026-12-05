"""Versioned local inputs and deterministic directed shortest-path assignment."""

import heapq
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

DATA = Path(__file__).resolve().parents[1] / "data"
Positive = Annotated[float, Field(gt=0)]
Quantity = Annotated[int, Field(ge=0)]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, frozen=True)


class Link(Record):
    id: str
    street: str
    u: str
    v: str
    xy: tuple[tuple[float, float], tuple[float, float]]
    meters: Positive


class Network(Record):
    snapshot: str
    links: tuple[Link, ...]


class Segment(Record):
    street: str
    cross: tuple[str, str]
    closed: Annotated[tuple[str, ...], Field(min_length=1)]

    @property
    def label(self):
        return f"{self.street} · {' ↔ '.join(self.cross)}"


class Study(Record):
    snapshot: str
    segments: Annotated[tuple[Segment, ...], Field(min_length=1)]
    speed_kmh: Positive
    profile: str
    period: str
    trips: tuple[tuple[str, str, Quantity], ...]


@dataclass(frozen=True)
class RunPlan:
    network: Network
    study: Study
    segment: Segment
    requested_period: str


def load_data():
    network = Network.model_validate_json((DATA / "network.json").read_bytes())
    study = Study.model_validate_json((DATA / "demo.json").read_bytes())
    validate(network, study)
    return network, study


def validate(network, study):
    links = {e.id: e for e in network.links}
    nodes = {n for e in links.values() for n in (e.u, e.v)}
    if network.snapshot != study.snapshot or len(links) != len(network.links):
        raise ValueError("Inconsistent network snapshot or duplicate directed link.")
    for segment in study.segments:
        if any(
            i not in links or links[i].street != segment.street for i in segment.closed
        ):
            raise ValueError("Closure references an unknown road link.")
    if any(a not in nodes or b not in nodes for a, b, _ in study.trips):
        raise ValueError("Demand endpoints outside network.")


def build_run_plan(network, study, segment, requested_period=""):
    validate(network, study)
    if segment not in study.segments:
        raise ValueError("Select a verified block.")
    return RunPlan(network, study, segment, requested_period)


def shortest_path(graph, origin, destination, closed):
    queue = [(0.0, origin)]
    distances = {origin: 0.0}
    previous = {}
    while queue:
        cost, u = heapq.heappop(queue)
        if cost != distances[u]:
            continue
        if u == destination:
            path = []
            while u != origin:
                u, edge_id = previous[u]
                path.append(edge_id)
            return path[::-1]
        for edge, minutes in graph.get(u, ()):
            total = cost + minutes
            if edge.id not in closed and total < distances.get(edge.v, float("inf")):
                distances[edge.v] = total
                previous[edge.v] = (u, edge.id)
                heapq.heappush(queue, (total, edge.v))
    return None


def assign(plan, graph, closed):
    volumes = dict.fromkeys((e.id for e in plan.network.links), 0)
    served = unserved = 0
    routes = []
    for origin, dest, count in plan.study.trips:
        if not count:
            continue
        path = shortest_path(graph, origin, dest, closed)
        if path is None:
            unserved += count
        else:
            served += count
            routes.append(path)
            for edge_id in path:
                volumes[edge_id] += count
    return (
        volumes,
        {"input": served + unserved, "served": served, "unserved": unserved},
        routes,
    )


def run_simulation(plan):
    graph = defaultdict(list)
    edges = sorted(plan.network.links, key=lambda e: e.id)
    for e in edges:
        graph[e.u].append((e, e.meters * 0.06 / plan.study.speed_kmh))
    closed = set(plan.segment.closed)
    base, before, _ = assign(plan, graph, set())
    scenario, after, paths = assign(plan, graph, closed)
    links = [
        dict(
            **e.model_dump(),
            baseline=base[e.id],
            scenario=scenario[e.id],
            change=scenario[e.id] - base[e.id],
            closed=e.id in closed,
        )
        for e in edges
    ]
    gainers = sorted(
        (e for e in links if e["change"] > 0), key=lambda e: (-e["change"], e["id"])
    )
    street_by_id = {e.id: e.street for e in edges}
    route = []
    if len(paths) == 1:
        for identifier in paths[0]:
            street = street_by_id[identifier]
            if not route or street != route[-1]:
                route.append(street)
    return dict(
        route=route,
        links=links,
        before=before,
        after=after,
        gainers=gainers[:3],
        block=plan.segment.label,
        snapshot=plan.network.snapshot,
        profile=plan.study.profile,
        period=plan.study.period,
        requested=plan.requested_period,
        speed=plan.study.speed_kmh,
    )


def explain(result, topic):
    if topic == "Trip totals":
        return " · ".join(
            f"{label}: {r['input']} input, {r['served']} served, {r['unserved']} without a route"
            for label, r in (
                ("Baseline", result["before"]),
                ("Closure", result["after"]),
            )
        )
    if topic == "Largest increases":
        return (
            "\n".join(
                f"- {e['street']} ({e['u']} → {e['v']}): +{e['change']} vehicles"
                for e in result["gainers"]
            )
            or "No directed links gained traffic."
        )
    if topic == "Demand":
        return f"Fixed synthetic trips · {result['period']} · {result['profile']}. Requested period: {result['requested'] or 'unspecified'}."
    return f"Each trip follows a shortest free-flow path at an assumed {result['speed']:g} km/h within this four-street network. The model omits signals, turn restrictions, queuing and congestion."
