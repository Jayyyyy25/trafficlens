# Reporter

The Reporter turns the [impact result](simulator.md) into a map, key figures, and a short briefing. The same result drives every view. A template is enough for the six-hour version. An LLM can add a plain-language interpretation using the findings supplied to it.

## Map and figures

- Draw the original road geometry and highlight the closed links with a distinct style. Use a signed color scale for increases and decreases, and a subdued style for unchanged links. Label the legend as a change in modeled vehicle volume and include the unit.
- Show up to three named segments that gain the most traffic. Include direction or cross streets where needed so the planner can locate a finding. Clicking or hovering over a link can show its baseline flow, scenario flow, and change using the same rounding as the briefing.
- If comparison is available, let the planner switch between alternatives. Keep the baseline and the change scale consistent across views. Show separate unserved-trip counts for each alternative when relevant.
- For failed or incomplete runs, show the available status and any valid results. Where the run cannot support a comparison, omit the figure and explain the reason.

## Briefing

| Part | Content |
|---|---|
| Question and scope | The confirmed closure, the modeled period, and the study area. |
| Main findings | The streets where modeled flows increase most, with the same units and figures as the map. Include unserved trips when any occur. |
| Interpretation | A short account of which nearby streets the planner should investigate and what drove that finding in the model. |
| Assumptions and sources | Demand source and whether it is synthetic, assignment method, relevant defaults, and limitations such as a study boundary or incomplete convergence. |

If using an LLM, pass the relevant findings, stable link IDs, and caveats. Ask it to explain those findings. Render factual claims that contain quantities from the structured result, or use placeholders filled by code. Use the template when the LLM is unavailable or its explanation cannot be tied to the supplied findings.

For example, if the demo assigns 80 vehicles to a Pine Street segment in the baseline and 200 after the closure, the map and briefing both show a gain of 120 vehicles for the modeled period. The briefing can suggest checking that segment for diversion under the synthetic Saturday profile. Congestion and delay claims require model outputs that support them.
