"""Build district car links and selectable targets from pinned OSM and DOSM inputs."""
import bz2
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data/p120-roads.json.bz2"
BOUNDARY = ROOT / "data/boundary.geojson"
boundary = json.loads(BOUNDARY.read_text())["geometry"]
source = json.loads(bz2.decompress(SOURCE.read_bytes()))
points = source["nodes"]
west, south, east, north = source["bbox"]
rectangle = [[west,south],[east,south],[east,north],[west,north],[west,south]]
rings = [ring for polygon in boundary["coordinates"] for ring in polygon]
edges = [(a,b) for ring in [rectangle,*rings] for a,b in zip(ring,ring[1:])]


def in_ring(point, ring):
    x,y = point
    return sum(1 for a,b in zip(ring,ring[1:]) if (a[1] > y) != (b[1] > y)
               and x < a[0] + (y-a[1])*(b[0]-a[0])/(b[1]-a[1])) % 2 == 1


def inside(point):
    return any(in_ring(point,polygon[0]) and not any(in_ring(point,hole) for hole in polygon[1:])
               for polygon in boundary["coordinates"])


def crossings(p,q):
    dx,dy=q[0]-p[0],q[1]-p[1]
    values=[]
    for a,b in edges:
        if (max(a[0],b[0]) < min(p[0],q[0]) or min(a[0],b[0]) > max(p[0],q[0])
                or max(a[1],b[1]) < min(p[1],q[1]) or min(a[1],b[1]) > max(p[1],q[1])):
            continue
        ex,ey=b[0]-a[0],b[1]-a[1]
        det=dx*ey-dy*ex
        if abs(det)<1e-16: continue
        x,y=a[0]-p[0],a[1]-p[1]
        t=(x*ey-y*ex)/det
        u=(x*dy-y*dx)/det
        if 1e-8<t<1-1e-8 and -1e-8<=u<=1+1e-8:
            values.append(round(t,10))
    return sorted(set(values))


def number(value, speed=False):
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(km/h|kmh|kph|mph)?" if speed else r"(\d+)",value or "",re.I)
    if not m: return None
    n=float(m[1]) if speed else int(m[1])
    if speed and (m[2] or "").lower()=="mph": n=round(n*1.609344,2)
    return n if n>0 else None


def write_json(path, obj):
    path.write_text(json.dumps(obj,ensure_ascii=False,separators=(",",":"))+"\n")


ways=[]
usage=Counter()
for w in source["ways"]:
    t=w["tags"]
    access=next((t[k] for k in ("motorcar","motor_vehicle","vehicle","access") if k in t),"yes")
    if access in ("no","private","delivery","customers","agricultural","forestry","permit"): continue
    if t.get("area")=="yes" or t.get("service") in ("parking_aisle","driveway","drive-through"):continue
    ways.append(w)
    usage.update(set(w["nodes"]))

links=[]
for w in ways:
    t=w["tags"]
    ident=w["id"]
    refs=w["nodes"]
    signed=t.get("oneway:motor_vehicle",t.get("oneway"))
    reverse=signed=="-1"
    oneway=signed in ("yes","true","1","-1") or (signed is None and
             (t.get("junction") in ("roundabout","circular") or t.get("highway")=="motorway"))
    forward,backward=("backward","forward") if reverse else ("forward","backward")
    attrs=dict(way=ident,name=t.get("name") or t.get("ref") or "Unnamed street",roadClass=t["highway"],
               oneway=oneway,taggedLanes=number(t.get("lanes")),taggedSpeed=number(t.get("maxspeed"),True))
    for side,raw in (("Forward",forward),("Backward",backward)):
        attrs["tagged"+side+"Lanes"]=number(t.get("lanes:"+raw))
        attrs["tagged"+side+"Speed"]=number(t.get("maxspeed:"+raw),True)
    chunks=[]
    for i,(u,v) in enumerate(zip(refs,refs[1:])):
        p,q=points[u],points[v]
        cuts=[0,*crossings(p,q),1]
        for j,(a,b) in enumerate(zip(cuts,cuts[1:])):
            mid=(a+b)/2
            middle=[p[k]+(q[k]-p[k])*mid for k in range(2)]
            if not (west<=middle[0]<=east and south<=middle[1]<=north):continue
            def endpoint(f,n):
                if f==0:return u,p
                if f==1:return v,q
                return f"cut:{ident}:{i}:{n}", [round(p[k]+f*(q[k]-p[k]),8) for k in range(2)]
            start,first=endpoint(a,j);end,last=endpoint(b,j+1)
            scope=inside(middle)
            if chunks and chunks[-1]["b"]==start and usage[start]<2 and chunks[-1]["inScope"]==scope:
                chunks[-1]["b"]=end;chunks[-1]["points"].append(last)
            else:
                chunks.append(dict(id=f"{ident}-{i}"+(f".{j}" if j else ""),a=start,b=end,
                                   points=[first,last],inScope=scope))
    for link in chunks:
        geom=link["points"]
        length=sum(math.hypot((a[0]-b[0])*111195*math.cos(math.radians((a[1]+b[1])/2)),(a[1]-b[1])*111195)
                   for a,b in zip(geom,geom[1:]))
        if length<0.05:continue
        if reverse:
            link["a"],link["b"]=link["b"],link["a"]
            geom.reverse()
        links.append(dict(**link,**attrs,meters=round(length,2)))

