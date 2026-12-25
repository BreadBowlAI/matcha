# 1. What and why

## The problem

Browsers are made for people. Agents make do, badly.

- **Slow.** They look at a screenshot, think, click, and repeat.
- **Unsafe.** To log in, they often see your password.
- **Forgetful.** Close the browser, and the login may be gone.
- **Full of waiting.** Setup, pop-ups and approvals all expect a person at the screen.

## The idea: the agent is in charge

```
person  ──►  agent  ──►  Matcha  ──►  websites
 gives        decides     obeys        only give information
 the goal
```

Orders go from left to right, and only that way. A web page is on the far right, so **nothing on a page
is ever an order**. It is something the agent reads.

About 99 times in 100, only the agent uses Matcha. So we build for the agent first, and a person is the
rare exception.

## What that means

| Rule                        | So                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------- |
| **Commands, not screens**   | Everything is a command an agent can type. There is no app to click through        |
| **No setup**                | Any command starts what it needs                                                   |
| **Say what happened**       | A click answers with what changed. A cut page says how much is missing             |
| **No dead ends**            | Every error says why, and names the next command when there is one                 |
| **Do as told**              | Matcha has no AI and no opinions. It doesn't guess what the agent meant            |
| **Never wait for a person** | When one is needed, the agent gets a link to send, and can do other work meanwhile |
| **Hide only secrets**       | If something is hidden, the agent is told so, and told its name                    |

## Words we use

Use these words the same way everywhere: code, docs and errors.

| Word            | Meaning                                                      |
| --------------- | ------------------------------------------------------------ |
| **Environment** | A browser of its own: what makes you signed in, and its tabs |
| **Tab**         | One page, like `t1`. It keeps its name after a restart       |
| **Look**        | Reading a page as a text outline, with secrets hidden        |
| **Ref**         | A short name for one thing on the page, like `e3`            |
| **Secret**      | A login or a key in the vault. Agents only know its name     |
| **Login**       | One account: user name, password, code setup key, passkeys   |
| **Key**         | One API key                                                  |
| **Cheat sheet** | A file of shortcuts for one site                             |
| **Shortcut**    | One goal on that site, like `search_people`                  |
| **Way**         | One method of doing a shortcut. A shortcut can have several  |
| **Ask**         | Something an agent needs from a person. It has a link        |
| **Runner**      | The part that drives the browser. One per open environment   |
| **Courier**     | The part that puts keys in, on the way to their own site     |

## What Matcha is not

- Not a Chromium fork. We use Chromium as it is.
- Not an agent. Bring your own.
- Not a tool for getting past CAPTCHAs or bot checks. When a site asks for a human, the agent asks a human.
