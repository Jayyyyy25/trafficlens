'use strict';
const $=id=>document.getElementById(id);
const streetIds=Object.keys(SEGMENTS).filter(id=>id.startsWith('street:')).sort((a,b)=>SEGMENTS[a][0].localeCompare(SEGMENTS[b][0]));
const blocksByName=new Map();
for(const [id,[name]] of Object.entries(SEGMENTS)){
  if(id.startsWith('street:'))continue;
  if(!blocksByName.has(name))blocksByName.set(name,[]);
  blocksByName.get(name).push(id);
}
const roadsByName=new Map(streetIds.map(id=>[streetKey(SEGMENTS[id][0]),id]));
for(const id of streetIds)$('roadnames').append(new Option(SEGMENTS[id][0]));
for(const [id,items] of [['change',CHANGES],['period',PERIODS]]){
  for(const [key,value] of Object.entries(items))$(id).add(new Option(Array.isArray(value)?value[0]:value,key));
}
let result=null,conversation='',report='',busy=false,previousChange=null;
let retainedScope=null;
function currentScope(){
  return retainedScope && $('segment').value==='@analyzed' ? retainedScope : {segment:$('segment').value};
}
function showTargets(selected,spec){
  retainedScope=null;
  $('segment').replaceChildren();
  if(!selected){$('segment').add(new Option('Choose a mapped street',''));syncControls();return}
  const name=SEGMENTS[selected][0];
  $('roadsearch').value=name;
  const whole=roadsByName.get(streetKey(name));
  if(whole)$('segment').add(new Option('Whole mapped street',whole));
  for(const id of blocksByName.get(name)||[]){
    $('segment').add(new Option(SEGMENTS[id][1]+' · '+id,id));
  }
  if(spec && (spec.linkIds?.length || spec.segments?.length>1)){
    retainedScope={segment:selected};
    for(const field of ['segments','linkIds','extent'])if(spec[field])retainedScope[field]=spec[field];
    $('segment').add(new Option('Analyzed extent · '+(spec.extent||'custom selection'),'@analyzed'),0);
    $('segment').value='@analyzed';
  }else{
    $('segment').value=selected;
  }
  syncControls();
}
function syncControls(){
  const scope=currentScope(), selected=scope.segment, change=$('change').value;
  $('bounds').textContent=scope.extent||(selected?SEGMENTS[selected][1]:'');
  const bus=$('change').querySelector('[value="bus"]');
  if(bus)bus.disabled=!selected||!busEligible(selected,scope.linkIds||(scope.segments?selectedLinks(scope):undefined));
  const numeric=change==='speed'||change==='capacity';
  $('valuewrap').hidden=!numeric;
  if(numeric){
    const speed=change==='speed';
    $('valuelabel').textContent=speed?'Speed cap (km/h)':'Car capacity reduction (%)';
    $('value').min=speed?5:1;$('value').max=speed?120:99;
    if(previousChange!==change)$('value').value=speed?20:50;
  }
  previousChange=change;
  $('run').disabled=busy||!selected||(change==='bus'&&bus.disabled);
}
$('roadsearch').oninput=()=>{
  const key=roadsByName.get(streetKey($('roadsearch').value));
  showTargets(key);
};
for(const key of ['segment','change','period'])$(key).onchange=()=>{syncControls();$('runstatus').textContent=''};
const networkMap=createNetworkMap(id=>{
  if(busy)return;
  showTargets(id);$('manual').open=true;
  $('runstatus').textContent='Map segment selected. Choose a change and demand period.';
});
function clearFollowup(){
  conversation='';$('followup').hidden=true;$('answer').value='';
  $('interpret').textContent='Analyze question →';
}
function clearOutput() {
  if(result) networkMap.clear();
  result=null;report='';
  $('answercard').hidden=true;$('results').hidden=true;$('export').disabled=true;
  $('workflow-record').hidden=true;
}
$('question').oninput=()=>{
  clearFollowup();clearOutput();$('feedback').textContent='';$('runstatus').textContent='';
};
function setBusy(value){
  busy=value;
  for(const id of ['interpret','question','answer','roadsearch','segment','change','value','period'])$(id).disabled=value;
  document.querySelectorAll('#examples button').forEach(el=>el.disabled=value);
  syncControls();
}
let ai=false, modeReady=Promise.resolve();
if(location.protocol.startsWith('http')){
  modeReady=fetch('/api/status').then(async response=>{
    if(!response.ok) throw Error('Status unavailable');
    const status=await response.json();
    ai=status.ai===true;
    if(ai){
      $('mode').textContent=status.orchestration==='LangGraph'?'OpenAI agents · LangGraph':'OpenAI agents';
    }else{
      $('mode').textContent='Local interpreter · '+(status.reason||'OpenAI agents are unavailable on this server.');
    }
  }).catch(()=>{
    $('mode').textContent='Local interpreter · Could not reach the agent server.';
  });
}else{
  $('mode').textContent='Local file · Open the running TrafficLens server to use OpenAI agents.';
}
function showWorkflow(title,stages){
  const record=$('workflow-record'),list=$('workflow-stages');
  list.replaceChildren();
  for(const stage of Array.isArray(stages)?stages:[]){
    if(!stage || typeof stage.name!=='string')continue;
    const item=document.createElement('li'),name=document.createElement('strong');
    name.textContent=stage.name;
    item.dataset.kind=stage.kind==='solver'?'solver':'agent';
    item.append(name);
    if(typeof stage.detail==='string'&&stage.detail){
      const detail=document.createElement('small');detail.textContent=stage.detail;item.append(detail);
    }
    list.append(item);
  }
  $('workflow-title').textContent=title;
  record.hidden=!list.children.length;
}
function applyResult(next,question,origin,stages=[]){
  if(next.linkFlows){
    const byId=new Map(next.linkFlows.map(([id,before,after])=>[id,[before,after]]));
    next.links=NETWORK.links.map(link=>{
      const [before,after]=byId.get(link.id)||[0,0];
      return {...link,before,after,delta:after-before};
    });
    delete next.linkFlows;
  }
  result=next;
  showTargets(result.spec.segment,result.spec);$('change').value=result.spec.change;$('period').value=result.spec.period;syncControls();
  if(result.spec.value!=null)$('value').value=result.spec.value;
  report=renderReport(result,question,origin,stages);
  $('answercard').hidden=true;$('results').hidden=false;$('export').disabled=false;
  networkMap.show(result);
}
async function localSimulation(spec) {
  // A file opened directly has no worker origin. The same solver remains usable there.
  if(location.protocol==='file:')return simulate(spec);
  return new Promise((resolve,reject)=>{
    const worker=new Worker('solver-worker.js');
    worker.onmessage=e=>{worker.terminate();if(e.data.error)reject(Error(e.data.error));else resolve(e.data.result)};
    worker.onerror=()=>{worker.terminate();reject(Error('The local solver could not finish. Reload the workspace and retry.'))};
    worker.postMessage(spec);
  });
}
$('interpret').onclick=async()=>{
  const original=$('question').value.trim(),answer=$('answer').value.trim();
  if(!original || (conversation&&!answer)){$('feedback').textContent=conversation?'Enter your clarification first.':'Enter a planning question first.';return}
  const q=conversation?conversation+'\nPlanner: '+answer:original;
  if(q.length>4000){$('feedback').textContent='Start a new question summarizing the intended scenario.';return}
  clearOutput();setBusy(true);$('feedback').textContent='Reviewing your question…';
  try{
    await modeReady;
    let outcome;
    if(ai){
      $('feedback').textContent='Running the OpenAI planning workflow…';
      const response=await fetch('/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q})});
      outcome=await response.json().catch(()=>null);
      if(!response.ok){
        showWorkflow('Workflow interrupted',outcome?.stages||outcome?.trace);
        throw Error(outcome?.error||outcome?.clarification||'The analysis request failed (HTTP '+response.status+'). Retry or use manual controls.');
      }
      if(!outcome || (!outcome.result&&!outcome.answer&&!outcome.clarification)){
        throw Error('The server returned an incomplete analysis. Retry the question.');
      }
    }else{
      outcome=offlinePlan(q,{streetIds});
      if(outcome.spec){$('feedback').textContent='Assigning car trips to the network…';outcome={result:await localSimulation(outcome.spec)}}
    }
    if(outcome.clarification){
      conversation=q+'\nReviewer: '+outcome.clarification;$('followup').hidden=false;
      $('answer').value='';$('interpret').textContent='Submit clarification →';
      $('feedback').textContent=outcome.clarification;
      showWorkflow('Workflow • clarification requested',outcome.stages);
    }else if(outcome.answer){
      clearFollowup();$('answercard').hidden=false;$('answeredquestion').textContent=original;
      $('answertext').textContent=outcome.answer;$('feedback').textContent='Answered below the map.';
      showWorkflow('Workflow • planning answer',outcome.stages);
      $('answercard').scrollIntoView({behavior:'smooth',block:'nearest'});
    }else{
      applyResult(outcome.result,q,ai?'OpenAI workflow':'Local interpreter',outcome.stages);
      showWorkflow('Workflow • completed analysis',outcome.stages);
      clearFollowup();$('feedback').textContent='Analysis complete. See the map and briefing.';
    }
  }catch(e){$('feedback').textContent=e.message}
  finally{setBusy(false);if(!$('followup').hidden)$('answer').focus()}
};
$('run').onclick=async()=>{
  const spec={...currentScope(),change:$('change').value,period:$('period').value};
  if(spec.change==='speed'||spec.change==='capacity'){
    if(!$('value').reportValidity())return;
    spec.value=$('value').valueAsNumber;
  }
  clearOutput();setBusy(true);$('runstatus').textContent='Assigning car trips to the network…';
  try{applyResult(await localSimulation(spec),'','Manual simulation');clearFollowup();$('feedback').textContent='Manual scenario computed locally.';$('runstatus').textContent=''}
  catch(e){$('runstatus').textContent=e.message}finally{setBusy(false)}
};
$('export').onclick=()=>{
  if(!result)return;
  const url=URL.createObjectURL(new Blob([report],{type:'text/markdown;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download=('TrafficLens-'+result.spec.segment+'-'+result.spec.change+'-'+result.spec.period).replace(/[^\w.-]+/g,'-')+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
};
showTargets(null);
$('coverage').textContent=streetIds.length.toLocaleString()+' named streets · '+NETWORK.links.length.toLocaleString()+' routing segments including the surrounding buffer.';
renderExamples($('examples'),question=>{
  $('question').value=question;
  $('question').oninput();
  $('feedback').textContent='Test question loaded. Choose Analyze question to run it.';
  $('question').focus();
});
