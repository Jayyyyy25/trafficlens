// Static, single-hour car assignment. Capacities are veh/h, speed km/h, time minutes.
const SEGMENTS = NETWORK.catalog;
const PERIODS = MODEL_PARAMETERS.periods;
const CHANGES = {baseline:'Existing network',closure:'Street closure',capacity:'Capacity reduction',speed:'Speed cap',bus:'Dedicated bus lane'};
const ZONES = NETWORK.zones;
const GAP = 0.0001, LIMIT = 100;
const IS_CITY = NETWORK.catalogName === 'kl';
const busLinks = new Set(NETWORK.busEligible);
const byLink = new Map(NETWORK.links.map(l => [l.id,l]));
const nodeIndex = new Map();
for (const l of NETWORK.links) for(const id of [l.a,l.b]) if(!nodeIndex.has(id))nodeIndex.set(id,nodeIndex.size);

function busEligible(target,ids=NETWORK.targets[target]){
  return !!ids?.length && ids.every(id=>busLinks.has(id));
}

function selectedLinks(spec){
  const targets=[spec.segment,...(spec.segments??[])];
  if(!targets.every(t=>Object.hasOwn(SEGMENTS,t)))throw Error('Choose a mapped road or segment in the active catalogue.');
  const allowed=new Set(targets.flatMap(t=>NETWORK.targets[t]));
  if(IS_CITY && allowed.size !== 1)throw Error('Choose one mapped Kuala Lumpur block for the local study.');
  if(spec.linkIds===undefined)return [...allowed];
  if(!Array.isArray(spec.linkIds)||!spec.linkIds.length||!spec.linkIds.every(id=>allowed.has(id))){
    throw Error('The selected corridor contains a segment outside the named roads.');
  }
  return [...new Set(spec.linkIds)];
}

function linkParameters(link,direction='forward',edit='',value){
  const suffix=direction==='forward'?'Forward':'Backward';
  const directional=link['tagged'+suffix+'Lanes'];
  const shared=link.taggedLanes;
  const mapped=link['tagged'+suffix+'Speed'] || link.taggedSpeed;
  const road=link.roadClass;
  const [assumedSpeed,perLaneCapacity]=MODEL_PARAMETERS.classDefaults[road] || MODEL_PARAMETERS.classDefaults.default;
  let lanes=directional || (shared?(link.oneway?shared:Math.max(1,Math.floor(shared/2))):1);
  if(edit==='bus')lanes-=1;
  const free=mapped || assumedSpeed;
  return {lanes, speed:edit==='speed'?Math.min(free,value??20):free,
    capacity: edit==='closure'?0:lanes*perLaneCapacity*(edit==='capacity'?1-(value??50)/100:1),
    sourceLanes:directional?'OSM directional lanes':shared?(link.oneway?'OSM lanes':'OSM total lanes, assumed directional split'):'Assumed lane count',
    sourceSpeed:mapped?'OSM speed limit as free-flow proxy':'Assumed road-class speed',perLaneCapacity};
}
function graph(spec, links=NETWORK.links, indices=nodeIndex){
  const targets=new Set(spec?selectedLinks(spec):[]),arcs=[];
  for(const l of links){
    const edit=targets.has(l.id)?spec.change:'';
    if(edit==='closure')continue;
    const add=(from,to,direction)=>{
      const p=linkParameters(l,direction,edit,spec?.value);
      arcs.push({from,to,id:l.id,u:indices.get(from),v:indices.get(to),capacity:p.capacity,free:l.meters*.06/p.speed,km:l.meters/1000});
    };
    add(l.a,l.b,'forward');
    if(!l.oneway)add(l.b,l.a,'backward');
  }
  return arcs;
}

