import { describe, expect, test } from 'claude-code/testing'
import { configReader } from '../hooks/config-read'

/** A config whose `ui` session works in a project under the person's home folder. */
const CONFIG = JSON.stringify({ sessions: ['lead', 'ui'], roles: { lead: 'lead' }, launch: { ui: { project: '~/work/app' } } })

/** The `ui` session's project as `home`'s reader reads CONFIG. */
function projectRead(home: string | null): string | undefined {
  const read = configReader(home)(CONFIG)
  if (read.status !== 'loaded') throw new Error(`teamrig refuses the config: ${JSON.stringify(read)}`)
  return read.config.launch['ui']?.project
}

describe('configReader', () => {
  test("puts the person's home folder in place of a config path's leading ~", () => {
    expect(projectRead('C:/Homes/a')).toBe('C:/Homes/a/work/app')
  })

  test('keeps a ~ path as written when no home folder is known', () => {
    expect(projectRead(null)).toBe('~/work/app')
  })
})
