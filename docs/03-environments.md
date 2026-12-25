# 3. Environments

An environment is **one identity in a box**.

```
Environment "work"
├── Login state     cookies, local storage, site databases
├── Open tabs       so it can pick up where it left off
├── Secret access   which vault secrets it may use
└── Settings        language, time zone, screen size
```

Secrets are **not** copied into the environment. It only holds permission to use them.

## One live browser, many tabs

```
Environment "work"
      │
      ▼
  ONE browser
  ├── tab 1   agent A
  ├── tab 2   agent A
  └── tab 3   agent B
```

All tabs share the same live cookies.

**Why not many browsers?** Some sites replace the login token as you use it.
Two browsers would each hold a different token. One gets logged out, or overwrites the other when saving.

So Matcha takes a **lock** when it opens an environment. A second open of the same one joins the live browser, or fails with `ENV_BUSY` if another Matcha process holds it.

Different accounts or people? Use different environments.

## What gets saved

| State                              | Saved? | How                           |
| ---------------------------------- | ------ | ----------------------------- |
| Cookies with an end date           | Yes    | Chromium's own profile folder |
| **Cookies without an end date**    | Yes    | **Matcha saves these itself** |
| Local storage, site databases      | Yes    | Profile folder                |
| Which tabs were open               | Yes    | Their addresses               |
| Half-filled forms, scroll position | No     | Lost when the tab closes      |
| JavaScript memory                  | No     | Lost when the tab closes      |

The second row matters. Chromium throws those cookies away when it closes, and many sites use them for logins. We tested this: without our own save, the login is gone.

## Life of an environment

```
create ──► open ──► use ──► close ──► open again
             │                 │
          take lock       save, free lock
```

Matcha also saves every 15 seconds, so a crash loses little.

## Signing in the first time

Three ways, best first:

1. **You sign in by hand.** `matcha login work https://github.com` opens a normal window. Needs a screen.
2. **The agent signs in with the vault.** It fills the password by name.
3. **You sign in through the live view.** For servers with no screen. _Planned._

**Stay in the browser that signed in.** Some sites end a login that moves to a different browser. So Matcha does not import cookies from elsewhere, and sends its own requests from inside the same browser.

## Later

- **Copy an environment**, for running two at once. Some sites will ask the copy to sign in again.
- **Auto-close** when idle, to save memory.
- **Export and import** as one encrypted file.
