'use strict';
const $ = id => document.getElementById(id);
const fmt = (n, d = 0) => n.toLocaleString('en-US', {
  minimumFractionDigits: d,
  maximumFractionDigits: d
});
const signed = (n, d = 0) => (n >= 0 ? '+' : '−') + fmt(Math.abs(n), d);
const SOURCE = NETWORK.meta.source;
const METHOD = MODEL_PARAMETERS.sources.bpr;
const catalogueName = IS_CITY ? 'kl' : 'p120';
const streetIds = Object.keys(SEGMENTS).filter(id => id.startsWith('street:'))
  .sort((a,b) => SEGMENTS[a][0].localeCompare(SEGMENTS[b][0]));
const presets = Object.keys(SEGMENTS).filter(id => id.startsWith('block:'));
const streetsByName = new Map(streetIds.map(id => [streetKey(SEGMENTS[id][0]), id]));
const blocksByName = new Map();
for (const [id, [name]] of Object.entries(SEGMENTS)) {
  if (id.startsWith('street:')) continue;
  if (!blocksByName.has(name)) blocksByName.set(name, []);
  blocksByName.get(name).push(id);
}
const linkById = new Map(NETWORK.links.map(link => [link.id, link]));
const sortedLinks = [...NETWORK.links].sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
for (const id of streetIds) $('roadnames').append(new Option(SEGMENTS[id][0]));
for (const [id, items] of [['change', CHANGES], ['period', PERIODS]]) {
  for (const [key, value] of Object.entries(items)) $(id).add(new Option(Array.isArray(value) ? value[0] : value, key));
}
$('change').value = 'closure';
$('source-demand').textContent = IS_CITY
  ? 'Up to twelve junctions in the local study supply synthetic hourly trips. Each run identifies its study area.'
  : fmt(NETWORK.meta.zoneCount) + ' mapped origins and ' + fmt(NETWORK.meta.destinationCount) + ' destination junctions support the synthetic hourly demand.';
if (IS_CITY) {
  document.title = 'TrafficLens · Kuala Lumpur';
  $('map-location').textContent = 'Kuala Lumpur';
  $('catalog-switch').textContent = 'Use Bukit Bintang map';
  $('catalog-switch').href = '/';
  $('catalog-switch').hidden = false;
  $('roadsearch').setAttribute('aria-label', 'Search Kuala Lumpur streets or segment IDs');
  $('map').closest('.map-pane').setAttribute('aria-label', 'Kuala Lumpur scenario map');
  $('hint').textContent = 'Search Kuala Lumpur streets or select a block on the map';
  const sourceDialog = $('sourcesDialog');
  sourceDialog.querySelector('h3 + p').textContent =
    'The import clips OpenStreetMap roads from Geofabrik to the Kuala Lumpur Federal Territory boundary.';
  const districtSource = sourceDialog.querySelector('a[href*="dosm-malaysia"]');
  districtSource.textContent = 'Kuala Lumpur boundary';
  districtSource.href = 'https://www.openstreetmap.org/relation/2939672';
  sourceDialog.querySelector('a[href*="#map"]').href = districtSource.href;
}
let retainedScope = null, previousChange = '', customDemand = null;
function currentScope() {
  return $('segment').value === '@analyzed' ? retainedScope : {segment: $('segment').value};
}
function readSpec() {
  const spec = {...currentScope(), change: $('change').value, period: $('period').value};
  if (IS_CITY) spec.catalog = 'kl';
  if (customDemand?.period === spec.period) spec.tripCount = customDemand.trips;
  if (spec.change === 'speed' || spec.change === 'capacity') spec.value = $('value').valueAsNumber;
  return spec;
}
function addOptions(select, label, ids, title) {
  if (!ids.length) return;
  const group = document.createElement('optgroup');
  group.label = label;
  for (const id of ids) group.append(new Option(title(id), id));
  select.append(group);
}
function populateScopes(selected = '', analyzed = null, filter = '') {
  const select = $('segment');
  select.replaceChildren(new Option('Choose a street or block', ''));
  retainedScope = null;
  const name = SEGMENTS[selected]?.[0];
  const whole = name && streetsByName.get(streetKey(name));
  const search = streetKey(filter);
  const matches = id => !search || streetKey(SEGMENTS[id][0]).includes(search) || id.includes(filter);
  if (IS_CITY) {
    const ids = name ? blocksByName.get(name) || [] :
      Object.hasOwn(SEGMENTS,filter) && !filter.startsWith('street:') ? [filter] :
      search ? streetIds.filter(matches).flatMap(id => NETWORK.targets[id]) : [];
    addOptions(select, 'Kuala Lumpur blocks', [...new Set([...(selected ? [selected] : []), ...ids.slice(0,60)])],
      id => SEGMENTS[id][0] + ' · ' + SEGMENTS[id][1]);
    select.value = selected;
    return;
  }
  addOptions(select, 'Original example blocks', presets.filter(id => (name ? SEGMENTS[id][0] === name : matches(id))), id => SEGMENTS[id][0] + ' · ' + SEGMENTS[id][1]);
  addOptions(select, 'Whole mapped streets', name ? (whole ? [whole] : []) : streetIds.filter(matches), id => SEGMENTS[id][0] + ' · whole street');
  if (!name && /^\d{2}/.test(filter)) {
    const matching = sortedLinks.filter(link => link.inScope && link.id.startsWith(filter));
    addOptions(select, 'Matching segment IDs', matching.slice(0,100).map(link => link.id), id => SEGMENTS[id][0] + ' · ' + id);
  }
  if (name) addOptions(select, 'Individual segments', (blocksByName.get(name)||[]).filter(id => !id.startsWith('block:')), id => SEGMENTS[id][1] + ' · ' + id);
  if (analyzed && (analyzed.linkIds?.length || analyzed.segments?.length || analyzed.extent)) {
    retainedScope = {segment: selected};
    for (const key of ['segments','linkIds','extent']) if (analyzed[key]) retainedScope[key] = analyzed[key];
    select.add(new Option('Analyzed extent · ' + (analyzed.extent || 'combined selection'), '@analyzed'), 1);
    select.value = '@analyzed';
  } else select.value = selected;
}

