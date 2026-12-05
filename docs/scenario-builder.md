# Scenario Builder

The Scenario Builder decides which runs answer the planner’s question. It receives a [confirmed scenario spec](intent-agent.md), asks [Data](data.md) for the inputs specific to that comparison, and hands a run plan to the [simulator](simulator.md).

## Building the run plan

1. Translate the spec into a baseline and explicit alternatives. The baseline uses the original network. Each alternative lists the directed links to close on its own copy of that network. One user-requested closure means one alternative. Two separate options share the same baseline if the optional comparison feature is available.
2. Ask Data for the confirmed network snapshot, the accepted demand profile, and any parameters required by the configured method. The extent comes from the cached district. If a closure is near its boundary, record that routes outside the study area are absent from the model.
3. Finalize the plan using the returned versions, values, and sources. If the segment is missing from the snapshot, return to the preview. If a required input is unavailable, report the missing input. Any substitute that changes the agreed scenario goes back through confirmation.
4. Submit the plan to deterministic validation and simulation. The prototype can use a fixed mapping from `closure` to `closed_link_ids`. An LLM can later propose multiple supported edits for broader requests while preserving this handoff.

A request to compare options can show the relevant differences side by side. If the planner asks for a winner, use the metric in the spec and leave options unranked when the runs do not support a fair comparison. An unserved-trip difference, for example, can make a total travel-time ranking misleading.

## Run plan

| Field | Meaning |
|---|---|
| `network_snapshot_id`, `demand_profile_id` | Versions shared by every run in the comparison. |
| `method`, `settings` | Configured assignment method and applicable parameters with units. Settings stay fixed across the comparison. |
| `baseline`, `alternatives` | One baseline with an empty edit list and one or more named alternatives with explicit closed link IDs. |
| `comparison_metric` | The requested ranking criterion, if any. |
| `assumptions`, `sources` | Network and demand provenance, default values, and known limits that the reporter should carry through. |

For the Market Street example, the baseline leaves Market Street open and the alternative closes the confirmed directions between First and Second. Both runs use the same Saturday trips. If the planner later wants to compare closing a neighboring block, prepare that closure from the original network too. This lets the planner compare two independent choices.
