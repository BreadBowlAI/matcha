# 10. Roadmap

## Working today

- [x] 26 commands, with no setup. The browser starts and rests by itself
- [x] Acting says what changed. Errors name the next command
- [x] Pages shrunk to what matters, and `--find` and `--actions`
- [x] Logins and tab names survive a restart
- [x] Secrets: fill by name, make new ones, save them off a page. All unseen
- [x] Hiding in pages, changes, network data, results, errors and the log
- [x] Blind mode for **reads**, and agents can save their own sheets
- [x] A person can help on the live tab, give a secret, or say yes or no
- [x] MCP and HTTP as side doors, with keys that can be read-only
- [x] Tests that any swapped-in part must pass

## Next: fewer reasons to need a person

- [ ] One-time codes from the vault
- [ ] Passkeys
- [ ] Files: upload, and download to a folder
- [ ] Screenshots for agents that can see, with secrets covered

_Done when: an agent signs in to a site with two-step login, alone, a month after a person set it up._

## Then: blind mode that learns

- [ ] Draft a cheat sheet from two example runs
- [ ] Cheat sheets for 10 popular searches
- [ ] Health notes, and drafted repairs
- [ ] Write shortcuts: check, approve, send once, verify

_Done when: an agent that did something twice can do it in one command the third time._

## Then: real walls

- [ ] A container image that runs as its own user
- [ ] Vault and runner in their own processes
- [ ] Copy, export and import environments
- [ ] Replay of what an agent did
- [ ] Outside security review
- [ ] Publish the packages, with the cheat sheets inside, and make the repo public

## Not in this repo

Accounts, billing, and running browsers for customers. The [openings for that](09-building-on-matcha.md) are
here. The service is not.
