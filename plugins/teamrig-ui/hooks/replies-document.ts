// The Replies view's rows from teamrig's `replies` document (T5800, interface 1.19): each reply the team owes on a
// tracker thread, read field by field into the row the view draws (types/index.d.ts ReplyRow). teamrig serves them
// first due first, the oldest wait first on a tie, and the rows keep that order: the view lists what to answer next at
// the top. Whether a reply is late is not served, since it moves with the clock and no file; the view compares `due`
// with its own now. The title and author are the tracker's words, served as marked text; a row keeps the words. The
// thread's page is kept only as an address the pane may open (links.ts pageOf). A reply with a field the pane cannot
// read, a kind a later minor added among them, is left out and told in one line rather than drawn wrong. Pure.
import type { ReplyKind, ReplyRow } from '../types'
import { Fields, isList, leftOutLine, listOf, type BodyRead } from './document-fields'
import { pageOf } from './links'
import type { ReadDocument } from './read-document'

const KINDS: Readonly<Record<ReplyKind, true>> = { security: true, bug: true, pull: true, comment: true, feature: true }

/** The row of one served reply; its fields noted on `reply` when they cannot be read. */
function rowOf(reply: Fields): ReplyRow {
  const ref = reply.part('ref')
  return {
    ref: ref.text('text'),
    url: pageOf(ref.textOrNull('url')),
    kind: reply.oneOf('kind', KINDS, 'comment'),
    title: reply.part('title').text('text'),
    author: reply.part('author').text('text'),
    active: reply.flag('active'),
    owner: reply.text('owner'),
    assignedTo: reply.textOrNull('assignedTo'),
    answerer: reply.text('answerer'),
    since: reply.moment('waitingSince'),
    due: reply.moment('due'),
  }
}

/** The replies `document` serves, in its order, with the ones left out told in one line; unreadable with no reply list. */
export function repliesOf(document: ReadDocument): BodyRead<readonly ReplyRow[]> {
  const served = document.fields['replies']
  if (!isList(served)) return { kind: 'unreadable', reason: "teamrig's replies document holds no reply list: update teamrig" }
  const { values, left } = listOf(served, 'reply', rowOf, { key: 'ref.text', name: row => row.ref })
  return { kind: 'read', value: values, problems: left.length === 0 ? [] : [leftOutLine('reply thread', left)] }
}
