---
name: dev-sync-core
description: Move the pane's copy of teamrig's read modules to a new teamrig commit, check it against the pin, and capture the golden register again.
---

# Sync hooks/core

`plugins/teamrig-ui/hooks/core/` is a byte copy of teamrig's read entries (`READ_ENTRIES` in `scripts/vendor.ts`)
and every module they reach, at the commit `plugins/teamrig-ui/scripts/teamrig-pin.json` names. Read the plugin README's
[Reading the register](../../../plugins/teamrig-ui/README.md#reading-the-register) first.

1. On a branch (`dev-ship-change`), with a teamrig git checkout that holds the commit, move the pin and write the copy:
   `node --disable-warning=ExperimentalWarning plugins/teamrig-ui/scripts/sync-core.ts --teamrig <repo> --ref <commit>`.
2. Check it: the same command with `--check` instead of `--ref <commit>` lists every file that differs from the pin,
   and exits 1 on any; with `--formats` it lists every format number still behind teamrig main's (`BEHIND ...`),
   and exits 1 on any. A `BEHIND` from the local gate means teamrig raised a format: sync to the commit it names.
3. Capture teamrig again at the new pin:
   `node --disable-warning=ExperimentalWarning plugins/teamrig-ui/scripts/golden.ts --teamrig <repo>` rewrites
   `plugins/teamrig-ui/tests/golden-register.ts`, which `plugins/teamrig-ui/tests/golden.test.ts` holds the pane to.
4. A new module the read entries reach, or a new entry the pane imports, goes into the lists in `plugins/teamrig-ui/scripts/vendor.ts`, so the import
   check accepts it.
5. Commit the copy, the pin and the capture together, `build(core): sync hooks/core to teamrig <sha>, <why>`, with a
   `Large-commit: <reason>` line when the copy passes the size limits. The release pull request raises the version.

## Traps

- The scripts read teamrig's git history, never its working tree: commit (or fetch) the teamrig change first, then
  pass its sha.
- Never edit `plugins/teamrig-ui/hooks/core/` or the golden capture by hand: `--check`, the local gate and the
  golden test fail on any difference.
- The plugin contract (`plugins/teamrig-ui/types/index.d.ts`) cannot import, so it spells the status unions out
  by hand; a spec fails when the register adds or drops a status the pane has no glyph for.
- `tools/scrub/rules.ts` builds its secret rules from the copy's `core/secret-patterns.ts`, so a sync can change what
  the scrub refuses: run `node --test tools/scrub/*.test.ts` and `npm run scrub` before you commit the copy.

Last verified: 2026-10-30
