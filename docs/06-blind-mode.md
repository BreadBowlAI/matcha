# 6. Blind mode

**Blind mode means getting the answer without looking at the page.**

Slow way: open the site, find the search box, click, type, press Enter, look, read.
Blind mode: `matcha en.wikipedia.org words="green tea" title link`.

The big saving is **AI steps**, not page loads.

## The idea: a page is a form with blanks

Every issue on GitHub looks the same. Only a few words differ: the title, the author, the state. So a page is
**fixed text with blanks in it**. That is all Matcha has to know about a site, and one idea does everything:

> **Name a blank to read it. Give it a value to change it.**

| Doing      | As blanks                                      | Like                                           |
| ---------- | ---------------------------------------------- | ---------------------------------------------- |
| **Read**   | Say what is in the blank                       | `matcha github.com/a/b/issues/7 title`         |
| **Go**     | An address has blanks too. Fill them in        | `matcha en.wikipedia.org words="tea" title`    |
| **Change** | Make the blank say this                        | `matcha github.com/a/b/issues/7 status=Closed` |
| **Check**  | Read the blank again                           | Done after every change                        |
| **Learn**  | See where a known value is                     | `matcha learn t1 title="Door squeaks"`         |
| **Repair** | Look for old answers in a new design           | By itself                                      |
| **Data**   | A site's private API is fixed text with blanks | By itself                                      |

Nobody writes selectors, scripts or files.

## Learning where a blank is

The agent says what is true on a page it can see. Matcha finds those words, and writes down **many ways** to
get there. We call them spots:

| A spot says                     | Survives                            |
| ------------------------------- | ----------------------------------- |
| `h1.title < main#issue`         | Other words on the page             |
| `the 3rd td in this tr`         | Random class names                  |
| `after the words "Reported by"` | A new design                        |
| `between "edited on " and ","`  | A value in the middle of a sentence |

Later the spots **vote**. Two thirds of those that say something have to agree. Otherwise the answer is
"not sure", with the guesses. A wrong answer is worse than none.

- **One page can mislead.** On a second page, spots that were right by luck drop out. On the real pages we
  tried, one lesson gave 246 right answers and 4 wrong ones out of 260. After two lessons it was 195 out of 195.
- **The same words can stand in two places,** like in a menu and in the page itself. After one lesson nobody knows which place
  is the right one. So the two thirds count for each place alone, and all places have to say the same. A second page
  that says something else shows which of them are right.
- **Two rows teach a list.** What the rows share is what a row looks like. Things that a site spreads over
  several rows, like a title and then its author, are put together.
- **A choice is read from its group.** The word "Dark" is on a settings page whether it is picked or not. So Matcha
  reads what is picked, and not that the word is there.
- **Taught it wrong?** `matcha learn t1 price=` forgets it.
- **A page nobody taught** may look like one that is known. Then the answer says "Not sure", what it could be, and
  how to teach it. That counts as no answer, so the exit code is 1. And nothing is ever changed on it.
- **Several changes at once are all or nothing.** Is one of them not clear? Then none is made.

## Three ways to read, fastest first

```
the site's own data ── has it all? ──► answer
   │ no
the page as the site sends it ── has it all? ──► answer
   │ no
the page as the browser draws it ──► answer, or "not sure"
```

**The page teaches Matcha the private API.** While the agent teaches a page, Matcha looks for the same words in
the data that the page loaded. Its address must follow from the page's own address, and asked a second time it
has to say the same. Data is then read exactly like a page: with spots that vote. It is used only for blanks that are
sure. And if it ever stops working, the page itself is still there.

**What is filled in or picked is only read from the drawn page.** In the page as the site sends it, every field still
has the value it starts with.

Matcha does not copy cookies into a separate program. It asks **from inside the same browser** that signed in.

## Changing something

```
1. read       already so? Then nothing is pressed
2. do         what was seen to work before, ONCE
3. look       on a fresh page: does it say so now?
      yes ──► done
      no  ──► say what was pressed, and leave the tab open. Never try again by itself
```

**Nobody teaches this. Matcha watches.** Right before a `click` or `type` it notes what the page says. After it,
it looks whether a known blank changed, and whether that lasted. Then it knows how, and tells the agent the one
command for next time.

- A value that was typed or picked works for any value: `title="Something else"`.
- A button works for what was seen: from Open to Closed.
- **It learns only from what an agent was really asked to do.** It never presses a button to find out what it does.
- Words typed for anything else are never kept.
- When a change is gone on a fresh page, the agent hears that. Often a Save button was missed.
- A way that did not work is forgotten.

Matcha can't know what is hard to undo. For something that costs money, the agent should [ask](07-when-a-person-helps.md) first.

## When the site changes

Matcha keeps a few answers that were true. When a blank can't be found any more, it opens those pages again and
looks for the old answers. Where two pages agree, that is the new place. The agent gets its answer, and one line that says so.

If the old answers are still where they were, then this page just has none. That is remembered for an hour, so
Matcha does not keep looking.

## What is kept, and where

One file per host, `~/.matcha/maps/<site>/<host>.json`. A few public sites [come along](../maps/README.md). Yours win.

- **Data only, never code.** It can only point to its own site.
- **Secrets are hidden first.** Learning sees what the agent sees, and never more.
- **Old answers stay in your file.** `matcha map` shows names, and never what a page said.
- **Nothing is learned in an only-me environment**, because every agent here can use what is known.

## Limits today

- Lists can be read, not changed.
- Two lists on one page are asked for one at a time.
- Things in a page inside a page are not learned.
- Adding something new, like a comment, is not a blank. Saying it twice would do it twice, so use the page.
- Changing things was tried on test sites, and on a display setting of a real one: after one click by hand and two
  lessons, one command sets it on every page there. Real signed-in sites still have to follow.

## Playing fair

Many sites limit automation in their rules, and some close accounts for it. Blind mode doesn't change that.
Matcha doesn't try to get past bot checks. It asks for less than a normal visit does: often one address and no pictures.

When a site says "slow down", the agent sees it: `[the site answered 429]`. When a site wants a person, the
agent [asks one](07-when-a-person-helps.md).
