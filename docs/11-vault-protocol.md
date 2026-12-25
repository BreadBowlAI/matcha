# 11. The vault protocol

**Goal: one vault design that is a real password manager, on one machine and in the cloud.**

> **Settled, but not in use yet.** The format, its code and its tests are here. The vault that runs today is
> still the [single file](05-vault-and-hiding.md#how-the-vault-is-stored).

## Four layers

```
Item     what you see        github, sam, the password, its codes and passkeys
  │  sealed with the vault key
Box      a closed item       nobody can tell what is in it
  │  kept by
Store    a database          SQLite here, Postgres in the cloud
  +
Locks    ways to open it     any one of them gives the vault key
```

Each layer knows only the one next to it. So the database can change, or the way you open the vault, and nothing
else has to.

Two ideas are borrowed. **From 1Password:** a password alone is not enough, it needs a secret key that only
your devices have. **From BitLocker:** one vault can have several locks, and each opens it alone.

## Here and in the cloud

| Part                   | On your machine                       | In the cloud                       |
| ---------------------- | ------------------------------------- | ---------------------------------- |
| Item, box, rules       | The same                              | The same                           |
| Store                  | SQLite, one file                      | Postgres                           |
| Opens with nobody near | `machine` lock: a code in a file      | `cloud` lock: a key service        |
| Opens with a person    | `password` lock, `recovery` lock      | The same, if the customer wants it |
| Who may see values     | The person, with their password       | The same, after signing in         |
| Tests                  | `vaultStoreContract`, `vaultContract` | The same                           |

## The one choice: may it open alone?

Agents work at night. After a restart, somebody has to open the vault.

|                        | Opens alone                                       | Only with a person                   |
| ---------------------- | ------------------------------------------------- | ------------------------------------ |
| Which lock             | `machine` or `cloud`                              | Only `password` and `recovery`       |
| After a restart        | Agents go on by themselves                        | Agents wait until you unlock it once |
| Who else could open it | Whoever has the machine, or runs the cloud        | Nobody, while it is locked           |
| The default            | In the cloud, and here before there is a password | Here, once you picked a password     |

There is no third way. If nobody is needed to open it, then whoever runs it can open it too. **Say so to customers.**

## Item

`vaultItem` in `packages/protocol/src/vault.ts`.

| Field                                           | What it is                                                                       |
| ----------------------------------------------- | -------------------------------------------------------------------------------- |
| `id`                                            | Random. Never changes, also when the name does                                   |
| `name`, `kind`, `sites`                         | As in [vault and hiding](05-vault-and-hiding.md). A kind is `login` or `api_key` |
| `username`, `value`, `code`, `passkeys`, `page` | The ways to prove it is you                                                      |
| `environments`                                  | Who may use it                                                                   |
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

## Locks

The vault key is 32 random bytes. It is never saved, except sealed in a lock. A vault has at least one lock, and at
most one of each kind.

| Lock       | What opens it                    | Its own key is made from                                             |
| ---------- | -------------------------------- | -------------------------------------------------------------------- |
| `password` | The password and the secret key  | `HKDF(scrypt(password, salt), salt: secret key)`                     |
| `recovery` | A code on paper                  | `HKDF(code)`                                                         |
| `machine`  | A code in a file on this machine | `HKDF(code)`                                                         |
| `cloud`    | A key service                    | Never leaves the service. The vault's id must be part of its request |

- That key then seals the vault key like step 3 and 4 above, with `matcha-vault:1:lock:<vault>:<kind>` as extra data.
- `HKDF` uses SHA-256, gives 32 bytes, and has the same extra data as its info.
- `scrypt` uses N = 2^17, r = 8, p = 1, gives 32 bytes, and gets the password in NFKC form. The salt is 16 random bytes.
- Codes and secret keys are 32 random letters out of `A–Z` and `2–7`. People may type them with dashes, spaces or small
  letters. For the maths, only the 32 capitals count.

The locks are in the head: `{ format: 1, locks: […] }`.

**Why the secret key?** People pick passwords that can be guessed. Someone who steals only the database would guess
all day. With 160 random bits missing, guessing is hopeless.

## Store

`VaultStore` in `packages/core/src/ports.ts`: `read`, `write`, `delete`. Two tables are enough, in any database:

```sql
vaults (id, revision, head)
boxes  (vault, id, revision, sealed)      -- key: vault and id
```

`write` says which revision it started from. If someone else was first, nothing is written and the answer is
`false`. Then read again, and redo it. That is all it takes for many machines to share a vault.

`packages/vault/test/sqlite-store.ts` is a complete one, in about 80 lines.

## Rules for the vault on top

1. **Names are used once** in a vault. The store can't check that, so the vault does, in each write.
2. **A changed value moves to `past`.** Old values are hidden from agents like new ones.
3. **New locks, new everything.** Changing the password makes a new vault key, new codes, and seals every item again,
   in one write. So an old backup, an old password or an old paper opens nothing new.
4. **Look at the head on each read.** If it changed, open the vault again before opening boxes.
5. **Never go back.** Remember the newest revision you saw, and refuse an older one.
6. **Look at values one at a time,** and write each look in the log.
7. **A locked vault stops the browser too.** Hiding needs to know every value. No hiding, no feature. Agents hear
   `LOCKED`, and that `ask unlock` gets a person to open it.

## Who sees what

| Door        | For                | Gives                                                          |
| ----------- | ------------------ | -------------------------------------------------------------- |
| `Vault`     | Matcha, for agents | What it gives today. Agents get names, only runners get values |
| `VaultDesk` | The person         | The password manager: unlock, look, change, delete, import     |

Both are in `packages/core/src/ports.ts`. `VaultDesk` takes the place of the person's code: one password opens the
vault and proves it is you.

## What a database can still do

It can't read or change an item. But whoever controls it can:

- **lose things**, or hold back the newest changes from someone who has never seen them
- **count**: how many items there are, about how big, and when each one changed

## Changing the format

People's vaults must open forever.

- **Anything new is a new format number**, even one more field. A Matcha that finds a newer number says so and stops. So
  it can never drop a field it doesn't know.
- **A new Matcha reads every older format,** and writes the newest.
- **`packages/vault/test/example-1.json` never changes.** It is a small vault that has to keep opening. A new format
  brings an example of its own.

## Next

1. The vault on SQLite, with `machine`, `password` and `recovery` locks. Today's file moves over by itself.
2. The person's page: unlock, search, look, change, import from other password managers.
3. In the hosted repo: a store on Postgres, and an opener for the key service.
