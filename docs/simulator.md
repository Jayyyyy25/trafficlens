# Simulator and impact calculations

The simulator executes the [run plan](scenario-builder.md) and returns baseline and scenario flows. Deterministic code compares those flows and produces the impact result used by the [Reporter](reporter.md). This keeps decisions about what to test separate from the numbers produced by the model.

## Validation and execution

1. Load the exact network and demand versions in the run plan. Verify that origin and destination nodes exist, trip quantities and travel-time inputs are valid, and each proposed closure refers to a confirmed directed link. A disconnected route discovered during assignment is recorded as unserved demand.
2. Run the baseline on the unchanged graph. Start each alternative from that graph and exclude the specified directions from routing. Reuse the baseline across alternatives when the network, demand, method, and settings match.
3. Run the same assignment method for the baseline and each alternative. Use AequilibraE if both runs work by the 90-minute checkpoint. Record assignment status and convergence when the method provides it. If the assignment stops short of its target, carry that status into the briefing and avoid rankings that depend on the unresolved result.
4. If the prototype switches to shortest-path routing, assign each origin–destination quantity to a fastest available path using free-flow travel times. Use a stable tie break for equal-cost paths. This gives a reproducible rerouting comparison. It provides no basis for congestion or delay figures, so those fields remain absent.

An execution failure is distinct from a successful run with unserved trips. A failed alternative has no numerical impact result. A completed run should account for every input trip as served or unserved, including trips the baseline could not route.

## Comparing runs

- Join results by directed link ID against the original network geometry. A link explicitly closed in the scenario has zero flow. A missing row for any other link becomes zero only if the method guarantees that omitted links carry no flow. Otherwise, surface it as incomplete output.
- Calculate `volume_change` as scenario volume minus baseline volume. Keep volumes in vehicles per modeled period, or convert all figures consistently to vehicles per hour using the profile duration. Preserve full precision until display.
- Rank the largest increases by absolute change. For the prototype, report each ranked link as a named street segment with its cross streets or direction when available. Adding flows from consecutive links on a street can count the same vehicles more than once.
- Compare network-wide travel time only when the method supports it and the runs serve comparable demand. Check which origin–destination demand was served as well as the totals. If the served sets differ, leave the aggregate comparison out and show the unserved quantities separately.

## Impact result

| Field | What the Reporter needs |
|---|---|
| `method`, `status`, `convergence` | Method and status for each run. Convergence is included only for a method that reports it. |
| `volume_unit`, `period` | Shared display unit and modeled duration or period label. |
| `links` | Directed link ID, geometry, label, closure flag, baseline flow, scenario flow, and signed change for each alternative. |
| `top_gainers` | Ranked references to the links with the largest positive changes. |
| `trip_accounting` | Input, served, and unserved trip quantities for each run. |
| `assumptions`, `sources` | Input provenance from the plan and any execution limitations discovered during assignment. |

For an early sanity check, pick one closure with a known parallel route. Check the closed directions have zero flow, the reachable parallel route gains traffic, and served plus unserved trips equals the input demand. Inspect a closure that cuts off a destination if time allows and verify the loss appears in trip accounting.
