# 4. Commands

**The command line is the product.** Every agent that can work already has a terminal, and commands can be
piped, repeated and written down.

How to use them is in the [guide](../apps/cli/guide.md), which agents read with `matcha docs`. This page is
about why they are the way they are.

## The whole list

| For                                 | Commands                                                      |
| ----------------------------------- | ------------------------------------------------------------- |
| Know where you are                  | `status` `log`                                                |
| In one command                      | `<url> <blanks>` `read` `learn` `map` `all`                   |
| Tabs                                | `open` `go` `back` `close`                                    |
| See                                 | `look` `screenshot` `wait` `network` `html`                   |
| Do                                  | `do` `run` `keep` `click` `type` `choose` `press` `scroll`    |
| Files                               | `download` `upload`                                           |
| Sign in, and make accounts          | `sign-in` `sign-up` `secrets` `fill`                          |
| Keep secrets                        | `secret new` `secret save` `secret share` `secret tag` `show` |
| Use keys                            | `request` `exec` `secret write`                               |
| Hide on a site, and write shortcuts | `censor` `manifest` `manifest set`                            |
| Need a person                       | `ask` `answer` `vault`                                        |
| Environments                        | `env new` `env show` `env close` `env delete`                 |
| Matcha itself                       | `docs` `help` `check` `stop` `update`                         |

## What makes a command good for an agent

**1. It answers the next question too.** After a click, an agent always wonders "what happened?". So `click`
says what changed. If it led to a new page, it shows the start of that page.

```
$ matcha click t1 e12
t1  Cart  https://shop.example.com/cart
- Your cart is empty
  row: Tea pot | $7
+ 1 item
+ button "Check out" [e31]
```

What is new comes with what it belongs to: a new price with the name in the same row, a sorted table in its new
order. If the click opened another tab, the answer shows that one.

**2. It never leaves the agent stuck.**

```
$ matcha look t9
There is no tab t9.
Next: matcha status
```

**3. It is short, and one line is one thing.** Reading costs an agent time and money. Real pages are mostly empty
boxes, so we drop those. What is left goes on one line for each thing: a search result with its price and its button,
a row of a table, a paragraph with its links. Only what can be used has a ref. Hacker News shrinks from 42,000 letters
to 14,000, on 65 lines. Then `--find` and `--actions` cut it further. When something is left out, the answer says how
much.

```
listitem: link "Green tea" [e9] -> /tea/green | $7 | button "Buy" [e12]
```

**4. It works the first time.** No setup, no order to learn. `example.com` is as good as
`https://example.com`.

**5. It can be piped.** Text by default, `--json` for programs, `-` reads from another command. Exit code 1
means it did not work, or that something you asked for is not there. 2 means it was typed wrong. And 0 means that it is
really so: "Not signed in", "It did not show up in time" and "They said no" are all 1. So a script with `&&` in it stops
in time, and `matcha log` says `NOT_DONE`.

**6. It says why, for people.** `--why "Comparing prices"` goes in the log. That is how a person can later
follow what an agent did.

**7. It can be said twice.** `matcha <url> status=Closed` says how things should be, not which button to press. Is it
so already? Then nothing happens. An agent that isn't sure whether something worked can just say it again.

