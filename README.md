# Matcha

**A web browser that agents drive with commands.** It runs on your own machine or server, and
keeps your logins there too.

> Status: early. Private for now. See [what works today](docs/10-roadmap.md).

```sh
matcha open news.ycombinator.com      # tab t1, and the page as text, with refs like e19
matcha click t1 e19                   # says what changed, or shows the new page
matcha look t1 --find "comments"      # only the lines about one thing
```

## The idea

**The agent is in charge.** People almost never touch Matcha, so nothing in it waits for a person.

- **No setup.** The first command starts the browser. It stays signed in, and rests when nobody uses it.
- **Nothing kept from the agent, except secrets.** Every command says what happened. Every error says what to
  type next.
- **Safe secrets.** The agent says "fill `github` here". It never sees the password.
- **Blind mode.** If Matcha knows a site, one command gets the answer with no clicking.
- **A person only when needed.** For a code on your phone or a real decision, the agent sends you a
  link. You help, and it carries on.

## Try it

You need Node 22.18 or newer, and pnpm.

```sh
pnpm install
pnpm browser:install                                        # downloads Chromium
ln -s "$PWD/apps/cli/src/main.ts" ~/.local/bin/matcha       # any folder on your PATH
matcha open example.com
```

If Chromium says its sandbox is blocked, read [the sandbox note](docs/08-security.md#the-chromium-sandbox).

## Give it to your agent

Put this in your agent's instructions, or copy [`skills/matcha`](skills/matcha/SKILL.md):

> For anything on the web, use the `matcha` command. Run `matcha docs` first.

That is all. The [guide](apps/cli/guide.md) is built in, so it always matches the version you have.

## On a server

Run Matcha there, and let agents reach it from elsewhere.

```sh
matcha serve --address https://matcha.example.com      # on the server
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
| `MATCHA_PASSPHRASE`              | Locks the vault with your own words, not a made-up key  |
| `MATCHA_CHROMIUM`                | Use this Chromium, not the downloaded one               |
| `MATCHA_ALLOW_PRIVATE_NETWORK=1` | Lets agents open `localhost` and private addresses      |
| `MATCHA_UNSAFE_NO_SANDBOX=1`     | For testing only. See [security](docs/08-security.md)   |

The last five are for Matcha itself. Set them before it starts, or run `matcha stop` first.

## Work on Matcha

**Start with [the architecture](ARCHITECTURE.md).** It shows how the parts fit, and walks you through a first change.
Then see [contributing](CONTRIBUTING.md).

## Read the design

|                                                          |                                            |
| -------------------------------------------------------- | ------------------------------------------ |
| [1. What and why](docs/01-what-and-why.md)               | The idea, and the words we use             |
| [2. Architecture](ARCHITECTURE.md)                       | The parts and how they connect             |
| [3. Environments](docs/03-environments.md)               | Logins, tabs, saving and restoring         |
| [4. Commands](docs/04-commands.md)                       | How commands are designed                  |
| [5. Vault and hiding](docs/05-vault-and-hiding.md)       | How secrets stay secret                    |
| [6. Blind mode](docs/06-blind-mode.md)                   | Cheat sheets and shortcuts                 |
| [7. When a person helps](docs/07-when-a-person-helps.md) | The rare fallback                          |
| [8. Security](docs/08-security.md)                       | What we protect against, and what we don't |
| [9. Building on Matcha](docs/09-building-on-matcha.md)   | Swapping parts without forking             |
| [10. Roadmap](docs/10-roadmap.md)                        | What is built, what is next                |
| [Decisions](docs/decisions.md)                           | Every big choice, and why                  |

## Licence

Apache-2.0.
