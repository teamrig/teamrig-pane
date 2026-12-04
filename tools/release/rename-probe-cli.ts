import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { EXIT_CLEAN, EXIT_FINDINGS } from '../lib/exit.ts';
import { runMain } from '../lib/run-main.ts';
import { NEW_NAME, OLD_NAME } from './old-name.ts';
import { localCatalog, oldCatalog, OLD_VERSION, stageFindings, SUCCESSOR_LINE, versionOf, withVersion, type Expected, type StageState } from './rename-probe.ts';

/** The marketplace catalog, from the repo root. */
const CATALOG = '.claude-plugin/marketplace.json';

/** One step of the probe: how it readies the marketplace, the Claude Code commands it runs, the installs it expects. */
interface Stage {
  readonly name: string;
  readonly before: () => void;
  readonly commands: readonly (readonly string[])[];
  readonly expected: readonly Expected[];
}

/**
 * Proves the rename (T2780) on a real Claude Code: in a throwaway config folder and home, a folder marketplace serves
 * the plugin as it was before the rename, which is installed; then the marketplace becomes this checkout's (both names,
 * the old one a copy) and the old install updates onto the copy; then the new name is installed beside it. Each stage's
 * installs are checked by rename-probe.ts. Run from the repo root; the Claude Code command follows `--` (default
 * `claude`), and `--keep` leaves the scratch folder for a look. Exits 1 at the first stage that fails.
 */
async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ options: { keep: { type: 'boolean', default: false } }, strict: true, allowPositionals: true });
  const [program = 'claude', ...lead] = positionals;
  const root = realpathSync(process.cwd());
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), 'teamrig-rename-probe-'));
  const config = join(scratch, 'config');
  const home = join(scratch, 'home');
  const market = join(scratch, 'market');
  mkdirSync(config);
  mkdirSync(home);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: config, HOME: home, USERPROFILE: home };
  const catalogText = readFileSync(join(root, CATALOG), 'utf8');
  const pluginJson = (name: string): string => join(root, 'plugins', name, '.claude-plugin', 'plugin.json');

  /** Runs one Claude Code command; null when it succeeds, else why it failed. */
  function claude(args: readonly string[]): string | null {
    const result = spawnSync(program, [...lead, ...args], { cwd: scratch, env, encoding: 'utf8' });
    if (result.error !== undefined) {
      return `claude ${args.join(' ')} did not start: ${result.error.message}`;
    }
    return result.status === 0 ? null : `claude ${args.join(' ')} exited ${String(result.status)}: ${(result.stderr || result.stdout).trim()}`;
  }

  /** Makes the scratch marketplace serve `plugins` under `catalog`, replacing what it served. */
  function serve(catalog: string, plugins: readonly string[]): void {
    rmSync(market, { recursive: true, force: true });
    mkdirSync(join(market, '.claude-plugin'), { recursive: true });
    writeFileSync(join(market, CATALOG), catalog);
    for (const name of plugins) {
      cpSync(join(root, 'plugins', name), join(market, 'plugins', name), { recursive: true, filter: (path) => !/[\\/]node_modules$/.test(path) });
    }
  }

  const readOr = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8') : '{}');
  const state: StageState = {
    get installed() {
      return readOr(join(config, 'plugins', 'installed_plugins.json'));
    },
    get settings() {
      return readOr(join(config, 'settings.json'));
    },
    identity: (install) => {
      const path = join(install.installPath, 'hooks', 'identity.ts');
      return existsSync(path) ? readFileSync(path, 'utf8') : null;
    },
  };

  /** Readies the marketplace, runs a stage's commands up to the first that fails, then checks its installs. */
  function stage({ name, before, commands, expected }: Stage): boolean {
    before();
    let failed: string | null = null;
    for (const args of commands) {
      failed = claude(args);
      if (failed !== null) break;
    }
    const findings = failed === null ? stageFindings(state, expected) : [failed];
    console.log(`rename probe: ${name}: ${findings.length === 0 ? 'ok' : 'FAILED'}`);
    findings.forEach((finding) => console.log(`  ${finding}`));
    return findings.length === 0;
  }

  const oldKey = `${OLD_NAME}@${OLD_NAME}`;
  const newKey = `${NEW_NAME}@${OLD_NAME}`;
  const copyVersion = versionOf(readFileSync(pluginJson(OLD_NAME), 'utf8'));
  const newVersion = versionOf(readFileSync(pluginJson(NEW_NAME), 'utf8'));
  const stages: readonly Stage[] = [
    {
      name: 'an install made before the rename',
      before: () => {
        serve(oldCatalog(catalogText), [OLD_NAME]);
        writeFileSync(join(market, 'plugins', OLD_NAME, '.claude-plugin', 'plugin.json'), withVersion(readFileSync(pluginJson(OLD_NAME), 'utf8'), OLD_VERSION));
      },
      commands: [['plugin', 'marketplace', 'add', market], ['plugin', 'install', oldKey]],
      expected: [{ key: oldKey, version: OLD_VERSION }],
    },
    {
      name: 'it updates onto the copy, which names its successor',
      before: () => serve(localCatalog(catalogText), [NEW_NAME, OLD_NAME]),
      commands: [['plugin', 'marketplace', 'update', OLD_NAME], ['plugin', 'update', oldKey]],
      expected: [{ key: oldKey, version: copyVersion, identityLine: SUCCESSOR_LINE }],
    },
    {
      name: 'the new name installs beside it, both enabled',
      before: () => undefined,
      commands: [['plugin', 'install', newKey]],
      expected: [{ key: oldKey, version: copyVersion }, { key: newKey, version: newVersion }],
    },
  ];
  try {
    // every() stops at the first stage that fails: the later ones build on it.
    return stages.every((each) => stage(each)) ? EXIT_CLEAN : EXIT_FINDINGS;
  } finally {
    if (values.keep) {
      console.log(`rename probe: kept ${scratch}`);
    } else {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
}

process.exitCode = await runMain('rename-probe', main, (line) => console.error(line));
