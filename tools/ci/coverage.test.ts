import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  coverageFindings,
  coverageRun,
  coverageTotals,
  parseLcov,
  parsePolicy,
  parseTapSummary,
  PANE_KIT_IMPORT,
  percent,
  pluginTests,
  POLICY_FILE,
  sourceFiles,
  strayTests,
  suiteArgs,
  suiteEnv,
  type CoveragePolicy,
  type CoverageRun,
  type FileCoverage,
  type TestSummary,
} from './coverage.ts';

const POLICY_JSON = {
  total: { lines: 90, branches: 80, functions: 90 },
  perFile: { lines: 80, branches: 70, functions: 80 },
  testSupport: ['tools/testing/', 'tools/lib/fake-git.ts'],
};

function policyOf(value: unknown): CoveragePolicy {
  const parsed = parsePolicy(value);
  if (parsed.kind === 'invalid') {
    assert.fail(parsed.problem);
  }
  return parsed.policy;
}

function problemOf(value: unknown): string {
  const parsed = parsePolicy(value);
  if (parsed.kind === 'ok') {
    assert.fail('the policy was accepted');
  }
  return parsed.problem;
}

const POLICY = policyOf(POLICY_JSON);

const PLUGIN_POLICY = policyOf({
  ...POLICY_JSON,
  testSupport: [...POLICY_JSON.testSupport, 'plugins/teamrig-ui/tests/'],
  vendored: { 'plugins/teamrig-ui/hooks/core/': 'copied from teamrig, which measures it' },
  engineTests: { 'plugins/teamrig-ui/tests/pane.test.ts': 'mounts the pane' },
});

function file(path: string, lines: number, branches = 100, functions = 100): FileCoverage {
  return { path, lines: { found: 100, hit: lines }, branches: { found: 100, hit: branches }, functions: { found: 100, hit: functions } };
}

const PASSED: TestSummary = { tests: 3, fail: 0, cancelled: 0, skipped: 0, todo: 0, notOk: [] };

/** A run of the listed files; by default every test passed and the runner exited 0. */
function run(report: readonly FileCoverage[], listing: readonly string[], outcome: Partial<Pick<CoverageRun, 'summary' | 'status'>> = {}): CoverageRun {
  return { report, listing, summary: PASSED, status: 0, ...outcome };
}

