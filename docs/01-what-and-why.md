# 1. What and why

## The problem

Agents use the web badly today.

- **Slow.** They look at a screenshot, think, click, and repeat.
- **Unsafe.** To log in, they often see your password.
- **Forgetful.** Close the browser, and the login may be gone.
- **Hard to watch.** You can't easily see what an agent on a server is doing.

## What Matcha does

Matcha runs a real Chromium browser and gives agents a clean way to use it.

| Problem       | Matcha's answer                                 |
| ------------- | ----------------------------------------------- |
| Slow          | **Blind mode**: known sites skip the clicking   |
| Unsafe        | **Vault**: agents use secrets by name only      |
| Forgetful     | **Environments**: logins are saved and restored |
| Hard to watch | **Live view**: watch any tab, and take over     |

## Three promises

1. **The agent decides.** Matcha has no AI of its own. It shows the state, does the action, and reports what happened.
2. **Nothing is hidden, except secrets.** If something is masked, the agent is told so, and told its name.
3. **No false success.** "Done", "not done" and "I don't know" are three different answers.

## Words we use

Use these words the same way everywhere: code, docs and errors.

| Word            | Meaning                                                                |
| --------------- | ---------------------------------------------------------------------- |
| **Environment** | One identity: logins, storage, open tabs, and which secrets it may use |
| **Browser**     | One running Chromium. An environment has **at most one**               |
| **Tab**         | One page in that browser. An environment can have many                 |
| **Runner**      | The part that drives the browser. One per live environment             |
| **Observation** | What the agent sees of a tab, with secrets hidden                      |
| **Ref**         | A short name for one thing on the page, like `e3`                      |
| **Secret**      | A value in the vault, known to agents only by name                     |
| **Cheat sheet** | A file of shortcuts for one site                                       |
| **Shortcut**    | One goal on that site, like `search_people`                            |
| **Way**         | One method of doing a shortcut. A shortcut can have several            |
| **Owner**       | The person who runs Matcha                                             |

## What Matcha is not

- Not a Chromium fork. We use Chromium as it is.
- Not an agent. Bring your own.
- Not a tool for getting past CAPTCHAs or bot checks. When a site asks for a human, Matcha asks a human.
