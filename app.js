'use strict';
const $ = id => document.getElementById(id);
const fmt = (n, d = 0) => n.toLocaleString('en-US', {
  minimumFractionDigits: d,
  maximumFractionDigits: d
});
const signed = (n, d = 0) => (n >= 0 ? '+' : '−') + fmt(Math.abs(n), d);
const SOURCE = 'https://api.openstreetmap.org/api/0.6/map?bbox=101.7060,3.1433,101.7120,3.1494';
const METHOD = 'https://www.aequilibrae.com/docs/python/v1.5.2/traffic_assignment/traffic_assignment_insights.html';
for (const [id, items] of [
    ['segment', SEGMENTS],
    ['change', CHANGES],
    ['period', PERIODS]
  ]) {
  for (const [key, value] of Object.entries(items)) $(id).add(new Option(Array.isArray(value) ? value[0] : value, key));
}
const linkById = new Map(NETWORK.links.map(l => [l.id, l]));
for (const l of [...NETWORK.links].sort((a, b) => a.name.localeCompare(b.name))) {
  $('inspect').add(new Option(l.name + ' · ' + l.id, l.id));
}
const readSpec = () => Object.fromEntries(['segment', 'change', 'period'].map(k => [k, $(k).value]));
let result, sourceQuestion = '',
  conversation = '',
  pendingClarification = null,
  resultThread = null,
  busy = false,
  ai = false,
  layer = 'Impact',
  report = '',
  findings = [],
  headline = '';
let showingResult = false,
  inspected = '',
  sampleResult;

function turn(kind, message) {
  const p = document.createElement('p');
  p.className = 'turn ' + kind;
  p.textContent = message;
  $('messages').append(p);
  $('welcome').hidden = true;
  $('thread').scrollTop = $('thread').scrollHeight;
}

function clearFollowup() {
  conversation = '';
  pendingClarification = null;
  $('cancelReply').hidden = true;
  $('question').placeholder = 'Describe a street change…';
  $('promptLabel').textContent = 'Planning question';
}

function setBusy(value) {
  busy = value;
  for (const id of ['question', 'interpret', 'run', 'segment', 'change', 'period', 'clear', 'suggest', 'revise', 'fresh', 'sample', 'previewHere', 'cancelReply', 'compare', 'alternative', 'earlier-trips', 'report-followup', 'ask-reporter']) $(id).disabled = value;
  document.querySelectorAll('#examples button').forEach(b => b.disabled = value);
  $('composer').setAttribute('aria-busy', String(value));
}

function sync() {
  const spec = readSpec();
  if (!spec.segment) return;
  const street = SEGMENTS[spec.segment],
    target = linkById.get(spec.segment);
  const bus = $('change').querySelector('[value="bus"]');
  bus.disabled = spec.segment !== '472212637-0';
  if (bus.disabled && spec.change === 'bus') $('change').value = 'capacity';
  $('street').textContent = street[0];
  $('bounds').textContent = street[1];
  $('scope').textContent = (target.oneway ? 'One-way segment' : 'Both directions') + ' · ' + fmt(target.meters) + ' m';
  $('demand').textContent = fmt(PERIODS[spec.period][1]) + ' synthetic trips · one modeled hour';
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

function openDraft(id) {
  if (busy || !Object.hasOwn(SEGMENTS, id)) return;
  $('segment').value = id;
  sync();
  updateSurface();
  revealSegment(id);
  $('welcome').hidden = true;
  let notice = $('draftNotice');
  if (!notice) {
    notice = document.createElement('p');
    notice.id = 'draftNotice';
    notice.className = 'turn event';
    $('messages').append(notice)
  }
  notice.textContent = 'Selected on map · ' + SEGMENTS[id][0] + '. Review the block, intervention and period.';
  $('thread').scrollTop = $('thread').scrollHeight;
  $('feedback').textContent = showingResult ? 'Previous result: ' + SEGMENTS[result.spec.segment][0] + ' · ' + CHANGES[result.spec.change] + '.' : '';
}

function closeDraft() {
  $('draftNotice')?.remove();
  if (!showingResult && !$('messages').childElementCount) $('welcome').hidden = false;
  $('segment').value = '';
  $('feedback').textContent = '';
  updateSurface();
}
$('segment').onchange = () => $('segment').value ? openDraft($('segment').value) : closeDraft();
for (const id of ['change', 'period']) $(id).onchange = () => {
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
  openDraft(result.spec.segment);
  $('change').focus();
};
$('fresh').onclick = () => {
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
  fitMap();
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
    ai = s.ai === true;
    $('mode').textContent = ai ? 'LangGraph · OpenAI analysis' : 'Local analysis'
  }).catch(() => {}) :
  Promise.resolve();

