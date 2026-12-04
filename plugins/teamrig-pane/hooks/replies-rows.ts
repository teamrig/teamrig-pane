// The Replies tab as blocks of rows (rows.ts, T5800): the replies the team owes on its trackers (replies-source.ts),
// first due first as teamrig serves them. On top a dim line counting them and saying whose they are, under it, when
// the pane draws a session, a Scope row whose press picks the session's own replies or the team's, then a WARN line
// for each problem the read named, and for rows a newer read could not replace, a WARN line saying so. Each reply is a
// block: its kind, its ref (a link to the thread when teamrig gave an `https:` address) and its title, then a dim facts
// line: the author, who answers it (on the team's list) and whether a leader assigned it, when it is due, in the error
// colour once the clock passed it, and since when it waits. Pure.
import type { RepliesView, ReplyKind, ReplyRow } from '../types'
import { SEPARATOR, single, type Block, type RepliesPress, type Row, type Span } from './rows'
import { cells } from './width'
import { momentWords, type Clock } from './zone'

/** The Replies tab's view name, which leads each of its block keys. */
export const VIEW = 'replies'
/** Leads a reply's facts line, and each line its head or facts wrap onto. */
const INDENT: Span = { text: '  ' }
/** Between a reply's kind, its ref and its title. */
const GAP = '  '
/** Between the Scope row's label and each of its choices. */
const PICK_GAP = '  '

/** Each kind of thread as a reply's head names it. */
export const KIND_WORDS: Readonly<Record<ReplyKind, string>> = {
  security: 'security',
  bug: 'bug',
  pull: 'pull request',
  comment: 'comment',
  feature: 'feature',
}

/** The rows of a read: the `replies` view. */
type Read = Extract<RepliesView, { kind: 'replies' }>

function note(text: string): Block {
  return single(`${VIEW}:note`, [{ text, dim: true }])
}

function warning(key: string, text: string): Block {
  return single(key, [{ text: `WARN ${text}`, color: 'warning' }], INDENT)
}

/** `3 replies owed by api`, or the team's: how many the list holds and whose they are. */
export function countText(view: Read): string {
  const count = view.rows.length === 1 ? '1 reply' : `${view.rows.length} replies`
  if (view.scope === 'own' && view.session !== null) return view.rows.length === 0 ? `No replies owed by ${view.session}.` : `${count} owed by ${view.session}`
  return view.rows.length === 0 ? 'No replies the team owes.' : `${count} the team owes`
}

/** A Scope row's choice: the picked one in brackets, no press; another a press that picks it. */
function choiceSpan(label: string, picked: boolean, press: RepliesPress): Span {
  return picked ? { text: `[${label}]`, color: 'accent', bold: true } : { text: label, replies: press }
}

/** The Scope row: the session's own replies, labelled by the session, or the team's; a wrapped line under the first choice. */
export function scopeRow(scope: Read['scope'], session: string): Row {
  const choices = [choiceSpan(session, scope === 'own', { kind: 'scope', scope: 'own' }), choiceSpan('team', scope === 'team', { kind: 'scope', scope: 'team' })]
  const label = 'Scope'
  return { key: `${VIEW}:scope`, spans: [{ text: label, bold: true }, ...choices.flatMap(choice => [{ text: PICK_GAP }, choice])], hang: { text: ' '.repeat(cells(label + PICK_GAP)) } }
}

/** The count line, and under it the Scope row when the pane draws a session to pick its own replies by. */
function headBlock(view: Read): Block {
  const count: Row = { key: `${VIEW}:count`, spans: [{ text: countText(view), dim: true }] }
  return { key: `${VIEW}:count`, rows: view.session === null ? [count] : [count, scopeRow(view.scope, view.session)] }
}

/** The reply's ref, a link to its thread when teamrig gave one the pane may open. */
function refSpan(row: ReplyRow): Span {
  return row.url === null ? { text: row.ref, bold: true } : { text: row.ref, bold: true, href: row.url }
}

/** Who answers the reply: on the team's list the answerer, and on either whether a leader assigned it. */
function answerParts(row: ReplyRow, scope: Read['scope']): string[] {
  const assigned = row.assignedTo !== null
  if (scope === 'team') return [`answers ${row.answerer}${assigned ? ' (assigned)' : ''}`]
  return assigned ? ['assigned'] : []
}

/** The facts line's spans: dim parts between dots, the due part in the error colour once the clock passed it. */
function factSpans(row: ReplyRow, scope: Read['scope'], clock: Clock): Span[] {
  const author = row.author === '' ? [] : [`by ${row.author}${row.active ? ' (active contributor)' : ''}`]
  const parts: Span[] = [...author, ...answerParts(row, scope)].map(text => ({ text, dim: true }))
  const isLate = row.due <= clock.now
  parts.push(isLate ? { text: `due ${momentWords(row.due, clock)}`, color: 'error' } : { text: `due ${momentWords(row.due, clock)}`, dim: true })
  parts.push({ text: `waiting since ${momentWords(row.since, clock)}`, dim: true })
  return parts.flatMap((part, i) => (i === 0 ? [part] : [SEPARATOR, part]))
}

/** A reply as its head (kind, ref, title) over its dim facts line, keyed by its ref. */
export function replyBlock(row: ReplyRow, scope: Read['scope'], clock: Clock): Block {
  const key = `${VIEW}:${row.ref}`
  const title: Span[] = row.title === '' ? [] : [{ text: `${GAP}${row.title}` }]
  const head: Row = { key, spans: [{ text: KIND_WORDS[row.kind], dim: true }, { text: GAP }, refSpan(row), ...title], hang: INDENT }
  const facts: Row = { key: `${key}:facts`, spans: [INDENT, ...factSpans(row, scope, clock)], hang: INDENT }
  return { key, rows: [head, facts] }
}

/** The Replies tab: its count line, its problems, and each reply owed; or why it has none to show. */
export function repliesBlocks(view: RepliesView, clock: Clock): Block[] {
  switch (view.kind) {
    case 'reading':
      return [note('Reading the replies owed…')]
    case 'no-team':
      return [note("No team found: the Replies tab lists the replies the session's team owes.")]
    case 'failed':
      return [single(`${VIEW}:note`, [{ text: `The replies owed could not be read: ${view.reason.replace(/\.$/, '')}.`, color: 'warning' }])]
    case 'replies': {
      const problems = view.problems.map((problem, i) => warning(`${VIEW}:problem:${i}`, problem))
      const lastRead = view.isLastRead ? [warning(`${VIEW}:last-read`, 'the replies show as last read.')] : []
      return [headBlock(view), ...problems, ...lastRead, ...view.rows.map(row => replyBlock(row, view.scope, clock))]
    }
  }
}
