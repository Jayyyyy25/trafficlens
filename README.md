# TrafficLens

TrafficLens helps a council planner ask what happens when a street closes and see where the model sends the traffic. The six-hour prototype covers full closures to car traffic in one district. It returns a map of the modeled changes and a short briefing the planner can use to decide which streets to investigate.

The prototype uses a cached road network and one synthetic trip profile. Every result should identify that profile and say that the volumes are modeled estimates under those assumptions.

## How a request runs

```mermaid
flowchart LR
    User([Planner]) --> Intent[Intent Agent]
    Intent -->|Confirmed scenario spec| Builder[Scenario Builder]
    Intent <-->|Road lookup| Data[Data]
    Builder <-->|Input requests and evidence| Data
    Builder -->|Proposed run plan| Simulator[Validate and simulate]
    Simulator -->|Baseline and scenario results| Diff[Compute impact]
    Diff -->|Impact result| Report[Map and briefing]
    Report --> User
```

1. **Intent Agent captures the question.** Turn the planner’s request into a scenario spec. Use local road lookup to find candidate segments and highlight the match on the map before the run. Ask follow-up questions only when the answer would change the experiment, with a maximum of three clarification turns. If a required detail is still unresolved, offer a direct segment picker or explain what input is missing. If the planner requests a time period the prototype cannot model, show the available profile and let them decide whether to use it.
2. **Scenario Builder designs the comparison.** A single closure calls for a baseline and one changed network. Comparing two closures calls for two alternatives against one shared baseline. The builder proposes the edits, asks Data for the necessary inputs, and finalizes the run plan once it knows which inputs are available. If the planner asks which option is better, the spec must say what “better” means before the builder ranks anything. Keep automatic search for new alternatives outside the prototype.
3. **Data supplies inputs and sources.** Expose typed lookups for road segments, network snapshots, demand profiles, and model parameters. Return resolved IDs, units, provenance, and any defaults. Data is the only component that retrieves from the knowledge base. Start with cached inputs and a small parameter table. Add retrieval from documents when there are enough sources to justify it. A separate LLM is optional behind the same interface.
4. **Simulation and impact calculations run in code.** Validate the segment IDs, directions, and required inputs. Apply each closure to a copy of the network and use the same trip profile throughout the comparison. Run AequilibraE if the baseline and closure work early enough. Compute the per-link changes and account for trips that lose their route. Flag changes in the number of served trips before presenting any network-wide travel-time comparison.
5. **Reporter explains the result.** Build the map, headline figures, and briefing from one impact result. Highlight the closure separately from links that gain or lose traffic. Show the top gaining streets and their absolute changes, along with the demand source and any unserved trips. The Reporter Agent can explain what a finding means for the planner. Code supplies the numbers and can render a complete briefing from a template if the agent is unavailable.

## What passes between components

| Record | What it carries |
|---|---|
| **Scenario spec** | Original question, closure type, confirmed segment IDs and directions, demand period or accepted profile, alternatives explicitly requested, and the comparison metric if the user wants a ranking. |
| **Run plan** | Network snapshot, fixed demand profile, baseline, explicit list of edits for each alternative, simulator settings, and the sources and assumptions behind those settings. |
| **Impact result** | Baseline and scenario link volumes, geometry and signed changes, trips served and unserved, and model status and assumptions. Include convergence and travel-time metrics only when supported by the run. |

Keep these three records inspectable. If an unexpected street lights up, a developer should be able to tell which segment was selected, what edit was applied, and which model outputs drove the finding.

## Developer notes

- [Intent Agent](docs/intent-agent.md) covers clarification, road matching, and the confirmed scenario spec.
- [Scenario Builder](docs/scenario-builder.md) covers alternatives, input requests, and the run plan.
- [Data](docs/data.md) covers cached inputs, parameter lookup, and provenance.
- [Simulator and impact calculations](docs/simulator.md) covers both model paths, trip accounting, and result comparison.
- [Reporter](docs/reporter.md) covers the map, figures, and briefing.

## Six-hour build plan

| Time | Work and exit condition |
|---|---|
| **0:00–1:30** | Pick one corridor with a plausible alternate route. Prepare the cached network and a fixed trip profile. Prove the baseline and one closure before wiring any agents. Check that the affected directions carry zero traffic after closure and that every input trip is served or counted as unserved. |
| **1:30–3:30** | Connect the comparison to a readable map. Highlight the closed segment, show signed volume changes, and list up to three streets that gain the most traffic. Verify the map and figures agree for one known detour. |
| **3:30–5:00** | Add plain-English input, segment lookup and confirmation, and the briefing. Run the full path from a question to a result. Keep direct segment selection available if the LLM call fails or the match remains ambiguous. |
| **5:00–6:00** | Rehearse a supported request and an ambiguous request. Save a successful run for the demo. If the first closure works end to end, add a second selectable segment and reuse the baseline to compare them. |

**Decision at 90 minutes.** If AequilibraE cannot complete both runs, switch to deterministic routing on a small graph built from the study area. Assign trips to the fastest available paths before and after the closure. Keep the same request and result flow, and label the output as modeled rerouting. Hide congestion, delay, and equilibrium metrics with this fallback.

Leave live data fetching, hybrid RAG, additional intervention types, PDF export, and the chatbot benchmark for later. Use a simple sequence of calls until the workflow needs more orchestration.

## What a successful demo shows

- A planner asks to close a named block. TrafficLens highlights the intended segment and waits for confirmation. An ambiguous request prompts a clarifying question.
- The closure changes flows on nearby streets. The map and briefing use the same values, with meaningful units and a legend that distinguishes volume change from congestion.
- The briefing identifies the synthetic demand profile, the method used, and any trips without a route. A planner can see which streets to investigate and what assumptions the finding depends on.