function localIntent(text) {
  const q = text.toLowerCase();
  const matches = Object.keys(SEGMENTS).filter(k => new RegExp('\\b' + SEGMENTS[k][0].toLowerCase() + '\\b').test(q));
  const changes = Object.entries({
    closure: /exclusively for (?:marathon )?runners|no cars|all cars diverted|full closure|\b(clos(e|ure|ing|ed)|pedestrianis\w*|pedestrianiz\w*|shut|shutting)\b/,
    bus: /bus lane/,
    capacity: /half|halv\w*|50\s*%/,
    speed: /20\s*(?:km\/h|kph|kmh)/
  }).filter(([, r]) => r.test(q));
  const periods = Object.entries({
    weekend: /weekend|saturday|sunday/,
    am: /morning|am peak/,
    pm: /evening|pm peak/,
    offpeak: /off.?peak/
  }).filter(([, r]) => r.test(q));
  if (matches.length !== 1 || changes.length !== 1 || periods.length !== 1 || /\b(except|don't|not|instead|only eastbound|only westbound|northbound|southbound)\b/.test(q))
    throw Error(!matches.length ? 'Which listed street should I model?' : !changes.length ? 'How will car access change on that block? For example, no cars or half capacity.' : !periods.length ? 'Which demand period should I use?' : 'Please restate one unambiguous scenario in the planning question.');
  if (/\b(between|from)\b/.test(q) && !(SEGMENTS[matches[0]][1].toLowerCase().split(" – ").every(name => q.includes(name)))) throw Error('Please confirm the exact street limits using the segment selector.');
  return {
    segment: matches[0],
    change: changes[0][0],
    period: periods[0][0]
  };
}

async function requestWorkflow(payload) {
  const response = await fetch('/api/analyze', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload)
  });
  const outcome = await response.json();
  if (!response.ok) {
    const error = new Error(outcome.error || outcome.clarification || 'The analysis could not finish.');
    error.expired = response.status === 409;
    throw error;
  }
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
  const q = conversation ? conversation + '\nPlanner: ' + text : text;
  if (q.length > 4000) {
    $('feedback').textContent = 'Start a new question summarizing the intended scenario.';
    return
  }
  closeDraft();
  turn('user', text);
  setBusy(true);
  $('feedback').textContent = 'Analyzing your question…';
  try {
    await modeReady;
    let outcome;
    if (ai) {
      outcome = await requestWorkflow(pendingClarification
        ? {action: 'resume', ...pendingClarification, question: text}
        : {action: 'analyze', question: text});
    } else {
      try {
        outcome = {
          result: simulate(localIntent(q.replace(/^Reviewer:.*$/gm, '')))
        }
      } catch (e) {
        outcome = {
          clarification: e.message
        }
      }
    }
    if (outcome.clarification) {
      if (ai) {
        pendingClarification = {thread_id: outcome.thread_id, interrupt_id: outcome.interrupt_id};
      } else {
        conversation = q + '\nReviewer: ' + outcome.clarification;
      }
      $('cancelReply').hidden = false;
      turn('assistant', outcome.clarification);
      $('question').placeholder = 'Reply to the clarification…';
      $('promptLabel').textContent = 'Your clarification';
      $('feedback').textContent = showingResult ? 'The map still shows the previous run.' : 'Awaiting your clarification.';
    } else {
      applyResult(outcome.result, outcome.question || q, {workflow: outcome});
      clearFollowup();
      $('feedback').textContent = 'Analysis complete.';
    }
    $('question').value = '';
  } catch (e) {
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
  setBusy(true);
  $('feedback').textContent = 'Running the selected scenario…';
  try {
    await modeReady;
    const outcome = ai
      ? await requestWorkflow({action: 'manual', spec})
      : {result: simulate(spec)};
    turn('event', 'Selected on map · ' + SEGMENTS[spec.segment][0]);
    applyResult(outcome.result, '', {workflow: outcome});
    clearFollowup();
    $('feedback').textContent = 'Scenario complete.';
  } catch (error) {
    $('feedback').textContent = error.message;
  } finally {
    setBusy(false);
  }
};

const NS = 'http://www.w3.org/2000/svg';

function shape(tag, attrs, parent, content) {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (content !== undefined) el.textContent = content;
  parent.append(el);
  return el;
}
const xy = ([lon, lat]) => [390 + (lon - 101.7089) * 111020 * .54, 205 - (lat - 3.1466) * 111195 * .54];
const points = l => l.points.map(p => xy(p).join(',')).join(' ');
const svg = $('map'),
  defs = shape('defs', {}, svg);
const hatch = shape('pattern', {
  id: 'closureHatch',
  width: 4,
  height: 4,
  patternUnits: 'userSpaceOnUse',
  patternTransform: 'rotate(38)'
}, defs);
shape('rect', {
  width: 4,
  height: 4,
  fill: '#ede9dd'
}, hatch);
shape('rect', {
  width: 2,
  height: 4,
  fill: '#262923'
}, hatch);
const land = shape('g', {
  'aria-hidden': 'true'
}, svg);
for (const f of NETWORK.context) {
  const area = ['building', 'landuse', 'leisure'].includes(f.kind);
  shape(area ? 'polygon' : 'polyline', {
    points: points(f),
    fill: area ? (f.kind === 'leisure' ? '#cfddc0' : f.kind === 'building' ? '#e8e3d8' : '#eae9dd') : 'none',
    stroke: area ? '#d3cec1' : '#fffdf7',
    'stroke-width': area ? .6 : 3
  }, land);
}
const roads = shape('g', {}, svg),
  labels = shape('g', {
    'pointer-events': 'none'
  }, svg),
  hits = shape('g', {}, svg);
for (const id of Object.keys(SEGMENTS)) {
  const l = linkById.get(id),
    a = xy(l.points[0]),
    b = xy(l.points.at(-1));
  let angle = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
  if (angle > 90) angle -= 180;
  if (angle < -90) angle += 180;
  const x = (a[0] + b[0]) / 2,
    y = (a[1] + b[1]) / 2;
  shape('text', {
    transform: 'translate(' + x + ' ' + y + ') rotate(' + angle + ')',
    y: -4,
    'text-anchor': 'middle',
    'font-size': 6.8,
    'font-weight': 620,
    fill: '#45473e',
    stroke: '#faf8ef',
    'stroke-width': 2.5,
    'paint-order': 'stroke'
  }, labels, l.name);
}
let center = [390, 205],
  zoom = 1,
  drag = null,
  dragged = false;

function viewport() {
  const w = svg.clientWidth,
    h = svg.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(w / 345, h / 420) * zoom;
  svg.setAttribute('viewBox', [center[0] - w / (2 * scale), center[1] - h / (2 * scale), w / scale, h / scale].join(' '));
}

function fitMap() {
  zoom = 1;
  center = [362, 196];
  viewport()
}

function focusSegment(id) {
  const l = linkById.get(id),
    a = xy(l.points[0]),
    b = xy(l.points.at(-1));
  center = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  viewport();
}

function revealSegment(id) {
  const box = svg.viewBox.baseVal;
  const points = linkById.get(id).points.map(xy);
  const fits = points.every(([x, y]) => x > box.x + box.width * .12 && x < box.x + box.width * .88 && y > box.y + box.height * .18 && y < box.y + box.height * .78);
  if (!fits) {
    const xs = points.map(p => p[0]),
      ys = points.map(p => p[1]);
    const ratio = Math.max((Math.max(...xs) - Math.min(...xs)) / (box.width * .72), (Math.max(...ys) - Math.min(...ys)) / (box.height * .56), 1);
    zoom = Math.max(.45, zoom / ratio);
    focusSegment(id);
  }
}
new ResizeObserver(viewport).observe(svg);

function inspect(id) {
  inspected = id;
  $('inspect').value = id;
  $('inspectdetail').hidden = !id;
  if (id) {
    const l = result.links.find(row => row.id === id);
    $('inspectname').textContent = l.name + ' · ' + limits(l);
    $('inspectvalues').textContent = fmt(l.before) + ' baseline → ' + fmt(l.after) + ' with change (' + signed(l.delta) + ' veh/h)';
    $('previewHere').hidden = !Object.hasOwn(SEGMENTS, id);
  }
  drawMap();
}
$('inspect').onchange = () => {
  inspect($('inspect').value);
  if (inspected) revealSegment(inspected)
};
$('previewHere').onclick = () => openDraft(inspected);

function drawMap() {
  roads.replaceChildren();
  hits.replaceChildren();
  const draft = $('segment').value,
    hasResult = showingResult && !draft;
  const segments = hasResult ? result.links : NETWORK.links;
  const target = draft || (hasResult ? result.spec.segment : '');
  const max = hasResult ? Math.max(1, ...segments.map(l => Math.max(l.before, l.after))) : 1;
  const maxDelta = hasResult ? Math.max(1, ...segments.map(l => Math.abs(l.delta))) : 1;
  const ordered = hasResult ? [...segments].sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta)) : segments;
  const isClosure = hasResult && result.spec.change === 'closure';

  function line(l, color, width, dash = '') {
    return shape('polyline', {
      points: points(l),
      fill: 'none',
      stroke: color,
      'stroke-width': width,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'stroke-dasharray': dash || 'none'
    }, roads);
  }
  for (const l of ordered) {
    const eligible = Object.hasOwn(SEGMENTS, l.id);
    let color = eligible ? '#a8a597' : '#cecdc2',
      width = eligible ? 3.4 : 2.2,
      dash = '';
    if (hasResult) {
      if (layer === 'Impact') {
        color = Math.abs(l.delta) < .5 ? '#bdbeb3' : l.delta > 0 ? '#c45c17' : '#3773a5';
        width = 2 + Math.sqrt(Math.abs(l.delta) / maxDelta) * 4;
        dash = l.delta <= -.5 ? '4 3' : '';
      } else {
        const v = layer === 'Baseline' ? l.before : l.after;
        color = v < .5 ? '#c6c8bd' : '#436d68';
        width = 2 + Math.sqrt(v / max) * 4;
      }
    }
    line(l, '#fffdf6', width + 1.7);
    line(l, color, width, dash);
  }
  if (target) {
    const l = linkById.get(target);
    if (draft || layer !== 'Baseline') {
      if (draft || isClosure) {
        line(l, '#faf8ef', 7);
        line(l, draft ? '#242720' : 'url(#closureHatch)', 5)
      } else line(l, '#242720', 1.7, '4 2');
    }
    for (const point of [l.points[0], l.points.at(-1)]) {
      const [cx, cy] = xy(point);
      shape('circle', {
        cx,
        cy,
        r: 2.7,
        fill: 'white',
        stroke: '#35392e',
        'stroke-width': 1.4
      }, roads);
    }
  }
  if (hasResult && inspected) line(linkById.get(inspected), '#131711', 1.6, '1 2');
  for (const l of ordered) {
    if (!hasResult && !Object.hasOwn(SEGMENTS, l.id)) continue;
    const hit = shape('polyline', {
      points: points(l),
      fill: 'none',
      stroke: 'transparent',
      'stroke-width': 8,
      'data-link': l.id,
      class: 'pick'
    }, hits);
    shape('title', {}, hit, hasResult ? l.name + ' · ' + fmt(l.before) + ' → ' + fmt(l.after) + ' veh/h' : l.name);
  }
  $('legend').innerHTML = layer === 'Impact' ?
    '<b>Volume change · veh/h</b><i style="color:#c45c17"></i>Increase <i style="color:#3773a5;border-top-style:dashed"></i>Decrease' :
    '<b>Modeled volume · veh/h</b>Wider lines carry more traffic';
  if (hasResult && layer !== 'Baseline') $('legend').append(document.createTextNode(isClosure ? ' · Hatched: closed' : ' · Dashed outline: intervention'));
}
for (const btn of document.querySelectorAll('[data-layer]')) btn.onclick = () => {
  layer = btn.dataset.layer;
  updateSurface()
};
$('plus').onclick = () => {
  zoom = Math.min(5, zoom * 1.3);
  viewport()
};
$('minus').onclick = () => {
  zoom = Math.max(.45, zoom / 1.3);
  viewport()
};
$('reset').onclick = fitMap;
svg.onpointerdown = e => {
  if (e.button !== 0) return;
  drag = {
    x: e.clientX,
    y: e.clientY
  };
  dragged = false
};
svg.onpointermove = e => {
  if (!drag) return;
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y;
  if (!dragged && Math.hypot(dx, dy) < 4) return;
  dragged = true;
  svg.setPointerCapture(e.pointerId);
  const scale = svg.getScreenCTM().a;
  center = [center[0] - dx / scale, center[1] - dy / scale];
  drag = {
    x: e.clientX,
    y: e.clientY
  };
  viewport();
};
window.addEventListener('pointerup', () => drag = null);
svg.onpointercancel = () => {
  drag = null;
  dragged = true
};
hits.onclick = e => {
  const id = e.target.closest('[data-link]')?.dataset.link;
  if (!id || busy || dragged) return;
  if (showingResult && !$('segment').value) inspect(id);
  else openDraft(id);
};

