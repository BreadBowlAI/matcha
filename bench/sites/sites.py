"""Copies of three real web apps, each with a port of its own, and what is in them."""

import datetime
import html
import json
import os
import re
import shutil
import signal
import sqlite3
import subprocess
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
# Everything that is downloaded, made or run stays in this one folder.
HOME = os.path.realpath(os.environ.get("MATCHA_BENCH", os.path.expanduser("~/.cache/matcha-bench")))
GITEA = f"{HOME}/apps/gitea"
VIKUNJA = f"{HOME}/apps/vikunja"
PRETALX = f"{HOME}/apps/pretalx"
# A test account on this computer, and nowhere else.
USER, PASSWORD = "ada", "tea-and-toast-42"


def ask(url, method="GET", body=None, token=None, scheme="token"):
    headers = {"content-type": "application/json"}
    if token:
        headers["authorization"] = f"{scheme} {token}"
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, method=method, data=data, headers=headers)
    with urllib.request.urlopen(request, timeout=60) as answer:
        text = answer.read()
        return json.loads(text) if text else None


def words(text):
    """What people see of it. A page sends HTML, and a program may send plain text."""
    return html.unescape(re.sub(r"<[^>]*>", "", text or "")).strip()


def here(moment):
    """The day that people at this computer see for it."""
    if not moment:
        return None
    then = datetime.datetime.fromisoformat(moment.replace("Z", "+00:00"))
    return (then if then.tzinfo else then.replace(tzinfo=datetime.UTC)).astimezone().date().isoformat()


