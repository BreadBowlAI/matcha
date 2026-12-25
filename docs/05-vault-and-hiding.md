# 5. Vault and hiding

**Goal: the agent can use a secret without ever seeing it.**

```
Page shows     wJalrXUtnFEMI...
                    ▼
Runner         spots it, swaps it
                    ▼
Agent sees     [secret: aws-key]
```

## An agent can do all of this alone

| It wants to        | It types                                                   | What it sees                    |
| ------------------ | ---------------------------------------------------------- | ------------------------------- |
| Sign in            | `fill t1 e8 github --user e5 --enter`                      | The page after signing in       |
| Make a new account | `secret new shop --site shop.example.com`                  | `Made shop`. Never the password |
| Keep a new API key | `click t1 e9 --private`, then `secret save t1 e12 aws-key` | `Saved aws-key: 40 letters`     |
| Know what it has   | `secrets`                                                  | Names, sites and user names     |

Only a person can put in a secret they already have, or change one that is saved: `ask secret`.
Otherwise a page could talk the agent into moving a password to a new site.

## Before a secret is filled in

Matcha checks:

1. Does this secret belong to this environment?
2. Is the page's site on the secret's **allowed list**?
3. Is the field itself on that site too, not in a frame from somewhere else?
4. Is the connection secure (https)?
5. Is it a `login`? Then the field must be a password field, so nobody can post it as a comment.

If any answer is no, nothing is filled.

## A key that is about to appear

Some sites show a new key once. Nobody has told the vault about it yet, so nothing knows to hide it.

```
click --private    from now on, hide anything on this tab that looks random
                        ▼
look               Key  [hidden: 40 letters]
                        ▼
secret save        read inside the runner, put in the vault, hidden by name from now on
```

It may only be used on the site it came from.

## How secrets are spotted

The first one is strong. The rest are best effort.

| Layer                  | How                                                                        |
| ---------------------- | -------------------------------------------------------------------------- |
| 1. **Exact match**     | Every vault value of this environment, also in base64, URL and HTML form   |
| 2. **Password fields** | Anything typed there, even after the page reveals it                       |
| 3. **Login cookies**   | The ones a site marks as off limits for its own pages                      |
| 4. **Known shapes**    | Patterns like `AKIA…` or `ghp_…`                                           |
| 5. **Names**           | In network data and addresses: whatever is called a token, password or key |
| 6. **Looks random**    | Only after `--private`                                                     |

**Short values can't be hidden.** Hiding `1234` everywhere would scramble ordinary text. So the vault
refuses anything under 6 letters.

**Be honest about this:** stored secrets are well protected. Brand-new ones that nobody warned us about can
be missed.

## Every way out must be covered

| Exit                                 | Status                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| Page text, titles, addresses         | Hidden                                                                           |
| What changed after an action         | Hidden                                                                           |
| Shortcut results and network data    | Hidden                                                                           |
| Errors and the log                   | Hidden                                                                           |
| `wait` and `--find`                  | They only search what is left after hiding, so nobody can guess letter by letter |
| Copy and paste keys                  | Not offered                                                                      |
| Screenshots and downloads for agents | Not offered until hiding works                                                   |
| The live picture                     | Not hidden. Only for [a person with the code](07-when-a-person-helps.md)         |

The rule: **no hiding, no feature.**

## How the vault is stored

One encrypted file (AES-256-GCM). Names and site lists are inside the encryption too.

The key for it is made up on first use and kept in `vault.key`, next to the vault. That way Matcha can
restart in the night with nobody around. It protects a copied vault file, but not from someone who can read
the whole folder.

Want more? Set `MATCHA_PASSPHRASE`, and keep that somewhere else.

## Later

- **One-time codes:** stored like a secret. Matcha types the code, so fewer things need a person.
- **Passkeys:** most can't be moved from where they live now. So Matcha will register a **new** one for the
  environment.
