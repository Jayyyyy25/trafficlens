# TrafficLens · Kuala Lumpur

Explore a one-hour change to car traffic in Kuala Lumpur’s P.120 Bukit Bintang constituency. Ask a planning question in the chat, or select a street on the map and configure the change directly. You can compare an alternative and ask questions about a completed run.

The optional Kuala Lumpur catalogue extends block selection to the federal territory. Both catalogues use the same planner, map, assignment engine and evidence-backed briefing.

## Run locally

Use Python 3.11+ and Node.js 20+.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python serve.py --port 8766
```

Open [the local workspace](http://127.0.0.1:8766). For connected chat, supply `OPENAI_API_KEY` to the server through its environment or the git-ignored `.env.trafficlens.local` file. `OPENAI_MODEL` overrides the default `gpt-4.1-mini`. The browser receives the workflow availability status. Manual simulations and a bounded local question interpreter work without a key.

## Optional Kuala Lumpur catalogue

```sh
.venv/bin/pip install osmium==4.3.2 shapely==2.2.0
.venv/bin/python tools/prepare_kl.py
```

The importer downloads the [Geofabrik Malaysia, Singapore and Brunei extract](https://download.geofabrik.de/asia/malaysia-singapore-brunei/) and clips driveable roads to the [Kuala Lumpur Federal Territory boundary](https://www.openstreetmap.org/relation/2939672). The download is about 250 MB. Both the source cache and the generated `data/kuala-lumpur.json` are Git-ignored. Use `--refresh` to update the snapshot, or supply `--source` and `--boundary` to reuse downloaded files. OpenStreetMap data are licensed under [ODbL](https://www.openstreetmap.org/copyright).

After importing, restart the server and select **Use Kuala Lumpur map**, or open [the Kuala Lumpur workspace](http://127.0.0.1:8766/?catalog=kl). It models one selected block and roads within about 1 km of either end. It samples up to twelve mutually reachable junctions on the original network as origins and destinations, then tracks trips that lose a route after the closure. The district workspace is where whole-street and corridor studies run.

Try “Close Jalan Bukit Bintang for a marathon next Saturday”, reply “Jalan Imbi”, and choose a matching block. “Weekend morning” selects the weekend morning profile. An explicit range such as “6am to 10am” remains in the briefing and sets the demand profile for one representative hour.

## Road selection and simulation

The bundled map contains 545 street names or references and 8,115 selectable road segments. A further buffer gives the solver 24,282 routing segments to use for detours. A named street covers its mapped sections inside the constituency. Use a segment, two bounding cross streets, or a saved block to specify a narrower scope. The five original block presets retain their original junction endpoints on the district network.

A simulation compares the existing network with a closure, a 1–99% capacity reduction, a 5–120 km/h speed cap, or one dedicated bus lane on eligible links. A baseline query shows estimated flow on the existing network. The graph can also answer mapped-road, source and landmark questions using the catalogue.

| Try in the composer | What to inspect |
|---|---|
| Could we use Jalan Alor for a marathon on Saturday midday? | Reply “Close the entire mapped street to all cars.” The same conversation resumes and models all nine selected segments. |
| Limit Jalan Imbi to 15 km/h in the evening peak. | The edit applies to 52 segments with 3,200 synthetic trips. Network travel time rises from roughly 215.60 to 219.59 vehicle-hours. |
| Which roads are near Pavilion Kuala Lumpur? | The connected workflow uses mapped landmark and road geometry to answer. Distances are approximate. |

## Clarifications, comparisons and follow-ups

LangGraph checkpoints the planning conversation and its results in server memory. Connected chat simulations use four OpenAI roles in sequence. The **Intent Agent** extracts the request. The **Data Agent** reviews its mapped extent, lane and speed coverage, demand and catalogue evidence, and can ask for clarification. The **Scenario Builder Agent** converts the verified request into a change, period and numeric value using the solver’s parameter register. The server checks these against the validated request and binds the exact road segments before running the JavaScript solver. The **Reporter Agent** explains the resulting evidence. A missing detail pauses the graph, and the composer sends the answer with the same thread and interrupt identifiers. Restarting the server clears these sessions.

Node.js and the browser use the same static Frank–Wolfe solver. The evidence trail tracks validated intent, network loading, scenario construction, convergence and briefing. A Reporter can explain the computed evidence, and the briefing retains the figures and qualifications when the Reporter is unavailable. **Run details** shows the full evidence and assignment diagnostics. **Export briefing** downloads the result as Markdown.

Use **Compare a feasible alternative** to test another edit on the same extent and demand period. For **Start one hour earlier**, supply an estimated trip count. Both the alternative baseline and intervention use that count and the same relative origin–destination weights. **Ask about this result** sends the saved evidence directly to the Reporter. Manual controls supply a validated scenario directly to the solver. Comparisons reuse the primary run and process only the requested alternative. Mapped fact lookups can finish after Data review.

Programmatic manual requests to `/api/analyze` can specify `"catalog": "p120"` alongside `"action": "manual"` and `"spec"`. This selects current district segment IDs. Use `block:<original ID>` to request a saved block or `street:<name>` for a whole street.

## Interpreting results

OpenStreetMap supplies road geometry, and DOSM provides the district boundary. One-hour demand totals and origin–destination weights are synthetic, including the weekend morning, weekend evening and night profiles. The district model distributes trips from 32 mapped origin junctions across 5,862 possible destinations. The BPR congestion curve uses modelled road capacities and free-flow speeds. Static assignment omits signal queues, turn restrictions and time-specific access.

The model reports demand that loses a connected route separately. Mean travel time covers completed trips. A drop in total vehicle-hours can accompany a loss of access. Segment flows count vehicles traversing each segment, so adding the flows on a street can count one trip several times. See [geographic sources and reproduction instructions](data/SOURCES.md).

For a road closure, **Affected drivers** shows the mean and 90th percentile of the time change for trips that used the closed road and still have a route. Each trip is weighted by its share of baseline traffic on the affected paths. **Estimate limits** shows the selected roads’ modeled baseline speed, assumed free-flow speed, highest directional flow-to-capacity ratio, and coverage of measured junction waits. The bundled Imbi scenario has synthetic demand and no measured waits. [Check individual Imbi journeys against observed travel times](docs/journey-validation.md) or [configure measured junction waits](data/SOURCES.md#measured-approach-waits).

## Verify

```sh
node tools/test.cjs
node tools/test_offline.cjs
node tools/test_journeys.cjs
.venv/bin/python -m unittest discover -s tools -p 'test_*.py'
```

The numerical checks exercise mapped extents, reference scenarios, trip accounting and comparisons. The Python checks use deterministic model responses, real traffic assignments, and a loopback HTTP server. They cover clarification and resume, saved results, alternative demand, follow-up questions, catalogue lookups and the browser payload.
