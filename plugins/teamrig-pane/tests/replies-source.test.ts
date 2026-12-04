// The Replies tab's source (hooks/replies-source.ts): one `teamrig read replies` run per read, narrowed by --owner to
// the pane's session for its own scope and left whole for the team's, which a pane drawing no session reads too; the
// revision held handed back, except when the scope or session moved; written only when it changed, read only while
// the tab shows; a press during a read reads again after it; a failed run or an unreadable document drawn as last read
// with why, before any read a failed view (T5800).
import { describe, expect, test } from 'claude-code/testing'
import type { RepliesScope, RepliesView } from '../types'
import { POLL_MS } from '../hooks/live'
import type { JsonRecord } from '../hooks/read-document'
import { LiveReplies, askOf, narrowingOf, scopeOf } from '../hooks/replies-source'
import { fixedCli, type CliRun, type TeamrigCli } from '../hooks/teamrig-cli'
import { printed, refused } from './served-documents'

const CLI: TeamrigCli = { kind: 'found', main: 'K/teamrig/dist/cli/main.js' }
const CONVERSATION = 'c-1'
const SINCE = '2026-03-02T09:00:00.000Z'
const DUE = '2026-03-03T09:00:00.000Z'

/** A reply as interface 1.19 serves it, owed by `answerer` on `ref`. */
function reply(ref: string, answerer = 'api'): JsonRecord {
  return {
    ref: { text: ref, connector: null, id: null, label: null, url: null },
    kind: 'comment',
    title: { text: `About ${ref}`, source: 'outside' },
    author: { text: 'someone', source: 'outside' },
    active: false,
    owner: answerer,
    assignedTo: null,
    answerer,
    waitingSince: SINCE,
    due: DUE,
  }
}

function repliesDocument(revision: string, replies: readonly JsonRecord[] = [reply('gh:acme/web#1')], problems: readonly string[] = []): JsonRecord {
  return { interface: '1.19', document: 'replies', revision, problems, replies, cuts: [] }
}

/** The row the view draws of `reply(ref, answerer)`. */
function row(ref: string, answerer = 'api') {
  return { ref, url: null, kind: 'comment', title: `About ${ref}`, author: 'someone', active: false, owner: answerer, assignedTo: null, answerer, since: Date.parse(SINCE), due: Date.parse(DUE) } as const
}

/** The flag's word in a run's argv; null when it was not asked. */
function flag(words: readonly string[], name: string): string | null {
  const at = words.indexOf(name)
  return at < 0 ? null : (words[at + 1] ?? null)
}

/**
 * A LiveReplies over a fake teamrig whose answers the test queues (the last one repeats), with whether the tab shows,
 * the scope picked and the session drawn set by the test, each run's words after `read`, and each write it made. A
 * closed gate holds `scope` (after it took the pick) until it opens.
 */
function fakeReplies(cli: TeamrigCli = CLI) {
  const answers: (CliRun | Error)[] = [printed(repliesDocument('r1'))]
  const runs: (readonly string[])[] = []
  const tab = { shown: true }
  const pick: { scope: RepliesScope; session: string | null } = { scope: 'own', session: 'api' }
  const gate: { held: Promise<void> | null } = { held: null }
  const views: RepliesView[] = []
  const writes = { fail: false }
  const live = new LiveReplies(fixedCli(cli), {
    run: async argv => {
      runs.push(argv.slice(argv.indexOf('read') + 1))
      const answer = answers.length > 1 ? answers.shift() : answers[0]
      if (answer === undefined) throw new Error('no answer queued')
      if (answer instanceof Error) throw answer
      return answer
    },
    conversation: async () => CONVERSATION,
    session: async () => pick.session,
    isShown: async () => tab.shown,
    scope: async () => {
      const value = pick.scope
      if (gate.held !== null) await gate.held
      return value
    },
    publish: async view => {
      if (writes.fail) throw new Error('write refused')
      views.push(view)
    },
  })
  return { live, answers, runs, tab, pick, gate, views, writes }
}

describe('askOf and narrowingOf', () => {
  test("the own scope reads the pane's session by --owner; the team's, or a pane drawing no session, reads them all", () => {
    expect(narrowingOf(askOf('own', 'api'))).toEqual({ owner: 'api' })
    expect(askOf('team', 'api')).toEqual({ scope: 'team', session: 'api' })
    expect(narrowingOf(askOf('team', 'api'))).toEqual({})
    expect(askOf('own', null)).toEqual({ scope: 'team', session: null })
    expect(narrowingOf(askOf('own', null))).toEqual({})
  })
})

describe('scopeOf', () => {
  test("with no press the lead reads the team's replies and any other session its own", () => {
    expect(scopeOf(null, 'lead', 'lead')).toBe('team')
    expect(scopeOf(null, 'api', 'lead')).toBe('own')
    expect(scopeOf(null, 'api', null)).toBe('own')
    expect(scopeOf(null, null, 'lead')).toBe('own')
  })

  test('a pick on the scope row wins over the role', () => {
    expect(scopeOf('own', 'lead', 'lead')).toBe('own')
    expect(scopeOf('team', 'api', 'lead')).toBe('team')
  })
})

