![Your agent does the web. You drink the matcha.](assets/matcha-banner.png)

# Matcha

**A web browser that agents drive with commands.** It runs on your own machine or server, and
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

## The idea

**The agent is in charge.** People almost never touch Matcha, so nothing in it waits for a person.

- **No setup.** The first command starts the browser. It stays signed in, and rests when nobody uses it.
- **Nothing kept from the agent, except secrets.** Every command says what happened. Every error says what to
  type next.
- **Signed in, unseen.** The agent says `sign-in github`. Matcha types the password, the one-time code or the
  passkey. The agent never sees any of them. Every site does this in its own way, so
  [a few lines can say how](docs/12-manifests.md#signing-in-and-up).
- **Not sure? Then it changes nothing.** Matcha says what it sees, and the agent decides.
- **A fresh browser per job.** One command gives a job its own browser, signed in to the sites it needs and
  nothing else.
- **Blind mode.** A page is a form with blanks. Say once what a page says, and Matcha reads every page like it,
  often from the site's own data. It sees how you change something, and does it for you next time.
- **A person only when needed.** For a code on your phone or a real decision, the agent sends you a
  link. You help, and it carries on.
- **You say what agents may see.** `matcha censor linkedin.com image email` hides photos and email addresses there: on
  pages, in screenshots and in data. The agent can still click on them. [How that works](docs/12-manifests.md).
- **Do it once, and it is one command.** An agent searches a site, and types `matcha keep t1 find words=tea`. Matcha works
  out how the site was asked, tries that without the page, and from then on every agent has
  `matcha run shop.example.com find words=coffee`. No code to write. [How it is sure](docs/12-manifests.md#kept-from-what-you-did).
- **Shortcuts.** That works for steps too: `matcha run linkedin.com message person=jane-doe text="Hi"`. Many need no page at
  all: they
  [ask the site for its data](docs/12-manifests.md#asking-for-data), or [send it a change](docs/12-manifests.md#sending-a-change).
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

For a newer version, run that line again. To take Matcha away, type `matcha stop`, and delete `~/.local/bin/matcha`,
`~/.local/share/matcha` and `~/.cache/matcha`, or `~/Library/Caches/matcha` on a Mac. Your logins and your vault are in
`~/.matcha`.

## Give it to your agent

Put this in your agent's instructions, or copy [`skills/matcha`](skills/matcha/SKILL.md):

> For anything on the web, use the `matcha` command. Run `matcha docs` first.

That is all. The [guide](apps/cli/guide.md) is built in, so it always matches the version you have.

## Your own vault

`matcha vault` gives you a link to a page with everything in the vault. The first time, you pick a password. Then you can
search, change and delete, and bring in the logins you have in your browser or another password manager.
[More about it](docs/07-when-a-person-helps.md#the-vault-page).

## On a server

Run Matcha there, and let agents reach it from elsewhere.

```sh
# On the server
matcha password                                         # yours, for the vault. Agents never need it
matcha serve --address https://matcha.example.com
matcha key new my-agent                                 # prints a key
```

```sh
export MATCHA_URL=https://matcha.example.com MATCHA_KEY=…   # where the agent is
matcha status
```

Matcha only listens on its own machine. Put Tailscale, or a web server with https, in front of it.

An agent with no command line can use MCP at `/mcp`, with the same key and the same commands.

## Settings

| Variable                         | What it does                                            |
| -------------------------------- | ------------------------------------------------------- |
| `MATCHA_URL`, `MATCHA_KEY`       | Use a Matcha on a server                                |
| `MATCHA_ENV`                     | The environment to use when a command doesn't say       |
| `MATCHA_HOME`                    | Where everything is kept. Normally `~/.matcha`          |
| `MATCHA_ADDRESS`                 | How people reach this Matcha. Same as `serve --address` |
| `MATCHA_VAULT_KEY`               | The code in `vault.key`, kept somewhere else            |
| `MATCHA_CHROMIUM`                | Use this Chromium, not the downloaded one               |
| `MATCHA_ALLOW_PRIVATE_NETWORK=1` | Lets agents open `localhost` and private addresses      |
| `MATCHA_UNSAFE_NO_SANDBOX=1`     | For testing only. See [security](docs/08-security.md)   |

The last five are for Matcha itself. Set them before it starts, or run `matcha stop` first.

After an update, run `matcha stop` once. The next command starts the new Matcha.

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
| [Decisions](docs/decisions.md)                           | Every big choice, and why                   |

## Licence

Apache-2.0.
