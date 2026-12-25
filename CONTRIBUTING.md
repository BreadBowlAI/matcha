# Working on Matcha

## Set up

```sh
pnpm install
pnpm browser:install
pnpm check            # lint, types and tests
```

The tests drive a real Chromium against a fake website on your machine. They take a few seconds.

If the sandbox is blocked on your system, tests need `MATCHA_UNSAFE_NO_SANDBOX=1`. See [the sandbox note](docs/08-security.md#the-chromium-sandbox).

## Where does my change go?

| I want to...                 | Go to                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| Add a shortcut for a site    | `sheets/`. No code needed. See [its README](sheets/README.md)                      |
| Add a call agents can make   | `packages/protocol/src/operations.ts` first, then `packages/core/src/matcha.ts`    |
| Change what the browser does | `packages/browser`                                                                 |
| Swap where things are stored | Write a new package that fits `packages/core/src/ports.ts`. Test it with `testkit` |

## Four rules

1. **No hiding, no feature.** Anything that shows page data to an agent goes through `sealed`.
2. **`protocol`, `shortcuts` and `core` stay pure.** No files, no network, no Playwright. A test checks this.
3. **Every bug fix comes with a test** that failed before the fix.
4. **Change a big choice? Change its row** in [decisions](docs/decisions.md).