// Indexed heap with decrease-key and reused typed buffers keeps district-wide
// shortest-path assignment feasible in both the browser and the Node worker.
function router(arcs,count=nodeIndex.size){
  const head=new Int32Array(count).fill(-1),next=new Int32Array(arcs.length),to=new Int32Array(arcs.length);
  for(let i=arcs.length-1;i>=0;i--){const a=arcs[i];next[i]=head[a.u];head[a.u]=i;to[i]=a.v}
  const dist=new Float64Array(count),previous=new Int32Array(count),heap=new Int32Array(count),position=new Int32Array(count);
  function tree(origin,cost){
    let size=1;
    dist.fill(Infinity);position.fill(-1);previous.fill(-1);
    heap[0]=origin;dist[origin]=0;position[origin]=0;
    while(size){
      const u=heap[0],tail=heap[--size];position[u]=-1;
      if(size){
        let k=0;
        while(2*k+1<size){
          let c=2*k+1;
          if(c+1<size && dist[heap[c+1]]<dist[heap[c]])c++;
          if(dist[tail]<=dist[heap[c]])break;
          heap[k]=heap[c];position[heap[k]]=k;k=c;
        }
        heap[k]=tail;position[tail]=k;
      }
      const base=dist[u];
      for(let i=head[u];i!==-1;i=next[i]){
        const v=to[i],candidate=base+cost[i];
        if(candidate>=dist[v])continue;
        dist[v]=candidate;previous[v]=i;
        let j=position[v];if(j<0)j=size++;
        while(j>0){
          const p=(j-1)>>1;
          if(dist[heap[p]]<=candidate)break;
          heap[j]=heap[p];position[heap[j]]=j;j=p;
        }
        heap[j]=v;position[v]=j;
      }
    }
    return {dist,previous};
  }
  return tree;
}
function demand(period,arcs,tripCount=PERIODS[period][1],indices=nodeIndex,origins=ZONES,destinations=NETWORK.destinations){
  const shortest=router(arcs,indices.size),cost=arcs.map(a=>a.free),rows=[];
  origins.forEach((o,i)=>{
    const {dist}=shortest(indices.get(o),cost);
    destinations.forEach((d,j)=>{
      if(o===d)return;
      // Synthetic preferences over actual mapped junction locations.
      const evening=period==='pm'||period==='weekend_pm';
      const origin=evening?j:i,destination=evening?i:j;
      const weight=(1+(origin*7%5)*.2)*(1+(destination*3%7)*.18)*Math.exp(-.35*dist[indices.get(d)]);
      rows.push({o,d,weight});
    });
  });
  const sum=rows.reduce((s,row)=>s+row.weight,0);
  return rows.map(r=>({...r,trips:r.weight*tripCount/sum}));
}
function assignment(arcs,od,indices=nodeIndex,gapTarget=GAP,limit=LIMIT){
  const shortest=router(arcs,indices.size),groups=new Map(),n=arcs.length;
  for(const r of od){
    const origin=indices.get(r.o);
    if(!groups.has(origin))groups.set(origin,[]);
    groups.get(origin).push({destination:indices.get(r.d),trips:r.trips});
  }
  const flow=new Float64Array(n),aux=new Float64Array(n),cost=new Float64Array(n);
  const free=new Float64Array(n),coefficient=new Float64Array(n);
  const {alpha,beta}=MODEL_PARAMETERS.bpr;
  if(beta!==4)throw Error('The assignment line search requires BPR beta = 4.');
  for(let i=0;i<n;i++){
    free[i]=arcs[i].free;coefficient[i]=free[i]*alpha/(arcs[i].capacity**beta);
  }
  const total=od.reduce((s,r)=>s+r.trips,0);
  let unservedTrips=0;
  function load(){
    unservedTrips=0;aux.fill(0);
    for(const [origin,rows] of groups){
      const {previous}=shortest(origin,cost);
      for(const r of rows){
        let v=r.destination;
        if(previous[v]===-1){unservedTrips+=r.trips;continue}
        while(v!==origin){const i=previous[v];aux[i]+=r.trips;v=arcs[i].u}
      }
    }
  }
  cost.set(free);load();flow.set(aux);
  for(let iter=1;iter<=limit;iter++){
    let minutes=0,best=0;
    for(let i=0;i<n;i++){
      const v=flow[i],v2=v*v;
      cost[i]=free[i]+coefficient[i]*v2*v2;minutes+=v*cost[i];
    }
    load();
    for(let i=0;i<n;i++)best+=aux[i]*cost[i];
    const gap=minutes?Math.max(0,(minutes-best)/minutes):0;
    if(gap<=gapTarget||iter===limit){
      const volumes={};let km=0;
      for(let i=0;i<n;i++){const a=arcs[i];volumes[a.id]=(volumes[a.id]||0)+flow[i];km+=a.km*flow[i]}
      return {minutes,km,gap,iter,volumes,flow:Array.from(flow),servedTrips:total-unservedTrips,unservedTrips};
    }
    // The derivative along the search direction is a degree-four polynomial
    // for BPR beta=4. Compute its coefficients once per iteration.
    let c0=0,c1=0,c2=0,c3=0,c4=0;
    for(let i=0;i<n;i++){
      const x=flow[i],d=aux[i]-x,x2=x*x,d2=d*d,b=coefficient[i];
      c0+=d*cost[i];c1+=4*b*d2*x2*x;c2+=6*b*d2*d*x2;c3+=4*b*d2*d2*x;c4+=b*d2*d2*d;
    }
    let lo=0,hi=1;
    for(let k=0;k<36;k++){
      const step=(lo+hi)/2;
      if(((((c4*step+c3)*step+c2)*step+c1)*step+c0)>0)hi=step;else lo=step;
    }
    const step=(lo+hi)/2;
    for(let i=0;i<n;i++)flow[i]+=step*(aux[i]-flow[i]);
  }
}
const baselineCache=new Map();
function cityStudy(target){
  const radiusKm = 1;
  const distance = (a,b) => Math.hypot((a[0]-b[0])*111, (a[1]-b[1])*111.2);
  const endpoints = [target.points[0], target.points.at(-1)];
  const links = NETWORK.links.filter(link => link.id === target.id ||
    [link.points[0], link.points.at(-1)].every(point => endpoints.some(end => distance(end,point) <= radiusKm)));
  const nodes = new Map(), forward = new Map(), reverse = new Map();
  const append = (map, from, to) => {
    if (!map.has(from)) map.set(from, []);
    map.get(from).push(to);
  };
  for (const link of links) {
    nodes.set(link.a, link.points[0]);
    nodes.set(link.b, link.points.at(-1));
    append(forward,link.a,link.b);
    append(reverse,link.b,link.a);
    if (!link.oneway) {
      append(forward,link.b,link.a);
      append(reverse,link.a,link.b);
    }
  }
  const reach = (origin, adjacency) => {
    const seen = new Set([origin]);
    for (const node of seen) for (const next of adjacency.get(node) || []) seen.add(next);
    return seen;
  };
  const center = endpoints[0].map((value,i) => (value+endpoints[1][i])/2);
  const ordered = [...nodes.keys()].sort((a,b) => distance(nodes.get(a),center)-distance(nodes.get(b),center));
  const checked = new Set();
  let core = [];
  for (const node of ordered) {
    if (checked.has(node)) continue;
    const incoming = reach(node,reverse);
    const connected = [...reach(node,forward)].filter(other => incoming.has(other));
    if (connected.length > core.length) core = connected;
    if (core.length >= 12) break;
    for (const member of connected) checked.add(member);
  }
  if (core.length < 2) throw Error('Too few connected junctions to model traffic around this block.');
  const zones = [core[0]];
  while (zones.length < Math.min(12,core.length)) {
    const spread = node => Math.min(...zones.map(zone => distance(nodes.get(node),nodes.get(zone))));
    zones.push(core.filter(node => !zones.includes(node)).reduce((a,b) => spread(a)>=spread(b) ? a : b));
  }
  const indices = new Map([...nodes.keys()].map((id,index) => [id,index]));
  return {links, indices, zones, study: {
    radiusKm, targetGap:.001, iterationLimit:350, zoneCount:zones.length,
    linkIds:links.map(link => link.id)
  }};
}

