# 13. Matcha on a server

**Most people don't need this page.** On your own computer Matcha starts by itself with the first command. Only that computer
can reach it, and there is nothing to set up.

You need this when your agents are on **another machine** than the browser.

## Set it up

```sh
# On the server
matcha password                                      # yours, for the vault. Agents never need it
matcha serve --address https://matcha.example.com    # runs until you stop it
matcha key new my-agent                              # prints a key
```

```sh
# Where the agent is
export MATCHA_URL=https://matcha.example.com MATCHA_KEY=…
matcha status
```

**On Linux, also install `xvfb`**, like with `sudo apt install xvfb`. Then the browser has a window that nobody sees, and that is
what many sites want. Without it, everything else works the same.

From here on the agent uses the same commands. Give each agent its own key. `--read-only` makes one that can only look, and
`--env <name>` one that has only that environment.

## How others reach it

Matcha only listens on its own machine, so nobody else can reach it until you make a way.

| Way                                              | Good for                                    |
| ------------------------------------------------ | ------------------------------------------- |
| [Tailscale](https://tailscale.com/kb/1312/serve) | You and your own devices. Nothing is public |
| A web server with https, in front of Matcha      | An address that agents reach from anywhere  |

`--address` is the address that they use. The links that a person gets begin with it, so they open on a phone too.

## Agents without a command line

They can use MCP at `/mcp`, with the same key and [the same commands](04-commands.md#http-and-mcp). In Claude Code:

```sh
claude mcp add --scope user --transport http matcha https://matcha.example.com/mcp --header "Authorization: Bearer <key>"
```

Pictures and downloads are in the answer. Such an agent can give no file to a page, and write no key to one: its files are
on another machine.

## Settings

| Variable                   | What it does                                            |
| -------------------------- | ------------------------------------------------------- |
| `MATCHA_URL`, `MATCHA_KEY` | Where the agent is: which Matcha to use, and its key    |
| `MATCHA_ADDRESS`           | On the server: how people reach it. Same as `--address` |

`matcha help serve` has every flag.
