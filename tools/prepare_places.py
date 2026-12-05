"""Build a lookup of named public landmarks from the same OSM map API tiles as the roads."""
import argparse
import bz2
from collections import defaultdict
import json
import math
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
CELL = .003

def category(tags):
    for field, accepted in {
        "shop": {"mall", "department_store"},
        "public_transport": {"station"},
        "railway": {"station", "halt", "tram_stop"},
        "tourism": {"hotel", "museum", "gallery", "attraction"},
        "amenity": {"marketplace", "hospital", "university", "library", "bus_station", "theatre"},
        "leisure": {"park", "stadium", "sports_centre"}
    }.items():
        if tags.get(field) in accepted:
            return tags[field].replace("_", " ")

def point_inside(x, y, ring):
    inside = False
    for (a,b),(c,d) in zip(ring,ring[1:]):
        if (b>y)!=(d>y) and x<a+(y-b)*(c-a)/(d-b):
            inside = not inside
    return inside

def nearby_roads(point, grid):
    x,y=point
    i,j=math.floor(x/CELL),math.floor(y/CELL)
    candidates = set()
    for di in (-1,0,1):
        for dj in (-1,0,1):
            candidates.update(grid[i+di,j+dj])
    distances={}
    for name,ax,ay,bx,by in candidates:
        dx=(bx-ax)*math.cos(math.radians(y));dy=by-ay
        px=(x-ax)*math.cos(math.radians(y));py=y-ay
        u=max(0,min(1,(px*dx+py*dy)/(dx*dx+dy*dy or 1)))
        dist=math.hypot(px-u*dx,py-u*dy)*111195
        if dist<250: distances[name]=min(dist,distances.get(name,math.inf))
    return [{"name":name,"meters":round(d)} for name,d in sorted(distances.items(),key=lambda pair:pair[1])[:3]]

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("tiles",type=Path); args=ap.parse_args()
    data=json.loads((ROOT/"network.js").read_text().split("=",1)[1].strip().rstrip(";"))
    boundary=data["boundary"]
    polygons=boundary["coordinates"] if boundary["type"]=="MultiPolygon" else [boundary["coordinates"]]
    grid=defaultdict(set)
    for link in data["links"]:
        if not link["inScope"] or link["name"]=="Unnamed street":continue
        for (ax,ay),(bx,by) in zip(link["points"],link["points"][1:]):
            for i in range(math.floor(min(ax,bx)/CELL),math.floor(max(ax,bx)/CELL)+1):
                for j in range(math.floor(min(ay,by)/CELL),math.floor(max(ay,by)/CELL)+1):
                    grid[i,j].add((link["name"],ax,ay,bx,by))
    places={}
    files=sorted(args.tiles.glob("*.bz2"))
    if not files: raise RuntimeError("No compressed OSM map tiles found")
    for path in files:
        tree=ET.fromstring(bz2.decompress(path.read_bytes()))
        nodes={n.get("id"):(float(n.get("lon")),float(n.get("lat"))) for n in tree.findall("node")}
        for obj in tree:
            if obj.tag not in ("node","way"):continue
            t={k.get("k"):k.get("v") for k in obj.findall("tag")}
            kind=category(t)
            if not kind or not t.get("name"): continue
            key=f"{obj.tag}/{obj.get('id')}"
            if key in places:continue
            pts=[nodes[obj.get("id")]] if obj.tag=="node" else [nodes[n.get("ref")] for n in obj.findall("nd") if n.get("ref") in nodes]
            if not pts:continue
            xs,ys=zip(*pts);point=((min(xs)+max(xs))/2,(min(ys)+max(ys))/2)
            if not any(point_inside(*point,poly[0]) and not any(point_inside(*point,h) for h in poly[1:]) for poly in polygons):continue
            places[key]=dict(name=t["name"],category=kind,osm=key,lon=round(point[0],7),lat=round(point[1],7),nearby=nearby_roads(point,grid))
    result=sorted(places.values(),key=lambda p:(p["name"],p["osm"]))
    (ROOT/"data/places.json").write_text(json.dumps(result,ensure_ascii=False,separators=(",",":"))+"\n")
    print(f"Derived {len(result)} named public places from {len(files)} OSM tiles.")
if __name__=="__main__":main()
