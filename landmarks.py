"""Resolve informational place turns against local evidence, with or without an API key."""
import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path
from demand_profiles import CLOCK, DAY_TYPE, TIME_OF_DAY

DATA = Path(__file__).resolve().parent / "data"
FRONT = re.compile(r"\b(?:in front(?: of| on)?|front(?:age| entrance)?|main entrance|di hadapan|di depan)\b", re.I)
ROADS = re.compile(r"\b(?:roads?|streets?|jalan|lorong)\b", re.I)
LOCATION = re.compile(r"\b(?:near(?:by)?|around|beside|opposite|next to|adjacent to|surrounding|dekat|sekitar|berhampiran)\b", re.I)
REFERENCE = re.compile(r"\b(?:(?:that|this|the same) (?:road|street)|it)\b", re.I)
EDIT = re.compile(r"\b(?:clos(?:e|ing|ure)|shut(?:ting)?|pedestrianis\w*|pedestrianiz\w*|simulate|model|reroute|block off|ban|add|remove|reduce|limit|halve|cap|reserve|convert|tutup|no (?:cars|vehicles)|car[- ]free)\b", re.I)
STATUS = re.compile(r"\b(?:is|was|are|were|already|currently|now)\b.*\b(?:closed|shut|blocked)\b|\b(?:closure status|existing closures?)\b", re.I)
NO_EDIT = re.compile(r"\b(?:don.t|do not|no simulation|without (?:a |running )?simulation)\b", re.I)
GLOBAL_SCOPE = re.compile(r"\b(?:district|constituency|catalogue|catalog|citywide|whole city|all (?:of |in )(?:kuala lumpur|bukit bintang))\b", re.I)
EVENT = re.compile(r"\b(?:marathon|race|event|festival|parade|market|larian|acara)\b", re.I)
TRAFFIC = re.compile(r"\b(?:traffic|busy|busiest|volume|flow|speed|lanes?|tags?|congest\w*|accidents?|weather|permit|safety|live|capacity)\b", re.I)


def normalize(name):
    text = unicodedata.normalize("NFKD", name.casefold())
    words = re.findall(r"[^\W_]+", "".join(c for c in text if not unicodedata.combining(c)))
    aliases = {"jln": "jalan", "lrg": "lorong", "kg": "kampung", "psrn": "persiaran", "bt": "bukit"}
    return " ".join(aliases.get(word, word) for word in words)


@lru_cache(maxsize=1)
def load_places():
    return json.loads((DATA / "places.json").read_text())


@lru_cache(maxsize=1)
def place_index():
    entrances = json.loads((DATA / "landmark-entrances.json").read_text())
    by_id, names = {}, {}
    for row in load_places():
        ident = row["osm"]
        by_id[ident] = row
        for name in [row["name"], *entrances.get(ident, {}).get("aliases", [])]:
            names.setdefault(normalize(name), set()).add(ident)
    return by_id, names, entrances


def place_mentions(text, names):
    """Prefer a whole landmark name over an embedded name such as Pavilion Hotel."""
    if text in names:
        return names[text]
    words = f" {text} "
    matches = [name for name in names if " " in name and f" {name} " in words]
    return {ident for name in matches if not any(name != other and f" {name} " in f" {other} " for other in matches)
            for ident in names[name]}


def remembered_place(context):
    """Only carry catalogue-backed facts into the next planner turn."""
    if not isinstance(context, dict) or not isinstance(context.get("place_id"), str):
        return None
    by_id, _, entrances = place_index()
    row = by_id.get(context["place_id"])
    if not row:
        return None
    frontage = entrances.get(row["osm"], {}).get("frontage")
    nearby = [road["name"] for road in row["nearby"]]
    selected = context.get("street")
    return {"place_id": row["osm"], "name": row["name"], "frontage": frontage,
            "nearby_roads": nearby, "street": selected if selected and (selected in nearby or selected == frontage) else ""}