function inspectOptions(term = '', id = '') {
  const select = $('inspect'), key = streetKey(term);
  const choices = [];
  if (id) choices.push(linkById.get(id));
  for (const link of sortedLinks) {
    if (choices.length >= 100) break;
    if (showingResult && inspectedStudy && !inspectedStudy.has(link.id)) continue;
    if (link.id !== id && (!key || streetKey(link.name).includes(key) || link.id.includes(term))) choices.push(link);
  }
  select.replaceChildren(new Option('Inspect a mapped segment', ''),
    ...choices.map(link => new Option(link.name + ' · ' + link.id, link.id)));
  select.value = id;
}
populateScopes();
let result, sourceQuestion = '',
  conversation = '',
  pendingClarification = null,
  placeContext = null,
  landmarkLookup = false,
  viewedRoad = '',
  resultThread = null,
  busy = false,
  ai = false,
  layer = 'Impact',
  report = '',
  findings = [],
  currentBrief;
let finishReveal;
let showingResult = false,
  inspected = '',
  inspectedStudy = null,
  sampleResult;
inspectOptions();

function turn(kind, message, place = null, roads = []) {
  const p = document.createElement('p');
  p.className = 'turn ' + kind;
  p.textContent = message;
  if (place) addRoadLinks(p, message, place, roads);
  $('messages').append(p);
  $('welcome').hidden = true;
  $('thread').scrollTop = $('thread').scrollHeight;
}

function addRoadLinks(p, message, place, roads) {
  const names = [...new Set([place.street, ...roads])].filter(name => name && streetsByName.has(streetKey(name)));
  if (!names.length) return;
  const buttonFor = name => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chat-road';
    button.textContent = name;
    button.setAttribute('aria-label', 'Show ' + name + ' on the map');
    button.onclick = () => {
      if (busy) return;
      if (!pendingClarification && !conversation) {
        const active = placeContext?.place_id === place.place_id ? placeContext : {place_id: place.place_id};
        clearFollowup({...active, street: name});
        if (active.pending_action && !$('question').value.trim()) {
          $('question').value = name;
          $('question').focus();
        }
      }
      viewedRoad = streetsByName.get(streetKey(name));
      closeDraft();
      networkMap.fit(NETWORK.targets[viewedRoad]);
      $('feedback').textContent = 'Map focused on ' + name + '.';
    };
    return button;
  };
  // Keep road names in their original sentences, including distance and frontage evidence.
  const mentions = names.map(name => ({name, at: message.indexOf(name)}))
    .filter(({at}) => at >= 0).sort((a,b) => a.at - b.at || b.name.length - a.name.length);
  p.replaceChildren();
  let offset = 0;
  for (const {name, at} of mentions) {
    if (at < offset) continue;
    p.append(message.slice(offset, at), buttonFor(name));
    offset = at + name.length;
  }
  p.append(message.slice(offset));
  const extra = roads.filter(name => names.includes(name) && !message.includes(name));
  if (extra.length) {
    p.append('\nNearby roads include ');
    extra.forEach((name, i) => p.append(i ? ', ' : '', buttonFor(name)));
    p.append('.');
  }
}

const trailLabels = {
  intent: {running: 'Understanding question…', done: 'Understood question', warning: 'Awaiting clarification'},
  selection: {done: 'Confirmed selected scenario'},
  data: {running: 'Reviewing mapped evidence…', done: 'Reviewed mapped evidence'},
  scenario: {running: 'Building scenario…', done: 'Built scenario'},
  simulation: {running: 'Simulating baseline and scenario…', done: 'Simulated, converged', warning: 'Simulation reached its iteration limit'},
  alternative: {running: 'Simulating alternative…', done: 'Simulated alternative, converged', warning: 'Alternative reached its iteration limit', error: 'Alternative could not run'},
  saved: {done: 'Reused the saved simulation'},
  briefing: {running: 'Writing briefing…', done: 'Briefing ready'},
  error: {error: 'Analysis could not finish'}
};

function beginTrail(inResult = false) {
  finishReveal?.();
  briefingStatus('');
  const trail = $('evidence-trail');
  trail.replaceChildren();
  if (inResult) $('brief-content').before(trail);
  else $('messages').append(trail);
  trail.hidden = false;
  if (inResult) trail.scrollIntoView({block: 'nearest'});
}

function updateTrail({stage, status, links, local}) {
  const trail = $('evidence-trail');
  const label = stage === 'network'
    ? `Loaded ${fmt(links)} ${local ? 'local road links' : 'road links'}`
    : trailLabels[stage]?.[status];
  if (!label) return;
  let row = trail.querySelector(`[data-stage="${stage}"]`);
  if (!row) {
    row = document.createElement('li');
    const icon = document.createElement('span');
    icon.className = 'evidence-icon';
    icon.setAttribute('aria-hidden', 'true');
    row.append(icon, document.createElement('span'));
    row.dataset.stage = stage;
    trail.append(row);
  }
  row.dataset.status = status;
  row.firstChild.textContent = status === 'done' ? '✓' : status === 'running' ? '' : '!';
  row.lastChild.textContent = label;
  if (trail.parentNode === $('messages')) {
    $('thread').scrollTop = $('thread').scrollHeight;
  }
}

function failTrail() {
  $('evidence-trail').querySelectorAll('[data-status="running"]').forEach(row => row.remove());
  updateTrail({stage: 'error', status: 'error'});
}

function showBlockOptions(options = []) {
  if (!options.length) return;
  const choices = document.createElement('div');
  choices.id = 'block-options';
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-label', 'Choose a road block');
  for (const {id, label} of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => {
      $('question').value = 'Use block ' + id;
      $('composer').requestSubmit();
    };
    choices.append(button);
  }
  $('messages').append(choices);
  $('thread').scrollTop = $('thread').scrollHeight;
}

