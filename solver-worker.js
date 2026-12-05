'use strict';

importScripts('network.js', 'model-parameters.js', 'model.js');

self.onmessage = ({data}) => {
  try {
    const {spec, trips, targetIds, links, base, after} = simulate(data);
    const linkFlows = [];
    for (const link of links) {
      if (link.before || link.after) linkFlows.push([link.id, link.before, link.after]);
    }
    self.postMessage({result: {
      spec, trips, targetIds, linkFlows,
      base: assignmentSummary(base), after: assignmentSummary(after),
    }});
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
