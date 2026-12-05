# Check a journey against the Imbi closure

Run the example from the project root. It compares the same departure node and arrival node on the existing network and with all 52 mapped Jalan Imbi segments closed. Both assignments use the weekday evening profile with 3,200 synthetic trips. The comparison journeys add no trips to the assignment.

```sh
node tools/check-journey.cjs tools/imbi-journeys.json
```

| Direction | Normal | Closure | Change |
|---|---:|---:|---:|
| Jalan Pudu near Imbi/Hang Tuah → Imbi/Bukit Bintang | 3.66 min | 3.70 min | +2 s |
| Imbi/Bukit Bintang → same Jalan Pudu node | 3.50 min | 3.50 min | <1 s |
| Imbi/Lorong Pudu 14 → Imbi/Bukit Bintang | 2.22 min | Unreachable | — |

These model estimates use the bundled district network and default parameters. On the first journey, the normal car route uses Imbi. The reverse journey already bypasses the selected links. Either direction can differ from the affected-driver mean, which weights completed trips that used the selected road before closure. No measured journey times accompany the example.

With the bundled evening demand, affected drivers who can reroute average 59 seconds of extra time, and their 90th percentile is 115 seconds. In a sensitivity run with `spec.tripCount` set to 12,800, four times the default, those numbers become 62 and 118 seconds. The highest baseline directional flow-to-capacity ratio on Imbi rises from 7% to 28%. Both assignments converged in both runs. This test changes only trip volume. The modeled origins, destinations, relative demand pattern and intersection assumptions stay the same.

**Endpoints.** Jalan Pudu node `28930683` (3.1424798, 101.7078693) is on the carriageway near Imbi/Hang Tuah. Imbi/Bukit Bintang node `264829625` is at 3.1480824, 101.7165317. Imbi/Lorong Pudu 14 node `4058230527` is at 3.1425339, 101.7084593. The coordinates are latitude, longitude. Carriageway and direction matter at divided intersections.

## Add observed travel times

Copy the example input and add an optional `observations` object to each journey. Each `baseline` or `closure` entry describes car travel between that journey’s exact endpoints in the stated direction. Omit a condition if you have no observations for it. You can supply a timed run or the arithmetic mean of repeated runs departing in the same hour.

| Field of each entry | Value |
|---|---|
| `minutes` | Measured mean elapsed travel time from origin to destination, including stopped time. |
| `source` | A trace, survey or published dataset reference identifying the measurements and actual road condition. |
| `departure_hour_local` | Start of a one-hour departure window, in `YYYY-MM-DDTHH:00` format and Kuala Lumpur local time. |
| `sample_count` | Number of contributing trips. Defaults to one. |

Both observations must fall within the modelled demand period. For an observed closure increment, use distinct dates with the same weekday and departure hour. Verify that the closure extent and times correspond to the scenario, and record unusual events, weather or concurrent roadworks in the source notes. A navigation estimate or a general prediction of 15–45 minutes does not establish either observed journey duration.

The output gives signed errors in minutes, calculated as **modelled minus observed**. A negative baseline error means the model is already faster under normal conditions. The delay error compares the two closure increments, each calculated as closure time minus baseline time. One observation supports an error for that condition. Different weekdays or hours produce `unmatched_windows` and leave the paired delay error empty. A matched pair alone cannot establish that the closure caused the full observed difference.

### Which observations to collect first

1. Time the outbound and reverse journeys above on several ordinary weekdays in the same evening hour. Record the endpoints, direction, elapsed time and time stopped. Comparing these observations with the model's open-road times tests the baseline before a closure occurs.
2. Count vehicles entering Imbi and its main diversion approaches by direction in that hour. Record waits at the stop line, including vehicles that pass without stopping. These measurements help distinguish missing demand from an unrealistic capacity or missing signal delay. DBKL lists Jalan Imbi / Jalan Sultan Ismail as a traffic-control location. [DBKL traffic control](https://www.dbkl.gov.my/en/maklumat-trafik/kawalan-trafik)
3. Check the tuned baseline on separate survey days. For closure validation, use a documented event with the same segment extent and comparable drivers, hour, direction and other road conditions. Include a nearby unaffected route where feasible to check whether the whole area slowed down that day. Keep this closure event out of calibration. If observed queues routinely extend upstream across junctions, a fixed approach wait cannot reproduce that mechanism. A model that tracks queues and their propagation over time is needed to estimate that effect.

## Run another comparison

Set `spec` to a closure scenario and supply 1–100 journeys. Each takes quoted numeric OSM routing node IDs in `from` and `to`, plus an optional `label`. Both endpoints must be routing nodes in the scenario study area. The optional `kl` catalogue requires the local city import. Pass a JSON file path or `-` to read JSON from standard input.

The CLI chooses least-time routes using each scenario’s final directional assigned flow, BPR travel cost and any configured approach delay. It reports route distance, whether the route crosses a selected link, and the relative gap and iteration count of each solve. An unreachable route or an unconverged solve yields a null modelled journey time and null errors that depend on it. A documented journey that the graph cannot route is evidence to inspect network access, turn geometry and closure boundaries.
