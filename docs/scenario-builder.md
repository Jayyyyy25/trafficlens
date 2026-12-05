# Scenario Builder

The Scenario Builder turns the confirmed [ScenarioSpec](interface-contract.md#intent-agent--scenario-builder) into a concrete [RunPlan](interface-contract.md#scenario-builder--simulator). It has one deterministic rule in the MVP. A full closure runs the original network as a baseline and excludes the confirmed directed links in the scenario.

## API and dependencies

Runtime target: Python 3.12 and `pydantic==2.12.4` for `ScenarioSpec` and `RunPlan`.

Implement `build_run_plan(spec, data, method) -> RunPlan` in `trafficlens/workflow/scenario_builder.py`. The `data` argument is the [local adapter](data.md). The configured method comes from the workflow, with `shortest_path` used for the first integration. The builder runs in the same process as Workflow.

## Logic

1. Call `load_inputs(spec.network_snapshot_id, spec.demand_profile_id, method)` once. Verify the returned snapshot and profile match the confirmed IDs.
2. Resolve the confirmed segment against the same snapshot with `find_segments(snapshot_id, None)`. Verify that its directed IDs match the spec and that each one exists in the loaded graph. An empty or mismatched selection is a contract error. A missing dataset or method is a missing-input error.
3. Create `RunPlan.baseline` with `run_id = "baseline"` and an empty closure list. Create `RunPlan.scenario` with `run_id = "closure"` and the confirmed directed IDs. Embed the same immutable normalized inputs for both.
4. Return the plan to Workflow for `run_simulation(plan)`. Keep resolved parameters, assumptions, and their sources in the input bundle for the eventual result. Let Workflow map validation errors to its error payload and prompt a fresh request if the pinned snapshot is unavailable.

The builder records only the link edits listed in the spec. It leaves trip quantities, timing, traversal settings, and the input graph intact. The simulator applies the scenario's link exclusions during traversal of the shared graph. For the demo, the snapshot stays `bukit-bintang-v1` and the profile stays `saturday-demo-v1` for both runs.
