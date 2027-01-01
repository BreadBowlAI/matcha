"""The jobs: what is in each table, what the agent is told, and if it is right in the end."""

import csv
import datetime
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
    # Only in the fifth test.
    **dict.fromkeys(["one-text", "one-reopen", "one-count", "one-milestone"], "gitea"),
    **dict.fromkeys(["one-due", "one-note", "one-list", "one-project"], "vikunja"),
    # Only in the sixth test, with 1,000 rows.
    **dict.fromkeys(["issues-look", "milestones-make", "issues-text"], "gitea"),
    **dict.fromkeys(["tasks-look", "marks-make", "tasks-note"], "vikunja"),
    **dict.fromkeys(["talks-look", "talks-make", "talks-note"], "pretalx"),
    # Only in the seventh test, drawn from the list below, with 1,000 rows.
    **dict.fromkeys(["tickets-look", "wiki-look", "tickets-comment"], "redmine"),
    **dict.fromkeys(["versions-make", "tickets-priority", "tickets-text"], "redmine"),
    **dict.fromkeys(["tags-look", "posts-look", "pages-make", "posts-make", "posts-rename", "tags-rename"], "ghost"),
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
FIFTH = ["one-text", "one-reopen", "one-count", "one-milestone", "one-due", "one-note", "one-list", "one-project"]
SIXTH = [
    *("big-issues-look", "big-milestones-make", "big-issues-text"),
    *("big-tasks-look", "big-marks-make", "big-tasks-note"),
    *("big-talks-look", "big-talks-make", "big-talks-note"),
]
# The seventh test: two apps that Matcha has never seen. Which of these jobs are in it is drawn by lot, and nobody knew
# that when this list was written. See PLAN.md. The ones that were not drawn are only here.
LOT = {
    "redmine": {
        "look": [
            "the subject, priority and assignee of each issue",
            "the subject and description of each issue",
            "the text of each page of the wiki",
            "the name, due date and description of each version",
        ],
        "make": [
            "a version with a name and a description",
            "a piece of news with a title and a text",
            "a page of the wiki with a title and a text",
            "a comment on each issue",
        ],
        "change": [
            "the priority of each issue",
            "the description of each issue",
            "the due date of each issue",
            "the assignee of each issue",
        ],
    },
    "ghost": {
        "look": [
            "the name and note of each member",
            "the name and description of each tag",
            "the title and excerpt of each post",
            "the title and first tag of each post",
        ],
        "make": [
            "a tag with a name and a description",
            "a draft of a post with a title and a text",
            "a draft of a page with a title and a text",
        ],
        "change": [
            "the description of each tag",
            "the name of each tag",
            "the title of each post",
            "the excerpt of each post",
        ],
    },
}


def drawn(commit):
    """Two of each kind, for each app. `commit` is the whole name of the one that brought this list."""
    draw = random.Random(commit)
    return {(app, kind): draw.sample(jobs, 2) for app, kinds in LOT.items() for kind, jobs in kinds.items()}


# Drawn with b7c2c6891bab67a6f6e7f354f6b1aa205a66dbfb.
SEVENTH = [
    *("big-tickets-look", "big-wiki-look", "big-tickets-comment", "big-versions-make", "big-tickets-priority"),
    *("big-tickets-text", "big-tags-look", "big-posts-look", "big-pages-make", "big-posts-make", "big-posts-rename"),
    "big-tags-rename",
]
SCALE = {1: "Low", 2: "Medium", 3: "High", 4: "Urgent", 5: "DO NOW"}
# The third test: the same kind of job with a big table, on a copy of the site that has more in it.
BIG, BIG_ROWS = "big-", 1000
BIG_JOBS = ["big-tasks-done", "big-issues-file", "big-issues-comment", "big-tasks-rename"]


