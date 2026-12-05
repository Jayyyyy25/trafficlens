// Compare fixed, directed journeys on the final loaded networks from simulate().
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const localTiming = vm.runInNewContext(read('planning.js') + '\nlocalTiming', {}, { filename: 'planning.js' });
const usage = 'Usage: node tools/check-journey.cjs <journeys.json | ->';

function loadModel(catalog) {
  if (!['p120', 'kl'].includes(catalog)) throw Error('Choose catalog p120 or kl.');
  const context = vm.createContext({});
  const network = catalog === 'kl' ? 'const NETWORK = ' + read('data/kuala-lumpur.json') : read('network.js');
  vm.runInContext(network, context, { filename: 'network.js' });
  for (const name of ['model-parameters.js', 'model.js']) {
    vm.runInContext(read(name), context, { filename: name });
  }
  return vm.runInContext('({ simulate, graph, router, arcTravelMinutes, targetGap: GAP, limit: LIMIT })', context);
}

function onlyFields(value, allowed, type) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected a ' + type + ' object.');
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw Error('Unknown ' + type + ' field ' + key + '.');
  }
}

function readObservation(row, period) {
  if (row == null) return null;
  onlyFields(row, ['minutes', 'source', 'departure_hour_local', 'sample_count'], 'measurement');
  const { minutes, source, departure_hour_local: start, sample_count: count = 1 } = row;
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 1440) throw Error('Observed minutes must be greater than 0 and at most 1440.');
  if (typeof source !== 'string' || !source.trim() || source.length > 500) throw Error('Provide a measurement source of 1 to 500 characters.');
  if (!Number.isSafeInteger(count) || count < 1 || count > 1000000) throw Error('sample_count must be between 1 and 1,000,000.');
  if (typeof start !== 'string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):00$/.test(start)) {
    throw Error('Use YYYY-MM-DDTHH:00 for departure_hour_local in Kuala Lumpur.');
  }
  // UTC methods recover the weekday of the supplied local calendar date on any host.
  const date = new Date(start + ':00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 16) !== start) throw Error('Enter a valid date for departure_hour_local.');
  const day = date.getUTCDay(), weekend = day === 0 || day === 6;
  if (localTiming((weekend ? 'weekend ' : 'weekday ') + start.slice(11)).period !== period) {
    throw Error('The observation departure hour falls outside the scenario period ' + period + '.');
  }
  return { minutes, source: source.trim(), departure_hour_local: start, sample_count: count };
}

const difference = (left, right) => left == null || right == null ? null : left - right;

function compareObservations(observations, journey, period) {
  onlyFields(observations ?? {}, ['baseline', 'closure'], 'observation');
  const baseline = readObservation(observations?.baseline, period);
  const closure = readObservation(observations?.closure, period);
  let pairStatus = 'missing_observations', observedDelay = null;
  if (baseline && closure) {
    const a = baseline.departure_hour_local, b = closure.departure_hour_local;
    // The same weekday and local hour on different dates limits time-window mismatch.
    const sameWeekday = new Date(a + ':00Z').getUTCDay() === new Date(b + ':00Z').getUTCDay();
    const matched = a !== b && a.slice(11) === b.slice(11) && sameWeekday;
    pairStatus = matched ? 'matched' : 'unmatched_windows';
    if (matched) observedDelay = closure.minutes - baseline.minutes;
  }
  return {
    baseline, closure, pair_status: pairStatus,
    baseline_error_minutes: difference(journey.baseline.minutes, baseline?.minutes),
    closure_error_minutes: difference(journey.closure.minutes, closure?.minutes),
    observed_delay_minutes: observedDelay,
    delay_error_minutes: difference(journey.modelled_delay_minutes, observedDelay)
  };
}

