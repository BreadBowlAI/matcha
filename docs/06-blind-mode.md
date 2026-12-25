# 6. Blind mode

**Blind mode means getting the answer without looking at the page.**

Slow way: open the site, find the search box, click, type, press enter, look, read.
Blind mode: `matcha run example.com search_people name=jane`.

The big saving is **AI steps**, not page loads.

## Cheat sheets

One file per site. Plain data, never code.

```
sheets/
└── google.com/
    ├── _shared.yaml          rules for all of google.com
    ├── mail.google.com.yaml
    └── docs.google.com.yaml
```

Subdomains get their own file because they are often different apps.

```yaml
version: 1
site: example.com
signed_out: # how to tell we are logged out
  url_includes: /login

shortcuts:
  search_people:
    about: Find people by name
    kind: read
    inputs:
      name: { about: A full or partial name }
    ways:
      - via: request # try this first
        get: /api/search?q={name}
        read:
          from: json
          rows: results
          fields: { name: name, link: url }

      - via: page # then this
        open: /search?q={name}
        read:
          from: html
          rows: .result
          empty: .no-results
          fields: { name: .name, link: a@href }
```

## Try the best way first

```
matcha run
   │
   ▼
way 1 ── works ──► checked? ──► answer
   │ breaks
   ▼
way 2 ── works ──► checked? ──► answer
   │ breaks
   ▼
SITE_CHANGED ──► the agent uses the page itself
```

| Way                                                            | Speed   | Breaks when                      |
| -------------------------------------------------------------- | ------- | -------------------------------- |
| `request`: ask the site for the data                           | Fastest | The site changes its private API |
| `page`: open an address, maybe click a known button, then read | Fast    | The design changes               |
| The agent looks and clicks                                     | Slow    | Rarely                           |

Sheet authors choose the order. When both work, prefer what the site's own address bar supports. It lasts longer.

## Data or web page? Both work

Sites answer in different forms. The `read` part hides the difference, so the agent always gets the same clean rows.

| `from` | Use it when                    |
| ------ | ------------------------------ |
| `json` | The site sends data            |
| `html` | The site sends a finished page |

With `via: page`, Matcha reads the page **after** the browser has built it. So sites that load data late work too.

## Did it really work?

"200 OK" proves nothing. A login page also says 200. So Matcha checks:

1. Did we end up on the login page? → `LOGIN_EXPIRED`
2. Are there rows, with the fields filled in? → done
3. No rows, but the "no results" marker is there? → zero rows, and that is the true answer
4. No rows and no marker? → this way is broken, try the next
5. Is there a next page? → read it too, or say that rows are missing. Never leave some out in silence
6. Did we click something first? → wait until the page is quiet, so old rows can't pass for the answer

## Requests come from the browser itself

Matcha does not copy cookies into a separate program. It sends the request **from inside the same browser** that signed in. The site sees one browser, because there is only one.

## Rules every sheet must follow

- **Its own site only.** A sheet for `example.com` can't send anything anywhere else, even by redirect.
- **No secrets, cookies or personal data** in the file.
- **No code.** Data only.
- **Writes are never retried blindly.**

## Agents write the sheets

The agent that just did something the slow way knows best how to do it fast. So it can write the sheet
itself:

```
matcha network t1                which request brought the data?
matcha html t1 e12               or: what does one result look like in the page?
matcha shortcuts save my.yaml    checked, saved, and ready to run
```

A saved sheet is kept on this machine, and wins over the built-in one for the same host. A sheet can only
read from its own site, so a bad one can be wrong but can't do harm. [How to write one](../apps/cli/sheets.md)
lists every key and step. Agents read it with `matcha docs sheets`.

## Writes (planned)

Buying, sending and posting need more care. Four steps:

```
1. check     right account? right target?
2. approve   if it costs money or can't be undone, ask a person
3. send      ONCE
4. verify    look, and confirm it happened
```

If step 3 has no clear answer, the result is `unknown`. Matcha checks whether it happened before anything else is tried. Falling back to clicking could buy the thing twice.

Reads can run side by side. Writes go **one at a time per environment**.

## Drafting sheets from examples (planned)

```
Record    the agent searches for "cats", then "dogs"
   ▼
Compare   "cats" → "dogs"   that is the input
          random text       a token, must be fetched fresh
          the rest          keep as it is
   ▼
Find      which answer contained the text we saw on screen?
          in JSON → request   in the page → page
   ▼
Test      try "birds"   (reads only, never writes)
   ▼
Draft     a cheat sheet for the agent to check and save
```

Recordings contain cookies and private data. They **stay on this machine**. Only the cleaned sheet can be shared.

## Self-repair (planned)

Each way keeps a health note: last worked, recent failures.
When a way breaks, the agent finishes the job on the page, and Matcha drafts a fix from what it saw.

## Playing fair

Many sites limit automation in their rules, and some close accounts for it. Blind mode doesn't change that. Matcha doesn't try to get past bot checks.

When a site says "slow down", the agent sees it: `[the site answered 429]`. When a site wants a person, the agent [asks one](07-when-a-person-helps.md).
