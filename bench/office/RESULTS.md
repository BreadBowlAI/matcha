# Office jobs: the results

The makers of Matcha ran this. Each agent is Claude Sonnet 5.6 in Claude Code, with one browser tool. What it had to do, and how it is
checked, is in [the plan](PLAN.md). Every run is in [`results.jsonl`](results.jsonl). "AI use" is what the run would cost at list
price. Where nothing else is said, a time is the average of the runs that are right. So a run that took 15 minutes and failed makes no
tool slower here.

## The seventh test: two apps that Matcha had never seen

48 runs on 2027-01-01, with Matcha as it is in commit f6fda54, and twelve jobs that were drawn by lot, with 1,000 rows each. **Matcha lost this one too.**

| Tool           | Right    | Time, the middle one | AI use for a job |
| -------------- | -------- | -------------------- | ---------------- |
| Playwright MCP | 12 of 12 | **45 s**             | **$0.075**       |
| Playwright CLI | 12 of 12 | 60 s                 | $0.107           |
| agent-browser  | 12 of 12 | 88 s                 | $0.120           |
| Matcha         | 12 of 12 | 151 s                | $0.125           |

All 48 runs are right. Matcha took 3.3 times as long as the fastest tool, and used the most AI. On Redmine the middle one is 141 s (the others: 57, 74 and 137 s), on Ghost 186 s (42, 46 and 71 s).

**Each job:** seconds and AI use, one run each. So a small difference in one line can be luck.

| Job                    | App     | Matcha             | Playwright MCP     | Playwright CLI  | agent-browser  |
| ---------------------- | ------- | ------------------ | ------------------ | --------------- | -------------- |
| `big-tickets-text`     | Redmine | **85**, **$0.083** | 96, $0.102         | 231, $0.135     | 313, $0.120    |
| `big-tags-look`        | Ghost   | **17**, **$0.038** | 18, $0.045         | 19, $0.104      | 20, $0.073     |
| `big-wiki-look`        | Redmine | 28, **$0.049**     | 28, $0.055         | **26**, $0.085  | 37, $0.117     |
| `big-posts-look`       | Ghost   | 25, **$0.039**     | **19**, $0.046     | 34, $0.100      | 36, $0.119     |
| `big-tickets-comment`  | Redmine | 198, $0.112        | 165, **$0.083**    | **141**, $0.100 | 294, $0.144    |
| `big-pages-make`       | Ghost   | 104, $0.215        | **46**, $0.125     | 58, **$0.105**  | 83, $0.125     |
| `big-tickets-look`     | Redmine | 43, $0.063         | **18**, **$0.042** | 21, $0.075      | 27, $0.086     |
| `big-tickets-priority` | Redmine | 232, $0.090        | **69**, **$0.087** | 86, $0.106      | 168, $0.153    |
| `big-posts-make`       | Ghost   | 511, $0.177        | **64**, **$0.080** | 71, $0.131      | 98, $0.127     |
| `big-tags-rename`      | Ghost   | 268, **$0.033**    | 39, $0.066         | **33**, $0.078  | 94, $0.114     |
| `big-versions-make`    | Redmine | 397, **$0.080**    | **44**, $0.082     | 62, $0.161      | 105, $0.135    |
| `big-posts-rename`     | Ghost   | 1212, $0.514       | 66, **$0.088**     | 95, $0.100      | **58**, $0.124 |

**What it says.** Reading is close: Matcha needed 17 to 43 seconds for 1,000 rows, and the fastest other tool 18 to 26. Adding and changing is not. Where Matcha could send the rows without a
page, it kept up (`big-tickets-text`). Where it opened a page for each row, it took about four to twenty minutes.

**Why the others are so fast.** They let the agent run code of its own in the page. In nearly all of their 36 runs, the agent found out how the page talks to its site, and wrote a small program that
does that 1,000 times, in some runs several at once. The browser was hardly used. Matcha has no command for code, on purpose: code can read every cookie, and carry secrets past the hiding
(decision 4 in [the decisions](../../docs/decisions.md)). So it has to find that way by itself, and here it often did not:

- **Posts and pages in Ghost:** the editor sends several things for one row, and then Matcha stays on the pages.
- **The title of posts** was the worst, with 20 minutes and 44 calls. Matcha often did not find the button "Update", or did not take the title for a field. So a part of the rows failed each time, and the agent did them again.
- **Versions in Redmine:** the site answers with a page that does not say if it worked, so Matcha looked at each one.
- **Names of tags, and priorities:** what the page sends has more in it than the table, or has it in other words. Matcha did not dare to send that by itself.