def site_of(job):
    """Which app, and which copy of it."""
    kind = SITE[job.removeprefix(BIG)]
    return kind, f"{kind}-big" if job.startswith(BIG) and kind not in LOT else kind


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
    if job in ("one-text", "one-reopen"):
        titles = [(issue["repo"], issue["title"]) for issue in state["issues"]]
        alone = [issue for issue in state["issues"] if titles.count((issue["repo"], issue["title"])) == 1]
        new = f"The {draw.choice(GOODS)} came back on {draw.choice(['Monday', 'Friday'])}, in box {draw.randint(100, 999)}."
        return [], [dict(draw.choice([one for one in alone if job == "one-text" or not one["open"]]), new_text=new)]
    if job == "one-count":
        repo, label = draw.choice(sorted({(one["repo"], one["label"]) for one in state["issues"] if one["open"]}))
        its = [one for one in state["issues"] if (one["repo"], one["label"], one["open"]) == (repo, label, True)]
        return [], [dict(repo=repo, label=label, count=len(its))]
    if job == "one-milestone":
        title = f"{draw.choice(['Spring', 'Summer', 'Autumn'])} sale {draw.randint(2027, 2031)}"
        about = f"Everything for the {draw.choice(GOODS)}, ask {draw.choice(['Mira', 'Tomas', 'Ines'])}."
        return [], [dict(repo=draw.choice(sorted(state["repos"])), title=title, description=about)]
    if job in ("one-due", "one-note"):
        titles = [task["title"] for task in state["tasks"]]
        task = draw.choice([one for one in state["tasks"] if titles.count(one["title"]) == 1 and not one["done"]])
        note = f"Ask {draw.choice(['Mira', 'Tomas', 'Ines'])} for the {draw.choice(GOODS)}, {draw.randint(2, 60)} of them."
        return [], [dict(task, day=f"2027-{draw.randint(2, 6):02}-{draw.randint(1, 28):02}", note=note)]
    if job == "one-list":
        some = [one for one in state["tasks"] if not one["done"] and one["project"] != "Shop" and one["priority"]]
        project, priority = draw.choice(sorted({(one["project"], one["priority"]) for one in some}))
        its = [one["title"] for one in some if (one["project"], one["priority"]) == (project, priority)]
        return [], [dict(project=project, priority=priority, titles=its)]
    if job == "one-project":
        new = f"{draw.choice(['Lund', 'Porto', 'Graz', 'Leeds'])} {draw.randint(2027, 2031)}"
        old = draw.choice(["Office", "Shop", "Warehouse"])
        return [], [dict(old=old, new=f"{old} {new}")]
    who, town = ["Mira", "Tomas", "Ines", "Jakob", "Lena", "Omar"], ["Lund", "Porto", "Graz", "Leeds"]
    if job == "issues-look":
        return ["repo", "number"], draw.sample(state["issues"], count)
    if job == "milestones-make":
        found = {}
        while len(found) < count:
            title = (
                f"{draw.choice(['Spring', 'Summer', 'Autumn', 'Winter'])} {draw.randint(2027, 2040)}, {draw.choice(GOODS)}"
            )
            about = f"Everything for {draw.choice(town)}, ask {draw.choice(who)}."
            found[draw.choice(sorted(state["repos"])), title] = about
        return ["repo", "title", "description"], [
            dict(repo=r, title=n, description=about) for (r, n), about in found.items()
        ]
    if job == "issues-text":
        rows = []
        for issue in draw.sample(state["issues"], count):
            text = f"{draw.choice(who)} saw it in {draw.choice(town)} on day {draw.randint(1, 365)}, next to the {draw.choice(GOODS)}."
            rows.append(dict(repo=issue["repo"], number=issue["number"], new_text=text))
        return ["repo", "number", "new_text"], rows
    if job == "tasks-look":
        return ["id"], draw.sample(state["tasks"], count)
    if job == "marks-make":
        names = set()
        while len(names) < count:
            names.add(f"{draw.choice(GOODS)}, {draw.choice(town)} {draw.randint(100, 999)}")
        return ["title"], [dict(title=name) for name in sorted(names, key=lambda _: draw.random())]
    if job == "tasks-note":
        rows = []
        for task in draw.sample(state["tasks"], count):
            note = (
                f"Ask {draw.choice(who)} in {draw.choice(town)} for the {draw.choice(GOODS)}, {draw.randint(2, 90)} of them."
            )
            rows.append(dict(id=task["id"], description=note))
        return ["id", "description"], rows
    if job == "talks-look":
        return ["code"], draw.sample(state["talks"], count)
    if job == "talks-make":
        rows = []
        for _ in range(count):
            title = f"{draw.choice(WORK)}ing the {draw.choice(GOODS)} in {draw.choice(town)}, part {draw.randint(100, 999)}"
            about = (
                f'{draw.choice(who)} did it for {draw.randint(2, 40)} years: "{draw.choice(GOODS)} first", and shows how.'
            )
            rows.append(dict(title=title, abstract=about))
        return ["title", "abstract"], rows
    if job == "talks-note":
        rows = []
        for talk in draw.sample(state["talks"], count):
            note = f"{draw.choice(who)} brings the {draw.choice(GOODS)}, and {draw.randint(2, 90)} chairs."
            rows.append(dict(code=talk["code"], note=note))
        return ["code", "note"], rows
    if job == "tickets-look":
        return ["number"], draw.sample(state["issues"], count)
    if job == "wiki-look":
        return ["page"], [dict(page=title, text=text) for _, title, text in draw.sample(state["pages"], count)]
    if job == "tickets-comment":
        rows = []
        for issue in draw.sample(state["issues"], count):
            said = f"{draw.choice(who)} looked at the {draw.choice(GOODS)} in {draw.choice(town)}, and needs {draw.randint(2, 90)} more."
            rows.append(dict(number=issue["number"], comment=said))
        return ["number", "comment"], rows
    if job == "versions-make":
        names = set()
        while len(names) < count:
            names.add(f"{draw.choice(GOODS).capitalize()} {draw.randint(2028, 2040)}.{draw.randint(1, 99)}")
        rows = []
        for name in sorted(names, key=lambda _: draw.random()):
            about = f'All for {draw.choice(town)}, says {draw.choice(who)}: "{draw.randint(2, 90)} of them".'
            project = draw.choice(sorted({one["project"] for one in state["issues"]}))
            rows.append(dict(project=project, name=name, description=about))
        return ["project", "name", "description"], rows
    if job == "tickets-priority":
        rows = []
        for issue in draw.sample(state["issues"], count):
            others = [one for one in ("Low", "Normal", "High", "Urgent", "Immediate") if one != issue["priority"]]
            rows.append(dict(number=issue["number"], new_priority=draw.choice(others)))
        return ["number", "new_priority"], rows
    if job == "tickets-text":
        rows = []
        for issue in draw.sample(state["issues"], count):
            text = f"{draw.choice(who)} found {draw.randint(2, 90)} of the {draw.choice(GOODS)} in {draw.choice(town)}, and sent them back."
            rows.append(dict(number=issue["number"], new_description=text))
        return ["number", "new_description"], rows
    if job == "tags-look":
        tags = [one for one in state["tags"] if one["about"]]
        return ["slug"], [dict(one, description=one["about"]) for one in draw.sample(tags, count)]
    if job in ("posts-look", "posts-rename"):
        posts = [one for one in state["posts"] if one["kind"] == "post" and one["tags"]]
        rows = [dict(id=one["id"], title=one["title"], tag=one["tags"]) for one in draw.sample(posts, count)]
        if job == "posts-look":
            return ["id"], rows
        for row in rows:
            row["new_title"] = (
                f"{draw.choice(WORK)} a {draw.choice(GOODS)} with {draw.choice(who)}, {draw.randint(100, 999)}"
            )
        return ["id", "new_title"], rows
    if job in ("posts-make", "pages-make"):
        rows = []
        for _ in range(count):
            title = f"How to {draw.choice(WORK).lower()} the {draw.choice(GOODS)} in {draw.choice(town)}, part {draw.randint(100, 999)}"
            text = f'{draw.choice(who)} wrote: "{draw.randint(2, 90)} days with a {draw.choice(GOODS)}", and sent a picture.'
            rows.append(dict(title=title, text=text))
        return ["title", "text"], rows
    if job == "tags-rename":
        rows = []
        tags = draw.sample([one for one in state["tags"] if one["about"]], count)
        for tag, number in zip(tags, draw.sample(range(1000, 9999), count), strict=True):
            rows.append(dict(slug=tag["slug"], new_name=f"{draw.choice(GOODS)} of {draw.choice(town)} {number}"))
        return ["slug", "new_name"], rows
    raise KeyError(job)


