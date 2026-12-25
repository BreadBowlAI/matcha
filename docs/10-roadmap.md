# 10. Roadmap

## Working today

- [x] 32 commands, with no setup. The browser starts and rests by itself
- [x] Acting says what changed. Errors name the next command
- [x] Pages shrunk to what matters, and `--find` and `--actions`
- [x] Sign in with one command: password, one-time code and passkey, over several pages
- [x] Secrets: make them, save them off a page, share them between environments. All unseen
- [x] Keys in requests, and in programs that never hold them
- [x] Environments: copy one, or some sites of one, look inside, throw away
- [x] Logins, tabs and site data survive a restart
- [x] Hiding in pages, changes, network data, results, errors and the log
- [x] Blind mode for **reads**, and agents can save their own sheets
- [x] A person can help on the live tab, give a secret, look at one, or say yes or no
- [x] MCP and HTTP as side doors, with keys that can be read-only
- [x] Tests that any swapped-in part must pass

## Next: a password manager

- [x] [The protocol](11-vault-protocol.md): items, boxes, locks and the store
- [ ] The vault in a database of its own, and today's file moved over
- [ ] One password for the person, and a recovery code
- [ ] The person's page: search, look, change, delete
- [ ] Bring in logins from another password manager

_Done when: a person moves all their logins in, and an agent signs in with one of them the same minute._

## Then: files and pictures

- [ ] Files: upload, and download to a folder
- [ ] Screenshots for agents that can see, with secrets covered

_Done when: an agent downloads last month's invoices from three sites, alone._

## Then: blind mode that learns

- [ ] Draft a cheat sheet from two example runs
- [ ] Cheat sheets for 10 popular searches
- [ ] Health notes, and drafted repairs
- [ ] Write shortcuts: check, approve, send once, verify

_Done when: an agent that did something twice can do it in one command the third time._

## Then: real walls

- [ ] A container image that runs as its own user
- [ ] Vault and runner in their own processes
- [ ] Export and import environments, encrypted
- [ ] Replay of what an agent did
- [ ] Outside security review
- [ ] Publish the packages, with the cheat sheets inside, and make the repo public

## Not in this repo

Accounts, billing, and running browsers for customers. The [openings for that](09-building-on-matcha.md) are
here. The service is not.
