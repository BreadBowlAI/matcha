# Office jobs: the results

The makers of Matcha ran this. Each agent is Claude Sonnet 5.6 in Claude Code, with one browser tool. What it had to do, and how it is
checked, is in [the plan](PLAN.md). Every run is in [`results.jsonl`](results.jsonl). "AI use" is what the run would cost at list
price. A time is the average of the runs that are right, so a run that took 15 minutes and failed makes no tool slower here.

## The second test

336 runs on 2026-12-31, with Matcha as it is in commit 90330d7. A table has 20 to 40 rows.

**Jobs that nobody had tried before.** All four tools got all of them right.

| Tool           | Right    | First time on a site | Second time, with notes | AI use, first | AI use, second |
| -------------- | -------- | -------------------- | ----------------------- | ------------- | -------------- |
| Matcha         | 36 of 36 | **35.9 s**           | 22.3 s                  | $0.135        | $0.093         |
| Playwright MCP | 36 of 36 | 38.8 s               | 25.4 s                  | **$0.085**    | **$0.061**     |
| agent-browser  | 36 of 36 | 40.5 s               | **20.0 s**              | $0.121        | $0.072         |
| Playwright CLI | 36 of 36 | 47.3 s               | 26.2 s                  | $0.127        | $0.085         |

So Matcha was the fastest the first time, and agent-browser the second time. With 18 tables for each number, **all of these differences
can be luck.** What is not luck: Matcha uses more AI than Playwright MCP here, by about half.

**All 15 jobs together.** Nine of them were in the first test too, and Matcha was made better after that. So this says how Matcha does
today, and it is no fair test of it.

| Tool           | Right        | Tables, first time | Tables, second time | A single one | AI use, all |
| -------------- | ------------ | ------------------ | ------------------- | ------------ | ----------- |
| Matcha         | **84 of 84** | **33.1 s**         | **20.4 s**          | **10.1 s**   | $0.108      |
| Playwright MCP | 81 of 84     | 39.5 s             | 23.9 s              | 10.6 s       | **$0.073**  |
| agent-browser  | **84 of 84** | 42.2 s             | 22.3 s              | 27.8 s       | $0.099      |
| Playwright CLI | 79 of 84     | 45.1 s             | 23.5 s              | 16.2 s       | $0.102      |

On the same runs that both got right, Matcha took 14% less time than Playwright MCP (95 of 100 times between 25% less and the same), 20%
less than agent-browser (32% to 4% less) and 20% less than Playwright CLI (31% to 8% less).

**What went wrong.** Eight runs, and all of them ran out of time. In seven, the agent had written a script for Playwright that waited for
something that never comes on this site, like a button with another name, or an address that the site no longer uses. Three of those are
second rounds, with the script that the agent before had left. In the eighth the page crashed, and the script hung when it ran again.
In two of the eight all rows were right on the site at the end, and in two more 29 of the 30.

**Each job:** seconds the first time, and the second time.

| Job            | New | Matcha | Playwright MCP | agent-browser | Playwright CLI |
| -------------- | --- | ------ | -------------- | ------------- | -------------- |
| issues-comment | yes | 29, 23 | 35, 24         | 33, 11        | 54, 25         |
| issues-rename  | yes | 32, 17 | 46, 31         | 35, 13        | 45, 27         |
| projects-make  | yes | 24, 26 | 31, 19         | 27, 12        | 38, 20         |
| repos-describe | yes | 53, 31 | 29, 23         | 34, 16        | 29, 30         |
| tasks-move     | yes | 38, 14 | 31, 22         | 43, 28        | 71, 33         |
| tasks-rename   | yes | 40, 24 | 61, 33         | 72, 41        | 47, 22         |
| issues-close   |     | 34, 24 | 41, 25         | 73, 51        | 30, 23         |
| issues-file    |     | 20, 18 | 58, 38         | 58, 28        | 58, 29         |
| issues-read    |     | 31, 27 | 29, 16         | 40, 16        | 39, 14         |
| repos-make     |     | 32, 18 | 50, 26         | 46, 28        | 57, 27         |
| tasks-add      |     | 41, 16 | 31, 18         | 30, 16        | 44, 20         |
| tasks-done     |     | 17, 11 | 64, 23         | 30, 20        | 30, 22         |
| tasks-read     |     | 40, 18 | 21, 13         | 28, 11        | 30, 12         |
| one-issue      |     | 10     | 9              | 37            | 13             |
| one-task       |     | 10     | 12             | 18            | 19             |

**The login token.** Nobody planned to count this. It stood out when we read what the agents did, so we counted it afterwards. Vikunja keeps
the token of whoever is signed in where code on the page can read it. In 78 of the 117 jobs there, the agents with the other three tools
wrote code that takes it and sends requests with it: 31 of 39 with Playwright MCP, 24 with Playwright CLI and 23 with agent-browser. Once
the token itself came back to the AI. The rules allowed code, so none of that is wrong. With Matcha it was 0 of 39: it sends such a
token along by itself, and never shows it.

**Matcha changed after this.** A review found that `keep` could write over things that somebody else had changed: some sites send a whole
form again when one field changes, and then a shortcut would send the old text of all other fields along. Nothing went wrong here because
of it. Now Matcha refuses to keep such a request, and says to take the steps on the page. Of these jobs that is `repos-describe`, so it
is likely slower than the table says.

**The computer was not free all the time.** The first half ran beside a render and a build. The order of the runs is mixed, so that
hits all tools alike.

## The first test, and what it changed

**It was a draw.** 192 runs, with Matcha as it was that morning (commit faafe56). Matcha was the only tool besides agent-browser that got all
48 right. But on the table jobs that nobody had tried before, it was not faster than the others: 47 seconds the first time, against 42
for Playwright MCP, 45 for agent-browser and 63 for Playwright CLI. The second time it was 29 seconds, against 24, 23 and 28. And it used more AI than
Playwright MCP there, by half and more.

| Tool           | Right    | Table, first time | Table, second time | A single one | AI use at list price, all jobs |
| -------------- | -------- | ----------------- | ------------------ | ------------ | ------------------------------ |
| Matcha         | 48 of 48 | 41 s              | 26 s               | **12 s**     | $0.103                         |
| Playwright MCP | 46 of 48 | **40 s**          | 28 s               | 13 s         | **$0.070**                     |
| agent-browser  | 48 of 48 | 42 s              | **21 s**           | 31 s         | $0.101                         |
| Playwright CLI | 47 of 48 | 96 s              | 30 s               | 20 s         | $0.109                         |

Three runs were wrong. Two agents with Playwright MCP and one with Playwright CLI wrote a script that did the wrong thing, or went round in circles,
until the 15 minutes were over. One of them filed all 40 issues twice.

The transcripts showed why Matcha was not faster: on some sites it opened a page for every row. That was three flaws in Matcha, and they are
mended for every site ([the plan](PLAN.md#the-second-test) says which). So these jobs can't be used as a test of Matcha again.
