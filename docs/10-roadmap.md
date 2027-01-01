# 10. Roadmap

## Working today

- [x] Installs with one line, updates with one command, and gets its own Chromium
- [x] About 50 commands, with no setup. The browser starts and rests by itself
- [x] Acting says what changed. Errors name the next command
- [x] A whole form in one command, with the names the page shows
- [x] The same things from up to 50 pages in one command, also on sites it never saw
- [x] Pages shrunk to what matters, and `--find` and `--actions`
- [x] Sign in with one command: password, one-time code and passkey, over several pages
- [x] Signing up and in the way each site wants it, from its manifest. The vault keeps who you are
- [x] When it isn't sure, it changes nothing, says what it sees, and lets the agent decide
- [x] Secrets: make them, save them off a page, share them between environments. All unseen
- [x] Keys in requests, and in programs that never hold them
- [x] Keys in the `.env` of what the agent builds, without the agent reading them. Also for AWS
- [x] Environments: copy one, or some sites of one, look inside, throw away
- [x] Logins, tabs and site data survive a restart
- [x] Hiding in pages, changes, network data, results, errors and the log
- [x] Manifests: photos, emails and phone numbers of a site hidden in pages, screenshots and API answers
- [x] Shortcuts: the steps you take often on a site, written down once, in one command
- [x] Asking a site for its data in a shortcut, without a page. Matcha says where a page has its words from
- [x] Changing something on a site in a shortcut, without a page. Sent once, and "nobody can tell" is an answer too
- [x] `keep`: do it once on the page, and it is a shortcut. Worked out, tried, and only kept when it says the same
- [x] `keep --want`: one example of what you saw says what to keep
- [x] `get` and `send` in `do`, also for each row of a table
- [x] Automations: a program in TypeScript that looks and decides, in a room with no way out
- [x] Reading what is only written on a page, without opening it
- [x] Blind mode: read and change things by name, learned by example, repaired by itself
- [x] Reading from a site's own data, found while learning
- [x] One browser: the agent has it in a window that nobody sees, or a person has it in an ordinary one
- [x] A person can help in that window or on their phone, give a secret, look at one, or say yes or no
- [x] A password manager for the person: search, look, change, delete, tags, import, export
- [x] Only-me secrets: locked until their person lets an agent in, for one job
- [x] MCP and HTTP as side doors, with keys that can be read-only
- [x] Tests that any swapped-in part must pass
- [x] Files both ways, also the ones that only open in a tab, like a PDF
- [x] Screenshots for agents that can see, with secrets covered

## Next: more in one command

- [ ] Changes tried on ten real sites that need a login
- [ ] Changes inside a list, like "mark the third one as done"
- [ ] Finding the way by itself: from a search page to the page it leads to
- [ ] `ask yes` before changes that cost money

_Done when: an agent does ten everyday jobs on real sites, each in one command._

## Then: more to see and press

- [ ] Clicking a place in a map, a drawing or a game, where nothing has a name
- [ ] A picture of a whole long page

## Then: real walls

- [ ] A container image that runs as its own user
- [ ] Vault and runner in their own processes
- [ ] Export and import environments, encrypted
- [ ] Replay of what an agent did
- [ ] Outside security review
- [ ] On npm too
- [ ] Passkeys in an export too, with [CXF](https://fidoalliance.org/specs/cx/cxf-v1.0-ps-20250814.html), once other password managers can open such a file

## Not in this repo

Accounts, billing, browsers for many teams, and the vault's two cloud parts: Postgres and a key service. The
[openings for that](09-building-on-matcha.md) are here. Such a service is not.
