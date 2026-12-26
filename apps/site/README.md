# The homepage and the logo

The homepage is one file. The words are in `page.html`, and code draws every picture.

```sh
pnpm site             # writes dist/index.html, and the SVG files in assets. Then open it in a browser
pnpm site:pictures    # draws the PNG files in assets. Needs Matcha's Chromium, and the internet for the fonts
```

| In `src`                | What it is                                                                  |
| ----------------------- | --------------------------------------------------------------------------- |
| `page.html`             | The words. A comment like `<!-- scene vault -->` shows where a picture goes |
| `page.css`, `script.js` | How it looks, and what happens when you click                               |
| `talks.ts`              | The four examples: what you say, what the agent types, and what Matcha says |
| `scenes.ts`, `kit.ts`   | Every picture, and the drawing kit they are made with                       |
| `logo.ts`, `built.ts`   | The logo, made from a few numbers, and the drawing that explains them       |
| `pictures.ts`           | The banner and the other PNG files                                          |

## Three rules

1. **Only what is true today.** The times and numbers are from 25 December 2026. They are in `talks.ts`, and in the
   table in `page.html`. Measure again before you change one.
2. **Colours mean something.** Lilac is you, coral is your agent, green is Matcha, and white windows are websites.
3. **Commands work.** A test reads every command on the page, the way Matcha would.