function assignmentConverged(run) {
  return Math.max(run.base.gap,run.after.gap) <= (run.study?.targetGap ?? GAP);
}

function simulate(spec, progress=()=>{}){
  if(!Object.hasOwn(CHANGES,spec.change)||!Object.hasOwn(PERIODS,spec.period))throw Error('Choose a supported intervention and period.');
  if(spec.segments!==undefined&&!Array.isArray(spec.segments))throw Error('A route must list valid road IDs.');
  const targetIds=selectedLinks(spec);
  if(spec.change==='bus'&&!busEligible(spec.segment,targetIds))throw Error('Bus conversion requires at least two mapped general lanes per affected direction throughout the selected extent.');
  if(spec.value!==undefined){
    const [min,max]=spec.change==='speed'?[5,120]:spec.change==='capacity'?[1,99]:[Infinity,-Infinity];
    if(!Number.isFinite(spec.value)||spec.value<min||spec.value>max)throw Error('Scenario parameter is outside its supported range.');
  }
  const tripCount=spec.tripCount ?? PERIODS[spec.period][1];
  if(!Number.isSafeInteger(tripCount)||tripCount<=0)throw Error('Enter a positive whole number of trips.');
  const area = IS_CITY ? cityStudy(byLink.get(targetIds[0])) : null;
  const linksInStudy = area?.links ?? NETWORK.links;
  const indices = area?.indices ?? nodeIndex;
  const baseGraph = graph(null,linksInStudy,indices);
  progress({stage:'network',status:'done',links:baseGraph.length,local:IS_CITY});
  progress({stage:'scenario',status:'done'});
  progress({stage:'simulation',status:'running'});
  const solve = (arcs,od) => assignment(arcs,od,indices,area?.study.targetGap,area?.study.iterationLimit);
  const key=spec.period+':'+tripCount+(IS_CITY?':'+targetIds[0]:'');
  let baseline=baselineCache.get(key);
  if(baseline){
    baselineCache.delete(key);
  }else{
    const od=demand(spec.period,baseGraph,tripCount,indices,area?.zones,area?.zones);
    baseline={od,base:solve(baseGraph,od)};
    // Each OD table spans the district. Bound memory when comparing custom hourly estimates.
    if(baselineCache.size>=4)baselineCache.delete(baselineCache.keys().next().value);
  }
  baselineCache.set(key,baseline);
  const {od,base}=baseline;
  const after=spec.change==='baseline'?base:solve(graph(spec,linksInStudy,indices),od);
  const links=linksInStudy.map(l=>{
    const before=base.volumes[l.id]||0,post=after.volumes[l.id]||0;
    return {...l,before,after:post,delta:post-before};
  });
  const result = {spec:{...spec},base,after,links,trips:tripCount,targetIds};
  if (area) result.study = area.study;
  progress({stage:'simulation',status:assignmentConverged(result)?'done':'warning'});
  return result;
}

// Both consumers already have the immutable geometry and only display aggregate diagnostics.
function assignmentSummary({flow, volumes, ...metrics}) {
  return metrics;
}
