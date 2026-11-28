// The dock's event stream over `$.process.spawn` (hooks/spawn-feed.ts): it starts `teamrig events --json` for the
// documents followed, as the pane's asker; reads stdout's pieces as frames, cut anywhere; ends `ended` after a hello,
// `unavailable` when the CLI is missing, the child cannot start or it exits non-zero before any hello; and `stop`
// returns the stream, which is what kills the child, after which the listener hears nothing (T4760). Each follow asks
// where the CLI is, so the one after an update's end runs the new install (T5859). It first publishes the team's
// documents (`--publish`), hands over to another tab's live publisher, and follows plain on a teamrig that refuses
// to publish (T5655).
import { describe, expect, test } from 'claude-code/testing'
import type { FeedEnd, FeedFrame } from '../hooks/change-feed'
import type { ReadAsker } from '../hooks/read-port'
import { eventsWords, followable, publishWords, spawnFeed, STDERR_KEPT_CHARS, type SpawnChunk, type SpawnEnd, type SpawnStream } from '../hooks/spawn-feed'
import { CliHolder, findTeamrigCli, type TeamrigCli } from '../hooks/teamrig-cli'

async function settle(): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) await Promise.resolve()
}

type Item = { readonly kind: 'chunk'; readonly chunk: SpawnChunk } | { readonly kind: 'end'; readonly end: SpawnEnd } | { readonly kind: 'fail'; readonly error: Error }

/** A child the test writes for: each item is what its stream's next pull answers; `returns` counts `return()` calls. */
class ScriptedChild {
  readonly argv: readonly string[]
  returns = 0
  private readonly items: Item[] = []
  private waiting: ((item: Item) => void) | null = null
  readonly stream: SpawnStream

  constructor(argv: readonly string[]) {
    this.argv = argv
    // A plain object over the generator, so no generator's own `return` is assigned: under the engine runner that
    // assignment threw and no child was ever recorded.
    const generator = this.body()
    this.stream = {
      next: () => generator.next(),
      return: (value: SpawnEnd) => {
        this.returns += 1
        // A real stream's return kills the child, which ends the pull it waits on: the script ends it the same way.
        this.end({ code: null, signal: null })
        return generator.return(value)
      },
    }
  }

  write(text: string, stream: 'stdout' | 'stderr' = 'stdout'): void {
    this.put({ kind: 'chunk', chunk: { stream, text } })
  }

  end(end: SpawnEnd): void {
    this.put({ kind: 'end', end })
  }

  fail(error: Error): void {
    this.put({ kind: 'fail', error })
  }

  private put(item: Item): void {
    const waiting = this.waiting
    this.waiting = null
    if (waiting === null) this.items.push(item)
    else waiting(item)
  }

  private take(): Promise<Item> {
    const item = this.items.shift()
    if (item !== undefined) return Promise.resolve(item)
    return new Promise(resolve => {
      this.waiting = resolve
    })
  }

  private async *body(): AsyncGenerator<SpawnChunk, SpawnEnd> {
    for (;;) {
      const item = await this.take()
      if (item.kind === 'chunk') yield item.chunk
      else if (item.kind === 'end') return item.end
      else throw item.error
    }
  }
}

const FOUND: TeamrigCli = { kind: 'found', main: 'cli/teamrig.js' }
const ASKER: ReadAsker = { session: 'api', conversation: 'c-1' }

/** A publisher of a teamrig older than `--publish`: refused before any hello. */
function refusePublish(child: ScriptedChild): void {
  child.write("error: unknown option '--publish'\n", 'stderr')
  child.end({ code: 1, signal: null })
}

/**
 * A feed whose children are scripted, and what its listener heard, as lines. By default its teamrig refuses
 * `--publish` (kept in `publishers`), so `children` are the plain followers; `publishes` scripts publishers instead.
 */
function rig(cli: TeamrigCli | Error = FOUND, asker: ReadAsker = ASKER, publishes = false) {
  const children: ScriptedChild[] = []
  const publishers: ScriptedChild[] = []
  const heard: string[] = []
  let isPublished: boolean | Error = false
  let looks = 0
  const feed = spawnFeed({
    spawn: request => {
      const child = new ScriptedChild(request.argv)
      if (request.argv.includes('--publish')) {
        publishers.push(child)
        if (!publishes) refusePublish(child)
      } else children.push(child)
      return child.stream
    },
    cli: () => (cli instanceof Error ? Promise.reject(cli) : Promise.resolve(cli)),
    asker: () => asker,
    isPublished: () => {
      looks += 1
      return isPublished instanceof Error ? Promise.reject(isPublished) : Promise.resolve(isPublished)
    },
  })
  const listener = {
    onFrame: (frame: FeedFrame) => heard.push(`${frame.event} ${frame.documents.map(mark => `${mark.document}@${mark.revision ?? '-'}`).join(',')}`),
    onProblem: (reason: string) => heard.push(`problem ${reason}`),
    onEnd: (end: FeedEnd) => heard.push(`end ${end}`),
  }
  return {
    children,
    publishers,
    heard,
    looks: () => looks,
    setPublished: (value: boolean | Error) => {
      isPublished = value
    },
    follow: (documents: readonly string[]) => feed.follow(documents, listener),
  }
}

