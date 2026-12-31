"""Makes the numbers of a run: report.py <results.jsonl> <name of the run> [the new jobs, like issues-rename,tasks-move]

Without the last one, all jobs are new but the two that Matcha was made better with.

Time and AI use are averages over the jobs. Two tools are compared on the jobs that both got right, and the interval
says how much that could be luck: the same jobs drawn again 4000 times, 95 of 100 land in there.
"""

import json
import random
import sys
from collections import defaultdict

TOOLS = ["matcha", "playwright-mcp", "agent-browser", "playwright-cli"]
SEEN = ("issues-file", "issues-read")
path, run = sys.argv[1:3]
NEW = sys.argv[3].split(",") if len(sys.argv) > 3 else None
rows = [json.loads(line) for line in open(path)]
rows = [row for row in rows if row["tag"] == run]
at = {(row["tool"], row["job"], row["rep"], row["round"]): row for row in rows}


def is_new(row):
    return row["job"] in NEW if NEW else row["job"] not in SEEN and not row["job"].startswith("one-")


def mean(values):
    values = list(values)
    return sum(values) / len(values) if values else float("nan")


def compare(one, other, wanted, what):
    pairs = defaultdict(list)
    for (tool, job, repeat, round_), row in at.items():
        twin = at.get((other, job, repeat, round_))
        if tool == one and twin and row["right"] and twin["right"] and wanted(row):
            pairs[job].append((row[what], twin[what]))
    all_ = [pair for some in pairs.values() for pair in some]
    if not all_:
        return "-"

    def ratio(some):
        return 100 * (sum(a for a, _ in some) / sum(b for _, b in some) - 1)

    draw = random.Random(1)
    again = sorted(ratio(draw.choices(all_, k=len(all_))) for _ in range(4000))
    return f"{ratio(all_):+.0f}% [{again[100]:+.0f}, {again[3900]:+.0f}] ({len(all_)})"


groups = {
    "All": lambda row: True,
    "First time on a site (tables)": lambda row: row["round"] == 1 and not row["job"].startswith("one-"),
    "Second time (tables)": lambda row: row["round"] == 2,
    "First time, only the jobs that nobody tried before": lambda row: row["round"] == 1 and is_new(row),
    "Second time, only the jobs that nobody tried before": lambda row: row["round"] == 2 and is_new(row),
    "A single one": lambda row: row["job"].startswith("one-"),
}
print(f"{len(rows)} jobs, ${sum(row['cost'] or 0 for row in rows):.2f} at list price\n")
for name, wanted in groups.items():
    print(f"### {name}\n")
    print("| Tool | Right | Time | AI use | Calls | Matcha's time against it | Matcha's AI use against it |")
    print("| --- | --- | --- | --- | --- | --- | --- |")
    for tool in TOOLS:
        some = [row for row in rows if row["tool"] == tool and wanted(row)]
        if not some:
            continue
        right = [row for row in some if row["right"]]
        against = ["", ""] if tool == "matcha" else [compare("matcha", tool, wanted, what) for what in ("wall", "cost")]
        print(
            f"| {tool} | {len(right)} of {len(some)} | {mean(row['wall'] for row in right):.1f} s "
            f"| ${mean(row['cost'] or 0 for row in right):.3f} | {mean(row['calls'] for row in right):.1f} "
            f"| {against[0]} | {against[1]} |"
        )
    print()
print("### Each job: average seconds, first time and second time\n")
print("| Job | " + " | ".join(TOOLS) + " |")
print("| --- |" + " --- |" * len(TOOLS))
for job in dict.fromkeys(row["job"] for row in sorted(rows, key=lambda row: row["job"])):
    cells = []
    for tool in TOOLS:
        times = []
        for round_ in (1, 2):
            some = [row for row in rows if (row["tool"], row["job"], row["round"]) == (tool, job, round_)]
            good = [row["wall"] for row in some if row["right"]]
            wrong = f" ({len(some) - len(good)} wrong)" if len(good) < len(some) else ""
            if some:
                times.append((f"{mean(good):.0f}" if good else "-") + wrong)
        cells.append(", ".join(times))
    print(f"| {job} | " + " | ".join(cells) + " |")
