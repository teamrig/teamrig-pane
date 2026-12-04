// A followed child a spec writes for, as `$.process.spawn` or the UI's process port streams one
// (hooks/spawn-stream.ts): each item written is what the stream's next pull answers.
import type { SpawnChunk, SpawnEnd, SpawnStream } from '../hooks/spawn-stream'

type Item = { readonly kind: 'chunk'; readonly chunk: SpawnChunk } | { readonly kind: 'end'; readonly end: SpawnEnd } | { readonly kind: 'fail'; readonly error: Error }

/** A child the test writes for: each item is what its stream's next pull answers; `returns` counts `return()` calls. */
export class ScriptedChild {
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
