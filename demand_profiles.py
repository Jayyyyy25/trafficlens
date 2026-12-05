"""Map planning language to the synthetic one-hour demand profiles."""

import re
from typing import Literal

Period = Literal["weekend", "weekend_am", "weekend_pm", "am", "pm", "offpeak", "night"]
DAY_TYPE = re.compile(
    r"\b(weekends?|saturdays?|sundays?|weekdays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?)\b",
    re.I,
)
CLOCK = re.compile(
    r"\b(?:[01]?\d|2[0-3]):[0-5]\d\s*(?:[ap]\.?m\.?)?(?!\w)|"
    r"\b(?:0?[1-9]|1[0-2])\s*[ap]\.?m\.?(?!\w)",
    re.I,
)
TIME_OF_DAY = re.compile(r"\b(mornings?|midday|noon|afternoons?|evenings?|nights?|overnight|[ap]m peak|off[- ]?peak)\b", re.I)


def timing(text):
    day = DAY_TYPE.findall(text)
    weekend = bool(day and day[-1].lower().startswith(("weekend", "saturday", "sunday")))
    clocks = list(CLOCK.finditer(text))
    named = list(TIME_OF_DAY.finditer(text))
    window = None
    if clocks and (not named or clocks[-1].start() > named[-1].start()):
        start, end = clocks[-1], clocks[-1]
        if len(clocks) >= 2 and re.fullmatch(r"\s*(?:to|until|[-–—])\s*", text[clocks[-2].end():end.start()], re.I):
            start = clocks[-2]
        window = text[start.start():end.end()].strip()
        hour = int(re.match(r"\d+", start[0])[0])
        marker = start[0].lower().replace(".", "").strip()[-2:]
        if marker in {"am", "pm"}:
            hour = hour % 12 + (12 if marker == "pm" else 0)
        part = "morning" if 5 <= hour < 12 else "afternoon" if 12 <= hour < 17 else "evening" if 17 <= hour < 22 else "night"
    else:
        part = named[-1][0].lower().removesuffix("s") if named else ""
    if part in {"morning", "am peak"}:
        return ("weekend_am" if weekend else "am"), window
    if part in {"evening", "pm peak"}:
        return ("weekend_pm" if weekend else "pm"), window
    if part in {"night", "overnight"}:
        return "night", window
    if weekend and (part or day[-1].lower().startswith("weekend")):
        return "weekend", window
    if part or (day and day[-1].lower().startswith("weekday")):
        return "offpeak", window
    return None, window