describe('LiveReplies', () => {
  test("reads the session's replies in one run, as the pane's session and conversation, and draws them in teamrig's order", async () => {
    const { live, answers, runs, views } = fakeReplies()
    answers.splice(0, answers.length, printed(repliesDocument('r1', [reply('b'), reply('a')])))
    await live.refresh()
    expect(runs).toEqual([['replies', '--json', '--session', 'api', '--conversation', CONVERSATION, '--owner', 'api']])
    expect(views).toEqual([{ kind: 'replies', scope: 'own', session: 'api', rows: [row('b'), row('a')], problems: [], isLastRead: false }])
  })

  test("the team's scope reads with no --owner; each move of scope or session reads anew, holding no revision", async () => {
    const { live, runs, pick, views } = fakeReplies()
    await live.refresh()
    pick.scope = 'team'
    await live.refresh()
    pick.session = null
    await live.refresh()
    expect(runs.map(words => [flag(words, '--owner'), flag(words, '--session'), flag(words, '--unless')])).toEqual([
      ['api', 'api', null],
      [null, 'api', null],
      [null, null, null],
    ])
    expect(views.at(-1)).toEqual({ kind: 'replies', scope: 'team', session: null, rows: [row('gh:acme/web#1')], problems: [], isLastRead: false })
  })

  test('hands the revision held back, and an unchanged answer writes nothing', async () => {
    const { live, answers, runs, views } = fakeReplies()
    await live.refresh()
    answers.splice(0, answers.length, printed({ interface: '1.19', document: 'replies', revision: 'r1', unchanged: true, problems: [] }))
    await live.refresh()
    expect(flag(runs[1] ?? [], '--unless')).toBe('replies=r1')
    expect(views.length).toBe(1)
  })

  test("draws teamrig's problems and the replies the pane left out beside the rows", async () => {
    const { live, answers, views } = fakeReplies()
    answers.splice(0, answers.length, printed(repliesDocument('r1', [{ ...reply('x'), kind: 'discussion' }], ['replies.json: not written yet'])))
    await live.refresh()
    expect(views).toEqual([
      {
        kind: 'replies',
        scope: 'own',
        session: 'api',
        rows: [],
        problems: ['replies.json: not written yet', 'teamrig served 1 reply thread the pane cannot read, x (kind "discussion"): update teamrig-pane'],
        isLastRead: false,
      },
    ])
  })

  test('a failed run before any read fails the view; after one it draws the rows last read, with why', async () => {
    const { live, answers, views } = fakeReplies()
    answers.splice(0, answers.length, refused('unknown document replies'))
    await live.refresh()
    expect(views).toEqual([{ kind: 'failed', reason: 'REFUSED unknown document replies' }])

    answers.splice(0, answers.length, printed(repliesDocument('r1')), refused('busy'))
    await live.refresh()
    await live.refresh()
    expect(views.at(-1)).toEqual({ kind: 'replies', scope: 'own', session: 'api', rows: [row('gh:acme/web#1')], problems: ['REFUSED busy'], isLastRead: true })
  })

  test('an unreadable document keeps the rows last read with why; a missing CLI fails the view', async () => {
    const { live, answers, views } = fakeReplies()
    await live.refresh()
    answers.splice(0, answers.length, printed({ interface: '1.19', document: 'replies', revision: 'r2', problems: [], replies: 'none' }))
    await live.refresh()
    expect(views.at(-1)).toEqual({
      kind: 'replies',
      scope: 'own',
      session: 'api',
      rows: [row('gh:acme/web#1')],
      problems: ["teamrig's replies document holds no reply list: update teamrig"],
      isLastRead: true,
    })

    const missing = fakeReplies({ kind: 'missing', problem: 'teamrig is not installed' })
    await missing.live.refresh()
    expect(missing.views).toEqual([{ kind: 'failed', reason: 'teamrig is not installed' }])
    expect(missing.runs).toEqual([])
  })

  test('a poll reads only while the tab shows; a write that failed is made by the next refresh', async () => {
    const { live, runs, tab, views, writes } = fakeReplies()
    tab.shown = false
    await live.poll()
    expect([views.length, runs.length]).toEqual([0, 0])

    tab.shown = true
    writes.fail = true
    await live.poll()
    expect(views.length).toBe(0)

    writes.fail = false
    await live.refresh()
    expect(views.length).toBe(1)
  })

  test('a refresh asked while one reads runs again after it, so a press during a poll is not lost', async () => {
    const { live, pick, gate, views } = fakeReplies()
    let open = () => {}
    gate.held = new Promise<void>(resolve => {
      open = resolve
    })
    const first = live.refresh()
    pick.scope = 'team'
    gate.held = null
    await live.refresh()
    expect(views).toEqual([])

    open()
    await first
    expect(views.map(view => (view.kind === 'replies' ? view.scope : view.kind))).toEqual(['own', 'team'])
  })

  test('its timer polls every POLL_MS until stopped', async () => {
    const { live, views } = fakeReplies()
    const timers: { ms: number; fn: () => void; cancelled: boolean }[] = []
    live.startTimers((ms, fn) => {
      const timer = { ms, fn, cancelled: false }
      timers.push(timer)
      return { cancel: () => (timer.cancelled = true) }
    })
    expect(timers.map(timer => timer.ms)).toEqual([POLL_MS])
    timers[0]?.fn()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(views.length).toBe(1)
    live.stop()
    expect(timers[0]?.cancelled).toBe(true)
  })
})
