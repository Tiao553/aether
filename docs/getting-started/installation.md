# Installation

Five commands give you `aether` on your path. You need Git and [Node.js](https://nodejs.org) 24 or later.

```bash
git clone https://github.com/Tiao553/aether.git
cd aether
npm ci
npm run build
npm link
```

Aether is not on npm yet, so `npm link` is what turns your build into the `aether` command. Check it:

```bash
aether doctor --strict-compile
```

```json5
{
  "status": "ok",                  // ready to use
  "cli_version": "0.6.0",
  "node_version": "v24.19.0",
  "contracts": { "loaded": 15 }    // shortened: more fields follow
}
```

!!! success "Ready"
    `"status": "ok"` means that Node.js, the built-in SQLite and all 15 contracts work. Go to [Your first session](first-admission.md).

## If something is off

| You see | Do this |
| :--- | :--- |
| `aether` is not found | Run `npm link` again in the repository. If you cannot link, `node dist/cli/bin.js` in the repository is the same program. |
| `npm ci` or the build fails | Check `node -v`. It must be 24 or later. |
| Old behavior after a `git pull` | Run `npm ci` and `npm run build` again. The link stays valid. |

## Good to know

- **Where data goes.** Aether writes to `.aether/` in the folder where you run it. In your own project, add `.aether/` to `.gitignore`.
- **Tested on** Ubuntu and Windows. macOS is not covered by CI.
- **Language.** Help and error messages are in Portuguese. JSON field names are in English.
- **Uninstall** with `npm rm -g @olimpo/aether`.
