// The old-name copy stands down for its successor (T2780). The plugin was renamed teamrig-pane -> teamrig-ui, and the
// marketplace keeps a teamrig-pane copy so old installs still run; a person who installs teamrig-ui beside it would
// get two docks. So the copy, whose identity names a SUCCESSOR, checks at session start whether that successor is
// loaded and, if so, only toasts this line and does nothing else. The engine hands a hook no plugin list, so "loaded"
// is read as Claude Code writes it: the successor has a `<name>@<marketplace>` key in the installed plugin list, and
// the settings' enabledPlugins say true for that key (user settings, then the project's, then its local ones; the
// later wins). Any file that is missing, unreadable or not JSON counts as saying nothing: on doubt the pane stays,
// since two docks are a nuisance while none is a lost pane. Reads files only.
import { claudeConfigFolder, pluginListPath, type CliEnv, type CliFiles } from './teamrig-cli'
import { slashed } from './source'

/** Where the plugin list and the settings are: Claude Code's config folder variables and the session's folder. */
export type SuccessorEnv = Pick<CliEnv, 'configDir' | 'home'> & { readonly cwd: string }

type JsonRecord = Readonly<Record<string, unknown>>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The file's JSON object, or null when it is missing, unreadable or not an object. */
async function readObject(files: CliFiles, path: string): Promise<JsonRecord | null> {
  try {
    if (!(await files.exists(path))) return null
    const parsed: unknown = JSON.parse(await files.read(path))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** The plugin list's keys for `name`, one per marketplace it is installed from. */
export function installedKeys(list: JsonRecord, name: string): string[] {
  const plugins = list['plugins']
  if (!isRecord(plugins)) return []
  return Object.keys(plugins).filter(key => key.startsWith(`${name}@`))
}

/** The settings files that can enable a plugin, the one that wins last; the user's only when its folder is known. */
export function settingsPaths(env: SuccessorEnv): string[] {
  const user = claudeConfigFolder(env)
  const project = `${slashed(env.cwd)}/.claude`
  return [...(user === null ? [] : [`${user}/settings.json`]), `${project}/settings.json`, `${project}/settings.local.json`]
}

/** Whether `key` ends enabled: the last of the settings that names it in enabledPlugins says true. */
export function isEnabled(settings: readonly JsonRecord[], key: string): boolean {
  let enabled = false
  for (const document of settings) {
    const plugins = document['enabledPlugins']
    if (!isRecord(plugins)) continue
    const value = plugins[key]
    if (typeof value === 'boolean') enabled = value
  }
  return enabled
}

/** The toast line telling the person the old name stands down for `successor`, and how to remove it. */
export function standDownLine(successor: string, plugin: string): string {
  return `${successor} is installed; ${plugin} stands down: run claude plugin uninstall ${plugin}`
}

/**
 * The stand-down line when `successor` is installed and enabled, else null: also null with no successor (the plugin
 * under its own name) or nothing to read. Never rejects.
 */
export async function standDown(successor: string | null, plugin: string, files: CliFiles, env: SuccessorEnv): Promise<string | null> {
  if (successor === null) return null
  const listPath = pluginListPath(env)
  const list = listPath === null ? null : await readObject(files, listPath)
  const keys = list === null ? [] : installedKeys(list, successor)
  if (keys.length === 0) return null
  const settings: JsonRecord[] = []
  for (const path of settingsPaths(env)) {
    const document = await readObject(files, path)
    if (document !== null) settings.push(document)
  }
  return keys.some(key => isEnabled(settings, key)) ? standDownLine(successor, plugin) : null
}
