# The race: the results

Run on 2026-12-31, by the makers of Matcha, after [the plan](PLAN.md) was written. Matcha is commit 3678c81. Every try is in
[`results.jsonl`](results.jsonl), and **all 44 of that day are right**: the site's own data had exactly what the table asked for, and nothing else.

## 1,000 rows

The middle one of three tries, and all of them in brackets.

| Way                             | Tick off a task (Vikunja)    | File an issue (Gitea)        |
| ------------------------------- | ---------------------------- | ---------------------------- |
| **Matcha**, one command         | **3.2 s** (3.2, 3.2, 3.3)    | **9.2 s** (9.0, 9.2, 9.4)    |
| Playwright script, 4 pages      | 2 min 8 s (122, 128, 129 s)  | 42 s (41, 42, 42)            |
| Playwright script, 1 page       | 6 min 52 s (401, 412, 464 s) | 2 min 11 s (130, 131, 131 s) |
| The bare requests, nothing else | 2.8 s (2.6, 2.8, 2.8)        | 7.2 s (7.1, 7.2, 7.2)        |

So Matcha is **127 times** as fast as the script with one page at ticking off, and 39 times as fast as the one with four. At filing it is
14 and 4.5 times.

## One command, and nothing before it

Run on 2027-01-01, after its own part of [the plan](PLAN.md#one-command-and-nothing-before-it). In the race above, Matcha did the job once and kept it before the
clock started. Here nothing was prepared: `do` with `--each` does the first rows on the page, and then the others without a page. The time is the whole command.

| Way                                       | Tick off a task (Vikunja) | File an issue (Gitea)         |
| ----------------------------------------- | ------------------------- | ----------------------------- |
| **Matcha**, one command, nothing prepared | **5.6 s** (5.6, 5.6, 5.6) | **11.3 s** (11.3, 11.3, 11.3) |
| Matcha, with what was kept before         | 3.4 s (3.4, 3.4, 3.4)     | 9.5 s (9.4, 9.5, 9.6)         |

So with nothing prepared it is **74 times** as fast as the script with one page at ticking off, and 23 times as fast as the one with four. At filing it is 12 and 3.7
times. The scripts are the ones above and did not run again.

This is the version after the last changes to Matcha. It ran once before those, right after the plan was written, and came out the same: 5.5 and 11.2 seconds. Both are in
`results.jsonl`, as `one-command` and `one-command-final`, and all 24 tries are right.

## 250 lookups

The middle one of five tries.

| Way                             | Read the title and the state of an issue (Gitea) |
| ------------------------------- | ------------------------------------------------ |
| **Matcha**, one command         | **2.3 s**                                        |
| Playwright script, 4 pages      | 4.3 s                                            |
| Playwright script, 1 page       | 13.2 s                                           |
| The bare requests, nothing else | 2.0 s                                            |

That is 5.7 and 1.9 times as fast. The gap is small because such a page needs little: all of it is in the first answer.

## Why is the gap so different?

It is as big as what a page needs around the one thing that you want. To tick off a task by hand, the browser loads a whole app, asks for the
task, its comments and its labels, and draws all of it. What ticks it off is one small question to the site. Matcha saw that question when
the button was pressed, and from then on asks only that. A page of Gitea is small, so there is less to leave out.

The last line is how fast the site itself is. Nothing can be much faster than that without asking more at the same time, and Matcha never
asks for more than six things at once: a browser does the same.

## To be fair

- **Matcha needs to see it once.** Doing one on the page and keeping it took 1.2 s for ticking off, 1.1 s for filing and 0.6 s for reading,
  before the clock started.
- **A program that someone writes for this site is as fast as the last line.** What Matcha adds is that nobody has to: no reading of the site's
  code, no login token in a script.
- **The site ran on the same computer.** Over the internet both would take longer.
- **The script opens each task.** In a list one could tick off many without opening them. Nobody measured that.
- **Not every form can be kept.** When a request would write over what others have there, Matcha refuses, and goes through the page. Then
  it is about as fast as a script.
- The computer has 32 cores and did little else. How busy it was, after each try, is in the file.
