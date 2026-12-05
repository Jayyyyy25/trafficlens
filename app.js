'use strict';
const $=id=>document.getElementById(id);
const fmt=(n,d=0)=>n.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const signed=(n,d=0)=>(n>=0?'+':'−')+fmt(Math.abs(n),d);
const SOURCE='https://api.openstreetmap.org/api/0.6/map?bbox=101.7060,3.1433,101.7120,3.1494';
const METHOD='https://www.aequilibrae.com/docs/python/v1.5.2/traffic_assignment/traffic_assignment_insights.html';
for(const [id,items] of [['segment',SEGMENTS],['change',CHANGES],['period',PERIODS]]){
  for(const [key,value] of Object.entries(items))$(id).add(new Option(Array.isArray(value)?value[0]:value,key));
}
const readSpec=()=>Object.fromEntries(['segment','change','period'].map(k=>[k,$(k).value]));
let result,layer='Impact',zoom=1,pan=[0,0],drag=null,sourceQuestion='';
function sync(){
  $('bounds').textContent=SEGMENTS[$('segment').value][1];
  const option=$('change').querySelector('[value="bus"]');
  option.disabled=$('segment').value!=='472212637-0';
  if(option.disabled&&$('change').value==='bus')$('change').value='capacity';
  $('runstatus').textContent=result&&JSON.stringify(readSpec())!==JSON.stringify(result.spec)?'Changes ready to simulate.':'';
}
for(const key of ['segment','period','change'])$(key).onchange=()=>{$('feedback').textContent='';sync()};
function localIntent(text){
  const q=text.toLowerCase();
  const matches=Object.keys(SEGMENTS).filter(k=>new RegExp('\\b'+SEGMENTS[k][0].toLowerCase()+'\\b').test(q));
  const changes=Object.entries({closure:/exclusively for (?:marathon )?runners|no cars|all cars diverted|full closure|\b(clos(e|ure|ing|ed)|pedestrianis\w*|pedestrianiz\w*|shut|shutting)\b/,bus:/bus lane/,capacity:/half|halv\w*|50\s*%/,speed:/20\s*(?:km\/h|kph|kmh)/}).filter(([,r])=>r.test(q));
  const periods=Object.entries({weekend:/weekend|saturday|sunday/,am:/morning|am peak/,pm:/evening|pm peak/,offpeak:/off.?peak/}).filter(([,r])=>r.test(q));
  if(matches.length!==1||changes.length!==1||periods.length!==1||/\b(except|don't|not|instead|only eastbound|only westbound|northbound|southbound)\b/.test(q))
    throw Error(!matches.length?'Which listed street should I model?':!changes.length?'How will car access change on that block? For example, no cars or half capacity.':!periods.length?'Which demand period should I use?':'Please restate one unambiguous scenario in the planning question.');
  if(/\b(between|from)\b/.test(q)&&!(SEGMENTS[matches[0]][1].toLowerCase().split(" – ").every(name=>q.includes(name))))throw Error('Please confirm the exact street limits using the segment selector.');
  return {segment:matches[0],change:changes[0][0],period:periods[0][0]};
}
let conversation='';
let ai=false;
function clearFollowup(){
  conversation='';
  $('followup').hidden=true;
  $('answer').value='';
  $('interpret').textContent='Analyze question →';
}
$('question').oninput=()=>{clearFollowup();$('feedback').textContent=''};
let modeReady=Promise.resolve();
if(location.protocol.startsWith('http')){
  modeReady=fetch('/api/status').then(r=>r.json()).then(s=>{
    ai=s.ai===true;
    $('mode').textContent=ai?'OpenAI · Intent → Network review → Simulation':'Offline · Rule-based interpreter';
  }).catch(()=>{});
}
$('interpret').onclick=async()=>{
  const original=$('question').value.trim(),answer=$('answer').value.trim();
  if(!original || (conversation&&!answer)){
    $('feedback').textContent=conversation?'Enter your clarification first.':'Enter a planning question first.';return;
  }
  const q=conversation?conversation+'\nPlanner: '+answer:original;
  if(q.length>4000){$('feedback').textContent='Start a new question summarizing the intended scenario.';return}
  const controls=['interpret','question','answer','run','segment','change','period'].map($);
  controls.forEach(el=>el.disabled=true);
  document.querySelectorAll('#examples button').forEach(el=>el.disabled=true);
  try{
    await modeReady;
    $('feedback').textContent=ai?'Reviewing intent and running the model when the scenario is clear…':'Checking local scenario…';
    let outcome;
    if(ai){
      const response=await fetch('/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q})});
      if(!response.ok)throw Error('Analysis could not finish. Retry or use manual controls.');
      outcome=await response.json();
    }else{
      try{outcome={result:simulate(localIntent(q.replace(/^Reviewer:.*$/gm,'')))}}catch(e){outcome={clarification:e.message}}
    }
    if(outcome.clarification){
      conversation=q+'\nReviewer: '+outcome.clarification;
      $('followup').hidden=false;$('answer').value='';$('interpret').textContent='Submit clarification →';
      $('feedback').textContent=outcome.clarification+' The map still shows the previous scenario.';
    }else{
      applyResult(outcome.result,q);
      clearFollowup();
      $('feedback').textContent='Analysis complete. The map and briefing show this scenario.';
    }
  }catch(e){$('feedback').textContent=e.message}
  finally{controls.forEach(el=>el.disabled=false);sync();document.querySelectorAll('#examples button').forEach(el=>el.disabled=false);if(!$('followup').hidden)$('answer').focus()}
};
const NS='http://www.w3.org/2000/svg';
function shape(tag,attrs,parent,content){
  const el=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  if(content!==undefined)el.textContent=content;parent.append(el);return el;
}
const xy=([lon,lat])=>[390+(lon-101.7089)*111020*.54,205-(lat-3.1466)*111195*.54];
const points=l=>l.points.map(p=>xy(p).join(',')).join(' ');
function label(group,x,y,text,size,color,angle=0){
  return shape('text',{x,y,transform:'rotate('+angle+' '+x+' '+y+')','text-anchor':'middle','font-family':'ui-monospace,monospace','font-weight':600,'font-size':size,fill:color,stroke:'#182e37','stroke-width':3,'paint-order':'stroke','pointer-events':'none'},group,text);
}
function drawMap(){
  const svg=$('map');svg.replaceChildren();$('maptip').textContent='';
  const g=shape('g',{transform:'translate('+(390+pan[0])+' '+(205+pan[1])+') scale('+zoom+') translate(-390 -205)'},svg);
  for(const feature of NETWORK.context){
    const area=['building','landuse','leisure'].includes(feature.kind);
    shape(area?'polygon':'polyline',{points:points(feature),fill:area?(feature.kind==='leisure'?'#28473f':'#29414a'):'none',stroke:area?'#385058':'#3b5359','stroke-width':area?1:2},g);
  }
  const target=result.spec.segment, den=Math.max(1,...result.links.map(l=>Math.abs(l.delta)));
  const volMax=Math.max(1,...result.links.map(l=>Math.max(l.before,l.after)));
  const ordered=[...result.links].sort((a,b)=>Math.abs(a.delta)-Math.abs(b.delta));
  for(const l of ordered){
    const value=layer==='Impact'?l.delta:layer==='Baseline'?l.before:l.after;
    const mag=layer==='Impact'?Math.abs(value)/den:value/volMax;
    const color=layer==='Impact'?(Math.abs(value)<.5?'#52676f':value>0?'#f18f78':'#62d4ae'):(value<.5?'#52676f':'#6fcadb');
    const w=3+Math.sqrt(mag)*6;
    shape('polyline',{points:points(l),fill:'none',stroke:'#0d242d','stroke-width':w+3,'stroke-linejoin':'round'},g);
    shape('polyline',{points:points(l),fill:'none',stroke:color,'stroke-width':w,'stroke-linejoin':'round'},g);
    if(l.id===target)shape('polyline',{points:points(l),fill:'none',stroke:'#ffe7a0','stroke-width':2,'stroke-dasharray':'6 5'},g);
    const hit=shape('polyline',{points:points(l),fill:'none',stroke:'transparent','stroke-width':14},g);
    const info=l.name+' · '+fmt(l.before)+' → '+fmt(l.after)+' veh/h';
    shape('title',{},hit,info);
    hit.onpointerenter=hit.onclick=()=>$('maptip').textContent=info;
    hit.onpointerleave=()=>$('maptip').textContent='';
  }
  for(const id of Object.keys(SEGMENTS)){
    const l=result.links.find(x=>x.id===id),a=xy(l.points[0]),b=xy(l.points.at(-1));
    let angle=Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI;if(angle>90)angle-=180;if(angle< -90)angle+=180;
    label(g,(a[0]+b[0])/2,(a[1]+b[1])/2-8,l.name,9.5,'#d1dedc',angle);
  }
  const l=result.links.find(x=>x.id===target),p=xy(l.points[0]);
  shape('circle',{cx:p[0],cy:p[1],r:7,fill:'#ffe9a4',stroke:'#21363d','stroke-width':3},g);
  $('legend').innerHTML=layer==='Impact'?'<i style="background:#f18f78"></i>Busier <i style="background:#62d4ae"></i>Quieter <i style="background:#ffe7a0"></i>Intervention':'<i style="background:#6fcadb"></i>Width ∝ √volume &nbsp; <i style="background:#ffe7a0"></i>Intervention';
}
for(const btn of document.querySelectorAll('[data-layer]'))btn.onclick=()=>{layer=btn.dataset.layer;document.querySelectorAll('[data-layer]').forEach(b=>b.setAttribute('aria-pressed',b===btn));drawMap()};
$('plus').onclick=()=>{zoom=Math.min(4,zoom*1.3);drawMap()};$('minus').onclick=()=>{zoom=Math.max(.45,zoom/1.3);drawMap()};$('reset').onclick=()=>{zoom=1;pan=[0,0];drawMap()};
function svgPoint(e){return new DOMPoint(e.clientX,e.clientY).matrixTransform($('map').getScreenCTM().inverse())}
$('map').onpointerdown=e=>{drag=svgPoint(e);$('map').setPointerCapture(e.pointerId)};
$('map').onpointermove=e=>{if(drag){const p=svgPoint(e);pan=[pan[0]+p.x-drag.x,pan[1]+p.y-drag.y];drag=p;drawMap()}};
$('map').onlostpointercapture=()=>drag=null;
function limits(l){
  const cross=n=>[...new Set(result.links.filter(o=>o.name!==l.name&&(o.a===n||o.b===n)).map(o=>o.name.replace('Street','St')))].join('/');
  return [cross(l.a)||'Extract boundary',cross(l.b)||'Extract boundary'].join(' – ');
}
let report='';
function render(){
  const {spec,base,after,links,trips}=result,street=SEGMENTS[spec.segment];
  const title=street[0]+' · '+CHANGES[spec.change].toLowerCase();
  $('title').textContent=title;$('subtitle').textContent=street[1]+'  /  '+PERIODS[spec.period][0]+'  /  One modelled hour  /  Synthetic demand';
  const converged=Math.max(base.gap,after.gap)<=GAP;
  $('convergence').textContent=converged?'● Model converged':'● Iteration limit reached';
  const metrics=[['Mean car trip',after.minutes/trips*60,base.minutes/trips*60,'sec',1],['Total travel time',after.minutes/60,base.minutes/60,'veh·h',2],['Distance travelled',after.km,base.km,'veh·km',1]];
  $('metrics').innerHTML=metrics.map(([name,a,b,unit,d])=>'<div><div class="metricname">'+name+'</div><div class="metricval">'+fmt(a,d)+' <span>'+unit+'</span></div><small>'+signed((a/b-1)*100,1)+'% vs baseline · '+fmt(b,d)+' '+unit+'</small></div>').join('');
  const ranked=[...links].sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).filter(l=>Math.abs(l.delta)>=.5).slice(0,5);
  $('rows').replaceChildren();
  for(const l of ranked){
    const row=$('rows').insertRow(),cell=row.insertCell();cell.append(document.createTextNode(l.name));const sub=document.createElement('small');sub.textContent=limits(l);cell.append(sub);
    for(const value of [l.before,l.after])row.insertCell().textContent=fmt(value);
    const d=row.insertCell();d.textContent=signed(l.delta);d.className=l.delta>0?'gain':'loss';
  }
  if(!ranked.length)$('rows').insertRow().insertCell().textContent='All segment changes are below 0.5 veh/h.';
  const top=[...links].sort((a,b)=>b.delta-a.delta)[0];
  const brief='With '+fmt(trips)+' synthetic car trips held fixed, the change '+(after.minutes>=base.minutes?'adds ':'saves ')+fmt(Math.abs(after.minutes-base.minutes)/trips*60,2)+' seconds per trip on average. '+(top.delta>=.5?top.name+' ('+limits(top)+') sees the largest increase, about '+fmt(top.delta)+' additional vehicles per hour.':'No segment gains as much as one vehicle per hour after rounding to the nearest vehicle.')+' These estimates cover travel within the extract. Through traffic, time-specific access rules, mode shifts, transit benefits and junction queues are outside the model.';
  $('brief').textContent=brief;
  const target=links.find(l=>l.id===spec.segment);
  const audit=['Target OSM way '+target.way+' / segment '+target.id,'Direction: '+(target.oneway?'one-way':'both directions'),'Edit: '+CHANGES[spec.change]+' on '+fmt(target.meters,1)+' m','Lane input: '+(target.taggedLanes?target.taggedLanes+' tagged lanes':'1 assumed lane per direction'),'Demand: '+fmt(trips)+' trips across 12 synthetic zones','Gravity weights: exp(−0.35 × free-flow minutes)','Capacity: 500 veh/h/lane local; 850 secondary','Free-flow speed: 30 km/h local; 45 secondary','Congestion: BPR α=0.15, β=4','Solver: Frank–Wolfe, target gap '+GAP+', cap '+LIMIT,'Baseline: '+base.iter+' iterations, gap '+base.gap.toExponential(3),'Scenario: '+after.iter+' iterations, gap '+after.gap.toExponential(3),'Convergence measures numerical fit, not forecast accuracy.'].join('\n');
  $('audit').textContent=audit;
  report=['# TrafficLens | '+title,sourceQuestion?'Planning question: '+sourceQuestion:'Configured scenario', $('subtitle').textContent,'## Results',...metrics.map(([n,a,b,u,d])=>n+': '+fmt(b,d)+' → '+fmt(a,d)+' '+u),brief,'## Largest traffic shifts',...ranked.map(l=>l.name+' ('+limits(l)+'): '+fmt(l.before)+' → '+fmt(l.after)+' veh/h'),'## Model and provenance',audit,'External: © OpenStreetMap contributors (ODbL). Historical geometry, road names, directions, classes and available lane tags. Bukit Bintang, Kuala Lumpur, Malaysia. Latest extract edit December 2026.',SOURCE,'https://www.openstreetmap.org/copyright','Synthetic: all demand, zones, weights, period totals, default lanes, speeds and capacity assumptions. No observed counts or calibration.','Computed: all before/after flow, time and distance metrics.','Method reference: '+METHOD].join('\n\n');
  drawMap();
}
function applyResult(next,question){
  result=next;sourceQuestion=question;
  for(const key of ['segment','change','period'])$(key).value=result.spec[key];
  const target=result.links.find(l=>l.id===result.spec.segment);
  const a=xy(target.points[0]),b=xy(target.points.at(-1));
  zoom=1;pan=[390-(a[0]+b[0])/2,205-(a[1]+b[1])/2];render();sync();
}
$('run').onclick=()=>{
  try{applyResult(simulate(readSpec()),'');clearFollowup();$('feedback').textContent='Manual scenario applied.'}
  catch(e){$('runstatus').textContent=e.message}
};
$('export').onclick=()=>{const url=URL.createObjectURL(new Blob([report],{type:'text/markdown;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='TrafficLens-'+result.spec.segment+'-'+result.spec.change+'-'+result.spec.period+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)};
sync();result=simulate(readSpec());render();$('feedback').textContent='The map opens with a sample weekend closure on Jalan Alor.';

for(const [question,expected] of [
  ['Could we use Jalan Alor for a marathon on Saturday midday?','When asked about car access, reply “No cars on that block.”'],
  ['Convert one lane of Jalan Mesui to a bus lane in the morning peak.','Check the one-way, two-lane source tag in Model details.'],
  ['Limit Jalan Bedara to 20 km/h in the evening peak.','Compare mean trip time against the baseline.'],
  ['Close Jalan Sahabat.','Expect a request for the missing period.']
]){
  const line=document.createElement('p'),button=document.createElement('button');
  button.className='textbtn';button.textContent=question;
  button.onclick=()=>{$('question').value=question;$('question').oninput();$('question').focus()};
  line.append(button,document.createTextNode(' '+expected));$('examples').append(line);
}
