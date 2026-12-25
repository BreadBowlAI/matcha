# Site maps

What Matcha knows about a few public sites from the start: one folder per site, one JSON file per
host. Nobody writes these by hand. They were made with `matcha learn`, on real pages.

| In a map   | What it is                                                                           |
| ---------- | ------------------------------------------------------------------------------------ |
| `pages`    | Kinds of pages, like "every issue". The address has blanks: `/{owner}/{repo}/issues` |
| `blanks`   | What such a page says. Each has many `spots`: ways to find it, which vote            |
| `moves`    | How a blank was changed by someone, so it can be done again                          |
| `data`     | Where the page itself gets its data, if that says the same                           |
| `examples` | What was true on a few pages. They find the blanks again after a new design          |

What you teach goes in `~/.matcha/maps`, and wins over these. See [blind mode](../docs/06-blind-mode.md).

Rules: data only, its own site only, public pages only, and no secrets or names of people.
