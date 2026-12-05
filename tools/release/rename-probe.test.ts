import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord } from '../lib/guards.ts';
import { catalogNamed, enabledIn, installsOf, localCatalog, oldCatalog, stageFindings, SUCCESSOR_LINE, versionOf, withVersion, type Install } from './rename-probe.ts';

const CATALOG = JSON.stringify({
  name: 'teamrig-ui',
  owner: { name: 'Dana Example' },
  plugins: [
    { name: 'teamrig-ui', source: { source: 'git-subdir', url: 'https://example.com/r.git', path: 'plugins/teamrig-ui/', ref: 'release' } },
    { name: 'teamrig-pane', source: './plugins/teamrig-pane', description: 'kept' },
  ],
});

const installed = (plugins: Readonly<Record<string, unknown>>): string => JSON.stringify({ version: 2, plugins });

describe('localCatalog', () => {
  it('points every source at its folder in the checkout and keeps the rest', () => {
    assert.deepEqual(JSON.parse(localCatalog(CATALOG)), {
      name: 'teamrig-ui',
      owner: { name: 'Dana Example' },
      plugins: [
        { name: 'teamrig-ui', source: './plugins/teamrig-ui' },
        { name: 'teamrig-pane', source: './plugins/teamrig-pane', description: 'kept' },
      ],
    });
  });

  it('refuses a catalog with no plugins list or an entry with no source folder', () => {
    assert.throws(() => localCatalog('[]'), /no "plugins" list/);
    assert.throws(() => localCatalog('{"plugins":{}}'), /no "plugins" list/);
    assert.throws(() => localCatalog('{"plugins":[{"name":"a","source":{"source":"github"}}]}'), /entry a names no source folder/);
    assert.throws(() => localCatalog('{"plugins":[{"source":7}]}'), /entry \(unnamed\) names no source folder/);
  });
});

describe('oldCatalog', () => {
  it('names the marketplace after the old plugin and lists it alone', () => {
    assert.deepEqual(JSON.parse(oldCatalog(CATALOG)), {
      name: 'teamrig-pane',
      owner: { name: 'Dana Example' },
      plugins: [{ name: 'teamrig-pane', source: './plugins/teamrig-pane' }],
    });
    assert.throws(() => oldCatalog('[]'), /not a JSON object/);
  });
});

describe('catalogNamed', () => {
  it('renames the marketplace and keeps its plugins', () => {
    const renamed: unknown = JSON.parse(catalogNamed(CATALOG, 'other'));
    const original: unknown = JSON.parse(CATALOG);
    assert.ok(isRecord(renamed) && isRecord(original));
    assert.equal(renamed['name'], 'other');
    assert.deepEqual(renamed['plugins'], original['plugins']);
    assert.throws(() => catalogNamed('[]', 'other'), /not a JSON object/);
  });
});

describe('withVersion and versionOf', () => {
  it('set and read plugin.json\'s version', () => {
    const text = withVersion('{"name":"teamrig-pane","version":"3.1.0"}', '0.0.0');
    assert.equal(text, '{\n  "name": "teamrig-pane",\n  "version": "0.0.0"\n}\n');
    assert.equal(versionOf(text), '0.0.0');
  });

  it('refuse a manifest that is not an object or gives no version', () => {
    assert.throws(() => withVersion('"x"', '1.0.0'), /not a JSON object/);
    assert.throws(() => versionOf('{"name":"a"}'), /no "version"/);
    assert.throws(() => versionOf('null'), /no "version"/);
  });
});

describe('installsOf', () => {
  it('takes the newest record of each key and skips incomplete ones', () => {
    const text = installed({
      'a@m': [{ version: '1.0.0', installPath: '/old' }, { version: '2.0.0', installPath: '/new' }],
      'b@m': [{ version: '1.0.0' }],
      'c@m': ['not a record'],
      'd@m': 'not a list',
    });
    assert.deepEqual(installsOf(text), [{ key: 'a@m', version: '2.0.0', installPath: '/new' }]);
  });

  it('is empty for a list with no plugins', () => {
    assert.deepEqual(installsOf('{}'), []);
    assert.deepEqual(installsOf('[]'), []);
  });
});

describe('enabledIn', () => {
  it('is true only for a key set to true', () => {
    const settings = JSON.stringify({ enabledPlugins: { 'a@m': true, 'b@m': false, 'c@m': 'true' } });
    assert.equal(enabledIn(settings, 'a@m'), true);
    assert.equal(enabledIn(settings, 'b@m'), false);
    assert.equal(enabledIn(settings, 'c@m'), false);
    assert.equal(enabledIn('{}', 'a@m'), false);
    assert.equal(enabledIn('[]', 'a@m'), false);
  });
});

describe('stageFindings', () => {
  const identities: Readonly<Record<string, string>> = { '/pane': `${SUCCESSOR_LINE}\n`, '/ui': 'export const SUCCESSOR: string | null = null\n' };
  const identity = (install: Install): string | null => identities[install.installPath] ?? null;
  const state = {
    installed: installed({
      'teamrig-pane@teamrig-pane': [{ version: '3.1.0', installPath: '/pane' }],
      'teamrig-ui@teamrig-pane': [{ version: '3.1.0', installPath: '/ui' }],
      'other@teamrig-pane': [{ version: '1.0.0', installPath: '/gone' }],
    }),
    settings: JSON.stringify({ enabledPlugins: { 'teamrig-pane@teamrig-pane': true, 'teamrig-ui@teamrig-pane': true } }),
    identity,
  };

  it('finds nothing when every install is as expected', () => {
    assert.deepEqual(stageFindings(state, [
      { key: 'teamrig-pane@teamrig-pane', version: '3.1.0', identityLine: SUCCESSOR_LINE },
      { key: 'teamrig-ui@teamrig-pane', version: '3.1.0' },
    ]), []);
  });

  it('names a missing install with what is installed, or none', () => {
    assert.deepEqual(stageFindings(state, [{ key: 'x@m', version: '1.0.0' }]), [
      'x@m is not installed (installed: teamrig-pane@teamrig-pane, teamrig-ui@teamrig-pane, other@teamrig-pane)',
    ]);
    assert.deepEqual(stageFindings({ ...state, installed: '{}' }, [{ key: 'x@m', version: '1.0.0' }]), ['x@m is not installed (installed: none)']);
  });

  it('names a wrong version, a disabled install and a missing or unreadable identity line', () => {
    assert.deepEqual(stageFindings(state, [
      { key: 'teamrig-ui@teamrig-pane', version: '0.0.0', identityLine: SUCCESSOR_LINE },
      { key: 'other@teamrig-pane', version: '1.0.0', identityLine: SUCCESSOR_LINE },
    ]), [
      'teamrig-ui@teamrig-pane is at 3.1.0, not 0.0.0',
      `teamrig-ui@teamrig-pane's hooks/identity.ts does not hold ${SUCCESSOR_LINE}`,
      'other@teamrig-pane is not enabled in the user settings',
      `other@teamrig-pane's hooks/identity.ts does not hold ${SUCCESSOR_LINE}`,
    ]);
  });
});