function clearFollowup(place = null) {
  conversation = '';
  pendingClarification = null;
  placeContext = place;
  viewedRoad = '';
  $('block-options')?.remove();
  $('cancelReply').hidden = !place;
  $('question').placeholder = place?.pending_action ? 'Choose a nearby road…'
    : place ? 'Ask about this place or describe a change…' : 'Describe a street change…';
  $('promptLabel').textContent = place ? 'Follow up about this place' : 'Planning question';
}

function setBusy(value) {
  busy = value;
  for (const id of ['question', 'interpret', 'run', 'roadsearch', 'value', 'alternative-value', 'segment', 'change', 'period', 'clear', 'suggest', 'revise', 'fresh', 'sample', 'previewHere', 'cancelReply', 'compare', 'alternative', 'earlier-trips', 'report-followup', 'ask-reporter']) $(id).disabled = value;
  document.querySelectorAll('#examples button, .chat-road').forEach(b => b.disabled = value);
  $('composer').setAttribute('aria-busy', String(value));
}

function sync() {
  const spec = readSpec();
  if (!spec.segment) return;
  const ids = selectedLinks(spec);
  const targets = ids.map(id => linkById.get(id));
  const bus = $('change').querySelector('[value="bus"]');
  bus.disabled = !busEligible(spec.segment, ids);
  if (bus.disabled && spec.change === 'bus') $('change').value = 'capacity';
  const change = $('change').value;
  numericControl('value', 'valuewrap', 'valuelabel', change, change !== previousChange);
  previousChange = change;
  $('street').textContent = scopeTitle(spec);
  $('bounds').textContent = spec.extent || SEGMENTS[spec.segment][1];
  $('scope').textContent = scopeSummary(targets);
  $('demand').textContent = fmt(spec.tripCount ?? PERIODS[spec.period][1]) + ' synthetic trips · one modeled hour';
  $('run').textContent = $('change').value === 'closure' ? 'Run closure' : 'Run scenario';
}

function updateSurface() {
  const draft = Boolean($('segment').value);
  $('preview').hidden = !draft;
  $('hint').hidden = draft || showingResult;
  $('layerbar').hidden = draft || !showingResult;
  $('inspector').hidden = draft || !showingResult;
  $('results').hidden = !showingResult;
  $('inspectdetail').hidden = !inspected;
  document.querySelectorAll('[data-layer]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.layer === layer)));
  drawMap();
}

function scopeTitle(spec) {
  return [...new Set([spec.segment,...(spec.segments || [])].map(id => SEGMENTS[id][0]))].join(' + ');
}
function scopeSummary(links) {
  const length = links.reduce((sum, l) => sum + l.meters, 0);
  const direction = links.length === 1 ? (links[0].oneway ? 'One-way segment' : 'Both directions') : fmt(links.length) + ' mapped segments';
  return direction + ' · ' + (length < 1000 ? fmt(length) + ' m' : fmt(length / 1000, 2) + ' km');
}
function numericControl(id, wrap, label, change, reset) {
  const speed = change === 'speed', numeric = speed || change === 'capacity';
  $(wrap).hidden = !numeric;
  const input = $(id);
  input.required = numeric;
  if (!numeric) return;
  $(label).textContent = speed ? 'Speed cap (km/h)' : 'Car capacity reduction (%)';
  input.min = speed ? 5 : 1; input.max = speed ? 120 : 99;
  if (reset) input.value = speed ? 20 : 50;
}
function actionLabel(spec) {
  if (spec.change === 'speed') return (spec.value ?? 20) + ' km/h speed cap';
  if (spec.change === 'capacity') return (spec.value ?? 50) + '% capacity reduction';
  return CHANGES[spec.change];
}
function openDraft(id, analyzed = null) {
  if (busy || !Object.hasOwn(SEGMENTS, id)) return;
  if (placeContext) clearFollowup();
  customDemand = analyzed?.tripCount ? {period: analyzed.period, trips: analyzed.tripCount} : null;
  $('roadsearch').value = SEGMENTS[id][0];
  populateScopes(id, analyzed);
  sync();
  updateSurface();
  networkMap.fit(selectedLinks(currentScope()));
  $('welcome').hidden = true;
  let notice = $('draftNotice');
  if (!notice) {
    notice = document.createElement('p');
    notice.id = 'draftNotice';
    notice.className = 'turn event';
    $('messages').append(notice)
  }
  notice.textContent = 'Selected on map · ' + scopeTitle(currentScope()) + '. Review the extent, intervention and period.';
  $('thread').scrollTop = $('thread').scrollHeight;
  $('feedback').textContent = showingResult ? 'Previous result: ' + SEGMENTS[result.spec.segment][0] + ' · ' + CHANGES[result.spec.change] + '.' : '';
}

function closeDraft() {
  customDemand = null;
  $('draftNotice')?.remove();
  if (!showingResult && !$('messages').childElementCount) $('welcome').hidden = false;
  $('roadsearch').value = '';
  populateScopes();
  $('feedback').textContent = '';
  updateSurface();
}
$('roadsearch').oninput = () => {
  const text = $('roadsearch').value.trim();
  const exact = Object.hasOwn(SEGMENTS,text) ? text : streetsByName.get(streetKey(text));
  if (exact && (!IS_CITY || !exact.startsWith('street:'))) openDraft(exact);
  else {
    $('draftNotice')?.remove();
    populateScopes('', null, text);
    if (!showingResult && !$('messages').childElementCount) $('welcome').hidden = false;
    updateSurface();
  }
};
$('segment').onchange = () => {
  const scope = currentScope();
  if (scope.segment) openDraft(scope.segment, scope);
  else closeDraft();
};
for (const id of ['change', 'period']) $(id).onchange = () => {
  if (id === 'period') customDemand = null;
  sync();
  drawMap()
};
$('clear').onclick = () => {
  closeDraft();
  $('segment').focus()
};
$('revise').onclick = () => {
  $('change').value = result.spec.change;
  $('period').value = result.spec.period;
  openDraft(result.spec.segment, result.spec);
  if (result.spec.value != null) $('value').value = result.spec.value;
  $('change').focus();
};
$('fresh').onclick = () => {
  finishReveal?.();
  $('evidence-trail').hidden = true;
  clearFollowup();
  $('thread').append($('results'));
  $('messages').replaceChildren();
  $('question').value = '';
  $('welcome').hidden = false;
  showingResult = false;
  resultThread = null;
  $('report-question').hidden = true;
  inspected = '';
  $('inspect').value = '';
  $('change').value = 'closure';
  $('period').value = 'weekend';
  closeDraft();
  networkMap.overview();
  $('question').focus();
};

function useExample(question) {
  clearFollowup();
  $('question').value = question;
  $('question').focus();
  $('feedback').textContent = '';
}
$('suggest').onclick = () => useExample('Close Jalan Alor on weekends.');
document.querySelectorAll('[data-dialog]').forEach(b => b.onclick = () => $(b.dataset.dialog).showModal());
document.querySelectorAll('dialog .dismiss').forEach(b => b.onclick = () => b.closest('dialog').close());
const modeReady = location.protocol.startsWith('http') ?
  fetch('/api/status').then(r => r.json()).then(s => {
    if (s.city_catalog) $('catalog-switch').hidden = false;
    ai = s.ai === true;
    landmarkLookup = s.landmark_lookup === true;
    $('mode').textContent = ai ? 'LangGraph · OpenAI analysis' : 'Local analysis'
  }).catch(() => {}) :
  Promise.resolve();

let solverWorker = null;
async function localSimulation(spec) {
  // Workers require a same-origin URL. Direct file opening uses the identical solver.
  if (location.protocol === 'file:') return simulate(spec, updateTrail);
  if (!solverWorker) solverWorker = new Worker('solver-worker.js' + (IS_CITY ? '?catalog=kl' : ''));
  return new Promise((resolve,reject) => {
    solverWorker.onmessage = ({data}) => {
      if (data.progress) updateTrail(data.progress);
      else if (data.error) reject(Error(data.error));
      else resolve(hydrate(data.result));
    };
    solverWorker.onerror = () => {
      solverWorker.terminate();
      solverWorker = null;
      reject(Error('The local solver could not finish. Retry the scenario.'));
    };
    solverWorker.postMessage(spec);
  });
}
function hydrate(run) {
  if (!run || run.links) return run;
  const flows = new Map(run.linkFlows.map(([id, before, after]) => [id, [before,after]]));
  const geometry = run.study ? run.study.linkIds.map(id => linkById.get(id)).filter(Boolean) : NETWORK.links;
  const links = geometry.map(link => {
    const [before, after] = flows.get(link.id) || [0,0];
    return {...link,before,after,delta:after-before};
  });
  const {linkFlows, ...rest} = run;
  return {...rest, links};
}

async function requestWorkflow(payload) {
  const response = await fetch('/api/analyze', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Accept: 'application/x-ndjson'},
    body: JSON.stringify({...payload, catalog: catalogueName})
  });
  const fail = (status, outcome) => {
    const error = new Error(outcome.error || outcome.clarification || 'The analysis could not finish.');
    error.expired = status === 409;
    throw error;
  };
  if (response.ok && response.headers.get('Content-Type')?.startsWith('application/x-ndjson')) {
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) !== -1) {
        const message = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (message.event === 'progress') updateTrail(message);
        if (message.event === 'result') return hydrateOutcome(message.outcome);
        if (message.event === 'error') fail(message.status, message.outcome);
      }
    }
    return fail(502, {error: 'The connection ended before analysis finished. Try again.'});
  }
  if (!response.headers.get('Content-Type')?.startsWith('application/json')) fail(response.status, {});
  const outcome = await response.json();
  if (!response.ok) fail(response.status, outcome);
  return hydrateOutcome(outcome);
}

