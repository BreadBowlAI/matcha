# 12. Manifests

**Goal: the agent can use what it can't see.**

A manifest says what an agent may not see of a site. It is one short file for each site:

```ts
import { email, image, site } from 'matcha';

export default site('linkedin.com', {
  everywhere: [image.hide(), email.hide()],
});
```

```
   Page of a person                    What the agent gets
┌──────────────────────┐          ┌──────────────────────────┐
│ (photo)  Jane Doe    │          │ ▓▓▓▓▓▓▓  Jane Doe        │
│ jane@example.com     │  ─────►  │ [hidden: email]          │
│ [Message]            │          │ [Message]                │
└──────────────────────┘          └──────────────────────────┘
```

The button still works, and so does a link with a hidden email in it. The site never knows about any of this.

## Making one

An agent writes it, because someone said "I don't want it to see the photos on LinkedIn":

```sh
matcha censor linkedin.com image email      # hides these everywhere on the site
matcha manifest linkedin.com                # what is hidden there, and the code
matcha manifest set - < linkedin.ts         # for more than that: a whole manifest, in code
```

It holds from the next command on, in every environment and for every agent.

## Every line says three things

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

## One line covers every way out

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
  buttons and names. A moving image is stopped for that moment.
- **`linksTo` is only about pictures.** The addresses of all images on that page are hidden, because the same photo can be
  in the data under another name.

## Who may change it

| Who      | Hide more | Hide less                                |
| -------- | --------- | ---------------------------------------- |
| An agent | Yes       | No. It hears that this is up to a person |
| A person | Yes       | Yes, in the file                         |

One hidden too many is easy to put right. But a page could talk an agent into showing something.

The files are in `~/.matcha/manifests`, like `linkedin.com.ts`. To show something again, take it out of there, or delete the
file. It counts from the next command on. An editor helps with writing them: Matcha puts what it needs next to them.

## When in doubt, it hides

| What happens                                    | What Matcha does                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| The manifest has a mistake                      | Shows nothing of that site, and says in which line               |
| It names a photo, and the page has none like it | Covers every image there, and says so. The site may have changed |
| A site and a part of it both have one           | Follows both                                                     |
| A page has a page of another site in it         | Follows the manifests of both                                    |

## It looks like code, and nobody runs it

A manifest is read, line by line, by something that knows only these words. It can't loop, load anything or reach the
internet. So one from a stranger can do no more than hide something.

- Allowed: `import … from 'matcha'`, `const`, and `export default site(…)`.
- Everything else is a mistake, with the number of the line.

## What it can't do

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

## Later

The same file can also say what to do on a site, and where its data is. First come shortcuts: a name for something that
takes several clicks now.
