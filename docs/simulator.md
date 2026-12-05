# Simulator and impact calculation

The simulator executes a validated [RunPlan](interface-contract.md#scenario-builder--simulator) and compares its baseline and closure. Both runs use the same directed graph, trip demand, and cost settings. Version one executes deterministic shortest-path assignment and reports changes in vehicles per modeled period. This doc integrates the [simulator plan from the Space](https://chatgpt.com/space/page_9b6eb2060e788191be1e5c1ca15d1383) into the project's Python API and single-closure scope.

## API and runtime

Runtime target: Python 3.12 with standard-library `heapq` and shared `pydantic==2.12.4` records. Simulator tests use `pytest==8.4.2`.

Implement one synchronous entry point, `run_simulation(plan: RunPlan) -> ImpactResult`, in `trafficlens/simulation.py`. Workflow and the smoke test call it. It validates the plan, runs both assignments, and returns the comparison. Keep routing and comparison in this module for the MVP. Use `heapq` and a directed adjacency list from the Python standard library. All files and source records are resolved by the [Scenario Builder](scenario-builder.md) and embedded in the plan before the call.

| Internal operation | Result |
|---|---|
| `run_assignment(plan: RunPlan) -> AssignmentPair` | Returns `baseline` and `scenario` as `AssignmentRun` records. Each has `run_id: str`, `link_volumes: dict[str, float]` keyed by every original directed link ID, `trips: TripTotals`, and `od_trips: dict[tuple[str, str], TripTotals]` aggregated by ordered origin and destination. These assignment records stay internal. |
| `compute_impact(plan: RunPlan, runs: AssignmentPair) -> ImpactResult` | Produces the [shared result](interface-contract.md#simulator--reporter-and-ui) with signed changes, original geometry, top gainers, trip counts, and input provenance. |

Reject mismatched snapshot or profile IDs, invalid directed links or trip endpoints, and a nonempty baseline closure as contract errors. An unconfigured method or missing required parameter is a missing-input error. If either assignment fails or returns incomplete outputs, Workflow returns `RUN_FAILED` and no comparison. A valid disconnected OD pair contributes unserved demand and does not invalidate the run.

## Shortest-path assignment

1. Read the normalized links and trips in `plan.inputs`. Before routing, verify unique run and link IDs, that the scenario edits match the confirmed directed IDs, positive finite costs, and finite nonnegative demand. Use `free_flow_minutes` from the Data adapter. The disk snapshot stores seconds, which Data converts once. Use the normalized costs for both runs.
2. Build the directed adjacency once from the original graph, preserving parallel edges and their IDs. Initialize a fresh volume dictionary with every original link at zero for each run. Dijkstra skips edges in the run's exclusion set, empty for the baseline and populated by confirmed IDs for the closure. Keep the graph and input trips immutable.
3. For each positive trip row, find a path of minimum total `free_flow_minutes` with Dijkstra. Visit outgoing links in link ID order, use a heap ordered by cost then node ID, and retain the first predecessor on equal cost. Track predecessor link IDs and load the entire trip quantity on each edge of the selected path. A same-node trip is served with zero traversed links. An unreachable destination adds its quantity to unserved, including in the baseline. Skip zero-quantity rows.
4. Check the closed IDs have zero scenario flow. For each run, verify `served + unserved = input` within the contract tolerance, including for each OD pair. Require a complete per-link volume dictionary. An omitted row from an adapter can be filled with zero only if that adapter guarantees omitted links carry no flow.

On the demo's uniform 25 km/h assumption, free-flow shortest time also minimizes modeled distance. This method does not produce congestion, queue, or delay estimates.

## Impact calculation

Use the original network as the join base. Emit one `LinkImpact` per directed link in link ID order. Compute scenario minus baseline for each link. Rank positive changes by descending vehicle increase, breaking ties by link ID, and return at most three IDs. Keep each ranked record at link level. Summing positive link changes can count the same vehicle on multiple links. Preserve numeric precision until presentation.

Copy each link’s oriented `direction` from the normalized network, and copy `plan.spec.requested_period` into the result even when the accepted profile differs. Carry through the confirmed closure label, profile, method, resolved parameters and units, network source, demand source, parameter sources, and study limitations. Deduplicate source references by `source_id` in the order network, demand, then parameters. The output drives the map and briefing together.

## Demo acceptance

Use `data/scenarios/jalan-mesui.json` as the one shared closure fixture. The Space plan reports the following expected result for snapshot `bukit-bintang-v1` and synthetic profile `saturday-demo-v1`, Saturday 09:00–10:00 Kuala Lumpur time:

| Check | Expected |
|---|---|
| Reported Jalan Mesui link `472212637/1657066287/1657066288` | Baseline 80, closure 0, change −80 vehicles per modeled period. Use the complete verified direction set from the fixture and preview. |
| Scenario detour | Jalan Nagasari → Jalan Berangan → Lorong Ceylon. |
| Trip accounting in both runs | Input 80, served 80, unserved 0. |

Once the fixture and data land, update `tools/check_demo.py` to call `run_simulation(plan)` through the same Data adapter and builder as the app. Run it offline before connecting the UI. With the demo's single OD pair, the smoke test can trace the detour using the scenario's positive-flow links from the trip origin. The public result needs only link impacts and trip totals. Add pytest cases under `tests/simulation/` for a reachable baseline, a destination cut off by the closure, a destination already unreachable in the baseline, same-node trips, zero demand, a direction-specific closure, parallel or equal-cost links, and invalid input. Confirm that an execution failure never produces numerical differences.

## Extensions after the MVP

Keep shortest path as the default demo method. An AequilibraE adapter can be enabled after both baseline and closure run successfully with a compatible car graph and OD matrix, directional capacities, free-flow times, volume–delay parameters, and solver settings. Align capacities with the modeled period and map solver edge IDs back to TrafficLens link IDs. Use the same solver for both runs. A convergence warning or aggregate travel-time comparison needs an explicit result contract. Compare travel time only when solver status supports it and comparable demand is served for each OD pair.

For a future version with several alternatives, run the baseline once and apply each alternative as a separate exclusion set on the unchanged graph. Require order-independent results. Preserve successful results when a sibling alternative fails, and publish no differences if the baseline fails. Add multi-alternative and partial-result fields to a later contract. The MVP uses in-process calls. A separate HTTP endpoint is only relevant if the UI and workflow later move into separate processes.
