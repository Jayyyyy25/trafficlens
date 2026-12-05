# TrafficLens interface contract v1

This file defines the shared records in `trafficlens/contracts.py`. Target CPython 3.12 and `pydantic==2.12.4`. Use Pydantic models with runtime validation and JSON-serializable values. The real components and test fixtures use these same records. All listed keys are required, including nullable keys. A type followed by `?` accepts JSON null. IDs are strings. Lists have a stable order. Reject undeclared fields at typed boundaries.

## UI → Workflow

The UI calls `advance(state, action) -> WorkflowStep`. It passes `None` and a `start` action for a new request. Otherwise it passes back the last `state` unchanged. The [workflow](workflow.md) owns that state and determines valid transitions.

| `action.type` | Fields | When used |
|---|---|---|
| `start` | `text: str` | A new, nonblank question with no prior state. |
| `reply` | `text: str` | Respond to `needs_clarification`. |
| `select_segment` | `segment_id: str` | Choose an offered block from a picker or revise a preview. |
| `select_profile` | `profile_id: str` | Choose an offered demand profile or revise a preview. |
| `confirm` | `preview_id: str` | Confirm the active preview. |
| `revise` | `text: str` | From `complete`, open a new draft based on the last confirmed run. Empty text opens the offline revision picker. |
| `ask_result` | `text: str` | From `complete`, ask about the saved run. |
| `explain_topic` | `topic: ResultTopic` | From `complete`, choose an explanation directly. |

Every `WorkflowStep` has `schema_version: 1`, `request_id: str`, `status`, `state: WorkflowState?`, and `payload`. Workflow may return a null state on a terminal error. `start` remains available from every view.

| `status` | `payload` fields |
|---|---|
| `needs_clarification` | `message: str`, `choices: list[str]` (empty for free text). |
| `needs_selection` | `message: str`, `segments: list[SegmentCandidate]`, `profiles: list[DemandProfileSummary]`. Empty lists hide the corresponding picker. |
| `needs_confirmation` | `preview_id: str`, `segment: SegmentCandidate`, `profile: DemandProfileSummary`, `available_segments: list[SegmentCandidate]`, `available_profiles: list[DemandProfileSummary]`. |
| `complete` | `result: ImpactResult`, `briefing: str` (Markdown), `answer: str?` (null after a run, populated for a result question). |
| `error` | `code: ErrorCode`, `message: str`. Show the request ID and a way to start over. |

`ErrorCode` is one of `INVALID_ACTION`, `STALE_PREVIEW`, `OUT_OF_SCOPE`, `MISSING_INPUT`, `CONTRACT_MISMATCH`, or `RUN_FAILED`. A stale confirmation never reaches the simulator. Provider unavailability is handled by the picker flow.

## Pydantic models for the conversation

Use `BaseModel` with `ConfigDict(extra="forbid", allow_inf_nan=False)` for each record, including nested payloads. Use `Literal` for fixed tags. Model the eight action rows as separate classes (`Start`, `Reply`, `SelectSegment`, `SelectProfile`, `Confirm`, `Revise`, `AskResult`, `ExplainTopic`), each with its own literal `type`. Define `Action` as their `Annotated` union with `Field(discriminator="type")`. IDs and submitted text must be nonblank except for the documented empty `revise.text`. Use the following fields for the other conversation records.

