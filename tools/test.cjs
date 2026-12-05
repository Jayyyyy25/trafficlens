// Validate the visible examples using the same offline model and real road catalogue.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const path=require('node:path');
const fs=require('node:fs');
const root=path.resolve(__dirname,'..'), context=vm.createContext({console,assert});
for(const file of ['network.js','model-parameters.js','model.js','reporter.js','planning.js','examples.js']){
  vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
}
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
  assert(closure.after.unservedTrips>0);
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
