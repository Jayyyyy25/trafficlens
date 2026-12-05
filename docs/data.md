# Data

Data supplies a small, consistent set of inputs for the [Intent Agent](intent-agent.md) and [Scenario Builder](scenario-builder.md). For the six-hour build, use local files with stable IDs. Put document retrieval behind this interface when it becomes useful. The component can operate without an LLM.

## Inputs to prepare

| Input | Contents |
|---|---|
| Road network | One cached district snapshot. Each directed link has its own ID, start and end node, street name where known, geometry, and free-flow travel time. Store length, speed, and capacity when available or needed by the selected method. |
| Road index | Named segments and cross streets mapped to directed link IDs and map geometry. Group both directions of a two-way block for confirmation, while preserving their distinct IDs. |
| Demand profile | One synthetic set of origin–destination trip quantities tied to the network snapshot. Record the modeled period and duration, the method used to construct the profile, and its total demand. For a demo, a few documented origin–destination pairs are enough to show a detour. |
| Parameter table | Only values the configured model uses. For each parameter, store its scope, value, unit, source, and whether it is a measured value or a default. |

Use explicit units and stable versions. For example, store trip quantities as vehicles for the modeled period. If a capacity is supplied in vehicles per hour, normalize the assignment inputs to consistent units and retain the original value and unit in the source record.

## Lookups

| Lookup | Response |
|---|---|
| Road search by street and optional cross streets | Zero or more candidate segments, each with a display label, geometry, directions, and link IDs from the current snapshot. |
| Network by snapshot | The graph and link geometry, with its study boundary, source, and recorded gaps or defaults. |
| Demand by profile | Origin–destination quantities, period, duration, total, source, and synthetic or observed label. |
| Parameters by method and road class | Only the values that match the request, with units and provenance. Required values that cannot be resolved are reported as missing. |

Treat no matches, multiple matches, and missing datasets as different outcomes. Intent can ask the planner about ambiguous roads. The builder can stop on a missing required dataset before it tries to simulate.

## Sources and defaults

Keep quantitative parameters in the table so the simulator can consume a value directly. If the project later adds retrieval-augmented generation (RAG), use document excerpts for modeling guidance or case-study context. Return a document title, location or URL, and the relevant passage. The other agents can only retrieve these records through Data.

For the demo, make it possible to trace a flow change back to the network snapshot, the synthetic trip profile, and any parameter default actually used. A cited default explains an assumption. It does not turn a modeled traffic volume into an observed count.