function routeJourneys(model, journeys, indices, arcs, flow, selected, converged) {
  const missing = status => ({ status, minutes: null, km: null, uses_selected_link: null });
  if (!converged) return journeys.map(() => missing('solver_unconverged'));
  if (arcs.length !== flow.length) throw Error('Assignment and journey graph have different arc counts.');
  const shortest = model.router(arcs, indices.size);
  const costs = arcs.map((arc, i) => model.arcTravelMinutes(arc, flow[i]));
  return journeys.map(({ from, to }) => {
    const origin = indices.get(from), destination = indices.get(to);
    const { dist, previous } = shortest(origin, costs);
    const minutes = dist[destination];
    if (!Number.isFinite(minutes)) return missing('unreachable');
    let km = 0, usesSelected = false;
    for (let node = destination; node !== origin;) {
      const arc = arcs[previous[node]];
      km += arc.km;
      usesSelected ||= selected.has(arc.id);
      node = arc.u;
    }
    return { status: 'routed', minutes, km, uses_selected_link: usesSelected };
  });
}

function checkJourneys(input) {
  onlyFields(input, ['spec', 'journeys'], 'input');
  const { spec, journeys } = input;
  if (spec?.change !== 'closure') throw Error('Supply a closure spec to compare normal and closed conditions.');
  if (!Array.isArray(journeys) || journeys.length < 1 || journeys.length > 100) throw Error('Supply between 1 and 100 reference journeys.');
  for (const journey of journeys) {
    onlyFields(journey, ['from', 'to', 'label', 'observations'], 'journey');
    if (journey.label !== undefined && (typeof journey.label !== 'string' || journey.label.length > 200)) throw Error('Use a journey label of up to 200 characters.');
    for (const node of [journey.from, journey.to]) {
      if (typeof node !== 'string' || !/^\d{1,20}$/.test(node)) throw Error('Use quoted numeric OSM routing node IDs for from and to.');
    }
    if (journey.from === journey.to) throw Error('Choose distinct journey endpoints.');
  }
  const catalog = spec.catalog ?? 'p120';
  const model = loadModel(catalog), run = model.simulate(spec);
  const indices = new Map();
  for (const link of run.links) {
    for (const node of [link.a, link.b]) {
      if (!indices.has(node)) indices.set(node, indices.size);
    }
  }
  for (const { from, to } of journeys) {
    for (const node of [from, to]) {
      if (!indices.has(node)) throw Error('OSM routing node ' + node + ' is outside this scenario study or is a geometry-only point.');
    }
  }

  const selected = new Set(run.targetIds), target = run.study?.targetGap ?? model.targetGap;
  const details = result => ({ relative_gap: result.gap, iterations: result.iter, converged: result.gap <= target });
  const solver = {
    target_relative_gap: target, iteration_limit: run.study?.iterationLimit ?? model.limit,
    baseline: details(run.base), closure: details(run.after)
  };
  // run.links preserves the assignment's study extent and directed arc order.
  const route = (edit, result, converged) => routeJourneys(model, journeys, indices,
    model.graph(edit, run.links, indices, spec.period), result.flow, selected, converged);
  const before = route(null, run.base, solver.baseline.converged);
  const after = route(spec, run.after, solver.closure.converged);
  return {
    scenario: { ...spec, catalog, selected_links: selected.size, trips: run.trips },
    solver, observation_timezone: 'Asia/Kuala_Lumpur',
    journeys: journeys.map(({ from, to, label, observations }, i) => {
      const journey = { from, to, ...(label ? { label } : {}), baseline: before[i], closure: after[i],
        modelled_delay_minutes: difference(after[i].minutes, before[i].minutes) };
      return { ...journey, validation: compareObservations(observations, journey, spec.period) };
    })
  };
}

if (require.main === module) {
  try {
    const [file] = process.argv.slice(2);
    if (!file || process.argv.length !== 3) throw Error(usage);
    if (file === '--help' || file === '-h') console.log(usage + '\nSee docs/journey-validation.md for the input format.');
    else console.log(JSON.stringify(checkJourneys(JSON.parse(fs.readFileSync(file === '-' ? 0 : file, 'utf8'))), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = { checkJourneys, compareObservations, loadModel, routeJourneys };
