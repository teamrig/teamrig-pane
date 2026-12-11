// The Overview view's calls from teamrig's `decisions` document (hooks/decisions-document.ts): a served call reads
// into the row the view draws, its title from the marked text, a gone task's title and outcome as null; the window
// and the last meeting's end read as ms; the served order is kept; a call with a field the pane cannot read, or a
// category or outcome it does not know, is left out and told in one line; a document with no call list or no window
// it can read is unreadable (T5682).
import { describe, expect, test } from 'claude-code/testing'
import { decisionsOf } from '../hooks/decisions-document'
import { parseDocument, type JsonRecord, type ReadDocument } from '../hooks/read-document'
import { CONTROL_SHOWN } from '../hooks/shown-text'

const SINCE = '2026-03-01T09:00:00.000Z'
const UNTIL = '2026-03-08T09:00:00.000Z'
const ENDED = '2026-03-07T10:00:00.000Z'
const AT = '2026-03-07T12:00:00.000Z'

/** A call as interface 1.20 serves it (teamrig src/interface/decisions.ts ServedCall), every field named. */
function call(over: JsonRecord = {}): JsonRecord {
  return {
    task: 'T12',
    title: { text: 'Ship the pane', source: 'team' },
    at: AT,
    by: 'teamrig',
    kind: 'lead',
    category: 'priority',
    changes: [{ field: 'priority', from: 'p2', to: 'p1' }],
    why: 'the owner asked for it this week',
    ownerSet: true,
    outcome: 'in-progress',
    ...over,
  }
}

/** A `decisions` document holding `over` in place of the fields it names. */
function documentOf(over: JsonRecord = {}): ReadDocument {
  const read = parseDocument({
    interface: '1.20',
    document: 'decisions',
    revision: 'r1',
    problems: [],
    since: SINCE,
    until: UNTIL,
    meetingEnded: ENDED,
    calls: [call()],
    cuts: [],
    ...over,
  })
  if (read.kind !== 'document') throw new Error(`no document: ${read.kind}`)
  return read.document
}

describe('decisionsOf', () => {
  test('reads the window and each call into the row the view draws', () => {
    expect(decisionsOf(documentOf())).toEqual({
      kind: 'read',
      value: {
        since: Date.UTC(2026, 2, 1, 9),
        until: Date.UTC(2026, 2, 8, 9),
        meetingEnded: Date.UTC(2026, 2, 7, 10),
        calls: [
          {
            task: 'T12',
            title: 'Ship the pane',
            at: Date.UTC(2026, 2, 7, 12),
            by: 'teamrig',
            kind: 'lead',
            category: 'priority',
            changes: [{ field: 'priority', from: 'p2', to: 'p1' }],
            why: 'the owner asked for it this week',
            ownerSet: true,
            outcome: 'in-progress',
          },
        ],
      },
      problems: [],
    })
  })

  test('reads no meeting yet as a null end', () => {
    const read = decisionsOf(documentOf({ meetingEnded: null }))
    expect(read.kind === 'read' ? read.value.meetingEnded : 'none').toBeNull()
  })

  test("reads an owner's order with no changes, no note, and a task the register no longer holds", () => {
    const read = decisionsOf(documentOf({ calls: [call({ kind: 'owner', category: 'order', changes: [], why: null, ownerSet: false, title: null, outcome: null })] }))
    const [row] = read.kind === 'read' ? read.value.calls : []
    expect([row?.kind, row?.category, row?.changes, row?.why, row?.title, row?.outcome]).toEqual(['owner', 'order', [], null, null, null])
  })

  test('reads a change from or to nothing as null', () => {
    const read = decisionsOf(documentOf({ calls: [call({ category: 'dates', changes: [{ field: 'due', from: null, to: '2026-03-09' }] })] }))
    expect(read.kind === 'read' ? read.value.calls[0]?.changes : null).toEqual([{ field: 'due', from: null, to: '2026-03-09' }])
  })

  test('keeps the served order, oldest first', () => {
    const calls = [call({ task: 'T1', at: '2026-03-02T09:00:00.000Z' }), call({ task: 'T2', at: '2026-03-03T09:00:00.000Z' })]
    const read = decisionsOf(documentOf({ calls }))
    expect(read.kind === 'read' ? read.value.calls.map(row => row.task) : null).toEqual(['T1', 'T2'])
  })

  test('draws the words cleaned of control characters', () => {
    const read = decisionsOf(documentOf({ calls: [call({ title: { text: 'a\u0007b', source: 'outside' }, why: 'c\u001bd' })] }))
    const [row] = read.kind === 'read' ? read.value.calls : []
    expect([row?.title, row?.why]).toEqual([`a${CONTROL_SHOWN}b`, `c${CONTROL_SHOWN}d`])
  })

  test('leaves out a call it cannot read, or of a category or outcome it does not know, and tells them in one line', () => {
    const calls = [call({ task: 'T1', at: 'soon' }), call({ task: 'T2', category: 'staffing' }), call({ task: 'T3', outcome: 'parked' }), call()]
    const read = decisionsOf(documentOf({ calls }))
    expect(read.kind === 'read' ? read.value.calls.map(row => row.task) : null).toEqual(['T12'])
    expect(read.kind === 'read' ? read.problems : null).toEqual([
      'teamrig served 3 calls the pane cannot read, T1 (at), T2 (category "staffing"), T3 (outcome "parked"): update teamrig-ui',
    ])
  })

  test('names a call with no task by what it is', () => {
    const read = decisionsOf(documentOf({ calls: [call({ task: null }), 7, call({ changes: [{ field: 'priority', from: 1 }] })] }))
    expect(read.kind === 'read' ? read.problems : null).toEqual([
      'teamrig served 3 calls the pane cannot read, a call (task), an entry that is no call, T12 (changes[0].from): update teamrig-ui',
    ])
  })

  test('reads no calls as no rows', () => {
    const read = decisionsOf(documentOf({ calls: [] }))
    expect(read.kind === 'read' ? [read.value.calls, read.problems] : null).toEqual([[], []])
  })

  test('a document with no call list is unreadable', () => {
    expect(decisionsOf(documentOf({ calls: 'none' })).kind).toBe('unreadable')
  })

  test('a document with no window it can read is unreadable, naming the field', () => {
    expect(decisionsOf(documentOf({ since: 'a week ago' }))).toEqual({
      kind: 'unreadable',
      reason: "teamrig's decisions document holds no window the pane can read (since): update teamrig",
    })
  })
})
