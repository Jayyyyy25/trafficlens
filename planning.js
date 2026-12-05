// The offline interpreter resolves only requests that match the local catalogue.
// The OpenAI workflow handles open-ended language and clarification on the server.
function streetKey(text) {
  return text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'')
    .replace(/\bjln\b/g,'jalan').replace(/\blrg\b/g,'lorong')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function offlinePlan(conversation, catalogue) {
  const q=conversation.toLowerCase().replace(/^reviewer:.*$/gm,'');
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
  const speed=q.match(/\b(\d+(?:\.\d+)?)\s*(?:km\/h|kmh|kph)/);
  const percentage=q.match(/\b(\d+(?:\.\d+)?)\s*(?:%|percent)/);
  const changes=[];
  if(/exclusively for (?:marathon )?runners|no cars|all cars diverted|pedestrian.only|\b(clos(e|ure|ing|ed)|pedestrianis\w*|pedestrianiz\w*|shut|shutting)\b/.test(q))changes.push('closure');
  if(/\bbus[- ]lane\b|\b(?:reserve|dedicate|convert)\s+(?:a|one|1)\s+lane\b[^.?!]{0,160}\b(?:for buses|for bus use|to bus use)\b/.test(q))changes.push('bus');
  if(/half|halv\w*|capacity/.test(q)&&!/(increase|expand)/.test(q))changes.push('capacity');
  if(speed)changes.push('speed');
  if(!changes.length&&/\b(flow|baseline|volume|traffic level)\b/.test(q))changes.push('baseline');
  if(changes.length!==1||/\b(rolling|instead|except|not|don't|mph)\b/.test(q))
    return {clarification:'What single change to car access should I model? Specify a closure, capacity reduction, speed cap or reserved bus lane.'};
  if(periods.length!==1)return {clarification:'Which one-hour demand profile should I use: weekday morning peak, evening peak, off-peak or weekend midday?'};
  const spec={segment:selected,change:changes[0],period:periods[0][0]};
  if(multi.length)spec.segments=multi;
  if(spec.change==='bus'&&!busEligible(selected))return {clarification:'Mapped lane counts do not support bus-lane conversion along this entire selection. Choose an eligible segment or specify a capacity reduction.'};
  if(spec.change==='speed')spec.value=Number(speed[1]);
  if(spec.change==='capacity'){
    if(!percentage&&!/half|halv\w*/.test(q))return {clarification:'By what percentage should effective car capacity decrease?'};
    spec.value=percentage?Number(percentage[1]):50;
  }
  return {spec};
}
