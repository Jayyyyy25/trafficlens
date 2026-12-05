"""Rebuild the four-street study network from a locally downloaded OSM XML file."""

import hashlib
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
STREETS = {"Jalan Mesui", "Jalan Nagasari", "Jalan Berangan", "Lorong Ceylon"}


def distance(a, b):
    lon, lat = map(math.radians, a)
    x, y = map(math.radians, b)
    h = (
        math.sin((y - lat) / 2) ** 2
        + math.cos(lat) * math.cos(y) * math.sin((x - lon) / 2) ** 2
    )
    return 12742000 * math.asin(math.sqrt(h))


def extract(path):
    raw = path.read_bytes()
    root = ET.fromstring(raw)
    nodes = {
        n.get("id"): [float(n.get("lon")), float(n.get("lat"))]
        for n in root.findall("node")
    }
    links = []
    for way in root.findall("way"):
        tags = {t.get("k"): t.get("v") for t in way.findall("tag")}
        if tags.get("name") not in STREETS or tags.get("highway") not in {
            "residential",
            "tertiary",
            "secondary",
            "unclassified",
            "primary",
            "living_street",
        }:
            continue
        if any(
            tags.get(k) in {"no", "private"}
            for k in ("motor_vehicle", "access", "vehicle")
        ):
            continue
        refs = [n.get("ref") for n in way.findall("nd")]
        for a, b in zip(refs, refs[1:]):
            one = tags.get("oneway")
            pairs = [(b, a)] if one == "-1" else [(a, b)]
            if one not in {"yes", "true", "1", "-1"}:
                pairs.append((b, a))
            for u, v in pairs:
                links.append(
                    dict(
                        id=f"{way.get('id')}/{u}/{v}",
                        street=tags["name"],
                        u=u,
                        v=v,
                        xy=[nodes[u], nodes[v]],
                        meters=round(distance(nodes[u], nodes[v]), 3),
                    )
                )
    return dict(
        snapshot="bukit-bintang-" + hashlib.sha256(raw).hexdigest()[:12], links=links
    )


if __name__ == "__main__":
    (DATA / "network.json").write_text(
        json.dumps(extract(Path(sys.argv[1])), indent=1) + "\n"
    )
