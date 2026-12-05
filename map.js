'use strict';

// Project once. Panning and layer changes draw only features in the viewport.
function createNetworkMap(onPick) {
  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');
  const [west, south, east, north] = NETWORK.meta.bbox;
  const longitudeScale = 111195 * Math.cos((north + south) * Math.PI / 360);
  const project = ([lon, lat]) => [(lon - west) * longitudeScale, (north - lat) * 111195];
  function feature(item) {
    const coords = item.points.map(project);
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of coords) {
      bounds[0] = Math.min(bounds[0], x);
      bounds[1] = Math.min(bounds[1], y);
      bounds[2] = Math.max(bounds[2], x);
      bounds[3] = Math.max(bounds[3], y);
    }
    return {item, coords, bounds};
  }
  const edges = NETWORK.links.map(feature);
  const edgesById = new Map(edges.map(edge => [edge.item.id, edge]));
  const land = NETWORK.catalogName === 'kl' ? [] : MAP_CONTEXT.map(feature);
  const rings = NETWORK.boundary.type === 'Polygon' ? [NETWORK.boundary.coordinates] : NETWORK.boundary.coordinates;
  const perimeter = rings.flat().map(points => feature({points}));
  const preferredLabels = new Set(Object.keys(NETWORK.targets).filter(id => id.startsWith('block:')).flatMap(id => NETWORK.targets[id]));
  const labels = edges.filter(e => e.item.inScope && e.item.name !== 'Unnamed street')
    .sort((a,b) => Number(preferredLabels.has(b.item.id)) - Number(preferredLabels.has(a.item.id)) || b.item.meters - a.item.meters);
  let center = project([101.708433, 3.14675]), zoom = 1, frame = 0, drag = null;
  let width = 1, height = 1, scale = 1, visible = [];
  let result = null, rows = new Map(), targetIds = new Set(), inspected = '', layer = 'Impact';
  let maxDelta = 1, maxVolume = 1;
  const normalScale = () => Math.min(canvas.clientWidth / 639, canvas.clientHeight / 778);
  const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };

  function path(coords) {
    ctx.moveTo(...coords[0]);
    for (let i = 1; i < coords.length; i++) ctx.lineTo(...coords[i]);
  }
  function stroke(group, color, pixels, dash = []) {
    if (!group.length) return;
    ctx.beginPath();
    for (const edge of group) path(edge.coords);
    ctx.strokeStyle = color;
    ctx.lineWidth = pixels / scale;
    ctx.setLineDash(dash.map(n => n / scale));
    ctx.stroke();
  }
  function draw() {
    frame = 0;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width*dpr) || canvas.height !== Math.round(height*dpr)) {
      canvas.width = Math.round(width*dpr);
      canvas.height = Math.round(height*dpr);
    }
    scale = normalScale() * zoom;
    const left = center[0] - width/(2*scale), top = center[1] - height/(2*scale);
    const right = left + width/scale, bottom = top + height/scale;
    const inView = ({bounds:b}) => b[0] <= right && b[2] >= left && b[1] <= bottom && b[3] >= top;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.scale(scale,scale);
    ctx.translate(-left,-top);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([]);
    for (const f of land.filter(inView)) {
      const kind = f.item.kind;
      const area = ['building','landuse','leisure'].includes(kind);
      ctx.beginPath();
      path(f.coords);
      if (area) {
        ctx.closePath();
        ctx.fillStyle = kind === 'leisure' ? '#cfddc0' : kind === 'building' ? '#e8e3d8' : '#eae9dd';
        ctx.fill();
      }
      ctx.strokeStyle = area ? '#d3cec1' : '#fffdf7';
      ctx.lineWidth = area ? .7 : 2.8;
      ctx.stroke();
    }
    stroke(perimeter.filter(inView), '#869478', 1.3, [5,4]);
    visible = edges.filter(inView);
    const roadWidth = Math.max(.55,Math.min(4.2, scale*4));
    stroke(visible, '#fffdf6', roadWidth + Math.min(2,scale*2));
    stroke(visible, '#cecdc2', roadWidth*.8);
    if (!result) {
      stroke(visible.filter(e => e.item.inScope), '#a8a597', roadWidth);
    } else {
      // Group similar line widths to avoid thousands of individual canvas strokes.
      const buckets = new Map();
      for (const edge of visible) {
        const row = rows.get(edge.item.id);
        if (!row) continue;
        const v = layer === 'Impact' ? row.delta : layer === 'Baseline' ? row.before : row.after;
        if (Math.abs(v) < .5) continue;
        const band = 1 + Math.round(Math.sqrt(Math.abs(v)/(layer === 'Impact' ? maxDelta : maxVolume))*6);
        const key = v < 0 ? -band : band;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(edge);
      }
      for (const [key,group] of [...buckets].sort((a,b) => Math.abs(a[0])-Math.abs(b[0]))) {
        const color = layer === 'Impact' ? (key < 0 ? '#3773a5' : '#c45c17') : '#436d68';
        stroke(group, color, roadWidth*.7 + Math.abs(key)*.62, key < 0 ? [4,3] : []);
      }
    }
    const targets = visible.filter(e => targetIds.has(e.item.id));
    if (!result || layer !== 'Baseline') {
      if (!result || result.spec.change === 'closure') {
        stroke(targets, '#faf8ef', roadWidth + 3);
        stroke(targets, '#242720', roadWidth + 1);
        if (result) stroke(targets, '#ebe7da', roadWidth + 1, [2,4]);
      } else stroke(targets, '#242720', 1.8, [4,2]);
    }
    if (targetIds.size === 1 && targets.length) {
      const coords = targets[0].coords;
      ctx.setLineDash([]);
      for (const [x,y] of [coords[0],coords.at(-1)]) {
        ctx.beginPath(); ctx.arc(x,y,3.2/scale,0,2*Math.PI);
        ctx.fillStyle='white';ctx.fill();ctx.strokeStyle='#35392e';ctx.lineWidth=1.5/scale;ctx.stroke();
      }
    }
    if (inspected && edgesById.has(inspected)) stroke([edgesById.get(inspected)], '#131711', 2.3, [2,2]);

    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.setLineDash([]);
    ctx.font = '600 11px system-ui';
    ctx.textAlign = 'center';
    const names = new Set(), occupied = [];
    for (const edge of [...targets,...labels]) {
      if (!inView(edge) || names.has(edge.item.name)) continue;
      const a = edge.coords[0], b = edge.coords.at(-1);
      const x = ((a[0]+b[0])/2 - left)*scale, y = ((a[1]+b[1])/2 - top)*scale;
      if (x < 25 || y < 12 || x > width-25 || y > height-12) continue;
      let angle = Math.atan2(b[1]-a[1],b[0]-a[0]);
      if (angle > Math.PI/2) angle -= Math.PI;
      if (angle < -Math.PI/2) angle += Math.PI;
      const half = ctx.measureText(edge.item.name).width/2;
      const w = half*Math.abs(Math.cos(angle))+8, h = half*Math.abs(Math.sin(angle))+8;
      if (occupied.some(label => Math.abs(x-label.x)<w+label.w && Math.abs(y-label.y)<h+label.h)) continue;
      occupied.push({x,y,w,h}); names.add(edge.item.name);
      ctx.save(); ctx.translate(x,y); ctx.rotate(angle);
      ctx.lineWidth=3; ctx.strokeStyle='#faf8ef'; ctx.strokeText(edge.item.name,0,-4);
      ctx.fillStyle='#45473e'; ctx.fillText(edge.item.name,0,-4); ctx.restore();
    }
  }
  function nearest(px, py) {
    const x = (px-width/2)/scale+center[0], y = (py-height/2)/scale+center[1];
    const tolerance = 8/scale;
    let best = tolerance*tolerance, found = null;
    for (const {item,coords,bounds:b} of visible) {
      if ((!result && !item.inScope) || x < b[0]-tolerance || x > b[2]+tolerance || y < b[1]-tolerance || y > b[3]+tolerance) continue;
      for (let i=1;i<coords.length;i++) {
        const [ax,ay]=coords[i-1],[bx,by]=coords[i],dx=bx-ax,dy=by-ay;
        const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1)));
        const distance=(x-ax-t*dx)**2+(y-ay-t*dy)**2;
        if (distance<best) {best=distance;found=item;}
      }
    }
    return found;
  }
  function fit(ids) {
    const selected = ids.map(id => edgesById.get(id)).filter(Boolean);
    if (!selected.length) return;
    const bounds = [Infinity,Infinity,-Infinity,-Infinity];
    for (const edge of selected) {
      bounds[0]=Math.min(bounds[0],edge.bounds[0]);bounds[1]=Math.min(bounds[1],edge.bounds[1]);
      bounds[2]=Math.max(bounds[2],edge.bounds[2]);bounds[3]=Math.max(bounds[3],edge.bounds[3]);
    }
    center=[(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2];
    zoom=Math.max(.025,Math.min(2,.65*Math.min(width/Math.max(1,bounds[2]-bounds[0]),height/Math.max(1,bounds[3]-bounds[1]))/normalScale()));
    schedule();
  }
  const overview = () => {
    center=project([(west+east)/2,(north+south)/2]);
    zoom=.9*Math.min(width/((east-west)*longitudeScale),height/((north-south)*111195))/normalScale();
    schedule();
  };
  document.getElementById('reset').onclick=overview;
  document.getElementById('plus').onclick=()=>{zoom=Math.min(8,zoom*1.4);schedule();};
  document.getElementById('minus').onclick=()=>{zoom=Math.max(.025,zoom/1.4);schedule();};
  canvas.onpointerdown=e=>{
    if(e.button!==0) return;
    drag={x:e.clientX,y:e.clientY,moved:0};canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if (!drag) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    drag.x=e.clientX;drag.y=e.clientY;drag.moved+=Math.abs(dx)+Math.abs(dy);
    center=[center[0]-dx/scale,center[1]-dy/scale];schedule();
  };
  canvas.onpointerup=e=>{
    if (drag && drag.moved<4) {
      const edge=nearest(e.offsetX,e.offsetY);
      if(edge)onPick(edge.id);
    }
    drag=null;
  };
  canvas.onlostpointercapture=()=>{drag=null;};
  let firstSize = true;
  new ResizeObserver(() => {
    if (firstSize && NETWORK.catalogName === 'kl' && canvas.clientWidth && canvas.clientHeight) {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      firstSize = false;
      overview();
    } else schedule();
  }).observe(canvas);
  schedule();
  return {fit, overview, update(next, ids, nextLayer, selection) {
    if (result !== next) {
      result=next;rows=new Map();maxVolume=1;maxDelta=1;
      for (const row of result?.links||[]) {
        rows.set(row.id,row);
        maxDelta=Math.max(maxDelta,Math.abs(row.delta));maxVolume=Math.max(maxVolume,row.before,row.after);
      }
    }
    targetIds=new Set(ids);layer=nextLayer;inspected=selection;schedule();
  }};
}
