# Office jobs: the plan

Written on 2026-12-31 before any result was seen. What changed later is at the end, with the reason.

## The question

People give agents boring jobs: "put these 40 rows in our tracker". With the same AI model, how long does that take with
each browser tool, and is it right in the end?

## The sites

Real open-source software, not pages made for a test. It runs on the same computer, so nobody's site is hammered, and the
network is the same for all.

| Site          | What it is                    | How it is built                                       |
| ------------- | ----------------------------- | ----------------------------------------------------- |
| Gitea 29.0.0  | a place for code, like GitHub | pages made by the server                              |
| Vikunja 2.9.1 | to-do lists, like Todoist     | an app in the browser, which loads its data by itself |

Every job gets a fresh copy of its site, with the same data in it: 40 repositories with 279 issues, or 3 projects with 180 tasks.

## The jobs

| Job            | Site    | Rows | What to do                                                       |
| -------------- | ------- | ---- | ---------------------------------------------------------------- |
| `issues-file`  | Gitea   | 40   | File an issue for each row: repository, title and text           |
| `issues-read`  | Gitea   | 40   | Write a table with title, label and state of each issue          |
| `issues-close` | Gitea   | 30   | Close each issue                                                 |
| `repos-make`   | Gitea   | 20   | Make a repository for each row: name and description             |
| `tasks-add`    | Vikunja | 40   | Add a task for each row: title and priority                      |
| `tasks-read`   | Vikunja | 40   | Write a table with title, priority and "is it done" of each task |
| `tasks-done`   | Vikunja | 30   | Mark each task as done                                           |
| `one-issue`    | Gitea   | 1    | File a single issue                                              |
| `one-task`     | Vikunja | 1    | Add a single task                                                |

**Two rounds.** In the first one, an agent does the job on a site that it has never seen. It is told that the same kind of job
will come again, and may leave notes and scripts in a folder, or use what its tool has for that. In the second round a new agent
gets that folder, the same tool and another table. The single jobs only have the first round.

**Known before:** Matcha was made better with the help of `issues-file` and `issues-read`. The other table jobs were not tried with
any tool before the test. The two are shown apart from the others, so everybody can see if that matters.

## The same for all

- Model: claude-sonnet-5-6 with its usual settings, a new agent for each job.
- The browser runs already, and is signed in.
- The same words for the job. Only the name of the tool, and where its maker's guide for agents is, are different.
- What an agent may do without anybody watching is kept small: the command of its tool, a few that only read (`cat`, `head`,
  `tail`, `grep`, `ls`, `echo`, `sleep`), and files in its own work folder. It has no free terminal, so no shell loops and no Python.
- All that a tool offers itself is allowed, also code and loops: `run-code` with a file for Playwright CLI, `browser_run_code` for
  Playwright MCP, `batch` and `eval` for agent-browser, `all` and `run --each` for Matcha.
- **What that means for the result:** with a free terminal, an agent has more ways to bring a table to its tool. Here it has to
  find one that the tool has itself. In practice all four could: agents with
  the other three put the table in a file field of a page, and read it there with a bit of code. But it can still help some tools more than others, so it has to be said next to every number.
- At most 15 minutes and 3 dollars (list price) for a job.
- One try. A job is only done again when the test itself broke, and that is noted.
- The order is drawn at random. At most 4 jobs run at the same time.

## The tools

The newest public versions today, and the ones that were fastest or cheapest in the round before (MiniWoB++): Playwright CLI 0.1.27,
Playwright MCP 0.0.88 and agent-browser 0.45.1. Matcha is the state of this branch.

## What counts

1. **Right**: the site's own data is compared with the table. Every row has to be there once and exactly, and nothing else may be
   different. For a table that was written, every cell has to be right.
2. **Time**: from the start of the agent until it says that it is done.
3. **AI use**: at list price, as the model's maker counts it.

Time and AI use are compared on jobs that both tools got right. Everything is shown, also what Matcha loses.

## What practice showed, before the test

All four tools were tried on `one-issue`, `one-task`, `issues-file` and `issues-read`, with other tables than in the test. All were
right each time. Matcha was the slowest of the four at first: 60 seconds for `issues-file`, and the others 28 to 35. The agents with
the other tools did not click. They wrote a small program that runs in the page, and asked the site directly. Matcha has no command
for that, because such code could read every cookie and carry a password past the hiding.