| Model | Required fields |
|---|---|
| `PeriodRequest` | `text: str`, `day_type: DayType or "weekend" or null`, `start_local: str?`, `end_local: str?`. Validate supplied times as HH:MM. |
| `ParsedIntent` | `intervention: "closure" or "unknown" or "unsupported"`, `road: RoadQuery?`, `period: PeriodRequest?`. |
| `ClarificationPayload` | `message: str`, `choices: list[str]` in display order. Preserve this exact object until the reply is processed. |
| `IntentContext` | `stage: "initial" or "revision"`, `question: str` (current stage’s opening text), `draft: ParsedIntent?`, `pending: ClarificationPayload?`, `segment_label: str?`, `profile_label: str?`. |
| `ParserUnavailable` | `reason: "unconfigured" or "provider_error" or "invalid_output"`. Local adapter outcome. Successful parsing returns the requested model directly. |
| `TopicChoice` | `topic: ResultTopic`. Allowed topic values are `gainers`, `trip_totals`, `demand`, `method`, `other`. |
| `WorkflowState` | `request_id: str`, `parent_request_id: str?`, `stage: "initial" or "revision"`, `phase: Status`, `snapshot_id: str`, `question: str`, `intent: ParsedIntent?`, `clarification_turns: int` (0–3), `pending: ClarificationPayload?`, `offered_segments: list[SegmentCandidate]`, `offered_profiles: list[DemandProfileSummary]`, `selected_segment: SegmentCandidate?`, `selected_profile: DemandProfileSummary?`, `preview_id: str?`, `completed_result: ImpactResult?`. |

`Status` consists of the five response tags above. Define one step model per status, each with `schema_version: Literal[1]`, `request_id: str`, a literal `status`, `state`, and a typed `payload` from its row. Use payload classes `ClarificationPayload`, `SelectionPayload`, `ConfirmationPayload`, `CompletePayload`, and `ErrorPayload`. Only the error step permits a null state. Define `WorkflowStep` as the union discriminated on `status`. A `TypeAdapter(WorkflowStep)` must reject a confirmation payload paired with `complete`. For non-null state, require the envelope ID and status to equal the state’s request ID and phase. Set `pending` only during clarification, `preview_id` only during confirmation, and `completed_result` only on completion. The complete payload and state reference the same computed result.

For a minimal wire example, the two button events below validate independently as `Action`. Only Workflow can check that a preview belongs to the active state. Generate the five full status fixtures from the actual models via `model_dump(mode="json")`, and round-trip each through the step adapter.

```json
[{"type":"confirm","preview_id":"preview-2"},{"type":"explain_topic","topic":"trip_totals"}]
```

The following reference models define the JSON shape used by the OpenAI adapter. The same `RoadQuery` goes to Data. Required nullable fields keep “no period supplied” distinct from a malformed response that omits the key.

```python
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field

class ContractModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

DayType = Literal["weekday", "saturday", "sunday", "public_holiday"]
ClockTime = Annotated[str, Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]

class RoadQuery(ContractModel):
    street: Annotated[str, Field(min_length=1)]
    cross_streets: Annotated[list[str], Field(max_length=2)]

class PeriodRequest(ContractModel):
    text: str
    day_type: DayType | Literal["weekend"] | None
    start_local: ClockTime | None
    end_local: ClockTime | None

class ParsedIntent(ContractModel):
    intervention: Literal["closure", "unknown", "unsupported"]
    road: RoadQuery | None
    period: PeriodRequest | None
```

## Workflow → Data

The local adapter's three methods are synchronous. [Data](data.md) defines the underlying file layouts, conversion, and lookup rules.

| API | Behavior |
|---|---|
| `find_segments(snapshot_id, query: RoadQuery?) -> list[SegmentCandidate]` | Return zero or more supported candidates for this snapshot. `None` lists all verified blocks for the picker. |
| `list_profiles(snapshot_id) -> list[DemandProfileSummary]` | Return profiles compatible with the snapshot. |
| `load_inputs(snapshot_id, profile_id, method) -> SimulationInputs` | Load exactly the requested compatible versions. Raise `MissingInput` for an unavailable snapshot, profile, method, or required parameter. Malformed or incompatible data raises a contract validation error. |

