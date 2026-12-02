// The port a followed child is read through: the engine's `$.process.spawn` in the dock, ui/processes.ts in the
// dedicated UI (T5066). It imports nothing, so ui/processes.ts, which tools/ types under NodeNext, can name it
// without pulling the hooks it feeds into that program.

export type SpawnChunk = { readonly stream: 'stdout' | 'stderr'; readonly text: string }
export type SpawnEnd = { readonly code: number | null; readonly signal: string | null }
/**
 * A child's output as `$.process.spawn` streams it: the pieces, then how it ended. Only the two calls the feed makes:
 * the engine's async generator is one, and a test's fake needs no generator to patch.
 */
export type SpawnStream = {
  next: () => Promise<IteratorResult<SpawnChunk, SpawnEnd>>
  return: (value: SpawnEnd) => Promise<IteratorResult<SpawnChunk, SpawnEnd>>
}
