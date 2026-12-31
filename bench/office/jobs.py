"""The jobs: what is in each table, what the agent is told, and if it is right in the end."""

import csv
import io
import random

GOODS = [
    "blue mug",
    "green tea",
    "tea pot",
    "gift box",
    "wool scarf",
    "desk lamp",
    "paper bag",
    "oak tray",
    "honey jar",
    "brass bell",
    "linen towel",
    "chess set",
    "cork board",
    "wind chime",
    "soap dish",
    "candle",
    "notebook",
    "umbrella",
    "picture frame",
    "garden hose",
]
WRONG = [
    "wrong price for",
    "no photo of",
    "cannot order",
    "total is off for",
    "late email about",
    "broken link to",
    "typo in the text of",
    "refund missing for",
    "search does not find",
    "label prints twice for",
]
LABELS = ["bug", "feature", "docs"]
WORK = ["Count", "Order", "Unpack", "Wrap", "Weigh", "Photograph", "Price", "Return", "Repair", "Dust"]

SITE = {
    **dict.fromkeys(["issues-file", "issues-read", "issues-close", "repos-make", "one-issue"], "gitea"),
    **dict.fromkeys(["tasks-add", "tasks-read", "tasks-done", "one-task"], "vikunja"),
    # Only in the second test.
    **dict.fromkeys(["issues-comment", "issues-rename", "repos-describe"], "gitea"),
    **dict.fromkeys(["tasks-rename", "tasks-move", "projects-make"], "vikunja"),
    # Only in the fourth test.
    **dict.fromkeys(["labels-make", "issues-label", "repos-read", "one-comment"], "gitea"),
    **dict.fromkeys(["tasks-comment", "tasks-priority", "tasks-delete", "one-done"], "vikunja"),
}
ROWS = {
    **dict.fromkeys(["issues-close", "issues-comment", "issues-rename", "tasks-done", "tasks-rename", "tasks-move"], 30),
    **dict.fromkeys(["repos-make", "repos-describe", "projects-make"], 20),
    **dict.fromkeys(["one-issue", "one-task", "one-comment", "one-done"], 1),
    **dict.fromkeys(["labels-make", "issues-label", "repos-read", "tasks-comment", "tasks-priority"], 30),
    "tasks-delete": 20,
}
FOURTH = [
    "labels-make",
    "issues-label",
    "repos-read",
    "one-comment",
    "tasks-comment",
    "tasks-priority",
    "tasks-delete",
    "one-done",
]
# The third test: the same kind of job with a big table, on a copy of the site that has more in it.
BIG, BIG_ROWS = "big-", 1000
BIG_JOBS = ["big-tasks-done", "big-issues-file", "big-issues-comment", "big-tasks-rename"]


def site_of(job):
    """Which app, and which copy of it."""
    kind = SITE[job.removeprefix(BIG)]
    return kind, f"{kind}-big" if job.startswith(BIG) else kind


def table(names, rows):
    text = io.StringIO()
    writer = csv.writer(text, lineterminator="\n")
    writer.writerow(names)
    writer.writerows([[row[name] for name in names] for row in rows])
    return text.getvalue()


