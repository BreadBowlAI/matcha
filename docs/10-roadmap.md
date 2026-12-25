# 10. Roadmap

## Working today: M0, the skeleton

Small, but it runs from end to end.

- [x] Create, open and close environments
- [x] Logins survive a restart, including cookies Chromium would drop
- [x] One live browser per environment, with a lock
- [x] Tabs: open, go, observe, act
- [x] Vault: encrypted file, fill by name, allowed sites
- [x] Hiding in page text, titles, addresses, results, errors and logs
- [x] Blind mode for **reads**: `request` and `page` ways, JSON and HTML
- [x] MCP and HTTP, with keys that can be read-only
- [x] Tests that any swapped-in part must pass

## M1: see it and steer it

- [ ] Live view: watch, then take over
- [ ] Approvals
- [ ] "Ask a person", for MFA and CAPTCHAs
- [ ] Screenshots, with secrets covered
- [ ] Network and console logs, with secrets hidden

_Done when: you can watch an agent on a server hit an MFA prompt, type the code yourself, and hand it back._

## M2: blind mode that learns

- [ ] Recorder that drafts a cheat sheet from two example runs
- [ ] Cheat sheets for 10 popular searches
- [ ] Health notes, and drafted repairs
- [ ] Write shortcuts: check, approve, send once, verify

_Done when: a new search shortcut takes minutes, and nobody edits YAML by hand._

## M3: a stronger vault

- [ ] `vault.capture`, with site rules for a few big sites
- [ ] One-time codes, then passkeys
- [ ] Vault and runner in their own processes
- [ ] A container image that runs as its own user

_Done when: an agent can create an API key on one site and use it on another, and a test proves it never saw it._

## M4: ready for the public

- [ ] Replay from DOM recordings
- [ ] Copy, export and import environments
- [ ] Auto-close when idle
- [ ] Outside security review
- [ ] Publish the packages, with the cheat sheets inside
- [ ] Make the repo public

## Not in this repo

Accounts, billing, and running browsers for customers. The [openings for that](09-building-on-matcha.md) are here. The service is not.
