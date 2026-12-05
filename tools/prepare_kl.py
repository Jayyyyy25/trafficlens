"""Build the road network clipped to the Federal Territory of Kuala Lumpur."""

import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import shutil
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

import osmium
from shapely.geometry import LineString, Point, mapping
from shapely.ops import polygonize, unary_union
from shapely.prepared import prep

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "data/kuala-lumpur.json"
CACHE = ROOT / "data/osm-cache"
SOURCE = "https://download.geofabrik.de/asia/malaysia-singapore-brunei-latest.osm.pbf"
BOUNDARY = "https://api.openstreetmap.org/api/0.6/relation/2939672/full"
CLASSES = set(
    "motorway trunk primary secondary tertiary residential unclassified living_street service "
    "motorway_link trunk_link primary_link secondary_link tertiary_link".split()
)


def download(url, path, refresh):
    if path.exists() and not refresh:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(path.suffix + ".part")
    print(f"Downloading {url}", flush=True)
    request = Request(url, headers={"User-Agent": "TrafficLens/OpenStreetMap import"})
    try:
        with urlopen(request, timeout=60) as response, part.open("wb") as output:
            shutil.copyfileobj(response, output)
        part.replace(path)
    finally:
        part.unlink(missing_ok=True)
    return path


def city_boundary(path):
    root = ET.parse(path).getroot()
    relation = root.find("relation[@id='2939672']")
    if relation is None or relation.find("tag[@k='ISO3166-2'][@v='MY-14']") is None:
        raise ValueError("Expected the MY-14 Kuala Lumpur boundary relation.")
    nodes = {
        n.get("id"): (float(n.get("lon")), float(n.get("lat")))
        for n in root.findall("node")
    }
    ways = {
        w.get("id"): LineString([nodes[n.get("ref")] for n in w.findall("nd")])
        for w in root.findall("way")
    }
    rings = defaultdict(list)
    for member in relation.findall("member[@type='way']"):
        rings[member.get("role")].append(ways[member.get("ref")])
    outer = unary_union(list(polygonize(rings["outer"])))
    inner = unary_union(list(polygonize(rings["inner"])))
    boundary = outer.difference(inner)
    if boundary.is_empty or not boundary.is_valid:
        raise ValueError("Could not assemble the Kuala Lumpur administrative polygon.")
    return boundary


class RoadWays(osmium.SimpleHandler):
    def __init__(self, bounds):
        super().__init__()
        self.bounds = bounds
        self.ways = []

    def way(self, way):
        tags = way.tags
        road_class = tags.get("highway")
        if road_class not in CLASSES or tags.get("service") in {
            "driveway", "parking_aisle", "emergency_access", "drive-through",
        }:
            return
        access = tags.get("motorcar", tags.get("motor_vehicle", tags.get("vehicle", tags.get("access"))))
        if access in {"no", "private", "permit"} or len(way.nodes) < 2:
            return
        if any(not node.location.valid() for node in way.nodes):
            return
        west, south, east, north = self.bounds
        points = [(node.lon, node.lat) for node in way.nodes]
        if (
            min(p[0] for p in points) > east or max(p[0] for p in points) < west
            or min(p[1] for p in points) > north or max(p[1] for p in points) < south
        ):
            return
        refs = [str(node.ref) for node in way.nodes]
        if tags.get("oneway") == "-1":
            points.reverse()
            refs.reverse()
        attrs = {key: tags.get(key) for key in ("name", "ref", "oneway", "junction", "lanes", "maxspeed")}
        self.ways.append((str(way.id), road_class, attrs, refs, points))


def clipped_parts(geometry, boundary):
    if boundary.covers(geometry):
        return [geometry]
    intersection = boundary.context.intersection(geometry)
    parts = (intersection,) if intersection.geom_type == "LineString" else getattr(intersection, "geoms", ())
    pieces = []
    for piece in parts:
        if piece.geom_type == "LineString" and piece.length > 0:
            start = geometry.project(Point(piece.coords[0]))
            end = geometry.project(Point(piece.coords[-1]))
            pieces.append((min(start, end), piece if start <= end else piece.reverse()))
    return [piece for _, piece in sorted(pieces, key=lambda part: part[0])]


