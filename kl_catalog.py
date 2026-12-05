"""Search the optional Kuala Lumpur road import and resolve a city study block."""

import json
import re
from functools import lru_cache
from pathlib import Path

from district_catalog import Proposal, normalize

PATH = Path(__file__).resolve().parent / "data/kuala-lumpur.json"
SOURCE = {
    "source": "https://download.geofabrik.de/asia/malaysia-singapore-brunei/",
    "boundarySource": "https://www.openstreetmap.org/relation/2939672",
}
SEGMENT_ID = re.compile(r"\bkl:\d+-\d+-\d+\b", re.I)
NODE_ID = re.compile(r"\b(?:OSM\s+)?node\s+(\d+)\b", re.I)


@lru_cache(maxsize=1)
def load_city_catalog():
    if not PATH.is_file():
        raise ValueError("Import the Kuala Lumpur road network with tools/prepare_kl.py first.")
    data = json.loads(PATH.read_text())
    links = {
        road["id"]: {k: road.get(k) for k in (
            "id", "name", "limits", "cross", "meters", "roadClass", "oneway", "taggedLanes", "taggedSpeed",
        )}
        for road in data["links"]
    }
    names = {}
    for ident, row in links.items():
        if row["name"] != "Unnamed road":
            names.setdefault(normalize(row["name"]), []).append(ident)
    pattern = re.compile(
        r"(?<!\w)(?:" + "|".join(map(re.escape, sorted(names, key=len, reverse=True))) + r")(?!\w)"
    ) if names else None
    return links, names, pattern, set(data["busEligible"])


def city_names(text):
    _, _, pattern, _ = load_city_catalog()
    return list(dict.fromkeys(pattern.findall(normalize(text)))) if pattern else []


def explicit_city_closure(text):
    """Confirm the unambiguous parts of an ordinary single-block closure request."""
    names = city_names(text)
    if not names or not re.match(r"\s*(?:please\s+|(?:can|could) we\s+|what if we\s+)?(?:close|shut)\b", text, re.I):
        return None
    if re.search(r"\b(except|only|partially|lane|entire|end.to.end|rolling|or|direction|northbound|southbound|eastbound|westbound)\b", text, re.I):
        return None
    if len(names) > 1 and not (len(names) == 2 and re.search(r"\b(at|near|intersection|junction)\b", text, re.I)):
        return None
    links, by_name, _, _ = load_city_catalog()
    return links[by_name[names[0]][0]]["name"]


def resolve_city(proposal: Proposal, turns):
    links, by_name, _, _ = load_city_catalog()
    latest = turns[-1] if turns else ""
    text = "\n".join(turns)
    ids = SEGMENT_ID.findall(text)
    if ids:
        selected = links.get(ids[-1].lower())
        if selected:
            return selected, "", []
        return None, "That block ID is missing from the Kuala Lumpur catalogue. Select the block on the map.", []
    name = normalize(proposal.street)
    names = city_names(text)
    latest_junctions = set(city_names(latest)) - {name}
    junctions = latest_junctions or set(names) - {name}
    candidates = [links[ident] for ident in by_name.get(name, [])]
    if junctions:
        candidates = [
            road for road in candidates
            if junctions <= {normalize(cross) for cross in road["cross"]}
        ]
    nodes = NODE_ID.findall(text)
    if nodes:
        candidates = [road for road in candidates if nodes[-1] in NODE_ID.findall(road["limits"])]
    if len(candidates) == 1:
        return candidates[0], "", []
    if not candidates:
        return None, "Which Kuala Lumpur block should I use? Name its street and junction, or search the map.", []
    name = candidates[0]["name"]
    prompt = (
        f"{len(candidates)} blocks of {name} meet that junction. Which block should I model?"
        if junctions else f"Which block of {name} should I model? Name a cross street or choose a block below."
    )
    options = [
        {"id": road["id"], "label": road["limits"]}
        for road in sorted(candidates, key=lambda road: not road["cross"])[:4]
    ]
    return None, prompt, options
