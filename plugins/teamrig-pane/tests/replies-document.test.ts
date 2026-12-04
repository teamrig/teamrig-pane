// The Replies view's rows from teamrig's `replies` document (hooks/replies-document.ts): a served reply reads into the
// row the view draws, its title and author from the marked text, its page only as an https address; the served order
// is kept; a reply with a field the pane cannot read, or a kind it does not know, is left out and told in one line;
// an empty list reads as no rows; a document with no reply list is unreadable (T5800).
import { describe, expect, test } from 'claude-code/testing'
import { parseDocument, type JsonRecord, type ReadDocument } from '../hooks/read-document'
import { repliesOf } from '../hooks/replies-document'
import { CONTROL_SHOWN } from '../hooks/shown-text'

const SINCE = '2026-03-02T09:00:00.000Z'
const DUE = '2026-03-03T09:00:00.000Z'
const URL = 'https://github.com/teamrig/teamrig/issues/12'

/** A reply as interface 1.19 serves it (teamrig src/interface/replies.ts ServedReply), every field named. */
function reply(over: JsonRecord = {}): JsonRecord {
  return {
    ref: { text: 'gh:teamrig/teamrig#12', connector: 'github', id: '#12', label: { text: '#12', source: 'outside' }, url: URL },
    kind: 'bug',
    title: { text: 'Pane crashes', source: 'outside' },
    author: { text: 'someone', source: 'outside' },
    active: false,
    owner: 'tr-pane',
    assignedTo: null,
    answerer: 'tr-pane',
    waitingSince: SINCE,
    due: DUE,
    ...over,
  }
}

/** A `replies` document holding `over` in place of the fields it names. */
function documentOf(over: JsonRecord = {}): ReadDocument {
  const read = parseDocument({ interface: '1.19', document: 'replies', revision: 'r1', problems: [], replies: [reply()], cuts: [], ...over })
  if (read.kind !== 'document') throw new Error(`no document: ${read.kind}`)
  return read.document
}

describe('repliesOf', () => {
  test('reads each reply into the row the view draws', () => {
    expect(repliesOf(documentOf())).toEqual({
      kind: 'read',
      value: [
        {
          ref: 'gh:teamrig/teamrig#12',
          url: URL,
          kind: 'bug',
          title: 'Pane crashes',
          author: 'someone',
          active: false,
          owner: 'tr-pane',
          assignedTo: null,
          answerer: 'tr-pane',
          since: Date.UTC(2026, 2, 2, 9),
          due: Date.UTC(2026, 2, 3, 9),
        },
      ],
      problems: [],
    })
  })

  test('keeps the served order, first due first', () => {
    const replies = [reply({ ref: { text: 'b', url: null }, due: DUE }), reply({ ref: { text: 'a', url: null }, due: '2026-03-04T09:00:00.000Z' })]
    const read = repliesOf(documentOf({ replies }))
    expect(read.kind === 'read' ? read.value.map(row => row.ref) : null).toEqual(['b', 'a'])
  })

  test('reads an assigned wait, and a thread no tracker knows as no page', () => {
    const read = repliesOf(documentOf({ replies: [reply({ ref: { text: 'T12', connector: null, id: null, label: null, url: null }, assignedTo: 'lead', answerer: 'lead', active: true })] }))
    const [row] = read.kind === 'read' ? read.value : []
    expect([row?.url, row?.assignedTo, row?.answerer, row?.active]).toEqual([null, 'lead', 'lead', true])
  })

  test('keeps a page only as an https address', () => {
    const read = repliesOf(documentOf({ replies: [reply({ ref: { text: 'x', url: 'javascript:alert(1)' } })] }))
    expect(read.kind === 'read' ? read.value[0]?.url : 'none').toBeNull()
  })

  test('draws the tracker words cleaned of control characters', () => {
    const read = repliesOf(documentOf({ replies: [reply({ title: { text: 'a\u0007b', source: 'outside' } })] }))
    expect(read.kind === 'read' ? read.value[0]?.title : null).toBe(`a${CONTROL_SHOWN}b`)
  })

  test('leaves out a reply it cannot read, or of a kind it does not know, and tells them in one line', () => {
    const replies = [reply({ ref: { text: 'bad-due', url: null }, due: 'soon' }), reply({ ref: { text: 'new-kind', url: null }, kind: 'discussion' }), reply()]
    const read = repliesOf(documentOf({ replies }))
    expect(read.kind === 'read' ? read.value.map(row => row.ref) : null).toEqual(['gh:teamrig/teamrig#12'])
    expect(read.kind === 'read' ? read.problems : null).toEqual([
      'teamrig served 2 reply threads the pane cannot read, bad-due (due), new-kind (kind "discussion"): update teamrig-pane',
    ])
  })

  test('names a reply with no ref by what it is', () => {
    const read = repliesOf(documentOf({ replies: [reply({ ref: null }), 7] }))
    expect(read.kind === 'read' ? read.problems : null).toEqual(['teamrig served 2 reply threads the pane cannot read, a reply (ref), an entry that is no reply: update teamrig-pane'])
  })

  test('reads no replies as no rows', () => {
    expect(repliesOf(documentOf({ replies: [] }))).toEqual({ kind: 'read', value: [], problems: [] })
  })

  test('a document with no reply list is unreadable', () => {
    expect(repliesOf(documentOf({ replies: 'none' })).kind).toBe('unreadable')
  })
})
