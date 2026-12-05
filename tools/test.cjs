// Validate the visible examples using the same offline model and real road catalogue.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const path=require('node:path');
const fs=require('node:fs');
const root=path.resolve(__dirname,'..'), context=vm.createContext({console,assert});
for(const file of ['network.js','model-parameters.js','model.js','planning.js','examples.js']){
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
  const eventQuestion='Could we use Jalan Alor for a marathon on Saturday midday?';
  const ask=question=>offlinePlan(question,{streetIds});
  const clarify=(question,review,reply)=>question+'\\nReviewer: '+review+'\\nPlanner: '+reply;
  const prompt=ask(eventQuestion).clarification;
  assert(prompt);
  assert(ask(eventQuestion.replace('marathon','half-marathon')).clarification);
  assert(ask(eventQuestion+' The runners average 12 km/h and 50% are visitors.').clarification);
  assert(ask(clarify(eventQuestion,'Should we close the road?\\nOr cut capacity by 50%?', 'Yes')).clarification);
  assert(ask(clarify(eventQuestion,prompt,'No full road closure.')).clarification);
  assert(ask(clarify(eventQuestion,prompt,'Close one lane.')).clarification);
  assert.equal(ask(clarify(eventQuestion,prompt,'Close the whole road to cars.')).spec.change,'closure');
  const capacityCase=clarify(eventQuestion,prompt,'50 percent capacity');
  assert.deepEqual(ask(capacityCase).spec,{segment:'street:Jalan Alor',period:'weekend',change:'capacity',value:50});
  const ambiguousCapacity=clarify(eventQuestion,prompt,'30 percent capacity');
  const amountPrompt=ask(ambiguousCapacity).clarification;
  assert(amountPrompt);
  assert.equal(ask(clarify(ambiguousCapacity,amountPrompt,'30%')).spec.value,30);
  assert.equal(ask(clarify(ambiguousCapacity,amountPrompt,'To 30%')).spec.value,70);
  assert.equal(ask(clarify(eventQuestion,prompt,'Halve car capacity.')).spec.value,50);
  assert(ask(clarify(eventQuestion,prompt,'50% of runners arrive early. Reduce car capacity.')).clarification);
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
