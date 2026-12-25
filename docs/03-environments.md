# 3. Environments

An environment is **a browser of its own**, with everything that makes you signed in.

## What goes where

Matcha keeps many things for you. One question decides where each one lives:

> **If it gets lost, can signing in again bring it back?**

```
        No: it is a KEY                          Yes: it is a SESSION
┌──────── Vault ─────────────┐           ┌──────── Environment ─────────────┐
│ passwords                  │  sign-in  │ cookies                          │
│ setup keys for codes       │ ────────► │ what sites keep in the browser   │
│ passkeys                   │           │ open tabs                        │
│ API keys                   │           │ language, time zone, screen size │
└────────────────────────────┘           └──────────────────────────────────┘
 kept once, used by name                  copied, split by site, thrown away
```

That is why they are two things and not one:

|                | Key                                 | Session                        |
| -------------- | ----------------------------------- | ------------------------------ |
| If you lose it | You may lose the account            | Sign in again                  |
| Changes        | Almost never                        | All the time, by the site      |
| Copies         | One is best. Change it in one place | As many as you like            |
| Sharing        | Say which environments may use it   | Copy the sites a job needs     |
| Agents see     | Only its name                       | Only which sites, never values |

If sessions were in the vault too, every page visit would change the vault. If keys were in the
environment, every copy would hold another copy of your passwords.

## One command sets up a job

```sh
matcha env new job --from main --site github.com --temporary
```

```
main                                  job  (temporary)
├── github.com    cookies, data  ──►  ├── github.com    cookies, data
├── mail.google.com                   │
└── my-bank.com                       │
vault: github, mail, bank             └── may use: github
```

The new browser is signed in to GitHub and has never heard of the bank. When the job is done and it
closes, it is gone. The login stays in the vault.

| You want                         | You type                                          |
| -------------------------------- | ------------------------------------------------- |
| Everything `main` has            | `env new two --from main`                         |
| Only some sites                  | `--from main --site github.com --site gitlab.com` |
| A clean browser that can sign in | `env new work --secret work-mail`                 |
| No traces afterwards             | `--temporary`                                     |
| To see what is in one            | `env show work`. Sites and names, never values    |

Most agents need only `main`. It is made the first time it is used, and it can't be deleted by
command. A name with a typo is an error, not a new environment.

## Only-me environments

Some logins should not work while you sleep. Put them in the vault as **only me**, and give them a browser that waits
for you:

```sh
matcha env new bank --only-me
matcha ask unlock "Read your last bill" --env bank      # gives a link for the person
```

```
 agent asks ──► you get a link ──► your password, and a tick for my-bank ──► agent signs in, unseen
                                                                                │
 locked again ◄── the last such browser closes, 30 quiet minutes, or you press Lock
```

- **You pick each time** which secrets it may use. The agent sees only the names you ticked.
- **One unlock is for one environment.** Closing it locks it again.
- **When it locks, the browser stops.** What sites keep in it stays, and it opens again after the next unlock.
- **What an agent makes there is only-me too.**
- **Nothing leaks out.** An only-me secret can't be shared with other environments, and a copy of this one has to be
  only-me as well. `main` can't be: it is for every day.

## What gets saved, and copied

| State                           | Saved | Copied | How                           |
| ------------------------------- | ----- | ------ | ----------------------------- |
| Cookies with an end date        | Yes   | Yes    | Chromium's own folder         |
| **Cookies without an end date** | Yes   | Yes    | **Matcha saves these itself** |
| Local storage, site databases   | Yes   | Yes    | Chromium's own folder         |
| Session storage, one per tab    | Yes   | No     | Matcha saves it with the tab  |
| Which tabs were open            | Yes   | No     | Their names and addresses     |
| Half-filled forms, page memory  | No    | No     | Lost when it rests            |

The second row matters. Chromium throws those cookies away when it closes, and many sites use them
for logins. We tested this: without our own save, the login is gone.

Matcha saves every 15 seconds, so a crash loses little.

**A copy is made from plain data, site by site, not from Chromium's folder.** That is what makes
"only GitHub" possible, and nothing else comes along by accident.

## Three things a copy can't promise

- **Some sites tie a login to one browser.** They keep a key in it that can't be read out, not even
  by Chromium. The copy then has to sign in by itself: `sign-in github --env job`.
- **Some sites give out a new token each time, and accept only the newest.** Two copies that both stay
  busy there will sign each other out. Give the second one its own sign-in.
- **Site data is copied for pages that were open in a tab.** What another company keeps from inside a
  frame on that page stays behind. Cookies always come along.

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

All tabs share the same live cookies. Matcha takes a **lock** when it starts an environment's browser,
so there is never a second one on the same files.

## It opens and rests by itself

```
        any command                 30 quiet minutes
resting ───────────► open, tabs back ───────────► saved, resting
```

There is no "open" step for an agent to forget, and no "close" step either. Tabs come back with the
**same names**, so `t3` is still `t3` tomorrow. It never rests while a person is needed on one of its
tabs. A temporary one is thrown away instead of saved.

## Later

- Export and import as one encrypted file.
- A proxy per environment.