class Site:
    def __init__(self, folder, port, template=None):
        self.dir, self.port, self.url = folder, port, f"http://127.0.0.1:{port}"
        if template:
            shutil.rmtree(folder, ignore_errors=True)
            shutil.copytree(template, folder)
        self.start()

    def run(self, command, env):
        log = open(f"{self.dir}/out.log", "a")
        self.process = subprocess.Popen(
            command, env=env, stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True
        )
        for _ in range(200):
            try:
                urllib.request.urlopen(self.url + self.PING, timeout=5)
                return
            except urllib.error.HTTPError:
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError(f"It did not start. See {self.dir}/out.log")

    def stop(self):
        try:
            os.killpg(self.process.pid, signal.SIGTERM)
            self.process.wait(15)
        except (ProcessLookupError, subprocess.TimeoutExpired):
            try:
                os.killpg(self.process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

    def database(self, path):
        return sqlite3.connect(f"file:{self.dir}/{path}?mode=ro", uri=True, timeout=30)


class Gitea(Site):
    NAME, PING, LOGIN = "Gitea", "/api/healthz", "/user/login"

    def start(self):
        # Its folder and its port are in its settings.
        ini = f"{self.dir}/custom/conf/app.ini"
        text = open(ini).read()
        was = dict(line.split("=", 1) for line in text.splitlines() if "=" in line)
        was = {name.strip(): value.strip() for name, value in was.items()}
        text = text.replace(was["WORK_PATH"], self.dir).replace(was["HTTP_PORT"], str(self.port))
        open(ini, "w").write(text)
        self.run([GITEA, "web"], self.env(self.dir))

    @staticmethod
    def env(folder):
        os.makedirs(f"{folder}/home", exist_ok=True)
        return {
            "PATH": os.environ["PATH"],
            "HOME": f"{folder}/home",
            "USER": os.environ.get("USER", "matcha"),
            "GITEA_WORK_DIR": folder,
            "GITEA_CUSTOM": f"{folder}/custom",
        }

    def state(self):
        """All that a job could change, straight from its database."""
        db = self.database("data/gitea.db")
        names = dict(db.execute("select id, name from label"))
        labels = {}
        for issue, label in db.execute("select issue_id, label_id from issue_label"):
            labels.setdefault(issue, []).append(names[label])
        repos = dict(db.execute("select name, description from repository where owner_name='northwind'"))
        rows = db.execute(
            'select i.id, r.name, i."index", i.name, i.content, i.is_closed, i.num_comments'
            " from issue i join repository r on r.id = i.repo_id"
        )
        issues = [
            dict(
                repo=repo,
                number=number,
                title=title,
                text=(text or "").replace("\r\n", "\n"),
                open=not closed,
                label=",".join(sorted(labels.get(key, []))),
                comments=comments,
            )
            for key, repo, number, title, text, closed, comments in rows
        ]
        comments = db.execute(
            'select r.name, i."index", c.content from comment c join issue i on i.id = c.issue_id'
            " join repository r on r.id = i.repo_id where c.type = 0"
        )
        said = [(repo, number, (text or "").replace("\r\n", "\n")) for repo, number, text in comments]
        others = db.execute("select count(*) from repository where owner_name != 'northwind'").fetchone()[0]
        labels = db.execute(
            "select r.name, l.name, coalesce(l.description, '') from label l left join repository r on r.id = l.repo_id"
        ).fetchall()
        plans = db.execute(
            "select r.name, m.name, replace(coalesce(m.content, ''), char(13), '') from milestone m"
            " join repository r on r.id = m.repo_id"
        ).fetchall()
        db.close()
        return dict(repos=repos, issues=issues, said=said, others=others, labels=labels, plans=plans)


class Vikunja(Site):
    NAME, PING, LOGIN = "Vikunja", "/api/v1/info", "/login"
    token = None

    def start(self):
        settings = {
            "SERVICE_INTERFACE": f"127.0.0.1:{self.port}",
            "SERVICE_PUBLICURL": f"{self.url}/",
            "SERVICE_SECRET": "only-for-a-test-on-this-computer",
            "SERVICE_ROOTPATH": self.dir,
            "DATABASE_TYPE": "sqlite",
            "DATABASE_PATH": f"{self.dir}/v.db",
            "FILES_BASEPATH": f"{self.dir}/files",
            "LOG_LEVEL": "ERROR",
            "MAILER_ENABLED": "false",
        }
        env = {f"VIKUNJA_{name}": value for name, value in settings.items()}
        self.run([VIKUNJA, "web"], {"PATH": os.environ["PATH"], "HOME": self.dir, **env})

    def api(self, method, path, body=None):
        if not self.token:
            login = {"username": USER, "password": PASSWORD, "long_token": True}
            self.token = ask(f"{self.url}/api/v1/login", "POST", login)["token"]
        return ask(f"{self.url}/api/v1{path}", method, body, self.token, "Bearer")

    def state(self):
        db = self.database("v.db")
        projects = dict(db.execute("select id, title from projects"))
        # A task in the trash is still in there.
        rows = db.execute(
            "select id, title, description, done, priority, project_id, due_date, repeat_after from tasks where deleted_at is null"
        )
        tasks = [
            dict(
                id=key,
                title=title,
                text=words(text),
                done=bool(done),
                priority=priority or 0,
                project=projects.get(project),
                due=here(due),
                repeat=repeat,
            )
            for key, title, text, done, priority, project, due, repeat in rows
        ]
        said = [(task, words(text)) for task, text in db.execute("select task_id, comment from task_comments")]
        marks = [(title, text or "") for title, text in db.execute("select title, description from labels")]
        db.close()
        return dict(projects=sorted(projects.values()), tasks=tasks, said=said, marks=marks)


class Pretalx(Site):
    NAME, PING, LOGIN = "pretalx", "/orga/login/", "/orga/login/"

    def start(self):
        settings = {
            "DATA_DIR": self.dir,
            "FILESYSTEM_STATIC": f"{PRETALX}/static",
            "SITE_URL": self.url,
            "HTTPS": "False",
            "DEBUG": "False",
            "NO_INITIAL_LOG": "1",
        }
        self.env = {f"PRETALX_{name}": value for name, value in settings.items()}
        self.env.update(DJANGO_SETTINGS_MODULE="pretalx_here", PYTHONPATH=HERE, HOME=self.dir, PATH=os.environ["PATH"])
        how = [
            "--interface",
            "wsgi",
            "--host",
            "127.0.0.1",
            "--port",
            str(self.port),
            "--workers",
            "6",
            "--blocking-threads",
            "2",
        ]
        self.run([f"{PRETALX}/bin/granian", *how, "--no-log", "pretalx.wsgi:application"], self.env)

    def state(self):
        db = self.database("db.sqlite3")
        speakers = {}
        rows = "select r.submission_id, p.name from submission_speakerrole r join person_speakerprofile p on p.id = r.speaker_id"
        for talk, name in db.execute(rows):
            speakers.setdefault(talk, []).append(name)
        tracks = dict(db.execute("select id, name from submission_track"))
        kinds = dict(db.execute("select id, name from submission_submissiontype"))
        names = "code title state abstract internal_notes description notes".split()
        rest = "duration is_featured slot_count pending_state do_not_record".split()
        rows = f"select id, track_id, submission_type_id, {', '.join(names + rest)} from submission_submission"
        talks = []
        for key, track, kind, *row in db.execute(rows):
            code, title, state, about, note, *more = [(one or "").replace("\r", "") for one in row[: len(names)]]
            talk = dict(code=code, title=title, state=state, about=about, note=note, rest=str([*more, *row[len(names) :]]))
            talks.append(
                {**talk, "track": tracks.get(track), "kind": kinds[kind], "speaker": ", ".join(speakers.get(key, []))}
            )
        # Each talk has a place for its time, and what people do is written down. That is fine.
        kept = "submission_submission schedule_talkslot django_session sqlite_sequence common_activitylog".split()
        kept += ["person_usereventpreferences"]
        tables = [name for (name,) in db.execute("select name from sqlite_master where type = 'table' order by name")]
        tables = [name for name in tables if name not in kept]
        others = [(name, db.execute(f'select count(*) from "{name}"').fetchone()[0]) for name in tables]
        db.close()
        return dict(talks=talks, others=others)