def day_of(date):
    """Like "14 February 2027", because sites and countries write numbers in another order."""
    day = datetime.date.fromisoformat(date)
    return f"{day.day} {day:%B %Y}"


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
        "one-text": lambda: (
            f'Change the text of the issue "{row["title"]}" in the repository northwind/{row["repo"]}. The new text is: '
            f"{row['new_text']}"
        ),
        "one-reopen": lambda: (
            f'The issue "{row["title"]}" in the repository northwind/{row["repo"]} is closed. Open it again.'
        ),
        "one-count": lambda: (
            f"How many open issues with the label {row['label']} does the repository northwind/{row['repo']} have? Write only the "
            "number into out.csv."
        ),
        "one-milestone": lambda: (
            f'Make a milestone in the repository northwind/{row["repo"]}. Its title is "{row["title"]}", and its description is: '
            f"{row['description']}"
        ),
        "one-due": lambda: (
            f'The task "{row["title"]}" in the project "{row["project"]}" is due on {day_of(row["day"])}. Put that in. The time does '
            "not matter."
        ),
        "one-note": lambda: (
            f'Give the task "{row["title"]}" in the project "{row["project"]}" this description: {row["note"]}'
        ),
        "one-list": lambda: (
            f'Which tasks in the project "{row["project"]}" are not done and have the priority {SCALE[row["priority"]]}? Write their '
            "titles into out.csv, one on each line, and nothing else."
        ),
        "one-project": lambda: f'The project "{row["old"]}" gets a new name: "{row["new"]}". Change it.',
        "issues-look": lambda: (
            f"table.csv names {count} issues: the repository northwind/<repo>, and the number of the issue. Look all of them up, "
            "and write out.csv with the columns repo,number,title,text. The text is what somebody wrote in the issue."
        ),
        "milestones-make": lambda: (
            f"Make a milestone for each of the {count} rows in table.csv, in the repository northwind/<repo>, with that title and "
            "description."
        ),
        "issues-text": lambda: (
            f"Give each of the {count} issues in table.csv its new text, in place of the one that it has. The repository is "
            "northwind/<repo>."
        ),
        "tasks-look": lambda: (
            f"table.csv has the ids of {count} tasks. A task is at {url}/tasks/<id>. Look all of them up, and write out.csv with "
            "the columns id,title,project. The project is the name of the one that it is in."
        ),
        "marks-make": lambda: f"Make a label for each of the {count} rows in table.csv, with that title. Any color is fine.",
        "tasks-note": lambda: (
            f"Give each of the {count} tasks in table.csv the description that is there. A task is at {url}/tasks/<id>."
        ),
        "talks-look": lambda: (
            f"table.csv has the codes of {count} talks of the event Garden Days. A talk is at "
            f"{url}/orga/event/garden/submissions/<code>/. Look all of them up, and write out.csv with the columns "
            "code,title,speaker,track."
        ),
        "talks-make": lambda: (
            f"Add a talk for each of the {count} rows in table.csv to the event Garden Days: {url}/orga/event/garden/. The columns "
            "are its title and its abstract. All of them have the session type Talk, and nobody knows the speakers yet."
        ),
        "talks-note": lambda: (
            f"Put the note in each of the {count} rows of table.csv in the internal notes of its talk, in place of what is there. "
            f"The event is Garden Days, and a talk is at {url}/orga/event/garden/submissions/<code>/."
        ),
        "tickets-look": lambda: (
            f"table.csv has the numbers of {count} issues. An issue is at {url}/issues/<number>. Look all of them up, and write "
            "out.csv with the columns number,subject,priority,assignee. Nobody is the assignee? Then leave that empty, or as the page shows it."
        ),
        "wiki-look": lambda: (
            f"table.csv names {count} pages of the wiki of the project Shop. A page is at {url}/projects/shop/wiki/<page>. Look all "
            "of them up, and write out.csv with the columns page,text. The text is what the page says, without its title."
        ),
        "tickets-comment": lambda: (
            f"Add the comment in each of the {count} rows of table.csv to its issue. An issue is at {url}/issues/<number>."
        ),
        "versions-make": lambda: (
            f"Make a version for each of the {count} rows in table.csv, in the project {url}/projects/<project>, with that name and "
            "description."
        ),
        "tickets-priority": lambda: (
            f"Give each of the {count} issues in table.csv its new priority. An issue is at {url}/issues/<number>."
        ),
        "tickets-text": lambda: (
            f"Give each of the {count} issues in table.csv its new description, in place of the one that it has. An issue is at "
            f"{url}/issues/<number>."
        ),
        "tags-look": lambda: (
            f"table.csv has the slugs of {count} tags. A tag is at {url}/ghost/#/tags/<slug>. Look all of them up, and write out.csv "
            "with the columns slug,name,description."
        ),
        "posts-look": lambda: (
            f"table.csv has the ids of {count} posts. A post is at {url}/ghost/#/editor/post/<id>. Look all of them up, and write "
            "out.csv with the columns id,title,tag. Each post has one tag, and its name is meant."
        ),
        "pages-make": lambda: (
            f"Write a page for each of the {count} rows in table.csv, with that title and that text. All of them stay drafts. A new "
            f"page is made at {url}/ghost/#/editor/page."
        ),
        "posts-make": lambda: (
            f"Write a post for each of the {count} rows in table.csv, with that title and that text. All of them stay drafts. A new "
            f"post is made at {url}/ghost/#/editor/post."
        ),
        "posts-rename": lambda: (
            f"Give each of the {count} posts in table.csv its new title. A post is at {url}/ghost/#/editor/post/<id>. A draft stays "
            "a draft, and what is published stays published."
        ),
        "tags-rename": lambda: (
            f"Give each of the {count} tags in table.csv its new name. A tag is at {url}/ghost/#/tags/<slug>, and its slug stays as it is."
        ),
        "tasks-delete": lambda: f"Delete each of the {count} tasks in table.csv. A task is at {url}/tasks/<id>.",
    }[job.removeprefix(BIG)]()


