// Validate the visible examples using the same offline model and real road catalogue.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const path=require('node:path');
const fs=require('node:fs');
const root=path.resolve(__dirname,'..'), context=vm.createContext({console,assert});
for(const file of ['network.js','model-parameters.js','model.js','reporter.js','planning.js','examples.js']){
  vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
}
// A one-minute two-way main road and a two-minute one-way bypass, each at 500 veh/h.
const approachNetwork = {
  catalog:{main:['Main road'],bypass:['Bypass']}, targets:{main:['sd'],bypass:['su','ud']},
  zones:['s'],destinations:['d'],busEligible:[],
  links:[['sd','s','d',false],['su','s','u',true],['ud','u','d',true]]
    .map(([id,a,b,oneway])=>({id,a,b,oneway,meters:500,taggedSpeed:30,roadClass:'default'}))
};
const observation = {
  catalog:'p120',period:'night',linkId:'sd',from:'s',to:'d',secondsPerVehicle:30,
  source:'Synthetic unit-test stop survey',observedWindow:'Test night, 21:00–22:00 MYT'
};
const parameterSource=fs.readFileSync(path.join(root,'model-parameters.js'),'utf8');
const modelSource=fs.readFileSync(path.join(root,'model.js'),'utf8');
function approachContext(observations, catalogName='p120') {
  const fixture=vm.createContext({NETWORK:{...approachNetwork,catalogName},observations,assert});
  vm.runInContext(parameterSource,fixture);
  vm.runInContext('MODEL_PARAMETERS.controlDelayObservations=observations',fixture);
  vm.runInContext(modelSource,fixture);
  return fixture;
}
const delayed=approachContext([
  observation, {...observation,period:'pm',secondsPerVehicle:90},
  {...observation,period:'pm',from:'d',to:'s',secondsPerVehicle:0},
  {...observation,catalog:'kl',secondsPerVehicle:200}
]);
vm.runInContext(`(() => {
  const spec={segment:'main',change:'closure',period:'night',tripCount:500};
  const run=simulate(spec);
  const near=(a,b)=>assert(Math.abs(a-b)<1e-7, a+' should equal '+b);
  near(run.base.minutes/500,1.65);
  near(run.after.minutes/500,2.3);
  near(run.affectedDrivers.completedTrips,500);
  near(run.affectedDrivers.meanChangeSeconds,39);
  near(run.baselineTraffic.speedKph,30/1.65);
  near(run.baselineTraffic.freeFlowSpeedKph,30);
  near(run.baselineTraffic.maxVolumeCapacity,1);
  assert.equal(run.baselineTraffic.observedApproaches,1);
  const bypassClosure=simulate({...spec,segment:'bypass'});
  near(bypassClosure.after.minutes/500,1.65);

  const pm=simulate({...spec,period:'pm'});
  near(pm.base.volumes.sd,0);
  near(pm.base.minutes/500,2.3);
  near(pm.affectedDrivers.completedTrips,0);
  assert.equal(pm.baselineTraffic.observedApproaches,2);
  assert.equal(pm.baselineTraffic.maxVolumeCapacity,0);
  assert.equal(pm.baselineTraffic.speedKph,null);
  assert.equal(pm.baselineTraffic.freeFlowSpeedKph,null);
  near(simulate(spec).base.minutes/500,1.65);
  assert(!graph(spec).some(a=>a.id==='sd'));

  const arcs=graph(null,undefined,undefined,'night');
  const [forward,backward]=arcs;
  near(forward.free,1);
  near(forward.controlDelayMinutes,0.5);
  assert.equal(backward.controlDelayObservation,null);
  near(arcTravelMinutes(backward,0),1);
  near(arcTravelMinutes(forward,1000),3.9);
  const origins=['s'],destinations=['u','d'];
  assert.deepEqual(demand('night',arcs,500,nodeIndex,origins,destinations),
    demand('night',graph(),500,nodeIndex,origins,destinations));

  const split=simulate({...spec,tripCount:1000});
  assert(split.base.volumes.sd>500 && split.base.volumes.sd<1000);
  const atFlow=arcs.map((arc,i)=>arcTravelMinutes(arc,split.base.flow[i]));
  near(atFlow[0],atFlow[2]+atFlow[3]);
  near(split.base.minutes/1000,atFlow[0]);
})()`,delayed);
const cityApproach=approachContext([observation,{...observation,catalog:'kl',secondsPerVehicle:120}],'kl');
assert.equal(vm.runInContext("graph(null,undefined,undefined,'night')[0].controlDelayMinutes",cityApproach),2);
for (const bad of [
  null, {...observation,linkId:'missing'}, {...observation,to:'u'}, {...observation,linkId:'su',from:'u',to:'s'},
  {...observation,catalog:'other'}, {...observation,period:'lunch'}, {...observation,period:['night']}, {...observation,source:'  '},
  {...observation,observedWindow:''}, {...observation,secondsPerVehicle:-1},
  {...observation,secondsPerVehicle:null}, {...observation,secondsPerVehicle:'30'}, {...observation,secondsPerVehicle:Infinity}
]) assert.throws(()=>approachContext([bad]),/control delay/i);
assert.throws(()=>approachContext([observation,observation]),/duplicate.*control delay/i);
assert.throws(()=>approachContext({}),/control delay/i);
// Two equal two-minute routes each carry half the baseline demand. The closure
// removes two consecutive links on the first route, both used by the same trips.
const corridor = vm.createContext({
  NETWORK: {
    catalog: {corridor:['Corridor'], last:['Last link'], empty:['Unused link']},
    targets: {corridor:['su','ud'],last:['ud','sd'],empty:['unused']},
    zones:['s'],destinations:['d'],busEligible:[],
    links: [['su','s','u',500],['ud','u','d',500],['sd','s','d',1000],['unused','u','x',50]]
      .map(([id,a,b,meters])=>({id,a,b,meters,oneway:true,taggedSpeed:30,roadClass:'default'}))
  },assert
});
for(const file of ['model-parameters.js','model.js','reporter.js']){
  vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),corridor,{filename:file});
}
vm.runInContext(`(() => {
  const spec = {segment:'corridor',period:'night',tripCount:1000,change:'closure'};
  const run = simulate(spec);
  assert.ok(run.affectedDrivers, 'Closures must report delay for their baseline road users');
  assert(Math.abs(run.affectedDrivers.completedTrips-500) < 0.001);
  assert(Math.abs(run.affectedDrivers.meanChangeSeconds-270) < 0.001);
  assert(Math.abs(run.affectedDrivers.p90ChangeSeconds-270) < 0.001);
  assert.equal(run.affectedDrivers.unreachableTrips,0);
  const lost = simulate({...spec,segment:'last'});
  assert.equal(lost.affectedDrivers.completedTrips,0);
  assert.equal(lost.affectedDrivers.meanChangeSeconds,null);
  assert.equal(lost.affectedDrivers.p90ChangeSeconds,null);
  assert(Math.abs(lost.affectedDrivers.unreachableTrips-1000) < 0.001);
  const unused = simulate({...spec,segment:'empty'});
  assert.equal(unused.affectedDrivers.completedTrips,0);
  assert.equal(unused.affectedDrivers.unreachableTrips,0);
  assert.equal(unused.affectedDrivers.meanChangeSeconds,null);
  const noChange = simulate({...spec,change:'speed',value:50});
  assert.equal(noChange.affectedDrivers.completedTrips,0);
  assert.equal(noChange.affectedDrivers.meanChangeSeconds,null);
  const evidence = briefingEvidence(run);
  assert(evidence.affected_drivers.includes('90%'));
  // The delayed tail uses fractional trip weights. Trips with no route are counted separately.
  const destinations = ['d1','d2','d3','lost'];
  const weights = [8.8,1,0.2,90];
  const paired = affectedDriverDelay(
    destinations.map((d,i)=>({o:'s',d,trips:weights[i]})),
    destinations.map(()=>({u:0})), new Map(['s',...destinations].map((n,i)=>[n,i])),
    [1,1,1,1], {minutes:[1,1,1,1],steps:[],initialTrees:new Map([[0,[-1,0,1,2,3]]])},
    {minutes:[2,4,11,Infinity]}
  );
  assert.equal(paired.p90ChangeSeconds,180);
  assert.equal(paired.unreachableTrips,90);
  const conditions = briefingEvidence({...run, baselineTraffic: {
    speedKph:49.999, freeFlowSpeedKph:50, maxVolumeCapacity:0.071, observedApproaches:0
  }}).baseline_conditions;
  assert(conditions && conditions.includes('50 km/h'), 'Result must show modeled baseline road speed');
  assert.match(conditions,/7%/);
  assert.match(conditions,/no measured junction waits/i);
  assert.match(conditions,/queue/i);
  assert.match(briefingEvidence({...run, baselineTraffic: {
    speedKph:null, freeFlowSpeedKph:null, maxVolumeCapacity:0, observedApproaches:2
  }}).baseline_conditions,/2 directed approaches/);
  assert(orderedFindings({baseline_conditions:conditions}).includes('baseline_conditions'));
  for(const briefing of [{}, {headline:'Travel time increases slightly.',findings:[{evidence_id:'target'}]}]){
    const card = compactBrief({evidence:{...evidence, baseline_conditions:conditions},...briefing});
    assert(card.items.some(([label,text])=>label==='Estimate limits' && text===conditions));
    assert.match(card.headline,/real-world delay.*unverified/i);
    assert(!card.headline.includes('slightly'), 'A district-wide characterization must not headline the affected-driver result');
    assert(card.items.some(([,text])=>text===evidence.affected_drivers && text.includes('270')));
    assert(card.items.some(([,text])=>text===evidence.mean_delay));
  }
  assert.match(briefingEvidence(lost).affected_drivers,/loses its route/);
  assert.match(briefingEvidence(unused).affected_drivers,/No modeled baseline trips/);
  assert(!briefingEvidence({...run,after:{...run.after,gap:1}}).affected_drivers);
})()`, corridor);
const checks=vm.runInContext(`(()=>{
  const cases=PRACTICE_CASES.filter(t=>t.spec), snapshots={};
  const streetIds=Object.keys(SEGMENTS).filter(k=>k.startsWith('street:'));
  assert.equal(streetIds.length,NETWORK.meta.namedStreets);
  assert(streetIds.length>100);
  assert.throws(()=>simulate({segment:'unmapped',change:'closure',period:'am'}));
  const byId=new Map(NETWORK.links.map(l=>[l.id,l]));
  for(const id of streetIds)for(const linkId of NETWORK.targets[id]){
    const link=byId.get(linkId);assert(link.inScope);assert.equal(link.name,SEGMENTS[id][0]);
  }
  for(const t of cases){
    if(!t.agent)assert.deepEqual(offlinePlan(t.question,{streetIds}).spec,t.spec,'Question must dispatch the intended edit: '+t.title);
    const r=simulate(t.spec);
    const ids=new Set(r.targetIds),target=r.links.filter(l=>ids.has(l.id));
    assert(target.length>0 && target.length===ids.size);
    if(t.spec.segments)for(const k of t.spec.segments)for(const id of NETWORK.targets[k])assert(ids.has(id));
    for(const output of [r.base,r.after]){
      assert(Number.isFinite(output.minutes)&&Number.isFinite(output.km)&&output.minutes>=0&&output.km>=0);
      assert(Number.isFinite(output.gap)&&output.gap>=0);
      assert(Math.abs(output.servedTrips+output.unservedTrips-r.trips)<1e-5);
    }
    assert(r.links.every(l=>l.before>=0&&l.after>=0&&Math.abs(l.delta-(l.after-l.before))<1e-5));
    if(t.spec.change==='closure')assert(target.every(l=>l.after===0));
    if(t.spec.change==='baseline')assert(r.links.every(l=>l.delta===0));
    const check={trips:r.trips,links:ids.size,before:Math.round(Math.max(...target.map(l=>l.before))),after:Math.round(Math.max(...target.map(l=>l.after))),
      unserved:+r.after.unservedTrips.toFixed(2),beforeHours:+(r.base.minutes/60).toFixed(2),afterHours:+(r.after.minutes/60).toFixed(2)};
    const peakBefore=Math.max(...target.map(l=>l.before)),peakAfter=Math.max(...target.map(l=>l.after));
    check.peakBefore=+peakBefore.toFixed(2);
    check.peakAfter=+peakAfter.toFixed(2);
    check.maxFlowShift=+Math.max(...r.links.map(link=>Math.abs(link.delta))).toFixed(2);
    check.timeChangeSeconds=+((r.after.minutes-r.base.minutes)*60).toFixed(2);
    console.log(t.title,JSON.stringify(check),'gap',r.after.gap.toExponential(2));
    snapshots[t.title]=check;
  }
  assert(snapshots['Speed management'].afterHours - snapshots['Speed management'].beforeHours > 3);
  assert(snapshots['Severe roadworks'].maxFlowShift > 25);
  assert(snapshots['Two-road event'].unserved > 0 && snapshots['Two-road event'].maxFlowShift > 100);
  assert.equal(snapshots['Light roadworks'].maxFlowShift,0);
  assert(snapshots['Light roadworks'].timeChangeSeconds>0 && snapshots['Light roadworks'].timeChangeSeconds<1);
  assert.throws(()=>simulate({segment:streetIds[0],period:'weekend',change:'capacity',value:100}));
  assert.throws(()=>selectedLinks({segment:streetIds[0],linkIds:['out-of-scope']}));
  const first=NETWORK.links.find(l=>l.inScope && l.oneway && l.taggedLanes>=2);
  const normal=linkParameters(first,'forward');
  assert.equal(linkParameters(first,'forward','bus').lanes,normal.lanes-1);
  assert.equal(linkParameters(first,'forward','capacity',25).capacity,normal.capacity*.75);
  assert.equal(linkParameters(first,'forward','speed',10).speed,Math.min(10,normal.speed));
  const ambiguous=offlinePlan('Could we use Jalan Alor for a marathon on Saturday midday?',{streetIds});
  assert(ambiguous.clarification);
  // Each original block retains both endpoints while a raw segment ID stays a single district link.
  const originalBlocks = [
    ['182295691-0','1926374290','4058166354',4],
    ['157333159-0','1695442664','13687647539',9],
    ['472212637-0','1657066287','1657066288',1],
    ['472069764-0','1926374305','1926374270',1],
    ['138210740-0','1515083335','7212008909',2],
  ];
  for (const [raw,start,end,count] of originalBlocks) {
    assert.deepEqual(selectedLinks({segment:raw}),[raw]);
    const ids = selectedLinks({segment:'block:'+raw});
    assert.equal(ids.length,count);
    let cursor=start;
    for (const id of ids) {
      const link=byId.get(id);
      assert(link.inScope && link.way===raw.split('-')[0]);
      assert.equal(link.a,cursor);
      cursor=link.b;
    }
    assert.equal(cursor,end);
  }

  // Compare net outgoing flow at every junction with the OD demand that can reach a destination.
  function checkConservation(arcs,output,od){
    assert(output.minutes>0 && output.km>0 && output.gap<=GAP);
    assert.equal(arcs.length,output.flow.length);
    const net=new Float64Array(nodeIndex.size);
    const adj=Array.from({length:nodeIndex.size},()=>[]);
    arcs.forEach(({u,v},i)=>{
      assert(output.flow[i]>=0);
      net[u]+=output.flow[i];net[v]-=output.flow[i];adj[u].push(v);
    });
    let lastOrigin=null, reachable, unserved=0;
    for(const row of od){
      const origin=nodeIndex.get(row.o), destination=nodeIndex.get(row.d);
      if(output.unservedTrips>0 && origin!==lastOrigin){
        lastOrigin=origin;
        reachable=new Set([origin]);
        for(const u of reachable)for(const v of adj[u])reachable.add(v);
      }
      if(reachable && !reachable.has(destination)){
        unserved+=row.trips;
      }else{
        net[origin]-=row.trips;net[destination]+=row.trips;
      }
    }
    assert(Math.abs(unserved-output.unservedTrips)<1e-7);
    assert(net.every(v=>Math.abs(v)<1e-7),'Flow must balance at every junction');
  }

  const ordinaryGraph=graph();
  let blockCases=0;
  for(const period of Object.keys(PERIODS)){
    const od=demand(period,ordinaryGraph);
    assert(Math.abs(od.reduce((sum,row)=>sum+row.trips,0)-PERIODS[period][1])<1e-7);
    const baseRun=simulate({segment:'block:182295691-0',change:'baseline',period});
    checkConservation(ordinaryGraph,baseRun.base,od);
    for(const [raw] of originalBlocks)for(const change of ['closure','capacity','speed','bus']){
      const spec={segment:'block:'+raw,period,change};
      if(change==='bus'&&raw!=='472212637-0'){assert.throws(()=>simulate(spec));continue}
      const run=simulate(spec);
      checkConservation(graph(spec),run.after,od);
      if(change==='closure')assert(run.targetIds.every(id=>!run.after.volumes[id]));
      blockCases++;
    }
  }
  assert.equal(blockCases,Object.keys(PERIODS).length*(originalBlocks.length*3+1));
  console.log('Verified arc flows and junction conservation for '+blockCases+' block scenarios.');

  const spec={segment:'street:Jalan Imbi',change:'speed',value:15,period:'pm'};
  const primary=simulate(spec);
  const earlier=simulate({...spec,tripCount:1800});
  const earlierBaseline=simulate({...spec,change:'baseline',value:undefined,tripCount:1800});
  assert.equal(earlier.trips,1800);
  assert.equal(primary.trips,3200);
  assert.deepEqual(earlier.base,earlierBaseline.after);
  assert.notEqual(primary.base.minutes,earlier.base.minutes);
  assert.equal(simulate(spec).base.minutes,primary.base.minutes);
  const earlierOd=demand(spec.period,ordinaryGraph,1800);
  assert(Math.abs(earlierOd.reduce((sum,row)=>sum+row.trips,0)-1800)<1e-7);
  checkConservation(ordinaryGraph,earlier.base,earlierOd);
  const alternative={run:earlier,label:'Earlier start',earlier:true};
  const brief=briefingEvidence(primary,alternative);
  assert.match(brief.target,/52 segments/);
  assert(brief.recommendation);
  assert.match(brief.alternative_scope,/1,800 trips/);
  assert(!orderedFindings(brief,['invented']).includes('invented'));
  assert.equal(orderedFindings(brief,['comparison','comparison'])[0],'comparison');
  assert.deepEqual(Object.keys(briefingEvidence({...primary,after:{...primary.after,gap:1}})),['solver']);
  assert.throws(()=>simulate({...spec,tripCount:0}),/positive whole number/);
  assert.throws(()=>simulate({...spec,tripCount:1.5}),/positive whole number/);
  const closure=simulate({...spec,change:'closure',value:undefined});
  assert(Math.abs(closure.baselineTraffic.speedKph-50)<0.001);
  assert(Math.abs(closure.baselineTraffic.freeFlowSpeedKph-50)<0.001);
  assert(Math.abs(closure.baselineTraffic.maxVolumeCapacity-0.0708)<0.0001);
  assert.equal(closure.baselineTraffic.observedApproaches,0);
  assert(closure.after.unservedTrips>0);
  const affected=closure.affectedDrivers;
  assert(Math.abs(affected.meanChangeSeconds-59.28)<0.1);
  assert(Math.abs(affected.completedTrips-311)<1);
  assert(Math.abs(affected.unreachableTrips-23.6)<0.1);
  const atNight=simulate({...closure.spec,period:'night'});
  assert(Math.abs(atNight.affectedDrivers.meanChangeSeconds-61.90)<0.1);
  assert(Math.abs(atNight.affectedDrivers.completedTrips-127)<1);
  assert(Math.abs(atNight.affectedDrivers.unreachableTrips-10.4)<0.1);
  const accessBrief=briefingEvidence(closure,alternative);
  assert(!accessBrief.recommendation);
  assert.match(accessBrief.accessibility,/lose a connected route/);
  const meanChange=(closure.after.minutes/closure.after.servedTrips-closure.base.minutes/closure.base.servedTrips)*60;
  assert(accessBrief.travel_time.includes(Math.abs(meanChange).toFixed(2)+' seconds per completed trip'));
  assert(orderedFindings(accessBrief,['target']).includes('accessibility'));
  const alternateLoss=briefingEvidence(primary,{run:closure,label:'Full closure',earlier:false});
  assert(!alternateLoss.recommendation);
  assert(orderedFindings(alternateLoss).includes('alternative_accessibility'));
  assert(alternateLoss.alternative_accessibility.includes(closure.after.unservedTrips.toFixed(2)));
  const baselineBrief=briefingEvidence(earlierBaseline);
  assert(baselineBrief.target && !baselineBrief.comparison && !baselineBrief.receiving_road);
  const baselineComparison=briefingEvidence(earlierBaseline,{run:closure,label:'Full closure',earlier:true});
  assert(baselineComparison.comparison && baselineComparison.alternative_scope);
  assert(!baselineComparison.recommendation && baselineComparison.alternative_accessibility);
  const smallRun=simulate({segment:'block:182295691-0',change:'closure',period:'weekend'});
  const smallBrief=briefingEvidence(smallRun);
  assert.match(smallBrief.target,/from 0[.]\\d+ to 0 vehicles/);
  console.log('Verified served-trip evidence, mandatory access warnings and earlier-hour baselines.');
  return snapshots;
})()`,context);
const plain=JSON.parse(JSON.stringify(checks));
if(process.argv.includes('--record')){
  const dest=path.join(root,'examples.js');
  const text=fs.readFileSync(dest,'utf8');
  fs.writeFileSync(dest,text.replace(/^const EXPECTED_RUNS = .*;$/m,'const EXPECTED_RUNS = '+JSON.stringify(plain)+';'));
}else{
  const expected=JSON.parse(vm.runInContext('JSON.stringify(EXPECTED_RUNS)',context));
  assert.deepEqual(plain,expected,'Reference values must match the in-app test cards');
}
console.log('Validated the district catalogue, example outcomes and trip accounting.');