const HELLO = '{"interface":"1.0","event":"hello","documents":[{"document":"tasks","revision":"r1"},{"document":"inbox","revision":"i1"}]}\n'
const CHANGED = '{"interface":"1.0","event":"changed","documents":[{"document":"tasks","revision":"r2"}]}\n'

describe('eventsWords', () => {
  test('follows the documents in one comma list, as JSON, asking as the read does', () => {
    expect(eventsWords(['tasks', 'inbox'], ASKER)).toEqual(['events', '--json', '--documents', 'tasks,inbox', '--session', 'api', '--conversation', 'c-1'])
    expect(eventsWords(['tasks'], { session: null, conversation: 'c 1;x' })).toEqual(['events', '--json', '--documents', 'tasks'])
  })
})

describe('followable', () => {
  test('leaves the inbox out when no session is named, as teamrig refuses a stream asking for it then', () => {
    expect(followable(['tasks', 'inbox'], ASKER)).toEqual(['tasks', 'inbox'])
    expect(followable(['tasks', 'inbox'], { session: null, conversation: 'c-1' })).toEqual(['tasks'])
  })
})

describe('spawnFeed', () => {
  test('with no session asked as, follows the documents but the inbox; with only the inbox, starts nothing', async () => {
    const some = rig(FOUND, { session: null, conversation: 'c-1' })
    some.follow(['tasks', 'inbox'])
    const none = rig(FOUND, { session: null, conversation: 'c-1' })
    none.follow(['inbox'])
    await settle()
    expect(some.children.map(child => child.argv)).toEqual([['node', 'cli/teamrig.js', 'events', '--json', '--documents', 'tasks', '--conversation', 'c-1']])
    expect([none.children.length, none.heard]).toEqual([0, ['end unavailable']])
  })

  test('starts the CLI following the documents, and reads frames from pieces cut anywhere', async () => {
    const { children, heard, follow } = rig()
    follow(['tasks', 'inbox'])
    await settle()
    expect(children.map(child => child.argv)).toEqual([['node', 'cli/teamrig.js', 'events', '--json', '--documents', 'tasks,inbox', '--session', 'api', '--conversation', 'c-1']])
    const child = children[0]
    if (child === undefined) throw new Error('no child started')
    child.write(HELLO.slice(0, 30))
    child.write(HELLO.slice(30) + CHANGED.slice(0, 10))
    child.write('a warning\n', 'stderr')
    child.write(CHANGED.slice(10))
    await settle()
    expect(heard).toEqual(['hello tasks@r1,inbox@i1', 'changed tasks@r2'])
  })

  test('a stdout line that is no frame is told as a problem, and the frames around it are still read', async () => {
    const { children, heard, follow } = rig()
    follow(['tasks'])
    await settle()
    children[0]?.write(HELLO + 'not a frame\n' + CHANGED)
    await settle()
    expect(heard).toHaveLength(3)
    expect(heard[0]).toBe('hello tasks@r1,inbox@i1')
    expect(heard[1]?.startsWith('problem ')).toBe(true)
    expect(heard[2]).toBe('changed tasks@r2')
  })

  test('a stream that said hello and then ended is ended, whatever its code', async () => {
    const { children, heard, follow } = rig()
    follow(['tasks'])
    await settle()
    children[0]?.write(HELLO)
    children[0]?.end({ code: 1, signal: null })
    await settle()
    expect(heard).toEqual(['hello tasks@r1,inbox@i1', 'end ended'])
  })

  test('an exit 0 with no hello is ended: a follower that saw its starter go', async () => {
    const { children, heard, follow } = rig()
    follow(['tasks'])
    await settle()
    children[0]?.end({ code: 0, signal: null })
    await settle()
    expect(heard).toEqual(['end ended'])
  })

  test('a non-zero exit before any hello is unavailable, told with what it wrote to stderr', async () => {
    const { children, heard, follow } = rig()
    follow(['tasks'])
    await settle()
    children[0]?.write('Error: unknown command "events"\n', 'stderr')
    children[0]?.end({ code: 2, signal: null })
    await settle()
    expect(heard).toEqual(['problem teamrig events: Error: unknown command "events"', 'end unavailable'])
  })

  test('with nothing on stderr the exit or the signal says why; stderr is kept to its bound', async () => {
    const coded = rig()
    coded.follow(['tasks'])
    await settle()
    coded.children[0]?.end({ code: 3, signal: null })
    const signalled = rig()
    signalled.follow(['tasks'])
    await settle()
    signalled.children[0]?.end({ code: null, signal: 'SIGTERM' })
    const loud = rig()
    loud.follow(['tasks'])
    await settle()
    loud.children[0]?.write('x'.repeat(STDERR_KEPT_CHARS * 2), 'stderr')
    loud.children[0]?.end({ code: 1, signal: null })
    await settle()
    expect(coded.heard).toEqual(['problem teamrig events exited 3', 'end unavailable'])
    expect(signalled.heard).toEqual(['problem teamrig events ended by SIGTERM', 'end unavailable'])
    expect(loud.heard[0]?.length).toBe('problem teamrig events: '.length + STDERR_KEPT_CHARS)
  })

  test('a child that cannot start is unavailable; one that breaks after a piece is ended', async () => {
    const unstarted = rig()
    unstarted.follow(['tasks'])
    await settle()
    unstarted.children[0]?.fail(new Error('ENOENT'))
    const broken = rig()
    broken.follow(['tasks'])
    await settle()
    broken.children[0]?.write(HELLO)
    broken.children[0]?.fail(new Error('pipe closed'))
    await settle()
    expect(unstarted.heard).toEqual(['problem teamrig events could not start: ENOENT', 'end unavailable'])
    expect(broken.heard).toEqual(['hello tasks@r1,inbox@i1', 'end ended'])
  })

  test('a spawn that throws at once is unavailable and told why, so the refresher polls (T5189)', async () => {
    const heard: string[] = []
    const feed = spawnFeed({
      spawn: () => {
        throw new Error('EINVAL')
      },
      cli: () => Promise.resolve(FOUND),
      asker: () => ASKER,
      isPublished: () => Promise.resolve(false),
    })
    feed.follow(['tasks'], {
      onFrame: frame => heard.push(frame.event),
      onProblem: reason => heard.push(`problem ${reason}`),
      onEnd: end => heard.push(`end ${end}`),
    })
    await settle()
    expect(heard).toEqual(['problem teamrig events could not start: EINVAL', 'end unavailable'])
  })

  test('a missing CLI starts nothing and is unavailable; a failed look for it says why', async () => {
    const missing = rig({ kind: 'missing', problem: 'no teamrig' })
    missing.follow(['tasks'])
    const failed = rig(new Error('EACCES'))
    failed.follow(['tasks'])
    await settle()
    expect([missing.children.length, missing.heard]).toEqual([0, ['end unavailable']])
    expect([failed.children.length, failed.heard]).toEqual([0, ['problem cannot find the teamrig CLI: EACCES', 'end unavailable']])
  })

  test('stop returns the stream, which kills the child, once; the listener hears nothing after it', async () => {
    const { children, heard, follow } = rig()
    const handle = follow(['tasks'])
    await settle()
    children[0]?.write(HELLO)
    await settle()
    handle.stop()
    handle.stop()
    children[0]?.write(CHANGED)
    await settle()
    expect([children[0]?.returns, heard]).toEqual([1, ['hello tasks@r1,inbox@i1']])
  })

  test('a follow after an update ended the last runs the CLI installed now, never the one the tab first found (T5859)', async () => {
    const list = 'D:/profile/.claude/plugins/installed_plugins.json'
    const oldMain = 'D:/plugins/teamrig/0.1.0/dist/cli/main.js'
    const newMain = 'D:/plugins/teamrig/0.2.0/dist/cli/main.js'
    const listOf = (install: string): string => JSON.stringify({ version: 2, plugins: { 'teamrig@teamrig': [{ installPath: install }] } })
    const files = new Map<string, string>([
      [list, listOf('D:/plugins/teamrig/0.1.0')],
      [oldMain, ''],
      [newMain, ''],
    ])
    const holder = await CliHolder.start(() =>
      findTeamrigCli(
        {
          exists: async path => files.has(path),
          read: async path => files.get(path) ?? Promise.reject(new Error(`ENOENT: ${path}`)),
        },
        { configDir: undefined, home: 'D:/profile', path: undefined },
      ),
    )
    const children: ScriptedChild[] = []
    const heard: string[] = []
    const feed = spawnFeed({
      spawn: request => {
        const child = new ScriptedChild(request.argv)
        if (request.argv.includes('--publish')) refusePublish(child)
        else children.push(child)
        return child.stream
      },
      cli: () => holder.refind(),
      asker: () => ASKER,
      isPublished: () => Promise.resolve(false),
    })
    const listener = {
      onFrame: (frame: FeedFrame) => heard.push(frame.event),
      onProblem: (reason: string) => heard.push(`problem ${reason}`),
      onEnd: (end: FeedEnd) => heard.push(`end ${end}`),
    }
    feed.follow(['tasks'], listener)
    await settle()
    // The update installs the new version and the plugin list names it; the newer teamrig ends the old follower.
    files.set(list, listOf('D:/plugins/teamrig/0.2.0'))
    children[0]?.write(HELLO)
    children[0]?.end({ code: 0, signal: null })
    await settle()
    feed.follow(['tasks'], listener)
    await settle()
    expect(heard).toEqual(['hello', 'end ended'])
    expect(children.map(child => child.argv[1])).toEqual([oldMain, newMain])
    expect(holder.current()).toEqual({ kind: 'found', main: newMain })
  })

  test('a stop before the CLI is found starts no child', async () => {
    const { children, publishers, heard, follow } = rig()
    follow(['tasks']).stop()
    await settle()
    expect([children.length, publishers.length, heard]).toEqual([0, 0, []])
  })
})

