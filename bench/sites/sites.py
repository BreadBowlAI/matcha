"""Copies of five real web apps, each with a port of its own, and what is in them."""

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
REDMINE, RUBY, GEMS = (f"{HOME}/apps/{name}" for name in ("redmine", "ruby", "gems"))
GHOST, NODE = f"{HOME}/apps/ghost", f"{HOME}/apps/node"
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

    def run(self, command, env, at=None):
        log = open(f"{self.dir}/out.log", "a")
        self.process = subprocess.Popen(
            command, env=env, cwd=at, stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True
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


def lines(text):
    return (text or "").replace("\r\n", "\n").strip()


def counts(db, kept):
    """How many there are of everything else. What people look at is written down too, and that is fine."""
    tables = [name for (name,) in db.execute("select name from sqlite_master where type = 'table' order by name")]
    return [(name, db.execute(f'select count(*) from "{name}"').fetchone()[0]) for name in tables if name not in kept]


class Redmine(Site):
    NAME, PING, LOGIN = "Redmine", "/login", "/login"

    def start(self):
        self.env = self.env_for(self.dir)
        how = ["-e", "production", "-b", f"tcp://127.0.0.1:{self.port}", "-w", "4", "-t", "3:3", "--dir", REDMINE]
        self.run([f"{RUBY}/bin/bundle", "exec", "puma", *how], self.env)

    @staticmethod
    def env_for(folder):
        return {
            "PATH": f"{RUBY}/bin:/usr/bin:/bin",
            "HOME": folder,
            "RAILS_ENV": "production",
            "RAILS_LOG_TO_STDOUT": "1",
            "REDMINE_DB": f"{folder}/redmine.sqlite3",
            "BUNDLE_GEMFILE": f"{REDMINE}/Gemfile",
            "BUNDLE_PATH": GEMS,
            "BUNDLE_WITHOUT": "development:test:minimagick",
        }

    def state(self):
        db = self.database("redmine.sqlite3")
        names = {
            table: dict(db.execute(f"select id, {name} from {table}"))
            for table, name in [
                ("projects", "identifier"),
                ("trackers", "name"),
                ("issue_statuses", "name"),
                ("enumerations", "name"),
                ("users", "firstname || ' ' || lastname"),
            ]
        }
        rows = db.execute(
            "select id, project_id, tracker_id, status_id, priority_id, assigned_to_id, subject, description, due_date,"
            " start_date, done_ratio, estimated_hours, category_id, fixed_version_id, parent_id, is_private from issues"
        )
        issues = [
            dict(
                number=key,
                project=names["projects"][project],
                tracker=names["trackers"][tracker],
                state=names["issue_statuses"][state],
                priority=names["enumerations"][priority],
                assignee=names["users"].get(whose, ""),
                subject=subject,
                text=lines(text),
                due=due or "",
                rest=str(rest),
            )
            for key, project, tracker, state, priority, whose, subject, text, due, *rest in rows
        ]
        said = [
            (number, lines(text))
            for number, text in db.execute(
                "select journalized_id, notes from journals where journalized_type = 'Issue' and trim(coalesce(notes, '')) != ''"
            )
        ]
        versions = [
            dict(id=key, project=names["projects"][project], name=name, about=lines(about), due=due or "", state=state)
            for key, project, name, about, due, state in db.execute(
                "select id, project_id, name, description, effective_date, status from versions"
            )
        ]
        news = [
            (names["projects"][project], title, lines(text))
            for project, title, text in db.execute("select project_id, title, description from news")
        ]
        pages = [
            (names["projects"][project], title, lines(text))
            for project, title, text in db.execute(
                "select w.project_id, p.title, c.text from wiki_pages p join wikis w on w.id = p.wiki_id"
                " join wiki_contents c on c.page_id = p.id"
            )
        ]
        kept = ["issues", "journals", "journal_details", "versions", "news", "wiki_pages", "wiki_contents"]
        kept += ["wiki_content_versions", "watchers", "tokens", "user_preferences", "sqlite_sequence"]
        others = counts(db, kept)
        db.close()
        return dict(issues=issues, said=said, versions=versions, news=news, pages=pages, others=others)


class Ghost(Site):
    NAME, PING, LOGIN = "Ghost", "/ghost/api/admin/site/", "/ghost/#/signin"

    def start(self):
        settings = {
            "url": self.url,
            "server__host": "127.0.0.1",
            "server__port": self.port,
            "paths__contentPath": f"{self.dir}/content",
            "database__client": "better-sqlite3",
            "database__connection__filename": f"{self.dir}/ghost.db",
            "useMinFiles": "true",
            "logging__level": "error",
            # Nothing leaves this computer, and there is no mail here to get a code with.
            "updateCheck__enabled": "false",
            "privacy__useTinfoil": "true",
            "security__staffDeviceVerification": "false",
            "sendWelcomeEmail": "false",
        }
        env = {name: str(value) for name, value in settings.items()}
        env.update(NODE_ENV="development", PATH=f"{NODE}/bin:/usr/bin:/bin", HOME=self.dir)
        self.run([f"{NODE}/bin/node", "index.js"], env, GHOST)
        # Until it is ready it says that it will be right back.
        for _ in range(600):
            try:
                with urllib.request.urlopen(self.url + self.PING, timeout=5):
                    return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError(f"It did not start. See {self.dir}/out.log")

    def state(self):
        db = self.database("ghost.db")
        members = [
            dict(id=key, name=name or "", email=email, note=lines(note), state=state)
            for key, name, email, note, state in db.execute("select id, name, email, note, status from members")
        ]
        tags = [
            dict(slug=slug, name=name, about=lines(about), seen=seen)
            for slug, name, about, seen in db.execute("select slug, name, description, visibility from tags")
        ]
        has = {}
        for post, name in db.execute(
            "select pt.post_id, t.name from posts_tags pt join tags t on t.id = pt.tag_id order by pt.sort_order"
        ):
            has.setdefault(post, []).append(name)
        posts = [
            dict(
                id=key,
                kind=kind,
                title=title,
                text=lines(text),
                excerpt=lines(excerpt),
                state=state,
                seen=seen,
                featured=featured,
                tags=", ".join(has.get(key, [])),
            )
            for key, kind, title, text, excerpt, state, seen, featured in db.execute(
                "select id, type, title, plaintext, custom_excerpt, status, visibility, featured from posts"
            )
        ]
        kept = ["members", "tags", "posts", "posts_tags", "posts_authors", "posts_meta", "actions", "sessions", "brute"]
        kept += [
            "post_revisions",
            "milestones",
            "mobiledoc_revisions",
            "jobs",
            "outbox",
            "migrations_lock",
            "sqlite_sequence",
        ]
        others = [(name, count) for name, count in counts(db, kept) if not name.startswith("members_")]
        db.close()
        return dict(members=members, tags=tags, posts=posts, others=others)
