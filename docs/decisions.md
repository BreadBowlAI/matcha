# Decisions

One row each. If you change one, change the row too.

| #   | We chose                                     | Instead of                                 | Because                                                                      |
| --- | -------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------- |
| 1   | Stock Chromium, through Playwright           | A Chromium fork                            | A fork means C++ and huge builds. We need nothing a fork gives               |
| 2   | TypeScript, run directly by Node             | A build step while developing              | One language, fast start. `pnpm build` makes JavaScript for publishing       |
| 3   | One live browser per environment             | Many copies of one login                   | Copies fight over login tokens                                               |
| 4   | Agents get Matcha's calls                    | Raw browser control (CDP)                  | Raw control can read every cookie                                            |
| 5   | A text outline with refs                     | Screenshots first                          | Smaller, faster, and we can hide secrets in it                               |
| 6   | Hide secrets in the runner                   | Hide in the server                         | Raw data never travels                                                       |
| 7   | Allowed sites per secret                     | Trust the agent to choose                  | A tricked agent would choose wrong                                           |
| 8   | No "run JavaScript" call                     | Offer it with a warning                    | It can sneak secrets past the hiding                                         |
| 9   | Requests sent from inside the browser        | A separate HTTP client with copied cookies | Some sites end a login that shows up in two places                           |
| 10  | Cheat sheets are data                        | Scripts                                    | Data from strangers can be checked. Code can't                               |
| 11  | Pictures for live view, DOM for replay       | One method for both                        | Taking over needs an exact picture. Replay needs search                      |
| 12  | One list of calls makes MCP, HTTP and client | Three hand-written ones                    | They can't drift apart                                                       |
| 13  | JSON over HTTP                               | Protobuf                                   | MCP already needs JSON Schema. A second format adds work and no gain         |
| 14  | Files on disk                                | A database                                 | One person, one machine. The store can be swapped                            |
| 15  | Swappable parts and shared tests             | Forking for other setups                   | Forks drift                                                                  |
| 16  | Apache-2.0                                   | AGPL                                       | Easy for companies to adopt. Can still be changed until the repo goes public |
| 17  | Sandbox on, and fail loudly                  | Quietly turn it off                        | Agents visit pages nobody has checked                                        |
| 18  | A short list of keys agents may press        | Any key                                    | We tested it: copy and paste carried a secret to another site                |
| 19  | Logins go only in password fields            | Any field on the right site                | A page could talk the agent into posting a password                          |
| 20  | The full Chromium, with a window or without  | Playwright's smaller one for no window     | A login made by hand must work later with no window                          |