| Record | Fields |
|---|---|
| `RoadQuery` | `street: str`, `cross_streets: list[str]` with zero, one, or two names. |
| `SegmentCandidate` | `segment_id: str`, `label: str`, `directions: list[str]` (display labels), `link_ids: list[str]` (all affected directed links), `geometry: LineGeometry`. |
| `DemandProfileSummary` | `profile_id: str`, `period_label: str`, `day_type: DayType`, `start_local: str`, `end_local: str` (24-hour HH:MM), `timezone: str` (IANA name), `duration_minutes: int`, `source_type: synthetic or observed`, `source: SourceRef`. The MVP interval starts and ends on the same day. |
| `SourceRef` | `source_id: str`, `title: str`, `reference: str` (URL or versioned local reference). |
| `SimulationInputs` | `snapshot_id: str`, `network_source: SourceRef`, `profile: DemandProfileSummary`, `links: list[NetworkLink]`, `trips: list[Trip]`, `parameters: list[Parameter]`, `assumptions: list[str]`. |
| `NetworkLink` | `link_id: str`, `from_node_id: str`, `to_node_id: str`, `label: str`, `direction: str`, `geometry: LineGeometry`, `free_flow_minutes: float`, `capacity_vehicles_per_period: float?`. Time and capacity, when supplied, are positive. |
| `Trip` | `origin_node_id: str`, `destination_node_id: str`, `vehicles: float` (finite and nonnegative). Both endpoints belong to the graph. A same-node trip is served without traversing a link. |
| `Parameter` | `name: str`, `scope: str`, `value: float`, `unit: str`, `is_default: bool`, `source: SourceRef`. |

`DayType` is `weekday`, `saturday`, `sunday`, or `public_holiday`. `Method` accepts `shortest_path` and `aequilibrae`. The MVP implements `shortest_path`. `aequilibrae` returns `MissingInput` until its adapter and inputs are configured. See [Simulator](simulator.md). `LineGeometry` is a GeoJSON LineString or MultiLineString in longitude/latitude order. Use vehicles per modeled period throughout. Validate all numeric fields as finite.

## Intent Agent → Scenario Builder

`ScenarioSpec` means the planner has confirmed the exact block and period. The workflow constructs it from the accepted preview, using validated IDs from Data.

| Field | Type and meaning |
|---|---|
| `request_id`, `question` | Trace ID and original text, both strings. |
| `network_snapshot_id`, `demand_profile_id` | The versions used in the preview, both strings. |
| `requested_period` | Optional string with the user's original wording, distinct from the profile actually accepted. |
| `closure` | `ClosureSpec` with `segment_id: str`, `label: str`, `link_ids: list[str]`. Include each affected direction once. The intervention is a full closure in the MVP. |

## Scenario Builder → Simulator

`RunPlan` is the validated experiment passed to `run_simulation(plan) -> ImpactResult`. It contains `spec: ScenarioSpec`, `method: Method`, `inputs: SimulationInputs`, `baseline: RunEdit`, and `scenario: RunEdit`. Each `RunEdit` has `run_id: str` and `closed_link_ids: list[str]`. Use `baseline` with an empty list and `closure` with the confirmed directed IDs. The immutable input bundle and method are shared by both runs. Settings come from `inputs.parameters`. The simulator receives the resolved inputs in the plan and makes no separate Data calls.

## Simulator → Reporter and UI

`ImpactResult` is the one source for displayed numbers. It has `request_id: str`, `question: str`, `requested_period: str?`, `snapshot_id: str`, `profile: DemandProfileSummary`, `method: Method`, `closure_label: str`, `volume_unit: "vehicles_per_period"`, `links: list[LinkImpact]`, `top_gainer_link_ids: list[str]`, `baseline_trips: TripTotals`, `scenario_trips: TripTotals`, `parameters: list[Parameter]`, `assumptions: list[str]`, and `sources: list[SourceRef]`.

- `LinkImpact` has `link_id: str`, `label: str`, `direction: str`, `geometry: LineGeometry`, `closed: bool`, `baseline_volume: float`, `scenario_volume: float`, and `volume_change: float`. Change is scenario minus baseline. Closed links have zero scenario volume. An unfinished comparison returns `RUN_FAILED`.
- `TripTotals` has `input: float`, `served: float`, and `unserved: float`. Served plus unserved equals input within absolute tolerance `1e-6` vehicles.
- `top_gainer_link_ids` references up to three positive changes in `links`. The Reporter writes Markdown from this record and Workflow returns that briefing separately alongside the unchanged result.

This MVP supports one closure at a time. A second verified block can be added to the picker without changing the contract. Side-by-side comparisons, rankings, and model-specific convergence or delay fields are future contract changes.
