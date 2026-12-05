# Data layer

The Data adapter loads versioned local files and supplies typed records to [Workflow](workflow.md) and the [Scenario Builder](scenario-builder.md). It handles road lookup, unit conversion, and provenance. It uses ordinary Python file and geometry data. Source references are part of the input records. The MVP has no Data Agent, document retrieval, remote traffic API, or HTTP service.

Runtime target: Python 3.12, standard-library JSON and path handling, and `pydantic==2.12.4` for the shared records.

## Demo inputs and implementation files

Reuse the reported loaders in `trafficlens_data.py` when the demo work is available. The [Space data plan](https://chatgpt.com/space/page_a0107dfdd68881919aec73826e82bb3e) reports 245 directed links, 178 nodes, and 33 street names in snapshot `bukit-bintang-v1`. The reported files and executable smoke test are absent from this checkout. Get the verified snapshot or rebuild and verify it before accepting the demo.

| File | Contents and rules |
|---|---|
| `data/network.geojson` | Directed link FeatureCollection. Keep stable `link_id`, `from_node_id`, `to_node_id`, `label`, positive `length_m`, and `free_flow_seconds` in feature properties. Top-level metadata carries `snapshot_id`, `source` (`SourceRef`), `bounds` (west, south, east, north), and `assumptions`. File metadata records the actual extract date or version when known. The [reported OSM extract](https://api.openstreetmap.org/api/0.6/map?bbox=101.705,3.143,101.713,3.149) is a source reference for the district. Keep OpenStreetMap attribution with the source. |
| `data/segments.json` | Object with `snapshot_id` and `segments`. Each entry has a `candidate` (`SegmentCandidate`), a `street` name, and `endpoint_cross_streets` (two lists of names, one per end of the block). Start with a verified Jalan Mesui block, including both modeled directions. |
| `data/demand.json` | Object with `snapshot_id`, `profile` (`DemandProfileSummary`), `trips` (`Trip` records), and `total_vehicles`. The reported `saturday-demo-v1` has one OD pair with 80 synthetic car trips, Saturday 09:00–10:00 in `Asia/Kuala_Lumpur`. Keep the origin and destination from the verified fixture. |
| `data/parameters.json` | Object keyed by method, with a list of `Parameter` records per method. The demo's `shortest_path` entry records `free_flow_speed_kmh` of 25, scope `network`, unit `km/h`, and `is_default: true`. Derived free-flow time is length divided by speed in matching units. |
| `data/scenarios/jalan-mesui.json` | Smoke-test fixture with `snapshot_id`, `profile_id`, `segment_id`, `closed_link_ids`, `expected_detour_streets` (ordered names), `expected_served_vehicles`, `expected_unserved_vehicles`, and `expected_link_impacts` (list of `link_id`, `baseline_volume`, `scenario_volume`, and `volume_change` records). Use the verified directed links between Jalan Nagasari and Lorong Ceylon. See the [simulator acceptance fixture](simulator.md#demo-acceptance). The app selects a block through Intent or the picker. |

The three network counts are useful cross-checks. To run a comparison, obtain the graph itself, the verified block-to-link mapping, a compatible trip profile and the cost parameters. To reproduce the reported demo, also obtain the acceptance fixture. Equivalent records in an earlier layout can be adapted. If the original trips or snapshot cannot be recovered, label the rebuilt fixture with new version IDs and establish its expected results independently.

The table defines the target storage layout. If the reported files use different keys, map them in the existing loaders while preserving the verified IDs and values. If the closure currently lives in `demand.json`, move it to the scenario fixture and update the smoke test with it. Resolve file paths relative to the checkout, not the caller's working directory. No runtime fetch is required. The reported graph is a partial network of selected named roads. Record that coverage, the assumed speed, and limits such as turn restrictions or signals absent from the model.

## Closure endpoints and trip endpoints

In “close Jalan Mesui between Jalan Nagasari and Lorong Ceylon,” the two cross streets identify the ends of the block. Intent extracts them into `RoadQuery.cross_streets`. Data resolves the block to the directed links that Workflow puts in the confirmed `ScenarioSpec.closure.link_ids`.

A modeled journey may begin several blocks away and pass through Jalan Mesui on the way to its destination. Selecting a period identifies the demand profile. Its `Trip.origin_node_id`, `Trip.destination_node_id` and `Trip.vehicles` supply the same journeys to both assignments. Personal directions between two user-supplied places are outside this MVP.

For the reported demo, recover the actual origin and destination from the original demand file. The published link ID identifies a road edge and its endpoints. Neither that edge nor its reported 80-vehicle decrease identifies the trip endpoints uniquely. While the verified files are pending, UI and Workflow can use the shared tiny graph fixture for integration.

## API and lookup behavior

Expose the three typed methods in the [interface contract](interface-contract.md).

- `find_segments(snapshot_id, query)` can wrap the existing `search_roads` lookup. Restrict results to verified blocks. Match street names case-insensitively after trimming and collapsing whitespace. For one cross street, match either endpoint. For two, require a separate match at each endpoint in either order. Return all matching blocks in stable order. A valid query with no matches yields an empty list. `None` returns all supported blocks for the picker.
- `list_profiles(snapshot_id)` reads the demand summary and returns compatible profiles in ID order. The demo has one available profile. An unknown snapshot raises `MissingInput`.
- `load_inputs(snapshot_id, profile_id, method)` wraps the network, demand, and parameter getters. Pin the requested IDs, validate compatibility, and return fresh normalized records. Set each normalized link’s `direction` to the human-readable oriented endpoint names when available, otherwise use `from node {from_node_id} to node {to_node_id}`. Keep `label` as the street name. Convert `free_flow_seconds` to `free_flow_minutes` once at this boundary. A method with unavailable inputs raises `MissingInput`. Keep units and defaults explicit in the source and assumption records.

A verified block is defined by its endpoints and covered directed links. An OSM way ID alone can divide a block into pieces. Build preview geometry from the verified links and check that each affected direction is included. Keep the segment and link IDs unchanged from preview to simulation.

## Validation and later demand sources

Validate unique IDs, connected endpoint references, valid oriented line geometry, positive finite costs, finite nonnegative demand, graph membership for trip endpoints, matching snapshot IDs, and trip totals. Check that the period length equals `duration_minutes`. Reject inconsistent files as contract errors. For shortest path, capacity stays null. If a later method needs capacity, provide documented per-link values converted to vehicles per modeled period.

Traffic counts and mobility estimates are separate inputs for a future demand profile. Keep each count's location, direction, vehicle class, date, interval, and source. Counts can calibrate an OD estimate when combined with an initial trip pattern. An ordinary-day profile and a holiday profile can share the road snapshot but need distinct IDs and assumptions. Prepare and validate those profiles before exposing them through `list_profiles`. The MVP only exposes the verified synthetic profile.
