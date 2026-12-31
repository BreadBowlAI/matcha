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

**Known before:** Matcha was made better with the help of `issues-file` and `issues-read`, on another copy of this data: two
faults were found and fixed that way. The other jobs were not tried with any tool before the test. The two are shown apart from the
others, so everybody can see if that matters.

## The same for all

- Model: claude-sonnet-5-6 with its usual settings, a new agent for each job.
- The browser runs already, and is signed in.
- The same words for the job. Only the name of the tool, and where its maker's guide for agents is, are different.
- What an agent may do without anybody watching is kept small: the command of its tool, a few that only read (`cat`, `head`,
  `tail`, `grep`, `ls`, `echo`, `sleep`), and files in its own work folder. It has no free terminal, so no shell loops and no Python.
- All that a tool offers itself is allowed, also code and loops: `run-code` with a file for Playwright CLI, `browser_run_code` for
  Playwright MCP, `batch` and `eval` for agent-browser, `all` and `run --each` for Matcha.
- **What that means for the result:** with a free terminal, an agent could make a long script out of a table with a small program,
  and here it has to write the rows out. That helps tools that can read a table. It has to be said next to every number.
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