def landmark_turn(text, context=None):
    """Return a grounded answer, a road-resolved planning question, or no match."""
    by_id, names, entrances = place_index()
    context = context if isinstance(context, dict) else {}
    previous_id = context.get("place_id")
    previous = by_id.get(previous_id) if isinstance(previous_id, str) else None
    query = normalize(text)
    if GLOBAL_SCOPE.search(query):
        return {}
    front = FRONT.search(query)
    locator = front or LOCATION.search(query)
    subject = query[locator.end():].strip() if locator else query
    subject = re.sub(r"^(?:(?:of|on|the|is|are|to) )+", "", subject)
    matches = place_mentions(subject, names)
    if not matches and locator:
        # Includes "Pavilion KL — what roads are nearby?".
        matches = place_mentions(query[:locator.start()].strip(), names)
    if len(matches) > 1:
        options = ", ".join(f'{by_id[i]["name"]} ({i})' for i in sorted(matches)[:4])
        return {"answer": f"Which mapped place do you mean? {options}."}
    explicit = by_id[next(iter(matches))] if matches else by_id.get(text.strip())
    if locator and not explicit:
        # An explicitly named new location must not inherit the previous landmark.
        generic = re.fullmatch(r"(?:(?:which|what|other|mapped|roads?|streets?|are|available|here|there|it|entrance|place|mall|hotel)\s*)*", subject)
        if not generic or (subject in {"mall", "hotel"} and previous and previous["category"] != subject):
            return {}
    row = explicit or previous
    if not row:
        return {}
    ident, name = row["osm"], row["name"]
    frontage = entrances.get(ident, {}).get("frontage")
    nearby = [road["name"] for road in row["nearby"]]
    options = list(dict.fromkeys(nearby + ([frontage] if frontage else [])))
    same = row == previous
    street = context.get("street") if same and context.get("street") in options else ""
    mentioned = [road for road in options if f" {normalize(road)} " in f" {query} "]
    if len(mentioned) == 1:
        street = mentioned[0]
    if front and frontage:
        street = frontage
    focus = {"place_id": ident, "street": street or ""}
    local = {"place_context": focus, "nearby_roads": options}

    def ask_which(request):
        focus["pending_action"] = request
        return {"answer": f"Which road near {name} do you mean? " + ", ".join(options) + ".", **local}

    pending = context.get("pending_action") if same else None
    if isinstance(pending, str) and len(pending) <= 4000 and len(mentioned) == 1 and REFERENCE.search(pending):
        choice = re.fullmatch(r"(?:please\s+)?(?:use\s+)?" + re.escape(street) + r"\b(.*)", text.strip(), re.I)
        if choice:
            suffix = choice[1].strip(" .,!")
            rest = CLOCK.sub("", DAY_TYPE.sub("", TIME_OF_DAY.sub("", suffix)))
            if not re.sub(r"\b(?:please|at|on|during|the)\b|[\s,.]", "", rest, flags=re.I):
                resolved = REFERENCE.sub(lambda _: street, pending)
                return {"planning_question": f"{resolved} {suffix}".strip(), **local}
    if not explicit and re.search(r"\b(?:jalan|lorong|jln)\s+\w+", query) and not mentioned and not locator:
        return {}
    if STATUS.search(text):
        return {"answer": f"I don’t have live closure information for {name}.", **local}

    reference = REFERENCE.search(text)
    information_only = NO_EDIT.search(text)
    edit = EDIT.search(text)
    # “Close to” is a spatial phrase. A “speed limit” can be a road fact.
    if re.search(r"\b(?:how close|close to|speed limit)\b", query) and not re.search(r"\b(?:set|change|reduce|simulate|model)\b", query):
        edit = False
    if not information_only and (edit or TRAFFIC.search(text) or EVENT.search(text)):
        if reference:
            if not street:
                return ask_which(text)
            return {"planning_question": REFERENCE.sub(lambda _: street, text), **local}
        if edit and explicit and front and frontage:
            return {"planning_question": f"{text} (frontage road: {frontage})", **local}
        return {}
    place_question = (query in names or text.strip() in by_id
                      or re.search(r"\b(?:where|location|coordinates|tell me about)\b", query))
    if not (locator or explicit and place_question or previous and (ROADS.search(text) or reference or mentioned)
            or information_only):
        return {}
    lines = []
    if front:
        if frontage:
            lines.append(f"The road at the main entrance of {name} is {frontage}.")
        else:
            lines.append(f"The entrance road for {name} is unverified.")
    elif len(mentioned) == 1 or reference and street:
        lines.append(f"{street} is a mapped road near {name}.")
    elif re.search(r"\b(?:where|location|coordinates)\b", query) or query == normalize(name):
        lines.append(f"{name} is mapped as a {row['category']} at {row['lat']:.5f}, {row['lon']:.5f}.")
    if front and frontage and nearby:
        others = [road for road in nearby if road != frontage]
        if others:
            lines.append("Other nearby roads include " + " and ".join(others) + ".")
    elif nearby:
        lines.append(f"Nearby mapped roads for {name} include " + ", ".join(nearby) + ".")
    else:
        lines.append(f"No named roads were found within 250 m of the mapped location of {name}.")
    return {"answer": " ".join(lines), **local}
