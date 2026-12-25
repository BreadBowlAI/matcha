# 2. Architecture

## The big picture

```
 Agent  types   matcha click t1 e3
   │
   ▼
 matcha command      small and quick. Starts Matcha if it isn't running
   │  HTTP, with a key
   ▼
┌──────────── Gateway ─────────────┐        ┌──────────────┐
│ Is this allowed?                 │◄───────│ Person's page│  rare
│ Start the browser. Keep a log.   │ a link │ needs a code │
└───────────────┬──────────────────┘        └──────────────┘
                │ only hidden-safe data comes back up
┌───────────────▼──────────────────┐
│ Runner   (one per environment)   │
│ drives tabs · reads pages        │◄──── Vault
│ HIDES SECRETS on the way out     │
└───────────────┬──────────────────┘
                │ private pipe, no open port
                ▼
            Chromium
         tab   tab   tab
```

**The most important line is the one between the runner and the gateway.** Raw page data never crosses it.
Secrets are hidden first. The one exception is the live picture a person sees, and
[that needs their code](07-when-a-person-helps.md).

## What happens in one command

The agent types `matcha click t1 e3`:

1. The command finds the running Matcha, or starts it.
2. The gateway checks the key, and that no person is using this tab.
3. The runner clicks and waits for the page to go quiet. Then it compares the page with what the agent last
   saw, or takes the start of the new page if the click led to one.
4. Every known secret in the answer is swapped for its name.
5. The gateway writes a line in the log. The agent reads the answer.

Most of the time goes to the website. The command itself adds about a tenth of a second.

## Why a background process?

A browser is slow to start and forgets some logins when it closes. So one Matcha stays running and holds
the browsers, and each command is a short visit to it. The agent never has to know.

## The packages

Arrows mean "may import". Nothing points the other way.

```
apps/cli ─► server ─► core ─► shortcuts ─► protocol
    │                  ▲
    ├──► browser ──────┤
    ├──► vault ────────┤
    └──► local ────────┘
```

| Package     | Job                                                     | Touches the outside world? |
| ----------- | ------------------------------------------------------- | -------------------------- |
| `protocol`  | The words: every command, input, answer and error       | No                         |
| `shortcuts` | Cheat sheet format, and readers for JSON and HTML       | No                         |
| `core`      | The rules, and the list of swappable parts              | **No**                     |
| `browser`   | The runner. The only place that knows Playwright        | Chromium                   |
| `vault`     | An encrypted file of secrets                            | Disk                       |
| `local`     | Environments, keys, cheat sheets and the log, as files  | Disk                       |
| `server`    | Turns core into HTTP and MCP, and has the person's page | Network                    |
| `client`    | A small typed client                                    | Network                    |
| `testkit`   | A fake website, and tests that every part must pass     | For tests                  |
| `apps/cli`  | The `matcha` command, and the guide for agents          | All                        |

`core` must stay free of files, networks and Playwright. A test checks this.
That rule is what lets someone [build on Matcha without forking it](09-building-on-matcha.md).

## One list of commands

Every command is defined **once**, in `packages/protocol/src/operations.ts`: how it is typed, what it does,
what goes in and what comes out.

```
                      ┌──► the command line, and its help
operations.ts  ───────┼──► HTTP
                      └──► MCP
```

Add a command there and it appears in all three.
