// The Replies tab as rows (hooks/replies-rows.ts): a count line saying whose replies they are, a WARN line for each
// problem and for rows shown as last read, then each reply as its kind, its ref (a link when it has an address) and
// title over a dim facts line: author, answerer on the team's list, assigned, due (in the error colour once passed)
// and since when it waits; and the notes for a list it cannot show (T5800).
import { describe, expect, test } from 'claude-code/testing'
import type { RepliesView, ReplyRow } from '../types'
import { TimeZone } from '../hooks/core/read/index'
import { countText, repliesBlocks } from '../hooks/replies-rows'
import type { Block, Row } from '../hooks/rows'
import type { Clock } from '../hooks/zone'
import { HOUR, NOW } from './fixtures'

const textOf = (row: Row): string => row.spans.map(span => span.text).join('')
/** Each block as its key and its rows' words. */
const words = (blocks: Block[]): [string, string[]][] => blocks.map(block => [block.key, block.rows.map(textOf)])
/** Tue 10-13 14:00 UTC, the team's clock in UTC. */
const CLOCK: Clock = { now: NOW, zone: TimeZone.UTC }

function reply(ref: string, extra: Partial<ReplyRow> = {}): ReplyRow {
  return {
    ref,
    url: `https://example.test/${ref.slice(1)}`,
    kind: 'comment',
    title: `About ${ref}`,
    author: 'someone',
    active: false,
    owner: 'api',
    assignedTo: null,
    answerer: 'api',
    since: NOW - 2 * HOUR,
    due: NOW + HOUR,
    ...extra,
  }
}

function read(rows: readonly ReplyRow[], extra: Partial<Extract<RepliesView, { kind: 'replies' }>> = {}): Extract<RepliesView, { kind: 'replies' }> {
  return { kind: 'replies', scope: 'own', session: 'api', rows, problems: [], isLastRead: false, ...extra }
}

describe('repliesBlocks', () => {
  test('draws each reply as its kind, ref and title over its facts, first due first as served', () => {
    const blocks = repliesBlocks(read([reply('#12', { kind: 'pull' }), reply('#7', { due: NOW + 3 * HOUR })]), CLOCK)
    expect(words(blocks)).toEqual([
      ['replies:count', ['2 replies owed by api', 'Scope  [api]  team']],
      ['replies:#12', ['pull request  #12  About #12', '  by someone · due 15:00 UTC · waiting since 12:00 UTC']],
      ['replies:#7', ['comment  #7  About #7', '  by someone · due 17:00 UTC · waiting since 12:00 UTC']],
    ])
  })

  test("links the ref to its thread, and draws a ref with no address as plain words", () => {
    const [, linked, plain] = repliesBlocks(read([reply('#1'), reply('#2', { url: null })]), CLOCK)
    expect(linked?.rows[0]?.spans.find(span => span.text === '#1')?.href).toBe('https://example.test/1')
    expect(plain?.rows[0]?.spans.find(span => span.text === '#2')?.href).toBe(undefined)
  })

  test('draws a passed due in the error colour, and one still ahead dim', () => {
    const [, late, ahead] = repliesBlocks(read([reply('#1', { due: NOW - HOUR }), reply('#2')]), CLOCK)
    const dueOf = (block: Block | undefined) => block?.rows[1]?.spans.find(span => span.text.startsWith('due '))
    expect(dueOf(late)).toEqual({ text: 'due 13:00 UTC', color: 'error' })
    expect(dueOf(ahead)).toEqual({ text: 'due 15:00 UTC', dim: true })
  })

  test("names the answerer on the team's list, and an assigned wait on either", () => {
    const rows = [reply('#1', { answerer: 'ui', assignedTo: 'ui' }), reply('#2')]
    expect(words(repliesBlocks(read(rows, { scope: 'team' }), CLOCK)).map(([, lines]) => lines[1])).toEqual([
      'Scope  api  [team]',
      '  by someone · answers ui (assigned) · due 15:00 UTC · waiting since 12:00 UTC',
      '  by someone · answers api · due 15:00 UTC · waiting since 12:00 UTC',
    ])
    expect(textOf(repliesBlocks(read(rows), CLOCK)[1]?.rows[1] ?? { key: '', spans: [] })).toBe('  by someone · assigned · due 15:00 UTC · waiting since 12:00 UTC')
  })

  test('marks an active contributor, and leaves out the title and author an older teamrig did not serve', () => {
    const blocks = repliesBlocks(read([reply('#1', { active: true }), reply('#2', { title: '', author: '' })]), CLOCK)
    expect(words(blocks).slice(1)).toEqual([
      ['replies:#1', ['comment  #1  About #1', '  by someone (active contributor) · due 15:00 UTC · waiting since 12:00 UTC']],
      ['replies:#2', ['comment  #2', '  due 15:00 UTC · waiting since 12:00 UTC']],
    ])
  })

  test('says what could not be read, and when the rows are the ones last read', () => {
    const blocks = repliesBlocks(read([reply('#1')], { problems: ['a reply was left out'], isLastRead: true }), CLOCK)
    expect(words(blocks).slice(0, 3)).toEqual([
      ['replies:count', ['1 reply owed by api', 'Scope  [api]  team']],
      ['replies:problem:0', ['WARN a reply was left out']],
      ['replies:last-read', ['WARN the replies show as last read.']],
    ])
  })

  test('says why it shows no replies: reading, no team, a failed read', () => {
    expect(words(repliesBlocks({ kind: 'reading' }, CLOCK))).toEqual([['replies:note', ['Reading the replies owed…']]])
    expect(words(repliesBlocks({ kind: 'no-team' }, CLOCK))).toEqual([['replies:note', ["No team found: the Replies tab lists the replies the session's team owes."]]])
    expect(words(repliesBlocks({ kind: 'failed', reason: 'teamrig serves no replies.' }, CLOCK))).toEqual([['replies:note', ['The replies owed could not be read: teamrig serves no replies.']]])
  })
})

describe('the Scope row', () => {
  test("picks the session's own replies or the team's: the picked one bracketed, the other a press that picks it", () => {
    const own = repliesBlocks(read([]), CLOCK)[0]?.rows[1]
    expect(own?.key).toBe('replies:scope')
    expect(own?.spans.find(span => span.text === '[api]')).toEqual({ text: '[api]', color: 'accent', bold: true })
    expect(own?.spans.find(span => span.text === 'team')?.replies).toEqual({ kind: 'scope', scope: 'team' })
    const team = repliesBlocks(read([], { scope: 'team' }), CLOCK)[0]?.rows[1]
    expect(team?.spans.find(span => span.text === 'api')?.replies).toEqual({ kind: 'scope', scope: 'own' })
    expect(team?.spans.find(span => span.text === '[team]')?.replies).toBe(undefined)
  })

  test('is left out when the pane draws no session, the team the only scope', () => {
    expect(words(repliesBlocks(read([], { scope: 'team', session: null }), CLOCK))).toEqual([['replies:count', ['No replies the team owes.']]])
  })
})

describe('countText', () => {
  test("counts one session's replies, or the team's, and says when there are none", () => {
    expect(countText(read([]))).toBe('No replies owed by api.')
    expect(countText(read([], { scope: 'team' }))).toBe('No replies the team owes.')
    expect(countText(read([reply('#1')], { scope: 'team' }))).toBe('1 reply the team owes')
    expect(countText(read([reply('#1')], { scope: 'team', session: null }))).toBe('1 reply the team owes')
  })
})