function hydrateOutcome(outcome) {
  if (outcome.result) outcome.result = hydrate(outcome.result);
  if (outcome.comparison?.run) outcome.comparison.run = hydrate(outcome.comparison.run);
  return outcome;
}

async function localLandmark(question) {
  const response = await fetch('/api/landmark', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({question, place_context: placeContext})
  });
  const outcome = await response.json();
  if (!response.ok) throw Error(outcome.error || 'The map lookup could not finish.');
  return outcome;
}

$('composer').onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const text = $('question').value.trim();
  if (!text) {
    $('question').focus();
    return
  }
  let q = conversation ? conversation + '\nPlanner: ' + text : text;
  if (q.length > 4000) {
    $('feedback').textContent = 'Start a new question summarizing the intended scenario.';
    return
  }
  viewedRoad = '';
  closeDraft();
  $('block-options')?.remove();
  turn('user', text);
  beginTrail();
  updateTrail({stage:'intent',status:'running'});
  setBusy(true);
  $('feedback').textContent = 'Analyzing your question…';
  try {
    await modeReady;
    let outcome;
    if (ai) {
      outcome = await requestWorkflow(pendingClarification
        ? {action: 'resume', ...pendingClarification, question: text}
        : {action: 'analyze', question: text, place_context: placeContext});
    } else {
      const lookup = landmarkLookup && !conversation ? await localLandmark(text) : {};
      q = lookup.planning_question || q;
      outcome = lookup.answer ? lookup : offlinePlan(q, {streetIds, landmarkLookup});
      if (outcome.spec) {
        updateTrail({stage:'intent',status:'done'});
        outcome = {result: await localSimulation(outcome.spec)};
      }
    }
    if (outcome.clarification) {
      placeContext = null;
      updateTrail({stage:'intent',status:'warning'});
      if (ai) {
        pendingClarification = {thread_id: outcome.thread_id, interrupt_id: outcome.interrupt_id};
      } else {
        conversation = q + '\nReviewer: ' + outcome.clarification;
      }
      $('cancelReply').hidden = false;
      turn('assistant', outcome.clarification);
      showBlockOptions(outcome.block_options);
      $('question').placeholder = 'Reply to the clarification…';
      $('promptLabel').textContent = 'Your clarification';
      $('feedback').textContent = showingResult ? 'The map still shows the previous run.' : 'Awaiting your clarification.';
    } else if (outcome.answer) {
      updateTrail({stage:'intent',status:'done'});
      clearFollowup(outcome.place_context);
      turn('assistant', outcome.answer, placeContext, outcome.nearby_roads);
      $('feedback').textContent = 'Planning question answered.';
    } else if (outcome.result) {
      applyResult(outcome.result, outcome.question || q, {workflow: outcome});
      clearFollowup();
      $('feedback').textContent = 'Analysis complete.';
    } else throw Error('The server returned an incomplete analysis.');
    $('question').value = '';
  } catch (e) {
    failTrail();
    if (e.expired) clearFollowup();
    $('feedback').textContent = e.message
  } finally {
    setBusy(false);
    $('question').focus()
  }
};
$('question').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('composer').requestSubmit()
  }
};
$('preview').onsubmit = async event => {
  event.preventDefault();
  if (busy || !$('segment').value) return;
  const spec = readSpec();
  clearFollowup();
  beginTrail();
  setBusy(true);
  $('feedback').textContent = 'Running the selected scenario…';
  try {
    await modeReady;
    if (!ai) updateTrail({stage:'selection',status:'done'});
    const outcome = ai
      ? await requestWorkflow({action: 'manual', catalog: catalogueName, spec})
      : {result: await localSimulation(spec)};
    turn('event', 'Selected on map · ' + SEGMENTS[spec.segment][0]);
    applyResult(outcome.result, '', {workflow: outcome});
    $('feedback').textContent = 'Scenario complete.';
  } catch (error) {
    failTrail();
    $('feedback').textContent = error.message;
  } finally {
    setBusy(false);
  }
};

