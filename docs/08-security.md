# 8. Security

## What we protect

1. Secrets in the vault
2. Logins inside environments
3. The person's accounts, from actions they did not want

## Who we don't trust

| Who                               | What they might try                                 |
| --------------------------------- | --------------------------------------------------- |
| **Web pages**                     | Trick the agent, or break out of the browser        |
| **The agent, when tricked**       | Leak a secret by mistake, or because a page said so |
| **Site maps from others**         | Send your data somewhere else                       |
| **Other programs on the network** | Call Matcha without a key                           |
| **Other sites in your browser**   | Call Matcha behind your back                        |
| **Other users of this computer**  | Pretend to be Matcha after it crashed               |

The agent is in charge of Matcha, but not of secrets. It gets everything done **without** holding one. So
when a page tricks it, there is nothing to give away. The exception is an API key that it put
[in a file](05-vault-and-hiding.md#keys-in-a-file).

## The walls

```
web page ─║ Chromium sandbox ║─ runner ─║ hiding ║─ gateway ─║ key ║─ agent
                                  │                     │
                               ║ vault ║         ║ password ║─ person
```

| Wall              | What it does                                                                            |
| ----------------- | --------------------------------------------------------------------------------------- |
| Chromium sandbox  | Keeps a bad page inside its tab. On by default                                          |
| Private pipe      | No open browser control port. Nobody else can drive the browser                         |
| Hiding            | Secrets are swapped for names before leaving the runner                                 |
| Manifests         | An agent can make a site show less, and only a person can make it show more             |
| Shortcuts         | Only steps that an agent can take anyway. They end when the tab is on another site      |
| The room          | [Automations](14-automations.md) run in an empty browser with no network. They can only |
|                   | ask for what an agent can do anyway, on the sites named at their top                    |
| Allowed sites     | A secret only goes to its own sites, over https, and into password fields               |
| The courier       | Programs get a key's name. The key itself is put in on the way out                      |
| Untouched passkey | A page can ask for a passkey, but only the agent can say yes                            |
| Keys              | Every command needs one. Read-only keys exist                                           |
| The password      | A link alone opens nothing: not the live picture, and not the vault                     |
| Unseen windows    | On Linux, nobody else on the machine can look at the screen that an agent's is on       |
| The first link    | Only one made on Matcha's own machine lets someone pick the first password              |
| Two vaults        | What is only-me can't be opened by Matcha itself, until its person does                 |
| One unlock        | Opens one environment. When its browser stops or crashes, that one locks                |
| A program's pass  | Ends with the program, or with the key of its agent                                     |
| Commands to copy  | An address in one is in quotes, so a terminal never runs a part of it                   |
| Dragging          | Nothing goes from one site to another, and no text is moved. Half of a key would        |
|                   | be nothing that Matcha knows as one                                                     |
| Proof             | The command line sends nothing before Matcha proves that it is the real one             |
| Nothing written   | When a browser breaks, some computers write its memory to the disk, with your logins.   |
|                   | Not here. If you type `matcha serve` yourself, type `ulimit -c 0` first                 |
| This machine only | The server listens on `127.0.0.1` unless told otherwise                                 |
| Blocked addresses | No `file:` or `chrome:` pages. No private network addresses, unless you                 |
|                   | allow them. Chromium itself refuses those, also after a redirect. A window that a       |
|                   | person has for themselves goes anywhere, and the agent sees nothing of it               |

Chromium's own password helper is off. It asks Google whether each password was leaked, and if so it opens a
warning. Nobody sees that here, and it takes every click on the page from then on.

A site that asks an agent's browser for something of the person, like the camera, the place or the clipboard, hears no.

## What we do NOT protect against

Please read this part.

- **An agent on the same account as Matcha.** If your agent runs commands as the same user, it can open
  Matcha's files, or its key, and get around the hiding. Hiding then stops **accidents and tricks**, not an
  agent that sets out to break in.
  The same goes for [manifests](12-manifests.md): they are files that you can change, and so can that agent.
  **For a real wall**, run Matcha as another user, in a container or on another machine, and give the agent
  only `MATCHA_URL` and `MATCHA_KEY`.
- **An API key in a file.** `secret write` puts the real key in a `.env`, because some code needs that. The agent is not
  told the key, but it can open the file like any other. So a page that tricks an agent on your computer could get it that
  way, also a key that is in no file yet. Matcha refuses that for logins and for all that is only-me, and
  [what is typed in a password field can't be saved as a key](05-vault-and-hiding.md#keys-in-a-file). An agent that only has a
  `MATCHA_URL` and a `MATCHA_KEY` can't do it at all, so that is the way to rule it out. `matcha log` says which key went where.
- **A shortcut from somebody else.** It can't run code, see a secret or leave its site. But it presses what it says, and asks
  the site for what it says, as the person who is signed in there. And your agents see its comments. So read it first, like anything that you run.
- **An automation from somebody else.** It can't read a file, see a secret, or reach anything by itself. But it acts on the
  sites at its top as the person who is signed in there, and it can take what it sees on one of them to another one. So read
  it first. The ones that your agent writes can do nothing that it can't do with other commands, only faster.
  Its sites can work together with it, and bring another site's page to where it presses, in that very moment. But in its tabs
  the pages of all other sites are deaf: no press and no letter gets through to them.
- **A copied environment is a signed-in browser.** `--from main` without `--site` copies every login. Copy
  what the job needs, and use `--temporary`.
- **What a program does with its access.** A program started with `exec` gets a key's name, not the key. But while it
  runs it can ask that site for anything the key allows, and a site that sends the key back in a form we don't know
  would show it. The same goes for an agent, with `request`.
- **The folder is as good as a password.** Anyone who can read `~/.matcha` can use the logins that agents use. For the
  only-me ones they still have to guess your password, so pick a good one. Protect the folder, and encrypt your disk.
- **What is unlocked, is open.** While you let an agent use your bank login, a tricked agent could click around in your
  bank. Unlock for one job, and press Lock when it is done.
- **Only-me secrets on other pages.** While they are locked, Matcha can't recognise them. If a page in `main` shows your
  bank password, the agent sees it.
- **What you copied, on a Mac.** The agent's browser is a program of yours there. When it presses "Copy" on a page, that text
  takes the place of what you copied last. No page can read it.
- **A site you fill a secret into.** That site gets the secret. That is what filling means.
- **Ordinary clicks.** Matcha can't know that a button means "buy". Tell your agent when to `ask yes`, or
  give it a read-only key when reading is enough.
- **New secrets nobody warned us about.** See [hiding](05-vault-and-hiding.md#how-secrets-are-spotted).
- **Secrets that are drawn or packed.** Matcha can't read a photo, a canvas, a PDF or a zip. See
  [secrets in a picture](05-vault-and-hiding.md#secrets-in-a-picture).
- **What is in a download.** Matcha doesn't look for viruses. Files go in a folder of their own, and nothing opens them.
- **A site map from someone you don't trust.** It can only point to its own site, but it could call the wrong
  button "status". Use maps you made, or that you can check.
- **Names that lead to your own network.** We refuse private addresses and the names this machine knows, but not a public
  name whose DNS points to one. A page can also send the browser to a name without a dot, like `http://router/`. The same
  goes for `request` and `exec`. On a shared network, block this at the network level too. Behind a proxy, the proxy
  decides what can be reached.
- **Someone who keeps guessing.** Five wrong passwords lock the page for five minutes, for the right person too. Whoever
  can open the page can do that again and again. So keep it on a network of your own, like Tailscale.

## The Chromium sandbox

It is on, and Chromium does not start without it. Some systems block it. Then `matcha check` says what to do:

| Where                  | What to do                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Ubuntu 24.04 and newer | Type the line that `matcha check` shows. It allows the sandbox for this Chromium, and no other                                             |
| A container            | There is no sandbox in there, so the container is the wall. Give it nothing else to hold, and set                                          |
|                        | `MATCHA_UNSAFE_NO_SANDBOX=1`. Start it with `docker run --init`, or what is left of old browsers piles up                                  |
| Root                   | Use Matcha as a normal user                                                                                                                |
| Another Linux          | [Chromium's guide](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md) says what it needs |

`MATCHA_UNSAFE_NO_SANDBOX=1` turns it off, and Matcha writes a warning in its log. Never do that on your own computer
when an agent can visit any site it likes.

## Where Matcha comes from

- **Matcha itself** is packed by GitHub, from the code in this repo. The install script only takes the file that it was
  made for. To see for yourself where that came from: `gh attestation verify matcha.tgz --repo BreadBowlAI/matcha`.
- **A newer Matcha** never comes by itself. Someone types `matcha update`, and that runs the install script of the newest
  one, like the first time. Once a day, Matcha asks GitHub for that script, only to read its version. That tells GitHub
  nothing about you or your sites. `MATCHA_NO_UPDATE_CHECK=1` turns it off.
- **Chromium** comes from the makers of Playwright, over https. It goes in a folder of its own, and leaves other browsers
  alone.

## Different people need different walls

One Matcha is for **one person or one team that trusts each other**.
Don't put strangers in the same browser, or the same process. Give each their own machine, or a small virtual
machine. See [building on Matcha](09-building-on-matcha.md).
