# 7. When a person helps

People almost never touch Matcha. This page is about the other times.

## Four things only a person can do

| The agent types                                                  | The person gets                                |
| ---------------------------------------------------------------- | ---------------------------------------------- |
| `ask help "Type the code we texted" --tab t1`                    | The live tab, to click and type in             |
| `ask secret "Your GitHub login" --name github --site github.com` | A few fields. What they type goes to the vault |
| `ask yes "Buy the $20 ticket?"`                                  | Yes or no, and room for a note                 |
| `ask show "The password you wanted" --name shop`                 | Their own secret, to copy or delete            |

Two of these also change what an agent may do with a secret:

- `ask secret` with the name of one that is there **replaces** it.
- `ask yes "The API is on another address" --name stripe --site api.stripe.dev` lets it be used **there too**,
  if they say yes. The page says so in plain words.

**With a setup key, one ask lasts for ever.** The page has a field for the key behind one-time codes. Once that is
filled in, the agent signs in to a two-step login alone, a month later, at night.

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