What was changed in Matcha because of that, for everybody and not for this test:

| What was seen                                                        | What changed                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| "Done: all 38" proves nothing, so the agent read all 40 issues again | The answer shows for each row what the site made, like its address |
| The agent typed a table of 40 rows again, to save it                 | `--to out.csv`                                                     |
| It had trouble to leave out the row that it did by hand              | `--rows 2-`                                                        |
| It looked up how to do the same for a table                          | `keep` says it                                                     |
| `matcha <address> --find "text"` was refused, twice                  | It works                                                           |
| Columns came back in another order than the shortcut has them        | They come in that order                                            |

Nothing in Matcha or in the test is changed after this. Practice runs do not count.

**Before the start (2026-12-31, 02:02 UTC):** each job three times, each time with another table: 192 runs of an agent. Matcha is commit
faafe56. This computer is busy with other work, a render and a build, at about 45 of 32 threads. The order is random, so that hits all four
tools alike, but all of them would be faster in a quiet moment.

## The second test

Written on 2026-12-31 at 02:40 UTC, while the first test was still running, and before anyone tried a new job.

The first test showed where Matcha itself was slow, and that was the same thing each time: it opened a page for every row. Three
flaws were behind it, and they are mended for every site: it did not know what an app sends when that is a copy of a request, it did
not lend a key that the app gets while it opens, and it opened the page that lends a key once for each row. So the first test is over
for these jobs: whoever has seen the answers can't be tested with them again.

So there are six new jobs. Nobody has tried them with any tool, also not with Matcha, and nothing in Matcha is changed after they were
written down.

| Job              | Site    | Rows | What to do                                                  |
| ---------------- | ------- | ---- | ----------------------------------------------------------- |
| `issues-comment` | Gitea   | 30   | Add a comment to each issue                                 |
| `issues-rename`  | Gitea   | 30   | Give each issue a new title                                 |
| `repos-describe` | Gitea   | 20   | Change the description of each repository, and nothing else |
| `tasks-rename`   | Vikunja | 30   | Give each task a new title                                  |
| `tasks-move`     | Vikunja | 30   | Move each task to another project                           |
| `projects-make`  | Vikunja | 20   | Make a project for each row                                 |

All else is the same as before: the tools and their versions, the model, the rules, two rounds, three tables for each job, and 4 at
the same time. The old jobs run once more too, with new tables. They are shown apart, as jobs that Matcha has seen.

**One thing did change after that (2026-12-31, 02:50 UTC, before the start).** The sentence above, that nothing in Matcha is changed
after the new jobs were written down, is not kept. In a practice run of an old job, `tasks-done`, the agent opened all 30 tasks before
and after, because Matcha's answer did not say which task it was and if it is done now. Now the answer does, for every site (commit
90330d7). Nobody has tried any of the new jobs yet, with any tool, and I have not changed them either.

**Before the start of the second test (02:52 UTC):** Matcha is commit 90330d7, and it is not changed until this test is over. All 15 jobs,
all four tools, repeats 4, 5 and 6 (so other tables than in the first test), 4 at the same time: 336 runs of an agent. A round counts as wrong
when anything on the site is not as it should be, or when it takes more than 15 minutes. What the numbers are for: the six new jobs
are the test, and they are shown first, whatever comes out. The computer is still busy with a render and a build.

## The third test: a table with 1,000 rows

Written on 2026-12-31 at 03:33 UTC, before any of these ran with any tool, and while the second test was still running.

In the first two tests a table has 20 to 40 rows, and most of the time goes by while the AI thinks. So they say little about work that
is really big. Here the same agent gets the same kind of job with **1,000 rows**.

| Job                  | Site    | What to do                            |
| -------------------- | ------- | ------------------------------------- |
| `big-tasks-done`     | Vikunja | Mark each task as done                |
| `big-issues-file`    | Gitea   | File an issue with a title and a text |
| `big-issues-comment` | Gitea   | Add a comment to each issue           |
| `big-tasks-rename`   | Vikunja | Give each task a new title            |

Why these four? In the second test, as far as it had come (238 of 336 runs), Matcha was the fastest at the first two when they came for
the second time, and another tool was faster at the last two. So both kinds are in here, two of each.

