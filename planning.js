// The offline interpreter resolves only requests that match the local catalogue.
// The OpenAI workflow handles open-ended language and clarification on the server.
function streetKey(text) {
  return text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'')
    .replace(/\bjln\b/g,'jalan').replace(/\blrg\b/g,'lorong')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function localTiming(text, requireDayTime) {
  const day = [...text.matchAll(/\b(weekends?|saturdays?|sundays?|weekdays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?)\b/g)].at(-1)?.[0] || '';
  const weekend = /^(weekend|saturday|sunday)/.test(day);
  const clocks = [...text.matchAll(/\b(?:[01]?\d|2[0-3]):[0-5]\d\s*(?:[ap]\.?m\.?)?(?!\w)|\b(?:0?[1-9]|1[0-2])\s*[ap]\.?m\.?(?!\w)/g)];
  const last = clocks.at(-1);
  const named = [...text.matchAll(/\b(mornings?|midday|noon|afternoons?|evenings?|nights?|overnight|[ap]m peak|off[- ]?peak)\b/g)].at(-1);
  let part = named?.[0].replace(/s$/, '');
  let window;
  if (last && (!named || last.index > named.index)) {
    const before = clocks.at(-2);
    const between = before && text.slice(before.index + before[0].length, last.index);
    const start = between && /^\s*(?:to|until|[-–—])\s*$/.test(between) ? before : last;
    window = text.slice(start.index, last.index + last[0].length).trim();
    let hour = parseInt(start[0], 10);
    const marker = start[0].replaceAll('.', '').trim().slice(-2);
    if (marker === 'am' || marker === 'pm') hour = hour % 12 + (marker === 'pm' ? 12 : 0);
    part = hour < 5 || hour >= 22 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  }
  let period;
  if (part === 'morning' || part === 'am peak') period = weekend ? 'weekend_am' : 'am';
  else if (part === 'evening' || part === 'pm peak') period = weekend ? 'weekend_pm' : 'pm';
  else if (['night', 'overnight'].includes(part)) period = 'night';
  else if (weekend && (part || day.startsWith('weekend') || !requireDayTime)) period = 'weekend';
  else if (part || day.startsWith('weekday') || (day && !requireDayTime)) period = 'offpeak';
  return {period, ...(window ? {requested_window: window} : {})};
}


function offlineCityBlock(q, streetIds) {
  const explicit = [...q.matchAll(/\bkl:\d+-\d+-\d+\b/g)].at(-1)?.[0];
  if (explicit) {
    if (NETWORK.targets[explicit]) return {segment:explicit};
    return {clarification:'The block ID is absent from the Kuala Lumpur map.'};
  }
  const normalized = ' '+streetKey(q)+' ';
  const names = streetIds.map(id => [id,streetKey(SEGMENTS[id][0])])
    .filter(([,name])=>normalized.includes(' '+name+' '))
    .sort(([,a],[,b])=>normalized.indexOf(' '+a+' ')-normalized.indexOf(' '+b+' ') || b.length-a.length);
  const [target,...cross] = names.filter(([,name]) => !names.some(([,other]) =>
    other!==name && (' '+other+' ').includes(' '+name+' ')
  ));
  if (!target) return {clarification:'Which Kuala Lumpur street and block should I model?'};
  const wanted = cross.map(([,name])=>name);
  const node = [...q.matchAll(/\bnode\s+(\d+)\b/g)].at(-1)?.[1];
  const roadIds = new Set(NETWORK.targets[target[0]]);
  const matches = NETWORK.links.filter(link => roadIds.has(link.id) &&
    wanted.every(name=>link.cross.some(street=>streetKey(street)===name)) &&
    (!node || new RegExp('\\bnode '+node+'\\b','i').test(link.limits)));
  if (matches.length === 1) return {segment:matches[0].id};
  return {
    clarification: matches.length ? 'Which block of '+matches[0].name+' should I model?' :
      'I could not match those junctions to a block. Choose a block on the map.',
    block_options: matches.slice(0,4).map(link=>({id:link.id,label:link.limits}))
  };
}

