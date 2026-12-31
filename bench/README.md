# How fast is Matcha?

Three tests, each with its plan, its results and the scripts to do it again. The plans were written before the results. What Matcha loses
is in there too. The makers of Matcha ran all of them, so don't take our word for it: run them.

| Test                   | The question                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| [Speed](speed/)        | How long does the same table take by itself, without any AI?                              |
| [Office jobs](office/) | How long does an AI agent take for a boring job, with each browser tool, and is it right? |
| [MiniWoB++](miniwob/)  | The same for a known benchmark with small tasks, that others made                         |

Nothing in Matcha is written for a test. When a test shows that Matcha is slow or wrong somewhere, that is mended for all sites,
and then only jobs that nobody has tried before count as new.

## Do it again

It needs Linux on x64, Node 22.18, Python 3.11, and Matcha's Chromium. The jobs for agents also need Claude Code, signed in, and
they use your plan. Everything goes in one folder: `$MATCHA_BENCH`, or `~/.cache/matcha-bench`.

```sh
pnpm install
python3 bench/sites/setup.py                              # gets the two web apps and the other tools
mkdir -p ~/.cache/matcha-bench/matcha && cd ~/.cache/matcha-bench/matcha
curl -fLO https://github.com/BreadBowlAI/matcha/releases/latest/download/matcha.tgz && tar xzf matcha.tgz && cd -

python3 bench/speed/race.py 3 1000 race.jsonl tick,file   # speed: 3 tries with 1,000 rows. It takes about 40 minutes
python3 bench/office/run.py mine all all 1,2,3 4 30       # office jobs: 3 tables for each, 4 at once, at most $30 at list price
python3 bench/office/run.py big big all 1,2,3 4 45        # the same with 1,000 rows
python3 bench/office/report.py ~/.cache/matcha-bench/results.jsonl mine
```

The web apps run on your computer, with a test account, and nobody else can reach them. Only for that, Chromium runs without its
sandbox here, with all tools alike.
