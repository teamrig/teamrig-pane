// teamrig's own dependency tree over a fold of the register, for the specs alone: what the fake teamrig builds the
// `plan` document from (served-plan.ts), and what a spec compares the pane's drawn order and ranks against. The pane
// itself builds no such tree since T4759: it reads the plan teamrig serves (hooks/plan-tree.ts), and since T6183 it
// reads no goals or spend either, so a spec hands in the ones teamrig's ranking would read.
import { storedSizing, TaskTree, treeRanking, type StoredSpend, type Task, type TreeRanking } from '../hooks/core/read/index'
import type { SlicedGoal } from '../hooks/core/register/focus'
import { zoneNamed } from '../hooks/zone'
import type { RankFocus, TaskRow } from '../types'

/** The goals of a team's tree as teamrig's ranking reads them, by tag: each one's parent, rank and open slice. */
export type FoldGoals = Readonly<Record<string, SlicedGoal>>

/** No spend read: every task sized by its own size alone, an unsized one by the default size. */
export const NO_SPEND: StoredSpend = { spentPct: {}, likeMedians: [] }

/**
 * A task another register of the team tree holds (one numbering across the tree), with that register's team: what
 * teamrig's TaskTree reads a need the fold's own tasks lack from (core register/tree.ts TaskElsewhere).
 */
export type TaskElsewhere = { readonly team: string; readonly task: Task }

/**
 * What the tree reads of a fold (types/index.d.ts Snapshot): its tasks, the tasks of the tree's other registers a
 * need may name (none unless given: the pane's snapshot holds none), its clock and zone, and what the ranking reads:
 * the focus keys, the owner's marker, and, unless a spec gives them, no goals and no spend.
 */
export type FoldSource = {
  readonly tasks: readonly TaskRow[]
  readonly elsewhere?: readonly TaskElsewhere[]
  readonly now: number
  readonly timeZone: string
  readonly focus: RankFocus
  readonly ownerSource: string
  readonly goals?: FoldGoals
  readonly spend?: StoredSpend
}

/**
 * The ranking teamrig builds for the fold: a task is sized as `teamrig list` sizes it, its own size or its like
 * tasks' median less what it spent.
 */
export function rankingOf(fold: FoldSource): TreeRanking {
  return treeRanking({
    focus: fold.focus,
    ownerSource: fold.ownerSource,
    goals: new Map(Object.entries(fold.goals ?? {})),
    sizing: storedSizing(fold.spend ?? NO_SPEND, fold.focus),
  })
}

/** teamrig's tree of the fold's tasks at its clock in its zone, ranked as `teamrig list` ranks them. */
export function foldTreeOf(fold: FoldSource): TaskTree<TaskRow> {
  return new TaskTree(
    new Map(fold.tasks.map(task => [task.id, task])),
    new Date(fold.now),
    zoneNamed(fold.timeZone),
    undefined,
    new Map((fold.elsewhere ?? []).map(away => [away.task.id, away])),
    rankingOf(fold),
  )
}
