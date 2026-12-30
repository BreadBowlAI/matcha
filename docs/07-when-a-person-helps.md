# 7. When a person helps

People almost never touch Matcha. This page is about the other times.

## Five things only a person can do

| The agent types                                                  | The person gets                                 |
| ---------------------------------------------------------------- | ----------------------------------------------- |
| `ask help "Sign in to your bank" --tab t1`                       | The tab, in a window on their screen            |
| `ask secret "Your GitHub login" --name github --site github.com` | A few fields. What they type goes to the vault  |
| `ask yes 'Buy the $20 ticket?'`                                  | Yes or no, and room for a note                  |
| `ask show "The password you wanted" --name shop`                 | Their own secret, to copy or delete             |
| `ask unlock "Read your last bill" --env bank`                    | Their only-me secrets, to pick what may be used |

Two of these also change what an agent may do with a secret:

- `ask secret` with the name of one that is there **replaces** it.
- `ask yes "The API is on another address" --name stripe --site api.stripe.dev` lets it be used **there too**,
  if they say yes. The page says so in plain words.

An `ask secret` for a name that is taken by a login for **another site** starts from nothing: the old password never moves
to the new site, and the page warns the person.

**With a setup key, one ask lasts for ever.** The page has a field for the key behind one-time codes. Once that is
filled in, the agent signs in to a two-step login alone, a month later, at night.

## One browser

There is one browser. **Either the agent has it, or the person does.**

```
the agent works          it is stuck              the person           the agent goes on
┌───────────────┐        ask help                 ┌───────────────┐    ┌───────────────┐
│ nobody sees   │ ─────────────────────────────►  │ a window on   │ ─► │ nobody sees   │
│ its window    │                                 │ their screen  │    │ its window    │
└───────────────┘                                 └───────────────┘    └───────────────┘
                                                  closing it = done
```

- **The agent's browser has a real window, and nobody sees it.** Many sites stop a browser that has none. On a Mac the program
  is hidden, and on Linux it is on a screen that is only in memory (that needs `Xvfb`). On a Mac it does show while the agent
  uses a passkey: Chromium allows none in a window that is hidden.
- **The person's window is an ordinary one.** It has the same logins, and no program drives it. So they can also sign in where
  a site refuses every browser that is driven. Meanwhile the agent sees nothing, and gets `PERSON_BUSY`.
- **They need no password for it.** Whoever sits at that computer can use it already.
- **The tab loads again** each time that it changes hands. What was typed there is gone. For a page that must not load again,
  like one that waits for a code, there is `ask help … --live`: no window, and a live picture of the tab just as it is.

**Somewhere else?** Then they open the link, press **Do it here**, and the window closes. They get the live picture on their
phone. The same happens by itself where Matcha has no screen, like on a server.

**At a check for robots,** Matcha says that it is one, and to ask a person. It doesn't try to get past it, and it never pretends
to be another browser. On some sites it is enough that a person did the check once, and the agent can go on. Others still say no.
Then it is for the person to do, or for another site.

## How it goes

```
Agent    matcha ask help "Sign in to your bank" --tab t1
Matcha   opens a window, and gives a link too
Agent    tells the person, in whatever chat it already has with them
Agent    matcha answer aB3xK      waits, or does other work first
Person   signs in, and closes the window
Matcha   "They are done."
Agent    looks at the tab and carries on
```

**Matcha doesn't contact people. The agent does.** It already knows how to reach them. So there are no
notifications to set up and no app to install. The link works on a phone.

## One password

The page behind a link shows the **real** tab, secrets included. And the agent has the link too, because it sent
it. So the link alone opens nothing. It takes the person's password, and that opens their vault as well.

- **The first time, they pick it.** Whoever does that owns the vault, so only a link that was made on Matcha's own machine
  can do it. [On a server](13-on-a-server.md), type `matcha password` there first. Then they see a **recovery code**, once,
  to write on paper.
- **Given once, it lasts.** Every link opens without asking, until they do nothing for 15 minutes.
- **Five wrong tries** lock it for five minutes.
- **Forgot it?** The recovery code gets them back in, also on a new machine. Without that paper, their only-me secrets
  are gone for good. Nobody can reset it, and that is the point.

An agent on the same machine could open the first link itself and pick a password before the person does. The person
would notice, because their own would not work. To rule it out, type `matcha password` before any agent starts.

## The vault page

`matcha vault` gives a link to the person's own password manager:

| They can                           | Good to know                                                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Search, look, copy, change, delete | Each look is a line in the log. Old passwords are kept, 10 at most                                              |
| Say who may use each one           | Agents at any time, or **only me**                                                                              |
| Sort with tags                     | Like by project. One login can have many                                                                        |
| Import logins                      | A CSV file from a browser or another password manager. They start as **only me**                                |
| Export logins                      | A CSV file that those can read: everything, or only some tags. Without passkeys. It asks for the password again |
| Lock                               | Stops every browser that uses only-me secrets, at once                                                          |
| Change the password                | Or make a new recovery code, which gives everything new keys                                                    |

## Who goes first?

**The person does.** While they have the window, the agent waits. While they are on a tab with the link, the agent can look at it but not touch it. Its commands get
`PERSON_BUSY`. If the person has been gone for 30 seconds, the agent can use the tab again.

What the person types into password fields is hidden from the agent, like any typed password. Not when they press
"Show password" before they type: by then that is an ordinary field.

## Pictures, not a copy of the page

The live tab is a stream of pictures, and clicks go back the other way. When someone takes over, they must
see **exactly** what is there, and a copy of the page would not promise that.

Each picture is asked for when the last one has arrived. So a slow connection gets fewer pictures, and
never a growing delay.

## Later

- A page to watch what agents did, with replay.
- `ask yes` for a change that buys or sends, so the exact action is what gets approved.
