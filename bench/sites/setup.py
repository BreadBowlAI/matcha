"""Gets the web apps, the pages of MiniWoB++ and the other tools, and fills the copies that every job starts from.

    setup.py [big: only make the bigger copies, from the ones that are there | pretalx: only the third app
              | redmine, ghost: only that one. These two need a Ruby and a Node of their own, see below]

Only for Linux on x64.

Everything goes in one folder: $MATCHA_BENCH, or ~/.cache/matcha-bench.
"""

import base64
import hashlib
import os
import random
import shutil
import subprocess
import sys
import urllib.request
import zipfile

from sites import (
    GHOST,
    GITEA,
    HERE,
    HOME,
    NODE,
    PASSWORD,
    PRETALX,
    REDMINE,
    RUBY,
    USER,
    VIKUNJA,
    Ghost,
    Gitea,
    Pretalx,
    Redmine,
    Vikunja,
    ask,
)

TEMPLATES = f"{HOME}/templates"
DOWNLOADS = {
    GITEA: (
        "https://dl.gitea.com/gitea/29.0.0/gitea-29.0.0-linux-amd64",
        "b06f598f712f598d0939f25eeb2899a94b301a304f3371ee2b1d842948493503",
    ),
    f"{HOME}/apps/vikunja.zip": (
        "https://dl.vikunja.io/vikunja/v2.9.1/vikunja-v2.9.1-linux-amd64-full.zip",
        "9c937b7dc63fcf2edecd1ca5ef95cfa70655580e98228205e16c17f9f4019186",
    ),
    f"{HOME}/apps/miniwob.zip": (
        "https://files.pythonhosted.org/packages/fc/a1/a34e0cc33dcba9de00001695979d2b9e3cc2de03bacdf010f045fb084afe/"
        "miniwob-1.1.0-py3-none-any.whl",
        "297006e84219d56ad037e843527ed773a4a82509dc43b6031ec4a3ad3e3e61d9",
    ),
}
TOOLS = ["@playwright/cli@0.1.27", "@playwright/mcp@0.0.88", "agent-browser@0.45.1", "chrome-devtools-mcp@1.17.0"]
BROWSER_USE = "browser-use==1.0.12"
REDMINE_PACK = (
    "https://www.redmine.org/releases/redmine-7.0.4.tar.gz",
    "0dbe5ecee80f68df2719e4c46f8cc956000c158ef609e56cde408eddeee533a5",
)
GHOST_PACK = (
    "https://registry.npmjs.org/ghost/-/ghost-6.85.2.tgz",
    "0189df05f554a97343bcf8f5076facd5dd289d428772c7b0ca9eb56a2eb76b9d",
)

APP_INI = """APP_NAME = Gitea
RUN_MODE = prod
WORK_PATH = {folder}

[server]
HTTP_ADDR = 127.0.0.1
HTTP_PORT = 4821
OFFLINE_MODE = true
DISABLE_SSH = true

[database]
DB_TYPE = sqlite3

[security]
INSTALL_LOCK = true
SECRET_KEY = {secret}
INTERNAL_TOKEN = {token}

[service]
DISABLE_REGISTRATION = true

[cron.update_checker]
ENABLED = false

[log]
LEVEL = Warn
MODE = file

[actions]
ENABLED = false

[oauth2]
JWT_SECRET = {jwt}
"""


def get():
    os.makedirs(f"{HOME}/apps", exist_ok=True)
    for path, (url, wanted) in DOWNLOADS.items():
        if not os.path.exists(path):
            print("Getting", url)
            urllib.request.urlretrieve(url, f"{path}.new")
            found = hashlib.sha256(open(f"{path}.new", "rb").read()).hexdigest()
            if found != wanted:
                raise SystemExit(f"{url} is not what it was: {found}")
            os.rename(f"{path}.new", path)
    with zipfile.ZipFile(f"{HOME}/apps/vikunja.zip") as pack:
        [name] = [one for one in pack.namelist() if one.endswith("linux-amd64")]
        with pack.open(name) as source, open(VIKUNJA, "wb") as target:
            shutil.copyfileobj(source, target)
    for path in (GITEA, VIKUNJA):
        os.chmod(path, 0o755)
    with zipfile.ZipFile(f"{HOME}/apps/miniwob.zip") as pack:
        pack.extractall(HOME, [one for one in pack.namelist() if one.startswith("miniwob/html/")])
    os.makedirs(f"{HOME}/tools", exist_ok=True)
    subprocess.run(["npm", "install", "--prefix", f"{HOME}/tools", *TOOLS], check=True)
    subprocess.run([sys.executable, "-m", "venv", f"{HOME}/tools/bu"], check=True)
    subprocess.run([f"{HOME}/tools/bu/bin/pip", "install", "--quiet", BROWSER_USE], check=True)


