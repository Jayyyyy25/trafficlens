// Run the browser solver unchanged in an isolated Node context.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const context = vm.createContext({assert,console});
for(const name of ['network.js','model.js','reporter.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',name),'utf8'),context);
vm.runInContext(`
let runs=0,maxGap=0;
for(const period of Object.keys(PERIODS)){
  const od=demand(period,graph());
  assert(Math.abs(od.reduce((s,r)=>s+r.trips,0)-PERIODS[period][1])<1e-8);
  for(const segment of Object.keys(SEGMENTS))for(const change of Object.keys(CHANGES)){
    const spec={segment,period,change};
    if(change==='bus'&&segment!=='472212637-0'){assert.throws(()=>simulate(spec));continue}
    const r=simulate(spec);
    for(const [arcs,out] of [[graph(),r.base],[graph(spec),r.after]]){
      assert(out.minutes>0&&out.km>0&&out.gap<=GAP);
      maxGap=Math.max(out.gap,maxGap);
      const net={};
      function add(k,v){net[k]=(net[k]||0)+v}
      arcs.forEach((a,i)=>{assert(out.flow[i]>=0);add(a.from,out.flow[i]);add(a.to,-out.flow[i])});
      od.forEach(row=>{add(row.o,-row.trips);add(row.d,row.trips)});
      assert(Object.values(net).every(v=>Math.abs(v)<1e-7));
    }
    if(change==='closure')assert.equal(r.links.find(l=>l.id===segment).after,0);
    runs++;
  }
}
console.log(runs+' scenarios passed; worst relative gap '+maxGap.toExponential(3));
const input={segment:"182295691-0",change:"closure",period:"weekend"};
const primary=simulate(input);
const earlier=simulate({...input,tripCount:1800});
const brief=briefingEvidence(primary,{run:earlier,label:"Earlier start",earlier:true});
assert.equal(earlier.trips,1800);
assert.equal(primary.trips,2400);
assert(brief.target.includes("375 to 0 vehicles/hour"));
assert.match(brief.travel_time,/47.19 to 52.07 vehicle-hours/);
assert(brief.comparison.includes("+7.31 to +3.44 seconds per trip"));
assert.match(brief.alternative_scope,/1,800 trips/);
assert(!orderedFindings(brief,["invented","comparison","comparison"]).includes("invented"));
assert.equal(orderedFindings(brief,["comparison"])[0],"comparison");
assert.deepEqual(Object.keys(briefingEvidence({...primary,after:{...primary.after,gap:1}})),["solver"]);
assert.throws(()=>simulate({...input,tripCount:0}),/positive whole number/);
console.log("Reporter evidence and earlier-hour comparison passed");
`,context);
