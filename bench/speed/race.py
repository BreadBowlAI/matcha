"""Pure speed: the same table in four ways, without any AI.

    race.py <tries> <rows, at most 279 to read> [results file] [jobs: file,read,tick] [ways]

- file: file an issue for each row (Gitea)
- read: look up the title and the state of an issue for each row (Gitea)
- tick: mark the task of each row as done (Vikunja)

The ways:

- pages-1: a Playwright script that goes through the pages of the site, one after the other
- pages-4: the same with four pages at once
- matcha:  `matcha run <site> job --each rows.csv`, the whole command, after it saw the form or the page once
- one:     `matcha do <site> <steps> --each rows.csv`, the whole command. Nobody did or kept anything before it
- alone:   the bare requests, six at once. This is how fast the site itself is, so nobody can be much faster

Each try gets a fresh copy of the site and another table. In the end the site's own data is compared with the table.
With FILM=1 it also notes when each issue was there, or each task was done, for a film of the race.
"""

import csv
import json
import os
import random
import shutil
import statistics
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [f"{HERE}/../sites", f"{HERE}/../office"]
import jobs

from sites import HOME, PASSWORD, USER, Gitea, Vikunja

WAYS = ["pages-1", "pages-4", "matcha", "alone"]
MATCHAS = ["matcha", "one"]
CHROMIUM = os.environ.get("CHROMIUM", os.path.expanduser("~/.cache/matcha/chromium-1260/chrome-linux64/chrome"))
FOLDER = f"{HOME}/race"
# Sockets need a short path.
SHORT = f"/run/user/{os.getuid()}/bench-race"
MATCHA = f"{HERE}/../tools/matcha/matcha"
FILM = os.environ.get("FILM") == "1"


def sh(command, env=None):
    how = dict(cwd=FOLDER, env={**os.environ, "CHROMIUM": CHROMIUM, **(env or {})}, capture_output=True, text=True)
    done = subprocess.run(command, **how, timeout=600, stdin=subprocess.DEVNULL)
    if done.returncode:
        raise RuntimeError(f"{command[:4]}: {done.stdout[-600:]} {done.stderr[-600:]}")
    return done.stdout


def site_for(job, port):
    kind = Vikunja if job == "tick" else Gitea
    return kind(f"{FOLDER}/site", port, f"{HOME}/templates/{kind.__name__.lower()}")


def table_for(job, count, nth, state):
    if job == "tick":
        return ["id"], [task for task in state["tasks"] if task["title"].startswith("Race ")][:count]
    if job == "read":
        return ["repo", "number"], random.Random(f"race/{nth}").sample(state["issues"], count)
    rows = []
    while len(rows) < count:
        rows += jobs.make("issues-file", 1, f"race-{nth}-{len(rows)}", state)[1]
    return ["repo", "title", "text"], rows[:count]


class Film:
    """Looks into the site's data all the time, and notes when there was one more."""

    LOOKS = {
        "file": ("data/gitea.db", "select count(*) from issue"),
        "tick": ("v.db", "select count(*) from tasks where done"),
    }

    def __init__(self, site, job):
        self.site, self.seen, self.on = site, [], FILM
        self.file, self.question = self.LOOKS[job]
        self.before, self.started = self.count(), time.perf_counter()
        self.thread = threading.Thread(target=self.look)
        self.thread.start()

    def count(self):
        db = self.site.database(self.file)
        many = db.execute(self.question).fetchone()[0]
        db.close()
        return many

    def look(self):
        while self.on:
            many, now = self.count() - self.before, round((time.perf_counter() - self.started) * 1000)
            self.seen += [now] * (many - len(self.seen))
            time.sleep(0.01)

    def stop(self):
        self.on = False
        self.thread.join()
        return self.seen


class Matcha:
    def __init__(self, site):
        for name in ("tmp", "run", "m"):
            os.makedirs(f"{SHORT}/{name}", mode=0o700, exist_ok=True)
        package = os.environ.get("MATCHA_PACKAGE", f"{HOME}/matcha/package")
        self.site = site
        self.env = {"JOB_HOME": SHORT, "JOB_ID": "race", "JOB_LOG": "", "MATCHA_BENCH": HOME, "MATCHA_PACKAGE": package}

    def __call__(self, *words):
        return sh([MATCHA, *words], self.env)

    def sign_in(self):
        name, seen = (
            ("Username or Email Address", USER) if self.site.NAME == "Gitea" else ("Username or email address", "Shop")
        )
        words = [f"{name}={USER}", f"Password={PASSWORD}", "key:Enter", f"see:{seen}"]
        self("do", self.site.url + self.site.LOGIN, *words)
        self("close", "t1")

    def tab(self):
        first = [line.split()[0] for line in self("status").splitlines() if line.strip()]
        return [word for word in first if word[0] == "t" and word[1:].isdigit()][-1]

    def learn(self, job, rows, state):
        """It does the job once on the page, and keeps that. This is a part of the price, so it is measured too."""
        started = time.perf_counter()
        if job == "file":
            words = ["Title=Learn this", "Leave a comment=Once", "Create Issue", "see:Learn this"]
            self("do", f"{self.site.url}/northwind/storefront/issues/new", *words)
            self("keep", self.tab(), "job", "repo=storefront", "title=Learn this", "text=Once")
        elif job == "tick":
            one = next(task for task in state["tasks"] if not task["done"] and task not in rows)
            self("do", f"{self.site.url}/tasks/{one['id']}", "Mark task done!", "see:Mark as undone")
            self("keep", self.tab(), "job", f"id={one['id']}")
        else:
            one = next(issue for issue in state["issues"] if issue not in rows)
            self("open", f"{self.site.url}/northwind/{one['repo']}/issues/{one['number']}")
            wants = ["--want", f"title={one['title']}", "--want", f"state={'Open' if one['open'] else 'Closed'}"]
            self("keep", self.tab(), "job", f"repo={one['repo']}", f"number={one['number']}", *wants)
        return round((time.perf_counter() - started) * 1000)

    def at_once(self, job):
        """All of it in one command: it sees the first rows on the page, and does the others like them."""
        at = self.site.url.removeprefix("http://")
        words = {
            "file": [
                "northwind/{repo}/issues/new",
                "Title={title}",
                "Leave a comment={text}",
                "Create Issue",
                "see:{title}",
            ],
            "tick": ["tasks/{id}", "Mark task done!", "see:Mark as undone"],
        }[job]
        return self("do", f"{at}/{words[0]}", *words[1:], "--each", "rows.csv")

    def stop(self):
        subprocess.run([MATCHA, "stop"], env={**os.environ, **self.env}, capture_output=True, timeout=60)
        shutil.rmtree(SHORT, ignore_errors=True)


