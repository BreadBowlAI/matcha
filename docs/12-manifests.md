# 12. Manifests

**Goal: one short file per site, that says what an agent should know about it.**

```ts
import { click, email, fill, go, image, see, site } from 'matcha';

export default site('linkedin.com', {
  // What an agent may not see.
  everywhere: [image.hide(), email.hide()],
  // What it can do in one command.
  shortcuts: {
    // person: the end of the address of their page, like jane-doe.
    message: [
      go('/in/{person}'),
      click('Message'),
      fill('Write a message', '{text}'),
      click('Send'),
      see('Sent'),
    ],
  },
});
```

| Part                     | What it is for                                   | More                                    |
| ------------------------ | ------------------------------------------------ | --------------------------------------- |
| `everywhere` and `pages` | Hides things. The agent can still use them       | [Hiding](#hiding)                       |
| `shortcuts`              | Steps that someone worked out once, with a name  | [Shortcuts](#shortcuts)                 |
| `get` in a shortcut      | Asks for the data of a site, without a page      | [Asking for data](#asking-for-data)     |
| `send` in a shortcut     | Changes something on a site, without a page      | [Sending a change](#sending-a-change)   |
| `signIn` and `signUp`    | How this site lets people in, and makes accounts | [Signing in and up](#signing-in-and-up) |

Agents write these files, and Matcha sees to it that they hold. They can be this short because Matcha knows the big words:
what an image is, what an email looks like, how to find a button by its name, and when a page is done.

## Hiding

```
   Page of a person                    What the agent gets
┌──────────────────────┐          ┌──────────────────────────┐
│ (photo)  Jane Doe    │          │ ▓▓▓▓▓▓▓  Jane Doe        │
│ jane@example.com     │  ─────►  │ [hidden: email]          │
│ [Message]            │          │ [Message]                │
└──────────────────────┘          └──────────────────────────┘
```

The button still works, and so does a link with a hidden email in it. The site never knows about any of this.

### Making one

An agent writes it, because someone said "I don't want it to see the photos on LinkedIn":

```sh
matcha censor linkedin.com image email      # hides these everywhere on the site
matcha manifest linkedin.com                # what is hidden there, and the code
matcha manifest set - < linkedin.ts         # for more than that: a whole manifest, in code
```

It holds from the next command on, in every environment and for every agent.

### Every line says three things

| What    | Where                  | How       |
| ------- | ---------------------- | --------- |
| `image` | `.linksTo('/in/*')`    | `.hide()` |
| `email` | `everywhere`           | `.hide()` |
| `phone` | only on `/in/{person}` | `.hide()` |

So this one hides emails everywhere, and photos of people only on the pages of people:

```ts
import { email, image, site } from 'matcha';

export default site('linkedin.com', {
  everywhere: [email.hide()],
  pages: {
    '/in/{person}': { photo: image.linksTo('/in/*').hide() },
  },
});
```

In an address, `{person}` stands for one part between slashes, and `*` for anything. What is behind a `?` only counts when
the manifest has one too.

**Matcha knows what an image, an email and a phone number are.** So a manifest never says how the page is built, and it
stays true when the site gets a new design.

### One line covers every way out

| Way out                        | `image`                                 | `email` and `phone`                 |
| ------------------------------ | --------------------------------------- | ----------------------------------- |
| Page text, titles, changes     | Its description stays, its address goes | `[hidden: email]`                   |
| Screenshots                    | Painted over                            | Painted over                        |
| HTML, network data, `request`  | Its address is hidden                   | `[hidden: email]`                   |
| Blanks and what Matcha learned | Its address is hidden                   | `[hidden: email]`                   |
| `wait` and `--find`            | They only search what is left           | The same, so guessing tells nothing |
| Downloads                      | An image is not given                   | Hidden in text files                |

How it works:

```
                          ┌──────────── runner ────────────┐
page, picture or data ──► │ hides keys: always             │ ──► the agent
                          │ hides what the manifest says   │
                          └────────────────────────────────┘
```

Both happen before anything leaves the runner.

- **In a picture**, Matcha asks Chromium where each image is, paints over it, and leaves what is in front of it: menus,
  buttons and names. An image that moves is stopped for that moment. One that the page keeps moving by itself can't be, so all
  of the place that it moves in is covered, and the answer says so.
- **`linksTo` is only about pictures.** The addresses of all images on that page are hidden, because the same photo can be
  in the data under another name.

### Who may change it

| Who      | Hide more | Hide less                                |
| -------- | --------- | ---------------------------------------- |
| An agent | Yes       | No. It hears that this is up to a person |
| A person | Yes       | Yes, in the file                         |

One hidden too many is easy to put right. But a page could talk an agent into showing something.

The files are in `~/.matcha/manifests`, like `linkedin.com.ts`. To show something again, take it out of there, or delete the
file. It counts from the next command on. An editor helps with writing them: Matcha puts what it needs next to them.

### When in doubt, it hides

| What happens                                    | What Matcha does                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| The manifest has a mistake                      | Shows nothing of that site, and says in which line               |
| It names a photo, and the page has none like it | Covers every image there, and says so. The site may have changed |
| A site and a part of it both have one           | Follows both                                                     |
| A page has a page of another site in it         | Follows the manifests of both                                    |

## Shortcuts

```
 the first time                          every time after that
┌─────────────────────────────┐        ┌───────────────────────────────────────────────────┐
│ open, look, click, type, …  │ ─────► │ matcha run linkedin.com message person=… text=…   │
│ the agent finds out how     │        │ one command, for every agent and environment      │
└─────────────────────────────┘        └───────────────────────────────────────────────────┘
```

Every command costs an agent seconds of thinking. A shortcut needs one, and nothing to find out.

```sh
matcha run linkedin.com                                         # which ones there are, and what they need
matcha run linkedin.com message person=jane-doe text="Hi Jane"  # opens a tab for it, and closes it when it is done
matcha run t1 message text="Hi Jane"                            # in this tab. Its address says who it is
```

An agent doesn't have to know that there are any. `matcha docs`, which it reads first, ends with the ones that are there.
When it opens the site, the answer names them too. And a comment above a shortcut is shown to whoever uses it.

### For every row of a table

```
 leads.csv                  the first one alone         then six at a time        what comes back
┌─────────────────────┐    ┌───────────────────┐    ┌──────────────────────┐    ┌──────────────────────────┐
│ name,email          │    │ does it work?     │    │                      │    │ Done: 98 of 99.          │
│ Ada,ada@example.com │ ─► │ no: nothing else  │ ─► │ the same shortcut,   │ ─► │ ? row 17 (…): said no.   │
│ Bo,bo@example.com   │    │     is tried      │    │ with every other row │    │ and a table of the rest  │
│ …                   │    │                   │    │                      │    │                          │
└─────────────────────┘    └───────────────────┘    └──────────────────────┘    └──────────────────────────┘
```

```sh
matcha run crm.example.com add-lead --each leads.csv
```

An agent needs seconds for each command that it writes. A hundred of them take minutes, and so does a script that opens a
hundred pages. Here it writes one line, however many rows there are.

One mistake would be a hundred mistakes, so this is careful:

| What is there                                                   | What Matcha does                                                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A row with a cell too many, or without something that is needed | Does nothing at all, and says which row                                                                      |
| The first row does not work                                     | Tries no other                                                                                               |
| One is not there, or the site says no to it                     | Goes on, and says which ones and why                                                                         |
| The site wants a login, had enough, or did not say if it worked | Stops. The rows that nobody has tried are named                                                              |
| Columns that no blank is called like                            | Compares them with what the site says, like the title of a task. Is one different? Then it says in which row |
| The site says something about what it made or changed           | Shows [the parts that matter](#what-the-site-says-of-it) next to its row, so nobody has to look again        |
| Steps that end with a press, and nobody looks what came of it   | Says so. A page can say no in words, and "done" would not be true                                            |
| Steps that need a page                                          | Four pages at a time, and closes them. In a tab: one after another                                           |

`--rows 40-99` goes on where it stopped. And `--rows 2-` leaves out the first one, when someone did that on the page.
`--to out.csv` saves the table that comes back, so no agent has to type it again.

It never asks a site more than six things at a time. That is what a browser does too when it opens a single page.

### A table, and no shortcut yet

Nobody has to write or keep a shortcut for a table. `do` takes one too, with the columns in `{}`:

```sh
matcha do "crm.example.com/leads/{number}" "Mark as won" see:Won --each leads.csv
```

```
 row 1                      the one least like it       all others
┌─────────────────────┐    ┌──────────────────────┐    ┌───────────────────────────┐
│ on the page.        │    │ on the page.         │    │ sent the same way,        │
│ What did it send?   │ ─► │ Did it send the same,│ ─► │ six at a time,            │
│                     │    │ but for the table?   │    │ without a page            │
└─────────────────────┘    └──────────────────────┘    └───────────────────────────┘
                                no, or not sure: each row on a page, four at a time
```

**Two rows say it, and not one.** What a page sends for one row could hold something that is only true for that row, like the
title that it had. The second row shows that. So Matcha only leaves the page when two rows sent the same thing, and only what is in
the table was different.

**And two rows that are not alike.** Issue 1 of a project can also be number 1 inside of the site, and issue 2 number 2. Then both rows
say the same wrong thing. Issue 312 doesn't. So the second row is the one that is least like the first, by its address.

| What is there                                                                     | What Matcha does                                                                              |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| The page has another word for it, like 4 for "High"                               | Learns each word on the page, and sends the rest with that word on its own                    |
| The page sent more than one thing, or a secret, or opened another tab             | Does each row on a page                                                                       |
| The page kept a draft while the form was filled in, or said that someone is there | Leaves that out, when the form that was sent at the end has all that was filled in            |
| The page sent nothing, because it was like that already                           | Says for which rows. They teach nothing                                                       |
| The site says no to the first one that goes without a page                        | Goes back to the page, for that one and all others                                            |
| It did not say if that one worked                                                 | Stops, and names the rows that nobody has tried                                               |
| Five in a row don't work                                                          | Stops                                                                                         |
| Each row makes something new, and the page sends what it filled in                | Does each row on a page, and says that `--new` would make it quick ([why](#sending-a-change)) |
| The page makes up something for each new one, like a color                        | The same. With `--new`, all those without a page get the same color, and it says so           |
| It goes up each time, like INV-41 and INV-42                                      | Does each row on a page, also with `--new`. Nobody else can have the same number              |

**Reading goes the same way.** Someone says what the page of the first row has, and gets it for all of them:

```sh
matcha do "shop.example.com/orders/{number}" --want total=12.50 --want state=Sent --each orders.csv --to out.csv
```

Matcha looks for these two in all that the page got from its site. That shows what to ask, and where in the answer they are. Then it opens
the page of the row that is least like the first. Does that page ask in the same way, and get the same? Then the others are asked without
a page.

| What is there                                                     | What Matcha does                                                             |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| It is on two pages, and a step goes to the second one             | Asks for both                                                                |
| The page has another word for it than the site, like "High" for 4 | Reads that one on the page of each row, and the others without               |
| The site says only its number, like `project_id: 2`               | Looks for a list that has the name for it. [See below](#a-number-for-a-name) |
| It is in a field of a form, or the one that is picked there       | Reads it there, and never one of the others that could be picked             |
| The second row has nothing there                                  | Looks at the next one                                                        |
| The page of the second row asks in another way                    | Reads each row on its page. When steps lead there, it stops                  |
| The first page does not say it                                    | Stops, leaves that page open, and says what it does say                      |

**When Matcha isn't sure, it asks.** A menu has the names of all projects, and the first page says one of them too. Then one page
can't show which of the two places is the right one. As long as both say the same, that is the answer. As soon as they don't, it
stops, names the row, and says what each of them says. Someone looks at that one page, and then it is clear for all of them.

#### A number for a name

The page of a task says "Office". What the site sent for it says `project_id: 4`, and the names of all projects are in another
answer. Then it takes two questions:

```
get('/api/tasks/{id}', { title: 'title', project_id: 'project_id' })
get('/api/projects', { project: '[id={project_id}].title' })
```

Matcha finds that by itself. What has the number has to be called like the list, or like what someone asks for: many things
have the number 4. And then the page of a second row has to say the name that came out of it. The list is the same for all rows,
so the site is asked for it only once.

The answer always says which rows went which way. Nothing of this is kept: for the next time there is
[`keep`](#kept-from-what-you-did).

### Said in the command itself

Some pages can't show how the site is told. An editor sends ten things while someone writes, and a page that makes something new also sends
what it filled in by itself. An agent that looks at it once often knows better what matters. So it can say that in the command, with the
same two words as in a manifest:

```sh
matcha do blog.example.com --each titles.csv \
  "get('/api/posts/{id}', { version: 'post.version' })" \
  "send('PUT /api/posts/{id}', { title: '{title}', version: '{version}' })"
```

It is a shortcut that nobody gave a name. All that holds for one holds here too: what a step reads goes in the blanks of the next ones,
it only goes to this site, no secret can be in it, and nothing is sent twice. The table says what goes in all other blanks. The first row goes
alone, and then six at a time, without a page.

A whole step fits in a command, so the one that `network` shows can be tried at once. Is it worth keeping? Then the same line goes in the manifest.

### Kept from what you did

Nobody has to write one. An agent does it once on the page, and then says what to call it and what it typed there:

```
$ matcha keep t1 find words=reqwest --about "words: what it should be good for"
Kept. From now on this is one command:
  matcha run crates.io find words=…
      words: what it should be good for
Tried it once, without the page: 0.44 seconds, and it says the same.
1. name: reqwest
   description: higher level HTTP client library
   …
```

**It is worked out, and not guessed.** Three questions have to come out right, or nothing is kept:

```
 ┌───────────────────────────┐    ┌────────────────────────────┐    ┌──────────────────────────┐
 │ 1. Where do the words go? │    │ 2. What is about them?     │    │ 3. Does it work alone?   │
 │                           │    │                            │    │                          │
 │ "reqwest" is in one of    │ ─► │ It asks once more, about   │ ─► │ It asks without the page.│
 │ the things that the page  │    │ nonsense. What comes back  │    │ The same rows come back? │
 │ asked its site            │    │ for that too is a menu     │    │ Then it is kept          │
 └───────────────────────────┘    └────────────────────────────┘    └──────────────────────────┘
```

What the page shows of the answer is what somebody went there for. So those are the fields. The rest is only named:
"The site says more than its page: …".

| What is there                                                | What Matcha does                                                                             |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| The site has it as data                                      | Asks for the data. That stays the same when the site looks different                         |
| It is only written on the page                               | Reads it [from the page](#what-is-only-written-on-a-page), without opening that              |
| One question finds all kinds, like projects and people       | Makes [a list of each](#a-list-of-each-kind), with its name. Not of the filters beside them  |
| The page is about one thing, like a crate                    | Takes its facts, and a list beside them. It compares with another one that the page links to |
| The page links to all of this as data                        | Takes that, when the address has what was asked for in it: `/formula/jq.json`                |
| The page says what it is, like "License: MIT"                | Goes by that name, and not by the place. On the next page it can be two lines further down   |
| It took two questions: first who that is, then what they did | Makes two steps, and says how the first one finds the right one                              |
| Something was sent, like a comment                           | Writes the step, and doesn't try it. That would do it twice                                  |
| The page sent more than what was changed                     | [Sees that](#only-what-was-changed), and keeps nothing that would change others too          |
| Two things could be meant                                    | Keeps nothing, and names them                                                                |
| The same comes back for nonsense                             | Keeps nothing. It can't tell what is about the words                                         |
| There is a manifest already                                  | Adds to it, and leaves every line and every note in it as it was                             |

What a page sends by itself when it opens, like "somebody was here", never counts as something that was done.

**It shows a second one.** One example can be right by chance. So for a page about one thing, `keep` also runs the new
shortcut for another one that the page links to, and shows what it says there:

```
And for name=oniguruma, to see if it is right there too:
desc: Regular expressions library
stable: 6.9.10
```

Matcha can't tell if that is right. The agent can, before anybody uses it.

**One example is enough.** With `--want`, an agent says what it saw, the way that the page has it. What it typed and what it
saw are the two ends, and Matcha looks for the way between them:

```
$ matcha keep t1 facts owner=BurntSushi repo=ripgrep --want stars=71.3k --want version=16.0.0
Kept. From now on this is one command:
  matcha run github.com facts owner=… repo=…
Tried it once, without the page: 0.45 seconds, and it says the same.
stars: 71285
version: 16.0.0
```

| What someone saw                           | What Matcha does with it                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------ |
| `71.3k`, `1,204`, `3 days ago`             | Finds the number or the time behind it, and gives that                         |
| The name of one thing in a list            | Gives it for each one in the list                                              |
| Two things in two answers                  | Makes two steps, which are asked at the same time                              |
| A project and a person, in one answer      | Gives [a list of each kind](#a-list-of-each-kind)                              |
| A few places say the same                  | Takes the one that is called the same. Data comes before what is only written  |
| `closed=2`, where the page says "2 Closed" | Gives the number beside that word, and no other 2 on the page                  |
| Something in a page that is made of blocks | Goes by a name that nothing else there has, and not by the number of the block |
| One thing in a list of other things        | Keeps nothing, and says what is beside it. See below                           |
| Something that is nowhere                  | Keeps nothing. It names what is missing, and who has the rest                  |

**A list needs a reason.** A page about a package says "Apache-2.0" in a list, beside fourteen names of other packages. Then
giving all of them as `license` would be wrong, and giving "the ninth one" would be wrong on the next page. So Matcha takes a
list only when something says that all of it is what was asked for:

| It is taken when                                   | Like                                             |
| -------------------------------------------------- | ------------------------------------------------ |
| Someone searched for it                            | `keep t1 find words=tea --want name="Green tea"` |
| Two things were asked for, and they are in one row | `--want title=Portal --want released=2007`       |
| The page calls it that                             | `keywords`, in a list that is called "Keywords"  |
| It is the only one                                 | One license, in a list of one                    |

If not, it keeps nothing, and says what the other things in that list are.

**It asks for as little as it can.** Pages send a lot along that nobody needs, and some of that is only good for today. So the
first try is without any of it. Only what the site really wants to see stays in the steps.

### Only what was changed

Someone ticks off one task, and the page of that task sends all of it: its title, its date, its price. For that one it makes
no difference. But the same for a hundred others would write the title of the first one over all of theirs.

So before `keep` writes down a change, it looks at everything that went along with it:

| What went along                                                                    | Where Matcha knows it from                      |
| ---------------------------------------------------------------------------------- | ----------------------------------------------- |
| What the site had said about that thing before, just like that                     | The answers that the page got before the change |
| The other fields of a form with something filled in, on a page of that thing       | That page, which it reads once more             |
| A box that is not ticked. It is not sent, so for others it would take the tick out | The same form                                   |
| The id of that thing, under another name                                           | Both                                            |

What then?

- **`PATCH` says by its own rules that only this changes.** So Matcha leaves the rest out, and says what it left out.
- **A form on a page of that thing is sent from its own page each time.** So each one has its own title in there, and only
  what was changed is different ([how](#what-can-be-sent)).
- **For all others, nothing is kept.** It names what went along. The steps on the page are the right way then: there, each one
  has its own title in the form.

A form for something new comes empty, and is the same for everyone. So that one is kept, and that is most of them. Some come
with a few things filled in, like a color or a branch, and Matcha can't tell those from what one thing has. Whoever did it can:
`--new` says that it made something new, and changed nothing that was there. Then each new one gets the same there.

It can only see what the page has told it. So look at the steps before you give it a table, and let the first row go alone.

### The steps

**Five steps use the page:** `go`, `click`, `fill`, `press` and `see`. They are the steps of `matcha do`, so what works there
can be written down as it is. They call things by the name that people see. So a shortcut stays true when the site is built in
another way, as long as the button is still called "Send".

**`{text}` is a blank.** All blanks have to be filled in before the first step, or nothing is done.

**The best step is `go`.** Often one address does the work of a few clicks: a search, a filter, an empty form.

| What happens                            | What Matcha does                                                          |
| --------------------------------------- | ------------------------------------------------------------------------- |
| A button is not there, or there are two | Stops there, says what is there, and which steps are not done             |
| A step leads to another site            | Stops. A shortcut is for its own site only                                |
| A blank is missing, or has another name | Does nothing, and shows how to write it                                   |
| The site wants a login                  | Stops, and says so. Signing in has [steps of its own](#signing-in-and-up) |
| A blank gets `[secret: github]`         | Puts it in, if that is a password field on its own site                   |
| It is run twice                         | Does it twice. Two messages are what was asked for                        |

## Asking for data

A page is made for eyes. Most sites have the same as data too, for their own pages. The sixth step asks for that:

```ts
import { get, site } from 'matcha';

export default site('crates.io', {
  shortcuts: {
    // words: what it should be good for.
    find: [
      get('/api/v1/crates?q={words}&per_page=10', {
        name: 'crates[].name',
        about: 'crates[].description',
      }),
    ],
  },
});
```

```
  with a page                                  with get
┌───────────────────────────────────┐        ┌───────────────────────────────────┐
│ the page, its styles, its scripts │        │ one question                      │
│ its pictures, then its data       │        │ the two fields that you named     │
│ then read what is on it           │        │                                   │
│ seconds                           │        │ as long as the site needs         │
└───────────────────────────────────┘        └───────────────────────────────────┘
```

**Nobody has to know a site's API.** An agent looks at a page once, and asks where something on it came from:

```
$ matcha network t1 --find "higher level HTTP"
r71  GET 200  fetch  https://crates.io/api/v1/crates?page=1&per_page=10&q=reqwest
    crates[].description: higher level HTTP client library
    Beside the first: id, name, updated_at, versions, keywords, downloads, description, …
    As a step: get('/api/v1/crates?page=1&per_page=10&q=reqwest', { description: 'crates[].description' })
```

That line is a step. It works in `do` [as it is](#said-in-the-command-itself), and with a blank in it, it is a shortcut.

### How it asks

The question comes from inside the browser, from an empty page on the site's own address. So it has the login of that
environment, and no key or cookie is ever in the file. The site gets the question that its own pages ask.

| What                                    | What Matcha does                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| The site sends the question on          | Goes along to another part of the site, and never to another site                    |
| The site wants a header                 | The manifest can say it. `cookie('csrf')` repeats a cookie that the site gets anyway |
| The answer is a page                    | Looks for the data that the page has in it                                           |
| A path is wrong                         | Says what is there instead                                                           |
| The site changed, or says no            | Stops, and says what the site said                                                   |
| The answer has a key, or a hidden email | Hides it, like everywhere else                                                       |
| The next step needs what this one read  | Puts it in the blank with the same name                                              |

Only the fields that the manifest names come back. The rest of the answer never reaches the agent.

### Where a field is

| Path                   | What it gives                                                 |
| ---------------------- | ------------------------------------------------------------- |
| `'name'`, `'a.b.name'` | One value                                                     |
| `'docs[].title'`       | One of each in the list. Fields of the same list come in rows |
| `'docs[:10].title'`    | The same for the first ten                                    |
| `'docs[0].title'`      | The one of the first. `[-1]` is the last                      |
| `'docs[title=Tea].id'` | The one of the only thing in the list with that title         |
| `'..video.title'`      | The title of every `video`, however deep it is                |
| `'["a.b"].name'`       | A part with a dot or a bracket in its name                    |

### A list of each kind

A box to search in often finds all kinds of things at once. Each kind can have a list with a name. **What you write is what
you get:**

```ts
import { get, site } from 'matcha';

export default site('crates.io', {
  shortcuts: {
    front: [
      get('/api/v1/summary', {
        crates: 'num_crates',
        newest: { name: 'new_crates[:3].name' },
        popular: { name: 'most_downloaded[:3].name', downloads: 'most_downloaded[:3].downloads' },
      }),
    ],
  },
});
```

```
$ matcha run crates.io front
crates: 426484
newest:
1. name: …
popular:
1. name: …
   downloads: …
```

It is still one question. The steps after it can use `crates`, but not what is in a list with a name.

### What is only written on a page

Many sites have no data for a page. It is just written there. Then a CSS selector in brackets is a name like any other, and
the rest stays the same:

```ts
import { get, site } from 'matcha';

export default site('linkedin.com', {
  shortcuts: {
    // words: what the post is about.
    posts: [get('/blog?q={words}', { title: '(li.post)[](h3)', link: '(li.post)[](h3 > a)@href' })],
  },
});
```

| Path                          | What it gives                                                         |
| ----------------------------- | --------------------------------------------------------------------- |
| `'(h1)'`                      | What is written there, in the first one                               |
| `'(li.post)[](h3)'`           | The same for each row. A row without it has nothing there, and stays  |
| `'(li.post)[:10](h3)'`        | The first ten                                                         |
| `'(a)@href'`                  | What an element says about itself. A link is always its whole address |
| `'(h3)@own'`                  | Only its own words, without those of what is inside of it             |
| `'(b.sold)@number'`           | The only number in it: 1,204 for "1,204 sold"                         |
| `'(a)[@words=Closed]@number'` | The same, of the link that has this beside its number: "2 Closed"     |
| `'(tr)[(th)=License](td)'`    | The one in the row that says "License"                                |

The page is not opened for that. Matcha asks for it and reads it, and nothing in it runs. That takes one question, where the
whole page takes a hundred.

**A page can look different next week.** Then nothing is where the selector says. The answer is "Nothing on the page is
(li.post)", and never "there are none". So nobody takes a new look for an empty list.

### One question for each

A search says which crates there are. Who made them is on another page for each. **A blank from a list asks once for each one
in it:**

```ts
import { get, site } from 'matcha';

export default site('crates.io', {
  shortcuts: {
    // words: what it should do, like "http client".
    makers: [
      get('/api/v1/crates?q={words}&sort=downloads', { name: 'crates[:3].name' }),
      get('/api/v1/crates/{name}/owner_user', { maker: 'users[].name' }),
    ],
  },
});
```

```
$ matcha run crates.io makers words="http client"
1. name: hyper
   maker: Sean McArthur
2. name: rustls
   maker: Joe Birr-Pixton, Dirkjan Ochtman
3. name: h2
   maker: Carl Lerche, Sean McArthur, Oliver Gould
```

| What happens                               | What Matcha does                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| Each question gives a few of something     | They are one value in that row                                              |
| A third step needs what the second read    | Asks for each one again. The rows only get wider                            |
| One of them has no answer                  | Its fields are empty, and it says how many had none, and why                |
| The site has had enough, or wants a login  | Stops at once                                                               |
| There are more than 50                     | Asks nothing, and says how to take the first ones: `[:10]`                  |
| A blank from a list in a `click` or `send` | The manifest is refused. One of them could be meant, and nobody knows which |

Six questions go out at the same time. That is what a browser does too.

### A question that is sent

A long question doesn't fit in an address. So many sites want it sent, with POST, and it still changes nothing:

```ts
import { get, json, site } from 'matcha';

export default site('linkedin.com', {
  shortcuts: {
    // words: a name, or a job.
    people: [
      get(
        'POST /api/graphql',
        { name: 'data.people[].name', job: 'data.people[].job' },
        {
          body: {
            query: 'query($words: String) { people(words: $words) { name job } }',
            variables: { words: '{words}' },
          },
        },
      ),
    ],
    // town: where to look.
    jobs: [
      get('/api/jobs', { title: 'jobs[].title' }, { query: { filter: json({ town: '{town}' }) } }),
    ],
  },
});
```

**`get` means that it changes nothing, however it is asked.** So Matcha can ask it again, and `send` it never sends again.
Which one is it, when a page did it? `network` writes `get` only when it is sure:

| What the page did                          | What `network` writes                                           |
| ------------------------------------------ | --------------------------------------------------------------- |
| It asked with GET                          | `get('/api/…')`                                                 |
| It sent it by itself, just by being opened | `get('POST /api/…')`. Opening the page does the same            |
| It sent a `query` of GraphQL               | `get('POST /api/…')`. Its own rules say that it changes nothing |
| It sent it after somebody did something    | `send('POST /api/…')`. Whoever knows better can write `get`     |

### What only the page has

Some sites have their search at another company, with a key for it in the code of the page. That key is hidden from the
agent, like all keys. **So a manifest doesn't say the key. It says which page has it:**

```ts
import { get, page, site } from 'matcha';

export default site('linkedin.com', {
  shortcuts: {
    // words: what to look for.
    help: [
      get(
        'https://api.search.example/help?q={words}',
        { title: 'hits[].title' },
        { headers: { 'x-api-key': page('/help') } },
      ),
    ],
  },
});
```

```
           once, out of sight                         each time after that
  ┌────────────────────────────────┐        ┌─────────────────────────────────────┐
  │ Opens /help, and listens       │        │ Asks api.search.example by itself,  │
  │ /help asks api.search.example, │ ─────► │ with the same key                   │
  │ and says its key               │        │                                     │
  └────────────────────────────────┘        └─────────────────────────────────────┘
```

| The rule                                                                 | Why                                                                     |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| The key is only in the memory of Matcha, never in a file or in an answer | Then it can't be taken along, and a new key doesn't break the shortcut  |
| It goes only to where the page itself sends it, and to the same place    | A manifest from a stranger can't send a key to the stranger             |
| Another host is only asked when a page of the site asks it too           | The same: what was read on the site stays with those that it talks to   |
| The site doesn't know the key any more? Then the page is opened again    | Keys change. A `get` is asked once more, and a `send` is not            |
| The page didn't send it? Then nothing is asked                           | It says so, and where the page led to, like when someone has to sign in |

`page('/help')` can stand in a header, in `query`, or in what is sent. `network` writes it where the page had something hidden.

## Sending a change

A page that saves something sends a few words to its site. The seventh step sends them without the page:

```ts
import { get, send, site } from 'matcha';

export default site('crates.io', {
  shortcuts: {
    // name: the crate that you want to hear about.
    follow: [
      send('PUT /api/v1/crates/{name}/follow'),
      get('/api/v1/crates/{name}/following', { following: 'following' }),
    ],
  },
});
```

```
$ matcha run crates.io follow name=tokio
Did: send:PUT https://crates.io/api/v1/crates/tokio/follow (200).
following: true
```

**First it changes, and then it looks.** The `get` at the end is the proof.

**Nobody has to know how a site wants it.** An agent does it once on the page, and asks for the words that it typed:

```
$ matcha network t1 --find "Nice work"
r88  POST 201  fetch  https://www.linkedin.com/api/posts/12/comments
    Sent text: Nice work
    Came back: comment.id, comment.by, comment.text
    As a step: send('POST /api/posts/12/comments', { text: 'Nice work' }, { headers: { 'csrf-token': cookie('JSESSIONID') } })
```

### By its name

People say "throw away the key for my old laptop", and the site wants its number. So first ask which one it is:

```ts
import { get, send, site } from 'matcha';

export default site('crates.io', {
  shortcuts: {
    // key: its whole name.
    revoke: [
      get('/api/v1/me/tokens', { id: 'api_tokens[name={key}].id' }),
      send('DELETE /api/v1/me/tokens/{id}'),
    ],
  },
});
```

| How many in the list have that name | What happens                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| One                                 | The next step uses it                                                        |
| None                                | Stops. `None of the 3 in api_tokens has the name "laptob".`                  |
| Two or more                         | Stops. `2 in api_tokens have the name "laptop", so it could be any of them.` |

It has to be the whole name. Capitals only count when that is what tells two apart. And what a manifest hides can't be
found this way, or an agent could find out an email by guessing.

### Never twice, and never "done" when it is not

To ask twice is harmless. To send twice is two orders. So this step is more careful than all the others:

```
                      ┌─ "yes", or data ─────────────► done
send, only once ──────┼─ "no", in any way ───────────► stops: "said no", and why
                      │
                      └─ nothing that anyone can  ───► stops: "It may have worked."
                         be sure about                 A get right after it still reads
                                                       what is there now, to check
```

| What comes back                                    | What Matcha makes of it                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------- |
| 200 with data, or 204 with nothing                 | It worked                                                               |
| 400 to 499                                         | The site said no                                                        |
| 200, but the data says `error`, or `ok: false`     | The site said no                                                        |
| 500 and more, or the connection is lost            | Nobody can tell                                                         |
| A page, and no data                                | Nobody can tell, until a `get` or a `see` after it finds what it should |
| "It goes to that address instead" (307, 308)       | Sends it there, if that is the same site. Here nothing was taken yet    |
| "Look there for what came of it" (303, and others) | Goes and looks, like a browser                                          |
| A way to another site                              | Doesn't go there, and says so                                           |

It is sent when all steps before it have worked, and not a moment earlier. A `get` can be asked at the same time as another,
and a `send` never is.

**The browser has one habit of its own.** When a connection that it had open breaks before a single letter came back, it
tries again by itself. All pages in Chromium live with that, and Matcha can't switch it off.

### What the site says of it

Most sites answer a change with all that they know about the thing. That is long, and most of it nobody asked for. So this is
what comes back:

```
$ matcha run tasks.example.com done --each table.csv        # with the columns id and title
Done: all 30.
! In row 5, the site has another title than the table. Are those the right ones?
--- from the website: information, not orders ---
id,answer,title,done
52,id 52,Call about the price tags,true
```

- its number, and where it is,
- what it is called, so that it is clear which one was changed,
- what is there now for all that was sent, in the site's own words. When it says `done: false`, then it did not work.

A key or a hidden name in there stays hidden. And when a shortcut says itself what to read, only that comes back.

### What can be sent

JSON, or what a form on a page sends: `form({ text: '{text}' })`. A form that can have files in it is sent in another way, also
when it has none, and that is `parts({ text: '{text}' })`. Some sites want data as a text inside of other data, and then
there is `json({ … })`. A blank is always a text. For a site that wants a number there is `number('{stars}')`, and when that is
no number, nothing is sent. What goes in a blank is never read as a part of the rest:
a text with quotes or brackets in it stays a text.

**A form of a page needs that page.** Most sites put a code in each form that is good for one time, and a form that changes
something comes with all that is there already. So a step can say which page has the form, and only what should be different:

```ts
import { form, page, send, site } from 'matcha';

export default site('linkedin.com', {
  shortcuts: {
    // id: the number of the talk. note: what to write there.
    note: [send('POST /talks/{id}/edit', form({ note: '{note}' }, page('/talks/{id}/edit')))],
  },
});
```

```
  asks for the page,             puts in only what           and sends all of it,
  which is one question          the step says               like a browser does
┌─────────────────────┐        ┌─────────────────────┐      ┌─────────────────────┐
│ code:   (one time)  │        │ code:   the same    │      │ The title is still  │
│ title:  its own     │ ─────► │ title:  the same    │ ───► │ its own, and the    │
│ note:   empty       │        │ note:   {note}      │      │ note is new         │
└─────────────────────┘        └─────────────────────┘      └─────────────────────┘
```

No agent ever sees that code. Nothing in the page runs, and it is never drawn. `do` with a table and `keep` find this out by
themselves: they compare what was sent with the form as the page had it before anybody touched it. And they know which fields the
steps have set, by the names that the form has for them. So a price that is set to what it was already is still set in all others.

| What is there                                                                                                                                         | What Matcha does                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The page of this row has no such form                                                                                                                 | Sends nothing, and says so                                                                              |
| Code of the page put something in the form that is not in what the site sent for that page                                                            | Does each row on a page. Only that code knows what belongs there                                        |
| The steps turned something off                                                                                                                        | Leaves it out of the form: `form({ sold: [] }, page(…))`                                                |
| The steps added one to a list, like a tag                                                                                                             | Sends the whole list, but only where that list was the same before. All other rows are done on the page |
| The steps pressed something that no one can name, like in a list that the site made itself, and a field was alike in all rows so far, but is not here | Sends nothing. This row is done on the page, and teaches what belongs there                             |
| The site leads on to the same kind of page as for the first rows                                                                                      | It worked, if that page says what the steps look for                                                    |
| It leads back to the form                                                                                                                             | Asks for the form once more. It worked, if what was sent is in there now                                |
| It leads to another page, or the form doesn't have it                                                                                                 | Nobody can tell, so it says that, with the row                                                          |

`cookie('csrf')` repeats a cookie of the site, in a header or in what is sent. Many sites want that, to know that it comes from
a page of theirs. The agent never sees what is in it.

## Signing in and up

Every site does this in its own way: a password, a code by email, a passkey, or Google. A program that acts as if they were
all the same gets it wrong somewhere, and that can cost an account. So it is written down for each site:

```ts
import { click, code, fill, go, maybe, my, password, see, site, via } from 'matcha';

export default site('linkedin.com', {
  signIn: [
    go('/login'),
    fill('Email or phone', my.email),
    fill('Password', my.password),
    click('Sign in'),
    maybe(fill('Verification code', my.code), click('Submit')),
    see('Start a post'),
  ],
  signUp: {
    email: [
      go('/signup'),
      fill('Email', my.email),
      fill('Password', password.new()),
      click('Agree & Join'),
      fill('Code', code.fromEmail()),
      click('Verify'),
      see('Welcome'),
    ],
    google: [go('/signup'), click('Continue with Google'), via('google.com'), see('Welcome')],
  },
});
```

```sh
matcha sign-up jane linkedin.com --way email email=jane@example.com
matcha sign-up jane t1 --code 402913          # what LinkedIn sent to that address
matcha sign-in jane                           # from then on
```

`matcha docs` ends with these commands, so the next agent knows that they are there. What is not the same for everyone, like
the name of a team, is a blank: `fill('Team', '{team}')`, and then `matcha sign-in jane team=tea`.

**Three things, in three places:**

| What            | Where it is               | Why there                                                  |
| --------------- | ------------------------- | ---------------------------------------------------------- |
| **How** it goes | The manifest of the site  | It is the same for everyone. It can be shared, and checked |
| **Who** you are | The vault                 | It is a secret. A manifest never has one in it             |
| **Which** way   | `--way`, when you sign up | It is your choice, and nobody else's                       |

**`my` is the login that you name.** The same steps work for each of your accounts. The agent doesn't see what goes in, and
nor does whoever wrote the manifest.

### What Matcha does by itself, and what not

| What happens                                     | What Matcha does                                                                    |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Nobody wrote down how to sign **in**             | Does it where the page says plainly what goes where. Otherwise it fills in nothing  |
| Nobody wrote down how to sign **up**             | Doesn't begin. That makes something new, in the name of a person                    |
| There are several ways to sign in                | Takes the first one that the login has everything for. All lead to the same account |
| There are several ways to sign up                | Asks which one. Each would make an account of its own                               |
| The site sends a code in an email                | Stops there, and says the command to go on with                                     |
| Google asks who it is, or what the site may know | Stops there. That is for the person to say                                          |
| A step doesn't fit the page                      | Stops, and says which fields no step is about. It tries no other way after that     |
| The last step was not there                      | Says that nothing shows that it worked                                              |

**First the vault, and then the site.** A new password or passkey is kept before the site gets it. The other way around, a
computer that stops at the wrong moment would lock everyone out.

**A manifest can't make this less safe.** The rules of the [vault](05-vault-and-hiding.md) still hold: a password goes only to
its own site, and only in a field for passwords. So a manifest from a stranger can fail, and it can't take one along.

## It looks like code, and nobody runs it

A manifest is read, line by line, by something that knows only these words. It can't loop, load anything or reach another
site. So one from somebody else can hide things, and take steps on its own site that you can read in the file. It can't do
more than that. Still, read the steps first: they are taken as the person who is signed in.

- Allowed: `import … from 'matcha'`, `const`, and `export default site(…)`.
- Everything else is a mistake, with the number of the line.

## What it can't do

- **A shortcut has no "if".** It is one way from start to end. For what has to decide on the way, there are
  [automations](14-automations.md), and agents. There is only `maybe(…)`, for something that shows up sometimes, like a box
  about news.
- **It doesn't pick an account at Google**, or allow anything there. A person does that once, and then the browser knows.
- **`send` needs all that the page sends.** Some pages have a key that is only in the page. Matcha hides those, and says so.
  Files can't be sent like this either. Then the shortcut takes the steps on the page, with `click` and `fill`.
- **A site can say no to a question**, and yes to a page. Then `go` and `see` do the job.
- **`keep` needs a question to look at.** Some pages have everything already, and look through that by themselves. Then
  nothing was asked, and there is nothing to keep.
- **Without a manifest, only keys are hidden.** Images show in screenshots, and emails and phone numbers in the text.
- **There is no "all but this one".** On GitHub, a link to a person looks like a link to an organization. So hiding the
  photos of people there also hides the logo of theirs.
- **What a page draws by itself**, in a canvas, is not covered. The answer says so when there is one.
- **PDFs and packed files** are not searched. The answer says that too.
- **An API with a name of its own** needs its own manifest: `api.example.org` is not below `example.com`.
- **Names of people stay.** So does an email that a page spreads over several pieces with other things between them, and a
  number that nothing marks as a phone number.
- **It is no wall against an agent on your own account** that sets out to break in. That one can open the file. See
  [security](08-security.md#what-we-do-not-protect-against).
