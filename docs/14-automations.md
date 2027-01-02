# 14. Automations

An automation is a program that uses websites. It can look, and then decide what to do:

```ts
import { automation, on } from 'matcha';

// month is like 2027-01.
export default automation(['stripe.com', 'notion.so'], async ({ month }) => {
  const invoices = await on('stripe.com').invoices({ month });
  for (const one of invoices.filter((one) => one.paid)) {
    await on('notion.so').addRow({ title: one.number, amount: one.total });
  }
});
```

```sh
matcha run invoices.ts month=2027-01
```

It is ordinary TypeScript: loops, "if", functions and types all work. Agents write this language better than any that we could
make up, and so do people. What it can use besides is in `matcha docs automations`.

For something that is done once, nobody needs a file. Then the program is typed right behind the command, and has no list of sites
at the top. Each site stands in quotes where it is used, and those are the only ones that it can go to:

```sh
matcha run <<'END'
const shop = on('shop.example.com');
const late = (await shop.get('/api/orders?state=open')).filter((one) => one.days > 30);
for (const { id } of late) await shop.send(`/orders/${id}/edit`, { State: 'Late' });
return late.length;
END
```

## Two things, and a line between them

| What                        | Where it is                     | What is in there                      | Whose it is                   |
| --------------------------- | ------------------------------- | ------------------------------------- | ----------------------------- |
| **What a site can do**      | Its [manifest](12-manifests.md) | Shortcuts: steps, and no "if"         | Everyone's. It can be shared  |
| **What someone wants done** | An automation, in any file      | A program, for as many sites as it is | Yours. It fits how _you_ work |

The line is not between "asking the site" and "pressing buttons". Both can do both: a shortcut can press or ask, and so can an
automation. How a site does something changes when that site changes. What you want done changes when you do. So they are in two
places, and when a site looks different tomorrow, one shortcut is put right, and all automations with it work again.

It is the same few words everywhere: `go`, `click`, `fill`, `press`, `see`, `get` and `send`. What works in a command, works in a
shortcut, and then in an automation. The names of the commands work too: `open`, `type`, `choose` and `wait`.

