// The offline interpreter resolves only requests that match the local catalogue.
// The OpenAI workflow handles open-ended language and clarification on the server.
function streetKey(text) {
  return text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'')
    .replace(/\bjln\b/g,'jalan').replace(/\blrg\b/g,'lorong')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function offlineCapacityReduction(turn, previousQuestion) {
  // "By 25%" removes a quarter; "to 25%" leaves a quarter. A bare 50%
  // capacity is the one value for which the two interpretations coincide.
  const amount = '(half|(?:\\d+(?:\\.\\d+)?)\\s*(?:%|per cent\\b|percent\\b))';
  const asPercent = value => value === 'half' ? 50 : parseFloat(value);
  const remaining = new RegExp('\\b(?:to|at|keep|retain|leave)\\s+(?:only\\s+)?'+amount);
  const reduction = new RegExp('\\bby\\s+'+amount+'|'+amount+'\\s*(?:(?:car|road|vehicle)\\s+)?(?:capacity\\s+)?(?:cut|reduction|decrease|less capacity)\\b');
  const shortAnswer = new RegExp('^(?:(?:by|to|at)\\s+)?'+amount+'[.!]?$');
  for (const clause of turn.split(/[;\n]|[.!?](?!\d)/)) {
    const part = clause.trim();
    if (!/\bcapacity\b/.test(part) && !shortAnswer.test(part)) continue;
    const quantities = part.match(new RegExp(amount, 'g')) || [];
    if (quantities.length > 1) return null;
    const kept = part.match(remaining);
    if (kept) return 100-asPercent(kept[1]);
    const cut = part.match(reduction);
    if (cut) return asPercent(cut[1] || cut[2]);
    if (/\bhalv(?:e|ed|ing)\s+(?:(?:the|road|car|traffic|vehicle|effective)\s+)*capacity\b/.test(part) ||
        /\b(?:half|50\s*(?:%|per cent|percent))\s+(?:(?:of|the|car|road|vehicle|traffic|normal|original)\s+)*capacity\b/.test(part)) return 50;
    if (shortAnswer.test(part) && /^by what percentage should effective car capacity decrease\?$/i.test(previousQuestion))
      return asPercent(part);
  }
  return null;
}
function offlineChanges(text, event) {
  const changes=[];
  if(/exclusively for (?:marathon )?runners|runners[- ]only|no cars|all cars diverted|car[- ]free|pedestrian.only|\b(clos(e|ure|ing|ed)|pedestrianis\w*|pedestrianiz\w*|shut|shutting)\b/.test(text))changes.push('closure');
  if(/\bbus[- ]lane\b|\b(?:reserve|dedicate|convert)\s+(?:a|one|1)\s+lane\b[^.?!]{0,160}\b(?:for buses|for bus use|to bus use)\b/.test(text))changes.push('bus');
  if(/\bcapacity\b/.test(text)&&!/(increase|expand)/.test(text))changes.push('capacity');
  if(/\d\s*(?:km\/h|kmh|kph)/.test(text) && (!event || /\b(cap|limit|speed cap|speed limit)\b/.test(text)))changes.push('speed');
  if(!changes.length && (/\bbaseline\b/.test(text)||!event&&/\b(flow|volume|traffic level)\b/.test(text)))changes.push('baseline');
  return changes;
}
function offlinePlan(conversation, catalogue) {
  const messages=conversation.toLowerCase().split(/^(reviewer|planner):[ \t]*/gm);
  const turns=[{text:messages[0].trim(),previousQuestion:''}];
  let previousQuestion='';
  for(let i=1;i<messages.length;i+=2){
    const text=messages[i+1].trim();
    if(messages[i]==='reviewer')previousQuestion=text;
    else turns.push({text,previousQuestion});
  }
  const q=turns.map(turn=>turn.text).join('\n');
  const clean=' '+streetKey(q)+' ';
  if(/\b(live|real.time|right now|permit|safety|accidents?|weather)\b/.test(q))
    return {answer:'The workspace contains mapped roads and modelled car traffic. Live conditions, accident records, permits and safety assessments require separate evidence.'};
  if(/\b(sources?|synthetic|measured or generated|where.*data)\b/.test(q))
    return {answer:'OpenStreetMap supplies road geometry, directions and available tags. DOSM supplies the constituency boundary. Hourly travel demand is synthetic. Speeds and lane counts use mapped tags where available and model defaults elsewhere. Vehicle flows and travel times are solver outputs.'};
  if(/\b(?:roads?|streets?)\b/.test(q) && /\b(?:near|nearby|around|beside|adjacent to)\b/.test(q))
    return {answer:'Mapped landmark lookups are available through the OpenAI workflow. In local mode, enter a street name to model its traffic.'};
  if(/\b(which|list|how many|what)\b.*\b(roads|streets)\b/.test(q)&&!/(flow|busy|busiest|change)/.test(q))
    return {answer:catalogue.streetIds.length+' named streets are selectable inside the mapped constituency. Search the manual controls for a street and view its full extent or individual segments.'};
  const id=q.match(/\b(?:segment|block)\s+(\d+-[\w-]+)/)?.[1];
  let multi=[];
  let selected=id&&Object.hasOwn(SEGMENTS,id)?id:null;
  if(id&&!selected)return {clarification:'That segment ID is absent. Select a mapped segment or supply its street name.'};
  if(!selected){
    const matches=catalogue.streetIds.filter(key=>clean.includes(' '+streetKey(SEGMENTS[key][0])+' '));
    const longest=matches.filter(k=>!matches.some(o=>o!==k&&streetKey(SEGMENTS[o][0]).includes(streetKey(SEGMENTS[k][0]))));
    if(!longest.length||/\b(between|from|except|multiple)\b/.test(q)||(longest.length>1&&!/\bboth\b|\ball of\b/.test(q)))
      return {clarification:'Choose one mapped street or a segment ID. For a bounded section, use the segment selector in manual controls.'};
    selected=longest[0];if(longest.length>1)multi=longest;
  }
  const periods=Object.entries({weekend:/weekend|saturday|sunday/,am:/morning|am peak/,pm:/evening|pm peak/,offpeak:/off.?peak/}).filter(([,pattern])=>pattern.test(q));
  const event=/\b(marathon|race|runners?|festival|parade|event|market)\b/.test(q);
  const action=turns.map(turn=>({text:turn.text,changes:offlineChanges(turn.text,event)})).findLast(turn=>turn.changes.length);
  const changes=action?.changes || [], actionText=action?.text || '';
  const negative=/\b(?:not|don't|don’t|cannot|can't|can’t|never|without|avoid)\b|\bno\s+(?:(?:full|road|street|capacity)\s+)*(?:closure|reduction|cut)\b/;
  const partial=/\bpartial(?:ly)?\b|\b(?:one|a|single|half)\s+(?:of the\s+)?lanes?\b/;
  if(changes.length!==1||negative.test(actionText)||negative.test(turns.at(-1).text)||/\b(rolling|except|mph)\b/.test(q) ||
      changes[0]==='closure' && partial.test(actionText))
    return {clarification:'What single change to car access should I model? Specify a closure, capacity reduction, speed cap or reserved bus lane.'};
  if(periods.length!==1)return {clarification:'Which one-hour demand profile should I use: weekday morning peak, evening peak, off-peak or weekend midday?'};
  const spec={segment:selected,change:changes[0],period:periods[0][0]};
  if(multi.length)spec.segments=multi;
  if(spec.change==='bus'&&!busEligible(selected))return {clarification:'Mapped lane counts do not support bus-lane conversion along this entire selection. Choose an eligible segment or specify a capacity reduction.'};
  if(spec.change==='speed')spec.value=Number(actionText.match(/\b(\d+(?:\.\d+)?)\s*(?:km\/h|kmh|kph)/)[1]);
  if(spec.change==='capacity'){
    const quantityTurn=turns.findLast(turn=>/\bcapacity\b|%|\b(?:percent|per cent|half)\b/.test(turn.text));
    const value=offlineCapacityReduction(quantityTurn.text,quantityTurn.previousQuestion);
    if(value===null)return {clarification:'By what percentage should effective car capacity decrease?'};
    if(value<1||value>99)return {clarification:'Specify a capacity reduction from 1% to 99%, or request a full closure.'};
    spec.value=value;
  }
  return {spec};
}
