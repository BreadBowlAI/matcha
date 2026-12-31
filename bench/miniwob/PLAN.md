# The plan of the test with small tasks

Written on 2026-12-30 before any result was seen, and kept as it was: what came later stands below it, in order. `held` and `mcp` are the names of
the two rounds in [results.jsonl](results.jsonl). REAL v2 was planned too, but it has not been run yet.

**Question:** with the same AI model, which browser tool lets an agent finish the most tasks, and at what cost and time?

**Tools** (newest public versions today): agent-browser 0.45.1, Playwright CLI 0.1.27, Playwright MCP 0.0.88,
Chrome DevTools MCP 1.17.0, Browser Use CLI 1.0.12, Matcha (branch feature/wait-for-what-comes, after 0.8.0).
Closed browsers (Atlas, Comet, Dia, Aside, Claude in Chrome) bring their own model and need an account and a desktop:
they can't be run in the same way. Only their published numbers can be named.

**Same for all:** model claude-sonnet-5-6 with default effort, the same Chromium, headless, already running, the same
prompt but for the tool's name, the guide that the tool's own maker wrote for agents, one try, at most 300 s.

**Benchmark 1, MiniWoB++ 1.1.0** (Farama; made by OpenAI and Stanford). 40 tasks drawn at random with seed 20261230 from all
but the "-nodelay" doubles and the "turk" paraphrases. No task is left out for being visual, or for a tool lacking something.
Set up and scored like BrowserGym 0.14.3 does it: the task text goes in the prompt, 1,000 s for the page, and right = the
page's own raw reward is above 0. Only the first ending of a page counts.
**Benchmark 2, REAL v2** (AGI Inc., NeurIPS 2025). All tasks whose site is online, or a random part of them, scored by its own scripts.

**What counts:** 1. tasks right. 2. AI cost at list price. 3. time from start to answer.
Cost and time are compared on tasks that both tools got right. All runs are kept and shown, also those that Matcha loses.
A run is only done again when the test itself broke (no login, rate limit, server gone), and that is noted.

**Improving Matcha in between is allowed** only for faults of a general kind, and what is then claimed comes from tasks that were
not looked at before (the held-out list), run again for all tools.

**Change before the real round (20:20 UTC):** in practice runs, the Chrome that the test starts for Playwright MCP, Chrome DevTools MCP and
Browser Use waited 23 s for the keyring of this computer. That was unfair to them. Fixed with the flags that Playwright and Puppeteer
use themselves. All practice numbers are thrown away.

**Second change before the real round:** Browser Use starts its own Chromium with its own settings (same binary), as its makers mean it. It opens
its page in a background tab, and there each raw mouse move takes 5 s on this machine, also with its own settings alone. That is
the tool, not the test, and has to be said next to its times.

**Fault of the test, found after the first real round (main62674):** agent-browser and Playwright CLI keep their sessions in the
runtime folder of the user (XDG_RUNTIME_DIR), which all jobs shared. When one job closed its browser at the end, it closed those of the
other jobs too (shown with two sessions side by side). Their 80 jobs of that round don't count and are run again, with a folder of
its own for each job. The other four tools keep nothing there; their results stay.

**Matcha changed after round 1** (branch feature/press-what-people-see), only for faults of a general kind: it shows words and icons that can be
pressed also when the page doesn't call them a button; it presses the inner one of two nested things; new: press at a place in the
picture, and drag; spaces at the end of a field show. These came from looking at round-1 failures, so a new score on the same 40 tasks
only shows that the faults are gone. What may be claimed comes from the 40 held-out tasks, with all tools.

**The held-out round, written before it starts (21:30 UTC):** Matcha is commit 067fa29. The 40 `held` tasks, all six tools, and three seeds
(101, 102, 103), which give three different versions of each task: 720 jobs. All three count. Nobody has looked at these tasks, their pages or
how any tool does on them. Another program on this computer (a render) takes much of the processor at times. Jobs run in a random order, tool by
tool within each task, so it hits all tools alike, but times are rougher than in a quiet moment. Matcha is not changed until all three are done.
Main number: tasks right of 120. Then AI cost and time on what both got right.

**Fault of the test (21:36 UTC):** the held-out round started with the task texts of seed 7 on pages of seed 101, so agents were told the wrong thing.
Stopped after 28 jobs, seen because all tools failed the same tasks. Those jobs don't count. Now each seed has
its own texts, and the round stops by itself when a page's text isn't the one in the prompt. I saw names and right/wrong of five held tasks from that,
no pages and no transcripts. Matcha stays 067fa29. The round starts again with the same seeds.

**Result of the held-out round (22:15 UTC, all 720 jobs, Matcha 067fa29):** right of 120: Playwright CLI 119, agent-browser 119, Playwright MCP 117,
Matcha 117, Browser Use 114, Chrome DevTools MCP 110. click-pie@101 can't be solved (the item is picked already), it stays in
the count. Transcripts of seed 101 and most of 102 were overwritten by the next part (same folder names); scores are complete.
Matcha's own two failures were faults in Matcha: the "=" of a name went into the value (46a4471), and only one could be picked in a <select multiple>.
Both are fixed after the round and change none of these numbers. The held tasks have been seen from here on.

**The MCP round, written before it starts (Dec 30, 23:20 UTC).** Question: is Matcha as an MCP tool ("matcha mcp") clearly faster than Matcha's own command line?
Matcha is commit 71a6078 for both. Tasks: the 36 MiniWoB++ tasks (no "-nodelay", no "turk") that were in no round before. Nobody has looked at them, at their
pages or at any run of them. Seeds 201, 202, 203, all three count: 108 jobs per tool. All seven: Matcha MCP, Matcha command line, Playwright MCP, Playwright CLI,
agent-browser, Browser Use, Chrome DevTools MCP. Same model, prompt, limits and scoring as before. MCP tools are all in front of the agent from the start, for all three
that have MCP. The render on this computer still runs, so times are rough, and jobs run in a random order.

Pass mark for keeping "matcha mcp", decided now: against Matcha's command line, on what both got right, it takes at least 10% less time, the whole interval
(96%, drawn again 4000 times) is below 0, and it gets at most 2 fewer right of 108. Otherwise it goes out again and the old side door comes back.
All numbers are shown to the user, also against Playwright MCP, whoever wins. Matcha is not changed until all three seeds are done.
Practice before this: the 6 `pilot` tasks (seen before), twice, to see that it runs. In between, "new" (the tab that a line above opens) was added because
of what an agent did there, for the command line and MCP alike.

**Result of the MCP round (756 jobs, Matcha 71a6078, nothing broke, rules and run.py unchanged since the start):** right of 108: Matcha command line, Matcha MCP,
Playwright MCP, Playwright CLI 99; Chrome DevTools MCP, Browser Use 98; agent-browser 96. Matcha MCP against Matcha's command line, both right (99): time -29% [-33,-25],
AI use -37% [-41,-33]. The pass mark is met: "matcha mcp" stays. Against Playwright MCP (99): time -23% [-28,-18], AI use -27% [-33,-20], faster on 28 of 34 tasks.
Against agent-browser: time -33%, AI use -58%. Matcha's command line against Playwright MCP: time +9% [+1,+16], AI use +17%.
Looked at after the round: 8 of the 9 jobs that all missed can't be won here. hover-shape never gives a score (it is commented out in the page), click-menu-2@202/203 names
"the item with the icon" and the icon is lost in the text, moving-items is quicker than any tool. They stay in the count. So "tasks right" does not tell these tools apart.
