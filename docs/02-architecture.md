# 2. Architecture

## The big picture

```
        Agent (Claude, or your code)
                │  MCP or HTTP, with a key
                ▼
┌──────────── Gateway ─────────────┐
│ Who are you? Is this allowed?    │
│ Pick the way. Keep a log.        │
└───────────────┬──────────────────┘
                │ only hidden-safe data comes back up
┌───────────────▼──────────────────┐
│ Runner   (one per environment)   │
│ drives tabs · reads pages        │◄──── Vault
│ HIDES SECRETS on the way out     │   (one secret,
└───────────────┬──────────────────┘    when needed)
                │ private pipe, no open port
                ▼
            Chromium
         tab   tab   tab
```

**The most important line is the one between the Runner and the Gateway.**
Raw page data never crosses it. Secrets are hidden first.

## What happens in one call

The agent calls `tab_observe`:

1. Gateway checks the key. Can it use this environment?
2. Gateway passes the call to the runner.
3. Runner reads the page.
4. Runner swaps every known secret for its name.
5. Gateway writes a line in the log and answers.

## The packages

Arrows mean "may import". Nothing points the other way.

```
apps/cli ─► server ─► core ─► shortcuts ─► protocol
    │                  ▲
    ├──► browser ──────┤
    ├──► vault ────────┤
    └──► local ────────┘
```

| Package     | Job                                                 | Touches the outside world? |
| ----------- | --------------------------------------------------- | -------------------------- |
| `protocol`  | The words: every call, input, answer and error      | No                         |
| `shortcuts` | Cheat sheet format, and readers for JSON and HTML   | No                         |
| `core`      | The rules, and the list of swappable parts          | **No**                     |
| `browser`   | The runner. The only place that knows Playwright    | Chromium                   |
| `vault`     | An encrypted file of secrets                        | Disk                       |
| `local`     | Environments, keys, cheat sheets and logs as files  | Disk                       |
| `server`    | Turns core into HTTP and MCP                        | Network                    |
| `client`    | A small typed client for agents                     | Network                    |
| `testkit`   | A fake website, and tests that every part must pass | For tests                  |
| `apps/cli`  | Plugs the parts together. The `matcha` command      | All                        |

`core` must stay free of files, networks and Playwright. A test checks this.
That rule is what lets someone [build on Matcha without forking it](09-building-on-matcha.md).

## One list of calls

Every call is defined **once**, in `packages/protocol/src/operations.ts`.
HTTP, MCP and the client are all made from that list. Add a call there and it appears in all three.

## Processes

| Stage               | Setup                                          |
| ------------------- | ---------------------------------------------- |
| Now                 | One Matcha process, plus Chromium              |
| Before going public | Runner and vault each get their own process    |
| At scale            | Each runner gets its own small virtual machine |

The code is already split along these lines, so moving a part is a change of wiring, not a rewrite.
Everything that crosses the runner line must be plain data that could be sent over a network.
