# Cheat sheets

One folder per site, one file per host. See [blind mode](../docs/06-blind-mode.md).

```
sheets/<site>/<host>.yaml      shortcuts for one host
sheets/<site>/_shared.yaml     the signed-out rule for the whole site
```

Rules: its own site only, data only, and no secrets or personal data.

Your own private sheets go in `~/.matcha/sheets`, in the same layout. They win over these.
