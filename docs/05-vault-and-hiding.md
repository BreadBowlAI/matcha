# 5. Vault and hiding

**Goal: the agent can use a secret without ever seeing it.**

```
Page shows     wJalrXUtnFEMI...
                    ▼
Runner         spots it, swaps it
                    ▼
Agent sees     [secret: aws-prod-key]
```

## Using a secret

```
agent:   vault.fill { ref: "e8", secret: "github" }
matcha:  filled ✓
```

Before filling, Matcha checks:

1. May this environment use this secret?
2. Is the page's site on the secret's **allowed list**?
3. Is the field itself on that site too, not in a frame from somewhere else?
4. Is the connection secure (https)?
5. Is it a `login`? Then the field must be a password field, so nobody can post it as a comment.

If any answer is no, nothing is filled. This stops a fake page from tricking the agent into handing over a key. Only the owner can add a site to the list.

## What a secret holds

| Part          | Example              | Can the agent see it? |
| ------------- | -------------------- | --------------------- |
| Name          | `github`             | Yes                   |
| Kind          | `login` or `api_key` | Yes                   |
| Allowed sites | `github.com`         | Yes                   |
| Username      | `sam@example.com`    | Yes                   |
| **Value**     | the password or key  | **Never**             |

## How secrets are spotted

Four layers. The first is strong. The rest are best effort.

| Layer                         | How                                                                         | Status            |
| ----------------------------- | --------------------------------------------------------------------------- | ----------------- |
| 1. **Exact match**            | Any vault value this environment may use, also in base64, URL and HTML form | Built             |
| 2. **Known shapes**           | Patterns like `AKIA…` or `ghp_…`                                            | Built, small list |
| 3. **Password fields**        | Hidden if 6 letters or longer, even after the page reveals it               | Built             |
| 4. **Site rules and context** | "Hide this whole box on AWS's key page"                                     | Planned           |

**Short values can't be hidden.** Hiding `1234` everywhere would scramble ordinary text. So the vault refuses anything under 6 letters.

**Be honest about this:** stored secrets are well protected. Brand-new ones the vault has never seen can be missed.

## Every way out must be covered

A secret can leak through more than page text. Each exit must hide secrets **before** it is given to agents.

| Exit                         | Status                         |
| ---------------------------- | ------------------------------ |
| Page outline, title, address | Hidden                         |
| Shortcut results             | Hidden                         |
| Error messages, logs         | Hidden                         |
| Screenshots                  | Not offered until hiding works |
| Network and console logs     | Not offered until hiding works |
| Copy and paste keys          | Not offered                    |
| Downloads                    | Not offered until hiding works |

The rule: **no hiding, no feature.**

## Capturing a new secret (planned)

For a site that shows a key once, like AWS:

```
agent:   vault.capture { ref: "e12", name: "aws-prod-key" }
matcha:  saved ✓   and hidden from now on
```

Steps: hide the area, read the value inside the runner, save it, check it saved, then tell the agent. The new secret is only allowed on the site it came from, until the owner adds more.

## How the vault is stored

One encrypted file (AES-256-GCM). The key is made from the owner's passphrase with scrypt.
Names and site lists are inside the encryption too, so nobody can quietly add a site to the list.

The passphrase is asked for when Matcha starts. It is never saved.

## Passkeys and codes (planned)

- **One-time codes:** stored like a secret. Matcha types the code.
- **Passkeys:** most can't be exported from where they live now. So Matcha will register a **new** passkey for the environment, using Chromium's virtual authenticator.
