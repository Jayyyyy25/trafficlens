const assert = require('node:assert/strict');
const { checkJourneys, compareObservations, routeJourneys } = require('./check-journey.cjs');
const imbi = require('./imbi-journeys.json');

const report = checkJourneys(imbi);
const [outbound, inbound, disconnected] = report.journeys;
assert.equal(report.scenario.selected_links, 52);
assert.equal(report.scenario.trips, 3200);
assert(report.solver.baseline.converged && report.solver.closure.converged);
assert(outbound.baseline.uses_selected_link && !outbound.closure.uses_selected_link);
assert.equal(inbound.baseline.uses_selected_link, false);
assert.equal(disconnected.closure.status, 'unreachable');
assert.equal(disconnected.closure.minutes, null);
assert.equal(disconnected.modelled_delay_minutes, null);
assert.equal(outbound.validation.delay_error_minutes, null);
assert.equal(outbound.validation.pair_status, 'missing_observations');

// Test-only durations exercise sign, provenance, hour matching and missing samples.
const baseline = { minutes: 5, source: 'test baseline', departure_hour_local: '2026-11-20T18:00' };
const closure = { minutes: 8, source: 'test closure', departure_hour_local: '2026-11-27T18:00' };
const compare = (observations, journey = outbound) => compareObservations(observations, journey, 'pm');
const paired = compare({ baseline, closure });
assert.equal(paired.pair_status, 'matched');
assert.equal(paired.observed_delay_minutes, 3);
assert.equal(paired.delay_error_minutes, outbound.modelled_delay_minutes - 3);
assert.equal(paired.baseline_error_minutes, outbound.baseline.minutes - 5);
assert.equal(paired.closure_error_minutes, outbound.closure.minutes - 8);
const partial = compare({ baseline });
assert.equal(partial.baseline_error_minutes, paired.baseline_error_minutes);
assert.equal(partial.closure_error_minutes, null);
assert.equal(partial.observed_delay_minutes, null);
const differentDay = compare({ baseline, closure: { ...closure, departure_hour_local: '2026-11-26T18:00' } });
assert.equal(differentDay.pair_status, 'unmatched_windows');
assert.equal(differentDay.observed_delay_minutes, null);
assert.equal(compare({ baseline, closure: { ...closure, departure_hour_local: '2026-11-27T19:00' } }).delay_error_minutes, null);
assert.equal(compare({ baseline, closure: { ...closure, departure_hour_local: baseline.departure_hour_local } }).delay_error_minutes, null);
const lost = compare({ baseline, closure }, disconnected);
assert.equal(lost.observed_delay_minutes, 3);
assert.equal(lost.delay_error_minutes, null);
assert.equal(lost.closure_error_minutes, null);
assert.throws(() => compare({ baseline: { ...baseline, source: ' ' } }), /source/);
assert.throws(() => compare({ baseline: { ...baseline, departure_hour_local: '2026-11-31T18:00' } }), /valid date/);
assert.throws(() => compare({ baseline: { ...baseline, departure_hour_local: '2026-11-21T18:00' } }), /period/);
assert.throws(() => compare({ baseline: { ...baseline, sample_count: 0 } }), /sample_count/);
assert.throws(() => compare({ baseline: { ...baseline, minutes: -1 } }), /minutes/);
assert.throws(() => compare({ baseline_minutes: 5 }), /Unknown observation/);
assert.throws(() => checkJourneys({ ...imbi, journeys: [{ from: 'unknown', to: '264829625' }] }), /routing node/);

// With two alternative paths, a congested direct link must lose to the detour.
const { loadModel } = require('./check-journey.cjs');
const model = loadModel('p120');
const arcs = [
  { u: 0, v: 2, free: 1, controlDelayMinutes: 0, capacity: 10, km: 1, id: 'direct' },
  { u: 0, v: 1, free: 0.8, controlDelayMinutes: 0, capacity: 10, km: 1, id: 'detour1' },
  { u: 1, v: 2, free: 0.8, controlDelayMinutes: 0, capacity: 10, km: 1, id: 'detour2' }
];
const probes = [{ from: 'a', to: 'c' }];
const indices = new Map([['a', 0], ['b', 1], ['c', 2]]);
const flows = [20, 0, 0];
const travel = converged => routeJourneys(model, probes, indices, arcs, flows, new Set(['direct']), converged)[0];
assert.equal(travel(true).minutes, 1.6);
assert.equal(travel(true).uses_selected_link, false);
arcs[1].controlDelayMinutes = 2;
assert.equal(travel(true).minutes, 3.4);
assert.equal(travel(true).uses_selected_link, true);
assert.equal(travel(false).minutes, null);
assert.equal(travel(false).status, 'solver_unconverged');
console.log('Verified Imbi journeys, final congested arc costs, observed residuals and missing comparisons.');