In `big-pages-make`, the agent wrote down the way to the site in a manifest after a few tries, and then Matcha did 995 rows with it. That is the same idea as the small programs of the others, but
without code that runs. It is hard to find today.

**What else to know:** nothing else of ours ran on this computer, other than a few seconds of reading the notes of finished runs near the end. Other people's programs did. All four tools ran side by side.

## The sixth test: 1,000 rows, and one command

72 runs on 2027-01-01, with Matcha as it is in commit 54d9d37, and nine jobs with 1,000 rows each that nobody had tried with any tool. **Matcha lost this one.**

| Tool           | Right    | Time, the middle one | Time of the right ones | AI use for a job |
| -------------- | -------- | -------------------- | ---------------------- | ---------------- |
| Playwright MCP | 18 of 18 | **46 s**             | **46 s**               | **$0.097**       |
| Playwright CLI | 18 of 18 | 49 s                 | 49 s                   | $0.128           |
| agent-browser  | 18 of 18 | 102 s                | 102 s                  | $0.141           |
| Matcha         | 17 of 18 | 283 s                | 166 s                  | $0.124           |

In the first time, a wrong run counts as slower than every right one, as the plan says. There is no "twice as fast" here, in no way.

**Each job:** seconds and AI use, two runs each.

| Job                   | Site    | Matcha                | Playwright MCP  | Playwright CLI | agent-browser  |
| --------------------- | ------- | --------------------- | --------------- | -------------- | -------------- |
| `big-milestones-make` | Gitea   | **15**, $0.070        | 46, $0.129      | 49, $0.142     | 106, $0.182    |
| `big-tasks-note`      | Vikunja | **16**, $0.080        | 50, $0.077      | 44, $0.108     | 122, $0.143    |
| `big-issues-text`     | Gitea   | **71**, $0.177        | 77, $0.106      | 82, $0.126     | 143, $0.161    |
| `big-issues-look`     | Gitea   | 33, $0.047            | 27, $0.069      | 30, $0.100     | **25**, $0.098 |
| `big-talks-look`      | pretalx | 283, $0.264           | **42**, $0.116  | 53, $0.127     | 90, $0.139     |
| `big-talks-note`      | pretalx | 489, $0.076           | **192**, $0.110 | 309, $0.148    | 294, $0.149    |
| `big-talks-make`      | pretalx | 732, $0.138           | **239**, $0.164 | 240, $0.188    | 572, $0.180    |
| `big-marks-make`      | Vikunja | 599, $0.124           | **27**, $0.050  | 31, $0.104     | 68, $0.133     |
| `big-tasks-look`      | Vikunja | 488, $0.139 (1 wrong) | **23**, $0.054  | 31, $0.108     | 27, $0.089     |

**What it says.** Where Matcha found out how the page tells its site, it was the fastest in three of four jobs: 3.1, 2.7 and 1.1 times as fast as the next one. In the other five it
opened a page for each of the 1,000 rows. That works, and it takes five to twelve minutes. The other agents wrote a small program for it, which asks the site without a page.

**One run was wrong, and that is the worst of it.** In `big-tasks-look`, 8 of 1,000 tasks got the project "Shop", and were in another one. The word was in two places on the
first page: in the menu, and where it belongs. Matcha was sure of the menu. The agent could not know.

**Why it opened pages:**

- **pretalx:** each form has a code that is good for one time, and sends all of a talk again. Matcha did not know how to send such a form without its page.
- **Labels:** the page picks another color for each new one. So no two of them were alike, and Matcha did not dare to send one itself.
- **Tasks:** the site says only the number of the project, and has the names in another list.

None of that is about these sites: most sites with forms work like pretalx. All of it is being mended. We began with that while the last runs went on, and the Matcha in the
test stayed the same to the end. So these jobs are no fair test any more, and **new
numbers need new jobs.**

**What else to know:** we worked on Matcha on the same computer at that time, and ran its own tests there, once for about two minutes with all that the computer has. All four tools ran side by
side through all of it. But single times can be longer than on a quiet computer.

## Did one command for a table help?

38 runs of Matcha alone on 2027-01-01, before the sixth test. They are the six tables of the fourth test, and two of the third. All of them are right.

| Matcha                       | A table, first time | A table, second time | Two jobs with 1,000 rows |
| ---------------------------- | ------------------- | -------------------- | ------------------------ |
| in the fourth test           | $0.146, 45 s        | $0.064, 19 s         |                          |
| after its repairs            | $0.121, 34 s        | $0.068, 17 s         |                          |
| one command, first try (24)  | $0.111, 35 s        | $0.063, 21 s         |                          |
| one command, second try (14) | $0.096, 36 s        | $0.070, 25 s         | $0.071, 19 s             |

