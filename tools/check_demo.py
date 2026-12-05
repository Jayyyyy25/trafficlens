"""Exercise the same validated scenario and routing code as the application."""

from itertools import groupby
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trafficlens.model import load_data, build_run_plan, run_simulation


def check():
    network, study = load_data()
    block = next(b for b in study.segments if b.street == "Jalan Mesui")
    result = run_simulation(build_run_plan(network, study, block))
    expected = {"input": 80, "served": 80, "unserved": 0}
    assert result["before"] == result["after"] == expected
    assert all(
        e["baseline"] == 80 and e["scenario"] == 0
        for e in result["links"]
        if e["closed"]
    )
    active = [e for e in result["links"] if e["scenario"]]
    assert all(e["scenario"] == 80 for e in active)
    node, destination, _ = study.trips[0]
    streets = []
    while active:
        outgoing = [e for e in active if e["u"] == node]
        assert len(outgoing) == 1
        edge = outgoing[0]
        active.remove(edge)
        streets.append(edge["street"])
        node = edge["v"]
    assert node == destination
    assert [s for s, _ in groupby(streets)] == [
        "Jalan Nagasari",
        "Jalan Berangan",
        "Lorong Ceylon",
    ]
    return result


if __name__ == "__main__":
    print(check()["after"])
