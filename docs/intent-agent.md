# Intent Agent

The Intent Agent turns a planner’s question into a confirmed scenario spec. It owns the conversation and uses [Data](data.md) to look up roads and the available demand profile. The [Scenario Builder](scenario-builder.md) receives the spec once the planner has confirmed it.

## Conversation and road matching

1. Extract the intervention, street and optional cross streets, requested period, and any explicit alternatives or comparison metric. The prototype supports full closures to car traffic within the loaded district.
2. Search the cached road index using the street description. Data returns candidate geometry, the available directions, and stable segment and link IDs. Use the same network snapshot for the preview and the eventual run.
3. When a detail would change the run, ask the shortest question that resolves it. For example, if Market Street matches two blocks, show both on the map and ask the planner to choose. Allow up to three clarification turns. Use the direct picker if the wording remains ambiguous or the LLM is unavailable. An unsupported road or intervention gets a clear explanation of the available scope.
4. If the requested time period has no matching profile, show the available profile and ask the planner to accept it. Keep the requested period and accepted profile separate so the briefing can say what was actually modeled.
5. Highlight the entire proposed closure and show the modeled period together. Confirm this preview before handing off the spec. The confirmation action can be a button and does not need another LLM call. A later change to the segment, directions, or profile requires a fresh preview.

Retain the current draft while clarifying. A reply such as “the block by Second Avenue” should update the location without dropping the previously stated Saturday period.

## Confirmed scenario spec

| Field | Meaning |
|---|---|
| `question` | Original question for the briefing. |
| `network_snapshot_id` | Network version used to resolve and preview the closure. |
| `alternatives` | The explicitly requested options, each with a label, `closure` intervention, and confirmed directed link IDs. A two-way closure includes all modeled directions on the selected block. |
| `requested_period` | The planner’s wording or the normalized period, if supplied. |
| `demand_profile_id` | The profile the planner saw and accepted. |
| `comparison_metric` | The criterion the planner chose if requesting a ranking. A map showing both options can leave this unset. |

For the demo, “Close Market Street between First and Second on Saturday” should resolve to one highlighted block and the Saturday demo profile. “Close Market Street” should produce a question or picker when there are multiple candidate blocks. Neither request reaches the simulator before confirmation.
