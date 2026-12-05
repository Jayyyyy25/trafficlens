"""Exercise the published practice questions against a running, OpenAI-enabled TrafficLens."""
import argparse
import json
import math
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
PLANNING = ["Intent Agent", "Data Agent", "Scenario Builder Agent", "Traffic Simulator", "Reporter Agent"]
LOOKUP = ["Intent Agent", "Data Agent", "Reporter Agent"]


def examples():
    # Read the questions and reference outputs shown to users in this checkout.
    program = """
    const fs=require('node:fs'), vm=require('node:vm');
    const source=fs.readFileSync('examples.js','utf8');
    process.stdout.write(vm.runInNewContext(source+';JSON.stringify([PRACTICE_CASES,EXPECTED_RUNS])'));
    """
    return json.loads(subprocess.check_output(["node", "-e", program], cwd=ROOT))


def analyze(url, question):
    request = Request(url + "/api/analyze", json.dumps({"question": question}).encode(),
                      {"Content-Type": "application/json", "Origin": url})
    try:
        with urlopen(request, timeout=240) as response:
            return json.load(response)
    except HTTPError as error:
        raise RuntimeError(f"HTTP {error.code}: {json.load(error).get('error')}") from error


def close(actual, expected, tolerance):
    assert math.isclose(actual, expected, rel_tol=0, abs_tol=tolerance), (actual, expected)


def verify_run(reply, spec, expected):
    result = reply.get("result")
    assert result, reply.get("clarification") or reply.get("answer")
    assert [stage["name"] for stage in reply["stages"]] == PLANNING
    assert result["agentBriefing"].strip()
    actual = result["spec"]
    expected_roads = set(spec.get("segments", []) + [spec["segment"]])
    actual_roads = set(actual.get("segments", []) + [actual["segment"]])
    assert actual_roads == expected_roads, (actual_roads, expected_roads)
    for key in ("change", "period", "value"):
        assert actual.get(key) == spec.get(key), (key, actual)
    ids = set(result["targetIds"])
    assert len(ids) == expected["links"] and result["trips"] == expected["trips"], (len(ids), result["trips"])
    flows = [(a, b) for identifier, a, b in result["linkFlows"] if identifier in ids]
    for i, mode in enumerate(("before", "after")):
        close(max((row[i] for row in flows), default=0), expected[mode], 0.501)
    for mode, hours in (("base", "beforeHours"), ("after", "afterHours")):
        close(result[mode]["minutes"] / 60, expected[hours], 0.0051)
    close(result["after"]["unservedTrips"], expected["unserved"], 0.0051)
    if "maxFlowShift" in expected:
        close(max(abs(b-a) for _, a, b in result["linkFlows"]), expected["maxFlowShift"], 0.0051)
        close(60*(result["after"]["minutes"] - result["base"]["minutes"]), expected["timeChangeSeconds"], 0.0051)


def check_case(url, case, reference):
    title, question = case["title"], case["question"]
    reply = analyze(url, question)
    if "spec" in case:
        verify_run(reply, case["spec"], reference[title])
    elif title == "A bounded section":
        spec = reply.get("result", {}).get("spec", {})
        assert spec.get("change") == "capacity" and spec.get("value") == 25 and spec.get("period") == "weekend", spec
        assert spec["segment"] == "street:Jalan Alor" and len(spec.get("linkIds", [])) == 8
        assert reply["result"]["trips"] == 2400 and len(reply["result"]["targetIds"]) == 8
        assert [stage["name"] for stage in reply["stages"]] == PLANNING
    elif title == "Clarify the event":
        assert reply.get("clarification") and "result" not in reply
        assert [s["name"] for s in reply["stages"]] == PLANNING[:2]
        conversation = question + "\nReviewer: " + reply["clarification"] + "\nPlanner: "
        partial = analyze(url, conversation + "50 percent capacity")
        weekend = reference["Weekend event"]
        half_capacity = {**weekend, "after": weekend["before"], "afterHours": weekend["beforeHours"],
                         "unserved": 0, "maxFlowShift": 0, "timeChangeSeconds": 0}
        verify_run(partial, {"segment": "street:Jalan Alor", "change": "capacity", "value": 50, "period": "weekend"},
                   half_capacity)
        reply = analyze(url, conversation + "Reserve the entire mapped street exclusively for runners.")
        verify_run(reply, {"segment": "street:Jalan Alor", "change": "closure", "period": "weekend"},
                   reference["Weekend event"])
    else:
        assert [stage["name"] for stage in reply["stages"]] == LOOKUP and "result" not in reply
        expected = ({"Landmark lookup": ("Pavilion Kuala Lumpur", "Jalan Raja Chulan", "78 m"),
                     "Check a source": ("OpenStreetMap", "Department of Statistics Malaysia", "synthetic")})[title]
        assert all(word.lower() in reply["answer"].lower() for word in expected), reply["answer"]
    print("PASS", title, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--case", action="append", help="run a single named practice case (repeatable)")
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}"
    with urlopen(url + "/api/status", timeout=10) as response:
        status = json.load(response)
    if not status["ai"] or status.get("orchestration") != "LangGraph":
        sys.exit(status.get("reason") or "The server must be running the LangGraph workflow.")
    cases, reference = examples()
    if args.case:
        names = {case["title"] for case in cases}
        if set(args.case) - names:
            parser.error("Unknown case. Choose from " + ", ".join(sorted(names)))
        cases = [case for case in cases if case["title"] in args.case]
    errors = []
    with ThreadPoolExecutor(max_workers=2) as executor:
        jobs = [(case["title"], executor.submit(check_case, url, case, reference)) for case in cases]
        for title, job in jobs:
            try:
                job.result()
            except Exception as error:
                errors.append(f"FAIL {title}: {error}")
    if errors:
        sys.exit("\n".join(errors))


if __name__ == "__main__":
    main()
