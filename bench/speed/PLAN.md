# The race: the plan

Written on 2026-12-31, before the runs that count. What was tried before is at the end.

**The question.** Matcha sees a job once on the page. After that `matcha run <site> <job> --each table.csv` does it for a
whole table without a page. How much time does that save against a script that goes through the pages? No AI takes part:
this is only about how fast the work itself goes.

## The jobs

| Job  | Site               | Rows  | What has to happen for each row             |
| ---- | ------------------ | ----- | ------------------------------------------- |
| tick | Vikunja, to-dos    | 1,000 | open the task, mark it as done              |
| file | Gitea, like GitHub | 1,000 | file an issue with a title and a text       |
| read | Gitea              | 250   | look up the title and the state of an issue |

Both sites are real open-source programs that run on the same computer. So the internet takes no time here. On a site that is
far away everybody waits longer, and a page asks for many more files than a request does.

## The ways

- **pages-1**: a Playwright script, one page after the other. It goes on as soon as the next thing is there, and its browser
  is open and warm before the clock starts.
- **pages-4**: the same script with four pages at once.
- **matcha**: the whole command, from its start to its end. It learned the job before the clock started. How long that took is
  measured too, and is given with the result.
- **alone**: the bare requests with nothing around them, six at once. It is how fast the site is. Somebody who reads the
  site's code and writes a program for it gets this.

## What counts

- Tick and file: three tries for each way. Read: five. Each try gets a fresh copy of the site and another table, and the order
  is mixed.
- A try is right only when the site's own data has exactly what the table asks for, and nothing else is different.
- The time of a way is the median of its tries. All tries are in `results.jsonl`, wrong ones too.
- The number that we tell people first is **tick, matcha against pages-1**. Next to it stand the same number for file, and
  the one against pages-4. When a job comes out badly, it is shown the same way.
- The film shows the try in the middle of each way, with the moments when each task was done in the site's data.

## What this doesn't say

- It says nothing about how fast an AI is with Matcha. That is the test in `../office`.
- A person who knows these sites could do some of it in another way, for example tick tasks off in a list instead of opening
  each one, or use the site's API. The last one is `alone`.
- Not every form can be kept as a request. For one that can't, Matcha goes through the page too, and is about as fast as a
  script.

## Tried before this was written

To see that the scripts work: one try of tick and file with 8 rows for each way (tick 2.9 s, 1.0 s, 0.16 s and 0.06 s), and
two tries of tick with 1,000 rows for matcha (3.4 s, 3.3 s) and alone (2.8 s, 2.7 s). On a busy computer, file with 1,000 rows
took matcha 17.0 s and alone 14.2 s. Because of these, tick is the job that we name first: we know that it is the better one.
That is why file has to stand next to it.

## One command, and nothing before it

Written on 2027-01-01 at 17:00 UTC, before the runs that count.

In the race above, Matcha did the job once and kept it before the clock started. Now `do` takes a table itself: it does the first rows on the page, and
sends the others the way that the page sent those. So there is a new way, **one**: that single command, from its start to its end. Nobody did
or kept anything on this site before. The browser runs and is signed in, as with the script.

- Tick and file with 1,000 rows, three tries each, and **matcha** runs again next to it in mixed order. The scripts don't run again: they have not changed,
  and it is the same computer. Their times are the ones above.
- What counts as right is the same. What we tell people is the median for **one** against pages-1 and pages-4, for both jobs.
- We expect it to be about 2 seconds slower than **matcha**, because it has to open pages for the first rows. Tried before this was written: one try of
  each with 8 rows, 2.4 and 2.3 seconds.

`python3 bench/speed/race.py 3 1000 race.jsonl tick,file one,matcha`
