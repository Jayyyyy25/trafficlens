"""Display-only summaries of the completed local comparison."""

from trafficlens.model import explain


def volume(value, *, signed=False):
    number = round(value, 1)
    if not number:
        return "0"
    text = f"{number:,.1f}".removesuffix(".0")
    return "+" + text if signed and number > 0 else text


def direction(link):
    return f"{link['u']} → {link['v']}"


def impact_title(result):
    before, after = result["before"], result["after"]
    newly_unserved = after["unserved"] - before["unserved"]
    if newly_unserved > 0:
        return f"{volume(newly_unserved)} more modeled trips lose their route."
    if result["gainers"]:
        return "Traffic shifts to nearby streets."
    return "No directed street segment gains traffic."


def losses(result):
    return sorted(
        (r for r in result["links"] if not r["closed"] and r["change"] < 0),
        key=lambda r: (r["change"], r["id"]),
    )


def briefing(result):
    lines = [
        f"Traffic impact briefing · {result['block']}",
        result["period"],
        "",
        impact_title(result),
    ]
    for link in result["gainers"]:
        lines.append(
            f"{link['street']} ({direction(link)}): "
            f"{volume(link['change'], signed=True)} vehicles per modeled period."
        )
    if declines := losses(result):
        link = declines[0]
        lines.append(
            f"Largest decrease on an open link: {link['street']} "
            f"({direction(link)}), {volume(link['change'], signed=True)} vehicles per modeled period."
        )
    if result["route"]:
        lines.append("Modeled route after closure: " + " → ".join(result["route"]))
    lines.extend(
        [
            "",
            explain(result, "Trip totals"),
            explain(result, "Demand"),
            explain(result, "Method"),
            f"Roads: © OpenStreetMap contributors · {result['snapshot']}",
            "https://www.openstreetmap.org/copyright",
        ]
    )
    return "\n".join(lines)
