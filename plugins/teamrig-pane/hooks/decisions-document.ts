// The Overview view's calls from teamrig's `decisions` document (T5682, interface 1.20): the owner's orders, decisions,
// approvals and edits, and the leaders' approvals and changes to tasks they do not own, each read field by field into
// the row the view draws (types/index.d.ts CallRow). teamrig serves them oldest first, in the window from the owner's
// last meeting's end or a week back, the earlier; the rows keep that order, and the view narrows the window itself
// (since the meeting, the last day) from `meetingEnded`, since what it keeps moves with the clock. A task's title is
// served as marked text; a row keeps the words. A call with a field the pane cannot read, a category or outcome a later
// minor added among them, is left out and told in one line rather than drawn wrong. Pure.
import type { CallCategory, CallChange, CallKind, CallRow, DecisionsRead } from '../types'
import { Fields, isList, leftOutLine, listOf, type BodyRead } from './document-fields'
import type { ReadDocument } from './read-document'
import { STATUSES } from './tasks-document'

const KINDS: Readonly<Record<CallKind, true>> = { owner: true, lead: true }

const CATEGORIES: Readonly<Record<CallCategory, true>> = {
  order: true,
  decision: true,
  approval: true,
  priority: true,
  dates: true,
  scope: true,
  budget: true,
}

function changeOf(change: Fields): CallChange {
  return { field: change.text('field'), from: change.textOrNull('from'), to: change.textOrNull('to') }
}

/** The row of one served call; its fields noted on `call` when they cannot be read. */
function rowOf(call: Fields): CallRow {
  return {
    task: call.text('task'),
    title: call.partOrNull('title')?.text('text') ?? null,
    at: call.moment('at'),
    by: call.text('by'),
    kind: call.oneOf('kind', KINDS, 'lead'),
    category: call.oneOf('category', CATEGORIES, 'order'),
    changes: call.parts('changes').map(changeOf),
    why: call.textOrNull('why'),
    ownerSet: call.flag('ownerSet'),
    outcome: call.oneOfOrNull('outcome', STATUSES),
  }
}

/** The window and calls `document` serves, in its order, with the calls left out told in one line; unreadable with no call list or window. */
export function decisionsOf(document: ReadDocument): BodyRead<DecisionsRead> {
  const served = document.fields['calls']
  if (!isList(served)) return { kind: 'unreadable', reason: "teamrig's decisions document holds no call list: update teamrig" }
  const window = new Fields(document.fields)
  const since = window.moment('since')
  const until = window.moment('until')
  const meetingEnded = window.momentOrNull('meetingEnded')
  const [bad] = window.bad
  if (bad !== undefined) return { kind: 'unreadable', reason: `teamrig's decisions document holds no window the pane can read (${bad}): update teamrig` }
  const { values, left } = listOf(served, 'call', rowOf, { key: 'task', name: row => row.task })
  return {
    kind: 'read',
    value: { since, until, meetingEnded, calls: values },
    problems: left.length === 0 ? [] : [leftOutLine('call', left)],
  }
}
