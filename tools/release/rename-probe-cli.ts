import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { EXIT_CLEAN, EXIT_FINDINGS } from '../lib/exit.ts';
import { runMain } from '../lib/run-main.ts';
import { NEW_NAME, OLD_NAME } from './old-name.ts';
import { catalogNamed, localCatalog, oldCatalog, OLD_VERSION, stageFindings, SUCCESSOR_LINE, versionOf, withVersion, type Expected, type StageState } from './rename-probe.ts';

/** The marketplace catalog, from the repo root. */
const CATALOG = '.claude-plugin/marketplace.json';

/**
 * One step of the probe: the Claude Code config folder it runs in, how it readies the marketplace, the Claude Code
 * commands it runs, the installs it expects.
 */
interface Stage {
  readonly name: string;
  readonly config: string;
  readonly before: () => void;
  readonly commands: readonly (readonly string[])[];
  readonly expected: readonly Expected[];
}

/**
 * Proves the rename (T2780) on a real Claude Code, in throwaway config folders and a throwaway home, one config folder
 * per kind of install. An old install: a folder marketplace serves the plugin as it was before the rename, which is
 * installed; then the marketplace becomes this checkout's (both names, the old one a copy) and the old install updates
 * onto the copy; then the new name is installed beside it. A window install: the marketplace added while main's catalog
 * was named teamrig-ui (12-05) keeps that key, and still updates once the catalog has its own name again. A fresh add
 * of this checkout's catalog installs the new name under the marketplace name the docs give. Each stage's installs are
 * checked by rename-probe.ts. Run from the repo root; the Claude Code command follows `--` (default `claude`), and
 * `--keep` leaves the scratch folder for a look. Exits 1 at the first stage that fails.
 */
async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ options: { keep: { type: 'boolean', default: false } }, strict: true, allowPositionals: true });
  const [program = 'claude', ...lead] = positionals;
  const root = realpathSync(process.cwd());
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), 'teamrig-rename-probe-'));
  const config = join(scratch, 'config');
  const windowConfig = join(scratch, 'config-window');
  const freshConfig = join(scratch, 'config-fresh');
  const home = join(scratch, 'home');
  const market = join(scratch, 'market');
  for (const folder of [config, windowConfig, freshConfig, home]) mkdirSync(folder);
  const catalogText = readFileSync(join(root, CATALOG), 'utf8');
  const pluginJson = (name: string): string => join(root, 'plugins', name, '.claude-plugin', 'plugin.json');

  /** Runs one Claude Code command against the config folder `configDir`; null when it succeeds, else why it failed. */
  function claude(args: readonly string[], configDir: string): string | null {
    const env = { ...process.env, CLAUDE_CONFIG_DIR: configDir, HOME: home, USERPROFILE: home };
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

  /** Gives the served copy of the old name a version below any release, so a later update has a newer one to take. */
  function ageCopy(): void {
    writeFileSync(join(market, 'plugins', OLD_NAME, '.claude-plugin', 'plugin.json'), withVersion(readFileSync(pluginJson(OLD_NAME), 'utf8'), OLD_VERSION));
  }

  const readOr = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8') : '{}');
  /** What Claude Code keeps in the config folder `configDir`, read when a stage checks it. */
  const stateOf = (configDir: string): StageState => ({
    installed: readOr(join(configDir, 'plugins', 'installed_plugins.json')),
    settings: readOr(join(configDir, 'settings.json')),
    identity: (install) => {
      const path = join(install.installPath, 'hooks', 'identity.ts');
      return existsSync(path) ? readFileSync(path, 'utf8') : null;
    },
  });

  /** Readies the marketplace, runs a stage's commands up to the first that fails, then checks its installs. */
  function stage({ name, config: configDir, before, commands, expected }: Stage): boolean {
    before();
    let failed: string | null = null;
    for (const args of commands) {
      failed = claude(args, configDir);
      if (failed !== null) break;
    }
    const findings = failed === null ? stageFindings(stateOf(configDir), expected) : [failed];
    console.log(`rename probe: ${name}: ${findings.length === 0 ? 'ok' : 'FAILED'}`);
    findings.forEach((finding) => console.log(`  ${finding}`));
    return findings.length === 0;
  }

  const oldKey = `${OLD_NAME}@${OLD_NAME}`;
  const newKey = `${NEW_NAME}@${OLD_NAME}`;
  const windowKey = `${OLD_NAME}@${NEW_NAME}`;
  const copyVersion = versionOf(readFileSync(pluginJson(OLD_NAME), 'utf8'));
  const newVersion = versionOf(readFileSync(pluginJson(NEW_NAME), 'utf8'));
  const both = [NEW_NAME, OLD_NAME];
  const stages: readonly Stage[] = [
    {
      name: 'an install made before the rename',
      config,
      before: () => {
        serve(oldCatalog(catalogText), [OLD_NAME]);
        ageCopy();
      },
      commands: [['plugin', 'marketplace', 'add', market], ['plugin', 'install', oldKey]],
      expected: [{ key: oldKey, version: OLD_VERSION }],
    },
    {
      name: 'it updates onto the copy, which names its successor',
      config,
      before: () => serve(localCatalog(catalogText), both),
      commands: [['plugin', 'marketplace', 'update', OLD_NAME], ['plugin', 'update', oldKey]],
      expected: [{ key: oldKey, version: copyVersion, identityLine: SUCCESSOR_LINE }],
    },
    {
      name: 'the new name installs beside it, both enabled',
      config,
      before: () => undefined,
      commands: [['plugin', 'install', newKey]],
      expected: [{ key: oldKey, version: copyVersion }, { key: newKey, version: newVersion }],
    },
    {
      name: `an install made while the catalog was named ${NEW_NAME}`,
      config: windowConfig,
      before: () => {
        serve(catalogNamed(localCatalog(catalogText), NEW_NAME), both);
        ageCopy();
      },
      commands: [['plugin', 'marketplace', 'add', market], ['plugin', 'install', windowKey]],
      expected: [{ key: windowKey, version: OLD_VERSION }],
    },
    {
      name: 'it keeps updating under that marketplace name',
      config: windowConfig,
      before: () => serve(localCatalog(catalogText), both),
      commands: [['plugin', 'marketplace', 'update', NEW_NAME], ['plugin', 'update', windowKey]],
      expected: [{ key: windowKey, version: copyVersion, identityLine: SUCCESSOR_LINE }],
    },
    {
      name: `a fresh add installs the new name as ${newKey}, as the docs give it`,
      config: freshConfig,
      before: () => serve(localCatalog(catalogText), both),
      commands: [['plugin', 'marketplace', 'add', market], ['plugin', 'install', newKey]],
      expected: [{ key: newKey, version: newVersion }],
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
