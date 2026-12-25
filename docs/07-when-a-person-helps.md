# 7. When a person helps

People almost never touch Matcha. This page is about the other times.

## Three things only a person can do

| The agent types                                                  | The person gets                              |
| ---------------------------------------------------------------- | -------------------------------------------- |
| `ask help "Type the code we texted" --tab t1`                    | The live tab, to click and type in           |
| `ask secret "Your GitHub login" --name github --site github.com` | Two fields. What they type goes to the vault |
| `ask yes "Buy the $20 ticket?"`                                  | Yes or no, and room for a note               |

## How it goes

```
Agent    matcha ask help "Type the code" --tab t1
Matcha   here is a link
Agent    sends the link, in whatever chat it already has with the person
Agent    matcha answer aB3xK      waits, or does other work first
Person   opens the link, gives their code, helps, presses Done
Matcha   "They are done."
Agent    looks at the tab and carries on
```

**Matcha doesn't contact people. The agent does.** It already knows how to reach them. So there are no
notifications to set up and no app to install. The page works on a phone.

## The code

The person's page shows the **real** tab, secrets included. And the agent has the link too, because it sent
it. So the link alone opens nothing.

- The first time, the person picks a code that only they know. After that they use the same one.
- Five wrong tries lock it for five minutes.
- The code is never stored, only a slow fingerprint of it.

An agent could open the first link itself and pick a code before the person does. The person would notice,
because their own code would not work. To rule it out, set the code first, on the machine itself:
`matcha code`.

## Who goes first?

**The person does.** While they are on a tab, the agent can look at it but not touch it. Its commands get
`PERSON_BUSY`. If the person has been gone for 30 seconds, the agent can use the tab again.

What the person types into password fields is hidden from the agent, like any typed password.

## Pictures, not a copy of the page

The live tab is a stream of pictures, and clicks go back the other way. When someone takes over, they must
see **exactly** what is there, and a copy of the page would not promise that.

Each picture is asked for when the last one has arrived. So a slow connection gets fewer pictures, and
never a growing delay.

## Later

- A page to watch what agents did, with replay.
- `ask yes` for shortcuts that buy or send, so the exact action is what gets approved.