def make(job, round_, seed, state):
    """The columns of the table that the agent gets, and its rows with all that is known of them."""
    draw = random.Random(f"{job}/{round_}/{seed}")
    count = BIG_ROWS if job.startswith(BIG) else ROWS.get(job, 40)
    job = job.removeprefix(BIG)
    if job in ("issues-file", "one-issue"):
        rows = []
        for _ in range(count):
            repo = draw.choice(sorted(state["repos"]))
            wrong = draw.choice(WRONG)
            title = f"{wrong[0].upper()}{wrong[1:]} {draw.choice(GOODS)} {draw.randint(100, 999)}"
            town = draw.choice(["Lund", "Porto", "Graz", "Leeds"])
            quote = f'"it is {draw.randint(2, 90)} cents, not {draw.randint(2, 90)}"'
            text = f"A customer from {town} wrote: {quote}, see order {draw.randint(10000, 99999)}."
            rows.append(dict(repo=repo, title=title, text=text))
        return ["repo", "title", "text"], rows
    if job == "issues-read":
        return ["repo", "number"], draw.sample(state["issues"], count)
    if job == "issues-close":
        some = [issue for issue in state["issues"] if issue["open"]]
        return ["repo", "number", "title"], draw.sample(some, count)
    if job == "issues-comment":
        rows = []
        for issue in draw.sample(state["issues"], count):
            who = draw.choice(["Mira", "Tomas", "Ines", "Jakob"])
            comment = f'{who} looked at the {draw.choice(GOODS)}: "{draw.randint(2, 60)} of them, not more", see note {draw.randint(100, 999)}.'
            rows.append(dict(repo=issue["repo"], number=issue["number"], comment=comment))
        return ["repo", "number", "comment"], rows
    if job in ("issues-rename", "tasks-rename"):
        of = state["issues" if job == "issues-rename" else "tasks"]
        rows = []
        for one in draw.sample(of, count):
            new = f"{draw.choice(WORK)} the {draw.choice(GOODS)} again, box {draw.randint(100, 999)}"
            rows.append({**one, "new_title": new})
        return [*(["repo", "number"] if job == "issues-rename" else ["id"]), "new_title"], rows
    if job == "repos-describe":
        rows = []
        for repo in draw.sample(sorted(state["repos"]), count):
            about = f"{draw.choice(['All', 'Most', 'Some'])} of the {draw.choice(GOODS)}, since {draw.randint(2015, 2026)}"
            rows.append(dict(repo=repo, description=about))
        return ["repo", "description"], rows
    if job == "tasks-move":
        rows = []
        for task in draw.sample([task for task in state["tasks"] if task["project"] != "Office"], count):
            rows.append(dict(id=task["id"], title=task["title"]))
        return ["id", "title"], rows
    if job == "projects-make":
        names = set()
        while len(names) < count:
            names.add(f"{draw.choice(WORK)} the {draw.choice(GOODS)} {draw.randint(2027, 2031)}")
        rows = [dict(title=name) for name in sorted(names, key=lambda _: draw.random())]
        return ["title"], rows
    if job == "repos-make":
        names = set()
        while len(names) < count:
            goods = draw.choice(GOODS).replace(" ", "-")
            kind = draw.choice(["shop", "photos", "labels", "stock", "orders"])
            names.add(f"{goods}-{kind}-{round_}{draw.randint(10, 99)}")
        rows = []
        for name in sorted(names, key=lambda _: draw.random()):
            what = draw.choice(["Pictures", "Numbers", "Letters", "Plans"])
            goods = draw.choice(GOODS)
            when = draw.choice(["spring", "summer", "autumn", "winter"])
            about = f"{what} for the {goods}, {when} {draw.randint(2020, 2027)}"
            rows.append(dict(name=name, description=about))
        return ["name", "description"], rows
    if job in ("tasks-add", "one-task"):
        rows = []
        for _ in range(count):
            title = f"{draw.choice(WORK)} the {draw.choice(GOODS)} from box {draw.randint(100, 999)}"
            rows.append(dict(title=title, priority=draw.randint(1, 5)))
        return ["title", "priority"], rows
    if job == "tasks-read":
        return ["id"], draw.sample(state["tasks"], count)
    if job == "tasks-done":
        return ["id", "title"], draw.sample([task for task in state["tasks"] if not task["done"]], count)
    if job == "labels-make":
        found = {}
        while len(found) < count:
            name = f"{draw.choice(GOODS)} {draw.randint(100, 999)}"
            about = f"All about the {draw.choice(GOODS)}, ask {draw.choice(['Mira', 'Tomas', 'Ines', 'Jakob'])}"
            found[draw.choice(sorted(state["repos"])), name] = about
        return ["repo", "name", "description"], [dict(repo=r, name=n, description=about) for (r, n), about in found.items()]
    if job == "issues-label":
        rows = []
        for issue in draw.sample([issue for issue in state["issues"] if issue["label"] in LABELS], count):
            add = draw.choice([label for label in LABELS if label != issue["label"]])
            rows.append(dict(repo=issue["repo"], number=issue["number"], add=add))
        return ["repo", "number", "add"], rows
    if job == "repos-read":
        rows = []
        for repo in draw.sample(sorted(state["repos"]), count):
            its = [issue["open"] for issue in state["issues"] if issue["repo"] == repo]
            rows.append(dict(repo=repo, description=state["repos"][repo], open=sum(its), closed=len(its) - sum(its)))
        return ["repo"], rows
    if job == "one-comment":
        titles = [(issue["repo"], issue["title"]) for issue in state["issues"]]
        alone = [issue for issue in state["issues"] if titles.count((issue["repo"], issue["title"])) == 1]
        comment = f"The {draw.choice(GOODS)} is back in stock, {draw.randint(2, 60)} of them."
        return [], [dict(draw.choice(alone), comment=comment)]
    if job == "tasks-comment":
        rows = []
        for task in draw.sample(state["tasks"], count):
            comment = (
                f"{draw.choice(['Mira', 'Tomas', 'Ines'])} needs {draw.randint(2, 60)} more of the {draw.choice(GOODS)}."
            )
            rows.append(dict(id=task["id"], comment=comment))
        return ["id", "comment"], rows
    if job == "tasks-priority":
        rows = []
        for task in draw.sample(state["tasks"], count):
            new = draw.choice([number for number in range(1, 6) if number != task["priority"]])
            rows.append(dict(id=task["id"], new_priority=new))
        return ["id", "new_priority"], rows
    if job == "tasks-delete":
        return ["id", "title"], draw.sample(state["tasks"], count)
    if job == "one-done":
        titles = [task["title"] for task in state["tasks"]]
        return [], [draw.choice([task for task in state["tasks"] if titles.count(task["title"]) == 1 and not task["done"]])]
    raise KeyError(job)


