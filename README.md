# TrafficLens

TrafficLens lets a council planner ask what happens when a street closes, confirm the affected block on a map, and see where the model sends traffic. The MVP covers one closure to car traffic in one district and returns a map and a short briefing.

## Run locally

From this directory, use Python 3.12:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m pytest -q
.venv/bin/python tools/check_demo.py
.venv/bin/streamlit run app.py --server.address 127.0.0.1
```

Choose Jalan Mesui on the map or in **Find a street**, review the block and press **Run closure**. Inspect a directed link for before/after counts. Result topic buttons, revision, routing and map assets work locally. After a key is configured in the launching process via `OPENAI_API_KEY`, text requests use OpenAI structured parsing. Override the model with `TRAFFICLENS_INTENT_MODEL`. Without a key or when parsing fails, use the street picker and saved-result topics.

## Included demonstration

The included four-street network has 110 directed links. The rebuilt snapshot and synthetic profile have distinct version IDs from the original design fixture. The synthetic profile assigns 80 cars from OSM node 1657066287 to 1657066288 during Saturday 09:00–10:00 Kuala Lumpur time. A full closure of the one-way Jalan Mesui block excludes six directed links. The ordered detour is Jalan Nagasari → Jalan Berangan → Lorong Ceylon. All 80 synthetic trips have a route in both runs. A second selectable closure is available on Jalan Nagasari.

Road geometry comes from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL. The [district extract](https://api.openstreetmap.org/api/0.6/map?bbox=101.705,3.143,101.713,3.149) supplies the four named streets. `tools/import_osm.py` converts a saved XML extract to the network and fingerprints it. A different extract requires revalidating the closure IDs, trip endpoints and expected route before changing the demo snapshot. Speeds (25 km/h) and demand are assumptions. Unreachable trips count as unserved inside the study network.

The implementation lives in `app.py` and `trafficlens/`; `data/` contains its versioned inputs. The sections below and the documents in `docs/` describe the original design and target interfaces. The implementation combines data, scenario construction, assignment and reporting in `trafficlens/model.py` and uses a bundled interactive map.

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
