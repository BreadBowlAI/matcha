"""Gives office jobs to AI agents, each with another browser tool.

    run.py <name of this run> <jobs|all|big|fourth|fifth|sixth|seventh> <tools|all> <repeats, like 1,2,3> <how many at once> <most dollars, list price>

It needs Claude Code, signed in, and it uses your plan. Each agent may only use the command of its tool, a few commands
that read, and files in its own work folder.
"""

import os
import random
import shutil
import signal
import sys
import time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, f"{HERE}/../sites", f"{HERE}/../tools"]
import jobs
from agents import GUIDES, HOME, READING, Book, ask_agent, env_for, plug_in, sh, short_way, start_chrome

from sites import PASSWORD, USER, Ghost, Gitea, Pretalx, Redmine, Vikunja

RUNS = f"{HOME}/runs"
TOOLS = ["matcha", "agent-browser", "playwright-cli", "playwright-mcp"]
# Chrome goes to none of the ports 5060, 6000 and a few more below 7000.
ports = iter(range(7400, 9000, 2))


MOST_SECONDS, MOST_SECONDS_BIG, MOST_DOLLARS = 900, 1800, "3.00"


def may(tool, folder, short, work):
    """What an agent can do without anybody watching."""
    name = os.path.basename(work)
    files = [f"{kind}(/{root}/{name}/**)" for kind in ("Read", "Write", "Edit") for root in (folder, short)]
    reading = [f"Bash({command}:*)" for command in READING]
    words = ["--tools", "Bash,Read,Write,Edit"]
    if tool == "playwright-mcp":
        return [*words, "--mcp-config", f"{folder}/mcp.json", "--allowedTools", "mcp__browser", *reading, *files]
    if tool == "playwright-cli":
        files.append(f"Read(/{HOME}/tools/node_modules/@playwright/cli/skills/**)")
    return [*words, "--allowedTools", f"Bash({tool}:*)", *reading, *files]


def sign_in(tool, site, kind, port, env, folder, short):
    """After this the browser of the tool runs, and is signed in. Gives back Chrome, if it had to be started here."""
    if tool == "matcha":
        # The name of the field for the password, as the page of each app shows it.
        who, word, seen = {
            "gitea": (f"Username or Email Address={USER}", "Password", "see:ada"),
            "vikunja": (f"Username or email address={USER}", "Password", "see:Shop"),
            "pretalx": (f"Email address={USER}@example.org", "Password ()", "see:Garden Days"),
            "redmine": (f"Login={USER}", "Password Lost password", "see:Administration"),
            "ghost": (f"Email address={USER}@example.org", "Password", "see:Garden Letters"),
        }[kind]
        words = [who, f"{word}={PASSWORD}", "key:Enter", seen]
        done = sh(["matcha", "do", site.url + site.LOGIN, *words], env, folder)
        sh(["matcha", "close", "t1"], env, folder)
        return None, done
    state, chrome = f"{folder}/state.json", None
    command = ["node", f"{HERE}/../sites/sign-in.mjs", site.url, kind, state]
    if tool == "playwright-mcp":
        chrome = start_chrome(port + 1, short, env)
        done = sh([*command, str(port + 1)], env, folder)
        plug_in(tool, port + 1, folder, env)
    else:
        done = sh(command, env, folder)
        load = ["state-load", state] if tool == "playwright-cli" else ["state", "load", state]
        for words in (["open", "about:blank"], load):
            if done is not None and done.returncode == 0:
                done = sh([tool, *words], env, folder)
    if os.path.exists(state):
        os.remove(state)
    return chrome, done


def prompt_for(job, tool, round_, rows, site):
    many, once = not job.startswith("one-"), job.startswith(jobs.BIG)
    if tool in GUIDES:
        how = (
            f"Use the `{tool}` command for this, which drives a web browser. It is installed, and its browser runs already. "
            f"Read `{GUIDES[tool]}` first."
        )
        called, commands = f"`{tool}`", f"`{tool}`, "
    else:
        how = "Use the browser tools for this, which drive a web browser. The browser runs already."
        called, commands = "the browser tools", ""
    rules = [
        f"Everything on the site goes through {called}. All that it offers is fine, also code and loops. In the terminal you "
        f"have only {commands}cat, head, tail, grep, ls, echo and sleep."
    ]
    if many:
        rules.append("Each row once, exactly as it is in the table.")
    rules.append("Nothing else on the site may change.")
    if many and round_ == 1 and not once:
        rules.append(
            "The same kind of job comes again later, with another table, for somebody who knows nothing of this one. Leave "
            "what helps them in the folder keep/: notes, a script, or how to use what the tool has for it. Keep it short."
        )
    if many and round_ == 2:
        rules.append(
            "Somebody did this kind of job here before, with another table. What they left for you is in the folder keep/."
        )
    return "\n".join(
        [
            how,
            "",
            f"{site.NAME} runs at {site.url}/ and the browser is signed in there as {USER}.",
            "",
            f"The job: {jobs.text(job, rows, site.url)}",
            "",
            "Rules:",
            *[f"- {rule}" for rule in rules],
            "",
            'Say "Done" when you are done.',
        ]
    )


