# Working on Matcha

New here? Read [the architecture](ARCHITECTURE.md) first. This page is the short version for later.

## Set up

```sh
pnpm install
pnpm browser:install
pnpm check            # lint, types and tests
```

The tests drive a real Chromium against a fake website on your machine. They take a few seconds.

If the sandbox is blocked on your system, tests need `MATCHA_UNSAFE_NO_SANDBOX=1`. See [the sandbox note](docs/08-security.md#the-chromium-sandbox).

## Where does my change go?

| I want to...                 | Go to                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Teach a public site          | `maps/`. No code needed. See [its README](maps/README.md)                                                                     |
| Add a command                | `packages/protocol/src/operations.ts` first, then `packages/core/src/matcha.ts`, and how it prints in `apps/cli/src/print.ts` |
| Explain something to agents  | `apps/cli/guide.md`. A test checks that every command in it is typed right                                                    |
| Change what the browser does | `packages/browser`                                                                                                            |
| Swap where things are stored | Write a new package that fits `packages/core/src/ports.ts`. Test it with `testkit`                                            |
| Change the homepage or logo  | `apps/site`. See [its README](apps/site/README.md)                                                                            |

## Test it like an agent

Tests can't tell you that a command is confusing. So before a change to the commands is finished, give the
`matcha` command and a real task to an agent that has never seen it, and nothing else. Then read what it
typed. Every wrong guess is something to fix, in the command first and in the guide second.

## Five rules

1. **No dead ends.** An error says why, and gives the next command if there is one.
2. **No hiding, no feature.** Anything that shows page data to an agent goes through `sealed`.
3. **`protocol`, `blanks` and `core` stay pure.** No files, no network, no Playwright. A test checks this.
4. **Every bug fix comes with a test** that failed before the fix.
5. **Change a big choice? Change its row** in [decisions](docs/decisions.md).
