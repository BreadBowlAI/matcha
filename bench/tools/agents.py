"""What the tests with AI agents share: starting an agent with one tool, and what it may do."""

import json
import os
import re
import signal
import subprocess
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.realpath(os.environ.get("MATCHA_BENCH", os.path.expanduser("~/.cache/matcha-bench")))
CHROMIUM = os.environ.get("CHROMIUM", os.path.expanduser("~/.cache/matcha/chromium-1260/chrome-linux64/chrome"))
MODEL = "claude-sonnet-5-6"
# How an agent reads the guide that the maker of its tool wrote for agents.
GUIDES = {
    "matcha": "matcha docs",
    "agent-browser": "agent-browser skills get core",
    "playwright-cli": "playwright-cli docs",
    "browser-use": "browser-use skill show",
}
MCP = ["playwright-mcp", "chrome-devtools-mcp", "matcha-mcp"]
READING = ["head", "tail", "grep", "echo", "cat", "sleep", "ls"]
KEPT = ["PATH", "HOME", "USER", "LANG", "SHELL", "TERM", "LOGNAME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]


def sh(command, env, cwd, seconds=60, **more):
    how = dict(env=env, cwd=cwd, capture_output=True, text=True, timeout=seconds, **more)
    if "input" not in more:
        how["stdin"] = subprocess.DEVNULL
    try:
        return subprocess.run(command, **how)
    except subprocess.TimeoutExpired:
        return None


def short_way(name, folder):
    """Sockets need a short path, and some tools make long ones. So this is another way to that folder."""
    short = f"/run/user/{os.getuid()}/{name}"
    os.makedirs(folder, exist_ok=True)
    if not os.path.islink(short):
        os.symlink(folder, short)
    return short


def env_for(tool, short, name):
    """Each agent has a home of its own, and finds only the command of its tool there."""
    env = {name: value for name, value in os.environ.items() if name in KEPT}
    env.update(JOB_HOME=short, JOB_ID=name, MATCHA_BENCH=HOME, CHROMIUM=CHROMIUM)
    env["MATCHA_PACKAGE"] = os.environ.get("MATCHA_PACKAGE", f"{HOME}/matcha/package")
    folder = "matcha" if tool == "matcha-mcp" else tool
    if folder in GUIDES:
        env["PATH"] = f"{HERE}/{folder}:{env['PATH']}"
    return env


def start_chrome(port, short, env):
    """For the tools that are plugged in to a browser that runs already."""
    flags = [
        "--headless=new",
        "--no-sandbox",
        "--no-first-run",
        "--password-store=basic",
        "--use-mock-keychain",
        "--no-default-browser-check",
        "--allow-pre-commit-input",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--window-size=1440,900",
    ]
    command = [CHROMIUM, *flags, f"--remote-debugging-port={port}", f"--user-data-dir={short}/chrome", "about:blank"]
    quiet = dict(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    chrome = subprocess.Popen(command, **quiet, start_new_session=True)
    for _ in range(50):
        if sh(["curl", "-sf", f"http://127.0.0.1:{port}/json/version"], env, "/").returncode == 0:
            break
        time.sleep(0.1)
    return chrome


def plug_in(tool, port, folder, env):
    """Writes down for the agent how its tool is started. Gives back where."""
    programs, chrome = f"{HOME}/tools/node_modules/.bin", f"http://127.0.0.1:{port}"
    server = {
        "playwright-mcp": {"command": f"{programs}/playwright-mcp", "args": ["--cdp-endpoint", chrome]},
        "chrome-devtools-mcp": {
            "command": f"{programs}/chrome-devtools-mcp",
            "args": ["--browser-url", chrome, "--no-usage-statistics", "--no-performance-crux"],
        },
        "matcha-mcp": {
            "command": f"{HERE}/matcha/matcha",
            "args": ["mcp"],
            "env": {name: value for name, value in env.items() if name.startswith(("JOB_", "MATCHA_", "CHROMIUM"))},
        },
    }[tool]
    json.dump({"mcpServers": {"browser": server}}, open(f"{folder}/mcp.json", "w"))
    return f"{folder}/mcp.json"


def ask_agent(prompt, env, work, rights, transcript, seconds, dollars):
    """Starts one agent, and waits for it. Gives back what it took, and what it did."""
    command = ["claude", "-p", prompt, "--model", MODEL, *rights, "--setting-sources", "", "--strict-mcp-config"]
    command += ["--no-session-persistence", "--max-budget-usd", dollars]
    command += ["--output-format", "stream-json", "--verbose"]
    started, late = time.time(), False
    pipe = subprocess.PIPE
    how = dict(env=env, cwd=work, stdout=pipe, stderr=pipe, stdin=subprocess.DEVNULL, text=True, start_new_session=True)
    process = subprocess.Popen(command, **how)
    try:
        out, _ = process.communicate(timeout=seconds)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        out, _ = process.communicate()
        late = True
    took = time.time() - started
    os.makedirs(os.path.dirname(transcript), exist_ok=True)
    open(transcript, "w").write(out)
    lines = [json.loads(line) for line in out.splitlines() if line.startswith("{")]
    result = next((line for line in lines if line.get("type") == "result"), {})
    said = [line for line in lines if line.get("type") == "assistant"]
    calls = [part for line in said for part in line["message"]["content"] if part.get("type") == "tool_use"]
    log = env.get("JOB_LOG")
    times = [int(line.split("\t")[0]) for line in open(log)] if log and os.path.exists(log) else []
    usage = result.get("usage") or {}
    counted = ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens")
    limits = [line.get("rate_limit_info") for line in lines if line.get("type") == "rate_limit_event"]
    answer = (result.get("result") or "")[-300:]
    is_full = limits and limits[-1] and limits[-1].get("status") not in ("allowed", "allowed_warning")
    is_refused = result.get("is_error") and re.search(r"limit|login|auth|overloaded", answer, re.IGNORECASE)
    return dict(
        late=late,
        wall=round(took, 1),
        api=round((result.get("duration_api_ms") or 0) / 1000, 1),
        tool_s=round(sum(times) / 1000, 1),
        calls=len(calls),
        cost=result.get("total_cost_usd"),
        denied=len(result.get("permission_denials") or []),
        end=result.get("subtype"),
        answer=answer,
        usage={name: usage.get(name) for name in counted},
    ), (limits[-1] if is_full else answer if is_refused else None)


class Book:
    """Writes down each result at once, and says when to stop: at a limit of the plan, or at the most to spend."""

    def __init__(self, path, most):
        self.path, self.most, self.spent = path, most, 0.0
        self.lock, self.stop = threading.Lock(), threading.Event()

    def add(self, row, words, trouble):
        with self.lock:
            self.spent += row["cost"] or 0
            open(self.path, "a").write(json.dumps(row) + "\n")
            print(f"{words} {row['wall']:6}s ${row['cost'] or 0:.3f}", flush=True)
            if trouble or self.spent > self.most:
                print("STOP:", trouble or f"${self.spent:.2f}", flush=True)
                self.stop.set()