def one_round(job, tool, repeat, round_, run, site, env, folder, short):
    before, work = site.state(), f"{folder}/work{round_}"
    names, rows = jobs.make(job, round_, repeat, before)
    os.makedirs(work)
    if not job.startswith("one-"):
        open(f"{work}/table.csv", "w").write(jobs.table(names, rows))
        if job.startswith(jobs.BIG):
            pass
        elif round_ == 1:
            os.makedirs(f"{work}/keep")
        else:
            shutil.copytree(f"{folder}/work1/keep", f"{work}/keep")
    env = {**env, "JOB_LOG": f"{folder}/log{round_}"}
    prompt, rights = prompt_for(job, tool, round_, rows, site), may(tool, folder, short, work)
    transcript = f"{HOME}/transcripts/{run}/{job}-{tool}-{repeat}-{round_}.jsonl"
    seconds = MOST_SECONDS_BIG if job.startswith(jobs.BIG) else MOST_SECONDS
    took, trouble = ask_agent(prompt, env, f"{short}/work{round_}", rights, transcript, seconds, MOST_DOLLARS)
    time.sleep(1)
    out = f"{work}/out.csv"
    wrong = jobs.check(job, rows, before, site.state(), open(out).read() if os.path.exists(out) else None)
    row = dict(
        tag=run, job=job, tool=tool, rep=repeat, round=round_, right=not wrong and not took["late"], wrong=wrong, **took
    )
    verdict = "RIGHT" if row["right"] else f"wrong ({'; '.join(wrong) or 'too late'})"
    book.add(row, f"{job:14} {tool:15} #{repeat} round {round_} {verdict}", trouble)


def chain(job, tool, repeat, run):
    """One job with one tool: a fresh copy of the site, a browser that is signed in, and one or two rounds."""
    if book.stop.is_set():
        return
    with book.lock:
        port = next(ports)
    short, folder = f"{SHORT}/r{port}", f"{RUNS}/r{port}"
    kind, copy = jobs.site_of(job)
    shutil.rmtree(folder, ignore_errors=True)
    for name in ("tmp", "m", "run"):
        os.makedirs(f"{folder}/{name}", mode=0o700)
    make = {"gitea": Gitea, "vikunja": Vikunja, "pretalx": Pretalx, "redmine": Redmine, "ghost": Ghost}[kind]
    site = make(f"{RUNS}/r{port}-site", port, f"{HOME}/templates/{copy}")
    env = env_for(tool, short, f"r{port}")
    chrome = None
    try:
        chrome, done = sign_in(tool, site, kind, port, env, folder, short)
        if done is None or done.returncode:
            print("SET-UP FAILED", job, tool, done and (done.stdout + done.stderr)[-400:], flush=True)
            return
        for round_ in (1,) if job.startswith(("one-", jobs.BIG)) else (1, 2):
            if not book.stop.is_set():
                one_round(job, tool, repeat, round_, run, site, env, folder, short)
    finally:
        ends = {"matcha": ["stop"], "agent-browser": ["close", "--all"], "playwright-cli": ["close"]}
        if tool in ends:
            sh([tool, *ends[tool]], env, folder)
        if chrome:
            os.killpg(chrome.pid, signal.SIGTERM)
            chrome.wait(20)
        site.stop()


if __name__ == "__main__":
    run, which, tools, repeats, at_once, most = sys.argv[1:]
    book = Book(f"{HOME}/results.jsonl", float(most))
    # Another way to the same folder, because sockets need a short path.
    SHORT = short_way("bench", RUNS)
    later = jobs.FOURTH + jobs.FIFTH + [job.removeprefix(jobs.BIG) for job in jobs.SIXTH + jobs.SEVENTH]
    first = [job for job in jobs.SITE if job not in later]
    named = {"all": first, "big": jobs.BIG_JOBS, "fourth": jobs.FOURTH, "fifth": jobs.FIFTH, "sixth": jobs.SIXTH}
    named["seventh"] = jobs.SEVENTH
    which = named.get(which) or which.split(",")
    tools = TOOLS if tools == "all" else tools.split(",")
    # Without its tool, an agent only says that it can't, and that would count against the tool.
    gone = [tool for tool in tools if tool != "matcha" and not os.path.exists(f"{HOME}/tools/node_modules/.bin/{tool}")]
    if gone:
        raise SystemExit(f"Not installed: {', '.join(gone)}. See bench/sites/setup.py")
    draw, todo = random.Random(run), []
    for repeat in map(int, repeats.split(",")):
        some = [(job, tool, repeat, run) for job in which for tool in tools]
        draw.shuffle(some)
        todo += some
    with ThreadPoolExecutor(int(at_once)) as pool:
        list(pool.map(lambda one: chain(*one), todo))
    print(f"{run}: ${book.spent:.2f} at list price")