def fill_gitea():
    folder = f"{TEMPLATES}/gitea"
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(f"{folder}/custom/conf")
    env = Gitea.env(folder)

    def run(*words):
        done = subprocess.run([GITEA, *words], env=env, check=True, capture_output=True, text=True)
        return done.stdout.strip()

    made = {
        "secret": run("generate", "secret", "SECRET_KEY"),
        "token": run("generate", "secret", "INTERNAL_TOKEN"),
        "jwt": run("generate", "secret", "JWT_SECRET"),
    }
    open(f"{folder}/custom/conf/app.ini", "w").write(APP_INI.format(folder=folder, **made))
    run("migrate")
    account = ["--username", USER, "--password", PASSWORD, "--email", "ada@example.com"]
    run("admin", "user", "create", *account, "--admin", "--must-change-password=false")
    made = run("admin", "user", "generate-access-token", *account[:2], "--token-name", "test", "--scopes", "all", "--raw")
    site = Gitea(folder, 4821)
    env = {**os.environ, "GITEA": site.url, "GITEA_TOKEN": made.split()[-1]}
    subprocess.run(["node", f"{HERE}/fill-gitea.mjs"], check=True, env=env)
    state = site.state()
    site.stop()
    print("Gitea:", len(state["repos"]), "repositories,", len(state["issues"]), "issues")


def fill_vikunja():
    folder = f"{TEMPLATES}/vikunja"
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(f"{folder}/files")
    site = Vikunja(folder, 4820)
    account = {"username": USER, "email": "ada@example.com", "password": PASSWORD}
    ask(f"{site.url}/api/v1/register", "POST", account)
    draw = random.Random(20261231)
    verbs = [
        "Order",
        "Call about",
        "Clean",
        "Check",
        "Pack",
        "Count",
        "Repair",
        "Photograph",
        "Send back",
        "Label",
        "Plan",
        "Pay for",
    ]
    things = [
        "the blue mugs",
        "the tea from Assam",
        "the front window",
        "shelf 12",
        "the card reader",
        "the van",
        "the gift boxes",
        "the heater",
        "the price tags",
        "the spring sale",
        "the old kettle",
        "the fire alarm",
        "the invoice from Lund",
        "the paper bags",
        "the scales",
    ]
    for project, count in [("Shop", 100), ("Warehouse", 50), ("Office", 30)]:
        key = site.api("PUT", "/projects", {"title": project})["id"]
        for _ in range(count):
            task = {
                "title": f"{draw.choice(verbs)} {draw.choice(things)}",
                "priority": draw.choice([0, 0, 1, 2, 3, 4, 5]),
            }
            task = site.api("PUT", f"/projects/{key}/tasks", task)
            if draw.random() < 0.25:
                site.api("POST", f"/tasks/{task['id']}", {**task, "done": True})
    state = site.state()
    site.stop()
    print("Vikunja:", len(state["tasks"]), "tasks,", sum(one["done"] for one in state["tasks"]), "of them done")


def fill_big(more=1200):
    """The same two sites with that many more open issues and open tasks, for the jobs with a big table."""
    draw = random.Random(20261231)
    what = ["Dust on", "New label for", "Wrong size of", "Lost", "Two left of", "Asked about"]
    things = ["the shelf", "a teapot", "the counter", "the lamp", "a crate", "the stairs", "the blinds", "a stool"]
    names = [f"{draw.choice(what)} {draw.choice(things)}, no. {at}" for at in range(1, more + 1)]

    site = Gitea(f"{TEMPLATES}/gitea-big", 4821, f"{TEMPLATES}/gitea")
    login = base64.b64encode(f"{USER}:{PASSWORD}".encode()).decode()
    repos = sorted(site.state()["repos"])
    for name in names:
        where = f"{site.url}/api/v1/repos/northwind/{draw.choice(repos)}/issues"
        ask(where, "POST", {"title": name, "body": f"Seen in week {draw.randint(1, 52)}."}, login, "Basic")
    print("Gitea, big:", len(site.state()["issues"]), "issues")
    site.stop()

    site = Vikunja(f"{TEMPLATES}/vikunja-big", 4820, f"{TEMPLATES}/vikunja")
    for name in names:
        site.api("PUT", "/projects/2/tasks", {"title": name, "priority": draw.choice([0, 0, 1, 2, 3, 4, 5])})
    print("Vikunja, big:", len(site.state()["tasks"]), "tasks")
    site.stop()


