"use strict";

// Evidence is computed from assignments. The Reporter can prioritize these findings,
// and the browser renders the exact sentences for the selected IDs.
function briefingEvidence(primary, alternative) {
  const number = (value, decimals = 0) => new Intl.NumberFormat("en", {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals
  }).format(value);
  const delta = (value, decimals = 0) => {
    const magnitude = number(Math.abs(value), decimals);
    if (Number(magnitude.replaceAll(",", "")) === 0) return magnitude;
    return (value < 0 ? "−" : "+") + magnitude;
  };
  const servedMean = (assignment, trips) => {
    const served = assignment.servedTrips ?? trips;
    return served > 0 ? assignment.minutes * 60 / served : null;
  };
  const delay = run => {
    const before = servedMean(run.base, run.trips), after = servedMean(run.after, run.trips);
    return before === null || after === null ? null : after - before;
  };
  const vehicleCount = value => value !== 0 && Math.abs(value) < 1
    ? new Intl.NumberFormat("en", {maximumSignificantDigits: 2}).format(value)
    : number(value);
  const volumeDelta = value => value === 0 ? "0" : (value < 0 ? "−" : "+") + vehicleCount(Math.abs(value));
  const meanChangeText = value => value !== 0 && Math.abs(value) < 0.005
    ? (value < 0 ? "a decrease below 0.01" : "an increase below 0.01")
    : delta(value, 2);
  const selectedIds = run => new Set(run.targetIds ?? [run.spec.segment]);
  const accessChange = run => (run.after.unservedTrips ?? 0) - (run.base.unservedTrips ?? 0);
  const accessFinding = (run, label) => {
    const change = accessChange(run);
    const count = Math.abs(change) < 0.01 ? "fewer than 0.01" : number(Math.abs(change), 2);
    return `${label}, ${count} of ${number(run.trips)} requested synthetic trips ${change > 0 ? "lose" : "gain"} a connected route. Average times and network totals cover the trips that can reach their destination in each run.`;
  };
  const converged = assignmentConverged;
  const receiving = run => {
    const ids = selectedIds(run);
    return run.links.filter(link => !ids.has(link.id)).sort((a, b) => b.delta - a.delta);
  };
  const road = link => `${link.name} (segment ${link.id})`;
  const shift = link => `${road(link)} goes from ${vehicleCount(link.before)} to ${vehicleCount(link.after)} vehicles/hour (${volumeDelta(link.delta)}).`;
  const evidence = {};
  if (Math.abs(accessChange(primary)) > 1e-8) evidence.accessibility = accessFinding(primary, "Under the primary arrangement");
  if (alternative && Math.abs(accessChange(alternative.run)) > 1e-8) {
    evidence.alternative_accessibility = accessFinding(alternative.run, "Under the alternative");
  }
  if (!converged(primary)) {
    evidence.solver = "The primary assignment reached its iteration limit. Its figures are provisional. A reliable delay estimate and ranking require a converged run.";
    return evidence;
  }

  const area = primary.study
    ? `a local Kuala Lumpur road network within about ${primary.study.radiusKm} km of the selected block`
    : "the Bukit Bintang district routing network";
  evidence.scope = `${PERIODS[primary.spec.period][0]} · ${number(primary.trips)} synthetic car trips in one modeled hour on ${area}.`;
  if (primary.spec.requested_window) {
    const requested = primary.spec.requested_window.replace(/\.$/, '');
    evidence.scope += ` Requested time: ${requested}. The run uses the profile at the start of the window.`;
  }
  const ids = selectedIds(primary);
  const targets = primary.links.filter(link => ids.has(link.id));
  const busiest = targets.reduce((peak, link) => !peak || link.before > peak.before ? link : peak, null);
  const baselineOnly = primary.spec.change === "baseline";
  const traffic = primary.baselineTraffic;
  if (traffic) {
    const speed = traffic.speedKph === null
      ? "No baseline trips traverse the selected roads."
      : `Before the change, modeled traffic on the selected roads averages ${number(traffic.speedKph)} km/h (free flow ${number(traffic.freeFlowSpeedKph)} km/h). The most heavily loaded direction uses ${number(traffic.maxVolumeCapacity * 100)}% of assumed capacity.`;
    const waits = traffic.observedApproaches === 0
      ? "No measured junction waits cover this selection for the modeled hour."
      : `The model includes fixed, measured junction waits on ${number(traffic.observedApproaches)} directed ${traffic.observedApproaches === 1 ? 'approach' : 'approaches'} in this selection.`;
    evidence.baseline_conditions = `${speed} ${waits} Queues backing into other junctions are outside this model.`;
  }
  if (baselineOnly) {
    evidence.travel_time = `Total baseline travel time is ${number(primary.base.minutes / 60, 2)} vehicle-hours across the modeled network.`;
    if (busiest) evidence.target = `The highest baseline flow in the selection is on ${road(busiest)}, carrying ${vehicleCount(busiest.before)} modeled vehicles/hour.`;
    if (!alternative) return evidence;
  } else {
    const primaryDelay = delay(primary);
    const timeFinding = primaryDelay === null ? "Mean completed-trip time is unavailable when no trips complete."
      : `Across the ${primary.study ? "local study area" : "district"}, the change in mean time is ${meanChangeText(primaryDelay)} seconds per completed trip.`;
    evidence.travel_time = `Across the modeled area, total travel time goes from ${number(primary.base.minutes / 60, 2)} to ${number(primary.after.minutes / 60, 2)} vehicle-hours. ${timeFinding}`;
    evidence.mean_delay = timeFinding;
    const cohort = primary.affectedDrivers;
    if (cohort) {
      if (cohort.meanChangeSeconds !== null) {
        evidence.affected_drivers = `${meanChangeText(cohort.meanChangeSeconds)} seconds per trip on average for the ${vehicleCount(cohort.completedTrips)} modeled trips that used a changed road at baseline and still reach their destination.`;
        if (Number.isFinite(cohort.p90ChangeSeconds)) {
          evidence.affected_drivers += ` For 90% of these trips, the change is ${delta(cohort.p90ChangeSeconds, 1)} seconds or less.`;
        }
      } else {
        evidence.affected_drivers = cohort.unreachableTrips > 0
          ? "Every modeled trip that used a changed road at baseline loses its route. A delay per completed trip is unavailable."
          : "No modeled baseline trips used a road whose travel conditions changed.";
      }
    }
    if (busiest) {
      evidence.target = targets.length === 1 ? shift(busiest)
        : `The selection covers ${number(targets.length)} segments. Busiest at baseline, ${shift(busiest)}`;
    }
  }
  const links = receiving(primary);
  if (!baselineOnly) {
    const increases = links.filter(link => link.delta >= 0.5);
    if (increases.length) {
      evidence.receiving_road = `The largest increase away from the intervention is on ${road(increases[0])}, from ${vehicleCount(increases[0].before)} to ${vehicleCount(increases[0].after)} vehicles/hour (${volumeDelta(increases[0].delta)}).`;
      if (increases[1]) evidence.second_receiving_road = shift(increases[1]);
    } else {
      evidence.receiving_road = "No other modeled segment gains 0.5 vehicles/hour or more.";
    }
    const loss = links.at(-1);
    if (loss && loss.delta <= -0.5) {
      evidence.largest_decrease = `The largest decrease away from the intervention is on ${road(loss)}, from ${vehicleCount(loss.before)} to ${vehicleCount(loss.after)} vehicles/hour (${volumeDelta(loss.delta)}).`;
    }
  }

  if (alternative && converged(alternative.run)) {
    const {run, label, earlier} = alternative;
    const alternativeReceiving = receiving(run)[0];
    const primaryPeak = Math.max(0, links[0]?.delta ?? 0);
    const alternativePeak = Math.max(0, alternativeReceiving?.delta ?? 0);
    const primaryDelay = delay(primary), alternativeDelay = delay(run);
    const timeComparison = primaryDelay === null || alternativeDelay === null
      ? "Average completed-trip time is unavailable in at least one run."
      : `The change in mean travel time is ${meanChangeText(primaryDelay)} seconds per completed trip for the original and ${meanChangeText(alternativeDelay)} for the alternative, each against its own baseline.`;
    evidence.comparison = `${label}. ${timeComparison} The largest hourly increase away from the intervention changes from ${vehicleCount(primaryPeak)} to ${vehicleCount(alternativePeak)} vehicles/hour.`;
    if (alternativePeak >= 0.5) {
      evidence.alternative_receiving_road = `Under the alternative, the largest increase away from the intervention is on ${road(alternativeReceiving)}, from ${vehicleCount(alternativeReceiving.before)} to ${vehicleCount(alternativeReceiving.after)} vehicles/hour (${volumeDelta(alternativeReceiving.delta)}).`;
    }
    evidence.alternative_scope = earlier
      ? `The earlier-hour run assumes ${number(run.trips)} trips using the same relative origin–destination pattern. Its own ordinary-hour baseline uses that same trip estimate. Treat it as a sensitivity test and check demand for the actual earlier hour before choosing a schedule.`
      : "Both arrangements use the same hour and trip demand. Comparing their traffic effects assumes both are feasible for the planner’s goal.";
    if (evidence.accessibility || evidence.alternative_accessibility || primaryDelay === null || alternativeDelay === null) {
      evidence.comparison += " These measures cannot rank the arrangements because the sets of completed trips differ or a mean is unavailable.";
      return evidence;
    }
    const delayChange = Math.round(alternativeDelay * 100) - Math.round(primaryDelay * 100);
    const peakChange = Number(vehicleCount(alternativePeak).replaceAll(",", "")) - Number(vehicleCount(primaryPeak).replaceAll(",", ""));
    if (delayChange <= 0 && peakChange <= 0 && (delayChange < 0 || peakChange < 0)) {
      evidence.recommendation = earlier
        ? "The earlier start is worth checking with an observed demand estimate. It improves at least one traffic measure under the supplied assumptions, with no increase on the other."
        : "If the alternative meets the event’s needs, it is the stronger traffic option on the two measures compared.";
    } else if (delayChange >= 0 && peakChange >= 0 && (delayChange > 0 || peakChange > 0)) {
      evidence.recommendation = "The original arrangement performs better on at least one traffic measure and ties or improves on the other.";
    } else if (delayChange !== 0 || peakChange !== 0) {
      evidence.recommendation = "The options trade off average delay and diversion. Choose which measure matters more before ranking them.";
    } else {
      evidence.recommendation = "The options tie on both traffic measures at the displayed precision.";
    }
  } else if (alternative) {
    evidence.comparison = `${alternative.label} reached its iteration limit. The available runs cannot support a reliable ranking.`;
  } else {
    evidence.comparison = "To test an earlier start, enter an estimate of trips for the preceding hour and compare both effects against their respective baselines.";
  }
  return evidence;
}

