# Decisions

One row each. If you change one, change the row too.

| #   | We chose                                                  | Instead of                                           | Because                                                                                          |
| --- | --------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 1   | Build for the agent, and treat a person as the exception  | An app for people that agents can also use           | People almost never touch it. Screens, setup and approvals would only slow agents down           |
| 2   | Commands first. MCP and HTTP come free from the same list | MCP first                                            | Agents already have a terminal. Commands can be piped, repeated and written down                 |
| 3   | Any command starts the browser                            | An "open" step                                       | One less thing to forget, and nothing to clean up                                                |
| 4   | Actions answer with what changed, or with the new page    | A plain "ok"                                         | The agent would have to look again every time                                                    |
| 5   | Stock Chromium, through Playwright                        | A Chromium fork                                      | A fork means C++ and huge builds. We need nothing a fork gives                                   |
| 6   | TypeScript, run directly by Node                          | A build step while developing                        | One language, fast start. `pnpm build` makes JavaScript for publishing                           |
| 7   | One live browser per environment                          | Many copies of one login                             | Copies fight over login tokens                                                                   |
| 8   | Agents get Matcha's commands                              | Raw browser control (CDP)                            | Raw control can read every cookie                                                                |
| 9   | A text outline with refs                                  | Screenshots first                                    | Smaller, faster, and we can hide secrets in it                                                   |
| 10  | Hide secrets in the runner                                | Hide in the server                                   | Raw data never travels                                                                           |
| 11  | Allowed sites per secret                                  | Trust the agent to choose                            | A tricked agent would choose wrong                                                               |
| 12  | No "run JavaScript" call                                  | Offer it with a warning                              | It can sneak secrets past the hiding                                                             |
| 13  | Requests sent from inside the browser                     | A separate HTTP client with copied cookies           | Some sites end a login that shows up in two places                                               |
| 14  | Cheat sheets are data                                     | Scripts                                              | Data from strangers can be checked. Code can't                                                   |
| 15  | Pictures for the live tab, sent one at a time             | A copy of the page's DOM, or a video stream          | Taking over needs exactly what is there. A slow line gets fewer pictures, not a delay            |
| 16  | One list makes the command line, HTTP, MCP and the help   | Hand-written ones                                    | They can't drift apart                                                                           |
| 17  | JSON over HTTP                                            | Protobuf                                             | MCP already needs JSON Schema. A second format adds work and no gain                             |
| 18  | Files on disk                                             | A database                                           | One person, one machine. The store can be swapped                                                |
| 19  | Swappable parts and shared tests                          | Forking for other setups                             | Forks drift                                                                                      |
| 20  | Apache-2.0                                                | AGPL                                                 | Easy for companies to adopt. Can still be changed until the repo goes public                     |
| 21  | Sandbox on, and fail loudly                               | Quietly turn it off                                  | Agents visit pages nobody has checked                                                            |
| 22  | A short list of keys agents may press                     | Any key                                              | We tested it: copy and paste carried a secret to another site                                    |
| 23  | Logins go only in password fields                         | Any field on the right site                          | A page could talk the agent into posting a password                                              |
| 24  | The full Chromium, always without a window                | Playwright's smaller one, or a window for signing in | Sites treat the small one differently. A person signs in on the live tab, so no screen is needed |
| 25  | `main` appears by itself, other names don't               | Making any environment on first use                  | A typo would quietly become a new, signed-out person                                             |
| 26  | The agent sends the link                                  | Matcha sending emails or messages                    | The agent already knows how to reach the person                                                  |
| 27  | The person's page needs a code                            | A secret link                                        | The agent has the link too, and the page shows secrets                                           |
| 28  | Agents can make and save secrets, but not change them     | Only a person may add them                           | Signing up should not need a person. Moving a password to a new site should                      |
| 29  | The vault makes its own key                               | Asking for a passphrase at every start               | Nobody is there at night to type it. You can still set one                                       |
