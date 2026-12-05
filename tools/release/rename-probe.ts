/**
 * The rename probe's rules (T2780): what an install made before the rename must still do once the marketplace lists
 * both names. Claude Code keeps an existing install's marketplace under the name it had when added, so the old install
 * is `teamrig-pane@teamrig-pane` for good, and a person who installs the new name there gets `teamrig-ui@teamrig-pane`.
 * The catalog itself stays named teamrig-pane, so a fresh add is keyed the same; one added while main's catalog was
 * named teamrig-ui (12-05) stays keyed teamrig-ui and must keep updating.
 * rename-probe-cli.ts drives a real `claude` through those steps in throwaway config folders and checks each stage
 * here: the old install updates onto the copy, the copy names its successor, and both end installed and enabled, the
 * state the copy's stand-down (plugins/teamrig-ui/hooks/successor.ts) reads.
 */
import { isRecord, recordField, stringField, type JsonRecord } from '../lib/guards.ts';
import { NEW_NAME, OLD_NAME } from './old-name.ts';

/** The version the probe gives the old install, below any release, so the update has a newer one to take. */
export const OLD_VERSION = '0.0.0';

/** The line the copy's identity.ts holds once old-name.ts has written its successor in. */
export const SUCCESSOR_LINE = `export const SUCCESSOR: string | null = '${NEW_NAME}'`;

/** The folder name a marketplace entry's source points at: a `./plugins/<name>` path or a git source's `path`. */
function sourceFolder(entry: JsonRecord): string | undefined {
  const source = entry['source'];
  const path = typeof source === 'string' ? source : isRecord(source) ? stringField(source, 'path') : undefined;
  return path?.replace(/\/+$/, '').split('/').pop();
}

/**
 * The repo's marketplace as a folder marketplace serves it: each plugin's source becomes its folder here, so an install
 * reads the files of this checkout instead of the release branch on GitHub. Names and everything else stay.
 */
export function localCatalog(text: string): string {
  const catalog: unknown = JSON.parse(text);
  const list: unknown = isRecord(catalog) ? catalog['plugins'] : undefined;
  if (!isRecord(catalog) || !Array.isArray(list)) {
    throw new Error('the marketplace has no "plugins" list');
  }
  const entries: readonly unknown[] = list;
  const plugins = entries.filter(isRecord).map((entry) => {
    const folder = sourceFolder(entry);
    if (folder === undefined) {
      throw new Error(`marketplace entry ${stringField(entry, 'name') ?? '(unnamed)'} names no source folder`);
    }
    return { ...entry, source: `./plugins/${folder}` };
  });
  return `${JSON.stringify({ ...catalog, plugins }, null, 2)}\n`;
}

/** The marketplace as it was before the rename: named after the plugin, listing it alone. */
export function oldCatalog(text: string): string {
  const catalog: unknown = JSON.parse(text);
  if (!isRecord(catalog)) {
    throw new Error('the marketplace is not a JSON object');
  }
  const plugins = [{ name: OLD_NAME, source: `./plugins/${OLD_NAME}` }];
  return `${JSON.stringify({ ...catalog, name: OLD_NAME, plugins }, null, 2)}\n`;
}

/** The catalog under the marketplace name `name`, the rest as it was. */
export function catalogNamed(text: string, name: string): string {
  const catalog: unknown = JSON.parse(text);
  if (!isRecord(catalog)) {
    throw new Error('the marketplace is not a JSON object');
  }
  return `${JSON.stringify({ ...catalog, name }, null, 2)}\n`;
}

/** A plugin.json with its version set to `version`. */
export function withVersion(text: string, version: string): string {
  const manifest: unknown = JSON.parse(text);
  if (!isRecord(manifest)) {
    throw new Error('plugin.json is not a JSON object');
  }
  return `${JSON.stringify({ ...manifest, version }, null, 2)}\n`;
}

/** The version plugin.json gives, or a failure naming the file. */
export function versionOf(text: string): string {
  const manifest: unknown = JSON.parse(text);
  const version = isRecord(manifest) ? stringField(manifest, 'version') : undefined;
  if (version === undefined) {
    throw new Error('plugin.json gives no "version"');
  }
  return version;
}

/** An install as Claude Code lists it: its key, version and the folder it was copied to. */
export interface Install {
  readonly key: string;
  readonly version: string;
  readonly installPath: string;
}

/** The installs in Claude Code's plugin list (installed_plugins.json), one per key, the newest record of each. */
export function installsOf(text: string): Install[] {
  const list: unknown = JSON.parse(text);
  const plugins = isRecord(list) ? recordField(list, 'plugins') : undefined;
  if (plugins === undefined) {
    return [];
  }
  return Object.entries(plugins).flatMap(([key, records]) => {
    const newest: unknown = Array.isArray(records) ? records.at(-1) : undefined;
    if (!isRecord(newest)) {
      return [];
    }
    const version = stringField(newest, 'version');
    const installPath = stringField(newest, 'installPath');
    return version === undefined || installPath === undefined ? [] : [{ key, version, installPath }];
  });
}

/** Whether the settings' enabledPlugins say true for `key`. */
export function enabledIn(settingsText: string, key: string): boolean {
  const settings: unknown = JSON.parse(settingsText);
  const enabled = isRecord(settings) ? recordField(settings, 'enabledPlugins') : undefined;
  return enabled?.[key] === true;
}

/** What a stage expects of one install: its key, version and, when given, a line its identity.ts must hold. */
export interface Expected {
  readonly key: string;
  readonly version: string;
  readonly identityLine?: string;
}

/** What the probe read after a stage: the plugin list, the user settings, and each install's identity.ts by key. */
export interface StageState {
  readonly installed: string;
  readonly settings: string;
  readonly identity: (install: Install) => string | null;
}

/** Why a stage's installs are not what it expects, one line each; empty when they are. */
export function stageFindings(state: StageState, expected: readonly Expected[]): string[] {
  const installs = installsOf(state.installed);
  return expected.flatMap((want) => {
    const install = installs.find((candidate) => candidate.key === want.key);
    if (install === undefined) {
      return [`${want.key} is not installed (installed: ${installs.map((each) => each.key).join(', ') || 'none'})`];
    }
    const findings: string[] = [];
    if (install.version !== want.version) {
      findings.push(`${want.key} is at ${install.version}, not ${want.version}`);
    }
    if (!enabledIn(state.settings, want.key)) {
      findings.push(`${want.key} is not enabled in the user settings`);
    }
    if (want.identityLine !== undefined && !(state.identity(install) ?? '').includes(want.identityLine)) {
      findings.push(`${want.key}'s hooks/identity.ts does not hold ${want.identityLine}`);
    }
    return findings;
  });
}