function compactBrief(briefing) {
  const {evidence} = briefing;
  const items = [];
  const add = (label, text) => { if (text) items.push([label,text]); };
  add('Affected drivers', evidence.affected_drivers);
  if (evidence.affected_drivers) add('All completed trips', evidence.mean_delay);
  add('Access', evidence.accessibility);
  add('Estimate limits', evidence.baseline_conditions);
  add('Solver', evidence.solver);
  const shown = new Set(['scope','accessibility','solver','affected_drivers','baseline_conditions']);
  if (evidence.affected_drivers) shown.add('mean_delay');
  const selected = briefing.follow_up && briefing.findings?.find(finding =>
    !shown.has(finding.evidence_id) && evidence[finding.evidence_id]
  );
  let headline = briefing.headline || evidence.recommendation || evidence.mean_delay || 'Estimated traffic on the selected roads.';
  if (evidence.solver) headline = 'The simulation estimates are provisional.';
  else if (evidence.affected_drivers && !briefing.compared && !briefing.follow_up) headline = 'Modeled impact. Real-world delay is unverified.';
  if (selected) add('From this run', evidence[selected.evidence_id]);
  else if (!evidence.solver) {
    add('Selected roads', evidence.target);
    if (briefing.compared) {
      add('Tested alternative', [evidence.comparison, evidence.alternative_accessibility,
        evidence.recommendation === headline ? '' : evidence.recommendation].filter(Boolean).join(' '));
    } else {
      add('Nearby traffic', evidence.receiving_road);
      if (!evidence.affected_drivers && items.length < 3 && headline !== evidence.mean_delay) {
        add('Travel time', evidence.mean_delay || evidence.travel_time);
      }
    }
  }
  if (briefing.compared && !items.some(([label]) => label === 'Tested alternative')) {
    add('Alternative access', evidence.alternative_accessibility);
  }
  return {
    headline, items,
    assumptions: [evidence.scope, briefing.compared && evidence.alternative_scope].filter(Boolean).join(' ')
  };
}

// Mandatory evidence remains visible even if the Reporter omits it or requests unknown IDs.
function orderedFindings(evidence, selected = []) {
  const mandatory = ["affected_drivers", "accessibility", "baseline_conditions", "alternative_accessibility", "travel_time", "target", "receiving_road", "comparison", "alternative_receiving_road", "recommendation", "scope", "alternative_scope", "solver"];
  return [...new Set([...selected, ...mandatory])].filter(id => Object.hasOwn(evidence, id));
}