def build_links(ways, boundary):
    usage = Counter(ref for _, _, _, refs, _ in ways for ref in set(refs))
    area = prep(boundary)
    links = []
    for way, road_class, tags, refs, points in ways:
        start = 0
        for end in range(1, len(refs)):
            if usage[refs[end]] < 2 and end != len(refs) - 1 and refs[end] != refs[0]:
                continue
            geometry = LineString(points[start:end + 1])
            if geometry.length and area.intersects(geometry):
                for index, part in enumerate(clipped_parts(geometry, area)):
                    coords = list(part.coords)
                    meters = sum(
                        math.hypot(
                            (a[0] - b[0]) * 111195 * math.cos(math.radians((a[1] + b[1]) / 2)),
                            (a[1] - b[1]) * 111195,
                        ) for a, b in zip(coords, coords[1:])
                    )
                    if meters < .5:
                        continue
                    ident = f"kl:{way}-{start}-{index}"
                    oneway = tags["oneway"]
                    links.append({
                        "id": ident,
                        "way": way,
                        "a": refs[start] if coords[0] == points[start] else f"{ident}:a",
                        "b": refs[end] if coords[-1] == points[end] else f"{ident}:b",
                        "name": tags["name"] or tags["ref"] or "Unnamed road",
                        "points": [[round(lon, 7), round(lat, 7)] for lon, lat in coords],
                        "meters": round(meters, 2),
                        "oneway": oneway in ("yes", "1", "true", "-1") or (
                            oneway not in ("no", "0", "false")
                            and (tags["junction"] in ("roundabout", "circular") or road_class == "motorway")
                        ),
                        "taggedLanes": int(tags["lanes"]) if (tags["lanes"] or "").isdigit() and int(tags["lanes"]) > 0 else None,
                        "taggedSpeed": int(tags["maxspeed"]) if (tags["maxspeed"] or "").isdigit() and int(tags["maxspeed"]) > 0 else None,
                        "roadClass": road_class,
                    })
            start = end
    names_at = defaultdict(set)
    for link in links:
        if link["name"] != "Unnamed road":
            for node in (link["a"], link["b"]):
                names_at[node].add(link["name"])
    for link in links:
        a, b = link["a"], link["b"]
        name = link["name"]
        cross = ["/".join(sorted(names_at[node] - {name})[:2]) for node in (a, b)]
        ends = [
            names or ("KL boundary" if node.startswith("kl:") else f"OSM node {node}")
            for names, node in zip(cross, (a, b))
        ]
        link["limits"] = " – ".join(ends)
        link["cross"] = [street for node in (a, b) for street in sorted(names_at[node] - {name})]
    return links


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="Existing Geofabrik .osm.pbf")
    parser.add_argument("--boundary", type=Path, help="Existing OSM relation/full XML")
    parser.add_argument("--refresh", action="store_true", help="Refresh cached downloads")
    args = parser.parse_args()
    source = args.source or download(SOURCE, CACHE / "malaysia-singapore-brunei.osm.pbf", args.refresh)
    boundary_path = args.boundary or download(BOUNDARY, CACHE / "kuala-lumpur.osm", args.refresh)
    boundary = city_boundary(boundary_path)
    roads = RoadWays(boundary.bounds)
    print("Reading roads near the Kuala Lumpur administrative boundary", flush=True)
    roads.apply_file(str(source), locations=True, idx="flex_mem")
    links = build_links(roads.ways, boundary)
    if not links:
        raise ValueError("The extract contains no usable roads in Kuala Lumpur.")
    with osmium.io.Reader(str(source)) as reader:
        timestamp = reader.header().get("osmosis_replication_timestamp") or None
    data = {
        "source": SOURCE,
        "boundarySource": BOUNDARY,
        "timestamp": timestamp,
        "bounds": boundary.bounds,
        "boundary": mapping(boundary.simplify(.00008, preserve_topology=True)),
        "links": links,
        "supportedDirections": sum(1 if link["oneway"] else 2 for link in links),
    }
    catalog, targets = {}, {}
    bus = []
    for road in links:
        ident, name = road["id"], road["name"]
        road["inScope"] = True
        catalog[ident] = [name, road["limits"]]
        targets[ident] = [ident]
        if name != "Unnamed road":
            street = "street:" + name
            catalog[street] = [name, "Choose a block on this street"]
            targets.setdefault(street, []).append(ident)
        if (road["taggedLanes"] or 0) >= (2 if road["oneway"] else 4):
            bus.append(ident)
    data.update({
        "catalogName": "kl",
        "catalog": catalog,
        "targets": targets,
        "busEligible": bus,
        "zones": [],
        "destinations": [],
        "meta": {
            "region": "Kuala Lumpur Federal Territory",
            "districtLinks": len(links),
            "bbox": data["bounds"],
            "latestEdit": timestamp or "",
            "source": SOURCE,
            "boundarySource": BOUNDARY,
        },
    })
    pending = OUTPUT.with_suffix(".json.part")
    pending.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    pending.replace(OUTPUT)
    print(f"Kuala Lumpur · {len(links):,} road segments · {data['supportedDirections']:,} directed links")


if __name__ == "__main__":
    main()
