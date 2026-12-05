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

// Observations describe a single approach to its downstream node. Verify both
// ends against the active catalogue before allowing a record to affect costs.
function indexControlDelays(observations=[]) {
  if(!Array.isArray(observations))throw Error('Control delay observations must be an array.');
  const periods=new Map(),activeCatalog=NETWORK.catalogName??'p120';
  const hasText=value=>typeof value==='string' && value.trim().length>0;
  for(const [i,row] of observations.entries()){
    if(!row || !['p120','kl'].includes(row.catalog) || typeof row.period!=='string' || !Object.hasOwn(PERIODS,row.period) ||
      ![row.linkId,row.from,row.to,row.source,row.observedWindow].every(hasText) || row.from===row.to ||
      !Number.isFinite(row.secondsPerVehicle) || row.secondsPerVehicle<0){
      throw Error('Invalid control delay observation at row '+(i+1)+'. Check the catalogue, period, directed approach, seconds, source and survey window.');
    }
    if(row.catalog!==activeCatalog)continue;
    const link=byLink.get(row.linkId);
    let direction;
    if(link && link.a===row.from && link.b===row.to)direction='forward';
    else if(link && !link.oneway && link.b===row.from && link.a===row.to)direction='backward';
    else throw Error('Control delay observation does not match a directed approach in '+activeCatalog+': '+row.linkId+' ('+row.from+' to '+row.to+').');
    if(!periods.has(row.period))periods.set(row.period,new Map());
    const links=periods.get(row.period);
    if(!links.has(link.id))links.set(link.id,{});
    const approaches=links.get(link.id);
    if(approaches[direction])throw Error('Duplicate control delay for '+row.period+' on '+link.id+' '+direction+'.');
    approaches[direction]=row;
  }
  return periods;
}
const controlDelaysByPeriod=indexControlDelays(MODEL_PARAMETERS.controlDelayObservations);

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
function graph(spec, links=NETWORK.links, indices=nodeIndex, period=spec?.period){
  const targets=new Set(spec?selectedLinks(spec):[]),arcs=[];
  const delays=controlDelaysByPeriod.get(period);
  for(const l of links){
    const edit=targets.has(l.id)?spec.change:'';
    if(edit==='closure')continue;
    const add=(from,to,direction)=>{
      const p=linkParameters(l,direction,edit,spec?.value);
      const observation=delays?.get(l.id)?.[direction]??null;
      arcs.push({from,to,id:l.id,u:indices.get(from),v:indices.get(to),capacity:p.capacity,free:l.meters*.06/p.speed,km:l.meters/1000,
        controlDelayMinutes:(observation?.secondsPerVehicle??0)/60,controlDelayObservation:observation});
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
  // Keep the synthetic OD weights fixed when measured approach waits are supplied.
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
function bprCoefficient(arc){
  const {alpha,beta}=MODEL_PARAMETERS.bpr;
  return arc.free*alpha/(arc.capacity**beta);
}
// Use the same operation order for the solver and reconstructed journey costs.
function bprTravelMinutes(initialCost,coefficient,flow){
  const squared=flow*flow;
  return initialCost+coefficient*squared*squared;
}
function arcTravelMinutes(arc,flow){
  return bprTravelMinutes(arc.free+(arc.controlDelayMinutes??0),bprCoefficient(arc),flow);
}
function assignment(arcs,od,indices=nodeIndex,gapTarget=GAP,limit=LIMIT,routes){
  const shortest=router(arcs,indices.size),groups=new Map(),n=arcs.length;
  for(const [index,r] of od.entries()){
    const origin=indices.get(r.o);
    if(!groups.has(origin))groups.set(origin,[]);
    groups.get(origin).push({index,destination:indices.get(r.d),trips:r.trips});
  }
  if(routes)routes.minutes=new Float64Array(od.length);
  const flow=new Float64Array(n),aux=new Float64Array(n),cost=new Float64Array(n);
  const initialCost=new Float64Array(n),coefficient=new Float64Array(n);
  if(MODEL_PARAMETERS.bpr.beta!==4)throw Error('The assignment line search requires BPR beta = 4.');
  for(let i=0;i<n;i++){
    initialCost[i]=arcs[i].free+(arcs[i].controlDelayMinutes??0);
    coefficient[i]=bprCoefficient(arcs[i]);
  }
  const total=od.reduce((s,r)=>s+r.trips,0);
  let unservedTrips=0;
  function load(initialTrees){
    unservedTrips=0;aux.fill(0);
    for(const [origin,rows] of groups){
      const {previous,dist}=shortest(origin,cost);
      if(initialTrees)initialTrees.set(origin,previous.slice());
      for(const r of rows){
        let v=r.destination;
        if(routes)routes.minutes[r.index]=dist[v];
        if(previous[v]===-1){unservedTrips+=r.trips;continue}
        while(v!==origin){const i=previous[v];aux[i]+=r.trips;v=arcs[i].u}
      }
    }
  }
  cost.set(initialCost);load(routes?.initialTrees);flow.set(aux);
  for(let iter=1;iter<=limit;iter++){
    let minutes=0,best=0;
    for(let i=0;i<n;i++){
      const v=flow[i];
      cost[i]=bprTravelMinutes(initialCost[i],coefficient[i],v);minutes+=v*cost[i];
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
    // The assigned flow is a weighted mixture of these all-or-nothing loads.
    // Retain only directions that actually entered the baseline solution.
    if(routes?.steps)routes.steps.push({step,cost:cost.slice()});
    for(let i=0;i<n;i++)flow[i]+=step*(aux[i]-flow[i]);
  }
}

// Count each baseline path once, even when it uses several changed arcs. At
// equilibrium every used path for an OD has the same time. Use the final
// least-cost OD times for the paired comparison at the solver's tolerance.
function affectedDriverDelay(od,arcs,indices,changed,baseline,scenario){
  let completedTrips=0,unreachableTrips=0,changeMinutes=0;
  const tripsByDelay=new Map();
  if(changed.some(Boolean)){
    const shortest=baseline.steps.length?router(arcs,indices.size):null;
    const membership=new Int8Array(indices.size), pending=new Int32Array(indices.size);
    // Destinations share most of their path back to the origin. Classify
    // each junction just once per tree (1 uses a changed arc, -1 avoids it).
    function usesChangedArc(destination,previous){
      let node=destination,depth=0;
      while(!membership[node]){
        const arc=previous[node];
        if(arc===-1 || changed[arc]){
          membership[node]=arc===-1?-1:1;
          break;
        }
        pending[depth++]=node;
        node=arcs[arc].u;
      }
      const used=membership[node];
      while(depth)membership[pending[--depth]]=used;
      return used===1;
    }
    function accumulate(weight,cost){
      let lastOrigin,previous;
      for(let i=0;i<od.length;i++){
        const row=od[i];
        if(!row.trips)continue;
        if(row.o!==lastOrigin){
          lastOrigin=row.o;
          const origin=indices.get(row.o);
          previous=cost?shortest(origin,cost).previous:baseline.initialTrees.get(origin);
          membership.fill(0);
        }
        if(!usesChangedArc(indices.get(row.d),previous))continue;
        const trips=weight*row.trips;
        if(Number.isFinite(scenario.minutes[i])){
          const delay=scenario.minutes[i]-baseline.minutes[i];
          completedTrips+=trips;
          changeMinutes+=trips*delay;
          if(trips>0)tripsByDelay.set(delay,(tripsByDelay.get(delay)??0)+trips);
        }else{
          unreachableTrips+=trips;
        }
      }
    }
    // Unroll x[k+1] = (1-step)*x[k] + step*aux[k] in reverse.
    let remaining=1;
    for(let j=baseline.steps.length-1;j>=0;j--){
      const {step,cost}=baseline.steps[j];
      accumulate(remaining*step,cost);
      remaining*=1-step;
    }
    accumulate(remaining,null);
  }
  let cumulativeTrips=0,p90ChangeSeconds=null;
  for(const [delay,trips] of [...tripsByDelay].sort((a,b)=>a[0]-b[0])){
    cumulativeTrips+=trips;
    if(cumulativeTrips>=0.9*completedTrips){
      p90ChangeSeconds=60*delay;
      break;
    }
  }
  return {completedTrips,unreachableTrips,meanChangeSeconds:completedTrips?60*changeMinutes/completedTrips:null,p90ChangeSeconds};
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

function selectedBaselineTraffic(arcs,flow,selected){
  let km=0,runningMinutes=0,travelMinutes=0,maxVolumeCapacity=0,observedApproaches=0;
  for(const [i,arc] of arcs.entries()){
    if(!selected.has(arc.id))continue;
    const volume=flow[i];
    km+=volume*arc.km;
    runningMinutes+=volume*arc.free;
    travelMinutes+=volume*arcTravelMinutes(arc,volume);
    maxVolumeCapacity=Math.max(maxVolumeCapacity,volume/arc.capacity);
    if(arc.controlDelayObservation)observedApproaches++;
  }
  return {speedKph:km && travelMinutes?60*km/travelMinutes:null,
    freeFlowSpeedKph:km && runningMinutes?60*km/runningMinutes:null,maxVolumeCapacity,observedApproaches};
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
  const baseGraph = graph(null,linksInStudy,indices,spec.period);
  progress({stage:'network',status:'done',links:baseGraph.length,local:IS_CITY});
  progress({stage:'scenario',status:'done'});
  progress({stage:'simulation',status:'running'});
  const solve = (arcs,od,routes) => assignment(arcs,od,indices,area?.study.targetGap,area?.study.iterationLimit,routes);
  const key=spec.period+':'+tripCount+(IS_CITY?':'+targetIds[0]:'');
  let baseline=baselineCache.get(key);
  if(baseline){
    baselineCache.delete(key);
  }else{
    const od=demand(spec.period,baseGraph,tripCount,indices,area?.zones,area?.zones);
    const routes={initialTrees:new Map(),steps:[]};
    baseline={od,base:solve(baseGraph,od,routes),routes};
    // Each OD table spans the district. Bound memory when comparing custom hourly estimates.
    if(baselineCache.size>=4)baselineCache.delete(baselineCache.keys().next().value);
  }
  baselineCache.set(key,baseline);
  const {od,base}=baseline;
  const selected=new Set(targetIds);
  let after=base, affectedDrivers=null;
  if(spec.change!=='baseline'){
    const afterGraph=graph(spec,linksInStudy,indices), routes={};
    after=solve(afterGraph,od,routes);
    // Closure removes selected arcs. Other edits preserve arc order and can
    // leave a direction unchanged, for example when a speed cap is nonbinding.
    if(assignmentConverged({base,after,study:area?.study})){
      const changed=Uint8Array.from(baseGraph,(arc,i)=>spec.change==='closure'?selected.has(arc.id):
        arc.free!==afterGraph[i].free || arc.capacity!==afterGraph[i].capacity);
      affectedDrivers=affectedDriverDelay(od,baseGraph,indices,changed,baseline.routes,routes);
    }
  }
  const links=linksInStudy.map(l=>{
    const before=base.volumes[l.id]||0,post=after.volumes[l.id]||0;
    return {...l,before,after:post,delta:post-before};
  });
  const baselineTraffic=selectedBaselineTraffic(baseGraph,base.flow,selected);
  const result = {spec:{...spec},base,after,links,trips:tripCount,targetIds,affectedDrivers,baselineTraffic};
  if (area) result.study = area.study;
  progress({stage:'simulation',status:assignmentConverged(result)?'done':'warning'});
  return result;
}

// Both consumers already have the immutable geometry and only display aggregate diagnostics.
function assignmentSummary({flow, volumes, ...metrics}) {
  return metrics;
}
