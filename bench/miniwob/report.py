"""Shows what a run of MiniWoB++ gave.

report.py <results.jsonl> <name of the run> [the tool to compare with the others]
"""

import json
import random
import statistics
import sys

path, run, me = [*sys.argv[1:], "matcha"][:3]
rows = [row for row in map(json.loads, open(path)) if row["tag"] == run]
by = {(row["task"], row["seed"], row["tool"]): row for row in rows}
rights = {tool: sum(row["right"] for row in rows if row["tool"] == tool) for tool in {row["tool"] for row in rows}}
tools = sorted(rights, key=lambda tool: -rights[tool])
draw = random.Random(1)


def against(pairs, what):
    """How much more or less in all, and between which two numbers that is in 96 of 100 other draws of the same tasks."""

    def more(some):
        return (sum(mine[what] for mine, _ in some) / sum(other[what] for _, other in some) - 1) * 100

    drawn = sorted(more(draw.choices(pairs, k=len(pairs))) for _ in range(4000))
    return f"{more(pairs):+.0f}% [{drawn[80]:+.0f}, {drawn[3920]:+.0f}]"


print(
    f"| Tool | Right | Time | Middle time | AI use at list price | Calls | {me}'s time against it | {me}'s AI use against it |"
)
print("| --- | --- | --- | --- | --- | --- | --- | --- |")
for tool in tools:
    own = [row for row in rows if row["tool"] == tool]
    mean = {what: statistics.mean(row[what] or 0 for row in own) for what in ("wall", "cost", "calls")}
    middle = statistics.median(row["wall"] for row in own)
    pairs = [(by.get((row["task"], row["seed"], me)), row) for row in own if row["right"]]
    pairs = [(mine, other) for mine, other in pairs if mine and mine["right"]]
    cells = [against(pairs, "wall"), against(pairs, "cost")] if tool != me and me in tools else ["", ""]
    numbers = [f"{mean['wall']:.1f} s", f"{middle:.1f} s", f"${mean['cost']:.4f}", f"{mean['calls']:.1f}"]
    print("|", " | ".join([tool, f"{rights[tool]} of {len(own)}", *numbers, *cells]), "|")
print("\nNot right:")
for tool in tools:
    wrong = [f"{row['task']}@{row['seed']}" for row in rows if row["tool"] == tool and not row["right"]]
    print(f"- {tool}: {', '.join(wrong) or 'none'}")
