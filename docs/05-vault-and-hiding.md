# 5. Vault and hiding

**Goal: the agent can use a secret without ever seeing it.** For photos, emails and phone numbers there are
[manifests](12-manifests.md).

```
Page shows     wJalrXUtnFEMI...
                    ▼
Runner         spots it, swaps it
                    ▼
Agent sees     [secret: aws-key]
```

## What is in the vault

Only things that [signing in again can't bring back](03-environments.md#what-goes-where).

| Kind      | What it holds                                              | How an agent uses it                                           |
| --------- | ---------------------------------------------------------- | -------------------------------------------------------------- |
| **Login** | User name, password, setup key for codes, passkeys, in one | `sign-in github`                                               |
| **Key**   | One API key                                                | `request`, `exec` for programs, or `secret write` for a `.env` |

Each secret is in one of two vaults. **Agents** can use one at any time. The other is **only me**: its person has to
[unlock it first](03-environments.md#only-me-environments).

A login is **one thing with several proofs**, because that is what it is to a site: one account. So there
is no "which password goes with which code" to get wrong. Each proof can be added later.

## The one rule

> **A secret only ever goes to its own site.**

Everything below is that rule, for one kind each:

| Kind          | Where it can go                                  | Who makes sure                                   |
| ------------- | ------------------------------------------------ | ------------------------------------------------ |
| Password      | A password field on its site, over https         | Matcha, before it fills anything in              |
| One-time code | Any field on its site, over https                | Matcha                                           |
| Passkey       | Its own site                                     | Chromium itself. The site is part of the passkey |
| API key       | A header or the address of a request to its site | Matcha, on the way out                           |

A field in a frame counts only if the frame **and** every page around it are on the secret's site.

There is one way out of it: `secret write` puts an API key [in a file](#keys-in-a-file). Passwords, codes and passkeys have
none.

## Signing in

`sign-in github t1` looks at what the page asks for, fills that in, and looks again, until the page stops
asking. It only does that where the page is plain about it. Does the [manifest](12-manifests.md#signing-in-and-up) of the
site have steps for it? Then it takes those, and nothing else.

```
passkey?  ──►  user name  ──►  password  ──►  code  ──►  signed in
```

- **Each proof is tried once.** Sites lock accounts after a few wrong passwords. If the page asks again,
  the field is emptied and the agent hears why.
- **It fills in only what has a clear name.** A field called "Member" could be anything. Then nothing goes in, and the
  agent hears which fields there are. It finds out how, and writes it down for the next time.
- **It presses only what is clear.** Two buttons that could both go on? The agent picks.
- **It doesn't claim too much.** A page that stops asking, but says "Login failed", is not a yes. Nor is one where nothing
  shows it. Signed in means: there is a way to sign out, or the user name is there, or it is another page without a
  "Sign in" on it.
- **A code is made at the last moment**, and never used twice. If one is about to run out, Matcha waits
  for the next.
- **A passkey answers only when the agent says so.** A page can ask for one at any time. Then nothing
  happens: it is a passkey device that nobody touches, until `sign-in` or `click --passkey` does.

A one-command read or change that finds itself signed out signs in again, once, by itself. With several logins for that
site it takes the one that was used there last, and never just any.

**Making an account** works the other way around: Matcha doesn't begin without steps in the manifest. It makes the password
and puts it in the vault first, and only then goes to the site. If something goes wrong on the way, the way in is not lost.

## One place, many environments

A secret is stored **once**, and has a list of environments that may use it. So a new password has to be
changed in one place, and throwing an environment away never throws a secret away.

| Who           | May                                                                               |
| ------------- | --------------------------------------------------------------------------------- |
| An agent      | Make new ones, save them off a page, add a missing part to a login, share its own |
| Only a person | Change what is saved, let it be used on another site, look at it, delete it       |

Otherwise a page could talk the agent into moving a password to a new site.

## Tags

A tag says what a secret is for, like a project. One secret can have many:

| Secret     | Tags          | Because                                       |
| ---------- | ------------- | --------------------------------------------- |
| `aws`      | `acme` `shop` | You sign in with it for both projects         |
| `acme-key` | `acme`        | A key is only for the project it was made for |

- **Tags only sort.** Who may use a secret is still up to its environments, and to "only me".
- **A new key doesn't get the tags of the login it was made with.** The agent says what it is for, and else Matcha
  shows which tags there are.
- The person can look at one tag, and [export](07-when-a-person-helps.md#the-vault-page) only that.

## Keys for programs

An agent that builds something needs keys in programs, not only in a browser. The usual way is a `.env`
file with the real key in it. That file gets read by the agent, copied, and committed by accident.

With Matcha, the program gets a name:

```sh
STRIPE_KEY="[secret: stripe]" matcha exec -- node pay.js
```

A `.env` file can hold that line too. Then there is no key in it to leak.

```
node pay.js                     Matcha's courier                 api.stripe.com
"Bearer [secret: stripe]"  ──►  its own site? put it in   ──►    "Bearer sk_live_…"
"Bearer [secret: stripe]"  ◄──  put the name back         ◄──    any answer that repeats it

node pay.js  ───────────── every other site: passed through unopened ───────────►
```

- Matcha never gives the program the key, so nothing it prints, logs or crashes with has it. What a site sends back is
  searched for the key as well. A site that sends it back in a form nobody knows could still show it.
- The program gets a pass for this one run. It ends with the program, or when you take back its agent's key. After a
  crash, it ends when nobody used it for a day.
- It works because programs know how to use a proxy. Matcha tells the program where the proxy is, and gives it
  a certificate made for this one run. Nothing else on the machine trusts that certificate.
- Keys go in headers and addresses, not in the body. In a body, a key could end up in a comment.
- **It can't work for keys that only sign**, like AWS secret keys. Those never travel, so there is nothing to swap. They go
  in a file.

## Keys in a file

Some code needs the key itself: it signs with it, like with AWS. Or it starts without Matcha, on the computer of someone who
never heard of it. So an agent can put real keys in a `.env` file:

```sh
matcha secret write .env AWS_ACCESS_KEY_ID=aws-id AWS_SECRET_ACCESS_KEY=aws-secret
```

```
vault  ──►  the matcha command  ──►  .env
                    │
                    ▼
the agent reads     Wrote AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY to .env.
```

Without this, an agent has to ask you to copy the key from the page yourself.

**What it is good for:** the key gets there without going through the agent, so it is in no chat, no answer and no log.

**What it is not:** a lock. From then on the key is in a file, like in any other project, and whoever can open the file can
read the key. So can the agent. The guide tells it not to, but nothing stops it. When that matters, take `exec`.

| Rule                                            | Why                                                                                       |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Only API keys. No logins, and nothing only-me   | A file stays open when the vault is locked                                                |
| Nothing with a whole password of a login in it  | Someone could have saved that as a key too                                                |
| Only from this machine                          | Any other caller, like one with a key of its own, would have to be told them              |
| The command writes the file, not the server     | It can write only where whoever typed it can                                              |
| Never over another value without `--replace`    | A `.env` is not in Git, so nobody could get the old one back                              |
| All of the file or nothing, one after the other | With a full disk, or ten agents of one Matcha at once, nothing that was in it is gone     |
| It reads the result first, like programs do     | With an odd quote in the file, a key could end up in another name. Then it writes nothing |
| Not in a file for everybody, `.env.example`     | That one is made to be shared                                                             |
| It says when Git would take the file along      | That is how most keys get out                                                             |
| A line in the log, with the names               | The person can see which key went where: `matcha log`                                     |

**What is typed in a password field can't be saved as a key,** only as a login. Otherwise a page could talk an agent into saving
your password as a key, and then into putting that in a file. A field that nobody can type in is different: some sites show a
new key in one. This is no lock either: a site that has your password can show it in a form that nobody knows.

Such a file is not given to a page either: [a key belongs on its own site only](#every-way-out-must-be-covered). Is the command
killed in the middle of writing? Then `.env.matcha-unfinished` can be left, with the keys in it. The next `secret write` to that
file takes it away.

## A key that nobody saved yet

Some sites show a new key once. The vault does not know it yet. So **whatever looks like a key is hidden, always.**
Nobody has to say that one is coming.

```
click "Create key"      the page shows a new key
                             ▼
the agent reads         Key  [hidden h1: 40 letters]
                             ▼
secret save h1 github   the runner knows what h1 is, and puts it in the vault
                             ▼
from now on             Key  [secret: github]
```

**The agent never sees the key. The number is how it can still say which one it means.**

- Each hidden key has a number of its own: `h1`, `h2`. The same key keeps its number, and no number is used twice.
- Only the runner knows which key a number stands for. That is never written to disk, so it is gone after a restart.
- It stays hidden after that, on every page of this environment, saved or not.
- Pictures and text files have it covered too, like the `credentials.csv` that some sites give.
- The runner also remembers which site showed it, and the key can only be saved for that one. It can't be saved when it
  was in a box from another site, or when nobody can tell where it came from.

### When it is only an id

An order number or a checksum can look just like a key. Hiding one too many is the safe mistake, and the agent can take
it back:

| What is hidden                                                            | `show h1`                            |
| ------------------------------------------------------------------------- | ------------------------------------ |
| Has a known shape, or words like "key", "token" or "password" are near it | Refused. It can be saved, never read |
| Only looks random                                                         | Shows it, from then on everywhere    |

Every `show` is in the log. These are never hidden for looking random, because the agent has them already or because they
are clearly an id:

- what the agent typed itself, and the addresses it went to
- a link with its own words in its address, like an order that leads to `/orders/<that number>`
- addresses, and what is in raw data (JSON) without being called a secret there

An API key saved this way works on the whole site it came from, because the API often has an address of its
own: a key from `platform.openai.com` has to work on `api.openai.com`.

## How secrets are spotted

The first one is strong. The rest are best effort.

| Layer                  | How                                                                        |
| ---------------------- | -------------------------------------------------------------------------- |
| 1. **Exact match**     | Every value in the vault, also in base64, and in URL, HTML or JSON form    |
| 2. **Password fields** | Anything typed there, even after the page reveals it                       |
| 3. **Login cookies**   | The ones a site marks as off limits for its own pages                      |
| 4. **Known shapes**    | Patterns like `AKIA…` or `ghp_…`                                           |
| 5. **Names**           | In network data and addresses: whatever is called a token, password or key |
| 6. **Looks random**    | 16 letters or more without a space, that were rolled with dice             |

**How it tells a key from a name.** `521xueweihan/HelloGitHub` is a name, and `k3jx8dq2mf9wzl1p` is not. People write letters
that often follow each other, and dice don't care. So Matcha counts how many bits it takes to write something down as a
name, and how many as dice. What is shorter as dice is a key. How often letters follow each other was counted in the names
of 41,000 public packages, projects and models. Measured on names that it had not seen, and on keys that were made for it:

| What                                            | Hidden             |
| ----------------------------------------------- | ------------------ |
| Names of projects on GitHub                     | 1 in 90            |
| Names of packages for Python                    | none               |
| Names of AI models, full of codes like `A24B`   | 1 in 75            |
| Keys of 20 small and capital letters and digits | 99 in 100          |
| Keys of 32 of those, or of `0-9a-f`             | all but 1 in 1,000 |
| Codes like `7QK2-M4XW-9TBD-R3FH`                | 98 in 100          |

What the last three find gets a number. Only a private key of several lines has none: a page does not keep its lines,
so what would be saved is broken.

**A page that nobody opened**, like the answer to `get`, goes through the same layers. What is a key there is only clear with
the words around it, so Matcha reads all of the page for that, also when you ask for one thing in it. But only what the page
calls a key, token, secret or password gets a number. The rest can be an id, and a program needs those.

**With more than 500 on one page,** the others have no number, so they can't be saved. They stay hidden all the same.

A secret is always swapped **before** a long text is cut short. Half a secret would not be recognised.

And the secrets that Matcha knows always go **first**. A part of a password can look random by itself, and hiding just
that part would show the rest. So a part of a known secret never counts as a new key. A new key that has a known secret in it,
like a token that begins with its client id, is new as a whole.

The first layer covers secrets this environment may _not_ use as well. Otherwise the environment that was given
the least would show the most.

**Short values can't be hidden.** Hiding `1234` everywhere would scramble ordinary text. So the vault
refuses anything under 6 letters. One-time codes are the exception: they are hidden for as long as they work.

**Be honest about this:** stored secrets are well protected. Three things can be missed:

- brand-new ones that are short (under 16 letters), are made of words, or are full of signs. In raw data (JSON), also
  those that have an ordinary name there, like "value"
- **only-me secrets while they are locked.** Matcha can't read them then, so it can't recognise them on a page. That is
  why agents use them only in browsers that stop when the vault locks.
- **a password that a person types after pressing "Show password".** By then that is an ordinary field. When they type first
  and press that after, it stays hidden.

## Every way out must be covered

| Exit                                 | Status                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| Page text, titles, addresses         | Hidden                                                                            |
| What changed after an action         | Hidden                                                                            |
| Blanks, site maps and network data   | Hidden                                                                            |
| Answers to `request` and to programs | Hidden                                                                            |
| What `secret write` answers          | Only the names. The keys are [in the file](#keys-in-a-file), for whoever opens it |
| Errors and the log                   | Hidden                                                                            |
| `wait` and `--find`                  | They only search what is left after hiding, so nobody can guess letter by letter  |
| Selectors like `[value^=a]`          | The same: what is hidden is taken out of the page before anyone asks that         |
| Copy and paste keys                  | Not offered                                                                       |
| Keys that change text                | Not in a field with a secret in it. See below                                     |
| Screenshots                          | Covered. See below                                                                |
| Files from a page                    | Hidden in text. One that has a secret in it anywhere else is not given            |
| Files for a page                     | Refused when a secret is in it. A key belongs on its own site only                |
| The live picture                     | Not hidden. Only for [a person with the password](07-when-a-person-helps.md)      |

The rule: **no hiding, no feature.**

### Secrets in a field

A login's password goes in a field as a whole. An agent can put something else in its place, or nothing. But it can't press a key
there that changes a part of it. With one letter less, Matcha would not know it any more, and the page could show the rest. An
agent could even find out letter by letter what it is.

Is a field too short for the password? Then Matcha empties it again, and says so.

### Secrets in a picture

A picture has no words to search. So Matcha asks Chromium where every word is drawn, right before and right after it
takes one. Then it paints over the secrets, outside of the page, where the page can't notice.

- It covers more than the letters: all of a line, a field, or a page inside the page.
- Did something secret move meanwhile? Then it takes another one, and gives up after three.
- A page inside the page that gives no answer is covered whole.

Matcha can't read what a page draws by itself: in a canvas, a photo or a PDF. **A secret that is drawn like that is not
covered.** The same goes for one inside a packed file, like a zip or a PDF.

## How the vault is stored

In a small database, `vault.db`. Every item in it is encrypted by itself (AES-256-GCM), names and sites too. The
database can't open any of them.

| Vault   | What opens it                                                       |
| ------- | ------------------------------------------------------------------- |
| Agents  | A code that Matcha makes on first use, and keeps in `vault.key`     |
| Only me | The person's password together with that code. Or the recovery code |

So Matcha can restart in the night with nobody around, and still can't open what is only yours.

**What this stops:** someone with a copy of `vault.db` gets nothing. Someone with the whole folder gets what agents can
use, and has to guess your password for the rest.

Want more? Put the code in `MATCHA_VAULT_KEY`, and keep it somewhere else than in that folder.

[The protocol](11-vault-protocol.md) has every detail.

## Later

- Setup keys that a site only shows as a QR code.
- Signing for programs, so AWS keys work too.