function offlinePlan(conversation, catalogue) {
  const q=conversation.toLowerCase().replace(/^reviewer:.*$/gm,'');
  const city = NETWORK.catalogName === 'kl';
  if(/\b(live|real.time|right now|permit|safety|accidents?|weather)\b/.test(q))
    return {answer:'The workspace contains mapped roads and modelled car traffic. Live conditions, accident records, permits and safety assessments require separate evidence.'};
  if(/\b(sources?|synthetic|measured or generated|where.*data)\b/.test(q))
    return {answer:city ? 'OpenStreetMap roads from Geofabrik are clipped to the Kuala Lumpur boundary. Hourly traffic volumes are modeled using synthetic trips.' : 'OpenStreetMap supplies road geometry, directions and available tags. DOSM supplies the constituency boundary. Hourly travel demand is synthetic. Speeds and lane counts use mapped tags where available and model defaults elsewhere. Vehicle flows and travel times are solver outputs.'};
  if(/\b(?:roads?|streets?)\b/.test(q) && /\b(?:near|nearby|around|beside|adjacent to)\b/.test(q))
    return {answer:catalogue.landmarkLookup
      ? 'Which named place should I look up on the district map?'
      : 'Open TrafficLens on its localhost server to look up the mapped roads near a landmark.'};
  if(/\b(which|list|how many|what)\b.*\b(roads|streets)\b/.test(q)&&!/(flow|busy|busiest|change)/.test(q))
    return {answer:catalogue.streetIds.length+' named streets are selectable inside the mapped constituency. Search the manual controls for a street and view its full extent or individual segments.'};
  let selected = null, multi = [];
  if (city) {
    const block = offlineCityBlock(q,catalogue.streetIds);
    if (!block.segment) return block;
    selected = block.segment;
  } else {
    // Use the planner's most recent extent instruction. The name, period, and change
    // can come from earlier turns while the reviewer is clarifying the selection.
    const turns = q.split(/\nplanner:\s*/);
    const idPattern = /\b(block:\d+-[\w-]+(?:\.\d+)?)|\b(?:segment|block)\s+(\d+-[\w-]+(?:\.\d+)?)/;
    const wholePattern = /\b(?:whole|entire)\s+(?:(?:mapped|named)\s+)?(?:street|road|jalan|lorong)|\b(?:whole of|entirety of|all of|all mapped sections of|full length of)\b/;
    const blockPattern = /\b(?:that|this|the|a|one|single|saved|original|example|listed)\s+(?:(?:single|saved|original|example|listed)\s+)?(?:block|segment|section)\b|\b(?:block|segment|section) of\b/;
    const blockPrompt = 'Which mapped segment should I use? Choose a segment in the street selector or specify its ID or exact block limits.';
    const streetNames = new Map(catalogue.streetIds.map(id => [streetKey(SEGMENTS[id][0]), id]));
    let extent = '', extentTurn = '', subjects = [];
    for (const turn of turns) {
      const boundsMarker = turn.search(/\b(?:between|from|bounded by|near|around|up to|as far as|starting at|ending at)\b/);
      const toClause = turn.match(/^\s*(.+?)\s+to\s+(.+)/);
      const endpointsOnly = toClause && (streetNames.has(streetKey(toClause[1])) || /^junction \d+$/.test(streetKey(toClause[1])));
      // Cross streets in an extent are boundaries, never additional intervention roads.
      const subject = endpointsOnly ? '' : boundsMarker < 0 ? turn : turn.slice(0,boundsMarker);
      const nameText = ' '+streetKey(subject)+' ';
      const named = [...streetNames].filter(([name]) => nameText.includes(' '+name+' '));
      if (named.length || /\b(jalan|lorong|persiaran|lebuh|lebuhraya)\b/.test(nameText)) {
        subjects = named.filter(([name]) => !named.some(([other]) => other !== name && other.includes(name))).map(([,id]) => id);
      }
      const segment = turn.match(idPattern);
      if (segment) {
        const roadName = SEGMENTS[segment[1] || segment[2]]?.[0];
        if (roadName) subjects = [streetNames.get(streetKey(roadName))].filter(Boolean);
      }
      let next = '';
      if (segment) next = 'id';
      else if (boundsMarker >= 0 || endpointsOnly) next = 'bounded';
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
    if (extent === 'id') {
      const match = extentTurn.match(idPattern);
      selected = match[1] || match[2];
      if (!Object.hasOwn(SEGMENTS,selected)) return {clarification:'That segment ID is absent. Select a mapped segment or supply its street name.'};
    } else if (extent === 'bounded') {
      selected = presetIds.find(key => {
        const [name,limits] = SEGMENTS[key];
        const [a,b] = limits.split(' – ').map(streetKey);
        if (!a || !b || subjects.length !== 1 || SEGMENTS[subjects[0]][0] !== name) return false;
        const boundsText = ' '+streetKey(extentTurn)+' ';
        return [[a,b],[b,a]].some(([from,to]) => boundsText.includes(' between '+from+' and '+to+' ') || boundsText.includes(' bounded by '+from+' and '+to+' ') || boundsText.includes(' from '+from+' to '+to+' ') || boundsText.trim() === from+' to '+to);
      });
      if (!selected) return {clarification:blockPrompt};
    } else {
      if (!subjects.length || /\b(except|multiple)\b/.test(q) || (subjects.length > 1 && !/\bboth\b|\ball of\b/.test(q))) {
        return {clarification:'Choose one mapped street or a segment ID. For a bounded section, use the segment selector in manual controls.'};
      }
      selected = subjects[0];
      if (extent === 'block') {
        const referencedPreset = /\b(that|this|the|original|saved|example|listed)\s+(?:(?:example|saved|listed|original)\s+)?(?:block|segment|section)\b/.test(extentTurn);
        const preset = referencedPreset && presetIds.find(key => SEGMENTS[key][0] === SEGMENTS[selected][0]);
        if (subjects.length > 1 || (!preset && NETWORK.targets[selected].length !== 1)) return {clarification:blockPrompt};
        selected = preset || NETWORK.targets[selected][0];
      } else if (subjects.length > 1) multi = subjects;
    }
  }
  const schedule = localTiming(q,city);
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
  if(!schedule.period)return {clarification:'What time should I model? For example, Saturday morning or weekday evening.'};
  const spec={segment:selected,change:changes[0],...schedule,...(city ? {catalog:'kl'} : {})};
  if(multi.length)spec.segments=multi;
  if(spec.change==='bus'&&!busEligible(selected,selectedLinks(spec)))return {clarification:'Mapped lane counts do not support bus-lane conversion along this entire selection. Choose an eligible segment or specify a capacity reduction.'};
  if(spec.change==='speed')spec.value=Number(speed[1]);
  if(spec.change==='capacity'){
    if(!percentage&&!/half|halv\w*/.test(q))return {clarification:'By what percentage should effective car capacity decrease?'};
    spec.value=percentage?Number(percentage[1]):50;
  }
  return {spec};
}
