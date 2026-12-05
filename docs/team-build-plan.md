# TrafficLens three-person build plan

Build one verified closure from a question to a confirmed preview and impact result. Agree on [interface contract v1](interface-contract.md) first so each workstream can build against the same records. Keep the local demo runnable throughout integration.

## Implementation decisions

| Question | Agreed answer | Component reference |
|---|---|---|
| 1. What does Data need beyond the 245 links, 178 nodes and 33 street names? | The counts help check the snapshot. Running the demo needs the directed graph, the block’s verified link IDs, the trip profile and the travel costs. Checking the reported detour also needs its expected results. | [Demo inputs](data.md#demo-inputs-and-implementation-files) |
| 2. Who supplies the trip origin and destination? | The planner names the block to close and may request a period. The accepted demand profile supplies the trip endpoints and vehicle counts for both runs. The original endpoint IDs for the 80-trip demo still need to be recovered. | [Closure endpoints and trip endpoints](data.md#closure-endpoints-and-trip-endpoints) |
| 3. What context carries into a follow-up? | Workflow retains the draft and ordered choices during clarification. A result question reads the saved run. A revision inherits the accepted selections, resolves the requested change and requires fresh confirmation. | [Conversation stages](workflow.md#conversation-stages) |
| 4. What reaches both the map and the briefing? | The same `ImpactResult` carries each link’s street, direction and modeled volumes. It also carries the requested period and accepted profile, including when a holiday request was answered with an explicitly accepted Saturday profile. | [Result contract](interface-contract.md#simulator--reporter-and-ui) |
| 5. Which models do the three workstreams share? | Orchestration owns the Pydantic definitions for actions, workflow steps, state and component records. Data and UI use those types. Generate one fixture for each of the five response statuses from the same models. | [Pydantic models](interface-contract.md#pydantic-models-for-the-conversation) |
| 6. Which provider and packages should developers use? | OpenAI handles intent extraction and result-question classification. The picker and saved-result topic buttons work offline. Use the planned CPython 3.12 package pins below and validate them together at bootstrap. | [OpenAI configuration](intent-agent.md#api-and-runtime) and [package pins](#package-pins) |

## Ownership

| Workstream | Owns | First deliverable |
|---|---|---|
| **Data and Simulation** | `trafficlens_data.py`, `trafficlens/simulation.py`, `data/`, `tools/check_demo.py`, `tests/data/` and `tests/simulation/` | Load the demo files, find the verified block, and reproduce the baseline and closure with all 80 synthetic trips accounted for. |
| **Agent Orchestration** | `trafficlens/contracts.py`, `trafficlens/workflow/`, `tests/fixtures/`, `tests/workflow/`, `tests/integration/`, shared package and dependency files | Land the contract and fake workflow, then integrate parsed intent, confirmation, the builder, simulator calls, and briefing. |
| **UI** | `app.py`, `trafficlens/ui/`, `tests/ui/` | Render the fixture responses, then connect those same screens to the real workflow. |

Start all branches from the shared bootstrap. The orchestrator owner is the single writer for shared contracts and dependencies. Review a proposed change with both sides of the boundary, update the models, spec and fixtures in one change, and sync it before merging dependent work. Use branches such as `feat/data-simulation`, `feat/orchestration`, and `feat/ui`.

## Six-hour milestones

| Elapsed time | Exit condition |
|---|---|
| 0:00–0:30 | Agree on the contract and land the shared skeleton. Include a tiny graph, a compatible trip profile, one response for every status, and a fake workflow exposing `advance`. Prepare ambiguous road candidates in the test fixture even if the actual demo catalog starts with one verified closure. |
| 0:30–1:30 | Run the known Jalan Mesui detour with shortest path. In parallel, wire preview and choice screens to the fixtures and implement the controller. Keep the documented shortest-path path for the demo. Evaluate a different solver only after both baseline and closure are reproducible. |
| 1:30–3:30 | Connect the real Data adapter to Workflow and validate the completed result against the UI fixture. Cover a stale preview and a trip cut off by closure. |
| 3:30–5:00 | Merge Data and Simulation first, then Agent Orchestration, then UI. Exercise the handoff after each merge. Run an exact question, an ambiguous question, and a request for an unsupported period. |
| 5:00–6:00 | Rehearse from merged `main`, run offline through the picker, and save a computed demo result. Add a second verified selectable block only if the first works end to end. |

## Merge checks and local run

- **Data and Simulation** validate the complete contract output, test cross-street matching at separate endpoints, and verify that closed directions carry zero scenario volume. Each run accounts for all input trips.
- **Workflow** validates both adapter calls and all five response statuses. Drive a request from ambiguity through selection, preview, and confirmation with a fake intent parser. Verify that an old preview cannot call the simulator.
- **UI** renders the five status fixtures and sends the offered IDs back unchanged. Verify that the map and briefing use the same figures and that rerendering the map does not run the simulator.
- **Integration** uses the real local adapter and shortest-path solver, with deterministic intent, to reproduce one closure without live services. Use a real provider call only for the optional live language demo. Include citations, modeled period, and any unserved trips in the final view.

Check a result question leaves the assignment call count unchanged, an accepted revision triggers exactly one additional comparison, and a new question starts with empty context. Check that a holiday first requested on clarification and opposite-direction link labels survive serialization through the briefing and map.

### Package pins

Use CPython 3.12 and one local process. The orchestration owner puts these direct pins in `requirements.txt` at bootstrap. These are planned versions. Validate them together in a clean environment and record any accepted pin change in the owning component doc.

| Component | Direct package pins |
|---|---|
| Shared contracts, Data, Workflow, Builder, Simulator, Reporter | `pydantic==2.12.4` |
| Intent | `openai==2.8.1`, `pydantic==2.12.4` |
| UI | `streamlit==1.50.0`, `folium==0.20.0`, `streamlit-folium==0.25.3` |
| All test suites | `pytest==8.4.2` |

### Local run

Once the code and data artifacts are present, run from the repository root:

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m pytest
python -B tools/check_demo.py
streamlit run app.py
```

The smoke test loads `data/scenarios/jalan-mesui.json` and exercises the same adapter, builder, and `run_simulation(plan)` entry point as the app. It checks the expected detour streets, the 80-to-zero change on the reported link, and trip accounting in both runs. See [Demo acceptance](simulator.md#demo-acceptance). The plan reports the demo artifacts in the Space. The current checkout needs those artifacts and the implementation before these commands can run.
