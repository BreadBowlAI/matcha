# 7. Live view

_Planned. Nothing here is built yet._

**Watch any agent's tab from your own computer, and take over when needed.**

```
YOUR SERVER                       YOUR LAPTOP
Chromium                          normal web page
   │ pictures                         ▲
   ▼                                  │
Matcha ───────── secure link ─────────┘
   ▲                                  │
   └────────── clicks, typing ────────┘
```

## How

- Chromium sends pictures of the page (`Page.startScreencast`).
- Matcha passes them to the viewer over a WebSocket.
- Your clicks and typing go back the same way.

The pictures show **the page only**. The viewer draws its own tab list and address bar.

## What you can do

|                |                                                   |
| -------------- | ------------------------------------------------- |
| **Watch**      | See every tab live. This is the default           |
| **Take over**  | The agent pauses. You do a step. You hand it back |
| **Approve**    | Say yes or no to a write                          |
| **Read along** | Each action, next to the picture                  |

Take-over is how Matcha handles MFA codes and CAPTCHAs: a person does them.

## Safety

The viewer shows the **real page, secrets included**. So:

- It needs the **owner's** sign-in. An agent key never works here.
- It listens on this machine only by default. Use an SSH tunnel or Tailscale to reach it.
- Watching and controlling are separate permissions.
- While you are in control, the agent can't look or act.

## Pictures or DOM?

We could copy the page's DOM instead of sending pictures. We chose pictures, because when you take over, you must see **exactly** what is there.

DOM recording is better for **replay**: searchable, and easy to scrub through. That comes later, with secrets hidden before anything is saved.
