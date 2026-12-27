# 11. The vault protocol

**Goal: one vault design that is a real password manager, on one machine and in the cloud.**

> **A vault is a box of items, plus a list of who holds a key.**

That is the whole idea. The local version works today. The cloud version uses the same design, with
[two parts swapped](#here-and-in-the-cloud).

## Two vaults, not one

Agents work at night, so some secrets must open with nobody near. Others should never do that.

|                    | The agents' vault          | The only-me vault                    |
| ------------------ | -------------------------- | ------------------------------------ |
| For                | GitHub, Stripe, work tools | Your bank, your email                |
| When agents use it | Any time                   | After they ask, and you unlock it    |
| Who holds a key    | This machine, and you      | You, and your recovery code on paper |
| After a restart    | Goes on by itself          | Locked again                         |

You choose for each item, by where you put it. **One password opens both.**

**Why not one vault with a setting for each item?** Because then the machine would hold a key to everything, and
"only me" would just be a promise. Here the machine has no key to it.

## Who holds a key

Each vault has one key: 32 random bytes. It is never saved, except inside a **lock**. A lock is that vault key,
closed with somebody's own key.

```
your password ──►  lock  ──┐
                           ├──►  only-me key  ──►  bank, email
paper code    ──►  lock  ──┘          │
                                      └──►  lock  ──┐
                                                    ├──►  agents' key  ──►  github, stripe
this machine  ─────────────────────►  lock  ────────┘
```

There is **one kind of lock**. The vault doesn't know if a holder is a person, a paper or a machine. It only
knows that they have a key. That is why the only-me vault can be a holder too, and why one password is enough.

| Holder    | Of which vault | Their own key comes from          |
| --------- | -------------- | --------------------------------- |
| `person`  | Only-me        | The password **and** a secret key |
| `paper`   | Only-me        | The recovery code                 |
| `only-me` | Agents         | The key of the only-me vault      |
| `machine` | Agents         | A code in a file here             |
| `cloud`   | Agents         | A key service. Not built yet      |

**Why a secret key, next to the password?** People pick passwords that can be guessed. Someone who steals only the
database would guess all day. The secret key is not in there, and without it guessing is hopeless.

## When something changes

| What happened                   | What you do              | What it changes                                         |
| ------------------------------- | ------------------------ | ------------------------------------------------------- |
| You want another password       | Change it                | Only your own lock                                      |
| You forgot your password        | Type the recovery code   | Only your own lock                                      |
| You lost the paper              | Make a new recovery code | **Everything:** new keys, and each item is sealed again |
| Someone else knew your password | Both, password first     | The same                                                |
| You move to a new machine       | Type the recovery code   | Your lock, and this machine gets one                    |

**Adding a holder is cheap. Removing one means new keys**, because someone who once had a key may have kept it.

## Four layers

```
Item     what you see        github, sam, the password, its codes and passkeys
  │  sealed with the vault key
Box      a closed item       nobody can tell what is in it
  │  kept by
Store    a database          SQLite here, Postgres in the cloud
  +
Head     the locks           one for each holder
```

Each layer knows only the one next to it. So the database can change, or who holds a key, and nothing else has to.

## Here and in the cloud

| Part                    | On your machine                       | In the cloud, not built yet |
| ----------------------- | ------------------------------------- | --------------------------- |
| Items, boxes, locks     | The same                              | The same                    |
| Store                   | SQLite, one file                      | Postgres                    |
| Opens the agents' vault | `machine`, a file                     | `cloud`, a key service      |
| Opens the only-me vault | You, or your paper                    | The same                    |
| Tests                   | `vaultStoreContract`, `vaultContract` | The same                    |

**Say this to customers:** what opens with nobody there, whoever runs the cloud can open too. That is the agents'
vault. The only-me vault they can't open, as long as nobody unlocked it.

---

The rest is for whoever builds it. The types are in `packages/protocol/src/vault.ts`, and the code in
`packages/vault`.

## Item

| Field                                           | What it is                                                                       |
| ----------------------------------------------- | -------------------------------------------------------------------------------- |
| `id`                                            | Random. Never changes, also when the name does                                   |
| `name`, `kind`, `sites`                         | As in [vault and hiding](05-vault-and-hiding.md). A kind is `login` or `api_key` |
| `username`, `value`, `code`, `passkeys`, `page` | The ways to prove it is you                                                      |
| `environments`                                  | Which ones may use it                                                            |
| `tags`                                          | What it is for, like a project. They only sort. Since format 2                   |
| `past`                                          | Values from before, newest first, 10 at most                                     |
| `note`                                          | For the person only                                                              |
| `made_at`, `changed_at`                         | Times, in UTC                                                                    |

No bank cards or loose notes yet. The one rule is that a secret only goes to its own site, and those have none.

## Box

`{ id, revision, sealed }`. When an item is deleted, `sealed` goes and the rest stays, so that everyone hears of it.

To seal an item:

1. Write it as JSON, in UTF-8.
2. Add spaces until its length is a multiple of 256 bytes.
3. Encrypt with AES-256-GCM: the vault key, 12 new random bytes as IV, a tag of 16 bytes, and as extra data
   `matcha-vault:1:item:<vault>:<id>:<revision>`.
4. `sealed` is IV, then encrypted data, then tag, in base64.

The extra data ties a box to its place. A database can't pass off one item as another, or an old one as new.

## Head

`{ format: 2, key, locks: [{ holder, hint?, sealed }] }`

- `key` is a random **name** for the vault key, not the key. New keys bring a new name. So everyone who still has the
  old key sees at once that it is no use any more.
- `sealed` is the vault key, sealed like steps 3 and 4 above. The key for it is
  `HKDF-SHA256(the holder's key, no salt, info: the place)`, 32 bytes. The place, also the extra data, is
  `matcha-vault:1:lock:<vault>:<holder>`.
- `hint` is what the holder needs to find their key again. It is no secret.

The holder's key, for each:

| Holder             | Their key                                                             | Hint         |
| ------------------ | --------------------------------------------------------------------- | ------------ |
| `person`           | `HMAC-SHA256(key: the secret key, scrypt(password, salt))`            | The salt     |
| `paper`, `machine` | The 32 letters of the code                                            | None         |
| `only-me`          | The key of the only-me vault                                          | None         |
| `cloud`            | 32 bytes from the service. The vault's id must be part of the request | Its own note |

- `scrypt` uses N = 2^17, r = 8, p = 1, gives 32 bytes, and gets the password in NFKC form. The salt is 16 random
  bytes, in base64 in the hint.
- Codes and secret keys are 32 random letters out of `A–Z` and `2–7`. People may type them with dashes, spaces or small
  letters. For the maths, only the 32 capitals count.
- On one machine, `machine` and the secret key are the same code, in `vault.key`.

The two vaults of a tenant are called `<tenant>-agents` and `<tenant>-only-me`.

## Store

`VaultStore` in `packages/core/src/ports.ts`: `read`, `write`, `delete`. Two tables are enough, in any database:

```sql
vaults (id, revision, head)
boxes  (vault, id, revision, sealed)      -- key: vault and id
```

`write` says which revision it started from. If someone else was first, nothing is written and the answer is
`false`. Then read again, and redo it. That is all it takes for many machines to share a vault.

`packages/vault/src/sqlite-store.ts` is a complete one, in about 80 lines.

## Rules for the vault on top

1. **Names are used once**, over both vaults. A database can't check that, so the vault does. An agent can't see what is
   locked, so a name can still end up in both. Then the person sees two, and can rename one.
2. **A changed value moves to `past`.** Old values are hidden from agents like new ones.
3. **Moving an item** writes it in its new vault first, and then deletes the old one. So it is never in neither.
4. **Look at the head on each read.** If `key` changed, your key is dead. Stop, and open the vault again.
5. **Never go back.** Remember the newest revision you saw, and refuse an older one.
6. **Look at values one at a time,** and write each look in the log. The log never names an only-me item.
7. **Locking stops the browser first,** and the vault after that. As long as a page can be read, its secrets must be
   known, or they can't be hidden.

## Who sees what

| Door        | For                | Gives                                                      |
| ----------- | ------------------ | ---------------------------------------------------------- |
| `Vault`     | Matcha, for agents | Agents get names. Only runners get values                  |
| `VaultDesk` | The person         | The password manager: look, change, delete, import, unlock |

Both are in `packages/core/src/ports.ts`.

## What a database can still do

It can't read or change an item. But whoever controls it can:

- **lose things**, or hold back the newest changes from someone who has never seen them
- **count**: how many items there are, about how big, and when each one changed

## Changing the format

People's vaults must open forever.

- **Anything new is a new format number**, even one more field. A Matcha that finds a newer number says so and stops. So
  it can never drop a field it doesn't know.
- **A new Matcha reads every older format,** and writes the newest. A vault goes along the first time that something in it
  changes. After that, an older Matcha can't open it any more.
- **The examples in `packages/vault/test` never change.** Each is a small vault that has to keep opening. A new format
  brings one of its own.

| Format | New in it       |
| ------ | --------------- |
| 1      | Everything else |
| 2      | `tags`          |