const networkMap = createNetworkMap(id => {
  if (busy) return;
  if (showingResult && !$('segment').value && (!inspectedStudy || inspectedStudy.has(id))) inspect(id);
  else openDraft(id);
});
function inspect(id) {
  inspected = id;
  inspectOptions($('inspectsearch').value, id);
  $('inspectdetail').hidden = !id;
  if (id) {
    const l = result.links.find(row => row.id === id);
    $('inspectname').textContent = l.name + ' · ' + limits(l);
    $('inspectvalues').textContent = fmt(l.before,1) + ' baseline → ' + fmt(l.after,1) + ' with change (' + signed(l.delta,1) + ' veh/h)';
    $('previewHere').hidden = !Object.hasOwn(SEGMENTS, id);
    networkMap.fit([id]);
  }
  drawMap();
}
$('inspectsearch').oninput = () => inspect('');
$('inspect').onchange = () => inspect($('inspect').value);
$('previewHere').onclick = () => openDraft(inspected);
function drawMap() {
  const draft = currentScope(), current = showingResult && !draft.segment ? result : null;
  const ids = draft.segment ? selectedLinks(draft) : current?.targetIds || NETWORK.targets[viewedRoad] || [];
  networkMap.update(current, ids, layer, current ? inspected : '');
  $('legend').innerHTML = layer === 'Impact'
    ? '<b>Volume change · veh/h</b><i style="color:#c45c17"></i>Increase <i style="color:#3773a5;border-top-style:dashed"></i>Decrease'
    : '<b>Modeled volume · veh/h</b>Wider lines carry more traffic';
  if (current && layer !== 'Baseline') $('legend').append(document.createTextNode(current.spec.change === 'closure' ? ' · Hatched: closed' : ' · Dashed outline: intervention'));
}
for (const btn of document.querySelectorAll('[data-layer]')) btn.onclick = () => {
  layer = btn.dataset.layer;
  updateSurface();
};
const limits = link => link.limits || ('Junction ' + link.a + ' – ' + link.b);
const meanSeconds = run => run.servedTrips > 0 ? run.minutes * 60 / run.servedTrips : null;
const metricText = (n, d) => n == null ? '—' : fmt(n,d);

