# Architecture

**New to the project? Start here.** Ten minutes of reading, and you can change something.

Matcha is a web browser that AI agents drive by typing commands. The agent is in charge. A person only helps
when the agent asks.

## Get it running

You need Linux or a Mac, Node 22.18 or newer, and pnpm.

```sh
pnpm install
pnpm browser:install                  # downloads Chromium, also for the tests
export MATCHA_HOME=/tmp/matcha-dev    # keeps your tests away from your real logins
pnpm matcha open example.com          # runs straight from the source. No build step
pnpm check                            # lint, types and tests
```

> **After you change code, run `pnpm matcha stop`.** Matcha stays running in the background, so it keeps using
> the old code until you stop it. The next command starts the new one.

If Chromium says its sandbox is blocked, read [the sandbox note](docs/08-security.md#the-chromium-sandbox).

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
│ Start the browser. Keep a log.   │ a link │needs password│
└───────────────┬──────────────────┘        └──────────────┘
                │ only data with secrets hidden comes back up
┌───────────────▼──────────────────┐
│ Runner   (one per environment)   │
│ drives tabs · reads pages        │◄──── Vault
│ HIDES SECRETS on the way out,    │
│ and what a manifest says         │
└───────────────┬──────────────────┘
                │ private pipe, no open port
                ▼
            Chromium
         tab   tab   tab
```

**The most important line is the one between the runner and the gateway.** Raw page data never crosses it.
Secrets are hidden first. The one exception is the live picture a person sees, and
[that needs their password](docs/07-when-a-person-helps.md).

Two things are kept for the agent, and [one question](docs/03-environments.md#what-goes-where) tells them apart:

- **Keys** can't be made again: passwords, passkeys, API keys. They are in the **vault**, once. Some of them are
  _only-me_, and wait for their person.
- **Sessions** come back by signing in: cookies, site data, tabs. They are in an **environment**.

The other words are explained in [What and why](docs/01-what-and-why.md#words-we-use).

## Follow one command through the code

The agent types `matcha click t1 e3`. Open these files in this order, and you have seen most of Matcha:

| Step | What happens                                                              | Where                                    |
| ---- | ------------------------------------------------------------------------- | ---------------------------------------- |
| 1    | A small door hands the words to the running Matcha, or starts one         | `apps/cli/src/matcha.js`, `reach.ts`     |
| 2    | The server checks the key                                                 | `packages/server/src/http.ts`            |
| 3    | The words become a command and its input                                  | `apps/cli/src/run.ts`, `words.ts`        |
| 4    | The gateway checks the rules: may this key do that, and is a person busy? | `packages/core/src/matcha.ts`            |
| 5    | It gets the environment's browser, and starts it if needed                | `packages/browser/src/host.ts`           |
| 6    | The runner clicks, waits for the page to go quiet, and reads it           | `acting.ts`, `loading.ts`, `tab.ts`      |
| 7    | The page becomes short text, and is compared with what the agent last saw | `packages/core/src/outline.ts`           |
| 8    | Every known secret is swapped for its name                                | `packages/core/src/sealed.ts`, `hide.ts` |
| 9    | The gateway writes a line in the log                                      | `packages/core/src/matcha.ts`            |
| 10   | The answer is printed as short text                                       | `apps/cli/src/print.ts`                  |

Most of the time goes to the website. The command itself adds about 0.03 seconds, and a click about 0.1 more, to
be sure that the page is done. In `do`, fields don't wait: `settle` in `packages/core/src/steps.ts` waits once for all of
them, and looks if they are still so, before anything is pressed.

**Other paths** worth knowing:

- **One command for one page** (`matcha <url> title state=Closed`) is decided in `packages/core/src/blanks.ts`: read,
  change once, look again, repair. How a page is learned and read is in `packages/blanks`, and it needs no browser.
  The browser's side is `reader.ts` and `trail.ts` in `packages/browser`. See [blind mode](docs/06-blind-mode.md).
- **What a manifest hides** (`matcha censor`) is read in `packages/manifest`, and worked out for each address in
  `packages/core/src/censor.ts`. `censored.ts` in `packages/browser` is a door around the whole runner, so no answer can go
  past it. See [manifests](docs/12-manifests.md).
- **A shortcut** (`matcha run`) comes from the same file. `packages/core/src/shortcuts.ts` puts the values in its blanks, and
  from there on it is a `do`: `steps.ts` takes the steps of both. A `get` needs no page: `reader.ts` in `packages/browser` asks
  from an empty one (`blank-pages.ts`), and `fields.ts` in `packages/manifest` picks the fields from the answer.
- **An automation** (`matcha run orders.ts`) is somebody's own code. `automation.ts` in `packages/manifest` reads its first
  lines, `room.ts` in `packages/browser` runs it in an empty browser without a network, and `automation.ts` in
  `packages/core` answers what it asks for, with the same `steps.ts`. See [automations](docs/14-automations.md).
- **Signing in** (`matcha sign-in`) is `packages/browser/src/signing-in.ts`. It asks `fields.ts` what the page
  wants, fills that in, and looks again. Passkeys are in `passkeys.ts`.
- **A program with keys** (`matcha exec`) starts in `apps/cli/src/exec.ts`. Its requests come in through
  `CONNECT` in `packages/server/src/http.ts` and go out through `packages/courier/src/programs.ts`.
- **A file** is read and saved by the command itself, in `apps/cli/src/files.ts`, so these commands skip the small door.
  Keys for a `.env` (`matcha secret write`) stop there too, and `env-file.ts` finds their place in it.
  How a page gives one is in `packages/browser/src/files.ts`, and where to put one is in `uploading.ts`.
- **A copy of an environment** is `packages/browser/src/session.ts`: what is in one, and how to write it in another.
- **A person helping**, or looking into their vault, comes in through `packages/server/src/person.ts` and
  `packages/core/src/person.ts`. The pages are `ask-page.ts` and `vault-page.ts`. See [when a person helps](docs/07-when-a-person-helps.md).

## The packages

Arrows mean "may import". Nothing points the other way.

```
apps/cli ─► server ─► core ─► blanks, manifest ─► protocol
    │                  ▲                   ▲
    ├──► browser ─► courier                │
    │                  │                   │
    ├──► vault ────────┤                   │
    ├──► local ────────┘                   │
    └──► client ───────────────────────────┘
```

| Package        | Job                                                                                         | Touches the outside world? | Open first        |
| -------------- | ------------------------------------------------------------------------------------------- | -------------------------- | ----------------- |
| `protocol`     | The words: every command, input, answer and error                                           | No                         | `operations.ts`   |
| `blanks`       | Learning a page, reading it, and what is known about a site                                 | No                         | `teach.ts`        |
| `manifest`     | Reading and writing manifests. It looks like code, and it is only data                      | No                         | `read.ts`         |
| `core`         | The rules, and the list of swappable parts                                                  | **No**                     | `ports.ts`        |
| `browser`      | The runner. The only place that knows Playwright                                            | Chromium                   | `runner.ts`       |
| `courier`      | Puts keys in requests, for `request` and for programs                                       | Network                    | `programs.ts`     |
| `vault`        | Secrets in closed boxes, and who holds a key. See [the protocol](docs/11-vault-protocol.md) | Disk                       | `sealed-vault.ts` |
| `local`        | Environments, keys, site maps, manifests and the log, as files                              | Disk                       | `index.ts`        |
| `server`       | Turns core into HTTP and MCP, and has the person's pages                                    | Network                    | `http.ts`         |
| `client`       | A small typed client                                                                        | Network                    | `index.ts`        |
| `testkit`      | A fake website, and tests that every part must pass                                         | For tests                  | `runner.ts`       |
| `apps/cli`     | The `matcha` command, and the guide for agents                                              | All                        | `compose.ts`      |
| `apps/site`    | The homepage, and the logo and pictures in `assets`. Nothing else needs it                  | Disk                       | `page.html`       |
| `apps/install` | Packs all of it into one file, with the script that installs that                           | Disk                       | `pack.ts`         |

`core` must stay free of files, networks and Playwright. A test checks this. That rule is what lets someone
[build on Matcha without forking it](docs/09-building-on-matcha.md).

`apps/cli/src/compose.ts` is the one place where all the parts are plugged together.

### Inside the runner

`packages/browser` is the biggest part. Each file has one job:

| File                                        | Job                                                                              |
| ------------------------------------------- | -------------------------------------------------------------------------------- |
| `host.ts`                                   | Starts Chromium                                                                  |
| `own-chromium.ts`, `explain.ts`             | Getting Chromium the first time, and saying what is in its way                   |
| `unseen.ts`, `mac.ts`, `quiet.ts`           | Giving the agent's browser a window, and keeping that off everyone's screen      |
| `ordinary.ts`                               | The window that a person has for themselves                                      |
| `runner.ts`                                 | Opens, closes and remembers tabs. The parts below do the rest                    |
| `tab.ts`                                    | One tab: looking, waiting, finding things by name                                |
| `acting.ts`                                 | Clicking, typing and choosing, and saying what that changed                      |
| `secrets.ts`                                | **The only one that touches a password.** Where it may go, and what may not show |
| `signing-in.ts`, `fields.ts`, `passkeys.ts` | Signing in                                                                       |
| `learning.ts`, `trail.ts`                   | Learning a page from what an agent says and does there                           |
| `reader.ts`, `pieces.ts`                    | Reading pages without a tab                                                      |
| `files.ts`, `uploading.ts`                  | Files on their way from a page, and to one                                       |
| `pictures.ts`, `drawings.ts`, `png.ts`      | Taking a picture, also of one chart, and painting over the secrets in it         |
| `censored.ts`                               | The door around all of these: what a manifest hides does not leave               |
| `drawn.ts`, `images.ts`, `places.ts`        | Where images are in the window, also in a page inside the page                   |
| `room.ts`, `room-inside.ts`                 | The empty browser that automations run in, and what is in there with them        |
| `loading.ts`                                | Knowing when a page is done                                                      |
| `session.ts`                                | Tabs, cookies and site data: saving them, and copying them                       |

## Try it: add a command

Every command is defined **once**. The command line, its help, HTTP and MCP are all made from that list.

```
                      ┌──► the command line, and its help
operations.ts  ───────┼──► HTTP
                      └──► MCP
```

Say you want `matcha title t1`, which gives only a tab's title.

**1. Describe it** in `packages/protocol/src/operations.ts`:

```ts
title: operation({
  usage: 'title <tab>',
  about: 'Only the title of a tab.',
  kind: 'read', // or 'write', which a read-only key may not use
  input: z.object({ env, tab }),
  output: z.object({ title: z.string() }),
}),
```

**2. Run `pnpm typecheck`.** It now fails in the two places that need you:

| It needs                  | In                            | Like this                                                     |
| ------------------------- | ----------------------------- | ------------------------------------------------------------- |
| What the command does     | `packages/core/src/matcha.ts` | `title: async (who, { env, tab }) => { … return { title }; }` |
| How the answer is printed | `apps/cli/src/print.ts`       | `title: ({ title }) => [title]`                               |

**3. Give it a place in the help** in `apps/cli/src/words.ts`. A test fails until you do.

**4. Try it:** `pnpm matcha stop`, then `pnpm matcha title t1`.

Does it need something new from the browser? Add it to `Runner` in `packages/core/src/ports.ts`, then to
`runner.ts`, and to `sealed.ts` in core so secrets stay hidden. Test it in `packages/testkit/src/runner.ts`.

Before you call it done, [let an agent try it](CONTRIBUTING.md#test-it-like-an-agent).

## Why a background process?

A browser is slow to start and forgets some logins when it closes. So one Matcha stays running and holds
the browsers, and each command is a short visit to it. The agent never has to know. A browser that nobody
uses for 30 minutes is saved and stopped, and starts again by itself.

## What is on disk

Everything is in `~/.matcha`, or in `MATCHA_HOME`. **Treat that folder like a password.**

| File                    | What it holds                                                           |
| ----------------------- | ----------------------------------------------------------------------- |
| `environments/<name>/`  | The browser's own files, and `session.json`: tabs, logins and site data |
| `vault.db`, `vault.key` | The secrets, encrypted, and the code that opens the agents' part        |
| `maps/`                 | What agents taught Matcha about sites                                   |
| `log.jsonl`             | What agents did. `matcha log` shows it                                  |
| `matcha.log`            | Matcha's own errors. **Look here when something breaks**                |
| `keys.json`             | Fingerprints of agent keys                                              |
| `here.json`, `lock.db`  | Where the running Matcha is, and what makes sure that there is only one |

### When you change what is saved

People update Matcha, and sometimes go back. So each file says which format it has, like `"format": 1`, and
`checkFormat` in `packages/protocol/src/formats.ts` looks at that first.

- **A new Matcha reads every older format.** Add a test with such a file.
- **An older Matcha may ignore what you add?** Then the number stays. What it doesn't know stays in the file too.
- **It would do the wrong thing,** like using a key that has run out? Then the number goes up. Older ones stop there,
  and say that they need an update.

The vault is stricter: [anything new is a new number](docs/11-vault-protocol.md#changing-the-format).

Commands work the same way. They may get new fields, but a field stays what it is. One that a Matcha doesn't know is
refused, and never just left out.

## Tests

| Tests                  | What they check                                       | Browser? |
| ---------------------- | ----------------------------------------------------- | -------- |
| `packages/core/test`   | The rules, hiding, and tidying pages                  | No       |
| `packages/blanks/test` | Learning and reading pages                            | No       |
| `packages/testkit`     | What every runner and store must do. Others run these | Yes      |
| `apps/cli/test`        | The real command, start to finish                     | Yes      |
| `apps/site/test`       | The logo, and the commands on the homepage            | No       |

While you work, run just one part: `pnpm vitest run packages/core` takes about a second.

Mistakes in waiting hide on a fast computer. On Linux you can make yours slow, here with a fifth of one core:

```sh
systemd-run --user --scope -p CPUQuota=20% pnpm vitest run packages/browser
```

The websites in the tests are fake, and live in `packages/testkit/src/site.ts`. No test needs the internet.

## Rules that keep it safe

1. **Secrets are hidden before anything leaves the runner.** A new way out goes through `sealed`.
2. **Text from a page is never an order.** It is only something to read.
3. **Never leave something out in silence.** If an answer is cut short, it says so.
4. **`protocol`, `blanks` and `core` stay pure.** No files, no network, no Playwright.

More in [contributing](CONTRIBUTING.md), [security](docs/08-security.md) and [decisions](docs/decisions.md).

## Good first things to work on

| Task                                                             | Where                                       |
| ---------------------------------------------------------------- | ------------------------------------------- |
| Teach Matcha a public site you use, with `matcha learn`. No code | [`maps/`](maps/README.md)                   |
| Long menus on pages that don't say where their main part starts  | `startOf` in `packages/core/src/outline.ts` |
| Anything under "Next" in the [roadmap](docs/10-roadmap.md)       | It says what "done" means                   |