# Choose geographically distributed demand anchors from real arterial junctions in the
# largest strongly connected component. Shared zones ensure complete baseline reachability.
adj=defaultdict(set);rev=defaultdict(set);streets=defaultdict(set);coords={};candidates=set()
for l in links:
    a,b=l["a"],l["b"];adj[a].add(b);rev[b].add(a)
    if not l["oneway"]:adj[b].add(a);rev[a].add(b)
    for n,p in [(a,l["points"][0]),(b,l["points"][-1])]:
        coords[n]=p
        if l["name"]!="Unnamed street":streets[n].add(l["name"])
        if l["inScope"] and l["roadClass"] in ("primary","secondary","tertiary","residential") and not n.startswith("cut:"):
            candidates.add(n)

def finish_order():
    seen=set();order=[]
    for first in sorted(coords):
        if first in seen:continue
        stack=[(first,False)]
        while stack:
            n,done=stack.pop()
            if done:order.append(n);continue
            if n in seen:continue
            seen.add(n);stack.append((n,True))
            stack.extend((v,False) for v in adj[n] if v not in seen)
    return order

remaining=set(coords);main=set()
for n in reversed(finish_order()):
    if n not in remaining:continue
    remaining.remove(n);component={n};queue=[n]
    while queue:
        for v in rev[queue.pop()]:
            if v in remaining:remaining.remove(v);component.add(v);queue.append(v)
    if len(component)>len(main):main=component
eligible=sorted(n for n in candidates & main if len(streets[n])>1)
destinations=sorted({n for l in links if l["inScope"] for n in (l["a"],l["b"]) if n in main and not n.startswith("cut:")})
zone_count=32
zones=[eligible[0]]
def distance(a,b):return sum((x-y)**2 for x,y in zip(coords[a],coords[b]))
nearest={n:distance(n,zones[0]) for n in eligible}
while len(zones)<min(zone_count,len(eligible)):
    n=max(nearest,key=nearest.get);zones.append(n)
    for v in nearest:nearest[v]=min(nearest[v],distance(v,n))

def endpoint_label(n,name):
    cross=sorted(streets[n]-{name})
    if cross:return " / ".join(cross)
    if n.startswith("cut:"):return "P.120 boundary"
    return f"junction {n}"

by_street=defaultdict(list)
targets={};catalog={}
for l in links:
    l["limits"]=" – ".join(endpoint_label(n,l["name"]) for n in [l["a"],l["b"]])
    if l["inScope"]:
        targets[l["id"]]=[l["id"]]
        catalog[l["id"]]=[l["name"],l["limits"]]
        if l["name"]!="Unnamed street":by_street[l["name"]].append(l)
for name,ls in sorted(by_street.items()):
    key="street:"+name
    targets[key]=[l["id"] for l in ls]
    catalog[key]=[name,f"All {len(ls)} mapped segment{'s' if len(ls)!=1 else ''} inside P.120"]
# The original five demonstration blocks refer to complete extents on an OSM way.
# Preserve their endpoints as the district snapshot splits those ways at more junctions.
original_blocks = {
    "182295691-0": ("1926374290", "4058166354", "Changkat Bukit Bintang – junction 4058166354"),
    "157333159-0": ("1695442664", "13687647539", "Tengkat Tong Shin – Lorong Sahabat"),
    "472212637-0": ("1657066287", "1657066288", "Jalan Nagasari – Lorong Ceylon"),
    "472069764-0": ("1926374305", "1926374270", "Jalan Angsoka – Jalan Berangan"),
    "138210740-0": ("1515083335", "7212008909", "Jalan Bintang – Jalan Bukit Bintang"),
}
block_targets = {}
for original_id, (start, end, limits) in original_blocks.items():
    way = original_id.split("-")[0]
    parts = [link for link in links if link["way"] == way and link["inScope"]]
    cursor = start
    ids = []
    while cursor != end:
        incident = [link for link in parts
                    if link["id"] not in ids and cursor in (link["a"], link["b"])]
        if len(incident) != 1:
            raise ValueError(f"Review block {original_id}: ambiguous or missing path from {cursor}")
        link = incident[0]
        ids.append(link["id"])
        cursor = link["b"] if cursor == link["a"] else link["a"]
    key = "block:" + original_id
    targets[key] = block_targets[key] = ids
    catalog[key] = [link["name"], limits]

by_id={l["id"]:l for l in links}
def eligible_bus(l):
    if l["oneway"]:return (l["taggedForwardLanes"] or l["taggedLanes"] or 0)>=2
    return min(l["taggedForwardLanes"] or 0,l["taggedBackwardLanes"] or 0)>=2
bus=[k for k,ids in targets.items() if all(eligible_bus(by_id[id]) for id in ids)]
xy=[p for ring in rings for p in ring]
meta=dict(region="P.120 Bukit Bintang, Kuala Lumpur, Malaysia",bbox=[min(p[0] for p in xy),min(p[1] for p in xy),max(p[0] for p in xy),max(p[1] for p in xy)],
          routingBbox=source["bbox"],source="https://www.openstreetmap.org/copyright",
          boundarySource="https://github.com/dosm-malaysia/data-open/blob/main/datasets/geodata/electoral_0_parlimen.geojson",
          latestEdit=max(w["timestamp"] for w in ways),districtLinks=sum(l["inScope"] for l in links),
          namedStreets=len(by_street),zoneCount=len(zones),destinationCount=len(destinations),sourceSHA256=hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
          boundarySHA256=hashlib.sha256(BOUNDARY.read_bytes()).hexdigest())
data=dict(meta=meta,boundary=boundary,links=links,targets=targets,catalog=catalog,zones=zones,destinations=destinations,busEligible=bus,
          latestEdit=meta["latestEdit"],context=[])
(ROOT/"network.js").write_text("const NETWORK = "+json.dumps(data,separators=(",",":"),ensure_ascii=False)+";\n")
write_json(ROOT/"data/scenarios.json",catalog)
write_json(ROOT/"data/catalog-info.json",dict(busEligible=bus,meta=meta,blockTargets=block_targets))
print(meta,len(links),"routing links")
