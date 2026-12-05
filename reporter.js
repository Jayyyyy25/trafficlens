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
  const delay = run => (run.after.minutes - run.base.minutes) * 60 / run.trips;
  const converged = run => Math.max(run.base.gap, run.after.gap) <= GAP;
  const receiving = run => run.links.filter(link => link.id !== run.spec.segment)
    .sort((a, b) => b.delta - a.delta);
  const road = link => `${link.name} (segment ${link.id})`;
  const shift = link => `${road(link)} goes from ${number(link.before)} to ${number(link.after)} vehicles/hour (${delta(link.delta)}).`;
  const evidence = {};
  if (!converged(primary)) {
    return {solver: "The primary assignment reached its iteration limit. Its figures are provisional, so this brief cannot rank interventions."};
  }

  evidence.travel_time = `Across the modeled area, total travel time goes from ${number(primary.base.minutes / 60, 2)} to ${number(primary.after.minutes / 60, 2)} vehicle-hours. That is ${delta(delay(primary), 2)} seconds per trip on average.`;
  evidence.target = shift(primary.links.find(link => link.id === primary.spec.segment));
  const links = receiving(primary);
  const increases = links.filter(link => link.delta >= 0.5);
  if (increases.length) {
    evidence.receiving_road = `The largest increase away from the intervention is on ${road(increases[0])}, from ${number(increases[0].before)} to ${number(increases[0].after)} vehicles/hour (${delta(increases[0].delta)}).`;
    if (increases[1]) evidence.second_receiving_road = shift(increases[1]);
  } else {
    evidence.receiving_road = "No other modeled segment gains 0.5 vehicles/hour or more.";
  }
  const loss = links.at(-1);
  if (loss && loss.delta <= -0.5) {
    evidence.largest_decrease = `The largest decrease away from the intervention is on ${road(loss)}, from ${number(loss.before)} to ${number(loss.after)} vehicles/hour (${delta(loss.delta)}).`;
  }
  evidence.scope = `The primary run holds ${number(primary.trips)} synthetic car trips fixed for one modeled hour within the Bukit Bintang extract. The figures describe modeled traffic under these assumptions.`;

  if (alternative && converged(alternative.run)) {
    const {run, label, earlier} = alternative;
    const alternativeReceiving = receiving(run)[0];
    const primaryPeak = Math.max(0, links[0]?.delta ?? 0);
    const alternativePeak = Math.max(0, alternativeReceiving?.delta ?? 0);
    evidence.comparison = `${label} changes the extra modeled travel time from ${delta(delay(primary), 2)} to ${delta(delay(run), 2)} seconds per trip, each against its own baseline. The largest hourly increase away from the intervention changes from ${number(primaryPeak)} to ${number(alternativePeak)} vehicles/hour.`;
    if (alternativePeak >= 0.5) {
      evidence.alternative_receiving_road = `Under the alternative, the largest increase away from the intervention is on ${road(alternativeReceiving)}, from ${number(alternativeReceiving.before)} to ${number(alternativeReceiving.after)} vehicles/hour (${delta(alternativeReceiving.delta)}).`;
    }
    evidence.alternative_scope = earlier
      ? `The earlier-hour run assumes ${number(run.trips)} trips using the same relative origin–destination pattern. Its own ordinary-hour baseline uses that same trip estimate. Treat it as a sensitivity test and check demand for the actual earlier hour before choosing a schedule.`
      : "Both arrangements use the same hour and trip demand. Comparing their traffic effects assumes both are feasible for the planner’s goal.";
    const delayChange = Math.round((delay(run) - delay(primary)) * 100);
    const peakChange = Math.round(alternativePeak) - Math.round(primaryPeak);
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

// Mandatory evidence remains visible even if the Reporter omits it or requests unknown IDs.
function orderedFindings(evidence, selected = []) {
  const mandatory = ["travel_time", "target", "receiving_road", "comparison", "alternative_receiving_road", "recommendation", "scope", "alternative_scope", "solver"];
  return [...new Set([...selected, ...mandatory])].filter(id => Object.hasOwn(evidence, id));
}
