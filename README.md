![Your agent does the web. You drink the matcha.](assets/matcha-banner.png)

# Matcha

**A web browser that agents drive with commands.** It runs on your own machine, and
keeps your logins there too.

> **Early.** It works, but nobody from outside has reviewed its security yet. Don't give it your most important
> accounts. See [what works today](docs/10-roadmap.md).

```sh
matcha open news.ycombinator.com      # tab t1, and the page as text, with refs like e19
matcha click t1 e19                   # says what changed, or shows the new page
matcha look t1 --find "comments"      # only the lines about one thing
```

A whole form or order in one command, with the names that the page shows:

```sh
matcha do shop.example.com "Tea pot > Add to cart" Cart "First name=Ada" "Check out" see:Total
```

Several jobs at the same time, and all answers together:

```sh
matcha all <<'END'
pub.dev/packages/{http,path,dio} version likes
do shop.example.com "Tea pot > Add to cart" Cart see:Total
END
```

Files go both ways, and a picture shows what words can't:

```sh
matcha download t1 "Invoice May" "Invoice June"   # saves them, and says where
matcha upload t1 Resume cv.pdf                    # gives a file to the page
matcha screenshot t1                              # a chart or a map, with secrets covered
```

And to read or change one page, without looking at it:

```sh
matcha github.com/nodejs/node/issues/58000 title state     # name a blank to read it
matcha github.com/me/shop/issues/7 state=Closed            # give it a value to change it
```

## How fast

**1,000 tasks ticked off in 3.2 seconds.** Do one on the page and keep it. Then one command does the rest, without a page:

```sh
matcha do todo.example.com/tasks/7 "Mark task done!" see:"Mark as undone"
matcha keep t1 done id=7
matcha run todo.example.com done --each tasks.csv
```

| 1,000 times                  | Tick off a task | File an issue |
| ---------------------------- | --------------- | ------------- |
| **Matcha**                   | **3.2 s**       | **9.2 s**     |
| A script, four pages at once | 2 min 8 s       | 42 s          |
| A script, one page at a time | 6 min 52 s      | 2 min 11 s    |

All rows were right, each time. We measured that ourselves, on one computer, with two real open-source apps on it.

When an AI does the work, most of the time goes by while it thinks, and then Matcha is not always the fastest. We gave Claude big
tables and a browser tool, three times with other jobs. These are the middle ones of all runs. Only one run was wrong, in the second
test, and that was one with Matcha:

| Tables of 1,000 rows, done by Claude | Matcha | Playwright MCP | Playwright CLI | agent-browser |
| ------------------------------------ | ------ | -------------- | -------------- | ------------- |
| Two apps, four jobs                  | 32 s   | 51 s           | 53 s           | 102 s         |
| Three apps, nine jobs                | 283 s  | 46 s           | 49 s           | 102 s         |
| Two apps it had never seen, 12 jobs  | 151 s  | 45 s           | 60 s           | 88 s          |

[Automations](docs/14-automations.md) are new since then, and made because of what we lost there. They are not in this table yet.
[Every run is here](bench/README.md), and how to do it again.

## The idea

**The agent is in charge.** People almost never touch Matcha, so nothing in it waits for a person.

- **No setup.** The first command starts the browser. It stays signed in, and rests when nobody uses it.
- **Nothing kept from the agent, except secrets.** Every command says what happened. Every error says what to
  type next.