function limits(l) {
  const cross = n => [...new Set(result.links.filter(o => o.name !== l.name && (o.a === n || o.b === n)).map(o => o.name.replace('Street', 'St')))].join('/');
  return [cross(l.a) || 'Extract boundary', cross(l.b) || 'Extract boundary'].join(' – ');
}

function render() {
  const {
    spec,
    base,
    after,
    links,
    trips
  } = result, street = SEGMENTS[spec.segment];
  const title = street[0] + ' · ' + CHANGES[spec.change].toLowerCase();
  $('title').textContent = title;
  $('subtitle').textContent = street[1] + '  /  ' + PERIODS[spec.period][0] + '  /  One modelled hour  /  Synthetic demand';
  const converged = Math.max(base.gap, after.gap) <= GAP;
  $('convergence').textContent = converged ? '● Model converged' : '● Iteration limit reached';
  const metrics = [
    ['Mean car trip', after.minutes / trips * 60, base.minutes / trips * 60, 'sec', 1],
    ['Total travel time', after.minutes / 60, base.minutes / 60, 'veh·h', 2],
    ['Distance travelled', after.km, base.km, 'veh·km', 1]
  ];
  $('metrics').innerHTML = metrics.map(([name, a, b, unit, d]) => '<div><div class="metricname">' + name + '</div><div class="metricval">' + fmt(a, d) + ' <span>' + unit + '</span></div><small>' + signed((a / b - 1) * 100, 1) + '% vs baseline · ' + fmt(b, d) + ' ' + unit + '</small></div>').join('');
  const ranked = [...links].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).filter(l => Math.abs(l.delta) >= .5).slice(0, 5);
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
      focusSegment(l.id);
      $('inspect').focus()
    };
    cell.append(button);
    const sub = document.createElement('small');
    sub.textContent = limits(l);
    cell.append(sub);
    for (const value of [l.before, l.after]) row.insertCell().textContent = fmt(value);
    const d = row.insertCell();
    d.textContent = signed(l.delta);
    d.className = l.delta > 0 ? 'gain' : 'loss';
  }
  if (!ranked.length) $('rows').insertRow().insertCell().textContent = 'All segment changes are below 0.5 veh/h.';
  const target = links.find(l => l.id === spec.segment);
  const audit = ['Target OSM way ' + target.way + ' / segment ' + target.id, 'Direction: ' + (target.oneway ? 'one-way' : 'both directions'), 'Edit: ' + CHANGES[spec.change] + ' on ' + fmt(target.meters, 1) + ' m', 'Lane input: ' + (target.taggedLanes ? target.taggedLanes + ' tagged lanes' : '1 assumed lane per direction'), 'Demand: ' + fmt(trips) + ' trips across 12 synthetic zones', 'Gravity weights: exp(−0.35 × free-flow minutes)', 'Capacity: 500 veh/h/lane local; 850 secondary', 'Free-flow speed: 30 km/h local; 45 secondary', 'Congestion: BPR α=0.15, β=4', 'Solver: Frank–Wolfe, target gap ' + GAP + ', cap ' + LIMIT, 'Baseline: ' + base.iter + ' iterations, gap ' + base.gap.toExponential(3), 'Scenario: ' + after.iter + ' iterations, gap ' + after.gap.toExponential(3), 'Convergence measures numerical fit, not forecast accuracy.'].join('\n');
  $('audit').textContent = audit;
  report = ['# TrafficLens | ' + title, sourceQuestion ? 'Planning question: ' + sourceQuestion : 'Configured scenario', $('subtitle').textContent, '## Results', ...metrics.map(([n, a, b, u, d]) => n + ': ' + fmt(b, d) + ' → ' + fmt(a, d) + ' ' + u), '## Largest traffic shifts', ...ranked.map(l => l.name + ' (' + limits(l) + '): ' + fmt(l.before) + ' → ' + fmt(l.after) + ' veh/h'), '## Model and provenance', audit, 'External: © OpenStreetMap contributors (ODbL). Historical geometry, road names, directions, classes and available lane tags. Bukit Bintang, Kuala Lumpur, Malaysia. Latest extract edit December 2026.', SOURCE, 'https://www.openstreetmap.org/copyright', 'Synthetic: all demand, zones, weights, period totals, default lanes, speeds and capacity assumptions. No observed counts or calibration.', 'Computed: all before/after flow, time and distance metrics.', 'Method reference: ' + METHOD].join('\n\n');
}