The first table takes less AI, and not less time. Matcha had been made better with these jobs, so this is no number against another tool.

## The fifth test: single jobs

96 runs on 2026-12-31, with Matcha as it is in commit 95847b3, and eight jobs of kinds that nobody had tried with any tool. **We picked single
jobs because we thought that Matcha is good at those.** For tables see the fourth test, where Playwright MCP needs less.

| Tool           | Right    | AI use for a job | Time, on average | Time, the middle one |
| -------------- | -------- | ---------------- | ---------------- | -------------------- |
| Matcha         | 24 of 24 | **$0.060**       | 17.8 s           | **11.9 s**           |
| Playwright MCP | 24 of 24 | $0.075           | **14.7 s**       | 13.8 s               |
| Playwright CLI | 24 of 24 | $0.095           | 17.6 s           | 15.6 s               |
| agent-browser  | 24 of 24 | $0.111           | 20.2 s           | 15.2 s               |

**What it says:** Matcha used the least AI: 19% less than Playwright MCP, 36% less than Playwright CLI and 46% less than agent-browser. The difference to Playwright
MCP can still be luck (95 of 100 times between 25% more and 48% less), and the other two can't. In time there is no winner.

**Each job:** AI use, and seconds.

| Job             | Matcha         | Playwright MCP | Playwright CLI | agent-browser |
| --------------- | -------------- | -------------- | -------------- | ------------- |
| `one-count`     | **$0.030**, 7  | $0.035, 7      | $0.064, 9      | $0.081, 12    |
| `one-milestone` | **$0.031**, 8  | $0.057, 10     | $0.080, 12     | $0.072, 13    |
| `one-project`   | **$0.032**, 9  | $0.085, 15     | $0.104, 19     | $0.136, 18    |
| `one-reopen`    | **$0.039**, 9  | $0.049, 9      | $0.075, 12     | $0.075, 11    |
| `one-note`      | **$0.045**, 14 | $0.100, 28     | $0.105, 23     | $0.140, 25    |
| `one-due`       | **$0.077**, 24 | $0.128, 19     | $0.140, 30     | $0.178, 46    |
| `one-list`      | $0.060, 15     | **$0.051**, 15 | $0.073, 15     | $0.110, 20    |
| `one-text`      | $0.167, 56     | **$0.091**, 14 | $0.114, 20     | $0.093, 17    |

**In `one-text` Matcha was the worst of all.** The menu to edit an issue opens with three dots, and Matcha did not show those: they have no name, and the page says
nothing about them. The agents went looking for them with the Tab key and in the code of the page. Now Matcha shows such a button on every site (commit 875f0c1).
The same three runs again took $0.051 and 14 seconds. With those in place of the first ones, the average would be $0.046. That is no fair number against
the others, because Matcha was changed after seeing the job, so we don't use it.

## Did the repairs help?

48 runs of Matcha alone on 2026-12-31, against its own runs of the fourth test. After that test, seven flaws were mended that made agents read or try more than they
needed to. The same eight jobs and tables, with commit a7fdfca. All of them are right.

| Matcha             | A single job | A table, first time | A table, second time | All        |
| ------------------ | ------------ | ------------------- | -------------------- | ---------- |
| in the fourth test | $0.044       | $0.146, 45 s        | **$0.064**, 19 s     | $0.096     |
| after the repairs  | **$0.043**   | **$0.121**, 34 s    | $0.068, 17 s         | **$0.087** |

- **The first table takes 17% less AI and 24% less time.** Most of it is one job, `repos-read`: $0.114 and not $0.223, because `keep` now understands "2 Closed".
- **The second table did not get better.** One job got worse there, `tasks-delete`: $0.090 and not $0.041. Two of the three agents opened all 20 tasks before they deleted
  them, to see if the titles are right. That is careful, and nothing in Matcha is wrong there.
- **Playwright MCP needs less for tables, still:** $0.092 the first time and $0.053 the second, in the fourth test.
- `tasks-priority` ran again after one more repair (commit 2ba7836): $0.107 the first time, and not $0.123.

**The new version also stops two things that could do harm.** Both are in Matcha 0.10.0, and we found them while we did this. A
shortcut for a table could empty a field of all the others, like the reminders of a task, when the page sends an empty list along where the site says that there is
none. And when a thing has a short number that is in the address and also in the data, all rows could have gone to the same one.

## The fourth test: how much AI it takes

