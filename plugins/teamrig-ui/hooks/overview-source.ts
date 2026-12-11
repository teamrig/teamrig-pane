// The Overview tab's source (T5682): teamrig's `decisions` document (decisions-document.ts), the owner's decisions
// and the leaders' calls since the owner's last meeting or a week back, the earlier, read in one run of `teamrig read`
// (read-port.ts). It reads the whole team's, unnarrowed: the owner's view is of every leader. The window the tab shows
// (overview-window.ts) is cut from what is served, so a press on it reads nothing. teamrig serves no `decisions`
// before interface 1.20 and refuses a run naming it: that refusal is the failure the tab shows. The revision held is
// handed back, so teamrig answers `unchanged` from its files' stamps, except when the session drawn moved. Like the
// Replies tab (replies-source.ts) it writes the view only when it changed, reads every POLL_MS (live.ts) and only while
// the tab shows; a press reads at once (refresh), and one made during a read runs another after it. A run that fails,
// or a document that cannot be read, draws the calls last read with why; before any read the view fails.
import type { DecisionsRead, OverviewView } from '../types'
import { decisionsOf } from './decisions-document'
import { Held } from './held-document'
import { POLL_MS, type Timer } from './live'
import { readDocuments, type ReadPorts } from './read-port'
import type { CliSource } from './teamrig-cli'

export type OverviewPorts = ReadPorts & {
  /** The host's id of the conversation the pane runs in. */
  conversation: () => Promise<string>
  /** The session the pane draws; null when it draws none. */
  session: () => Promise<string | null>
  /** True while the pane shows the Overview tab, open (not minimized). */
  isShown: () => Promise<boolean>
  publish: (view: OverviewView) => Promise<void>
}

/** The document held for one session drawn: a move of it reads anew, holding no revision. */
type Asked = { readonly session: string | null; readonly document: Held<DecisionsRead> }

/** Reads the decisions again while the Overview tab shows, and writes them when they changed. */
export class LiveOverview {
  private readonly cli: CliSource
  private readonly ports: OverviewPorts
  private asked: Asked | null = null
  private timers: Timer[] = []
  private isRefreshing = false
  /** True when a refresh was asked while one ran: the running one reads again, so the press is not lost. */
  private isAsked = false
  /** The view last written, as JSON: a read that finds the same calls writes nothing. */
  private shown: string | null = null

  constructor(cli: CliSource, ports: OverviewPorts) {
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

  /** Reads the decisions again, when the tab shows. */
  async poll(): Promise<void> {
    try {
      if (await this.ports.isShown()) await this.refresh()
    } catch {
      // The next poll asks again.
    }
  }

  /** Reads the decisions again and writes them when they changed; asked during a read, it reads again after that one. */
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
      const view = await this.read(await this.ports.session())
      const json = JSON.stringify(view)
      if (json !== this.shown) {
        await this.ports.publish(view)
        this.shown = json
      }
    } catch {
      // A failed write is written by the next refresh, which finds the view still unwritten.
    }
  }

  /** The decisions as teamrig serves them now, or as last read with why a newer read failed. */
  private async read(session: string | null): Promise<OverviewView> {
    const held = this.heldFor(session).document
    const result = await readDocuments(
      this.cli.current(),
      this.ports,
      [{ name: 'decisions', held: held.revision }],
      { session, conversation: await this.ports.conversation() },
      {},
    )
    if (result.kind === 'read') {
      const document = result.documents.get('decisions')
      if (document !== undefined) held.take(document)
    }
    const failed = result.kind === 'failed' ? [result.reason] : result.problems
    const problems = [...failed, ...held.lines]
    const decisions = held.value
    if (decisions === null) return { kind: 'failed', reason: problems.join('; ') || 'teamrig served no decisions document' }
    const isLastRead = result.kind === 'failed' || held.trouble !== null || !result.documents.has('decisions')
    return { kind: 'overview', decisions, problems, isLastRead }
  }

  /** The document held for `session`, a new one when the session drawn moved. */
  private heldFor(session: string | null): Asked {
    if (this.asked !== null && this.asked.session === session) return this.asked
    const made: Asked = { session, document: new Held(decisionsOf) }
    this.asked = made
    return made
  }
}
