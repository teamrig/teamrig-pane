// The Replies tab's source (T5800): teamrig's `replies` document (replies-document.ts), the replies the team owes on
// its trackers, read in one run of `teamrig read` (read-port.ts). `--owner` keeps the replies one session answers, as
// `teamrig replies` lists them; with none teamrig serves the team's, as `teamrig replies --all` does. The tab's scope
// picks: its own session's, or the team's, which is also what a pane drawing no session reads. teamrig serves no
// `replies` before interface 1.19 and refuses a run naming it: that refusal is the failure the tab shows. The revision
// held is handed back, so teamrig answers `unchanged` from its files' stamps, except when the scope or session moved.
// Like the Stats tab (stats-source.ts) it writes the view only when it changed, reads every POLL_MS (live.ts) and only
// while the tab shows; a press reads at once (refresh), and one made during a read runs another after it. A run that
// fails, or a document that cannot be read, draws the rows last read with why; before any read the view fails.
import type { RepliesScope, RepliesView, ReplyRow } from '../types'
import { Held } from './held-document'
import { POLL_MS, type Timer } from './live'
import { readDocuments, type ReadNarrowing, type ReadPorts } from './read-port'
import { repliesOf } from './replies-document'
import type { CliSource } from './teamrig-cli'

export type RepliesPorts = ReadPorts & {
  /** The host's id of the conversation the pane runs in. */
  conversation: () => Promise<string>
  /** The session the pane draws; null when it draws none. */
  session: () => Promise<string | null>
  /** True while the pane shows the Replies tab, open (not minimized). */
  isShown: () => Promise<boolean>
  /** The scope the tab picked. */
  scope: () => Promise<RepliesScope>
  publish: (view: RepliesView) => Promise<void>
}

/** What a read asks for: the scope as read, which is the team's when no session is drawn, and the session it names. */
export type RepliesAsk = { readonly scope: RepliesScope; readonly session: string | null }

/** The scope `picked` reads as: one session's needs a session to name. */
export function askOf(picked: RepliesScope, session: string | null): RepliesAsk {
  return picked === 'own' && session !== null ? { scope: 'own', session } : { scope: 'team', session }
}

/**
 * The scope the tab reads: the one a press on its scope row picked, else the role's default, the team's for the team's
 * lead, who answers for the team, and one session's own for every other session.
 */
export function scopeOf(picked: RepliesScope | null, session: string | null, lead: string | null): RepliesScope {
  if (picked !== null) return picked
  return session !== null && session === lead ? 'team' : 'own'
}

/** The flags that read `ask`: `--owner` for one session's replies, none for the team's. */
export function narrowingOf(ask: RepliesAsk): ReadNarrowing {
  return ask.scope === 'own' && ask.session !== null ? { owner: ask.session } : {}
}

/** The document held for one ask: a move of scope or session reads anew, holding no revision. */
type Asked = { readonly key: string; readonly document: Held<readonly ReplyRow[]> }

/** Reads the replies owed again while the Replies tab shows, and writes them when they changed. */
export class LiveReplies {
  private readonly cli: CliSource
  private readonly ports: RepliesPorts
  private asked: Asked | null = null
  private timers: Timer[] = []
  private isRefreshing = false
  /** True when a refresh was asked while one ran: the running one reads again, so the press is not lost. */
  private isAsked = false
  /** The view last written, as JSON: a read that finds the same rows writes nothing. */
  private shown: string | null = null

  constructor(cli: CliSource, ports: RepliesPorts) {
    this.cli = cli
    this.ports = ports
  }

  startTimers(every: (ms: number, fn: () => void) => Timer): void {
    this.stop()
    this.timers = [every(POLL_MS, () => void this.poll())]
  }

  stop(): void {
    for (const timer of this.timers) timer.cancel()
    this.timers = []
  }

  /** Reads the replies again, when the tab shows. */
  async poll(): Promise<void> {
    try {
      if (await this.ports.isShown()) await this.refresh()
    } catch {
      // The next poll asks again.
    }
  }

  /** Reads the replies again and writes them when they changed; asked during a read, it reads again after that one. */
  async refresh(): Promise<void> {
    if (this.isRefreshing) {
      this.isAsked = true
      return
    }
    this.isRefreshing = true
    try {
      do {
        this.isAsked = false
        await this.write()
      } while (this.isAsked)
    } finally {
      this.isRefreshing = false
    }
  }

  private async write(): Promise<void> {
    try {
      const view = await this.read(askOf(await this.ports.scope(), await this.ports.session()))
      const json = JSON.stringify(view)
      if (json !== this.shown) {
        await this.ports.publish(view)
        this.shown = json
      }
    } catch {
      // A failed write is written by the next refresh, which finds the view still unwritten.
    }
  }

  /** The asked replies as teamrig serves them now, or as last read with why a newer read failed. */
  private async read(ask: RepliesAsk): Promise<RepliesView> {
    const narrowing = narrowingOf(ask)
    const held = this.heldFor(JSON.stringify(ask)).document
    const result = await readDocuments(
      this.cli.current(),
      this.ports,
      [{ name: 'replies', held: held.revision }],
      { session: ask.session, conversation: await this.ports.conversation() },
      narrowing,
    )
    if (result.kind === 'read') {
      const document = result.documents.get('replies')
      if (document !== undefined) held.take(document)
    }
    const failed = result.kind === 'failed' ? [result.reason] : result.problems
    const problems = [...failed, ...held.lines]
    const rows = held.value
    if (rows === null) return { kind: 'failed', reason: problems.join('; ') || 'teamrig served no replies document' }
    const isLastRead = result.kind === 'failed' || held.trouble !== null || !result.documents.has('replies')
    return { kind: 'replies', scope: ask.scope, session: ask.session, rows, problems, isLastRead }
  }

  /** The document held for `key`, a new one when the scope or session asked moved. */
  private heldFor(key: string): Asked {
    if (this.asked?.key === key) return this.asked
    const made: Asked = { key, document: new Held(repliesOf) }
    this.asked = made
    return made
  }
}