def fill_pretalx():
    """The third app: a conference with 1,300 talks. It comes from PyPI, and one thing that it needs is only there as source."""
    python, folder = f"{PRETALX}/bin/python", f"{TEMPLATES}/pretalx-big"
    if not os.path.exists(f"{PRETALX}/bin/granian"):
        subprocess.run([sys.executable, "-m", "venv", PRETALX], check=True)
        ready = ["--only-binary", ":all:", "--no-binary", "drf-flex-fields"]
        subprocess.run([python, "-m", "pip", "install", *ready, "pretalx==2026.2.1", "granian==3.0.0"], check=True)
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    site = Pretalx.__new__(Pretalx)
    site.dir, site.port, site.url, site.run = folder, 4822, "http://127.0.0.1:4822", lambda *_: None
    site.start()
    for words in (["-m", "pretalx", "migrate"], ["-m", "pretalx", "rebuild", "--silent"], [f"{HERE}/fill-pretalx.py"]):
        subprocess.run([python, *words], check=True, env=site.env, cwd=folder, stdout=subprocess.DEVNULL)
    print("pretalx:", len(site.state()["talks"]), "talks")


def unpack(url, wanted, folder):
    """Gets it, looks if it is what it was, and puts what is in it in that folder."""
    pack = f"{HOME}/apps/{url.split('/')[-1]}"
    if not os.path.exists(pack):
        urllib.request.urlretrieve(url, pack)
    found = hashlib.sha256(open(pack, "rb").read()).hexdigest()
    if found != wanted:
        raise SystemExit(f"{url} is not what it was: {found}")
    os.makedirs(folder)
    subprocess.run(["tar", "xzf", pack, "-C", folder, "--strip-components=1"], check=True)


def fill_redmine():
    """
    It needs a Ruby of its own:

        conda create -p $MATCHA_BENCH/apps/ruby -c conda-forge ruby=3.4 gcc_linux-64 gxx_linux-64 yaml make
    """
    if not os.path.exists(REDMINE):
        unpack(*REDMINE_PACK, REDMINE)
        open(f"{REDMINE}/config/database.yml", "w").write(
            "production:\n  adapter: sqlite3\n  database: <%= ENV['REDMINE_DB'] %>\n  timeout: 20000\n"
        )
        open(f"{REDMINE}/Gemfile.local", "w").write('gem "puma", group: :server\n')
        open(f"{REDMINE}/config/additional_environment.rb", "w").write("config.cache_store = :memory_store\n")
    folder = f"{TEMPLATES}/redmine"
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    env, bundle = Redmine.env_for(folder), f"{RUBY}/bin/bundle"
    rake = ["exec", "rake"]
    for words in (
        ["install"],
        [*rake, "generate_secret_token"],
        [*rake, "db:migrate"],
        [*rake, "assets:precompile"],
        ["exec", "rails", "runner", f"{HERE}/fill-redmine.rb"],
    ):
        subprocess.run([bundle, *words], check=True, env=env, cwd=REDMINE)


def fill_ghost():
    """
    It needs a Node of its own, at least 24.24:

        conda create -p $MATCHA_BENCH/apps/node -c conda-forge "nodejs>=24.24,<25"
    """
    env = {"PATH": f"{NODE}/bin:/usr/bin:/bin", "HOME": f"{HOME}/apps"}
    if not os.path.exists(GHOST):
        unpack(*GHOST_PACK, GHOST)
        pnpm = f"{HOME}/apps/pnpm"
        subprocess.run(["npm", "install", "--prefix", pnpm, "--ignore-scripts", "pnpm@12.30.1"], check=True, env=env)
        how = ["install", "--prod", "--frozen-lockfile", "--ignore-scripts"]
        subprocess.run(["node", f"{pnpm}/node_modules/pnpm/bin/pnpm.mjs", *how], check=True, env=env, cwd=GHOST)
    folder = f"{TEMPLATES}/ghost"
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    shutil.copytree(f"{GHOST}/content", f"{folder}/content")
    site = Ghost(folder, 4824)
    subprocess.run(["node", f"{HERE}/fill-ghost.mjs", site.url], check=True)
    site.stop()


if __name__ == "__main__":
    only = {"pretalx": fill_pretalx, "redmine": fill_redmine, "ghost": fill_ghost}
    if sys.argv[1:] and sys.argv[1] in only:
        raise SystemExit(only[sys.argv[1]]())
    if sys.argv[1:] != ["big"]:
        get()
        fill_gitea()
        fill_vikunja()
        fill_pretalx()
    fill_big()