describe('parsePolicy', () => {
  it('reads floors, test support, type-only, unmeasured and vendored files, engine tests and exceptions', () => {
    const policy = policyOf({
      ...POLICY_JSON,
      $comment: 'notes',
      typeOnly: { 'tools/types.ts': 'interfaces only' },
      unmeasured: { 'plugins/teamrig-ui/hooks/register.tsx': 'the engine’s entry' },
      vendored: { 'plugins/teamrig-ui/hooks/core/': 'measured upstream' },
      engineTests: { 'plugins/teamrig-ui/tests/pane.test.ts': 'mounts the pane' },
      exceptions: { 'tools/io.ts': { lines: 60, reason: 'the OS error paths need a real disk failure' } },
    });
    assert.deepEqual(policy.total, POLICY_JSON.total);
    assert.deepEqual(policy.perFile, POLICY_JSON.perFile);
    assert.deepEqual(policy.testSupport, POLICY_JSON.testSupport);
    assert.equal(policy.typeOnly.get('tools/types.ts'), 'interfaces only');
    assert.equal(policy.unmeasured.get('plugins/teamrig-ui/hooks/register.tsx'), 'the engine’s entry');
    assert.equal(policy.vendored.get('plugins/teamrig-ui/hooks/core/'), 'measured upstream');
    assert.equal(policy.engineTests.get('plugins/teamrig-ui/tests/pane.test.ts'), 'mounts the pane');
    assert.deepEqual(policy.exceptions.get('tools/io.ts'), { floors: { lines: 60 }, reason: 'the OS error paths need a real disk failure' });
  });

  it('defaults the optional lists to empty', () => {
    const policy = policyOf({ total: POLICY_JSON.total, perFile: POLICY_JSON.perFile });
    assert.deepEqual(policy.testSupport, []);
    assert.equal(policy.typeOnly.size, 0);
    assert.equal(policy.unmeasured.size, 0);
    assert.equal(policy.vendored.size, 0);
    assert.equal(policy.engineTests.size, 0);
    assert.equal(policy.exceptions.size, 0);
  });

  it('refuses a policy that is not an object, or has an unknown key', () => {
    assert.match(problemOf([]), /must be a JSON object/);
    assert.match(problemOf({ ...POLICY_JSON, perfile: {} }), /unknown key "perfile"/);
  });

  it('refuses floors that are missing, unknown or out of range', () => {
    assert.match(problemOf({ perFile: POLICY_JSON.perFile }), /total must be an object of floors/);
    assert.match(problemOf({ ...POLICY_JSON, total: { lines: 90, branches: 80 } }), /total needs lines, branches, functions/);
    assert.match(problemOf({ ...POLICY_JSON, perFile: { ...POLICY_JSON.perFile, statements: 50 } }), /perFile\.statements is not one of/);
    assert.match(problemOf({ ...POLICY_JSON, perFile: { ...POLICY_JSON.perFile, lines: 101 } }), /perFile\.lines must be a percentage/);
    assert.match(problemOf({ ...POLICY_JSON, total: { ...POLICY_JSON.total, branches: '80' } }), /total\.branches must be a percentage/);
  });

  it('refuses a test support list that is not a list of paths', () => {
    assert.match(problemOf({ ...POLICY_JSON, testSupport: 'tools/testing/' }), /testSupport must be a list/);
    assert.match(problemOf({ ...POLICY_JSON, testSupport: [''] }), /testSupport must be a list/);
  });

  it('refuses a type-only, unmeasured, vendored or engine-test entry with no reason', () => {
    for (const name of ['typeOnly', 'unmeasured', 'vendored', 'engineTests']) {
      assert.match(problemOf({ ...POLICY_JSON, [name]: ['tools/types.ts'] }), new RegExp(`${name} must be an object keyed by file path`));
      assert.match(problemOf({ ...POLICY_JSON, [name]: { 'tools/types.ts': ' ' } }), new RegExp(`${name}\\["tools/types\\.ts"\\] needs a reason`));
    }
  });

  it('refuses an exception with no reason, no floor or a floor that does not lower anything', () => {
    assert.match(problemOf({ ...POLICY_JSON, exceptions: [] }), /exceptions must be an object/);
    assert.match(problemOf({ ...POLICY_JSON, exceptions: { 'tools/a.ts': { lines: 50 } } }), /exceptions\["tools\/a\.ts"\] needs a "reason"/);
    assert.match(problemOf({ ...POLICY_JSON, exceptions: { 'tools/a.ts': 'slow' } }), /needs a "reason"/);
    assert.match(problemOf({ ...POLICY_JSON, exceptions: { 'tools/a.ts': { reason: 'slow' } } }), /lowers no floor/);
    assert.match(problemOf({ ...POLICY_JSON, exceptions: { 'tools/a.ts': { lines: 80, reason: 'slow' } } }), /lines must be below the per-file floor of 80/);
    assert.match(problemOf({ ...POLICY_JSON, exceptions: { 'tools/a.ts': { lines: 'low', reason: 'slow' } } }), /lines must be a percentage/);
  });
});

