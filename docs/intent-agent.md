# Intent Agent

The Intent Agent translates a planner's wording into a draft. It is the only LLM stage in the MVP. The [workflow](workflow.md) looks up the road and profile, presents the preview, and seals the confirmed [ScenarioSpec](interface-contract.md#intent-agent--scenario-builder) for the [Scenario Builder](scenario-builder.md).

## API and runtime

Target CPython 3.12, `openai==2.8.1` and `pydantic==2.12.4`. Configure `OPENAI_API_KEY` on the application host. Default `TRAFFICLENS_INTENT_MODEL` to `gpt-5.4-mini-2026-03-17`. This pins a model snapshot for the demo. Use the synchronous OpenAI Responses API with a 15-second client timeout, zero SDK retries and `store=False`. Read `response.output_parsed` from `client.responses.parse(..., text_format=ParsedIntent)`. Use `TopicChoice` as the format for result questions. [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [Model snapshot](https://developers.openai.com/api/docs/models/gpt-5.4-mini) · [SDK release](https://pypi.org/project/openai/2.8.1/)

Implement two operations on the injected parser. Their records are defined in the [shared contract](interface-contract.md#pydantic-models-for-the-conversation).

| Operation | Instruction and result |
|---|---|
| `parse_intent(text, context: IntentContext) -> ParsedIntent or ParserUnavailable` | Extract the intervention, road names and period. On the opening message of a revision, return only explicitly requested changes, using null for omitted road or period. On clarification, merge the reply into the current stage’s draft. Include the pending question and ordered choices so a reply such as “the second one” has a referent. |
| `classify_result_question(text, closure_label, period_label) -> TopicChoice or ParserUnavailable` | Choose the supported topic that answers the question about the displayed run. Use `other` if the question asks for a new run, a forecast, or information outside the supported topics. Workflow obtains the actual answer from Reporter. |

Give the model the relevant stage context on each call. Workflow supplies the confirmed labels and pending prompt. Buttons for specific blocks and profiles send typed IDs directly to Workflow. The only accepted model outputs are the declared data fields. Keep executable IDs, tools, graph geometry and authority to confirm outside the model. A missing key returns `unconfigured`, a timeout or API failure returns `provider_error`, and a refusal, incomplete response, null parsed value or invalid fields return `invalid_output`. Each is a local `ParserUnavailable` outcome. Workflow offers the appropriate offline picker. Tests inject a deterministic implementation of both operations.

## Interpretation rules

Carry forward previously stated details when a reply resolves only one part of the question. A reply that explicitly changes the road or period updates that part. The workflow tracks up to three clarification turns, then offers the direct picker or a clear error when there is nothing compatible to select.

For “close Jalan Mesui between Jalan Nagasari and Lorong Ceylon,” extract Jalan Mesui and those two cross streets. Extract only names actually supplied. A question about one driver’s route is outside the closure-impact workflow. Let Data decide whether they identify one supported block. If the planner asks for a holiday profile, preserve that request. The demo's Saturday profile can be offered for explicit acceptance when a holiday profile is absent. The original request stays in the draft and the briefing describes the period actually used.

After the UI confirms the highlighted block and profile, Workflow copies their pinned IDs into `ScenarioSpec`. Construct this record from the validated selection. The confirmation action bypasses the LLM.
