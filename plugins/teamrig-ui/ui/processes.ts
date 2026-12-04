// The programs the UI runs (the teamrig CLI, git), as the dock runs them through the engine's `$.process.run`: one
// answer a run, its exit code and what it wrote. A run that cannot start, outlasts its time or is stopped rejects.
// The programs it follows (`teamrig events`, T5066), as the dock does through `$.process.spawn`: a stream of what the
// child writes, then how it ended, with no time limit; returning the stream kills the child. The children still
// running are kept, so the program can stop them all as it ends: a child left running would hold the process open
// after the terminal is given back.
import { spawn, type ChildProcess } from 'node:child_process'
// With its extension: tools/ types this file under NodeNext (tools/pane-kit/ui-processes.test.ts).
import type { SpawnChunk, SpawnEnd, SpawnStream } from '../hooks/spawn-stream.ts'

/** The most of a run's stdout that is kept, in characters: far over the largest document the UI reads. */
export const STDOUT_CAP = 32 * 1024 * 1024

/** What a run answers: the fields of the engine's own result that the pane reads (hooks/teamrig-cli.ts CliRun). */
export type ProcessRun = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean }

/** Where and how long a run may go; `env` names variables set for it over the UI's own environment. */
export type RunInit = { readonly cwd?: string; readonly timeoutMs: number; readonly env?: Readonly<Record<string, string>> }

/** Where a followed program runs; `env` names variables set for it over the UI's own environment. */
export type SpawnInit = { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> }

type Step = IteratorResult<SpawnChunk, SpawnEnd>
type Pull = { readonly resolve: (step: Step) => void; readonly reject: (error: Error) => void }
/** How a followed child's stream ends: the first of its exit, its failure or a `return()` wins. */
type Last = { readonly kind: 'end'; readonly end: SpawnEnd } | { readonly kind: 'failed'; readonly error: Error }

/** A stream that never started: every pull rejects with `error`, and `return()` answers done. */
function failedStream(error: Error): SpawnStream {
  return {
    next: () => Promise.reject(error),
    return: value => Promise.resolve({ done: true, value }),
  }
}

/** Runs programs, and stops the ones still running when told to. */
export class Processes {
  private readonly cap: number
  private readonly running = new Set<ChildProcess>()
  private isStopped = false

  constructor(cap: number = STDOUT_CAP) {
    this.cap = cap
  }

  /**
   * Runs `argv`, in `init.cwd` when given and with `init.env` over this process's variables; resolves what it
   * answered, with stdout cut at the cap and said to be.
   */
  run(argv: readonly string[], init: RunInit): Promise<ProcessRun> {
    const [command, ...args] = argv
    if (command === undefined) return Promise.reject(new Error('no program to run'))
    if (this.isStopped) return Promise.reject(new Error(`${command} was not run: the program is ending`))
    return new Promise<ProcessRun>((resolve, reject) => {
      const child = spawn(command, args, {
        ...(init.cwd === undefined ? {} : { cwd: init.cwd }),
        ...(init.env === undefined ? {} : { env: { ...process.env, ...init.env } }),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      this.running.add(child)
      let stdout = ''
      let stderr = ''
      let isStdoutTruncated = false
      const limit = setTimeout(() => {
        child.kill()
        reject(new Error(`${command} gave no answer in ${init.timeoutMs} ms`))
      }, init.timeoutMs)
      const ended = (): void => {
        clearTimeout(limit)
        this.running.delete(child)
      }
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        const room = this.cap - stdout.length
        if (chunk.length > room) isStdoutTruncated = true
        stdout += chunk.slice(0, Math.max(room, 0))
      })
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr += chunk
      })
      child.on('error', error => {
        ended()
        reject(error)
      })
      child.on('close', (code, signal) => {
        ended()
        if (code === null) reject(new Error(`${command} was stopped by ${signal ?? 'a signal'}`))
        else resolve({ exitCode: code, stdout, stderr, isStdoutTruncated })
      })
    })
  }

  /**
   * Follows `argv`, in `init.cwd` when given and with `init.env` over this process's variables: each pull answers the
   * next piece it wrote, then how it ended; a program that cannot start rejects its first pull. Pieces are kept until
   * pulled, so none written before a pull is lost.
   */
  spawn(argv: readonly string[], init: SpawnInit): SpawnStream {
    const [command, ...args] = argv
    if (command === undefined) return failedStream(new Error('no program to run'))
    if (this.isStopped) return failedStream(new Error(`${command} was not run: the program is ending`))
    const child = spawn(command, args, {
      ...(init.cwd === undefined ? {} : { cwd: init.cwd }),
      ...(init.env === undefined ? {} : { env: { ...process.env, ...init.env } }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    this.running.add(child)
    const pieces: SpawnChunk[] = []
    const pulls: Pull[] = []
    let last: Last | null = null
    /** Answers the pulls waiting from what is kept: pieces first, then the end. */
    const settle = (): void => {
      for (let pull = pulls[0]; pull !== undefined; pull = pulls[0]) {
        const piece = pieces.shift()
        if (piece !== undefined) pull.resolve({ done: false, value: piece })
        else if (last === null) return
        else if (last.kind === 'end') pull.resolve({ done: true, value: last.end })
        else pull.reject(last.error)
        pulls.shift()
      }
    }
    const finish = (how: Last): void => {
      this.running.delete(child)
      if (last !== null) return
      last = how
      settle()
    }
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      if (last !== null) return
      pieces.push({ stream: 'stdout', text })
      settle()
    })
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      if (last !== null) return
      pieces.push({ stream: 'stderr', text })
      settle()
    })
    child.on('error', error => finish({ kind: 'failed', error }))
    child.on('close', (code, signal) => finish({ kind: 'end', end: { code, signal } }))
    return {
      next: () =>
        new Promise<Step>((resolve, reject) => {
          pulls.push({ resolve, reject })
          settle()
        }),
      return: value => {
        if (last === null) {
          last = { kind: 'end', end: value }
          pieces.length = 0
          child.kill()
          settle()
        }
        return Promise.resolve({ done: true, value })
      },
    }
  }

  /** Stops every run under way, each rejecting, and every program followed, each ending; refuses the ones asked for after. */
  stopAll(): void {
    this.isStopped = true
    for (const child of this.running) child.kill()
  }
}
