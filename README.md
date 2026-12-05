# TrafficLens · Kuala Lumpur

A street-change simulator for five selected segments in Bukit Bintang, Kuala Lumpur, Malaysia. Ask a question to simulate a one-hour scenario and download a briefing. The agents ask for missing details and carry your reply into the same analysis.

## Run

From the project directory:

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python serve.py --port 8766
```

Open **http://127.0.0.1:8766**. To use an existing OpenAI key, supply the server environment variable `OPENAI_API_KEY` or store a single `OPENAI_API_KEY=...` line in the git-ignored `.env.trafficlens.local` file in the project root. The server reads it locally. The browser receives only the workflow availability flag. Refresh the page after adding the key. Set `OPENAI_MODEL` in the server environment to override the default `gpt-4.1-mini`. Opening index.html directly uses offline interpretation and the same traffic solver.

## Workflow

1. **Planning intent agent** uses the OpenAI Agents SDK to extract the street, intervention, time period and unresolved details into a typed proposal.
2. **Kuala Lumpur network reviewer agent** receives that proposal, the original question and the local segment catalogue. It calls one of two SDK function tools. The clarification tool requests missing information. The simulation tool validates the exact OSM segment and scenario, then runs the local assignment engine on the server.
3. **Results** appear automatically when the simulation tool returns. The deterministic Frank–Wolfe solver assigns identical demand to the baseline and scenario networks. A template produces the numerical briefing. The SDK orchestrates both agents directly. LangGraph is not a dependency. Manual controls and the file-mode parser use the same solver in the browser.

## Guided tests

Use the guided questions below the results or type them yourself. Select **Analyze question**. If prompted, enter an answer under **Your clarification** and submit. Inspect **Model details** or **Export briefing** once the map updates.

| Question | What to check |
|---|---|
| Could we use Jalan Alor for a marathon on Saturday midday? | Expect a question about car access. Reply “Reserve the block exclusively for runners.” The reviewer can then run the closure scenario. |
| Close Jalan Alor on weekends. | Weekend midday, 2,400 synthetic trips. The highlighted segment falls from about 375 vehicles/hour to zero. Network travel time rises from 47.19 to 52.07 vehicle-hours. |
| Convert one lane of Jalan Mesui to a bus lane in the morning peak. | Morning peak, 3,600 synthetic trips. The mapped one-way segment has two tagged lanes. The edit reserves one. The network-wide time change rounds to zero at the displayed precision. |
| Limit Jalan Bedara to 20 km/h in the evening peak. | Evening peak. Modelled segment flow falls from about 470 to 438 vehicles/hour. |
| Close Jalan Sahabat. | The period is missing. The interpreter should request clarification. Reply “during the morning peak” in the clarification field. |

## Data register

* **External** — © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright). The bundled extract contains actual geometry, junctions, names, road classes, one-way and available lane tags. The source bounding box is [101.7060,3.1433 to 101.7120,3.1494](https://api.openstreetmap.org/api/0.6/map?bbox=101.7060,3.1433,101.7120,3.1494). OSM includes complete intersecting ways, so some geometry extends outside the box. The latest object timestamp in the bundled file is December 4, 2026. The derived network is also available under ODbL. Run `python3 tools/prepare.py` to rebuild it.
* **Synthetic** — twelve selected junctions stand in for travel zones. Origin/destination weights, decay, period totals, free-flow speeds, effective capacities and missing lane counts are demo assumptions. Tagged two-way lane totals are divided between directions with a one-lane minimum. The synthetic weekend, morning, evening and off-peak periods contain 2,400, 3,600, 3,200 and 1,800 trips respectively.
* **Computed** — segment length, directional route assignments, vehicle-hours, distance, flow differences and convergence. The time function uses BPR coefficients 0.15 and 4. The solver aims for relative gap 0.0001 and allows 3,000 iterations. [Assignment method reference](https://www.aequilibrae.com/docs/python/v1.5.2/traffic_assignment/traffic_assignment_insights.html).

Results describe first-pass scenarios on this extract. No observed traffic counts or local calibration are supplied. The model omits time-specific access rules, turn restrictions, junction queues, travel beyond the extract and transit passenger effects. A mapped street may have different operational access at the requested time, particularly around night markets.

## Verify

`node tools/test.cjs` checks all 64 supported combinations for convergence, zero closed-link flow and per-node flow conservation. The catalogue limits bus-lane conversion to the selected Jalan Mesui segment.
