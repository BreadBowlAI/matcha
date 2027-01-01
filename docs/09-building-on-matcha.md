# 9. Building on Matcha

You may want to run Matcha your own way: for many teams, or on many machines.

**Don't fork it. Plug into it.** A fork drifts away, and every update hurts.

```
   matcha (this repo)               your repo
┌────────────────────────┐   ┌───────────────────────┐
│ protocol  core         │◄──│ your parts            │
│ blanks    browser      │   │ your sign-in, billing │
│ manifest  testkit      │   │ your composition file │
└────────────────────────┘   └───────────────────────┘
```

Your repo **depends on** Matcha's packages and swaps the parts it needs.

## The swappable parts

They are all in `packages/core/src/ports.ts`.

| Part                 | Here                     | You might use                              |
| -------------------- | ------------------------ | ------------------------------------------ |
| `RunnerHost`         | Chromium on this machine | A small virtual machine per environment    |
| `EnvironmentStore`   | Files                    | A database, and file storage               |
| `Vault`, `VaultDesk` | `SealedVault`            | The same one, with the two parts below     |
| `VaultStore`         | SQLite, one file         | Postgres                                   |
| `KeyHolder`          | A code in a file         | A cloud key service                        |
| `SiteMaps`           | The `maps/` folder       | A shared library that is always fresh      |
| `ManifestStore`      | The `manifests/` folder  | A table, with a page to change them        |
| `Courier`            | A proxy on this machine  | One next to each customer's agents         |
| `Room`               | An empty Chromium        | Your own place for code that nobody trusts |
| `Access`             | A file of keys           | Your accounts                              |
| `Timeline`           | A log file               | Your event system, metering                |

The vault parts fit together as in [the vault protocol](11-vault-protocol.md).

`apps/cli/src/compose.ts` plugs in the local ones. Write your own version of that one file.

Your customers' agents keep using the same `matcha` command. They set `MATCHA_URL` and `MATCHA_KEY`, and
nothing else changes.

## Five rules that keep this possible

1. **Everything has an owner.** Every call carries a `Principal` with a `tenant`. Locally it is always `local`.
2. **Plain data only** across the runner line. No functions, no open files. It must work over a network.
3. **IDs, not paths.** Core never opens a file by its path. `secret write` says which one it is for, and that only goes in the
   log.
4. **No hidden globals.** Two copies of core can run in one process.
5. **Same tests for all.** Your `Vault` must pass the same tests as ours. Import them from `@matcha/testkit`.

## Don't weaken the walls

- One customer's browser must never share a machine boundary with another's.
- Hiding happens **inside** the runner. If your runner is remote, hide before sending. It asks for the manifests of its
  owner each time, through the `manifests` that `RunnerHost.start` gets.
- Only the runner and the courier may ask the vault for a real value. Neither gives one back.
- The one exception is `secret write`. It gives API keys to a caller with `is_local`, because that is the command line which
  puts them in a file. So never set `is_local` for anyone who is not on the machine itself.

## If a part is missing

Need something core doesn't allow? **Add the opening here first**, then use it in your repo. That keeps one Matcha, not two.
