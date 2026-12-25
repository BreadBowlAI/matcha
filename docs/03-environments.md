# 3. Environments

An environment is **one identity in a box**.

```
Environment "work"
├── Login state     cookies, local storage, site databases
├── Open tabs       so it can pick up where it left off
├── Secrets         passwords and keys for this identity
└── Settings        language, time zone, screen size
```

Most agents need only one. It is called `main`, and it is made the first time it is used.
Make another when two accounts must not mix: `matcha env new work`.

A name with a typo is an error, not a new environment. Only `main` appears by itself.

## One live browser, many tabs

```
Environment "work"
      │
      ▼
  ONE browser
  ├── t1   agent A
  ├── t2   agent A
  └── t3   agent B
```

All tabs share the same live cookies.

**Why not many browsers?** Some sites replace the login token as you use it. Two browsers would each hold
a different token. One gets logged out, or overwrites the other when saving.

So Matcha takes a **lock** when it starts an environment's browser.

## It opens and rests by itself

```
        any command                 30 quiet minutes
resting ───────────► open, tabs back ───────────► saved, resting
```

There is no "open" step for an agent to forget, and no "close" step either. Tabs come back with the
**same names**, so `t3` is still `t3` tomorrow.

It never rests while a person is needed on one of its tabs.

## What gets saved

| State                              | Saved? | How                           |
| ---------------------------------- | ------ | ----------------------------- |
| Cookies with an end date           | Yes    | Chromium's own profile folder |
| **Cookies without an end date**    | Yes    | **Matcha saves these itself** |
| Local storage, site databases      | Yes    | Profile folder                |
| Which tabs were open               | Yes    | Their names and addresses     |
| Half-filled forms, scroll position | No     | Lost when it rests            |
| JavaScript memory                  | No     | Lost when it rests            |

The second row matters. Chromium throws those cookies away when it closes, and many sites use them for
logins. We tested this: without our own save, the login is gone.

Matcha also saves every 15 seconds, so a crash loses little.

## Signing in the first time

Best first:

1. **The agent does it alone.** For a new account it makes a password with `secret new`, and never sees it.
2. **The agent asks for the login.** The person types it into [a page](07-when-a-person-helps.md), it goes
   to the vault, and the agent signs in. After that, the agent can do it again without anyone.
3. **The person signs in themselves**, on the live tab. For sites with codes and CAPTCHAs.

**Stay in the browser that signed in.** Some sites end a login that moves to a different browser. So Matcha
does not import cookies from elsewhere, and sends its own requests from inside the same browser.

## Later

- **Copy an environment**, for running two at once. Some sites will ask the copy to sign in again.
- **Export and import** as one encrypted file.