- The same four tools, versions, model and rules. All that a tool offers is fine, also code and loops.
- One round only, because the work itself is the big part here. So nobody is asked to leave notes.
- Three tables for each job, four agents at the same time: 48 runs.
- The sites have 1,200 more issues and tasks in them, so that there are enough (`python3 bench/sites/setup.py big`).
- An agent has 30 minutes, and not 15. A run is right only when all 1,000 rows are right and nothing else on the site is different.
- Matcha is the newest one of this branch. Since the second test it has changed in three ways: `keep` refuses a request that would
  write over what others have, "done" is only said when something shows it, and a table can be longer than what one command does.
- What we tell people: how many of the 12 are right for each tool, and the median time over the four jobs of the runs that are right.
  Every run is in `results.jsonl`. A run that is wrong or too late counts as that, and not as a time.

`python3 bench/office/run.py big1 big all 1,2,3 4 45`

**After it (2026-12-31, 06:00 UTC).** It ran as written here, as `third` in `results.jsonl`. Matcha was changed because of it, so these four jobs
can't be used as a test of Matcha again. [What came of it](RESULTS.md#the-third-test-1000-rows).

## The fourth test: less to read

Written on 2026-12-31 at 15:54 UTC, before any of these ran.

In the second test Matcha used more AI than Playwright MCP, and about as much as the other two. The transcripts say why: of the 39,300
letters that an agent got back for a job, about 19,000 were Matcha's own guide. Most agents opened three or four parts of it at once,
just in case. So the guide is shorter now, the first page has all that a table needs, and after `see:` less of the page is shown.

**Part A: did it help?** Matcha 0.10.0 against Matcha of the branch `feature/less-to-read`, with the same 15 jobs as in the second test, one new table
for each (repeat 7), and two rounds: 28 runs of an agent for each. This is no test against other tools, because Matcha was changed
after seeing these jobs. What counts: is all of it still right, and how much AI does it use, at list price. Time is shown too.

**Part B: against the others.** Only with jobs that nobody has tried, and only when Matcha is not changed any more. They are written down
here before the first one runs.

**After part A (16:15 UTC).** Three versions of the guide ran on the same 15 jobs, 28 runs each. All 112 runs were right. At list price a job
took $0.105 of AI with 0.10.0, and $0.083, $0.080 and $0.083 with the three. Time went from 24.6 to between 21 and 23 seconds, which can be luck. More
cuts in the guide brought nothing any more, because agents then look the same things up somewhere else. So that was the end of it. The branch is now
like the second of the three, and `matcha docs` names `matcha help run` too.

**Part B, written at 16:15 UTC, before any of these ran with any tool.** Matcha is commit 798b3e3, and it is not changed until this is over.

| Job              | Site    | Rows | What to do                                                             |
| ---------------- | ------- | ---- | ---------------------------------------------------------------------- |
| `labels-make`    | Gitea   | 30   | Make a label in a repository: name and description                     |
| `issues-label`   | Gitea   | 30   | Give each issue one more label                                         |
| `repos-read`     | Gitea   | 30   | Write a table with description, open and closed issues of repositories |
| `tasks-comment`  | Vikunja | 30   | Add a comment to each task                                             |
| `tasks-priority` | Vikunja | 30   | Give each task a new priority                                          |
| `tasks-delete`   | Vikunja | 20   | Delete each task                                                       |
| `one-comment`    | Gitea   | 1    | Add a comment to one issue, which is named by its title                |
| `one-done`       | Vikunja | 1    | Mark one task as done, which is named by its title                     |

- The same four tools, versions, model and rules as in the second test, two rounds for the tables, three tables for each (repeats 1, 2 and 3), 4 at the
  same time: 168 runs of an agent. The checks were tried through the API of the two sites: all rows done is right, one row less is wrong.
- **What this is for is AI use.** The number that we tell people is the average at list price for a job, over the runs that are right, for each tool. Next to
  it stands how many are right, and the time. All of it is shown for the three groups apart: first time, second time, and single jobs.
- Whatever comes out is written down, also if Matcha is not the lowest. Then we don't say that it is.

`python3 bench/office/run.py fourth fourth all 1,2,3 4 40`

**The first start did not count (16:22 UTC).** The files of the other three tools were gone from this computer, so their agents had no browser, and only
Matcha could work. It was stopped after 48 runs, and all of them were thrown away, also those of Matcha. The tools are back in the same versions, and
each got a job of the first test right before it began again. Now the bench looks if every tool is there. Matcha was not changed, and neither were
the jobs or their tables. Matcha's agents did 21 runs of these jobs in the start that does not count, but an agent remembers nothing of another one.

