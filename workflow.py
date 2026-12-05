"""Interpret a planning conversation, then let a network reviewer dispatch the solver."""
import asyncio
import json
import os
from pathlib import Path
from typing import Literal

from agents import Agent, ModelSettings, Runner, RunConfig, function_tool
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent
CATALOG = json.loads((ROOT / "data/scenarios.json").read_text())


class Proposal(BaseModel):
    street: str
    change: Literal["closure", "capacity", "speed", "bus", "unclear"]
    period: Literal["weekend", "am", "pm", "offpeak", "unclear"]
    uncertainty: str


async def compute(spec):
    process = await asyncio.create_subprocess_exec(
        "node", str(ROOT / "tools/simulate.cjs"), stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        env={"PATH": os.environ.get("PATH", "")})
    try:
        output, _ = await asyncio.wait_for(process.communicate(json.dumps(spec).encode()), 15)
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    if process.returncode:
        raise RuntimeError("Traffic assignment failed")
    return json.loads(output)


async def resolve_question(question):
    model = os.environ.get("OPENAI_MODEL", "gpt-4.1-mini")
    options = RunConfig(tracing_disabled=True)
    planner = Agent(name="Planning intent", model=model, output_type=Proposal,
                    instructions="""Read the planning conversation including any clarification answer. Extract the
                    actual effect on car access. Everyday goals like holding a race, market or parade are valid.
                    Exclusive use for runners, all cars diverted, or pedestrian-only implies full closure.
                    Holding an event alone leaves car access unclear. Ask whether cars would be excluded or
                    capacity halved. A rolling closure, unquantified partial access, multi-street route or runner
                    safety study exceeds this single-block static car model. Preserve unresolved constraints.
                    Capacity means 50% reduction, speed means 20 km/h, bus means one dedicated bus lane.
                    Weekend or Saturday/Sunday maps to weekend midday unless a conflicting time is explicit.
                    Weekday morning/evening peak maps to am/pm. Never invent a street, period or traffic change.
                    uncertainty is empty when the scenario is fully resolved.""")
    proposal = (await Runner.run(planner, question, run_config=options)).final_output
    outcome = {}

    @function_tool(failure_error_function=None)
    async def run_simulation(segment: str) -> str:
        """Run baseline and changed traffic assignment for the approved exact catalogue segment ID."""
        if (segment not in CATALOG or proposal.period == "unclear" or proposal.change == "unclear"
                or (proposal.change == "bus" and segment != "472212637-0")):
            outcome["clarification"] = "Which listed block, car-access change and demand period should I model?"
        else:
            spec = dict(segment=segment, change=proposal.change, period=proposal.period)
            outcome["result"] = await compute(spec)
        return "Completed"

    @function_tool
    def ask_planner(message: str) -> str:
        """Ask a focused clarification or explain a modelling limit without starting a simulation."""
        outcome["clarification"] = message
        return "Awaiting planner"

    reviewer = Agent(name="Kuala Lumpur network reviewer", model=model,
                     tools=[run_simulation, ask_planner], tool_use_behavior="stop_on_first_tool",
                     model_settings=ModelSettings(tool_choice="required", parallel_tool_calls=False),
                     instructions="""Check the original conversation and extracted proposal against the segment
                     catalogue. Call run_simulation with the catalogue ID only when one block, supported edit
                     and period match. A street name selects the listed block unless the user specifies
                     incompatible limits. Check event intent: a marathon alone does not specify car access;
                     reserving a block exclusively for runners does. Only one modelled hour of fixed car demand
                     is supported. Do not treat an entire marathon route or a rolling closure as a single static
                     block. Weekend midday, weekday AM/PM peak and weekday off-peak are the supported periods.
                     The one-lane bus conversion is available only for Jalan Mesui. For missing or conflicting
                     details ask_planner for the specific information needed. Use short plain language.
                     Catalogue: """ + json.dumps(CATALOG))
    handoff = json.dumps({"conversation": question, "proposal": proposal.model_dump()})
    await Runner.run(reviewer, handoff, run_config=options)
    if not outcome:
        raise RuntimeError("No workflow decision")
    return outcome