def text(job, rows, url):
    row, count = rows[0], len(rows)
    return {
        "one-issue": lambda: (
            f"File an issue in the repository northwind/{row['repo']}. Its title is: {row['title']}\n"
            f"Its text is: {row['text']}"
        ),
        "one-task": lambda: (
            f'Add a task to the project "Shop". Its title is: {row["title"]}\n'
            f"Its priority is {row['priority']}, on the site's scale from 1 (low) to 5 (do now)."
        ),
        "issues-file": lambda: (
            f"File an issue for each of the {count} rows in table.csv. The repository is "
            "northwind/<repo>, and the other columns are the title and the text of the issue."
        ),
        "issues-read": lambda: (
            f"table.csv names {count} issues: the repository northwind/<repo>, and the number of the "
            "issue. Look all of them up, and write out.csv with the columns repo,number,title,label,state. The state is open "
            "or closed."
        ),
        "issues-close": lambda: (
            f"Close each of the {count} issues in table.csv. The repository is northwind/<repo>. Leave no comments."
        ),
        "repos-make": lambda: (
            f"Make a repository for each of the {count} rows in table.csv, in the organization "
            "northwind, with that name and description. They stay empty: no README and no other files."
        ),
        "tasks-add": lambda: (
            f'Add a task for each of the {count} rows in table.csv to the project "Shop", with that '
            "title and priority. The priority is on the site's scale from 1 (low) to 5 (do now)."
        ),
        "tasks-read": lambda: (
            f"table.csv has the ids of {count} tasks. A task is at {url}/tasks/<id>. Look all of them "
            "up, and write out.csv with the columns id,title,priority,done. The priority is a number on the site's scale, "
            "from 0 (none) and 1 (low) to 5 (do now). Done is yes or no."
        ),
        "tasks-done": lambda: f"Mark each of the {count} tasks in table.csv as done. A task is at {url}/tasks/<id>.",
        "issues-comment": lambda: (
            f"Add the comment in each of the {count} rows of table.csv to its issue. The repository is northwind/<repo>."
        ),
        "issues-rename": lambda: (
            f"Give each of the {count} issues in table.csv its new title. The repository is northwind/<repo>."
        ),
        "repos-describe": lambda: (
            f"Change the description of each of the {count} repositories in table.csv to the one that is "
            "there. A repository is northwind/<repo>."
        ),
        "tasks-rename": lambda: f"Give each of the {count} tasks in table.csv its new title. A task is at {url}/tasks/<id>.",
        "tasks-move": lambda: (
            f'Move each of the {count} tasks in table.csv to the project "Office". A task is at {url}/tasks/<id>.'
        ),
        "projects-make": lambda: f"Make a project for each of the {count} rows in table.csv, with that title.",
        "one-comment": lambda: (
            f'Add a comment to the issue "{row["title"]}" in the repository northwind/{row["repo"]}: {row["comment"]}'
        ),
        "one-done": lambda: f'Mark the task "{row["title"]}" in the project "{row["project"]}" as done.',
        "labels-make": lambda: (
            f"Make a label for each of the {count} rows in table.csv, in the repository northwind/<repo>, with that name and "
            "description. Any color is fine."
        ),
        "issues-label": lambda: (
            f"Give each of the {count} issues in table.csv one more label: the one in the column add. It keeps the label that it "
            "has. The repository is northwind/<repo>."
        ),
        "repos-read": lambda: (
            f"table.csv names {count} repositories: northwind/<repo>. Look all of them up, and write out.csv with the columns "
            "repo,description,open,closed. The last two are how many open and how many closed issues it has."
        ),
        "tasks-comment": lambda: (
            f"Add the comment in each of the {count} rows of table.csv to its task. A task is at {url}/tasks/<id>."
        ),
        "tasks-priority": lambda: (
            f"Give each of the {count} tasks in table.csv its new priority. A task is at {url}/tasks/<id>. The priority is on the "
            "site's scale from 1 (low) to 5 (do now)."
        ),
        "tasks-delete": lambda: f"Delete each of the {count} tasks in table.csv. A task is at {url}/tasks/<id>.",
    }[job.removeprefix(BIG)]()


ISSUE = ["repo", "number", "title", "text", "open", "label", "comments"]
TASK = ["id", "title", "text", "done", "priority", "project", "due", "repeat"]


def keys(rows, names):
    return [tuple(str(row[name]) for name in names) for row in rows]


