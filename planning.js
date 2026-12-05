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
  // Use the planner's most recent extent instruction. The name, period, and change
  // can come from earlier turns while the reviewer is clarifying the selection.
  const turns = q.split(/\nplanner:\s*/);
  const idPattern = /\b(block:\d+-[\w-]+(?:\.\d+)?)|\b(?:segment|block)\s+(\d+-[\w-]+(?:\.\d+)?)/;
  const wholePattern = /\b(?:whole|entire)\s+(?:(?:mapped|named)\s+)?(?:street|road|jalan|lorong)|\b(?:all of|all mapped sections of|full length of)\b/;
  const blockPattern = /\b(?:that|this|the|a|one|single|saved|original|example|listed)\s+(?:(?:single|saved|original|example|listed)\s+)?(?:block|segment|section)\b|\b(?:block|segment|section) of\b/;
  const blockPrompt = 'Which mapped segment should I use? Choose a segment in the street selector or specify its ID or exact block limits.';
  let extent = '', extentTurn = '';
  for (const turn of turns) {
    let next = '';
    if (idPattern.test(turn)) next = 'id';
    else if (/\b(?:between|from)\b/.test(turn)) next = 'bounded';
    else if (wholePattern.test(turn)) next = 'whole';
    else if (blockPattern.test(turn)) {
      if (/\b(?:this|that) (?:block|segment|section)\b/.test(turn)) {
        if (extent === 'id' || extent === 'bounded') continue;
        if (extent === 'whole') {
          extent = 'conflict';
          continue;
        }
      }
      next = 'block';
    }
    if (next) { extent = next; extentTurn = turn; }
  }
  if (extent === 'conflict') return {clarification:'Should the change affect the entire mapped street or a particular block?'};
  const presetIds = Object.keys(SEGMENTS).filter(key => key.startsWith('block:'));
  let selected = null, multi = [];
  if (extent === 'id') {
    const match = extentTurn.match(idPattern);
    selected = match[1] || match[2];
    if (!Object.hasOwn(SEGMENTS,selected)) return {clarification:'That segment ID is absent. Select a mapped segment or supply its street name.'};
  } else if (extent === 'bounded') {
    selected = presetIds.find(key => {
      const [name,limits] = SEGMENTS[key];
      const [a,b] = limits.split(' – ').map(streetKey);
      if (!a || !b || !clean.includes(' '+streetKey(name)+' ')) return false;
      const boundsText = ' '+streetKey(extentTurn)+' ';
      return [[a,b],[b,a]].some(([from,to]) => boundsText.includes(' between '+from+' and '+to+' ') || boundsText.includes(' from '+from+' to '+to+' '));
    });
    if (!selected) return {clarification:blockPrompt};
  } else {
    const matches = catalogue.streetIds.filter(key => clean.includes(' '+streetKey(SEGMENTS[key][0])+' '));
    const longest = matches.filter(k => !matches.some(o => o !== k && streetKey(SEGMENTS[o][0]).includes(streetKey(SEGMENTS[k][0]))));
    if (!longest.length || /\b(except|multiple)\b/.test(q) || (longest.length > 1 && !/\bboth\b|\ball of\b/.test(q))) {
      return {clarification:'Choose one mapped street or a segment ID. For a bounded section, use the segment selector in manual controls.'};
    }
    selected = longest[0];
    if (extent === 'block') {
      const referencedPreset = /\b(that|this|the|original|saved|example|listed)\s+(?:(?:example|saved|listed|original)\s+)?(?:block|segment|section)\b/.test(extentTurn);
      const preset = referencedPreset && presetIds.find(key => SEGMENTS[key][0] === SEGMENTS[selected][0]);
      if (longest.length > 1 || (!preset && NETWORK.targets[selected].length !== 1)) return {clarification:blockPrompt};
      selected = preset || NETWORK.targets[selected][0];
    } else if (longest.length > 1) multi = longest;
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
  if(changes.length!==1||/\b(rolling|instead|except|not|don't|mph|eastbound|westbound|northbound|southbound)\b/.test(q))
    return {clarification:'What single change to car access should I model? Specify a closure, capacity reduction, speed cap or reserved bus lane.'};
  if(periods.length!==1)return {clarification:'Which one-hour demand profile should I use: weekday morning peak, evening peak, off-peak or weekend midday?'};
  const spec={segment:selected,change:changes[0],period:periods[0][0]};
  if(multi.length)spec.segments=multi;
  if(spec.change==='bus'&&!busEligible(selected,selectedLinks(spec)))return {clarification:'Mapped lane counts do not support bus-lane conversion along this entire selection. Choose an eligible segment or specify a capacity reduction.'};
  if(spec.change==='speed')spec.value=Number(speed[1]);
  if(spec.change==='capacity'){
    if(!percentage&&!/half|halv\w*/.test(q))return {clarification:'By what percentage should effective car capacity decrease?'};
    spec.value=percentage?Number(percentage[1]):50;
  }
  return {spec};
}