## After the fourth test: did the repairs help?

Written on 2026-12-31 at 17:19 UTC, before any of these ran.

The transcripts of part B showed seven flaws in Matcha that make agents read or try more than they need to, like a form that the browser does not
send and nobody says why, a count such as "2 Closed" that `keep` could not take, and no way to keep how something new is made. They are
mended for every site (commits 351f45f and a7fdfca). Nothing in Matcha knows of these jobs or of the two apps.

- Only Matcha runs, as it is in commit a7fdfca, with all eight jobs of part B, the same tables and rules, 4 at the same time: 42 runs of an agent. All
  eight, and not only the ones that were mended, so that it also shows if something got worse.
- It is held against Matcha's own 42 runs of part B. **This is no test against the other tools,** because Matcha was changed after seeing these jobs.
  What we may say is how much less Matcha needs than before.
- What counts: is all of it still right, and the average AI use at list price for a first table, a second table and a single job. Whatever comes out is
  written down.

`python3 bench/office/run.py fourth-mended fourth matcha 1,2,3 4 12`

**After it.** All 42 runs were right. [What came of it](RESULTS.md#did-the-repairs-help). The transcripts showed one more flaw: in a list of changes,
like Vikunja sends for a priority, `keep` called every value "value", so no name for a blank was ever the right one. That is mended in commit 2ba7836,
and `tasks-priority` runs once more, 6 runs, as `fourth-mended-2`. This one is picked because it was mended, so it says nothing about the others.

## The fifth test: single jobs

Written on 2026-12-31 at 17:41 UTC, before any of these ran with any tool.

In the fourth test Matcha used about half of the AI of the others for a single job, but that were only two jobs, and 6 runs for each tool. That is too little to
tell people. So here are eight single jobs of kinds that nobody has tried with any tool. **They are single jobs because we think that Matcha is good
at those.** For tables the fourth test stays what counts, and there Playwright MCP needs less. Both have to be said together.

| Job             | Site    | What to do                                                      |
| --------------- | ------- | --------------------------------------------------------------- |
| `one-text`      | Gitea   | Change the text of an issue, which is named by its title        |
| `one-reopen`    | Gitea   | Open a closed issue again                                       |
| `one-count`     | Gitea   | How many open issues with some label are there in a repository? |
| `one-milestone` | Gitea   | Make a milestone with a title and a description                 |
| `one-due`       | Vikunja | Put in the day when a task is due                               |
| `one-note`      | Vikunja | Give a task a description                                       |
| `one-list`      | Vikunja | Which tasks of a project are not done and have some priority?   |
| `one-project`   | Vikunja | Give a project a new name                                       |

- The same four tools, versions, model and rules as in the fourth test. Three of each job (repeats 1, 2 and 3), 4 at the same time: 96 runs of an agent.
- Matcha is commit 95847b3, and it is not changed until this is over.
- The checks were tried through the API of the two sites: done is right, and not done is wrong.
- **The number that we tell people** is the average AI use at list price for a job, over the runs that are right, for each tool. Next to it stands how many
  are right and the average time. In the results stands each job too, so that everybody sees where Matcha is not the lowest.
- Whatever comes out is written down. If Matcha is not the lowest, we don't say that it is.

`python3 bench/office/run.py fifth fifth all 1,2,3 4 20`

**After it.** All 96 runs were right. [What came of it](RESULTS.md#the-fifth-test-single-jobs). In `one-text` Matcha was the worst of the four, because it did not show the
button with three dots that opens the menu of an issue: the page says nothing about it, and there is only a picture in it. Such a button is shown
now, on every site. `one-text` runs three more times with that, as `fifth-mended`. It is picked because it was mended, so it only says if that worked, and the
numbers of the fifth test stay as they are.

## Does one command for a table help?

Written on 2027-01-01 at 17:00 UTC, before any of these ran.

In the fourth test Matcha needed the most AI of all for the first table on a site. The transcripts say why: the agent had to do one row, keep it, and
then run it for the others. Each of these is a turn, and it had to read how each of them works. Now there is one command for all of that, `do` with `--each`. It is for
every site, and nothing in it knows of these jobs or of the two apps.

- Only Matcha runs, with the six tables of the fourth test and two of the jobs with 1,000 rows (`big-tasks-done`, `big-issues-file`). Repeats 1 and 2 for the
  tables, 1 for the big ones: 26 runs of an agent. Matcha is the branch `feature/one-command`.
- It is held against Matcha's own runs of the same jobs. **This is no test against the other tools.** It is there to find flaws, and Matcha may be changed after it.
- What counts: is all of it right, the AI use at list price, and the time, for a first and a second table.

`python3 bench/office/run.py one-try labels-make,issues-label,repos-read,tasks-comment,tasks-priority,tasks-delete matcha 1,2 4 6`

### After it, and once more

Written on 2027-01-01 at 17:34 UTC, before any of the runs of "once more".

24 of the 26 ran, and all were right. The two big ones did not run. What the transcripts showed, and what was changed in Matcha for every site:

- Agents read three or four more parts of the guide before they began. Now the top of the guide says that it is all they need for a table, and it is.
- Reading took the old three steps, each with a part of the guide to read. Now it is the same one command, with `--want`.
- After deleting, "Nothing came back" made agents look again. Now it says that the site only said that it worked.
- A list without a name that shows "Labels", and a field that is called "Add your comment, hit '/' for more options…", are found by the words that people see.
- Two rows that are alike can teach the same wrong thing. Now the second one is the row that is least like the first.

Once more: the same six tables and the two big jobs, repeat 1, only Matcha, 14 runs (each of the six has a first and a second table). It is there to find flaws, and it is not held against another tool.

`python3 bench/office/run.py one-more labels-make,issues-label,repos-read,tasks-comment,tasks-priority,tasks-delete,big-tasks-done,big-issues-file matcha 1 4 4`

**After it.** All 14 were right. They showed one flaw more: a list that stays open after picking in it, and many sites only save when it closes. Matcha
closes it now, on every site.

## The sixth test: 1,000 rows, and one command

Written on 2027-01-01 at 18:13 UTC, before any of these ran with any tool.

Now Matcha does a whole table with one command. Is it really two or three times as fast as the others, or only at the jobs that it was made better with? So here are
nine jobs with 1,000 rows that nobody has tried with any tool: three apps, and in each of them something to read, something to add and something to change.

| Job                   | Site    | What to do                                                   |
| --------------------- | ------- | ------------------------------------------------------------ |
| `big-issues-look`     | Gitea   | Write a table with the title and the text of each issue      |
| `big-milestones-make` | Gitea   | Make a milestone with a title and a description              |
| `big-issues-text`     | Gitea   | Give each issue a new text                                   |
| `big-tasks-look`      | Vikunja | Write a table with the title and the project of each task    |
| `big-marks-make`      | Vikunja | Make a label                                                 |
| `big-tasks-note`      | Vikunja | Give each task a description                                 |
| `big-talks-look`      | pretalx | Write a table with the title, speaker and track of each talk |
| `big-talks-make`      | pretalx | Add a talk with a title and an abstract                      |
| `big-talks-note`      | pretalx | Put a note for the organizers in each talk                   |

**Why a third app.** The AI knows Gitea and Vikunja by heart, and Matcha was made better with the help of both. pretalx 2026.2.1 plans the talks of real conferences. It was
never opened with Matcha before this was written, other than to sign in. Its pages are made by the server, and a talk is one big form, where all of it is sent again for one
small change. So it may well be a bad place for Matcha, and it is shown by itself too.

**Known before:** three of these jobs (`big-milestones-make`, `big-issues-text`, `big-tasks-note`) were in the fifth test as single jobs, with other words and only one row.

- The same four tools, versions, model and rules as in the third test: one round, 30 minutes, four agents at the same time. Two tables for each job (repeats 1 and 2): 72 runs.
- Matcha is commit 54d9d37, and it is not changed until this is over.
- A run is right only when all 1,000 rows are right and nothing else on the site is different. The checks were tried without a browser: all done is right, and one row less is wrong.
- **What we tell people,** for each tool: how many of the 18 are right, the median time, and the average AI use at list price. All 18 count: a run that is wrong or too late is slower than
  every right one in the median, and what its AI used is in the average. The numbers of only the right runs stand next to it, and so does each app and each job.
- Found while signing in to pretalx: the label of its password is not tied to the field, and Matcha shows it as "Password ()" and finds it only by that name. That is a flaw
  of the page, and Matcha could be better at it. It stays as it is until this is over.
- We say "twice as fast" only when the median of the next best tool is at least 2.0 times that of Matcha, and "three times" only from 3.0. The same goes for the AI use.
- Whatever comes out is written down, also where Matcha is slower or wrong. We ran it ourselves, and that is said with it.

`python3 bench/office/run.py sixth sixth all 1,2 4 20`

**After it.** All 72 ran. Matcha was the slowest, with one run that is wrong: [the results](RESULTS.md#the-sixth-test-1000-rows-and-one-command). It is changed now because of what
they showed, so these nine jobs and pretalx can't be a test against the others any more.

## The seventh test: two apps that Matcha has never seen

Written on 2027-01-01 at 20:57 UTC, before any of these ran with any tool, and before anybody knew which jobs they are.

Matcha lost the sixth test, and was changed because of it. So everything that it did badly there says nothing any more about how it does on other sites. Here are two
apps that it was never opened with, other than to sign in:

| App           | What it is                                  | How it is built                                       |
| ------------- | ------------------------------------------- | ----------------------------------------------------- |
| Redmine 7.0.4 | issues and projects, like Jira              | pages made by the server, in Ruby                     |
| Ghost 6.85.2  | blogs and letters to readers, like Substack | an app in the browser, which loads its data by itself |

**How they were chosen.** Both are old, well known and used by many, and they run on one computer without a server for mail or a big database. One is made in each of the two ways that
web apps are made. They were chosen before Matcha was ever opened on them, and no other app was tried and left out.

**The jobs are drawn by lot.** For each app there is a list of things that people could have to do 1,000 times: to read, to add and to change something (`LOT` in `jobs.py`).
Two of each are drawn, so 12 jobs. What draws them is the name of the commit that brings this list, and nobody can know that name before:

`python3 -c "import sys; sys.path.insert(0, 'bench/office'); import jobs; print(jobs.drawn('<that commit>'))"`

The list leaves out what the app itself can take from a CSV file, like new issues in Redmine, or members in Ghost. There the app does all the work, and no browser tool can be better at it.

- One table of 1,000 rows for each job, and the same four tools, versions, model and rules as in the sixth test: 48 runs. More kinds of jobs say more than the same ones twice.
- Matcha is commit f6fda54, and it is not changed until this is over.
- A run is right only when all 1,000 rows are right, and nothing else in the app is different. The checks are tried without any of the tools first.
- **What we tell people,** for each tool: how many of the 12 are right, the median time, and the average AI use at list price. All 12 count. A run that is wrong or too late is slower than
  every right one in the median, and what its AI used is in the average. The numbers of only the right runs stand next to it, and so does each app and each job.
- We say "twice as fast" only when the median of the next best tool is at least 2.0 times that of Matcha, and "three times" only from 3.0. The same goes for the AI use.
- **Known before:** whoever wrote this has seen pictures of four pages of these apps, to see if the data is in there. Since the sixth test, Matcha was practised on WordPress with
  WooCommerce, and on the nine jobs of that test.
- Whatever comes out is written down, also where Matcha is slower or wrong. We ran it ourselves, and that is said with it.

**What the lot gave.** The list came with commit `b7c2c6891bab67a6f6e7f354f6b1aa205a66dbfb`, and that name drew these, written down on 2027-01-01 at 21:08 UTC, before any of them ran with a tool:

| App     | To read                                  | To add                                  | To change                 |
| ------- | ---------------------------------------- | --------------------------------------- | ------------------------- |
| Redmine | subject, priority and assignee of issues | a comment on issues                     | the priority of issues    |
| Redmine | the text of pages of the wiki            | versions with a name and a description  | the description of issues |
| Ghost   | name and description of tags             | drafts of pages with a title and a text | the title of posts        |
| Ghost   | title and tag of posts                   | drafts of posts with a title and a text | the name of tags          |

`SEVENTH` in `jobs.py` has their names, and what the agents are told is in `text()` there. The checks were tried like this: with all 1,000 rows each of the 12 says "right", and with one row less,
or with nothing done, each says "wrong". Three rows of each job were also done by hand-written clicks, without any of the four tools, and those are right too. This found two mistakes in the checks,
which are mended: a post also shows the new name of its tag, and for "nobody is the assignee" both an empty cell and the "-" of the page are right. Whoever wrote this saw some of the pages while doing so. Matcha is still
commit f6fda54.
