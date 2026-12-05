// All times are minutes, flows are vehicles per one-hour period.
const SEGMENTS = {"182295691-0": ["Jalan Alor", "Changkat Bukit Bintang – junction 4058166354"], "157333159-0": ["Jalan Sahabat", "Tengkat Tong Shin – Lorong Sahabat"], "472212637-0": ["Jalan Mesui", "Jalan Nagasari – Lorong Ceylon"], "472069764-0": ["Jalan Bedara", "Jalan Angsoka – Jalan Berangan"], "138210740-0": ["Jalan Bulan", "Jalan Bintang – Jalan Bukit Bintang"]};
const PERIODS = {weekend:['Weekend midday',2400], am:['Morning peak',3600], pm:['Evening peak',3200], offpeak:['Weekday off-peak',1800]};
const CHANGES = {closure:'Street closure', capacity:'Half capacity', speed:'20 km/h limit', bus:'Dedicated bus lane'};
const ZONES=["1926374290", "4058166354", "1695442664", "13687647539", "1657066287", "1657066288", "1926374305", "1926374270", "1515083335", "7212008909", "10030898400", "10147063157"];
const GAP=0.0001, LIMIT=3000;
function graph(spec) {
  const arcs=[];
  for (const l of NETWORK.links) {
    const edit = spec && spec.segment === l.id ? spec.change : '';
    if(edit==='closure') continue;
    const lanes=l.taggedLanes ? (l.oneway ? l.taggedLanes : Math.max(1,Math.floor(l.taggedLanes/2))) : 1;
    const capacity=(lanes-(edit==='bus'?1:0))*(l.roadClass==='secondary'?850:500)*(edit==='capacity'?.5:1);
    const speed=edit==='speed'?20:l.roadClass==='secondary'?45:30;
    const arc={from:l.a,to:l.b,id:l.id,capacity,free:l.meters*.06/speed,km:l.meters/1000};
    arcs.push(arc);
    if(!l.oneway) arcs.push({...arc,from:l.b,to:l.a});
  }
  return arcs;
}
function adjacency(arcs){
  const adj=new Map();
  arcs.forEach((a,i)=>{if(!adj.has(a.from))adj.set(a.from,[]);adj.get(a.from).push(i)});
  return adj;
}
function paths(arcs,adj,cost,origin){
  const dist=new Map([[origin,0]]), previous=new Map(), queue=new Set([origin]);
  while(queue.size){
    let u; for(const v of queue) if(u===undefined||dist.get(v)<dist.get(u))u=v;
    queue.delete(u);
    for(const i of adj.get(u)||[]){
      const v=arcs[i].to,d=dist.get(u)+cost[i];
      if(d<(dist.get(v)??Infinity)){dist.set(v,d);previous.set(v,i);queue.add(v)}
    }
  }
  return {dist,previous};
}
function demand(period,arcs,tripCount = PERIODS[period][1]){
  const adj=adjacency(arcs), cost=arcs.map(a=>a.free), rows=[];
  ZONES.forEach((o,i)=>{
    const {dist}=paths(arcs,adj,cost,o);
    ZONES.forEach((d,j)=>{
      if(o===d)return;
      const from=1+(i*7%5)*.2,to=1+(j*3%7)*.18;
      const weight=(period==='pm'?(1+(j*7%5)*.2)*(1+(i*3%7)*.18):from*to)*Math.exp(-.35*dist.get(d));
      rows.push({o,d,weight});
    });
  });
  const sum=rows.reduce((s,r)=>s+r.weight,0);
  return rows.map(r=>({...r,trips:r.weight*tripCount/sum}));
}
function assignment(arcs,od){
  const adj=adjacency(arcs), groups=new Map();
  for(const row of od){if(!groups.has(row.o))groups.set(row.o,[]);groups.get(row.o).push(row)}
  function load(cost){
    const y=arcs.map(()=>0);
    for(const [origin,rows] of groups){
      const {previous}=paths(arcs,adj,cost,origin);
      for(const {d,trips} of rows){
        let v=d;
        while(v!==origin){
          const i=previous.get(v);
          if(i===undefined)throw Error('This edit disconnects a demand zone. Choose another segment.');
          y[i]+=trips;v=arcs[i].from;
        }
      }
    }
    return y;
  }
  const time=(a,v)=>a.free*(1+.15*(v/a.capacity)**4);
  let flow=load(arcs.map(a=>a.free));
  for(let iter=1;iter<=LIMIT;iter++){
    const cost=arcs.map((a,i)=>time(a,flow[i])),y=load(cost),dir=y.map((v,i)=>v-flow[i]);
    const minutes=flow.reduce((s,v,i)=>s+v*cost[i],0);
    const gap=Math.max(0,-dir.reduce((s,v,i)=>s+v*cost[i],0)/minutes);
    if(gap<=GAP||iter===LIMIT){
      const volumes={};arcs.forEach((a,i)=>volumes[a.id]=(volumes[a.id]||0)+flow[i]);
      return {minutes,km:flow.reduce((s,v,i)=>s+v*arcs[i].km,0),gap,iter,volumes,flow};
    }
    let low=0,high=1;
    for(let k=0;k<32;k++){
      const step=(low+high)/2;
      const slope=arcs.reduce((s,a,i)=>s+dir[i]*time(a,flow[i]+step*dir[i]),0);
      if(slope>0) high=step; else low=step;
    }
    flow=flow.map((v,i)=>v+(low+high)/2*dir[i]);
  }
}
function simulate(spec){
  if(!Object.hasOwn(SEGMENTS,spec.segment)||!Object.hasOwn(CHANGES,spec.change)||!Object.hasOwn(PERIODS,spec.period))throw Error('Choose a listed scenario.');
  const tripCount=spec.tripCount ?? PERIODS[spec.period][1];
  if(!Number.isSafeInteger(tripCount)||tripCount<=0)throw Error('Enter a positive whole number of trips.');
  const target=NETWORK.links.find(l=>l.id===spec.segment);
  if(spec.change==='bus'&&!(spec.segment==='472212637-0'&&target.oneway&&target.taggedLanes>=2))throw Error('The bus-lane scenario requires the selected multi-lane Jalan Mesui approach.');
  const baseGraph=graph(),od=demand(spec.period,baseGraph,tripCount),base=assignment(baseGraph,od),after=assignment(graph(spec),od);
  const links=NETWORK.links.map(l=>{
    const before=base.volumes[l.id]||0,post=after.volumes[l.id]||0;
    return {...l,before,after:post,delta:post-before};
  });
  return {spec:{...spec},base,after,links,trips:tripCount};
}
