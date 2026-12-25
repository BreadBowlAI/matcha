# Matcha

**A headless browser made for AI agents.** Runs on your own server. Keeps your logins there too.

> Status: early scaffold. Private for now. See [what works today](docs/10-roadmap.md).

```
 Agent  ──►  Matcha  ──►  Chromium
                │
                ├── Environments   logins and state, packaged up
                ├── Vault          secrets the agent can use but never see
                └── Cheat sheets   shortcuts that skip the clicking
```

## Four ideas

1. **Clear.** The agent sees the real state of every tab, and decides what to do next.
2. **Environments.** Cookies, storage and secret access travel together. Close one, open it later, still signed in.
3. **Safe secrets.** The agent says "fill `aws-prod-key` here". It never sees the key.
4. **Blind mode.** If Matcha knows a site, it skips the clicking and goes straight to the answer.

## Try it

You need Node 22.18 or newer, and pnpm.

```sh
pnpm install
pnpm browser:install                  # downloads Chromium
pnpm matcha env create work
pnpm matcha key create my-agent --env work
pnpm matcha serve
```

Then connect an agent. For Claude Code:

```sh
claude mcp add --transport http matcha http://127.0.0.1:4319/mcp \
  --header "Authorization: Bearer <the key>"
```

To give the agent a login, pick one:

```sh
pnpm matcha login work https://github.com          # sign in by hand, in a window
pnpm matcha vault add github --env work --site github.com --username sam
```

If Chromium says its sandbox failed, read [the sandbox note](docs/08-security.md#the-chromium-sandbox).

## Settings

| Variable                         | What it does                                          |
| -------------------------------- | ----------------------------------------------------- |
| `MATCHA_HOME`                    | Where everything is kept. Normally `~/.matcha`        |
| `MATCHA_PASSPHRASE`              | Opens the vault. Leave it out and Matcha asks         |
| `MATCHA_CHROMIUM`                | Use this Chromium instead of the downloaded one       |
| `MATCHA_ALLOW_PRIVATE_NETWORK=1` | Lets agents open `localhost` and private addresses    |
| `MATCHA_UNSAFE_NO_SANDBOX=1`     | For testing only. See [security](docs/08-security.md) |

## Read the design

|                                                        |                                            |
| ------------------------------------------------------ | ------------------------------------------ |
| [1. What and why](docs/01-what-and-why.md)             | The idea, and the words we use             |
| [2. Architecture](docs/02-architecture.md)             | The parts and how they connect             |
| [3. Environments](docs/03-environments.md)             | Logins, tabs, saving and restoring         |
| [4. Agent API](docs/04-agent-api.md)                   | What an agent can see and do               |
| [5. Vault and hiding](docs/05-vault-and-hiding.md)     | How secrets stay secret                    |
| [6. Blind mode](docs/06-blind-mode.md)                 | Cheat sheets and shortcuts                 |
| [7. Live view](docs/07-live-view.md)                   | Watching and taking over                   |
| [8. Security](docs/08-security.md)                     | What we protect against, and what we don't |
| [9. Building on Matcha](docs/09-building-on-matcha.md) | Swapping parts without forking             |
| [10. Roadmap](docs/10-roadmap.md)                      | What is built, what is next                |
| [Decisions](docs/decisions.md)                         | Every big choice, and why                  |

## Licence

Apache-2.0.