168 runs on 2026-12-31, with Matcha as it is in commit 798b3e3, and eight jobs that nobody had tried with any tool. Two agents of
Playwright CLI wrote a loop that never came to an end, and took more than 15 minutes. All others are right.

Average AI use of the runs that are right, at list price:

| Tool           | Right    | A single job | A table, first time | A table, second time | All        |
| -------------- | -------- | ------------ | ------------------- | -------------------- | ---------- |
| Matcha         | 42 of 42 | **$0.044**   | $0.146              | $0.064               | $0.096     |
| Playwright MCP | 42 of 42 | $0.081       | **$0.092**          | **$0.053**           | **$0.074** |
| agent-browser  | 42 of 42 | $0.093       | $0.130              | $0.075               | $0.101     |
| Playwright CLI | 40 of 42 | $0.096       | $0.137              | $0.068               | $0.101     |

**What it says:**

- **For a single job, Matcha needs about half of the AI:** 45% less than Playwright MCP (between 38 and 52), and 52% and 54% less than the other
  two. That is only 6 runs for each tool. In the second test, with two other jobs, it was 30%, 58% and 49% less.
- **For a table on a site that the agent sees for the first time, Matcha is not good at this.** Playwright MCP needs 37% less.
- For the next table it is close: half of Matcha's runs need less than $0.048, and half of Playwright MCP's less than $0.054. The average is the other way
  round.
- The times are close to each other: 30, 34, 28 and 39 seconds on average.

**Why the first table takes so much.** We read the transcripts. In three of the six jobs `keep` could not do what it should: it took an issue's number for
"2 Closed", and it refused to keep how a label is made. So the agents wrote the steps by hand, which takes many turns.

**Part A**, Matcha against itself, on 15 jobs that it had seen: with the shorter guide a job takes 21 to 24% less AI than with 0.10.0 ($0.105, and now
$0.080 to $0.083), and all 112 runs are right.

## The third test: 1,000 rows

48 runs on 2026-12-31, with Matcha as it is in commit 3678c81. The same four tools and rules, and a table with 1,000 rows each time. All
48 are right: every row, and nothing else on the site was changed.

| Tool           | Right    | Time, the middle one of 12 | Time, on average | Quickest and slowest | AI use     |
| -------------- | -------- | -------------------------- | ---------------- | -------------------- | ---------- |
| Matcha         | 12 of 12 | **32 s**                   | 77 s             | 22 s, 542 s          | $0.117     |
| Playwright MCP | 12 of 12 | 51 s                       | **55 s**         | 29 s, 96 s           | **$0.086** |
| Playwright CLI | 12 of 12 | 53 s                       | 58 s             | 43 s, 112 s          | $0.118     |
| agent-browser  | 12 of 12 | 102 s                      | 117 s            | 44 s, 240 s          | $0.132     |

Before the test we wrote down that the middle one counts, and there Matcha is well ahead. With the same table, it was faster than
Playwright MCP in 9 of 12, and faster than each of the other two in 11 of 12. **But one of its runs took 9 minutes,** and with that one in
it, its average is worse than that of both Playwrights. Playwright MCP also uses the least AI again.

**Each table:** seconds, from the quickest to the slowest of the three.

| Job              | Matcha      | Playwright MCP | Playwright CLI | agent-browser |
| ---------------- | ----------- | -------------- | -------------- | ------------- |
| `tasks-done`     | 22, 25, 542 | 47, 50, 58     | 44, 49, 61     | 44, 71, 90    |
| `issues-file`    | 32, 33, 39  | 42, 46, 68     | 43, 52, 52     | 108, 136, 139 |
| `issues-comment` | 28, 30, 34  | 51, 71, 96     | 51, 58, 62     | 108, 205, 240 |
| `tasks-rename`   | 32, 40, 69  | 29, 52, 53     | 54, 55, 112    | 76, 90, 96    |

**Why one took 9 minutes.** That agent did not let Matcha work out the quick way. It wrote down steps that open the page of each task, press
the button and look. That is fine, and slow: 1,000 pages. And about 2 of 100 clicks failed and had to be done again, which was a flaw in
Matcha: when it works in several tabs at once, Chromium drew all but one of them only once a second, and something that faded away on
the page still lay over the button. Both are mended for every site (commits 672bd0f and 1c20e33): 900 of 900 such rows
work now, and Matcha says that there is a quicker way when a table opens a page for every row. We did not run the test again after that,
so the numbers above are without it.

**What this does not say.** These are two well-known apps, and the AI knows how to talk to them without any page. So the agents with the
other tools mostly wrote a script that does that. On a site that no AI has read about, they would have to find out first. Nobody has
measured that here.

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
