/**
 * A stand-in for Claude Code's `plugin` commands, run as its own program by the rename probe's tests
 * (tools/release/rename-probe-cli.test.ts). It keeps the state a real one keeps under CLAUDE_CONFIG_DIR, in the same
 * files and shapes the probe reads, and only the behaviour the probe leans on:
 * - `plugin marketplace add <dir>` records the catalog's name with its folder; a name once known keeps its folder.
 * - `plugin marketplace update <name>` succeeds for a known name: a folder marketplace is read live.
 * - `plugin install|update <plugin>@<market>` reads the catalog now, copies the plugin's `./plugins/<folder>` into the
 *   cache under its version, lists it in installed_plugins.json and enables it in settings.json; exit 1 when the
 *   catalog does not list the plugin.
 * Anything else exits 2.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, recordField, stringField, type JsonRecord } from './guards.ts';

const config = process.env['CLAUDE_CONFIG_DIR'];

/** A JSON object file under the config folder, or an empty object when it is missing. */
function readJson(path: string): JsonRecord {
  if (!existsSync(path)) {
    return {};
  }
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return isRecord(parsed) ? parsed : {};
}

function writeJson(path: string, value: JsonRecord): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** Exits with `status` after printing `message` to stderr. */
function fail(status: number, message: string): never {
  console.error(message);
  process.exit(status);
}

function run(root: string, args: readonly string[]): void {
  const known = join(root, 'plugins', 'known_marketplaces.json');
  const [group, verb, target, sub] = args;
  if (group !== 'plugin') {
    fail(2, `unknown command: ${args.join(' ')}`);
  }
  if (verb === 'marketplace' && target === 'add' && sub !== undefined) {
    const catalog = readJson(join(sub, '.claude-plugin', 'marketplace.json'));
    const name = stringField(catalog, 'name') ?? fail(1, `no marketplace at ${sub}`);
    const markets = readJson(known);
    if (recordField(markets, name) === undefined) {
      writeJson(known, { ...markets, [name]: { installLocation: sub } });
    }
    return;
  }
  if (verb === 'marketplace' && target === 'update' && sub !== undefined) {
    if (recordField(readJson(known), sub) === undefined) {
      fail(1, `Marketplace ${sub} not found`);
    }
    return;
  }
  if ((verb === 'install' || verb === 'update') && target !== undefined) {
    install(root, known, target);
    return;
  }
  fail(2, `unknown command: ${args.join(' ')}`);
}

/** Installs or updates `key` (`<plugin>@<market>`) from the marketplace's catalog as it is now. */
function install(root: string, known: string, key: string): void {
  const [plugin = '', market = ''] = key.split('@');
  const entry = recordField(readJson(known), market);
  const dir = entry === undefined ? undefined : stringField(entry, 'installLocation');
  if (dir === undefined) {
    fail(1, `Marketplace ${market} not found`);
  }
  const listed: unknown = readJson(join(dir, '.claude-plugin', 'marketplace.json'))['plugins'];
  const plugins: readonly unknown[] = Array.isArray(listed) ? listed : [];
  const found = plugins.filter(isRecord).find((each) => stringField(each, 'name') === plugin);
  const source = found === undefined ? undefined : stringField(found, 'source');
  if (source === undefined) {
    fail(1, `Plugin ${plugin} not found in marketplace ${market}`);
  }
  const folder = join(dir, ...source.split('/'));
  const version = stringField(readJson(join(folder, '.claude-plugin', 'plugin.json')), 'version') ?? 'unknown';
  const installPath = join(root, 'plugins', 'cache', market, plugin, version);
  cpSync(folder, installPath, { recursive: true });
  const listPath = join(root, 'plugins', 'installed_plugins.json');
  const installedNow = recordField(readJson(listPath), 'plugins') ?? {};
  writeJson(listPath, { version: 2, plugins: { ...installedNow, [key]: [{ scope: 'user', installPath, version }] } });
  const settingsPath = join(root, 'settings.json');
  const settings = readJson(settingsPath);
  writeJson(settingsPath, { ...settings, enabledPlugins: { ...(recordField(settings, 'enabledPlugins') ?? {}), [key]: true } });
}

if (config === undefined) {
  fail(2, 'CLAUDE_CONFIG_DIR is not set');
}
run(config, process.argv.slice(2));
