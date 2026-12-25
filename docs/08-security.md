# 8. Security

## What we protect

1. Secrets in the vault
2. Logins inside environments
3. The owner's accounts, from actions they did not want

## Who we don't trust

| Who                               | What they might try                                    |
| --------------------------------- | ------------------------------------------------------ |
| **Web pages**                     | Trick the agent, or break out of the browser           |
| **The agent**                     | Leak a secret by mistake, or because a page tricked it |
| **Cheat sheets from others**      | Send your data somewhere else                          |
| **Other programs on the network** | Call Matcha without a key                              |

## The walls

```
web page ─║ Chromium sandbox ║─ runner ─║ hiding ║─ gateway ─║ key ║─ agent
                                  │
                               ║ vault ║
```

| Wall              | What it does                                                                |
| ----------------- | --------------------------------------------------------------------------- |
| Chromium sandbox  | Keeps a bad page inside its tab. On by default                              |
| Private pipe      | No open browser control port. Nobody else can drive the browser             |
| Hiding            | Secrets are swapped for names before leaving the runner                     |
| Allowed sites     | A secret only goes to its own sites, over https                             |
| Keys              | Every call needs one. Read-only keys exist                                  |
| This machine only | The server listens on `127.0.0.1` unless told otherwise                     |
| Blocked addresses | No `file:` or `chrome:` pages. Private network addresses are off by default |

## What we do NOT protect against

Please read this part.

- **An agent with a shell on the same account.** If your agent can run commands as the same user as Matcha, it can read the browser's files directly. **Run Matcha as a different user, in a container, or on another machine.**
- **The profile folder is as good as a password.** Anyone who can read `~/.matcha/environments` can use those logins. Protect it, and encrypt your disk.
- **A site you fill a secret into.** That site gets the secret. That is what filling means.
- **Ordinary clicks.** Matcha can't know that a button means "buy". Approvals cover shortcuts and secrets, not every click. Use a read-only key when you only need reading.
- **New secrets nobody told us about.** See [hiding](05-vault-and-hiding.md#how-secrets-are-spotted).
- **Clever private-network tricks.** We check the address the agent asks for. A site could still redirect or change its DNS. On a shared network, block this at the network level too.

## The Chromium sandbox

It is on by default. Some Linux systems, like Ubuntu 24.04, block it, and Chromium will refuse to start.

- **Best fix:** allow it for Chromium. [Chromium's guide](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md) shows how.
- **For testing only:** set `MATCHA_UNSAFE_NO_SANDBOX=1`. Matcha prints a warning each time.

Never turn it off when an agent can visit any site it likes.

## Different people need different walls

One Matcha is for **one person or one team that trusts each other**.
Don't put strangers in the same browser, or the same process. Give each their own machine, or a small virtual machine. See [building on Matcha](09-building-on-matcha.md).
