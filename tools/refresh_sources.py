"""Retrieve public P.120 geometry and road tags. The offline build uses tools/prepare.py."""
import argparse
import bz2
from datetime import datetime, timezone
from hashlib import sha256
import json
import math
from pathlib import Path
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

BOUNDARIES = "https://raw.githubusercontent.com/dosm-malaysia/data-open/main/datasets/geodata/electoral_0_parlimen.geojson"
OSM_MAP = "https://api.openstreetmap.org/api/0.6/map?bbox="
CLASSES = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
           "living_street", "service", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}


def fetch(url):
    for attempt in range(4):
        try:
            request = Request(url, headers={"User-Agent": "TrafficLens/1.0 (Bukit Bintang transport planning demo)"})
            with urlopen(request, timeout=90) as response:
                return response.read()
        except HTTPError as exc:
            if exc.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise
        except OSError:
            if attempt == 3:
                raise
        time.sleep(2**attempt)


def tiles(box):
    """Visit the buffered rectangle in small, consecutive OSM Map API requests."""
    west, south, east, north = box
    rows = math.ceil((north - south) / .018)
    columns = math.ceil(round(east - west, 6) / .018 - 1e-10)
    for r in range(rows):
        for c in range(columns):
            yield (west+(east-west)*c/columns, south+(north-south)*r/rows,
                   west+(east-west)*(c+1)/columns, south+(north-south)*(r+1)/rows)


def map_tiles(box, cache):
    text = ",".join(f"{n:.6f}" for n in box)
    tile_path = cache / (text+".xml.bz2")
    if tile_path.exists():
        body = bz2.decompress(tile_path.read_bytes())
    else:
        try:
            body = fetch(OSM_MAP+text)
        except HTTPError as exc:
            if exc.code != 400:
                raise
            w,s,e,n = box
            if max(e-w,n-s) < .0001:
                raise
            halves = [(w,s,(e+w)/2,n),((e+w)/2,s,e,n)] if e-w > n-s else [(w,s,e,(s+n)/2),(w,(s+n)/2,e,n)]
            for smaller in halves:
                yield from map_tiles(smaller,cache)
            return
        tile_path.write_bytes(bz2.compress(body))
    yield text, ET.fromstring(body)


def refresh(output, cache):
    features = json.loads(fetch(BOUNDARIES))["features"]
    feature = next(f for f in features if f["properties"]["code_parlimen"] == "P.120")
    points = [p for poly in feature["geometry"]["coordinates"] for ring in poly for p in ring]
    box = [math.floor((min(p[axis] for p in points)-.0045)*1000)/1000 for axis in (0,1)]
    box += [math.ceil((max(p[axis] for p in points)+.0045)*1000)/1000 for axis in (0,1)]

    ways, nodes, requests = {}, {}, []
    cache.mkdir(parents=True, exist_ok=True)
    for box_tile in tiles(box):
        for text, tree in map_tiles(box_tile, cache):
            requests.append(text)
            for w in tree.findall("way"):
                tags = {t.get("k"):t.get("v") for t in w.findall("tag")}
                if tags.get("highway") in CLASSES:
                    ways[w.get("id")] = dict(id=w.get("id"),version=w.get("version"),timestamp=w.get("timestamp"),
                                             nodes=[n.get("ref") for n in w.findall("nd")],tags=tags)
            for n in tree.findall("node"):
                nodes[n.get("id")] = [float(n.get("lon")),float(n.get("lat"))]
            print("Fetched tile",text,flush=True)
    used = {n for w in ways.values() for n in w["nodes"]}
    source = dict(bbox=box,requests=requests,ways=sorted(ways.values(),key=lambda w:int(w["id"])),
                  nodes={k:nodes[k] for k in sorted(used,key=int)})
    packed = bz2.compress(json.dumps(source,separators=(",",":")).encode())
    boundary = (json.dumps(feature,separators=(",",":"))+"\n").encode()
    # Complete both downloads and validate all referenced OSM nodes before replacing snapshots.
    output.mkdir(parents=True,exist_ok=True)
    for name,content in [("boundary.geojson",boundary),("p120-roads.json.bz2",packed)]:
        with tempfile.NamedTemporaryFile(dir=output,delete=False) as tmp:
            tmp.write(content)
        Path(tmp.name).replace(output/name)
        print(name,sha256(content).hexdigest())
    print("Retrieved",datetime.now(timezone.utc).isoformat())


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache",type=Path,help="Resume from an existing tile cache. Use a fresh cache for new snapshots.")
    parser.add_argument("--output",type=Path,default=Path(__file__).resolve().parents[1]/"data")
    args=parser.parse_args()
    with tempfile.TemporaryDirectory() as temporary:
        refresh(args.output,args.cache or Path(temporary))
