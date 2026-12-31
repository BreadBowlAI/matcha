"""Gives small tasks of MiniWoB++ to AI agents, each with another browser tool.

    run.py <name of this run> <group of tasks.json, or click-link,enter-date> <tools|all> <seeds, like 201,202> <at once> <most dollars>

It needs Claude Code, signed in, and it uses your plan. An agent has one try, and at most five minutes.
"""

import json
import os
import random
import shutil
import signal
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, f"{HERE}/../tools")
from agents import CHROMIUM, GUIDES, HOME, MCP, READING, Book, ask_agent, env_for, plug_in, sh, short_way, start_chrome

RUNS, PORT, TOLD = f"{HOME}/runs", 4700, f"{HOME}/told.jsonl"
URL = f"http://127.0.0.1:{PORT}"
TOOLS = [*GUIDES, *MCP]
ports = iter(range(7400, 9000))


def warm_up(tool, port, env, folder, short):
    """The browser of each tool runs before its agent starts. Gives back Chrome, if it had to be started here."""
    if tool in ("playwright-mcp", "chrome-devtools-mcp"):
        return start_chrome(port, short, env)
    if tool == "browser-use":
        done = sh(["browser-use"], env, folder, input="print(page_info())")
    else:
        program = "matcha" if tool == "matcha-mcp" else tool
        done = sh([program, "open", f"{URL}/blank" if program == "matcha" else "about:blank"], env, folder)
        if program == "matcha":
            sh(["matcha", "close", "t1"], env, folder)
    if done is None or done.returncode:
        print("SET-UP FAILED", tool, done and (done.stdout + done.stderr)[-300:], flush=True)
    return None


def cool_down(tool, chrome, env, folder, name):
    ends = {"matcha": ["stop"], "matcha-mcp": ["stop"], "agent-browser": ["close", "--all"], "playwright-cli": ["close"]}
    if tool in ends:
        sh([tool.removesuffix("-mcp"), *ends[tool]], env, folder)
    if tool == "browser-use":
        sh(["browser-use", "--reload"], env, folder)
        shutil.rmtree(f"/run/user/{os.getuid()}/bh-{name}", ignore_errors=True)
    if chrome:
        os.killpg(chrome.pid, signal.SIGTERM)
        chrome.wait(20)


def one(run, task, tool, seed):
    if book.stop.is_set():
        return
    with book.lock:
        port = next(ports)
    name, key = f"r{port}", f"{run}-{task}-{tool}-{seed}"
    short, folder, goal = f"{SHORT}/{name}", f"{RUNS}/{name}", goals[f"{task}@{seed}"]
    shutil.rmtree(folder, ignore_errors=True)
    for part in ("tmp", "m", "run", "work"):
        os.makedirs(f"{folder}/{part}", mode=0o700)
    env = env_for(tool, short, name)
    chrome = warm_up(tool, port, env, folder, short)
    files = [f"Read(/{place}/**)" for place in (folder, short)]
    if tool in GUIDES:
        how = (
            f"Use the `{tool}` command for this, which drives a web browser. It is installed, and its browser runs already. "
            f"Read `{GUIDES[tool]}` first. Write plain commands, without variables or $( )."
        )
        reading = [f"Bash({command}:*)" for command in READING]
        rights = ["--tools", "Bash,Read", "--allowedTools", f"Bash({tool}:*)", *reading, *files]
    else:
        how = "Use the browser tools for this. The browser runs already."
        plugged = plug_in(tool, port, folder, env)
        rights = ["--tools", "Read", "--mcp-config", plugged, "--allowedTools", "mcp__browser", *files]
    prompt = (
        f"{how}\n\nOn the page {URL}/miniwob/{task}.html?seed={seed}&run={key} do this: {goal}\n\n"
        "Open that page only once: it can't be done a second time. Use the page like a person does, with mouse and keyboard, "
        'and don\'t change it with code. Say "Done" when you are done.'
    )
    env["JOB_LOG"] = f"{folder}/log"
    took, trouble = ask_agent(prompt, env, f"{short}/work", rights, f"{HOME}/transcripts/{key}.jsonl", 300, "0.60")
    env["JOB_LOG"] = ""
    time.sleep(0.3)
    told = [line for line in map(json.loads, open(TOLD)) if line["run"] == key]
    if {line["goal"] for line in told if "goal" in line} - {goal}:
        trouble = f"The page of {key} had another task than the prompt"
    rewards = [line["raw"] for line in told if "raw" in line]
    cool_down(tool, chrome, env, folder, name)
    right = bool(rewards) and rewards[0] > 0
    row = dict(tag=run, task=task, tool=tool, seed=seed, right=right, raw=rewards[0] if rewards else None, **took)
    book.add(row, f"{task:24} {tool:20} @{seed} {'RIGHT' if right else 'wrong'}", trouble)


if __name__ == "__main__":
    run, which, tools, seeds, at_once, most = sys.argv[1:]
    book = Book(f"{HOME}/miniwob.jsonl", float(most))
    SHORT = short_way("bench", RUNS)
    tasks = json.load(open(f"{HERE}/tasks.json")).get(which) or which.split(",")
    tools = TOOLS if tools == "all" else tools.split(",")
    server = subprocess.Popen(["node", f"{HERE}/serve.mjs", f"{HOME}/miniwob/html", TOLD, str(PORT)])
    try:
        env = {**os.environ, "CHROMIUM": CHROMIUM}
        time.sleep(1)
        words = [URL, ",".join(tasks), seeds, f"{HOME}/goals.json"]
        subprocess.run(["node", f"{HERE}/goals.mjs", *words], check=True, env=env)
        goals = json.load(open(f"{HOME}/goals.json"))
        todo = []
        for seed in map(int, seeds.split(",")):
            draw = random.Random(seed)
            for task in draw.sample(tasks, len(tasks)):
                todo += [(run, task, tool, seed) for tool in draw.sample(tools, len(tools))]
        with ThreadPoolExecutor(int(at_once)) as pool:
            list(pool.map(lambda job: one(*job), todo))
    finally:
        server.terminate()
    print(f"{run}: ${book.spent:.2f} at list price")