function showBriefing(briefing) {
  const {evidence, ai: generated} = briefing;
  const selected = new Map((briefing.findings || []).map(finding => [finding.evidence_id, finding.explanation]));
  headline = briefing.headline || '';
  $('report-headline').textContent = headline;
  $('report-headline').hidden = !headline;
  findings = orderedFindings(evidence, generated ? [...selected.keys()] : Object.keys(evidence)).map(id => {
    const explanation = selected.get(id);
    return explanation ? `${explanation} ${evidence[id]}` : evidence[id];
  });
  $('findings').replaceChildren(...findings.map(text => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  $('report-status').textContent = generated ? 'OpenAI Reporter · verified simulation figures' : 'Computed findings';
}

function fullReport() {
  return [report, '## Impact findings', headline, findings.map(text => '- ' + text).join('\n')]
    .filter(Boolean).join('\n\n');
}

function resetComparison() {
  const options = Object.entries(CHANGES).filter(([change]) =>
    change !== result.spec.change && (change !== 'bus' || result.spec.segment === '472212637-0')
  );
  $('alternative').replaceChildren(
    new Option('Start one hour earlier', 'earlier'),
    ...options.map(([id, label]) => new Option(label, id))
  );
  $('earlier-input').hidden = false;
  $('earlier-trips').value = '';
  $('compare-controls').open = false;
}

$('alternative').onchange = () => {
  $('earlier-input').hidden = $('alternative').value !== 'earlier';
};

$('compare').onclick = async () => {
  if (busy) return;
  const change = $('alternative').value;
  const earlier = change === 'earlier';
  const alternative = {change};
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
  $('report-status').textContent = 'Running the alternative…';
  try {
    await modeReady;
    if (ai) {
      const outcome = await requestWorkflow(resultThread
        ? {action: 'compare', thread_id: resultThread, alternative}
        : {action: 'manual', spec: result.spec, alternative});
      resultThread = outcome.thread_id;
      $('report-question').hidden = false;
      showBriefing(outcome.report);
      if (outcome.comparison_error) $('report-status').textContent = outcome.comparison_error;
    } else {
      const spec = earlier
        ? {...result.spec, tripCount: alternative.trip_count}
        : {...result.spec, change};
      const evidence = briefingEvidence(result, {
        run: simulate(spec), earlier,
        label: earlier ? 'One hour earlier under the supplied demand estimate' : CHANGES[change]
      });
      showBriefing({evidence});
    }
  } catch (error) {
    if (error.expired) {
      resultThread = null;
      $('report-question').hidden = true;
    }
    $('report-status').textContent = error.message;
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
  $('report-status').textContent = 'Reporter is reviewing the saved results…';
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
    $('report-status').textContent = error.message;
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
  result = next;
  resultThread = workflow?.thread_id || null;
  sourceQuestion = question;
  showingResult = true;
  inspected = '';
  layer = 'Impact';
  $('segment').value = '';
  $('inspect').value = '';
  $('change').value = result.spec.change;
  $('period').value = result.spec.period;
  $('welcome').hidden = true;
  $('samplelabel').hidden = !sample;
  $('messages').append(card);
  render();
  resetComparison();
  $('report-followup').value = '';
  $('report-question').hidden = !resultThread;
  showBriefing(workflow?.report || {evidence: briefingEvidence(result)});
  updateSurface();
  revealSegment(next.spec.segment);
  const thread = $('thread');
  thread.scrollTop += card.getBoundingClientRect().top - thread.getBoundingClientRect().top - 20;
}
$('sample').onclick = () => {
  clearFollowup();
  applyResult(sampleResult, '', {
    sample: true
  });
  $('question').focus()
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
  a.download = 'TrafficLens-' + result.spec.segment + '-' + result.spec.change + '-' + result.spec.period + '.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};
fitMap();
sampleResult = simulate({
  segment: Object.keys(SEGMENTS)[0],
  change: 'closure',
  period: 'weekend'
});
result = sampleResult;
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

$('cancelReply').onclick = () => {
  clearFollowup();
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
        answer = fmt(trips) + ' synthetic car trips across 12 zones for ' + PERIODS[spec.period][0].toLowerCase() + '. Both runs assign the same trips in one modeled hour.';
        break;
      case 'time':
        answer = 'Total modeled travel time changes from ' + fmt(base.minutes / 60, 2) + ' to ' + fmt(after.minutes / 60, 2) + ' vehicle-hours. The average car trip changes by ' + signed((after.minutes - base.minutes) * 60 / trips, 2) + ' seconds.';
        break;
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