describe('sourceFiles and strayTests', () => {
  const listing = [
    'tools/a.ts',
    'tools/a.test.ts',
    'tools/a.spec.ts',
    'tools/testing/fake.ts',
    'tools/lib/fake-git.ts',
    'tools/lib/git.ts',
    'tools/ci/coverage.json',
    'plugins/teamrig/dist/a.js',
    'docs/sample.ts',
  ];

  it('keeps the TypeScript sources under tools/, minus tests (any test name) and test support', () => {
    assert.deepEqual(sourceFiles(listing, POLICY), ['tools/a.ts', 'tools/lib/git.ts']);
  });

  it('reports test files that `npm test` would never run', () => {
    const stray = strayTests(['tools/a.test.ts', 'tools/b.spec.ts', 'test/c.test.ts', 'tools/d.test.js', 'tools/e.ts'], POLICY);
    assert.deepEqual(
      stray.map((line) => line.split(':')[0]),
      ['tools/b.spec.ts', 'test/c.test.ts', 'tools/d.test.js'],
    );
    assert.match(stray[0] ?? '', /name a test <name>\.test\.ts under tools\/ or plugins\/teamrig-ui\//);
  });

  it('keeps the plugin’s .ts and .tsx sources, minus type declarations, its tests and vendored code', () => {
    const plugin = [
      'plugins/teamrig-ui/hooks/a.ts',
      'plugins/teamrig-ui/hooks/register.tsx',
      'plugins/teamrig-ui/hooks/core/read.ts',
      'plugins/teamrig-ui/typecheck/engine.d.ts',
      'plugins/teamrig-ui/tests/a.test.ts',
      'plugins/teamrig-ui/tests/fixtures.ts',
      'plugins/teamrig-ui/README.md',
      'tools/b.tsx',
    ];
    assert.deepEqual(sourceFiles(plugin, PLUGIN_POLICY), ['plugins/teamrig-ui/hooks/a.ts', 'plugins/teamrig-ui/hooks/register.tsx']);
  });

  it('reports a plugin test no run runs: a spec name, or JSX node cannot run that is not left to the engine', () => {
    const tests = ['plugins/teamrig-ui/tests/a.test.ts', 'plugins/teamrig-ui/tests/b.test.tsx', 'plugins/teamrig-ui/tests/c.spec.ts', 'plugins/teamrig-ui/tests/pane.test.ts'];
    assert.deepEqual(strayTests(tests, PLUGIN_POLICY), [
      'plugins/teamrig-ui/tests/b.test.tsx: node cannot run JSX, so the coverage run never runs it; write it as <name>.test.ts, or list it under engineTests with the reason',
      'plugins/teamrig-ui/tests/c.spec.ts: the plugin test runner never runs it; name it <name>.test.ts',
    ]);
    const engineJsx = policyOf({ ...POLICY_JSON, engineTests: { 'plugins/teamrig-ui/tests/b.test.tsx': 'mounts the pane' } });
    assert.deepEqual(strayTests(['plugins/teamrig-ui/tests/b.test.tsx'], engineJsx), []);
  });
});

describe('pluginTests', () => {
  it('runs every plugin test under node but those only the engine can run', () => {
    const listing = [
      'tools/a.test.ts',
      'plugins/teamrig-ui/tests/a.test.ts',
      'plugins/teamrig-ui/tests/pane.test.ts',
      'plugins/teamrig-ui/tests/b.test.tsx',
      'plugins/teamrig-ui/tests/fixtures.ts',
    ];
    assert.deepEqual(pluginTests(listing, PLUGIN_POLICY), ['plugins/teamrig-ui/tests/a.test.ts']);
  });
});

describe('suiteArgs', () => {
  it('loads the pane kit, measures tools and the plugin, excludes tests, test support and vendored code, and writes lcov and TAP', () => {
    const listing = ['tools/a.test.ts', 'plugins/teamrig-ui/tests/a.test.ts', 'plugins/teamrig-ui/tests/pane.test.ts'];
    const args = suiteArgs(PLUGIN_POLICY, listing, 'out.lcov', 'out.tap');
    assert.deepEqual(args.slice(0, 3), [`--import=${PANE_KIT_IMPORT}`, '--test', '--experimental-test-coverage']);
    assert.match(PANE_KIT_IMPORT, /^file:\/\/.*\/tools\/pane-kit\/register\.ts$/);
    for (const arg of [
      '--test-coverage-include=tools/**',
      '--test-coverage-include=plugins/teamrig-ui/**',
      '--test-coverage-exclude=**/*.test.ts',
      '--test-coverage-exclude=tools/testing/**',
      '--test-coverage-exclude=tools/lib/fake-git.ts',
      '--test-coverage-exclude=plugins/teamrig-ui/tests/**',
      '--test-coverage-exclude=plugins/teamrig-ui/hooks/core/**',
      '--test-reporter-destination=out.lcov',
      '--test-reporter-destination=out.tap',
    ]) {
      assert.ok(args.includes(arg), arg);
    }
    assert.deepEqual(args.slice(-2), ['tools/**/*.test.ts', 'plugins/teamrig-ui/tests/a.test.ts']);
  });
});

describe('suiteEnv', () => {
  it('drops the parent test runner context and keeps the rest, coverage included', () => {
    assert.deepEqual(suiteEnv({ NODE_TEST_CONTEXT: 'child-v8', NODE_V8_COVERAGE: '/srv/work/cov', PATH: '/usr/bin' }), {
      NODE_V8_COVERAGE: '/srv/work/cov',
      PATH: '/usr/bin',
    });
  });
});

describe('parseLcov', () => {
  it('reads per-file totals and maps paths to repo paths', () => {
    const lcov = [
      'TN:',
      'SF:/srv/work/repo/tools/a.ts',
      'FN:1,double',
      'FNF:4',
      'FNH:3',
      'DA:1,1',
      'BRF:10',
      'BRH:9',
      'LF:20',
      'LH:19',
      'end_of_record',
      'SF:/srv/work/repo/tools/b.ts',
      'LF:5',
      'LH:5',
      'end_of_record',
      '',
    ].join('\r\n');
    const files = parseLcov(lcov, (absolute) => absolute.replace('/srv/work/repo/', ''));
    assert.deepEqual(files, [
      { path: 'tools/a.ts', lines: { found: 20, hit: 19 }, branches: { found: 10, hit: 9 }, functions: { found: 4, hit: 3 } },
      { path: 'tools/b.ts', lines: { found: 5, hit: 5 }, branches: { found: 0, hit: 0 }, functions: { found: 0, hit: 0 } },
    ]);
  });

  it('ignores records with no source file', () => {
    assert.deepEqual(parseLcov('LF:3\nend_of_record\n', (path) => path), []);
  });
});

describe('parseTapSummary', () => {
  it('reads the totals the run prints last', () => {
    const tap = ['TAP version 13', '# Subtest: a', 'ok 1 - a', '1..1', '# tests 12', '# suites 2', '# pass 9', '# fail 1', '# cancelled 0', '# skipped 1', '# todo 1', '# duration_ms 40'].join('\n');
    assert.deepEqual(parseTapSummary(tap), { tests: 12, fail: 1, cancelled: 0, skipped: 1, todo: 1, notOk: [] });
  });

  it('defaults absent counts to zero and returns nothing without a test count', () => {
    assert.deepEqual(parseTapSummary('# tests 2\n'), { tests: 2, fail: 0, cancelled: 0, skipped: 0, todo: 0, notOk: [] });
    assert.equal(parseTapSummary('TAP version 13\n'), undefined);
  });

  it("names each `not ok` line once at any depth, CRLF or not, and leaves a todo test's out", () => {
    const tap = [
      '# Subtest: outer',
      '    # Subtest: breaks',
      '    not ok 1 - breaks',
      '    # Subtest: later',
      '    not ok 2 - later # TODO not yet',
      '    # Subtest: a \\# in its name',
      '    not ok 3 - a \\# in its name',
      'not ok 1 - outer',
      '# Subtest: thrown while built',
      'not ok 2 - thrown while built\r',
      'not ok 3 - outer',
      '# tests 3',
      '# fail 2',
    ].join('\n');
    assert.deepEqual(parseTapSummary(tap)?.notOk, ['breaks', 'a \\# in its name', 'outer', 'thrown while built']);
  });
});

describe('coverageRun', () => {
  it('reads the reports the suite wrote, with repo paths', () => {
    const lcov = ['SF:/srv/repo/tools/a.ts', 'LF:4', 'LH:3', 'end_of_record', ''].join('\n');
    const run = coverageRun({ lcov, tap: '# tests 2\n', status: 0 }, ['tools/a.ts'], (absolute) => absolute.replace('/srv/repo/', ''));
    assert.deepEqual(run, {
      report: [{ path: 'tools/a.ts', lines: { found: 4, hit: 3 }, branches: { found: 0, hit: 0 }, functions: { found: 0, hit: 0 } }],
      listing: ['tools/a.ts'],
      summary: { tests: 2, fail: 0, cancelled: 0, skipped: 0, todo: 0, notOk: [] },
      status: 0,
    });
  });

  it('counts a report the suite never wrote as no coverage and no summary, which fails the gate', () => {
    const run = coverageRun({ lcov: undefined, tap: undefined, status: null }, ['tools/a.ts'], (absolute) => absolute);
    assert.deepEqual(run, { report: [], listing: ['tools/a.ts'], summary: undefined, status: null });
    assert.deepEqual(coverageFindings(run, POLICY), [
      'the test run wrote no TAP summary (exit status null); it crashed or found no test files',
      `tools/a.ts: no test loads it; add a test that imports or runs it (a file with only types goes under typeOnly in ${POLICY_FILE})`,
    ]);
  });
});

describe('percent', () => {
  it('counts a file with nothing to cover as fully covered', () => {
    assert.equal(percent({ found: 0, hit: 0 }), 100);
    assert.equal(percent({ found: 8, hit: 6 }), 75);
  });
});

describe('coverageFindings', () => {
  it('passes a clean run and prints its totals', () => {
    const passing = run([file('tools/a.ts', 100), file('tools/b.ts', 90)], ['tools/a.ts', 'tools/b.ts']);
    assert.deepEqual(coverageFindings(passing, POLICY), []);
    assert.equal(coverageTotals(passing, POLICY), '3 tests; tools/ 2 files: lines 95%, branches 100%, functions 100%');
  });

  it('holds each source folder to the total floors on its own, and prints each folder’s totals', () => {
    const report = [file('tools/a.ts', 100), file('tools/b.ts', 100), file('plugins/teamrig-ui/hooks/a.ts', 85, 100, 100)];
    const both = run(report, report.map((entry) => entry.path));
    assert.deepEqual(coverageFindings(both, POLICY), ['total plugins/teamrig-ui/: lines 85% < 90%']);
    assert.equal(
      coverageTotals(both, POLICY),
      '3 tests; tools/ 2 files: lines 100%, branches 100%, functions 100%; plugins/teamrig-ui/ 1 files: lines 85%, branches 100%, functions 100%',
    );
  });

  it('accepts an unmeasured file no test loads, and reports the entry once a test loads it or the file is gone', () => {
    const policy = policyOf({ ...POLICY_JSON, unmeasured: { 'plugins/teamrig-ui/hooks/register.tsx': 'the engine’s entry' } });
    const listing = ['tools/a.ts', 'plugins/teamrig-ui/hooks/register.tsx'];
    assert.deepEqual(coverageFindings(run([file('tools/a.ts', 100)], listing), policy), []);
    assert.deepEqual(coverageFindings(run([file('tools/a.ts', 100), file('plugins/teamrig-ui/hooks/register.tsx', 100)], listing), policy), [
      `plugins/teamrig-ui/hooks/register.tsx: a test loads it now, so it can be measured; remove it from unmeasured in ${POLICY_FILE}`,
    ]);
    assert.deepEqual(coverageFindings(run([file('tools/a.ts', 100)], ['tools/a.ts']), policy), [
      `plugins/teamrig-ui/hooks/register.tsx: is listed in ${POLICY_FILE} but is not a source file; remove it`,
    ]);
  });

  it('reports a vendored folder that holds no file and an engine test that is not a test file', () => {
    const listing = ['tools/a.ts', 'plugins/teamrig-ui/hooks/core/read.ts', 'plugins/teamrig-ui/tests/pane.test.ts'];
    assert.deepEqual(coverageFindings(run([file('tools/a.ts', 100)], listing), PLUGIN_POLICY), []);
    assert.deepEqual(coverageFindings(run([file('tools/a.ts', 100)], ['tools/a.ts']), PLUGIN_POLICY), [
      `plugins/teamrig-ui/hooks/core/: is listed as vendored in ${POLICY_FILE} but holds no file; remove it`,
      `plugins/teamrig-ui/tests/pane.test.ts: is listed under engineTests in ${POLICY_FILE} but is not a test file; remove it`,
    ]);
  });

  it('fails a source file that no test loads', () => {
    const findings = coverageFindings(run([file('tools/a.ts', 100)], ['tools/a.ts', 'tools/new.ts']), POLICY);
    assert.deepEqual(findings, [`tools/new.ts: no test loads it; add a test that imports or runs it (a file with only types goes under typeOnly in ${POLICY_FILE})`]);
  });

  it('fails one file under the per-file floors even when the total passes', () => {
    const report = [file('tools/a.ts', 100), file('tools/b.ts', 100), file('tools/c.ts', 100), file('tools/weak.ts', 79.9, 69, 70)];
    const findings = coverageFindings(run(report, report.map((entry) => entry.path)), POLICY);
    assert.deepEqual(findings, ['tools/weak.ts: lines 79.9% < 80%, branches 69% < 70%, functions 70% < 80%']);
  });

  it('fails a total under its floor even when every file passes', () => {
    const report = [file('tools/a.ts', 85, 75, 85), file('tools/b.ts', 85, 75, 85)];
    const findings = coverageFindings(run(report, ['tools/a.ts', 'tools/b.ts']), POLICY);
    assert.deepEqual(findings, ['total tools/: lines 85% < 90%, branches 75% < 80%, functions 85% < 90%']);
  });

  it('applies an exception, and reports it once the file no longer needs it', () => {
    const policy = policyOf({ ...POLICY_JSON, total: { lines: 0, branches: 0, functions: 0 }, exceptions: { 'tools/io.ts': { lines: 50, reason: 'disk failures' } } });
    assert.deepEqual(coverageFindings(run([file('tools/io.ts', 60)], ['tools/io.ts']), policy), []);
    assert.deepEqual(coverageFindings(run([file('tools/io.ts', 40)], ['tools/io.ts']), policy), ['tools/io.ts: lines 40% < 50%']);
    assert.deepEqual(coverageFindings(run([file('tools/io.ts', 95)], ['tools/io.ts']), policy), [
      `tools/io.ts: meets the per-file floors now; remove its exception from ${POLICY_FILE}`,
    ]);
  });

  it('accepts a type-only file no test loads, and reports the entry once a test loads it', () => {
    const policy = policyOf({ ...POLICY_JSON, typeOnly: { 'tools/types.ts': 'interfaces only' } });
    assert.deepEqual(coverageFindings(run([file('tools/a.ts', 100)], ['tools/a.ts', 'tools/types.ts']), policy), []);
    assert.deepEqual(coverageFindings(run([file('tools/a.ts', 100), file('tools/types.ts', 100)], ['tools/a.ts', 'tools/types.ts']), policy), [
      `tools/types.ts: a test loads it, so it is not type-only; remove it from typeOnly in ${POLICY_FILE}`,
    ]);
  });

  it('reports policy entries for files that do not exist', () => {
    const policy = policyOf({ ...POLICY_JSON, typeOnly: { 'tools/gone.ts': 'types' }, exceptions: { 'tools/old.ts': { lines: 10, reason: 'legacy' } } });
    assert.deepEqual(coverageFindings(run([file('tools/a.ts', 100)], ['tools/a.ts']), policy), [
      `tools/old.ts: is listed in ${POLICY_FILE} but is not a source file; remove it`,
      `tools/gone.ts: is listed in ${POLICY_FILE} but is not a source file; remove it`,
    ]);
  });

  it('ignores report entries outside the source files', () => {
    const report = [file('tools/a.ts', 100), file('tools/testing/fake.ts', 0), file('../outside.ts', 0)];
    assert.deepEqual(coverageFindings(run(report, ['tools/a.ts', 'tools/testing/fake.ts']), POLICY), []);
  });

  it('fails failing, cancelled, skipped and todo tests', () => {
    const report = [file('tools/a.ts', 100)];
    assert.deepEqual(coverageFindings(run(report, ['tools/a.ts'], { summary: { ...PASSED, fail: 2, cancelled: 1 }, status: 1 }), POLICY), ['2 failing and 1 cancelled test(s)']);
    assert.deepEqual(coverageFindings(run(report, ['tools/a.ts'], { summary: { ...PASSED, skipped: 1, todo: 2 } }), POLICY), [
      '1 skipped and 2 todo test(s): a test that does not run cannot catch a regression; fix it or delete it',
    ]);
  });

  it('fails a run that crashed, found no tests or exited non-zero with no failing test', () => {
    const report = [file('tools/a.ts', 100)];
    assert.deepEqual(coverageFindings(run(report, ['tools/a.ts'], { summary: undefined, status: null }), POLICY), [
      'the test run wrote no TAP summary (exit status null); it crashed or found no test files',
    ]);
    assert.deepEqual(coverageFindings(run(report, ['tools/a.ts'], { summary: { ...PASSED, tests: 0 } }), POLICY), ['the test run found no tests']);
    assert.deepEqual(coverageFindings(run(report, ['tools/a.ts'], { status: 1 }), POLICY), ['the test run exited with status 1 with no failing test']);
  });

  it('fails a suite that failed outside any test though the run counted no failure and exited 0', () => {
    const report = [file('tools/a.ts', 100)];
    assert.deepEqual(coverageFindings(run(report, ['tools/a.ts'], { summary: { ...PASSED, notOk: ['limits', 'keys'] } }), POLICY), [
      '2 suite(s) failed outside any test, which the run counted as no failure (the error is above): limits; keys',
    ]);
    // Counted failures say so first; their suites' `not ok` lines add no second finding.
    assert.deepEqual(coverageFindings(run(report, ['tools/a.ts'], { summary: { ...PASSED, fail: 1, notOk: ['breaks', 'outer'] }, status: 1 }), POLICY), [
      '1 failing and 0 cancelled test(s)',
    ]);
  });

  it('fails a test file `npm test` would never run', () => {
    const findings = coverageFindings(run([file('tools/a.ts', 100)], ['tools/a.ts', 'tools/a.spec.ts']), POLICY);
    assert.equal(findings.length, 1);
    assert.match(findings[0] ?? '', /^tools\/a\.spec\.ts: `npm test` never runs it/);
  });

  it('prints totals without a test count when the run wrote no summary', () => {
    assert.equal(coverageTotals(run([file('tools/a.ts', 100)], ['tools/a.ts'], { summary: undefined }), POLICY), 'tools/ 1 files: lines 100%, branches 100%, functions 100%');
    assert.equal(coverageTotals(run([], [], { summary: undefined }), POLICY), 'no files measured');
  });
});
