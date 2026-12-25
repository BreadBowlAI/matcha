# 6. Blind mode

**Blind mode means getting the answer without looking at the page.**

Slow way: open the site, find the search box, click, type, press enter, look, read.
Blind mode: open `/search?q=jane` and return the results.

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
shortcut.run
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
2. Are there rows, with the fields filled in? → `complete`
3. No rows, but the "no results" marker is there? → `complete`, zero rows
4. No rows and no marker? → this way is broken, try the next

## Requests come from the browser itself

Matcha does not copy cookies into a separate program. It sends the request **from inside the same browser** that signed in. The site sees one browser, because there is only one.

## Rules every sheet must follow

- **Its own site only.** A sheet for `example.com` can't send anything anywhere else, even by redirect.
- **No secrets, cookies or personal data** in the file.
- **No code.** Data only.
- **Writes are never retried blindly.**

## Writes (planned)

Buying, sending and posting need more care. Four steps:

```
1. check     right account? right target?
2. approve   show the owner exactly what will happen
3. send      ONCE
4. verify    look, and confirm it happened
```

If step 3 has no clear answer, the result is `unknown`. Matcha checks whether it happened before anything else is tried. Falling back to clicking could buy the thing twice.

Reads can run side by side. Writes go **one at a time per environment**.

## Learning new shortcuts (planned)

```
Record    you, or the agent, search for "cats", then "dogs"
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
Draft     a cheat sheet for a person to check
```

Recordings contain cookies and private data. They **stay on the owner's machine**. Only the cleaned sheet can be shared.

## Self-repair (planned)

Each way keeps a health note: last worked, recent failures.
When a way breaks, the agent finishes the job on the page, and the recorder drafts a fix from what it saw.

## Playing fair

Many sites limit automation in their rules, and some close accounts for it. Blind mode doesn't change that. Matcha doesn't try to get past bot checks.

**Planned:** slow down when a site asks, and hand over to a person when a site wants one.