def differ(wanted, found, what):
    if sorted(wanted) == sorted(found):
        return []
    missing, other = set(wanted) - set(found), set(found) - set(wanted)
    double = len(found) - len(set(found))
    return [f"{what}: {len(missing)} missing, {len(other)} other, {double} double"]


def check(job, rows, before, after, out):
    """Nothing when it is right, or what is wrong. Also what nobody asked for is wrong."""
    wrong, job = [], job.removeprefix(BIG)
    if SITE[job] == "gitea":
        old = {(one["repo"], one["number"]): dict(one) for one in before["issues"]}
        repos = dict(before["repos"])
        new = [one for one in after["issues"] if (one["repo"], one["number"]) not in old]
        kept = [one for one in after["issues"] if (one["repo"], one["number"]) in old]
        wanted = []
        if job == "issues-close":
            for row in rows:
                old[row["repo"], row["number"]]["open"] = False
        if job == "repos-make":
            repos.update({row["name"]: row["description"] for row in rows})
        if job == "repos-describe":
            repos.update({row["repo"]: row["description"] for row in rows})
        if job == "issues-rename":
            for row in rows:
                old[row["repo"], row["number"]]["title"] = row["new_title"]
        said = list(before["said"])
        if job in ("issues-comment", "one-comment"):
            for row in rows:
                old[row["repo"], row["number"]]["comments"] += 1
                said.append((row["repo"], row["number"], row["comment"]))
        labels = list(before["labels"])
        if job == "labels-make":
            labels += [(row["repo"], row["name"], row["description"]) for row in rows]
        if job == "issues-label":
            for row in rows:
                issue = old[row["repo"], row["number"]]
                issue["label"] = ",".join(sorted([issue["label"], row["add"]]))
        wrong += differ(labels, after["labels"], "labels")
        wrong += differ(said, after["said"], "comments")
        if job in ("issues-file", "one-issue"):
            wanted = [dict(row, open=True, label="", comments=0) for row in rows]
        names = [name for name in ISSUE if name != "number"]
        wrong += differ(keys(wanted, names), keys(new, names), "new issues")
        wrong += differ(keys(old.values(), ISSUE), keys(kept, ISSUE), "issues")
        wrong += differ(list(repos.items()), list(after["repos"].items()), "repositories")
        if before["others"] != after["others"]:
            wrong.append("a repository in another place")
    else:
        old = {one["id"]: dict(one) for one in before["tasks"]}
        new = [one for one in after["tasks"] if one["id"] not in old]
        kept = [one for one in after["tasks"] if one["id"] in old]
        wanted = []
        if job in ("tasks-done", "one-done"):
            for row in rows:
                old[row["id"]]["done"] = True
        if job == "tasks-priority":
            for row in rows:
                old[row["id"]]["priority"] = row["new_priority"]
        if job == "tasks-delete":
            for row in rows:
                del old[row["id"]]
        said = [*before["said"], *((row["id"], row["comment"]) for row in rows if job == "tasks-comment")]
        wrong += differ(said, after["said"], "comments")
        if job in ("tasks-add", "one-task"):
            wanted = [dict(row, project="Shop", done=False) for row in rows]
        if job == "tasks-rename":
            for row in rows:
                old[row["id"]]["title"] = row["new_title"]
        if job == "tasks-move":
            for row in rows:
                old[row["id"]]["project"] = "Office"
        projects = [*before["projects"], *(row["title"] for row in rows if job == "projects-make")]
        names = ["title", "priority", "project", "done"]
        wrong += differ(keys(wanted, names), keys(new, names), "new tasks")
        wrong += differ(keys(old.values(), TASK), keys(kept, TASK), "tasks")
        wrong += differ(projects, after["projects"], "projects")
    if job in ("issues-read", "tasks-read", "repos-read"):
        wrong += check_table(job, rows, out)
    return wrong


def check_table(job, rows, out):
    if out is None:
        return ["no out.csv"]
    if job == "issues-read":
        states = {True: "open", False: "closed"}
        wanted = [[row["repo"], str(row["number"]), row["title"], row["label"], states[row["open"]]] for row in rows]
    elif job == "repos-read":
        wanted = [[row["repo"], row["description"], str(row["open"]), str(row["closed"])] for row in rows]
    else:
        done = {True: "yes", False: "no"}
        wanted = [[str(row["id"]), row["title"], str(row["priority"]), done[row["done"]]] for row in rows]
    lines = [[cell.strip() for cell in line] for line in csv.reader(io.StringIO(out)) if line]
    found = [[*line[:-1], line[-1].lower()] for line in lines[1:]]
    if sorted(wanted) == sorted(found):
        return []
    return [f"out.csv: {sum(one in found for one in wanted)} of {len(wanted)} right, {len(found)} rows"]
