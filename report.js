'use strict';

// Build the on-screen brief and its export from the same solver values and wording.
function renderReport(result, sourceQuestion, origin='Local simulation', stages=[], turns=[]) {
  const {spec, links, trips, base, after} = result;
  const get = id => document.getElementById(id);
  const text = (id, value) => { get(id).textContent = value; };
  const number = (value, digits = 0) => value.toLocaleString('en-US', {
    maximumFractionDigits: digits, minimumFractionDigits: digits
  });
  const deltaText = (delta, digits = 0) => {
    const rounded = Number(Math.abs(delta).toFixed(digits));
    return (rounded === 0 ? '' : delta > 0 ? '+' : '−') + number(rounded, digits);
  };
  const node = (tag, content, cls) => {
    const element = document.createElement(tag);
    if (content !== undefined) element.textContent = content;
    if (cls) element.className = cls;
    return element;
  };
  function definitions(id, entries) {
    get(id).replaceChildren();
    for (const [term, value] of entries) {
      get(id).append(node('dt', term), node('dd', value));
    }
  }

  const ids = new Set(result.targetIds || [spec.segment]);
  const affected = links.filter(link => ids.has(link.id));
  const streetNames = [...new Set(affected.map(link => link.name))];
  const place = streetNames.join(', ') || 'Selected road';
  const baselineOnly = spec.change === 'baseline';
  const period = PERIODS[spec.period][0];
  const action = {
    baseline: 'Baseline traffic',
    closure: 'Street closure',
    speed: (spec.value ?? 20) + ' km/h speed cap',
    capacity: (spec.value ?? 50) + '% capacity reduction',
    bus: 'Dedicated bus lane'
  }[spec.change];
  const title = place + ' · ' + action;
  const length = affected.reduce((sum, link) => sum + link.meters, 0);
  const lengthLabel = length < 1000 ? number(length) + ' m' : number(length / 1000, 2) + ' km';
  const scope = number(affected.length) + ' mapped segment' + (affected.length === 1 ? '' : 's') + ' · ' + lengthLabel;
  const selectors = spec.segments || [spec.segment];
  const scopeName = spec.linkIds ? 'Selected corridor' : selectors.length > 1 ? 'Combined road selection' : spec.segment.startsWith('street:') ? 'Mapped street in study area' : 'Selected road segment';
  const subtitle = [period, '1 modelled hour', number(trips) + ' synthetic car trips', scope].join('   /   ');
  text('report-origin',origin + ' · Planning brief');
  text('title', title);
  text('subtitle', subtitle);
  const replies=turns.map(turn=>'“'+turn.reply+'”');
  text('report-clarification',replies.length?(replies.length===1?'Your clarification':'Your clarifications')+' · '+replies.join(' · '):'');
  get('report-clarification').hidden=!replies.length;

  const delta = (link) => link.after - link.before;
  const peak = affected.reduce((best, link) => !best || link.before > best.before ? link : best, null);
  const neighbours = links.filter(link => !ids.has(link.id));
  const gain = neighbours.reduce((best, link) => delta(link) > .5 && (!best || delta(link) > delta(best)) ? link : best, null);
  const servedMean = run => run.servedTrips > 0 ? run.minutes * 60 / run.servedTrips : null;
  const initialMean = servedMean(base);
  const finalMean = servedMean(after);
  const changedServed = Math.abs(after.servedTrips - base.servedTrips) > .001;
  const timeDiff = finalMean === null || initialMean === null ? null : finalMean - initialMean;
  const withinTolerance = base.gap <= GAP && after.gap <= GAP;
  const totalSecondsChange = (after.minutes-base.minutes)*60;
  const sameFlows = !baselineOnly && links.every(link => delta(link) === 0);
  const totalBelowHundredth = totalSecondsChange !== 0 && Math.abs(totalSecondsChange) < .01;
  const showSeconds = Math.abs(totalSecondsChange)>=0.01 && Math.abs(totalSecondsChange)<60;

  let finding;
  if (baselineOnly) {
    finding = peak ? 'The busiest selected segment carries about ' + number(peak.before) + ' modelled vehicles in this hour.' : 'The selection has no modelled road segments.';
  } else if (changedServed) {
    const difference = after.unservedTrips - base.unservedTrips;
    finding = 'About ' + number(Math.abs(difference), 1) + ' of the ' + number(trips)
      + ' requested car trips ' + (difference > 0 ? 'lose' : 'gain')
      + ' a connected route. The travel-time totals cover only trips that can reach their destination in each run.';
  } else if (timeDiff === null) {
    finding = 'The model could not assign trips to a route in one or both networks.';
  } else if (sameFlows && totalBelowHundredth) {
    finding = 'Every road segment keeps its baseline traffic volume. Total driving time changes by less than 0.01 seconds across all '
      + number(after.servedTrips) + ' completed trips.';
  } else if (timeDiff === 0) {
    finding = 'The model assigns the same average travel time per completed trip before and after this change.';
  } else if (Math.abs(timeDiff) < .05) {
    const amount = Math.abs(timeDiff) < .01 ? 'less than 0.01' : number(Math.abs(timeDiff), 2);
    finding = 'The calculated average trip time ' + (timeDiff > 0 ? 'increases' : 'decreases') + ' by ' + amount + ' seconds.';
    if(showSeconds)finding += ' Across ' + number(after.servedTrips) + ' completed trips, the total driving time '
      + (totalSecondsChange>0?'increases':'decreases') + ' by ' + number(Math.abs(totalSecondsChange),2) + ' seconds.';
  } else {
    finding = 'A completed car trip takes ' + number(Math.abs(timeDiff), 1) + ' seconds ' + (timeDiff > 0 ? 'longer' : 'less') + ' on average across the modelled network.';
  }
  if (!baselineOnly && gain) {
    finding += (gain.name === 'Unnamed street' ? ' An unnamed road segment (' + gain.limits + ') carries about ' : ' A segment of ' + gain.name + ' carries about ') + number(delta(gain)) + ' more vehicles per hour.';
  }
  if (!withinTolerance) finding += ' The solver reached its iteration limit before meeting the convergence target.';
  text('brief', finding);
  get('brief').previousElementSibling.textContent = baselineOnly ? 'Estimated traffic' : 'What changes';

  const metrics = [
    ['Average completed trip', 'seconds', initialMean, finalMean, 1],
    ['Total time on the network', 'vehicle-hours', base.minutes / 60, after.minutes / 60, 2],
    ['Total distance driven', 'vehicle-km', base.km, after.km, 1]
  ];
  get('metrics').replaceChildren();
  const metricLines = [];
  for (const [name, unit, before, scenario, digits] of metrics) {
    const value = baselineOnly ? before : scenario;
    const card = node('div');
    const val = node('div', value === null ? '—' : number(value, digits), 'metricval');
    val.append(node('span', ' ' + unit));
    card.append(node('div', name, 'metricname'), val);
    let comparison = '';
    if (!baselineOnly && before !== null && scenario !== null) {
      const change=scenario-before;
      const pct=before>0?100*change/before:null;
      const pctText=pct!==null && Math.abs(pct)>=.05?' ('+deltaText(pct,1)+'%)':'';
      let difference;
      if(change===0){
        difference='unchanged';
      }else if(unit==='vehicle-hours' && totalBelowHundredth){
        difference='change below 0.01 seconds across all completed trips';
      }else if(unit==='seconds' && Math.abs(change)<.01){
        difference='change below 0.01 seconds per completed trip';
      }else if(unit==='seconds' && Math.abs(change)<.05){
        difference=deltaText(change,2)+' seconds';
      }else if(Number(Math.abs(change).toFixed(digits))===0){
        difference=(change>0?'increase':'decrease')+' below '+number(10**-digits,digits)+' '+unit;
        if(unit==='vehicle-hours' && showSeconds)difference+=' ('+deltaText(totalSecondsChange,2)+' vehicle-seconds)';
      }else{
        difference=deltaText(change,digits)+' '+unit+pctText;
      }
      comparison='Baseline '+number(before,digits)+' · '+difference;
      card.append(node('small', comparison, 'metric-change'));
    }
    get('metrics').append(card);
    metricLines.push(name + ' | ' + val.textContent + (comparison ? ' | ' + comparison : ''));
  }

  // Rank changes by segment and keep one representative segment for each named street.
  const candidates = baselineOnly ? [...affected].sort((a,b) => b.before - a.before) :
    sameFlows && peak ? [peak] : links.filter(link => Math.abs(delta(link)) >= .5).sort((a,b) => Math.abs(delta(b)) - Math.abs(delta(a)));
  const seen = new Set();
  const selected = [];
  for (const link of candidates) {
    const key = link.name === 'Unnamed street' ? 'OSM way ' + link.way : link.name;
    if (!baselineOnly && seen.has(key)) continue;
    selected.push(link);
    seen.add(key);
    if (selected.length === 5) break;
  }
  const rows = get('rows');
  rows.replaceChildren();
  const table = rows.closest('table');
  const headings = baselineOnly ? ['Selected segment', 'Length', 'Estimated flow'] : ['Street / segment', 'Before', 'After', 'Change'];
  table.tHead.rows[0].replaceChildren(...headings.map(heading => {
    const th = node('th', heading);
    th.scope = 'col';
    return th;
  }));
  const panel = table.closest('section');
  panel.querySelector('h3').textContent = baselineOnly ? 'Where traffic is highest on this road' :
    sameFlows ? 'Flow on the busiest selected segment' : 'Which streets change most?';
  const caption = baselineOnly ?
    'Up to five selected segments ranked by modelled traffic. A car can pass several segments on the same road.' :
    sameFlows ? 'Every segment retains its baseline flow. This row shows the busiest segment within the selection.' :
    'Each named street appears once, using its segment with the largest absolute change. A vehicle can pass through several segments on one trip.';
  panel.querySelector('.report-caption').textContent = caption;
  const roadLines = [];
  for (const link of selected) {
    const ends = link.limits || ('Junction ' + link.a + ' – Junction ' + link.b);
    const tr = node('tr'), th = node('th', link.name);
    th.scope = 'row';
    th.append(node('small', ends));
    tr.append(th);
    const flowDigits = sameFlows ? 2 : 0;
    const values = baselineOnly ? [number(link.meters) + ' m', number(link.before)] : [number(link.before,flowDigits), number(link.after,flowDigits), deltaText(delta(link))];
    values.forEach((value, i) => tr.append(node('td', value, !baselineOnly && i === 2 && delta(link)!==0 ? (delta(link) > 0 ? 'gain' : 'loss') : '')));
    rows.append(tr);
    roadLines.push(link.name + ' (' + ends + ') | ' + values.join(' | '));
  }
  if (!selected.length) {
    const hasFlowChange=links.some(link=>delta(link)!==0);
    const empty = baselineOnly ? 'No selected road segments.' : hasFlowChange ?
      'Every segment changes by less than 0.5 vehicles per hour.' : 'The model assigns identical vehicle flow to every segment before and after this edit.';
    const td = rows.insertRow().insertCell();
    td.colSpan = headings.length;
    td.textContent = empty;
    roadLines.push(empty);
  }
  text('flow-caption', sameFlows ? 'Modelled vehicles per hour. Fractional flows come from distributing synthetic trips among routes.' :
    'Vehicle flows are rounded to the nearest vehicle per hour. Changes use unrounded values.');

  const explanation = {
    closure: 'The solver removes the selected segments from car routes. Trips that used them must find another connected route.',
    capacity: 'Reducing the modelled capacity makes travel time more sensitive to the number of cars using a segment.',
    speed: 'The solver caps the modelled free-flow speed on the selected segments at ' + (spec.value ?? 20) + ' km/h. A lower speed increases traversal time and can change which routes are quickest.',
    bus: 'Reserving a lane reduces the space available to cars. The solver compares car travel times again to see where traffic can divert. Bus passenger benefits are outside this calculation.',
    baseline: 'The model distributes synthetic car trips from origins to destination junctions, assigns each trip to a connected route and updates travel times as roads fill. The paths between those junctions determine which segments carry more traffic.'
  }[spec.change];
  let reason = explanation;
  if (spec.change === 'capacity' && peak) {
    const directions = peak.oneway ? ['forward'] : ['forward','backward'];
    const capacities = directions.map(direction => ({
      before: linkParameters(peak, direction).capacity,
      after: linkParameters(peak, direction, 'capacity', spec.value).capacity
    }));
    const cap = value => value.toLocaleString('en-US',{maximumFractionDigits:2});
    const describe = pair => 'from ' + cap(pair.before) + ' to ' + cap(pair.after) + ' vehicles/hour';
    const [forward,backward]=capacities;
    reason = 'On the segment of ' + peak.name + ' with the highest baseline flow, assumed car capacity falls ' + describe(forward);
    if (peak.oneway) reason += ' in its single driving direction.';
    else if(forward.before===backward.before) reason += ' in each direction.';
    else reason += ' in one direction and ' + describe(backward) + ' in the other.';
    const scope = peak.oneway ? 'Flow on this segment' : 'Combined flow in both directions';
    reason += peak.before === peak.after ? ' ' + scope + ' stays at ' + number(peak.before,2) + ' modelled vehicles/hour.' :
      ' ' + scope + ' changes from ' + number(peak.before,2) + ' to ' + number(peak.after,2) + ' modelled vehicles/hour.';
    if (sameFlows && peak.after < .1 * Math.min(...capacities.map(pair=>pair.after))) {
      reason += ' At this flow the model adds very little congestion delay.';
    }
  } else if (!baselineOnly && peak && peak.before >= .5) {
    reason += ' On the selected segment with the highest baseline flow, the model assigns '
      + number(peak.before) + ' vehicles per hour before the change and ' + number(peak.after) + ' after it.';
  }
  if (!baselineOnly && spec.change !== 'capacity' && peak && peak.before < .5) reason += ' The busiest selected segment initially carries fewer than one modelled vehicle per hour.';
  if (after.unservedTrips > .001 && !changedServed) {
    const when = baselineOnly ? 'baseline' : 'scenario';
    reason += ' About ' + number(after.unservedTrips, 1) + ' requested trips have no connected route in the ' + when + '.';
  }
  text('reason', reason);
  const agentBriefing=typeof result.agentBriefing==='string'?result.agentBriefing.trim():'';
  text('agent-briefing',agentBriefing);
  get('reporter-note').hidden=!agentBriefing;
  const evidence = [
    ['Mapped', 'OpenStreetMap supplies road geometry and access tags. The DOSM parliamentary boundary defines the study area.'],
    ['Assumed', (baselineOnly ? 'The baseline assigns ' : 'Both runs use the same ') + number(trips)
      + ' synthetic car trips for one hour, distributed between mapped junctions. Extra journeys by event participants and spectators are outside this demand profile. The model assumes lane capacity by road class and fills gaps in lane or speed tags.'],
    ['Calculated', 'Segment flows, distances and travel times. Local traffic counts would be needed to calibrate these estimates.']
  ];
  definitions('evidence', evidence);
  const audit = [
    ['Requested change', action + ' · ' + place],
    ['Study area', NETWORK.meta.region],
    ['Latest mapped edit', NETWORK.meta.latestEdit.slice(0,10)],
    ['Study period', period + ' · 1 hour'],
    ['Target extent', scopeName + ' · ' + scope],
    ['One-way segments', number(affected.filter(link => link.oneway).length) + ' of ' + number(affected.length)],
    ['Synthetic demand', number(trips) + ' car trips from ' + number(ZONES.length) + ' origin junctions to ' + number(NETWORK.meta.destinationCount) + ' possible destination junctions'],
    ['Trips assigned', baselineOnly ? number(base.servedTrips, 1) : 'Baseline ' + number(base.servedTrips, 1) + ' · Scenario ' + number(after.servedTrips, 1)],
    ['Trips without a route', baselineOnly ? number(base.unservedTrips, 1) : 'Baseline ' + number(base.unservedTrips, 1) + ' · Scenario ' + number(after.unservedTrips, 1)],
    ['Congestion function', 'Bureau of Public Roads (BPR) curve, α = ' + MODEL_PARAMETERS.bpr.alpha + ' and β = ' + MODEL_PARAMETERS.bpr.beta + '. Travel time rises as assigned flow approaches road capacity.'],
    ['Solver', 'Frank–Wolfe · relative gap target ' + GAP + ' · up to ' + LIMIT + ' iterations'],
    ['Baseline check', base.iter + ' iterations · final gap ' + base.gap.toExponential(2)],
    ['Scenario check', after.iter + ' iterations · final gap ' + after.gap.toExponential(2)],
    ['Interpretation', 'Convergence measures numerical stability. Queues, event arrivals and mode shifts require additional data and modelling.']
  ];
  const taggedLaneLinks = affected.filter(link => link.taggedLanes || link.taggedForwardLanes || link.taggedBackwardLanes).length;
  const taggedSpeedLinks = affected.filter(link => link.taggedSpeed || link.taggedForwardSpeed || link.taggedBackwardSpeed).length;
  audit.push(
    ['Mapped lane counts', number(taggedLaneLinks) + ' of ' + number(affected.length) + ' selected segments have an explicit lane-count tag.'],
    ['Mapped speeds', number(taggedSpeedLinks) + ' of ' + number(affected.length) + ' selected segments have a numeric speed tag. The model uses speed limits as free-flow proxies and assumes a speed by road class wherever the tag is missing.'],
    ['Capacity assumptions', 'The model assigns effective capacity per lane by road class. These demo values have no calibration against local traffic counts.']
  );
  const beforeParams = [], afterParams = [];
  for (const link of affected) {
    for (const direction of link.oneway ? ['forward'] : ['forward', 'backward']) {
      beforeParams.push(linkParameters(link, direction));
      afterParams.push(linkParameters(link, direction, baselineOnly ? '' : spec.change, spec.value));
    }
  }
  const range = (values, key) => {
    let low = Infinity, high = -Infinity;
    for (const params of values) {
      low = Math.min(low, params[key]);
      high = Math.max(high, params[key]);
    }
    return low === high ? number(low) : number(low) + '–' + number(high);
  };
  if (beforeParams.length) {
    for (const [key, label, unit] of [
      ['speed', 'Modelled free-flow speed', 'km/h'],
      ['capacity', 'Modelled capacity per direction', 'vehicles/hour']
    ]) {
      const initial = range(beforeParams, key);
      const applicable = !(spec.change === 'closure' && key === 'speed');
      const change = baselineOnly ? '' : applicable ? ' · Scenario ' + range(afterParams, key) + ' ' + unit : ' · Scenario closed';
      audit.push([label, 'Baseline ' + initial + ' ' + unit + change]);
    }
  }
  definitions('audit', audit);
  const mappedWays = [...new Set(affected.map(link => String(link.way)).filter(id => /^\d+$/.test(id)))];
  const sources = mappedWays.slice(0,3).map(id => ['OSM way ' + id, 'https://www.openstreetmap.org/way/' + id]);
  sources.push(['DOSM parliamentary boundary', NETWORK.meta.boundarySource], ['FHWA reference for the BPR congestion function', MODEL_PARAMETERS.sources.bpr]);
  get('audit').append(node('dt','Source records'));
  const sourceList = node('dd');
  for (const [i, [label, url]] of sources.entries()) {
    const a = node('a',label);
    a.href = url;
    if (i) sourceList.append(' · ');
    sourceList.append(a);
  }
  get('audit').append(sourceList);

  const section = (heading, lines) => '## ' + heading + '\n\n' + lines.join('\n');
  return ['# TrafficLens · ' + title, subtitle, sourceQuestion && 'Planning question\n\n' + sourceQuestion,
    turns.length>0 && section('Clarifications',turns.flatMap(turn=>[turn.prompt,'','Planner reply — '+turn.reply,''])),
    finding, section('Network results',metricLines.map(line => '- ' + line)),
    section(panel.querySelector('h3').textContent,[caption, '', ...roadLines.map(line => '- ' + line), '', get('flow-caption').textContent]),
    section('Why the model gives this result',[reason]),
    agentBriefing && section('Reporter agent’s reading',[agentBriefing]),
    section('Analysis method',[origin, ...stages.filter(s=>s && typeof s.name==='string').map(s=>'- '+s.name+(s.detail?' — '+s.detail:''))]),
    section('Inputs behind this estimate',evidence.map(([term,value]) => '- ' + term + ' — ' + value)),
    section('Scenario settings and solver checks',audit.map(([term,value]) => '- ' + term + ' — ' + value)),
    section('Source records', [...sources.map(([label,url]) => '- [' + label + '](' + url + ')'),
      '- [Street data © OpenStreetMap contributors](https://www.openstreetmap.org/copyright)'])
  ].filter(Boolean).join('\n\n');
}
