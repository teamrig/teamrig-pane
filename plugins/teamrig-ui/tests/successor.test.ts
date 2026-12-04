// The old-name copy stands down for its successor (hooks/successor.ts): only when the successor is in Claude Code's
// installed plugin list and the settings, the later one winning, enable it; on any doubt the pane stays.
import { describe, expect, test } from 'claude-code/testing'
import { installedKeys, isEnabled, settingsPaths, standDown, standDownLine } from '../hooks/successor'
import type { CliFiles } from '../hooks/teamrig-cli'

const HOME = 'D:\\profile'
const CWD = 'D:\\work\\app\\'
const LIST = 'D:/profile/.claude/plugins/installed_plugins.json'
const USER = 'D:/profile/.claude/settings.json'
const PROJECT = 'D:/work/app/.claude/settings.json'
const LOCAL = 'D:/work/app/.claude/settings.local.json'
const ENV = { configDir: undefined, home: HOME, cwd: CWD }
const KEY = 'teamrig-ui@teamrig-ui'
const LINE = 'teamrig-ui is installed; teamrig-pane stands down: run claude plugin uninstall teamrig-pane'

/** Files by path; `failing` paths reject a read and an exists. */
function filesOf(paths: Record<string, string>, failing: readonly string[] = []): CliFiles {
  const check = (path: string): void => {
    if (failing.includes(path)) throw new Error(`EBUSY: ${path}`)
  }
  return {
    exists: async path => {
      check(path)
      return path in paths
    },
    read: async path => {
      check(path)
      const text = paths[path]
      if (text === undefined) throw new Error(`ENOENT: ${path}`)
      return text
    },
  }
}

const listed = JSON.stringify({ version: 2, plugins: { [KEY]: [{ installPath: 'x' }], 'teamrig-pane@teamrig-pane': [] } })
const enabling = (value: boolean): string => JSON.stringify({ enabledPlugins: { [KEY]: value } })

describe('installedKeys', () => {
  test('takes every marketplace key of the name, and no other plugin that only starts with it', () => {
    const list = { plugins: { 'teamrig-ui@a': [], 'teamrig-ui@b': [], 'teamrig-ui-extra@a': [], 'teamrig@a': [] } }
    expect(installedKeys(list, 'teamrig-ui')).toEqual(['teamrig-ui@a', 'teamrig-ui@b'])
    expect(installedKeys({ plugins: [] }, 'teamrig-ui')).toEqual([])
  })
})

describe('settingsPaths', () => {
  test('the user settings under the config folder, then the project and its local ones', () => {
    expect(settingsPaths(ENV)).toEqual([USER, PROJECT, LOCAL])
    expect(settingsPaths({ configDir: 'E:\\cc', home: HOME, cwd: CWD })[0]).toBe('E:/cc/settings.json')
  })

  test('with no config folder to name, the project ones only', () => {
    expect(settingsPaths({ configDir: undefined, home: undefined, cwd: CWD })).toEqual([PROJECT, LOCAL])
  })
})

describe('isEnabled', () => {
  test('the last settings naming the key win; none naming it is not enabled', () => {
    expect(isEnabled([{ enabledPlugins: { [KEY]: true } }, { enabledPlugins: { [KEY]: false } }], KEY)).toBe(false)
    expect(isEnabled([{ enabledPlugins: { [KEY]: false } }, { enabledPlugins: {} }, { enabledPlugins: { [KEY]: true } }], KEY)).toBe(true)
    expect(isEnabled([{ enabledPlugins: { other: true } }, { model: 'x' }], KEY)).toBe(false)
    expect(isEnabled([{ enabledPlugins: { [KEY]: 'yes' } }], KEY)).toBe(false)
  })
})

describe('standDown', () => {
  test('the plugin under its own name, with no successor, never stands down nor reads', async () => {
    const files = filesOf({}, [LIST])
    expect(await standDown(null, 'teamrig-ui', files, ENV)).toBe(null)
  })

  test('stands down when the successor is installed and the user settings enable it', async () => {
    expect(await standDown('teamrig-ui', 'teamrig-pane', filesOf({ [LIST]: listed, [USER]: enabling(true) }), ENV)).toBe(LINE)
    expect(standDownLine('teamrig-ui', 'teamrig-pane')).toBe(LINE)
  })

  test('a project or local setting that disables it keeps the pane', async () => {
    expect(await standDown('teamrig-ui', 'teamrig-pane', filesOf({ [LIST]: listed, [USER]: enabling(true), [LOCAL]: enabling(false) }), ENV)).toBe(null)
    expect(await standDown('teamrig-ui', 'teamrig-pane', filesOf({ [LIST]: listed, [USER]: enabling(false), [PROJECT]: enabling(true) }), ENV)).toBe(LINE)
  })

  test('enabled but not installed, or installed but never enabled, keeps the pane', async () => {
    const otherList = JSON.stringify({ plugins: { 'teamrig-pane@teamrig-pane': [] } })
    expect(await standDown('teamrig-ui', 'teamrig-pane', filesOf({ [LIST]: otherList, [USER]: enabling(true) }), ENV)).toBe(null)
    expect(await standDown('teamrig-ui', 'teamrig-pane', filesOf({ [LIST]: listed }), ENV)).toBe(null)
  })

  test('a list or settings file that is locked or not JSON says nothing: the pane stays', async () => {
    expect(await standDown('teamrig-ui', 'teamrig-pane', filesOf({ [LIST]: listed, [USER]: enabling(true) }, [LIST]), ENV)).toBe(null)
    expect(await standDown('teamrig-ui', 'teamrig-pane', filesOf({ [LIST]: '{ not json', [USER]: enabling(true) }), ENV)).toBe(null)
    expect(await standDown('teamrig-ui', 'teamrig-pane', filesOf({ [LIST]: listed, [USER]: enabling(true) }, [USER]), ENV)).toBe(null)
  })

  test('with no config folder to find the list in, the pane stays', async () => {
    expect(await standDown('teamrig-ui', 'teamrig-pane', filesOf({ [PROJECT]: enabling(true) }), { configDir: undefined, home: undefined, cwd: CWD })).toBe(null)
  })
})