function render() {
  const {
    spec,
    base,
    after,
    links,
    trips, study
  } = result;
  const targets = result.targetIds.map(id => linkById.get(id));
  const baselineOnly = spec.change === 'baseline';
  const title = scopeTitle(spec) + ' · ' + actionLabel(spec).toLowerCase();
  $('title').textContent = title;
  $('subtitle').textContent = (spec.extent || SEGMENTS[spec.segment][1]) + '  /  ' + scopeSummary(targets) + '  /  ' + PERIODS[spec.period][0] + '  /  One modelled hour  /  Synthetic demand';
  const converged = assignmentConverged(result);
  $('convergence').textContent = converged ? '● Model converged' : '● Iteration limit reached';
  const metrics = [
    ['Mean completed car trip', meanSeconds(after), meanSeconds(base), 'sec', 1],
    ['Total travel time', after.minutes / 60, base.minutes / 60, 'veh·h', 2],
    ['Distance travelled', after.km, base.km, 'veh·km', 1]
  ];
  $('metrics').innerHTML = metrics.map(([name, a, b, unit, d]) => '<div><div class="metricname">' + name + '</div><div class="metricval">' + metricText(a, d) + ' <span>' + unit + '</span></div><small>' + (a != null && b > 0 ? signed((a / b - 1) * 100, 1) + '% vs baseline · ' : 'Baseline ') + metricText(b, d) + ' ' + unit + '</small></div>').join('');
  $('table-title').textContent = baselineOnly ? 'Busiest selected segments' : 'Largest traffic shifts';
  const columns = baselineOnly ? ['Segment','Length','Estimated flow'] : ['Segment','Before','After','Change'];
  const header = $('rows').closest('table').tHead.rows[0];
  header.replaceChildren(...columns.map(label => {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    return cell;
  }));
  const targetSet = new Set(result.targetIds);
  const ranked = baselineOnly ? links.filter(l => targetSet.has(l.id)).sort((a,b) => b.before-a.before).slice(0,5) : [...links].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).filter(l => Math.abs(l.delta) >= .5).slice(0, 5);
  $('rows').replaceChildren();
  for (const l of ranked) {
    const row = $('rows').insertRow(),
      cell = row.insertCell();
    const button = document.createElement('button');
    button.className = 'row-link';
    button.textContent = l.name;
    button.onclick = () => {
      if ($('segment').value) closeDraft();
      inspect(l.id);
      $('inspect').focus()
    };
    cell.append(button);
    const sub = document.createElement('small');
    sub.textContent = limits(l);
    cell.append(sub);
    if (baselineOnly) {
      row.insertCell().textContent = fmt(l.meters) + ' m';
      row.insertCell().textContent = fmt(l.before);
      continue;
    }
    for (const value of [l.before, l.after]) row.insertCell().textContent = fmt(value);
    const d = row.insertCell();
    d.textContent = signed(l.delta);
    d.className = l.delta > 0 ? 'gain' : 'loss';
  }
  if (!ranked.length) {
    const cell = $('rows').insertRow().insertCell();
    cell.colSpan = columns.length;
    cell.textContent = 'All segment changes are below 0.5 veh/h.';
  }
  const {meta} = NETWORK;
  const describeRun = run => fmt(run.servedTrips,2) + ' served · ' + fmt(run.unservedTrips,2) + ' without a route · ' + run.iter + ' iterations · gap ' + run.gap.toExponential(3);
  const laneTags = targets.filter(l => l.taggedLanes || l.taggedForwardLanes || l.taggedBackwardLanes);
  const speedTags = targets.filter(l => l.taggedSpeed || l.taggedForwardSpeed || l.taggedBackwardSpeed);
  const auditLines = [
    'Study area · ' + meta.region + (study ? ' · within about ' + study.radiusKm + ' km of the block' : ' · ' + fmt(meta.districtLinks) + ' in-district segments'),
    'Routing network · ' + fmt(links.length) + (study ? ' local segments' : ' segments including the surrounding buffer'),
    'Edit · ' + actionLabel(spec) + ' · ' + scopeTitle(spec),
    'Extent · ' + (spec.extent || SEGMENTS[spec.segment][1]) + ' · ' + scopeSummary(targets),
    'Target segments · ' + result.targetIds.join(', '),
    'Target OSM ways · ' + [...new Set(targets.map(l => l.way))].join(', '),
    'Direction · ' + fmt(targets.filter(l => l.oneway).length) + ' of ' + fmt(targets.length) + ' segments are one-way',
    'Lane input · ' + fmt(laneTags.length) + ' selected segments with mapped lane counts',
    'Speed input · ' + fmt(speedTags.length) + ' selected segments with mapped speed limits',
    'Demand · ' + fmt(trips) + ' synthetic trips from ' + fmt(study?.zoneCount ?? meta.zoneCount) + ' origins to ' + fmt(study?.zoneCount ?? meta.destinationCount) + ' possible destination junctions',
    'Gravity weights · exp(−0.35 × free-flow minutes)',
    'Congestion · BPR α=' + MODEL_PARAMETERS.bpr.alpha + ', β=' + MODEL_PARAMETERS.bpr.beta,
    'Solver · Frank–Wolfe, target gap ' + (study?.targetGap ?? GAP) + ', cap ' + (study?.iterationLimit ?? LIMIT),
    'Baseline · ' + describeRun(base),
    'Scenario · ' + describeRun(after),
    'Time and distance cover served trips. Convergence measures numerical fit.'
  ];
  if (result.affectedDrivers) {
    auditLines.push('Affected drivers · Baseline route shares count each trip once across all changed segments. The delay compares the quickest modeled times before and after for the same reachable trips, weighted by baseline use. The solver checks convergence across the network. Trips that lose their route are counted separately.');
  }
  for (const [key,label,unit] of [['speed','Free-flow speed','km/h'],['capacity','Directional capacity','veh/h']]) {
    const before = [], scenario = [];
    for (const link of targets) for (const direction of link.oneway ? ['forward'] : ['forward','backward']) {
      before.push(linkParameters(link,direction)[key]);
      scenario.push(linkParameters(link,direction,spec.change,spec.value)[key]);
    }
    const range = values => {
      const min = Math.min(...values), max = Math.max(...values);
      return min === max ? fmt(min,1) : fmt(min,1) + '–' + fmt(max,1);
    };
    auditLines.push(label + ' · baseline ' + range(before) + ' → scenario ' + (spec.change === 'closure' && key === 'speed' ? 'closed' : range(scenario) + ' ' + unit));
  }
  if (targets.length === 1 && targets[0].taggedLanes) auditLines.push('OSM lanes · ' + targets[0].taggedLanes + ' tagged lanes');
  const audit = auditLines.join('\n');
  $('audit').textContent = audit;
  const boundarySource = (study ? 'Kuala Lumpur Federal Territory. ' : 'DOSM P.120 Bukit Bintang. ') + meta.boundarySource;
  report = ['# TrafficLens | ' + title, sourceQuestion ? 'Planning question: ' + sourceQuestion : 'Configured scenario', $('subtitle').textContent, '## Results', ...metrics.map(([n, a, b, u, d]) => n + ': ' + metricText(b, d) + ' → ' + metricText(a, d) + ' ' + u), '## ' + $('table-title').textContent, ...ranked.map(l => l.name + ' (' + limits(l) + '): ' + fmt(l.before) + ' → ' + fmt(l.after) + ' veh/h'), '## Model and provenance', audit, 'Mapped inputs: © OpenStreetMap contributors (ODbL). Road geometry, junction locations, directions, classes and available lane and speed tags. Data snapshot ' + (meta.latestEdit.slice(0,10) || 'date unavailable') + '.', SOURCE, 'Study boundary: ' + boundarySource, 'Synthetic inputs: hourly trip totals, origin sampling, demand weights, default lane counts, speeds and capacities. No observed traffic counts or calibration.', 'Computed: all before/after flow, time and distance metrics.', 'Method reference: ' + METHOD].join('\n\n');
}