- **Signed in, unseen.** The agent says `sign-in github`. Matcha types the password, the one-time code or the
  passkey. The agent never sees any of them. Every site does this in its own way, so
  [a few lines can say how](docs/12-manifests.md#signing-in-and-up).
- **Keys for your code, unseen.** A site shows a new API key, and Matcha hides it. `matcha secret write .env STRIPE_KEY=stripe`
  puts the real one in your `.env`, and the agent never has to read it. This works for AWS too, with both of its keys.
  [What that does, and what not](docs/05-vault-and-hiding.md#keys-in-a-file).
- **Not sure? Then it changes nothing.** Matcha says what it sees, and the agent decides.
- **A fresh browser per job.** One command gives a job its own browser, signed in to the sites it needs and
  nothing else.
- **Blind mode.** A page is a form with blanks. Say once what a page says, and Matcha reads every page like it,
  often from the site's own data. It sees how you change something, and does it for you next time.
- **A person only when needed.** Is the agent stuck at a sign-in? Then an ordinary window opens on your computer. Do your
  part and close it, and the agent carries on. Not there? It sends you a link, for your phone.
  [How that works](docs/07-when-a-person-helps.md#one-browser).
- **You say what agents may see.** `matcha censor linkedin.com image email` hides photos and email addresses there: on
  pages, in screenshots and in data. The agent can still click on them. [How that works](docs/12-manifests.md).
- **Do it once, and it is one command.** An agent searches a site, and types `matcha keep t1 find words=tea`. Matcha works
  out how the site was asked, tries that without the page, and from then on every agent has
  `matcha run shop.example.com find words=coffee`. No code to write. [How it is sure](docs/12-manifests.md#kept-from-what-you-did).
- **A hundred times is one command too.** `matcha run crm.example.com add-lead --each leads.csv` does it for every row of a
  table. The first row goes alone, and nothing is sent twice. [How that works](docs/12-manifests.md#for-every-row-of-a-table).
- **Shortcuts.** That works for steps too: `matcha run linkedin.com message person=jane-doe text="Hi"`. Many need no page at
  all: they
  [ask the site for its data](docs/12-manifests.md#asking-for-data), or [send it a change](docs/12-manifests.md#sending-a-change).
- **Automations.** For a job that has to decide on the way, your agent writes a few lines of TypeScript, and
  `matcha run invoices.ts month=2027-01` does them. That code runs in an empty room, with no files, no internet and no
  passwords. All it can do is ask Matcha. [How that works](docs/14-automations.md).
- **Some things are only yours.** Put your bank login in the vault as _only me_. An agent has to ask, and you unlock it
  for that one job.

## Keys and sessions

One question decides where everything lives: **if it gets lost, can signing in again bring it back?**

| No: a **key**, in the vault                   | Yes: a **session**, in an environment |
| --------------------------------------------- | ------------------------------------- |
| Passwords, setup keys, passkeys, API keys     | Cookies, site data, open tabs         |
| Kept once, used by name, only on its own site | Copied, split by site, thrown away    |

```sh
matcha env new job --from main --site github.com --temporary   # a browser signed in to GitHub only
matcha sign-in github --env job                                # if GitHub ever asks again
matcha exec -- node pay.js                                     # a program that uses a key it never has
matcha secret write .env STRIPE_KEY=stripe                     # or the real key, for code that needs it
```

More in [environments](docs/03-environments.md) and [the vault](docs/05-vault-and-hiding.md).

## Try it

You need Linux or a Mac, and Node 22.18 or newer. On Windows, try it inside WSL.

```sh
curl -fsSL https://github.com/BreadBowlAI/matcha/releases/latest/download/install.sh | sh
matcha open example.com
```

The first line gets Matcha and Chromium, and tries them out. It never asks for your password. If your system is in the
way, like Ubuntu is with [Chromium's sandbox](docs/08-security.md#the-chromium-sandbox), it says what to type.
[The script](apps/install/src/install.sh) is short, and starts with what goes where.

On Linux, also install `xvfb`, like with `sudo apt install xvfb`. Then the browser has a window that nobody sees. Many sites
stop one that has none.

For a newer version, type `matcha update`. In 0.4.0 and older that is not there yet: run the first line once more.

To take Matcha away, type `matcha stop`, and delete `~/.local/bin/matcha`, `~/.local/share/matcha` and `~/.cache/matcha`,
or `~/Library/Caches/matcha` on a Mac. Your logins and your vault are in `~/.matcha`.

## Give it to your agent

Put this in your agent's instructions, or copy [`skills/matcha`](skills/matcha/SKILL.md):

> For anything on the web, use the `matcha` command. Run `matcha docs` first.

That is all. The [guide](apps/cli/guide.md) is built in, so it always matches the version you have.

Does your agent take tools (MCP)? Then give it Matcha as one. It has the same commands, needs no instructions, and is the best way
when your agent writes [programs](docs/14-automations.md):

```sh
claude mcp add --scope user matcha -- matcha mcp      # in Claude Code
```

For other agents, let their settings start `matcha mcp`. [More about it](docs/04-commands.md#http-and-mcp).

## Your own vault

`matcha vault` gives you a link to a page with everything in the vault. The first time, you pick a password. Then you can
search, change and delete. You can import the logins you have in your browser or another password manager, tag them by
project, and export all of them or just one tag. [More about it](docs/07-when-a-person-helps.md#the-vault-page).

## Settings

| Variable                         | What it does                                          |
| -------------------------------- | ----------------------------------------------------- |
| `MATCHA_ENV`                     | The environment to use when a command doesn't say     |
| `MATCHA_HOME`                    | Where everything is kept. Normally `~/.matcha`        |
| `MATCHA_VAULT_KEY`               | The code in `vault.key`, kept somewhere else          |
| `MATCHA_CHROMIUM`                | Use this Chromium, not the downloaded one             |
| `MATCHA_ALLOW_PRIVATE_NETWORK=1` | Lets agents open `localhost` and private addresses    |
| `MATCHA_NO_UPDATE_CHECK=1`       | Never asks GitHub if there is a newer Matcha          |
| `MATCHA_UNSAFE_NO_SANDBOX=1`     | For testing only. See [security](docs/08-security.md) |

The last five are for Matcha itself. Set them before it starts, or run `matcha stop` first.

There is nothing to start or to set up: Matcha starts by itself, and only this computer can reach it. Are your agents on
another machine? Then see [Matcha on a server](docs/13-on-a-server.md).

## Work on Matcha

**Start with [the architecture](ARCHITECTURE.md).** It shows how the parts fit, and walks you through a first change.
Then see [contributing](CONTRIBUTING.md).

## Read the design

|                                                          |                                             |
| -------------------------------------------------------- | ------------------------------------------- |
| [1. What and why](docs/01-what-and-why.md)               | The idea, and the words we use              |
| [2. Architecture](ARCHITECTURE.md)                       | The parts and how they connect              |
| [3. Environments](docs/03-environments.md)               | Keys and sessions, copying, saving          |
| [4. Commands](docs/04-commands.md)                       | How commands are designed                   |
| [5. Vault and hiding](docs/05-vault-and-hiding.md)       | How secrets stay secret                     |
| [6. Blind mode](docs/06-blind-mode.md)                   | Pages as forms with blanks                  |
| [7. When a person helps](docs/07-when-a-person-helps.md) | The rare fallback                           |
| [8. Security](docs/08-security.md)                       | What we protect against, and what we don't  |
| [9. Building on Matcha](docs/09-building-on-matcha.md)   | Swapping parts without forking              |
| [10. Roadmap](docs/10-roadmap.md)                        | What is built, what is next                 |
| [11. Vault protocol](docs/11-vault-protocol.md)          | The password manager, here and in the cloud |
| [12. Manifests](docs/12-manifests.md)                    | What agents may see, and shortcuts          |
| [13. On a server](docs/13-on-a-server.md)                | Only when agents are on another machine     |
| [14. Automations](docs/14-automations.md)                | Programs that use websites                  |
| [Decisions](docs/decisions.md)                           | The big choices, and why                    |

## Licence

Apache-2.0.
