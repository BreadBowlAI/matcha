# Decisions

The 42 choices that make Matcha what it is. If you change one, change its row too. Smaller choices are explained in the
code, next to what they are about.

## The shape

| #   | We chose                                                                            | Instead of                                         | Because                                                                                            |
| --- | ----------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | Build for the agent, and treat a person as the exception                            | An app for people that agents can also use         | People almost never touch it. Screens, setup and approvals would only slow agents down             |
| 2   | Commands first. MCP, HTTP and the help come from the same list                      | MCP first                                          | Agents already have a terminal. And with one list, nothing can drift apart                         |
| 41  | As a tool (MCP), Matcha is one that takes commands                                  | A tool for each command                            | An agent reads about every tool it has, also when it needs none. And one call takes many commands  |
| 3   | Stock Chromium, through Playwright                                                  | A Chromium fork                                    | A fork means C++ and huge builds. We need nothing that a fork gives                                |
| 4   | Agents get Matcha's commands only                                                   | Raw browser control, or a "run JavaScript" command | Both can read every cookie, and carry secrets past the hiding                                      |
| 5   | A page is a text outline with refs                                                  | Screenshots first                                  | It is smaller and faster, and we can hide secrets in it                                            |
| 6   | Swappable parts, with tests that each part must pass                                | Forking for other setups                           | Forks drift                                                                                        |
| 7   | One line installs one file with everything in it                                    | A package on npm                                   | The name `matcha` is someone else's there, and npm would later update to it                        |
| 39  | Say what can be pressed when the page forgets to, and give an icon its maker's name | Show only what the page itself calls a button      | People see it, so the agent should too. Only Matcha's reader is told, and the page notices nothing |

## When it isn't sure

| #   | We chose                                                                 | Instead of                                                   | Because                                                                                                            |
| --- | ------------------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| 8   | It changes nothing, says what it sees, and the agent decides             | Pick the most likely one                                     | Asking costs a turn. A wrong press can cost an account, and nobody may notice                                      |
| 9   | A name is the whole name that the page shows                             | The closest match                                            | "Delete" is not "Delete account", and "Name" is not "Name on card"                                                 |
| 10  | A change is sent once, and a login is tried once                         | Try again                                                    | To read twice is harmless, and to order twice is not. And sites lock accounts                                      |
| 11  | Exit code 0 only when it is really so                                    | 0 when the command itself ran                                | A script goes on after 0, and would press "Pay" without a yes                                                      |
| 12  | At a check for robots it gets a person. No disguise                      | Look like another browser                                    | The site asks for a person, so a person answers. A disguise breaks every month                                     |
| 36  | The agent says what to wait for, and Matcha sees when it is there        | Leave waiting to the agent, or wait the same after each step | Only the agent knows what comes next, and only Matcha sees the page all the time. A guess is too short or too long |
| 37  | Fields are filled in without waiting, then looked at once, and put right | Wait after each field, or trust that it stayed               | A field says how things should be, so it may be said again. A press may not, so it waits until all is right        |
| 38  | It stops waiting early only when it is sure that nothing can come        | Stop when the page looks quiet                               | A quiet page can still get news. To be wrong there costs the agent a turn, and that is slower than any wait        |

## Keys and sessions

| #   | We chose                                                                     | Instead of                                              | Because                                                                                            |
| --- | ---------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 13  | Keys in a vault, sessions in environments                                    | Everything in one place                                 | Can signing in again bring it back? Then it may be copied and thrown away. If not, it is kept once |
| 14  | Every secret is hidden in the runner, in every environment                   | Hide in the server, or only what an environment may use | Raw data never travels. And the one that was given the least would show the most                   |
| 15  | A secret goes to its own sites only, and a login into password fields only   | Trust the agent to choose                               | A page can talk an agent into the wrong place                                                      |
| 16  | Programs get a key's name, and a courier puts the key in                     | Give them the real key                                  | A program can print, save or send whatever it holds                                                |
| 17  | What looks like a key is always hidden. `show` gives back what is only an id | Hide it when the agent says that a key is coming        | An agent forgets, and then a key is out for good                                                   |
| 18  | Two vaults: one for agents, and one that is only-me                          | A setting for each item                                 | A setting is a promise. Here the machine really has no key                                         |
| 19  | The person's page needs a password                                           | A secret link                                           | The agent has the link too, and the page shows secrets                                             |
| 20  | Environments are copied as plain data, for each site                         | Copy Chromium's folder                                  | A job should get GitHub without getting the bank                                                   |
| 21  | Requests are sent from inside the browser                                    | A separate program with copied cookies                  | Some sites end a login that shows up in two places                                                 |
| 22  | Chromium's sandbox is on, and private addresses are closed                   | Turn it off when it is in the way                       | Agents visit pages that nobody has checked                                                         |
| 31  | A key goes in a file only when the agent says so, with `secret write`        | Never, or copy it from the page                         | Some code signs with its key, or starts without Matcha. Then the agent need not read it            |
| 32  | What is typed in a password field is not saved as a key                      | Look for a login's letters in what goes in a file       | Letters can be changed first, and each no would help to guess a password                           |
| 33  | A secret in a field is only changed as a whole                               | Let agents press any key there                          | With a letter less it is not known any more, and what is left would show                           |
| 34  | Hide the secrets we know first. A part of one is never a new key             | Look for what is new first, so that it gets a number    | A part of a password can look like a key. Whoever takes it for one shows the rest                  |
| 35  | Find a secret letter by letter, in every way it can be written               | One pattern (a regular expression) for all of those     | A page could make such a pattern run for years                                                     |
| 40  | A drag stays on one site, and never moves text                               | Drag like a person can                                  | Chromium carries what is selected, and half of a key is nothing that anybody knows as one          |

## Blind mode, manifests and shortcuts

| #   | We chose                                                                                           | Instead of                               | Because                                                                                          |
| --- | -------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 23  | A page is fixed text with blanks, learned by saying what is true on it                             | Agents write selectors                   | An agent can always say what it sees. It gets selectors wrong, and can't tell when they break    |
| 24  | One file for each site says what is hidden there, and which shortcuts it has                       | Settings in many places                  | It is all about that site, so it holds for every agent, and there is one place to look           |
| 25  | That file is TypeScript, and read as data. Nobody runs it                                          | JSON, or code that really runs           | Agents and editors know TypeScript. Code from a stranger could do anything                       |
| 26  | An agent can hide more, and only a person can show more. A mistake in the file closes the site     | Ask each time, or leave out the bad line | A page could talk an agent into showing something                                                |
| 27  | `get` only reads, and `send` only changes                                                          | One verb with a method                   | Whoever reads the file sees at once what changes something. And only a `get` may be asked again  |
| 28  | `keep` makes a shortcut of what was just done, and only when it says the same without the page     | Record every click                       | What a page asks its site is the short way. And the next agent believes what is kept             |
| 29  | Things are found by what they are called, and not by their place                                   | "The third link"                         | On the next page the third link is another one                                                   |
| 30  | What Matcha shows to be typed is safe to copy                                                      | Print names and addresses as they are    | A site picks those. One with `$(…)` in it would run in the terminal                              |
| 42  | The same for many is one command with a table. The first row goes alone, and nothing is sent twice | A loop that the agent writes             | An agent takes seconds for each command, and a loop repeats a mistake as often as there are rows |
| 43  | `keep` takes only what was changed. When a page sent all of a thing, nothing is kept               | Send the same for all others             | It would write the title of one thing over all others, and nobody would see it                   |