function showBriefing(briefing) {
  finishReveal?.();
  const {evidence, ai: generated} = briefing;
  const selected = new Map((briefing.findings || []).map(finding => [finding.evidence_id, finding.explanation]));
  findings = orderedFindings(evidence, generated ? [...selected.keys()] : Object.keys(evidence)).map(id => {
    const explanation = selected.get(id);
    return explanation ? `${explanation} ${evidence[id]}` : evidence[id];
  });
  $('report-evidence').replaceChildren(...findings.map(text => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  currentBrief = compactBrief(briefing);
  const {headline, items, assumptions} = currentBrief;
  $('report-headline').hidden = !headline;
  const blocks = [[$('report-headline'), headline]];
  $('findings').replaceChildren();
  for (const [label, text] of items) {
    const item = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = label + '. ';
    const content = document.createElement('span');
    item.append(title, content);
    $('findings').append(item);
    blocks.push([content, text, item]);
  }
  blocks.push([$('report-assumptions'), assumptions]);
  $('report-assumptions').hidden = !assumptions;
  briefingStatus('');
  revealBrief(blocks);
}

function briefingStatus(message, visible = false) {
  const status = $('report-status');
  status.classList.toggle('sr', !visible);
  status.textContent = message;
}

function revealBrief(blocks) {
  const content = $('brief-content');
  const active = blocks.filter(([, text]) => text);
  for (const [node, , row] of blocks) {
    node.textContent = '';
    if (row) row.hidden = true;
  }
  const render = count => {
    for (const [node, text, row] of active) {
      if (row) row.hidden = count <= 0;
      node.textContent = text.slice(0, Math.max(count, 0));
      count -= text.length;
    }
  };
  const total = active.reduce((sum, [, text]) => sum + text.length, 0);
  let frame;
  finishReveal = () => {
    cancelAnimationFrame(frame);
    render(total);
    content.removeAttribute('aria-hidden');
    updateTrail({stage: 'briefing', status: 'done'});
    briefingStatus('Briefing ready.');
    finishReveal = null;
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    finishReveal();
    return;
  }
  updateTrail({stage: 'briefing', status: 'running'});
  content.setAttribute('aria-hidden', 'true');
  const start = performance.now();
  const duration = Math.min(2000, Math.max(550, total * 5));
  const tick = now => {
    const progress = (now - start) / duration;
    if (progress >= 1) finishReveal();
    else {
      render(Math.floor(progress * total));
      frame = requestAnimationFrame(tick);
    }
  };
  frame = requestAnimationFrame(tick);
}

function fullReport() {
  const {headline, items, assumptions} = currentBrief;
  const summary = items.map(([label, text]) => `- **${label}.** ${text}`).join('\n');
  const [title, ...details] = report.split('\n\n');
  return [title, '## Impact briefing', headline, summary, assumptions, ...details, '## Briefing evidence',
    findings.map(text => '- ' + text).join('\n')]
    .filter(Boolean).join('\n\n');
}

function resetComparison() {
  const options = Object.entries(CHANGES).filter(([change]) =>
    change !== 'baseline' && (change !== result.spec.change || ['speed','capacity'].includes(change)) &&
    (change !== 'bus' || busEligible(result.spec.segment, result.targetIds))
  );
  $('alternative').replaceChildren(
    new Option('Start one hour earlier', 'earlier'),
    ...options.map(([id, label]) => new Option(label, id))
  );
  $('alternative-value-wrap').hidden = true;
  $('earlier-input').hidden = false;
  $('earlier-trips').value = '';
  $('compare-controls').open = false;
}

$('alternative').onchange = () => {
  const change = $('alternative').value;
  $('earlier-input').hidden = change !== 'earlier';
  numericControl('alternative-value','alternative-value-wrap','alternative-value-label',change,true);
};

$('compare').onclick = async () => {
  if (busy) return;
  const change = $('alternative').value;
  const earlier = change === 'earlier';
  const alternative = {change};
  if (['speed','capacity'].includes(change)) {
    const input = $('alternative-value');
    if (!input.reportValidity()) return;
    alternative.value = input.valueAsNumber;
    if (change === result.spec.change && alternative.value === (result.spec.value ?? (change === 'speed' ? 20 : 50))) {
      $('report-status').textContent = 'Choose a different value to compare this intervention.';
      return;
    }
  }
  if (earlier) {
    const input = $('earlier-trips');
    if (!input.value || !input.checkValidity() || !Number.isSafeInteger(input.valueAsNumber)) {
      input.setCustomValidity('Enter a positive whole-number trip estimate for the earlier hour.');
      input.reportValidity();
      input.setCustomValidity('');
      return;
    }
    alternative.trip_count = input.valueAsNumber;
  }

  setBusy(true);
  beginTrail(true);
  try {
    await modeReady;
    if (ai) {
      const outcome = await requestWorkflow(resultThread
        ? {action: 'compare', thread_id: resultThread, alternative}
        : {action: 'manual', catalog: catalogueName, spec: result.spec, alternative});
      resultThread = outcome.thread_id;
      $('report-question').hidden = false;
      showBriefing(outcome.report);
      if (outcome.comparison_error) briefingStatus(outcome.comparison_error, true);
    } else {
      const {value: primaryValue,...scope} = result.spec;
      const spec = earlier
        ? {...result.spec, tripCount: alternative.trip_count}
        : {...scope, ...alternative};
      const evidence = briefingEvidence(result, {
        run: await localSimulation(spec), earlier,
        label: earlier ? 'One hour earlier under the supplied demand estimate' : actionLabel(spec)
      });
      showBriefing({evidence, compared:true});
    }
  } catch (error) {
    if (error.expired) {
      resultThread = null;
      $('report-question').hidden = true;
    }
    failTrail();
    briefingStatus(error.message, true);
  } finally {
    setBusy(false);
  }
};

$('report-question').onsubmit = async event => {
  event.preventDefault();
  const question = $('report-followup').value.trim();
  if (busy || !resultThread || !question) return;
  $('topicsDialog').close();
  turn('user', question);
  setBusy(true);
  beginTrail(true);
  try {
    const outcome = await requestWorkflow({action: 'explain', thread_id: resultThread, question});
    showBriefing(outcome.report);
    $('report-followup').value = '';
    $('report-headline').closest('.briefing').scrollIntoView({block: 'nearest'});
  } catch (error) {
    if (error.expired) {
      resultThread = null;
      $('report-question').hidden = true;
    }
    failTrail();
    briefingStatus(error.message, true);
    $('feedback').textContent = error.message;
  } finally {
    setBusy(false);
  }
};

function applyResult(next, question, {
  sample = false, workflow = null
} = {}) {
  $('draftNotice')?.remove();
  const card = $('results');
  if (showingResult) {
    const previous = document.createElement('p');
    previous.className = 'turn assistant';
    previous.textContent = $('title').textContent + ' · ' + PERIODS[result.spec.period][0] + ' · ' + fmt(result.trips) + ' synthetic trips.';
    card.before(previous);
  }
  result = hydrate(next);
  inspectedStudy = result.study ? new Set(result.study.linkIds) : null;
  result.targetIds ||= selectedLinks(result.spec);
  const stages = workflow?.stages || workflow?.trace || [];
  $('workflow-stages').replaceChildren(...stages.map(stage => {
    const item = document.createElement('li');
    item.textContent = typeof stage === 'string' ? stage : [stage.name, stage.detail].filter(Boolean).join(' · ');
    return item;
  }));
  $('workflow-record').hidden = !stages.length;
  resultThread = workflow?.thread_id || null;
  sourceQuestion = question;
  showingResult = true;
  inspected = '';
  layer = result.spec.change === 'baseline' ? 'Baseline' : 'Impact';
  for (const button of document.querySelectorAll('[data-layer]')) button.disabled = result.spec.change === 'baseline' && button.dataset.layer !== 'Baseline';
  $('roadsearch').value = '';
  $('inspectsearch').value = '';
  populateScopes();
  inspectOptions();
  $('inspect').value = '';
  $('change').value = result.spec.change;
  $('period').value = result.spec.period;
  $('welcome').hidden = true;
  $('samplelabel').hidden = !sample;
  $('brief-content').before($('evidence-trail'));
  $('messages').append(card);
  render();
  resetComparison();
  $('report-followup').value = '';
  $('report-question').hidden = !resultThread;
  showBriefing(workflow?.report || {evidence: briefingEvidence(result)});
  updateSurface();
  networkMap.fit(result.targetIds);
  const thread = $('thread');
  thread.scrollTop += card.getBoundingClientRect().top - thread.getBoundingClientRect().top - 20;
}
$('sample').onclick = async () => {
  if (busy) return;
  clearFollowup();
  beginTrail();
  setBusy(true);
  $('feedback').textContent = 'Computing the sample scenario…';
  try {
    const segment = IS_CITY ? NETWORK.targets['street:Jalan Alor']?.[0] : 'block:182295691-0';
    sampleResult ||= await localSimulation({segment,change:'closure',period:'weekend',...(IS_CITY ? {catalog:'kl'} : {})});
    applyResult(sampleResult, '', {sample:true});
    $('feedback').textContent = 'Sample scenario complete.';
  } catch (error) {
    $('feedback').textContent = error.message;
  } finally {
    setBusy(false);
    $('question').focus();
  }
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(fullReport());
    $('feedback').textContent = 'Briefing copied.'
  } catch {
    $('feedback').textContent = 'Clipboard unavailable. Use Export briefing to save the Markdown file.'
  }
};
$('export').onclick = () => {
  const url = URL.createObjectURL(new Blob([fullReport()], {
    type: 'text/markdown;charset=utf-8'
  }));
  const a = document.createElement('a');
  a.href = url;
  a.download = ('TrafficLens-' + result.spec.segment + '-' + result.spec.change + '-' + result.spec.period).replace(/[^\w.-]+/g,'-') + '.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};
updateSurface();


for (const [question, expected] of [
    ['Could we use Jalan Alor for a marathon on Saturday midday?', 'When asked about car access, reply “No cars on that block.”'],
    ['Convert one lane of Jalan Mesui to a bus lane in the morning peak.', 'Check the one-way, two-lane source tag in Model details.'],
    ['Limit Jalan Bedara to 20 km/h in the evening peak.', 'Compare mean trip time against the baseline.'],
    ['Close Jalan Sahabat.', 'Expect a request for the missing period.']
  ]) {
  const line = document.createElement('p'),
    button = document.createElement('button');
  button.className = 'textbtn';
  button.textContent = question;
  button.onclick = () => {
    $('examplesDialog').close();
    useExample(question)
  };
  line.append(button, document.createTextNode(' ' + expected));
  $('examples').append(line);
}

const districtPractice = document.createElement('details');
const practiceTitle = document.createElement('summary');
practiceTitle.textContent = 'District planning examples';
const practiceCases = document.createElement('div');
renderExamples(practiceCases, question => {
  $('examplesDialog').close();
  useExample(question);
});
districtPractice.append(practiceTitle, practiceCases);
$('examples').append(districtPractice);

$('cancelReply').onclick = () => {
  clearFollowup();
  drawMap();
  $('question').value = '';
  $('feedback').textContent = 'Ready for a new planning question.';
  $('question').focus()
};

for (const button of document.querySelectorAll('[data-topic]')) {
  button.onclick = () => {
    const {
      spec,
      trips,
      links,
      base,
      after
    } = result;
    let answer;
    switch (button.dataset.topic) {
      case 'demand':
        answer = fmt(trips) + ' requested synthetic car trips from ' + fmt(result.study?.zoneCount ?? NETWORK.meta.zoneCount) + ' origins for ' + PERIODS[spec.period][0].toLowerCase() + '. The baseline serves ' + fmt(base.servedTrips,2) + ' trips and the scenario serves ' + fmt(after.servedTrips,2) + '.';
        break;
      case 'time': {
        const evidence = briefingEvidence(result);
        answer = [evidence.solver, evidence.affected_drivers, evidence.travel_time,
          evidence.accessibility, evidence.baseline_conditions].filter(Boolean).join(' ');
        break;
      }
      case 'shift': {
        const top = links.reduce((best, l) => l.delta > best.delta ? l : best);
        answer = top.delta >= .5 ? top.name + ' (' + limits(top) + ') gains ' + fmt(top.delta) + ' vehicles per hour.' : 'No mapped segment gains at least 0.5 vehicles per hour.';
        break;
      }
    }
    $('topicsDialog').close();
    turn('user', button.textContent);
    turn('assistant', answer);
  };
}
