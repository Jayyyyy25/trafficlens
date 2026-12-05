# Reporter

The Reporter explains the [ImpactResult](interface-contract.md#simulator--reporter-and-ui) returned by the simulator. It is a local Markdown template in the MVP. The briefing and the [UI](ui.md) share the same numerical result and display formatting.

## API and runtime

Runtime target: Python 3.12, standard-library formatting and `pydantic==2.12.4` for result validation.

Implement `render_briefing(result: ImpactResult) -> str` in `trafficlens/workflow/reporter.py`. It runs in-process with no external calls. Provide `format_volume(value: float, *, signed: bool = False) -> str` in the same module for UI display. Round to one decimal place for display, drop a trailing .0, and prefix positive changes with + when signed. Normalize values that round to zero to display as 0. Keep the original values in the result record.

## Briefing logic

1. Name the confirmed block, modeled period and method. Describe shortest path as rerouting under the assumed demand. When `requested_period` has a value, show it alongside the accepted profile period. This also covers a holiday first requested in a follow-up. The actual modeled period always comes from the result's profile.
2. Resolve each `top_gainer_link_ids` entry against `links` and use its label and signed volume change. Mention when no links gain volume. Use `LinkImpact.label` and `LinkImpact.direction` when distinguishing nearby links.
3. Report served and unserved quantities for both runs in vehicles per modeled period. Explain any unserved quantity as trips without a route inside the model. Use the scenario trip total even when the closure has no rerouting alternatives.
4. List the demand source and synthetic label, the network attribution, and the resolved parameters, units, and defaults from `result.parameters`. Cite valid source URLs where provided and show versioned local references as text. Treat every displayed value as modeled unless its source record identifies an observed input.

For a result question, expose `explain_result(result: ImpactResult, topic: ResultTopic) -> str`. Use the same formatting and facts as the briefing. For `gainers`, show the ranked directed links and changes. For `trip_totals`, show input, served and unserved for each run. For `demand`, explain the requested and modeled periods, demand source and synthetic label. For `method`, describe the fixed trip table, shortest-path routing and closure exclusions. For `other`, state the available topics and scope. The answer uses the saved result and can run offline for a selected topic.

The briefing describes results already present in the record. Use the signed link changes to identify roads worth examining. Omit unsupported congestion, delay, or recommendation claims. Tests should compare at least one named change and trip total between this output and the shared result.
