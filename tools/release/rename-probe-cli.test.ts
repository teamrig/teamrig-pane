import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TempRepo } from '../lib/temp-repo.ts';
import { SUCCESSOR_LINE } from './rename-probe.ts';

const CLI = fileURLToPath(new URL('./rename-probe-cli.ts', import.meta.url));
const FAKE = fileURLToPath(new URL('../lib/fake-claude.ts', import.meta.url));

/** A catalog shaped like the repo's: named `market`, git sources on the release branch, both names listed. */
function catalog(names: readonly string[], market = 'teamrig-pane'): string {
  const plugins = names.map((name) => ({ name, source: { source: 'git-subdir', url: 'https://example.com/r.git', path: `plugins/${name}`, ref: 'release' } }));
  return `${JSON.stringify({ name: market, owner: { name: 'Dana Example' }, plugins }, null, 2)}\n`;
}

describe('rename-probe cli', () => {
  let repo: TempRepo;
  const probe = (...args: readonly string[]) => repo.run(CLI, args, { CLAUDE_CONFIG_DIR: undefined });

  beforeEach(() => {
    repo = new TempRepo('rename-probe');
    repo.write('.claude-plugin/marketplace.json', catalog(['teamrig-ui', 'teamrig-pane']));
    repo.write('plugins/teamrig-ui/.claude-plugin/plugin.json', '{ "name": "teamrig-ui", "version": "3.1.0" }\n');
    repo.write('plugins/teamrig-ui/hooks/identity.ts', 'export const SUCCESSOR: string | null = null\n');
    repo.write('plugins/teamrig-pane/.claude-plugin/plugin.json', '{ "name": "teamrig-pane", "version": "3.1.0" }\n');
    repo.write('plugins/teamrig-pane/hooks/identity.ts', `${SUCCESSOR_LINE}\n`);
  });
  afterEach(() => repo.remove());

  it('passes every stage and removes its scratch folder', () => {
    const result = probe('--', process.execPath, FAKE);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout, [
      'rename probe: an install made before the rename: ok',
      'rename probe: it updates onto the copy, which names its successor: ok',
      'rename probe: the new name installs beside it, both enabled: ok',
      'rename probe: an install made while the catalog was named teamrig-ui: ok',
      'rename probe: it keeps updating under that marketplace name: ok',
      'rename probe: a fresh add installs the new name as teamrig-ui@teamrig-pane, as the docs give it: ok',
      '',
    ].join('\n'));
  });

  // Main's catalog from 12-05 09:49 IST until this fix: a fresh add was keyed teamrig-ui, so no `@teamrig-pane` line
  // installed.
  it('fails the fresh add when the catalog is named after the new plugin', () => {
    repo.write('.claude-plugin/marketplace.json', catalog(['teamrig-ui', 'teamrig-pane'], 'teamrig-ui'));
    const result = probe('--', process.execPath, FAKE);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /as the docs give it: FAILED\n {2}claude plugin install teamrig-ui@teamrig-pane exited 1: Marketplace teamrig-pane not found\n$/);
  });

  it('fails at the update when the catalog drops the old name', () => {
    repo.write('.claude-plugin/marketplace.json', catalog(['teamrig-ui']));
    const result = probe('--', process.execPath, FAKE);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /an install made before the rename: ok\nrename probe: it updates onto the copy, which names its successor: FAILED\n {2}claude plugin update teamrig-pane@teamrig-pane exited 1: Plugin teamrig-pane not found in marketplace teamrig-pane\n$/);
  });

  it('fails at the update when the copy does not name its successor', () => {
    repo.write('plugins/teamrig-pane/hooks/identity.ts', 'export const SUCCESSOR: string | null = null\n');
    const result = probe('--', process.execPath, FAKE);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /names its successor: FAILED\n {2}teamrig-pane@teamrig-pane's hooks\/identity\.ts does not hold /);
    assert.doesNotMatch(result.stdout, /the new name installs/);
  });

  it('fails the first stage when the program cannot start', () => {
    const result = probe('--', join(repo.outside, 'no-such-claude'));
    assert.equal(result.status, 1);
    assert.match(result.stdout, /an install made before the rename: FAILED\n {2}claude plugin marketplace add .* did not start: /);
  });

  it('keeps the scratch folder with --keep and prints it', () => {
    const result = probe('--keep', '--', process.execPath, FAKE);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const kept = /rename probe: kept (.+)\n$/.exec(result.stdout)?.[1];
    assert.ok(kept !== undefined && existsSync(join(kept, 'config', 'plugins', 'installed_plugins.json')), result.stdout);
    rmSync(kept, { recursive: true, force: true });
  });

  it('exits 2 on an unknown flag', () => {
    const result = probe('--nope');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /^rename-probe: /);
  });
});
