"""Build the offline map from the bundled OpenStreetMap XML extract."""
import bz2
import collections
import hashlib
import json
import math
from pathlib import Path
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
source = root / "data/Bukit-Bintang.osm.bz2"
osm = ET.fromstring(bz2.decompress(source.read_bytes()))
points = {n.get("id"): [float(n.get("lon")), float(n.get("lat"))] for n in osm.findall("node")}
ways = []
context = []
usage = collections.Counter()
for way in osm.findall("way"):
    tags = {t.get("k"): t.get("v") for t in way.findall("tag")}
    refs = [p.get("ref") for p in way.findall("nd")]
    if tags.get("highway") in ("residential", "unclassified", "secondary", "primary", "tertiary", "living_street") and tags.get("motor_vehicle", tags.get("access","yes")) not in ("no","private"):
        if tags.get("oneway")=="-1": refs.reverse()
        ways.append((way.get("id"), tags, refs))
        usage.update(set(refs))
    else:
        kind = next((k for k in ("building", "leisure", "railway", "highway", "landuse") if k in tags), None)
        if kind:
            context.append(dict(kind=kind, points=[points[n] for n in refs]))
links = []
for ident, tags, refs in ways:
    start = 0
    for i in range(1, len(refs)):
        if usage[refs[i]] < 2 and i != len(refs)-1:
            continue
        geom = [points[n] for n in refs[start:i+1]]
        meters = sum(math.hypot((a[0]-b[0])*111195*math.cos(math.radians((a[1]+b[1])/2)), (a[1]-b[1])*111195) for a,b in zip(geom, geom[1:]))
        links.append(dict(id=f"{ident}-{start}", way=ident, a=refs[start], b=refs[i], name=tags.get("name","Unnamed street"), points=geom, meters=round(meters,2), oneway=tags.get("oneway") in ("yes","1","true","-1") or tags.get("junction")=="roundabout", taggedLanes=int(tags["lanes"]) if tags.get("lanes","").isdigit() else None, roadClass=tags["highway"]))
        start=i
data = dict(links=links,context=context,sourceSHA256=hashlib.sha256(source.read_bytes()).hexdigest(),latestEdit=max(w.get("timestamp","") for w in osm))
(root/"network.js").write_text("const NETWORK = "+json.dumps(data,separators=(",",":"))+";\n")
for l in links:
    near=lambda node: '/'.join(sorted({o['name'] for o in links if node in [o['a'],o['b']] and o['name']!=l['name']}))
    if near(l['a']) and near(l['b']): print(l['id'],l['name'],near(l['a']),near(l['b']),l['taggedLanes'])
