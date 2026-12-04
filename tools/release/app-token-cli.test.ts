import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { TempRepo } from '../lib/temp-repo.ts';

const CLI = fileURLToPath(new URL('./app-token-cli.ts', import.meta.url));

// Only the refusals run here: each exits 2 before any call to GitHub, so no test reaches the network.
describe('app-token CLI', () => {
  let repo: TempRepo;

  beforeEach(() => {
    repo = new TempRepo('app-token-cli');
  });

  afterEach(() => repo.remove());

  it('exits 2 without exactly one command, mint or revoke', () => {
    for (const args of [[], ['merge'], ['mint', 'extra']]) {
      const run = repo.run(CLI, args);
      assert.equal(run.status, 2, args.join(' '));
      assert.equal(run.stderr, 'app-token: takes one argument: mint or revoke\n');
    }
  });

  it('exits 2 on mint when the runner set no repository, before the key is read', () => {
    const run = repo.run(CLI, ['mint'], { APP_ID: '42', APP_KEY: 'the-key' });
    assert.equal(run.status, 2);
    assert.equal(run.stderr, 'app-token: GITHUB_REPOSITORY is not set\n');
    assert.equal(run.stdout, '');
  });

  it('exits 2 on revoke when no token is set', () => {
    const run = repo.run(CLI, ['revoke'], { TOKEN: undefined });
    assert.equal(run.status, 2);
    assert.equal(run.stderr, 'app-token: TOKEN is not set\n');
  });
});