**8. One job, one command.** `sign-in github t1` signs in, also when the site asks for the user name, the
password and a code on three different pages. With `fill` and `click`, that took seven. `do` is the same for
everything else: `matcha do t1 "First name=Ada" Country=Norway Continue` is a whole form. And with a table, it is a thousand of them:
`matcha do shop.com/customers/new "Name={name}" Save see:Saved --each all.csv`. [How that goes](12-manifests.md#a-table-and-no-shortcut-yet).
An agent that knows how the site wants it can [say that itself](12-manifests.md#said-in-the-command-itself), and then no row needs a page.

And what it does again and again on a site gets a name: `matcha run linkedin.com message person=jane-doe text=Hi`. Those
are [shortcuts](12-manifests.md#shortcuts). One that only reads can ask the site for its data, and then no page has to load.
`matcha keep t1 find words=tea` makes one of what was just done in a tab, and tries it. To write one by hand, `matcha network t1
--find "Green tea"` says where a page has its words from or what it did with yours, and how to do the same.

**Nothing is left out in silence.** When not everything with the word after `see:` fits, the answer says how many letters
are missing, and `--max` shows more. What it showed already is not shown twice, and in its place it says `(shown above)`.

Every command costs an agent a turn, and a turn takes seconds of thinking. A page takes milliseconds. So the way to
be fast is to need fewer turns. `matcha shop.com/{tea,mugs,pots} price` reads three pages, side by side, in one.

**9. When it isn't sure, it changes nothing.** It says what it sees, and the agent decides. That costs a turn, and a
wrong click can cost an account. So there is one question for every part of Matcha: can this be wrong without anyone
noticing? Then it asks.

| Part                                            | Sure enough to go on                             | Otherwise                                           |
| ----------------------------------------------- | ------------------------------------------------ | --------------------------------------------------- |
| [Pressing and filling in](#refs)                | Exactly one thing has that name                  | Lists what is there                                 |
| [Reading a blank](06-blind-mode.md)             | Two thirds of the spots agree, on a page like it | Shows what it could be, as a question               |
| [Changing a blank](06-blind-mode.md)            | It was taught here, and is seen to work          | Does nothing                                        |
| [Signing in](05-vault-and-hiding.md#signing-in) | The page names its fields, or a manifest does    | Fills in nothing, and says what the page asks for   |
| [Signing up](12-manifests.md#signing-in-and-up) | A manifest says how                              | Doesn't begin                                       |
| Several logins for one site                     | One of them was used there last                  | Names them all                                      |
| Whether it worked                               | Something shows it that was not there before     | Says that nothing shows it, and leaves the tab open |

**10. You say what to wait for, and Matcha sees when it is there.** Only the agent knows what it needs next, and only
Matcha sees the page all the time. So there is no "wait 2 seconds" to guess. The next step says it: `see:Total` waits for
that word, and `Continue` for that button. The more steps are in one command, the less there is to wait for:

| After                     | It waits                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| Filling in a field        | Not at all. Once for all of them, before the next press, and then it looks if they are still so  |
| A press                   | Until the page is quiet. It is done once, and what comes next could still show the old answer    |
| `see:` with a word        | Until it is there, for 5 seconds at most, or for as long as `--seconds` says                     |
| `see:`, and it can't come | 1.5 seconds. Only on a page where nobody did anything yet, and that has no line open to its site |

A field says how things should be, so Matcha may fill it in again when the page changes it: with another country, many
forms empty the state. A press is never done again.

**11. Jobs don't wait for each other.** `matcha all` takes a command on each line and carries them out at the same
time. Five forms on five sites take 2 seconds together, and 6 one after another. More important: they take one turn, and
not five. This works because every command names its tab. Nothing is "the current page", so nothing gets in the way.

We found most of this by watching. [We give new agents a task and nothing else](../CONTRIBUTING.md), and fix
what they trip over.

## Refs

Everything useful on a page has a ref, like `e3`.

- A ref belongs to the page the agent **last saw**. If a new page is open, old refs are refused with
  `REF_STALE`. So an agent can never click the wrong thing by accident.
- Lines that show up after `+` can be used at once.
- A name works in place of a ref: `matcha click t1 "Check out"`. It is the name that `look` shows, so an agent can
  say what it wants before it has seen the page.
- **What gets pressed is never guessed.** "Delete" is not "Delete account". When two things have the name, the
  answer lists both, with words to tell them apart: `"Tea pot > Add to cart"`.
- **A ref of a card presses the card.** Many cards have a button in their middle, and a mouse would hit that. Matcha looks
  for a place that belongs to the card itself. When there is none, it says which buttons are in it.
- **An open box comes first.** While "Delete this?" keeps people from the rest of the page, `Delete` is the button in
  that box, and the text of the page starts with it. Pressing something behind it says what is open, and what closes it.
- **Any list can be picked from.** Many sites make a drop-down out of a button and a box. `choose`, and `Size=Large` in
  `do`, open it and press the choice. If it is not there, the answer says what is.
- **Where several can be picked, the others stay.** `click` or `choose` picks one more, and `click` takes it away again. In a
  `do`, `Norway=on` and `Peru=off` say how it should be.
- **Fields have more than one name**, because many sites name them badly. The words right before a field count too, the
  hint inside it, and the head of its column. The answer says what the page calls it. But "Name" is not "Name on card":
  a name that only begins the same is a question.
- **What only people can see gets a name too.** Many pages never say that a word or an icon can be pressed. Matcha asks
  Chromium what listens to the mouse, and shows it as a button. An icon without a name is called what its maker calls the
  picture, like `button "trash"`. The page is not changed, and can't notice it.
- **A place in the picture is a name for what has none**, like `at:120,80` on a map. `click` takes it, and `drag`.
- `do` is not part of `matcha <url> <blanks>`, though they look alike. There, a bare word like `star` reads. Here, it
  presses. One word must never mean both. `run` is a command of its own for the same reason.

## Files

**The command touches files, and Matcha never does.** `upload` reads the file in the agent's own terminal, and
`download` saves it there. So an agent can't use Matcha to get at a file that it may not read itself. And it works the
same with a Matcha on a server.

**What would open in a tab becomes a file too.** Many sites show a PDF, or make one when you press "Print". `download`
gets those, without asking the site twice.

**A list in front of a file costs no extra turn.** "Export" often opens "As CSV" and "As PDF". So
`matcha download t1 Export "As CSV"` presses both. Said without the second one, the answer shows what there is to pick.

**A chart has no words.** So the text of a page says when there is one, and `matcha screenshot t1 d1` takes a picture of
just that chart, once it has finished drawing.

**A website picks a file's name.** So a download goes in a new folder each time, and its name is cleaned. In the folder
of a project, a file called `CLAUDE.md` could give orders to the next agent, and a `json.py` could run by itself.

**The page says what it takes.** `button "Resume" [takes a file] [e5]: cv.pdf` is a field for a file, with one in it. An
upload to a button that asks for nothing is an error, and not silence.

## What is missing on purpose

| Not there                    | Why                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Run any JavaScript in a page | It could scramble a secret and sneak it past the hiding. An [automation](14-automations.md) is not in the page |
| Control and Command keys     | Copy and paste could carry a secret to another site                                                            |
| Dragging text                | The same. `drag` moves things, and only on one site                                                            |

## Errors

| Code                                                  | What the agent should do                                |
| ----------------------------------------------------- | ------------------------------------------------------- |
| `REF_STALE`                                           | Look again                                              |
| `LOGIN_EXPIRED`                                       | `sign-in`                                               |
| `SITE_CHANGED`                                        | The site did not answer the way it should. Look first   |
| `NOT_DONE`                                            | The site said no. The words after it say why            |
| `NEEDS_PERSON`                                        | `ask`                                                   |
| `PERSON_BUSY`                                         | A person has this tab or browser. Wait with `answer`    |
| `LOCKED`                                              | `ask unlock`. It is only-me, so a person has to open it |
| `NOT_ALLOWED`                                         | This key or secret can't do that                        |
| `ENV_BUSY`                                            | Another Matcha has it open, or Chromium is on its way   |
| `NOT_FOUND`, `BAD_INPUT`, `NOT_SUPPORTED`, `INTERNAL` | As they say                                             |

## Keys

On its own machine, an agent needs no key: the command finds one made for this run. An agent somewhere else
gets its own, which says:

- **which environments** it may use
- **read** only, or **act** too

## HTTP and MCP

The same commands, for agents and programs without a terminal.

```
matcha look t1       POST /v1/look  {"tab":"t1"}       MCP tool "matcha"  {"commands":"look t1"}
```

They come from the same list, so they can do the same, and say it in the same words.

**MCP** is how many agents take tools. `matcha mcp` is one, on the computer of its agent. In Claude Code:

```sh
claude mcp add --scope user matcha -- matcha mcp
```

For other agents, let their settings start `matcha mcp`. On another machine it is [at `/mcp`](13-on-a-server.md).

- **One tool, not one for each command.** An agent reads about every tool that it has, also when it needs none. And one call
  takes many commands, one on each line.
- **The best way for [programs](14-automations.md).** The command is `run`, and the program goes in `input`. Many agents check what goes
  to their terminal, and refuse code with quotes and brackets in it. Here nothing is in its way.
- **Nothing to read first.** What the tool says about itself is enough to begin. The rest is in `docs` and `help`.
- **Pictures are in the answer.** On the command line, an agent has to open the file too.
- **Files only from one folder, and only to it:** the project that the agent works on, or `--folder <path>`. What Matcha
  itself saved may be given to a page too. Nothing is saved in a hidden file, because programs obey some of those. Only
  `secret write` may write one. Such an agent often can't read your disk by itself, and a page could talk it into giving
  something away. So your whole home folder is only used when you say so.
- **Not there:** what needs a terminal, like `exec`, `serve` and `stop`.
