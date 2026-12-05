# Planner UI

TrafficLens is a localhost desktop workspace for exploring a full road closure in Bukit Bintang. A planner can describe the closure, click a verified block, or find it with the keyboard. All three paths lead to one review panel. **Run closure** is the only control that starts the baseline and closure comparison. The approved start, review and impact mockups are on the [Frontend and UI Implementation Plan](https://chatgpt.com/space/page_5822b86dd64c8191ac916dc3552363e3).

## Desktop screens

| Screen | Layout and interaction |
|---|---|
| Start a scenario | Use one header with TrafficLens on the left and Bukit Bintang on the right. At 1440 × 900, give the conversation about 38% of the width and the map the rest. Open with “Which road would you like to close?” Choosing “Close Jalan Mesui on Saturday” fills the composer for editing. Enter sends and Shift+Enter adds a line. Keep the composer visible, user messages in soft gray bubbles, and replies in one TrafficLens voice. Place **Find a street** on the map with an equivalent keyboard-accessible block list. |
| Review the selected block | Highlight the whole block and mark its two bounding junctions. Anchor a single panel to the map showing the street, junction names, full closure to cars, affected directions, modeled period with timezone, and demand source type. For the demo, show Saturday 09:00–10:00 Kuala Lumpur time and synthetic demand. A map selection adds a quiet “Selected on map” event and preserves unsent composer text. **Run closure** confirms the displayed preview. **Clear selection** dismisses it and keeps the conversation. |
| Inspect the impact | Keep the map centered and zoomed as the planner left it. Lead with the trip outcome, the actual modeled period and demand source. Clicking a directed link opens its figures. **Run details** holds the ranked increases, trip accounts, assumptions and sources. Keep the composer available for a result question. **Preview closure here** starts a separate draft for an eligible block. |

## Runtime and ownership

Use CPython 3.12, `streamlit==1.50.0`, `folium==0.20.0`, and `streamlit-folium==0.25.3`. The real and fixture workflows return the same `pydantic==2.12.4` records. The UI owns rendering and input events. Workflow owns scenario state, validation and execution. [Shared interface](interface-contract.md#ui--workflow) · [Team ownership and package pins](team-build-plan.md#package-pins)

| Planned file | Responsibility |
|---|---|
| `app.py`, `trafficlens/ui/workspace.py` | Configure Workflow and compose the panes. Keep the latest step, conversation display, unsent text, viewport, inspected link and pending submission in session state. |
| `trafficlens/ui/chat.py` | Render the composer, messages, clarification choices, pending indicator and run receipt. |
| `trafficlens/ui/map_view.py`, `trafficlens/ui/selection.py` | Draw the network and candidate overlays, connect map and keyboard selection, preserve focus and render the shared review panel. Keep GeoJSON coordinates in longitude/latitude order until a map API requires conversion. |
| `trafficlens/ui/results.py` | Render the briefing, link inspector, rankings and sources using the returned result and the shared `format_volume` formatter. |

### Integration boundary

Call `advance(state, action) -> WorkflowStep` in process. Use the returned `request_id` to bind the conversation and map to a completed comparison, and `link_id` to bind the inspector to its directed row. The Space plan also describes a service-backed deployment with HTTP catalog and simulation endpoints, a run ID and solver convergence fields. The repository MVP uses a local Data adapter, the synchronous shortest-path simulator and the five Workflow statuses below. Browser components receive display data through Workflow. Provider credentials stay on the application host. [Workflow](workflow.md) · [Result contract](interface-contract.md#simulator--reporter-and-ui)

**Map-first entry needs a shared handoff.** In v1, a new interaction accepts `start(text)`. Workflow offers selectable IDs later, in a selection or confirmation step. Those payloads suffice for clicking an offered block or choosing it by keyboard. They do not supply a district map and selectable IDs on first load. To deliver the approved opening screen, agree with Workflow and Data on a picker entry from null state that returns a pinned snapshot, background road geometry, map bounds, attribution, and verified candidates with both bounding junction names and marker positions. A block can comprise several directed lines, so taking the endpoints of the first line can mark only part of it. Cover that entry in the shared contract and fixture before wiring the initial click. A click must resolve to an offered `segment_id` and then use the normal selection and confirmation flow. Keep hit targets keyed by ID so an intersection or an overlapping street name cannot silently select the wrong block.

## Workflow actions and recovery

Render each step from its payload and pass its state back unchanged. Dispatch once per explicit submission. Keep a pending flag and associate callbacks with the displayed request and preview. Ignore superseded callbacks, including an older confirmation after a selection has been cleared. Panning, zooming, scrolling, editing text, inspecting a link and opening details are local interactions. A Streamlit rerun must never replay a submission.

| Workflow status | What the UI sends or displays |
|---|---|
| New question | Submit nonblank composer text as `start` with null state. Offer **New question** from every view. |
| `needs_clarification` | Show the supplied question and choices in their original order. Send a choice or free text as `reply`. Workflow owns the three-turn limit and picker fallback. |
| `needs_selection` | Render the offered blocks with their bounding junctions, geometry and directions. Map and keyboard choices both send `select_segment(segment_id)`. Render offered periods with `select_profile(profile_id)`. Hide controls for empty lists. An unavailable period requires an explicit profile choice. |
| `needs_confirmation` | Use the returned segment and profile for the review panel. Revisions use the offered selection actions and replace the preview. **Run closure** sends `confirm(preview_id)` once and shows progress during the synchronous call. **Clear selection** abandons the active step locally, retires its confirm control and returns to entry with the transcript and unsent text intact. A subsequent request starts from null state. |
| `complete` | Render `result`, the supplied Markdown `briefing` and any follow-up `answer`. **Ask about this result** sends `ask_result(text)`. Topic buttons send `explain_topic(topic)` and work offline. **Revise closure or period** sends `revise(text)`. For **Preview closure here**, open the revision picker with empty text and select the block once its ID is offered. Keep simple result-link inspection local. Each revision requires a fresh confirmation. |
| `error` | Show the returned code, message and request ID. Keep the text available for editing and start a fresh request on resubmission. For a lane-addition request, explain that the supported intervention is a full closure. Identify missing inputs or an incompatible selection using the workflow message. A failed comparison has no link differences to render. |

## Map and run details

Draw the versioned road geometry and display OpenStreetMap attribution. Use a dark hatch for closed links, solid orange for increases, dashed blue for decreases, and gray for unchanged links. Closure styling takes precedence on closed links. Pair patterns with a legend labeled **Change in modeled volume (vehicles per modeled period)**. If strokes overlap in opposite directions, make both rows available in a keyboard-accessible selector keyed by directed link ID. If the map cannot render, keep selection, textual preview, confirmation and inspection available through native controls.

The inspector shows the link’s street, direction, baseline volume, closure volume and signed change. Across map, inspector and briefing, use the same `ImpactResult` and display precision. Preserve fractional flows until presentation. In **Run details**, resolve `top_gainer_link_ids` in the supplied order. Show input, served and unserved trips for each run, the method, requested and accepted periods, parameters, assumptions, limitations and sources. Summing gains across successive links counts a rerouted vehicle more than once. Use trip totals for the headline. Log `result_rendered` with the request ID. [Reporter formatting and briefing](reporter.md)

The approved visual fixture shows 80 served, zero unserved, and a detour via Jalan Nagasari, Jalan Berangan and Lorong Ceylon. Use those values only for the labeled fixture. The v1 result supplies directed link impacts and trip totals. It supplies no ordered route, delay or convergence field. Populate the computed screen from the returned rows and briefing, and keep failed results distinguishable from modeled zero. If the service-backed plan is adopted later, its contract must distinguish partial or unconverged results before the UI can label them provisional, suppress dependent rankings, or show travel-time comparisons for comparable converged runs. [Demo acceptance](simulator.md#demo-acceptance)

## Six-hour integration and acceptance

| Elapsed time | UI exit check |
|---|---|
| 0:00–0:30 | Obtain a fake Workflow step for each of the five statuses and agree on the map-first handoff. Trace a selectable Mesui block through its directed IDs to a result row. |
| 0:30–1:30 | Build the split workspace and cached map. Inspect the fixture’s 80 → 0 closed-link change and verify 80 served and zero unserved in each run. |
| 1:30–3:30 | Exercise chat, map and keyboard entry against the fake adapter. All three highlight the same directed links on `bukit-bintang-v1` with `saturday-demo-v1`. Test an ambiguous block, an unavailable period, clear, revision, double-click and a late reply. One explicit confirmation submits one comparison. |
| 3:30–5:00 | Connect real Workflow. Check zero scenario flow on closed links, both trip accounts, matching signed changes in map and briefing, and recovery from a missing input or failed run. Verify that inspections and result questions leave the simulation call count unchanged. |
| 5:00–6:00 | Rehearse from the integrated checkout and retain a labeled computed result. Check 1440 × 900, 1280 × 800, 1024 × 768 and 200% browser zoom. Complete selection, confirmation and inspection by keyboard with visible focus, one status announcement per action, and a legible grayscale legend. Start with a cold browser cache and outbound requests blocked. Serve essential vectors, renderer JavaScript and CSS locally so map, picker, attribution and briefing work offline. |