| You want                                      | Take                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------- |
| Something done once                           | `matcha do`                                                                           |
| The same steps for each row of a table        | `matcha do --each`. [That learns by itself](12-manifests.md#for-every-row-of-a-table) |
| The same steps again next week                | A shortcut. `matcha keep` writes it                                                   |
| To decide by what a page says, or a few sites | An automation                                                                         |

## Through the plug-in, or in a terminal

Both take the same program, and do the same. But many agents check each command before their terminal gets it, and some of those
checks refuse code that has quotes and brackets in it. Each time that happens, an agent thinks again, and that takes longer than
the whole program. [The plug-in](04-commands.md#http-and-mcp) gets the program as a text, so nothing is in its way. That makes it the
better way for agents that write programs. In a terminal, a file always works: `matcha run late.ts`.

## It fills in forms by what they say

`send('/orders/7/edit', { State: 'Late' })` is for the form that is on that page. Matcha gets the page, fills in the form, and
sends it to where the form goes. It never opens the page, so its code doesn't run, and that is why it is so fast.

- **Things are called what the page calls them,** and so are the options: "Late", and not `state_id=4`.
- **What nobody names goes along as it is,** also what nobody sees, like the token that most sites want back.
- **It doesn't guess.** Is there no such name or option, more than one, or more than one button? Is there a form like that for each
  thing in a list? Then nothing is sent, and it says what there is.
- **It says that it worked only when it sees that.** The page with the form has now what was sent, and did not before: in the form,
  or next to it, like a note that you add. Matcha looks there once more for that. It never guesses from words and colors, because
  every site has its own for "no".
- **Without that, it goes on and says where it led,** in one line for all that are alike: `12 times, shop.example.com led on to pages
like "Order 7" (/orders/7), and what was sent stands there`. Another page is no proof: "You can not take the name Ada" has in it
  what was sent, too. Had the site said no, `"Access denied" (/error)` would stand there. It stops when the page has an error on
  it, or when the form comes back without a word.
- **What a site says, you hear in any case,** like `It says: "No order was made"`. Those lines come first, so that the one that went
  wrong does not get lost among a hundred others.
- **It knows no more than you can see.** What is hidden on that page is hidden here too, and is never compared with what a program
  says. So nobody can find out what a key is by trying. Is something hidden all that tells two forms apart? Then nothing is sent.
- **It says where that led.** What comes back always has a `page`, also when the site answers with data, as many do for code of
  their own.
- **A form that only the code of its page can send** has to be filled in on the page, with `fill` and `click`.

## It has no way out

An agent writes this code, and runs it without asking anyone. So nobody has checked it, and a page could have talked the agent
into it. That is why it runs in an empty room:

```
your code ─║ a worker, in a page that allows nothing ║─║ a browser with no network ║─ "click Save" ─ Matcha ─ the site
```

- **It is not in the page.** The code runs in a browser of its own, with no logins and no internet. That browser is made for this
  one run, and is gone after it. The code never touches the site, and sees no cookie.
- **All that it can do is ask Matcha for something.** Each of those is checked like a command that an agent types: is the site one
  of those at the top? Does this address belong to it? And what comes back has gone through the same
  [hiding](05-vault-and-hiding.md) as all that an agent sees.
- **No files, no packages, no keys.** There is no `fetch`, no `process` and no `import` but the one of Matcha.
- **No passwords.** It is signed in where you are. `[secret: …]` can't go in.
- **The sites stand at the top, in quotes.** So whoever reads the first lines knows where it can go. It can take what it sees on
  one of them to another one of them, so read which ones those are.
- **Typed without a list at the top, the same holds.** The sites are read from the code before it runs. Each has to stand there
  in quotes, like `on('shop.example.com')`. So nothing that a page says can be a site.
- **CSS is only for reading.** In what `get` reads, each secret has been replaced before. On an open page it has not, and a program
  could try out a key letter by letter: "is there a field that begins with an a?" So `fill` and `click` only take names that show.
- **And a page doesn't lead it anywhere else.** A page can go on to another site by itself, open one in a new tab, or have
  one inside of it. Nothing of that is there for the program, unless that site stands at the top too: it can't read it, and
  can't press anything in it. While a program has a tab, pages of other sites in there are deaf: wherever a press or a text
  lands, they don't hear it. And when such a page comes in the place of one of its own, what it found there is gone. Nor does
  it get there by [lending](12-manifests.md): a page only lends what it has to the sites at the top, and only a page of the
  site itself can lend. And when a site sends a `get` or a `send` on, it only goes along to a site at the top. With
  `blog.acme.com` there, `bank.acme.com` is another site.
- **It can't run for ever.** After 30 seconds without doing anything it ends, and after 30 minutes in any case.
- **It can't try out what is hidden.** What an agent wrote by itself is not hidden from it, as it has that already. But a program
  can write all phone numbers there are. So only what stands in its code counts, and what it was given.

## A program gets all of the data

`await shop.get('/api/orders')` gives the whole answer, with its lists in lists. A command has to say which fields it wants, because
an agent reads every word of what comes back, and pays for it. A program reads for nothing. So let it look at everything, and give
back only what someone has to know.

What is secret is hidden in there too. And from a page it is always fields, like `{ title: '(h1)' }`: a page is made for eyes. Without
them, `get('/orders')` gives a text that says which ones there are, and which forms. So one program can look at many pages.

## When something is not as it should be

What can be known before, is said before. A name in the code that is nowhere made, like `log(…)`, ends it before it has done
anything. So does a value that is not there: `{ Title: row.titel }` is not sent without a title.

There is no AI in an automation. It doesn't guess, and it doesn't try something else. It stops, and says where:

```
Did: stripe.com invoices, notion.so addRow ×12.
? invoices.ts, line 7: notion.so said no (400). It says: Title is too long. It has done something before that, and would do
that again. So finish this by hand, or leave out what is done.
```

The page where that was stays open, and is shown. So the agent sees at once what the program didn't know, and goes on from there
by hand. That is the point of having both: the program is fast, and the agent is clever.

- **`try` and `catch` work** for what may go wrong, like one row that the site doesn't take.
- **Some things end it always,** whatever the code does: it may have been sent and nobody can tell, the login ran out, the site
  wants to see a person, or it says that this is too much. What comes after would only make it worse.
- **A site that answers a `send` with a page** has not said if it worked. Then the next thing for that site has to look: `get`, or
  `see`. Without that, nothing more is sent there.

## For each row of a table

`matcha run invoices.ts --each months.csv` runs it once for each row, and the columns are what it gets. The first one goes alone. If
it works, the others follow, a few at the same time. The answer says which ones did not work, and `--rows 40-` goes on from there.

## What it can't do

- **No files.** What it needs comes in as text, and what it gives back goes in a file with `--to`. To give a file to a page, use
  `do` with `file:Resume=cv.pdf`.
- **It doesn't start by itself.** Your computer has something for that already, like `cron`. It runs the same command.
- **It doesn't go on where it stopped.** To run it again does all of it again. So for many of the same, give it a table: then
  each row is by itself, and Matcha knows which ones are done.
- **Ordinary clicks** are as with an agent: Matcha can't know that a button means "buy".

An editor can help you to write one. `matcha.d.ts`, in the folder `manifests` of Matcha, has all of the words in it.