def one_try(way, job, count, port, nth):
    shutil.rmtree(FOLDER, ignore_errors=True)
    os.makedirs(FOLDER)
    site = site_for(job, port)
    matcha = Matcha(site) if way in MATCHAS else None
    more = {}
    try:
        if job == "tick":
            # The site comes with 180 tasks. Matcha learns with one of those, never with one of the table.
            for at in range(count):
                site.api("PUT", "/projects/2/tasks", {"title": f"Race {nth} number {at}"})
        state = site.state()
        names, rows = table_for(job, count, nth, state)
        json.dump(rows, open(f"{FOLDER}/rows.json", "w"))
        open(f"{FOLDER}/rows.csv", "w").write(jobs.table(names, rows))
        if matcha:
            matcha.sign_in()
            if way == "matcha":
                more["learned_ms"] = matcha.learn(job, rows, state)
                state = site.state()
        else:
            sh(["node", f"{HERE}/../sites/sign-in.mjs", site.url, site.NAME.lower(), "state.json"])
        film = Film(site, job) if FILM and job in Film.LOOKS else None
        if way == "one":
            started = time.perf_counter()
            said = matcha.at_once(job)
            ms = round((time.perf_counter() - started) * 1000)
            more["said"] = [line for line in said.split("--- from the website")[0].splitlines() if line.strip()]
        elif matcha:
            words = ["--to", "out.csv"] if job == "read" else []
            started = time.perf_counter()
            matcha("run", site.url.removeprefix("http://"), "job", "--each", "rows.csv", *words)
            ms = round((time.perf_counter() - started) * 1000)
        elif way == "alone":
            ms = int(sh(["node", f"{HERE}/alone.mjs", site.url, "state.json", job, "rows.json", "6"]))
        else:
            words = [job, "rows.json", way.removeprefix("pages-"), "answers.json"]
            ms = int(sh(["node", f"{HERE}/pages.mjs", site.url, "state.json", *words]))
        if film:
            more["seen_ms"] = film.stop()
        # Nothing on the site may be different, but for what the job asks for.
        name, its = {"file": ("issues-file", rows), "read": ("issues-close", []), "tick": ("tasks-done", rows)}[job]
        wrong = jobs.check(name, its, state, site.state(), None)
        if job == "read" and way != "alone":
            found = list(csv.DictReader(open(f"{FOLDER}/out.csv"))) if matcha else json.load(open(f"{FOLDER}/answers.json"))
            wanted = [(row["repo"], str(row["number"]), row["title"], "Open" if row["open"] else "Closed") for row in rows]
            found = [(row["repo"], str(row["number"]), row["title"], row["state"]) for row in found]
            if wanted != found:
                wrong.append(f"read wrong: {sum(a != b for a, b in zip(wanted, found, strict=False))}, rows: {len(found)}")
        return dict(way=way, job=job, rows=count, ms=ms, wrong=wrong, load=round(os.getloadavg()[0], 1), **more)
    finally:
        if matcha:
            matcha.stop()
        site.stop()


if __name__ == "__main__":
    tries, count = int(sys.argv[1]), int(sys.argv[2])
    out = sys.argv[3] if len(sys.argv) > 3 else f"{HOME}/race.jsonl"
    some = sys.argv[4].split(",") if len(sys.argv) > 4 else ["file", "read"]
    ways = sys.argv[5].split(",") if len(sys.argv) > 5 else WAYS
    todo = [(way, job, nth) for nth in range(tries) for job in some for way in ways]
    random.Random("race").shuffle(todo)
    done = []
    for port, (way, job, nth) in enumerate(todo, 9100):
        one = one_try(way, job, count, port, nth)
        done.append(one)
        open(out, "a").write(json.dumps(one) + "\n")
        print({name: value for name, value in one.items() if name != "seen_ms"}, flush=True)
    print()
    for job in some:
        for way in ways:
            its = [one for one in done if one["way"] == way and one["job"] == job]
            ms, right = [one["ms"] for one in its], sum(not one["wrong"] for one in its)
            print(
                f"{job} {way:8} median {statistics.median(ms):7.0f} ms ({min(ms)} to {max(ms)}), right {right} of {len(its)}"
            )
