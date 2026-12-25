# Writing a shortcut

A shortcut turns many clicks into one command. Write one when you do the same
thing on a site twice. Shortcuts live in a cheat sheet: one YAML file per site.

## 1. Find out where the answer comes from

```sh
matcha network t1            # does the page load data? Then read that: from: json
matcha network t1 r12        # what came back from one request
matcha html t1 e12           # the HTML of one result, and what it is inside of
```

## 2. Write the file

```yaml
version: 1
site: www.example.com
shortcuts:
  search:
    about: Search the shop
    kind: read
    inputs:
      words: { about: What to look for }
    ways: # tried from top to bottom. Every way gives the same fields
      - via: request # asks for one address. Fast
        get: /api/search?q={words}
        read:
          from: json
          rows: data.items
          next: data.next_url
          fields: { name: title, link: url }
      - via: page # opens the page in the browser. Works when a page builds itself
        open: /
        steps:
          - { type: "{words}", into: input.search }
          - { press: Enter }
        read:
          from: html
          rows: .result
          empty: .no-results
          next: a.next-page@href
          fields: { name: h2, link: a@href }
```

One way is enough. Two are safer, because a site can change.

## 3. Save it and try it

```sh
matcha shortcuts save shop.yaml
matcha run www.example.com search words="green tea" --limit 5
```

Saving again replaces the sheet you saved for that site. To add to one, print it
first: `matcha shortcuts www.example.com --sheet`

## Every key

| Where    | Key        | Needed? | What it is                                                                                   |
| -------- | ---------- | ------- | -------------------------------------------------------------------------------------------- |
| Top      | version    | yes     | Always `1`                                                                                   |
|          | site       | yes     | The host, like `www.example.com` or `localhost:3000`                                         |
|          | signed_out | no      | `{ url_includes: /login }`: how to tell you are signed out                                   |
|          | shortcuts  | yes     | Name of each shortcut, in small letters, numbers and `_`                                     |
| Shortcut | about      | yes     | One line that says what it does                                                              |
|          | kind       | yes     | `read`. A shortcut can not buy, post or delete yet                                           |
|          | inputs     | no      | `{ words: { about: …, optional: true } }`                                                    |
|          | ways       | yes     | One or more                                                                                  |
| Way      | via        | yes     | `request` or `page`                                                                          |
|          | get        | request | An address on this site, starting with `/`                                                   |
|          | headers    | no      | Only for `request`, like `{ Accept: application/json }`                                      |
|          | open       | page    | An address on this site, starting with `/`                                                   |
|          | steps      | no      | Only for `page`. Done in this order                                                          |
| read     | from       | yes     | `json`, or `html`. With `via: page` it is always `html`                                      |
|          | rows       | yes     | json: path to the list, `.` for the whole answer. html: CSS selector for one result          |
|          | fields     | yes     | json: path inside one item. html: CSS selector inside one result, and `@` reads an attribute |
|          | next       | no      | The address of the next page: `links.next`, or `li.next a@href`                              |
|          | empty      | no      | Only for html. CSS selector for what is there when nothing was found                         |

- **Without `next`, only the first page is read.** With it, Matcha reads on until it
  has `--limit` rows, for at most 10 pages. Matcha warns you when it sees a next
  page that a sheet doesn't follow, but it can't always tell.
- **Without `empty`, finding nothing counts as broken.** Matcha can't tell "no
  results" from "the site changed".
- `{words}` puts an input in. It works in `get`, `open`, `type` and `click_text`.

## Every step

| Step                                 | What it does                                         |
| ------------------------------------ | ---------------------------------------------------- |
| `{ click: .more }`                   | Clicks a CSS selector                                |
| `{ click_text: "{category}" }`       | Clicks what says exactly that. Capitals don't matter |
| `{ type: "{words}", into: input.q }` | Fills in a field                                     |
| `{ press: Enter }`                   | Presses a key                                        |

`click_text` is for when the address has a code in it, but people use a name. If
its input is optional and left out, the step is skipped.