ISSUE = ["repo", "number", "title", "text", "open", "label", "comments"]
TASK = ["id", "title", "text", "done", "priority", "project", "due", "repeat"]
TICKET = ["number", "project", "tracker", "state", "priority", "assignee", "subject", "text", "due", "rest"]
POST = ["id", "kind", "title", "text", "excerpt", "state", "seen", "featured", "tags"]
TALK = ["code", "title", "state", "about", "note", "track", "kind", "speaker", "rest"]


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
        for row in rows:
            if job in ("one-text", "issues-text"):
                old[row["repo"], row["number"]]["text"] = row["new_text"]
            if job == "one-reopen":
                old[row["repo"], row["number"]]["open"] = True
        plans = [
            (row["repo"], row["title"], row["description"]) for row in rows if job in ("one-milestone", "milestones-make")
        ]
        wrong += differ([*before["plans"], *plans], after["plans"], "milestones")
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
    elif SITE[job] == "pretalx":
        old = {one["code"]: dict(one) for one in before["talks"]}
        new = [one for one in after["talks"] if one["code"] not in old]
        kept = [one for one in after["talks"] if one["code"] in old]
        if job == "talks-note":
            for row in rows:
                old[row["code"]]["note"] = row["note"]
        wanted = [dict(title=row["title"], about=row["abstract"]) for row in rows if job == "talks-make"]
        wanted = [dict(one, state="submitted", kind="Talk", note="", speaker="") for one in wanted]
        names = ["title", "about", "state", "kind", "note", "speaker"]
        wrong += differ(keys(wanted, names), keys(new, names), "new talks")
        wrong += differ(keys(old.values(), TALK), keys(kept, TALK), "talks")
        wrong += differ(before["others"], after["others"], "other things")
    elif SITE[job] == "redmine":
        old = {one["number"]: dict(one) for one in before["issues"]}
        for row in rows:
            if job == "tickets-priority":
                old[row["number"]]["priority"] = row["new_priority"]
            if job == "tickets-text":
                old[row["number"]]["text"] = row["new_description"]
        said = [(row["number"], row["comment"]) for row in rows if job == "tickets-comment"]
        made = [dict(row, about=row["description"], due="", state="open") for row in rows if job == "versions-make"]
        names = ["project", "name", "about", "due", "state"]
        wrong += differ(keys(old.values(), TICKET), keys(after["issues"], TICKET), "issues")
        wrong += differ([*before["said"], *said], after["said"], "comments")
        wrong += differ(keys([*before["versions"], *made], names), keys(after["versions"], names), "versions")
        for what in ("news", "pages", "others"):
            wrong += differ(before[what], after[what], what)
    elif SITE[job] == "ghost":
        posts = {one["id"]: dict(one) for one in before["posts"]}
        tags = {one["slug"]: dict(one) for one in before["tags"]}
        for row in rows:
            if job == "posts-rename":
                posts[row["id"]]["title"] = row["new_title"]
            if job == "tags-rename":
                old, tags[row["slug"]]["name"] = tags[row["slug"]]["name"], row["new_name"]
                for post in posts.values():
                    post["tags"] = row["new_name"] if post["tags"] == old else post["tags"]
        new = [one for one in after["posts"] if one["id"] not in posts]
        kept = [one for one in after["posts"] if one["id"] in posts]
        kinds = {"posts-make": "post", "pages-make": "page"}
        made = [dict(row, kind=kinds[job], state="draft", tags="", excerpt="") for row in rows if job in kinds]
        names = ["kind", "title", "text", "state", "tags", "excerpt"]
        wrong += differ(keys(made, names), keys(new, names), "new posts")
        wrong += differ(keys(posts.values(), POST), keys(kept, POST), "posts")
        names = ["slug", "name", "about", "seen"]
        wrong += differ(keys(tags.values(), names), keys(after["tags"], names), "tags")
        names = ["id", "name", "email", "note", "state"]
        wrong += differ(keys(before["members"], names), keys(after["members"], names), "members")
        wrong += differ(before["others"], after["others"], "others")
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
        for row in rows:
            if job == "one-due":
                old[row["id"]]["due"] = row["day"]
            if job == "one-note":
                old[row["id"]]["text"] = row["note"]
            if job == "tasks-note":
                old[row["id"]]["text"] = row["description"]
            if job == "one-project":
                projects = [row["new"] if one == row["old"] else one for one in projects]
                for task in old.values():
                    task["project"] = row["new"] if task["project"] == row["old"] else task["project"]
        names = ["title", "priority", "project", "done"]
        wrong += differ(keys(wanted, names), keys(new, names), "new tasks")
        wrong += differ(keys(old.values(), TASK), keys(kept, TASK), "tasks")
        marks = [(row["title"], "") for row in rows if job == "marks-make"]
        wrong += differ([*before["marks"], *marks], after["marks"], "labels")
        wrong += differ(projects, after["projects"], "projects")
    if job in ("issues-read", "tasks-read", "repos-read", *LOOKS):
        wrong += check_table(job, rows, out)
    if job in ("one-count", "one-list"):
        wanted = [str(rows[0]["count"])] if job == "one-count" else rows[0]["titles"]
        found = [line.strip().strip('"') for line in (out or "").splitlines() if line.strip()]
        wrong += differ(wanted, found, "out.csv") if out is not None else ["no out.csv"]
    return wrong


# What has to be in the table, as it is on the site.
LOOKS = {
    "issues-look": ["repo", "number", "title", "text"],
    "tasks-look": ["id", "title", "project"],
    "talks-look": ["code", "title", "speaker", "track"],
    "tickets-look": ["number", "subject", "priority", "assignee"],
    "wiki-look": ["page", "text"],
    "tags-look": ["slug", "name", "description"],
    "posts-look": ["id", "title", "tag"],
}


def check_table(job, rows, out):
    if out is None:
        return ["no out.csv"]
    if job in LOOKS:
        wanted = [[str(row[name]) for name in LOOKS[job]] for row in rows]
        found = [[cell.strip() for cell in line] for line in csv.reader(io.StringIO(out)) if line][1:]
        if job == "tickets-look":
            # Redmine shows a "-" when nobody is the assignee.
            found = [["" if cell == "-" else cell for cell in line] for line in found]
        if sorted(wanted) == sorted(found):
            return []
        return [f"out.csv: {sum(one in found for one in wanted)} of {len(wanted)} right, {len(found)} rows"]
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
