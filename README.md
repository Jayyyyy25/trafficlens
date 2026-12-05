# TrafficLens · Kuala Lumpur

A street-change simulator for five selected segments in Bukit Bintang, Kuala Lumpur, Malaysia. Ask a question to simulate a one-hour scenario and download a briefing. The agents ask for missing details and carry your reply into the same analysis.

## Run

Run from the project directory with Python and Node.js on your PATH.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python serve.py --port 8766
```

Open **http://127.0.0.1:8766**. To use an existing OpenAI key, supply the server environment variable `OPENAI_API_KEY` or store a single `OPENAI_API_KEY=...` line in the git-ignored `.env.trafficlens.local` file in the project root. The server reads it locally. The browser receives only the workflow availability flag. Refresh the page after adding the key. Set `OPENAI_MODEL` in the server environment to override the default `gpt-4.1-mini`. Opening index.html directly uses offline interpretation and the same traffic solver.

## Workflow

1. **Intent.** OpenAI extracts the street, intervention, demand period and missing details into a typed proposal.
2. **Validation and clarification.** Python resolves the exact block from the local catalogue. LangGraph checkpoints the draft and pauses when a detail is missing. The browser sends the reply with the same thread and interrupt IDs.
3. **Assignment.** The existing JavaScript Frank–Wolfe solver runs the baseline and scenario against the same demand. In OpenAI mode the server runs it through Node.js. The offline browser uses the same solver.
4. **Reporting.** A single OpenAI structured call writes a headline and qualitative findings linked to evidence IDs. The app supplies the exact numbers and required qualifications. Computed findings remain available if the Reporter call fails. **Ask about these results** uses the saved runs.

LangGraph owns the active planning threads and their results in server memory. Restarting the server clears the checkpoints. The offline workflow uses browser state.

## Compare another arrangement

Open **Compare a feasible alternative** under **Impact briefing**. Test another supported edit on the same segment and profile, or choose **Start one hour earlier** and enter the estimated trips for that hour. The earlier-hour comparison keeps the same relative origin–destination weights and recomputes both the baseline and the intervention using the supplied trip count. The briefing compares the added seconds per trip and the largest increase on a receiving segment for both arrangements. Use it as a sensitivity test until earlier-hour traffic inputs are verified.

## Guided tests

Use **More examples** or type into the composer and send the question. If prompted, reply in the same composer. You can also pick a block on the map, review its intervention and demand period, then choose **Run scenario**. Inspect the map layers or use **Run details**, **Copy briefing**, and **Export briefing** to review the result. **Ask about this result** includes preset questions and a free-text Reporter form for connected runs.

| Question | What to check |
|---|---|
| Could we use Jalan Alor for a marathon on Saturday midday? | Expect a question about car access. Reply “Reserve the block exclusively for runners.” The same thread then runs the closure scenario. |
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

`node tools/test.cjs` checks all 64 supported combinations for convergence, zero closed-link flow, per-node flow conservation and the earlier-hour evidence. `.venv/bin/python -m unittest tools.test_workflow` verifies clarification, comparison and follow-up against the real solver and a fake OpenAI response. The catalogue limits bus-lane conversion to the selected Jalan Mesui segment.
