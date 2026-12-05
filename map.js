// Canvas keeps district-wide panning and zooming independent of the number of DOM elements.
function createNetworkMap(onPick) {
  const canvas = document.getElementById('map');
  const context = canvas.getContext('2d');
  const tooltip = document.getElementById('maptip');
  const legend = document.getElementById('legend');
  const [west,south,east,north] = NETWORK.meta.bbox;
  const latitudeFactor = Math.cos((north+south)*Math.PI/360);
  const project = ([lon,lat]) => [(lon-west)*latitudeFactor, north-lat];
  const defaultCenter = project([(west+east)/2,(north+south)/2]);
  let center = defaultCenter.slice(), zoom = 1, result = null, layer = 'Network';
  let pointer = null, frame = 0, visible = [], width = 1, height = 1, scale = 1;
  let targetIds = new Set(), values = new Map(), maxChange = 1, maxVolume = 1;
  const edges = NETWORK.links.map(link => {
    const coords = link.points.map(project);
    const bounds = coords.reduce(([x0,y0,x1,y1],[x,y])=>[Math.min(x0,x),Math.min(y0,y),Math.max(x1,x),Math.max(y1,y)], [Infinity,Infinity,-Infinity,-Infinity]);
    return {link,coords,bounds};
  });
  const edgeById = new Map(edges.map(e=>[e.link.id,e]));
  function screen([x,y]) {return [(x-center[0])*scale+width/2,(y-center[1])*scale+height/2]}
  function drawPath(coords) {
    context.beginPath();
    coords.forEach((p,i)=>{const [x,y]=screen(p);if(i)context.lineTo(x,y);else context.moveTo(x,y)});
    context.stroke();
  }
  function redraw() {
    if (!frame) frame=requestAnimationFrame(draw);
  }
  function draw() {
    frame=0;
    const box=canvas.getBoundingClientRect(),ratio=window.devicePixelRatio||1;
    width=box.width;height=box.height;
    if(!width||!height)return;
    if(canvas.width!==Math.round(width*ratio)||canvas.height!==Math.round(height*ratio)){
      canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
    }
    context.setTransform(ratio,0,0,ratio,0,0); context.clearRect(0,0,width,height);
    scale=.9*Math.min(width/((east-west)*latitudeFactor),height/(north-south))*zoom;
    const boundary=NETWORK.boundary?.geometry||NETWORK.boundary;
    if(boundary){
      const polys=boundary.type==='Polygon'?[boundary.coordinates]:boundary.type==='MultiPolygon'?boundary.coordinates:[];
      context.strokeStyle='#75988e';context.lineWidth=1.3;context.setLineDash([4,4]);
      for(const rings of polys)for(const ring of rings)drawPath(ring.map(project));
      context.setLineDash([]);
    }
    const dx=width/(2*scale),dy=height/(2*scale);
    visible=edges.filter(({bounds:[x0,y0,x1,y1]})=>x0<=center[0]+dx&&x1>=center[0]-dx&&y0<=center[1]+dy&&y1>=center[1]-dy);
    context.lineCap='round';context.lineJoin='round';
    const compare=!!result && layer!=='Network';
    function stroke(edge,overlay=false){
      const {link,coords}=edge, row=values.get(link.id);
      let color=link.inScope===false?'#3b5159':'#607a83',lineWidth=zoom>3?1.5:.85;
      if(compare&&row){
        const amount=layer==='Impact'?row.delta:layer==='Baseline'?row.before:row.after;
        if(layer==='Impact'&&Math.abs(amount)>=.5){color=amount>0?'#ff9479':'#63d8b2';lineWidth=1+Math.sqrt(Math.abs(amount)/maxChange)*4}
        else if(layer!=='Impact'&&amount>=.5){color='#7acedd';lineWidth=1+Math.sqrt(amount/maxVolume)*4}
      }
      context.strokeStyle=overlay?'#ffe7a0':color;context.lineWidth=overlay?2.2:lineWidth;drawPath(coords);
    }
    for(const e of visible)stroke(e);
    if(compare&&layer==='Impact'){
      for(const e of visible)if(Math.abs(values.get(e.link.id)?.delta||0)>=.5)stroke(e);
    }
    if(compare){
      context.setLineDash([5,5]);for(const id of targetIds){const edge=edgeById.get(id);if(edge)stroke(edge,true)}context.setLineDash([]);
    }
    const cells=new Set(),names=new Set();
    context.font='600 11px system-ui';context.textAlign='center';
    const candidates=visible.filter(e=>e.link.name && e.link.name!=='Unnamed street' && e.link.inScope!==false)
      .sort((a,b)=>Number(compare&&targetIds.has(b.link.id))-Number(compare&&targetIds.has(a.link.id))||b.link.meters-a.link.meters);
    for(const {link,coords} of candidates){
      const a=screen(coords[0]),b=screen(coords.at(-1));
      const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2-5;
      if(x<25||y<12||x>width-25||y>height-12||names.has(link.name))continue;
      const cell=Math.floor(x/150)+','+Math.floor(y/45);if(cells.has(cell))continue;
      cells.add(cell);names.add(link.name);
      context.lineWidth=3;context.strokeStyle='#182e37';context.strokeText(link.name,x,y);
      context.fillStyle='#d1dedc';context.fillText(link.name,x,y);
    }
  }
  function nearest(px,py){
    let closest=null, best=64;
    for(const e of visible){
      const [x0,y0]=screen(e.bounds),[x1,y1]=screen(e.bounds.slice(2));
      if(px<x0-8||py<y0-8||px>x1+8||py>y1+8)continue;
      for(let i=1;i<e.coords.length;i++){
        const [ax,ay]=screen(e.coords[i-1]),[bx,by]=screen(e.coords[i]),dx=bx-ax,dy=by-ay;
        const t=Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/(dx*dx+dy*dy||1)));
        const d=(px-ax-t*dx)**2+(py-ay-t*dy)**2;
        if(d<best){best=d;closest=e}
      }
    }return closest;
  }
  function fit(ids){
    const es=ids.map(id=>edgeById.get(id)).filter(Boolean);
    if(!es.length)return;
    const b=es.reduce(([x0,y0,x1,y1],e)=>[Math.min(x0,e.bounds[0]),Math.min(y0,e.bounds[1]),Math.max(x1,e.bounds[2]),Math.max(y1,e.bounds[3])],[Infinity,Infinity,-Infinity,-Infinity]);
    center=[(b[0]+b[2])/2,(b[1]+b[3])/2];
    const normal=.9*Math.min(width/((east-west)*latitudeFactor),height/(north-south));
    zoom=Math.max(1,Math.min(12,.65*Math.min(width/(b[2]-b[0]||1e-9),height/(b[3]-b[1]||1e-9))/normal));
  }
  function showLayer(next){
    layer=next;tooltip.textContent='';
    for(const b of document.querySelectorAll('[data-layer]')){
      b.disabled=!result||(result.spec.change==='baseline'&&b.dataset.layer!=='Baseline');
      b.setAttribute('aria-pressed',b.dataset.layer===layer);
    }
    legend.textContent='';
    const keys=next==='Network'?[['#607a83','Mapped roads']]:next==='Impact'?[['#ff9479','Busier'],['#63d8b2','Quieter'],['#ffe7a0','Selected road']]:[['#7acedd','Modelled volume'],['#ffe7a0','Selected road']];
    for(const [color,text] of keys){const i=document.createElement('i');i.style.background=color;legend.append(i,document.createTextNode(text))}
    redraw();
  }
  for(const b of document.querySelectorAll('[data-layer]'))b.onclick=()=>showLayer(b.dataset.layer);
  const overview=()=>{zoom=1;center=defaultCenter.slice();redraw()};
  document.getElementById('refresh').onclick=()=>{overview();showLayer('Network')};
  document.getElementById('reset').onclick=overview;
  document.getElementById('plus').onclick=()=>{zoom=Math.min(40,zoom*1.5);redraw()};
  document.getElementById('minus').onclick=()=>{zoom=Math.max(.65,zoom/1.5);redraw()};
  canvas.onpointerdown=e=>{pointer={x:e.clientX,y:e.clientY,moved:0};canvas.setPointerCapture(e.pointerId)};
  canvas.onpointermove=e=>{
    if(pointer){
      const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
      center=[center[0]-dx/scale,center[1]-dy/scale];pointer.x=e.clientX;pointer.y=e.clientY;pointer.moved+=Math.abs(dx)+Math.abs(dy);tooltip.textContent='';redraw();return;
    }
    const edge=nearest(e.offsetX,e.offsetY),row=edge&&values.get(edge.link.id);
    tooltip.textContent=edge?edge.link.name:'';
    if(row&&layer!=='Network'){
      const volume=layer==='Impact'?Math.round(row.before)+' → '+Math.round(row.after):Math.round(layer==='Baseline'?row.before:row.after);
      tooltip.textContent+=' · '+volume+' veh/h';
    }
  };
  canvas.onpointerup=e=>{
    if(pointer&&pointer.moved<4){const hit=nearest(e.offsetX,e.offsetY);if(hit&&Object.hasOwn(SEGMENTS,hit.link.id))onPick(hit.link.id)}
    pointer=null;
  };
  canvas.onlostpointercapture=()=>pointer=null;canvas.onpointerleave=()=>{tooltip.textContent=''};
  new ResizeObserver(redraw).observe(canvas);
  showLayer('Network');
  return {show(resultData){
    result=resultData;targetIds=new Set(result.targetIds||[result.spec.segment]);
    values=new Map(result.links.map(l=>[l.id,l]));
    maxChange=1;maxVolume=1;for(const l of result.links){maxChange=Math.max(maxChange,Math.abs(l.delta));maxVolume=Math.max(maxVolume,l.before,l.after)}
    fit([...targetIds]);showLayer(result.spec.change==='baseline'?'Baseline':'Impact');
  },clear(){
    result=null;targetIds.clear();values.clear();
    overview();showLayer('Network');
  },get layer(){return layer}};
}
