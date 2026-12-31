# Small tasks: MiniWoB++

MiniWoB++ is a known benchmark that others made: small pages with one task each, like "pick the 3rd of May" or "forward the mail
from Ada to Bo". An AI agent got each task with one of the browser tools, and had one try. Always the same model (claude-sonnet-5-6), the same prompt and the same
Chromium. The page itself says if it was right.

**The makers of Matcha ran this test.** The [plan](PLAN.md) was written first. Every job is in [results.jsonl](results.jsonl).

## What came out

**On the 36 tasks that nobody had looked at (108 jobs for each tool), Matcha as a plug-in was the fastest of the seven, and used the least AI.** The next
fastest, Playwright MCP, needed 15.6 seconds for a task, and Matcha 12.0. On the tasks that both got right, that is 23% less time (between 19% and 28%).

**It was not more often right.** Most tools got 99 of 108. Eight of the nine others can't be won here by any tool, or are quicker than any of them.

**Matcha's command line is slower than Playwright MCP** on such small tasks: by 9% to 13% on the tasks that both got right, with 17% to 19% more AI use. An agent reads a guide first there, and that
is a big part of such a short job.

These are small practice pages, not real websites. For longer jobs, see [the office jobs](../office/).

## Tasks that nobody had looked at, with Matcha as a plug-in too (Matcha 71a6078)

| Tool                               | Right     | Time       | AI use at list price | Calls |
| ---------------------------------- | --------- | ---------- | -------------------- | ----- |
| **Matcha, plug-in (`matcha mcp`)** | 99 of 108 | **12.0 s** | **$0.032**           | 3.6   |
| Playwright MCP 0.0.88              | 99 of 108 | 15.6 s     | $0.039               | 7.3   |
| Chrome DevTools MCP 1.17.0         | 98 of 108 | 16.1 s     | $0.050               | 8.2   |
| **Matcha, command line**           | 99 of 108 | 16.5 s     | $0.047               | 6.9   |
| agent-browser 0.45.1               | 96 of 108 | 19.8 s     | $0.070               | 7.6   |
| Playwright CLI 0.1.27              | 99 of 108 | 22.8 s     | $0.067               | 6.5   |
| Browser Use CLI 1.0.12             | 98 of 108 | 42.6 s     | $0.070               | 7.1   |

## The round before, on 40 other tasks (Matcha 067fa29, command line)

| Tool                       | Right      | Time   | AI use at list price | Calls |
| -------------------------- | ---------- | ------ | -------------------- | ----- |
| Playwright MCP 0.0.88      | 117 of 120 | 12.1 s | $0.035               | 7.1   |
| **Matcha, command line**   | 117 of 120 | 14.0 s | $0.043               | 6.4   |
| agent-browser 0.45.1       | 119 of 120 | 14.9 s | $0.066               | 7.2   |
| Chrome DevTools MCP 1.17.0 | 110 of 120 | 16.9 s | $0.051               | 8.6   |
| Playwright CLI 0.1.27      | 119 of 120 | 17.4 s | $0.066               | 7.0   |
| Browser Use CLI 1.0.12     | 114 of 120 | 46.9 s | $0.064               | 6.9   |

Two tools were right more often than Matcha here. Both of Matcha's own faults were mended after that round.

## What to know before you compare

- The computer was busy with other work in both rounds. That hit all tools alike, because the order was drawn at random. In a quiet moment all would be faster.
- Browser Use opens its page in a background tab. There, each mouse move took 5 seconds on this computer, also without our test. A different computer may show better times.
- Closed browsers like Atlas, Comet or Dia are missing: they bring their own model, and can't be run in the same way.

## Do it again

After the set-up in [the main page](../README.md#do-it-again):

```sh
python3 bench/miniwob/run.py mine fresh all 201,202,203 4 40      # 756 jobs, at most $40 at list price
python3 bench/miniwob/report.py ~/.cache/matcha-bench/miniwob.jsonl mine matcha-mcp
```
