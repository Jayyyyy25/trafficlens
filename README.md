# TrafficLens

TrafficLens lets a council planner ask what happens when a street closes, confirm the affected block on a map, and see where the model sends traffic. The MVP covers one closure to car traffic in one district and returns a map and a short briefing.

Start with the Jalan Mesui demo in Bukit Bintang, Kuala Lumpur. It uses an OpenStreetMap network and a fixed synthetic Saturday demand profile. Its results show modeled rerouting under those assumptions. The Space's data plan reports a verified detour for 80 synthetic vehicles. This checkout contains developer documentation. Bring in or reproduce the demo artifacts before running the smoke test.

## Architecture

```mermaid
flowchart LR
    U[Planner UI] <-->|Action and WorkflowStep| W[Workflow]
    W <-->|Question and parsed intent| I[Intent Agent]
    W -->|Confirmed ScenarioSpec| B[Scenario Builder]
    W <-->|Road and profile lookups| D[Local Data adapter]
    B <-->|Load pinned inputs| D
    B -->|RunPlan| W
    W <-->|RunPlan / ImpactResult| S[Simulator and impact calculation]
    W <-->|ImpactResult / briefing| R[Reporter]
    D --- F[Cached network and demand]
```

Use one Python process. The OpenAI-backed Intent Agent handles the planner's wording. Workflow keeps the accepted block, demand period and latest result in the local session. A planner can ask about that result or revise the closure and confirm a new run. A direct picker is available if intent parsing is unavailable or ambiguous. Data lookup, confirmation, scenario construction, simulation, and reporting run in deterministic code. The shared API is Python calls. The MVP uses local source metadata, with RAG, live traffic APIs, and an HTTP service outside its scope.

## Implementation layout

The paths below describe the implementation target. Reuse the reported data module and demo files when integrating that work.

```text
app.py                              Streamlit entry point and dependency setup
trafficlens/
  contracts.py                      Shared records and boundary validation
  workflow/
    orchestrator.py                 Conversation state and request routing
    intent.py                       Structured parsing and clarification
    scenario_builder.py             Confirmed scenario to run plan
    reporter.py                     Briefing and shared display formatter
  simulation.py                     Assignment and link impact calculation
  ui/                               Preview, results map, and controls
trafficlens_data.py                  Local data loaders and contract adapter
data/
  network.geojson                    Versioned directed network
  demand.json                        Synthetic trip profile
  parameters.json                    Model settings and source metadata
  segments.json                      Verified selectable blocks
  scenarios/jalan-mesui.json          Closure and expected demo result
tools/check_demo.py                  Offline detour smoke test
tests/                              Shared fixtures and integration checks
requirements.txt                     Demo and test dependencies
```

## Developer reference

Start with the [six implementation decisions](docs/team-build-plan.md#implementation-decisions) for the agreed answers on data, conversation stages, reporting, shared models and dependencies. Use the [interface contract](docs/interface-contract.md) for field names, units and allowed actions.

- [Workflow](docs/workflow.md) and [Intent Agent](docs/intent-agent.md) cover request state, road selection, and confirmation.
- [Data](docs/data.md) and [Scenario Builder](docs/scenario-builder.md) cover cached inputs and the run plan.
- [Simulator](docs/simulator.md) and [Reporter](docs/reporter.md) cover the comparison and its briefing.
- [UI](docs/ui.md) covers the planner interaction and map.
- [Team build plan](docs/team-build-plan.md) covers ownership, milestones, and the merge checks.
