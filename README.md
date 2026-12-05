# TrafficLens · Bukit Bintang

TrafficLens answers traffic-planning questions about the **P.120 Bukit Bintang parliamentary constituency** in Kuala Lumpur. The DOSM boundary defines selection coverage. The routing network extends into the surrounding area so vehicles can take a detour. All selectable roads and segments are derived from the bundled map.

## Start

Use Python 3.10+ and Node.js 20+. Run from this directory:

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python serve.py --port 8766
```

Open **http://127.0.0.1:8766**. The server reads `OPENAI_API_KEY` from the environment or the git-ignored local file `.env.trafficlens.local`. Set `OPENAI_MODEL` to override the default model, `gpt-4.1-mini`. The key stays on the server. Without credentials the app offers a bounded local interpreter and manual scenario controls. Opening index.html directly also supports manual simulation.

## Using the workspace

- Ask about a mapped road, nearby streets at a named landmark, modelled baseline flows, or a proposed change. State a period for a traffic estimate. For a race or event, explain how car access changes.
- A street name selects its entire mapped extent inside P.120. Specify an individual segment ID or two bounding cross streets for a smaller section. Multiple streets can share one explicitly specified edit. Ambiguous endpoints or road access trigger a clarification.
- Supported edits include full closure, a 1–99% capacity reduction, a 5–120 km/h speed cap and one dedicated bus lane where mapped lane counts support it. A speed cap never raises an existing modelled speed.
- For a manual scenario, search for the road name, select the whole street or a segment, then set the period and edit. Clicking a selectable segment on the map opens its controls. **Refresh map** returns to the neutral overview and preserves the report.
- Read the headline finding, the before/after metrics and **Why the model gives this result**. The street table ranks the largest individual segment change for each named street. The audit gives mapped lane/speed coverage, assumptions, unserved trips and solver diagnostics. **Export briefing** downloads the report as Markdown.

## OpenAI agents and LangGraph

**Analyze question** sends the planner’s question and any clarification to the local server. A compiled LangGraph controls the sequence. Each named agent uses the configured OpenAI model through the OpenAI Agents SDK.

| Stage | What happens |
|---|---|
| Intent Agent | Interprets the planner’s words, including the road, extent, period and requested change. An event can leave car access unspecified. |
| Data Agent | Reviews the match against the local road or place catalogue and the available hourly demand. An ambiguous request can end this turn with a clarification. A mapped-data question can go straight to the Reporter. |
| Scenario Builder Agent | Uses the validated target and the shared parameter register to configure the network edit. The server checks the resulting type, period and numeric value against the verified request. |
| Traffic Simulator | The built-in JavaScript solver applies the edit and runs static Frank–Wolfe traffic assignment with a BPR congestion function. It also supports baseline-only questions. The browser worker and server use the same solver code. AequilibraE is not a runtime dependency. |
| Reporter Agent | Selects and orders verified findings. The renderer supplies the underlying solver values, access caveats and evidence for the screen and exported briefing. |

The workspace shows the stages that finished for the current question. **Apply manual scenario** runs the numerical model directly. When OpenAI is unavailable at startup, the page labels the local interpreter and manual controls. [Compiled graph](planning_graph.py) · [Shared parameter register](model-parameters.js) · [Numerical solver](model.js)

## Real, assumed and calculated data

| Source type | What the workspace uses |
|---|---|
| Mapped | DOSM P.120 boundary and OSM geometry, directions, street names or road references, road class, available speed/lanes tags and named landmark locations. The snapshot contains 545 distinct street names/references, 8,115 selectable segments and 24,282 routing segments including the surrounding buffer. |
| Derived from maps | Road lengths, connectivity, valid target extents, nearest named streets to mapped landmarks and zone-anchor locations. For a landmark area, its representative point is the centre of its geometry bounding box. The landmark lookup covers 516 named mapped features of selected categories, with approximate straight-line distance to nearby roads. |
| Synthetic | One-hour totals of 3,600 morning peak, 3,200 evening peak, 1,800 weekday off-peak and 2,400 weekend midday trips. The origin–destination pattern among 32 real origin junctions and 5,862 possible destination junctions is generated using assumed weights and free-flow travel time. Hourly volumes, trip purposes and event attendance are not surveyed. |
| Model assumptions | Missing directional lane splits and speeds use defaults. Numeric posted limits are free-flow proxies. Effective per-lane capacity depends on road class. The model uses a static BPR congestion curve and Frank–Wolfe assignment. |
| Calculated | Before/after segment flow, completed trip time, vehicle-hours, total distance and trips without a route. Unroutable trips are reported separately. A decrease in hours when fewer trips complete does not establish a faster overall journey. |

Current operations, queues, turn restrictions, permissions, personal safety and event-day demand require additional evidence. The place lookup describes mapped locations and nearby road geometry. Entrance access or walking distance requires a different analysis. [Geographic sources and reproduction](data/SOURCES.md)

## Test cases and expected results

Open **Test cases**, select **Load test question**, then **Analyze question**. Loading a question clears the previous result. Start with **Speed management**. Compare the headline, the selected road’s peak segment flow and the network-wide travel time. The two peaks below refer to the busiest selected segment in each run. A trip that crosses several segments contributes flow to each of them.

| Practice case | Configuration and expected result | How to read it |
|---|---|---|
| Speed management | Jalan Imbi, 15 km/h, evening peak, 3,200 synthetic trips, 52 segments. Peak flow 164 → 85 vehicles/h. Network time 215.60 → 219.59 vehicle-hours. | The cap lengthens some paths. Drivers reroute and the average completed trip takes about 4.5 seconds longer. |
| Weekend event | All nine sections of Jalan Alor reserved exclusively for runners, weekend midday, 2,400 trips. Peak flow 9.68 → 0. About 3.48 trips lose a route. | The network time falls from 162.10 to 161.97 vehicle-hours. Some trips lose access, so this decrease cannot be read as a benefit for all travellers. |
| Severe roadworks | Jalan Sultan Ismail, 90% capacity cut, morning peak, 3,600 trips, 100 segments. Peak flow 287 → 259, network time 243.16 → 243.42 vehicle-hours. | Remaining capacity is 10%. A segment on Jalan Imbi gains about 27 vehicles/h. |
| Light roadworks | Same road, period and trips, 35% capacity cut. Peak flow stays at 287. Network time increases by about 0.63 vehicle-seconds in total. | At 65% of original capacity all assigned routes stay the same. A real model difference disappears when both totals are rounded to 0.01 vehicle-hours. |
| A bounded section | Jalan Alor between Changkat Bukit Bintang and Jalan Bukit Bintang, weekend midday, 2,400 trips. A 25% cut leaves 75% of directional capacity on eight of nine segments. | Inspect the reported extent. Only the path between the two matched junctions receives the edit. |
| Low-flow bus lane | One lane of Jalan Mesui reserved for buses, weekday off-peak, 1,800 trips. The selected segment has about 0.18 modelled cars/h before and after. | Removing one general lane barely affects cars with these demand assumptions. A measured count would be needed to assess real usage. |
| Two-road event | Close Jalan Imbi and Jalan Sultan Ismail together, weekend midday, 2,400 trips. Peak flow across 152 segments falls from 192 to 0. Time 162.10 → 168.02 vehicle-hours. | A segment on Jalan Bukit Bintang gains about 169 vehicles/h. About 71.89 requested trips lose a connected route. |
| Existing traffic | Jalan Pudu, unchanged morning network, 3,600 trips. Busiest of 79 selected segments carries about 245 vehicles/h. | This question asks only for the baseline. The map shows estimated volumes. |
| Landmark lookup | Ask which roads are near Pavilion Kuala Lumpur. Jalan Raja Chulan is about 78 m away, Jalan Conlay 81 m and Jalan Bukit Bintang 114 m. | These approximate distances come from mapped geometry. There is no traffic assignment. |
| Clarify the event | Ask to use Jalan Alor for a marathon on Saturday midday. Reply “Reserve the entire mapped street exclusively for runners.” | The first turn asks about car access. The runners-only reply gives the Weekend event closure. Alternatively, reply “50 percent capacity”. On the busiest segment, assumed capacity falls from 500 to 250 vehicles/hour and modelled flow stays at 9.68. The briefing keeps your reply alongside the result. |
| Check a source | Ask whether flows are measured or generated. Expect OSM and DOSM map sources, synthetic trip demand and calculated flows. | A provenance question takes the information branch of the graph. |

### Reproducing the checks

Run these from the repository root. The numerical checks regenerate the assignments and compare against the values displayed in the app. The Python suite covers the catalogue, graph routing, bound scenarios, agent handoffs and HTTP responses using local data and test doubles.

```sh
node tools/test.cjs
.venv/bin/python -m unittest discover -s tools -p 'test_*.py'
```

With the server running and its OpenAI key configured, this command sends all eleven visible questions through the real HTTP endpoint and tests two replies to the marathon clarification (half capacity and a full closure). It makes billable OpenAI requests. To check one example, append `--case "Speed management"`.

```sh
.venv/bin/python tools/check_live.py
```

**Rebuild geodata** with `python3 tools/prepare.py`. To refresh the landmark index alongside a new road snapshot, keep the OSM tile cache from `tools/refresh_sources.py --cache PATH` and run `python3 tools/prepare_places.py PATH` after rebuilding the road network. Reference data is packaged for offline use.