describe('spawnFeed publishing the team (T5655)', () => {
  test('publishWords asks for no documents, session or conversation', () => {
    expect(publishWords()).toEqual(['events', '--json', '--publish'])
  })

  test('with no live publisher, starts one and reads its frames; it ends ended like any stream', async () => {
    const { children, publishers, heard, follow } = rig(FOUND, ASKER, true)
    follow(['tasks', 'inbox'])
    await settle()
    expect([publishers.map(child => child.argv), children.length]).toEqual([[['node', 'cli/teamrig.js', 'events', '--json', '--publish']], 0])
    publishers[0]?.write(HELLO)
    publishers[0]?.end({ code: 0, signal: null })
    await settle()
    expect(heard).toEqual(['hello tasks@r1,inbox@i1', 'end ended'])
  })

  test("another tab's live publisher hands over at once: nothing is started", async () => {
    const { children, publishers, heard, setPublished, follow } = rig(FOUND, ASKER, true)
    setPublished(true)
    follow(['tasks'])
    await settle()
    expect([publishers.length, children.length, heard]).toEqual([0, 0, ['end handed-over']])
  })

  test('a look at the index that fails is taken as no publisher', async () => {
    const { publishers, heard, setPublished, follow } = rig(FOUND, ASKER, true)
    setPublished(new Error('EBUSY'))
    follow(['tasks'])
    await settle()
    expect([publishers.length, heard]).toEqual([1, []])
  })

  test('a publisher teamrig ends for another, before or after its hello, hands over', async () => {
    const lost = rig(FOUND, ASKER, true)
    lost.follow(['tasks'])
    await settle()
    lost.publishers[0]?.write('ENDED another events --publish serves team core; read what it publishes\n', 'stderr')
    lost.publishers[0]?.end({ code: 0, signal: null })
    const taken = rig(FOUND, ASKER, true)
    taken.follow(['tasks'])
    await settle()
    taken.publishers[0]?.write(HELLO)
    taken.publishers[0]?.write('ENDED another events --publish took team core over\n', 'stderr')
    taken.publishers[0]?.end({ code: 0, signal: null })
    await settle()
    expect(lost.heard).toEqual(['end handed-over'])
    expect(taken.heard).toEqual(['hello tasks@r1,inbox@i1', 'end handed-over'])
  })

  test('a teamrig that refuses --publish is followed plain at once, and not asked to publish again', async () => {
    const { children, publishers, heard, looks, follow } = rig()
    follow(['tasks', 'inbox'])
    await settle()
    expect(children.map(child => child.argv)).toEqual([['node', 'cli/teamrig.js', 'events', '--json', '--documents', 'tasks,inbox', '--session', 'api', '--conversation', 'c-1']])
    children[0]?.write(HELLO)
    children[0]?.end({ code: 0, signal: null })
    await settle()
    follow(['tasks'])
    await settle()
    expect([publishers.length, looks(), children.length]).toEqual([1, 1, 2])
    expect(heard).toEqual(['hello tasks@r1,inbox@i1', 'end ended'])
  })

  test('a publisher that cannot start is unavailable and told why, with no plain follower after it', async () => {
    const { children, publishers, heard, follow } = rig(FOUND, ASKER, true)
    follow(['tasks'])
    await settle()
    publishers[0]?.fail(new Error('ENOENT'))
    await settle()
    expect([children.length, heard]).toEqual([0, ['problem teamrig events could not start: ENOENT', 'end unavailable']])
  })

  test('stop returns the publisher, and the listener hears nothing after it', async () => {
    const { publishers, heard, follow } = rig(FOUND, ASKER, true)
    const handle = follow(['tasks'])
    await settle()
    publishers[0]?.write(HELLO)
    await settle()
    handle.stop()
    publishers[0]?.write(CHANGED)
    await settle()
    expect([publishers[0]?.returns, heard]).toEqual([1, ['hello tasks@r1,inbox@i1']])
  })
})
