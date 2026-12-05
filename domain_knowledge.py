"""Read the same parameter register that the browser and server solver use."""
import json
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def _register():
    file = Path(__file__).with_name("model-parameters.js")
    _, literal = file.read_text(encoding="utf-8").split("const MODEL_PARAMETERS = ", 1)
    return json.loads(literal.strip().removesuffix(";"))


def retrieve_guidance(change):
    register = _register()
    return {
        "rule": register["rules"][change],
        "assumptions": register["assumptions"],
        "sources": register["sources"],
        "periods": register["periods"],
        "classDefaults": register["classDefaults"],
        "bpr": register["bpr"],
    }
