// The /teamrig-pane command: its name and its argument, parsed apart from the engine so every form is testable.
// The Claude Code dock's own: only it has a slash command and a fullscreen layout to dock in (`inlineReason`
// reads the engine's `CommandPresentation`), so this file is on the dock's side of the engine boundary.
import type { CommandPresentation } from 'claude-code'
import type { ViewMode } from '../types'
import type { KeysWords } from './find-field'
import { PLUGIN } from './identity'

/** The slash command the pane registers, kept apart from /teamrig, which the teamrig plugin itself uses. */
export const COMMAND = PLUGIN

/** What the command takes; `<session>` is a session's id or name. */
export const ARGUMENT_HINT = '[mine | all | auto | <session>]'

export const USAGE = `usage: /${COMMAND} ${ARGUMENT_HINT}`

/** What the dock tells a tab tied to no session ties it to one (rows.ts noSessionBlock): the command with a session. */
export const TIE_HINT = `/${COMMAND} <session>`

/** Esc in the dock, wherever the pane's keys are: Claude Code gives them back to its prompt. */
const TO_CLAUDE = 'Esc: to Claude'

/**
 * The dock's words on the keys (find-field.ts KeysWords): the pane shares them with Claude's prompt, which takes them
 * on Esc and gives them back on a click or the engine's own chord.
 */
export const KEYS_WORDS: KeysWords = {
  leave: { search: TO_CLAUDE, result: TO_CLAUDE, pane: TO_CLAUDE },
  away: 'Keys go to Claude · click the field to search',
  page: [
    { name: 'in', keys: 'ctrl+x tab', words: ', or a click: keys to the pane' },
    { name: 'out', keys: 'Esc', words: ': keys back to Claude' },
    { name: 'minimize', keys: 'ctrl+x x', words: ', or ✕: minimize the pane' },
  ],
}

/**
 * open: show the pane; mode: switch the view; auto: drop this session's pin and follow its
 * `inbox read` again; pin: show the session `word` names (an id or a name, looked up by session-roster.ts) in
 * this session from now on. The keywords come first, so a session named mine, all or auto is pinned by its id.
 */
export type PaneCommand = { kind: 'open' } | { kind: 'mode'; mode: ViewMode } | { kind: 'auto' } | { kind: 'pin'; word: string }

export function parsePaneArgs(args: string): PaneCommand {
  const word = args.trim().toLowerCase()
  if (word === '') return { kind: 'open' }
  if (word === 'mine' || word === 'all') return { kind: 'mode', mode: word }
  if (word === 'auto') return { kind: 'auto' }
  return { kind: 'pin', word }
}

/** The fullscreen layout docks a pane beside the transcript from this width (engine: `CommandPresentation`). */
export const DOCK_MIN_COLUMNS = 110

/** Why the pane will sit above the prompt instead of docking on the right, or null when it docks. */
export function inlineReason(presentation: CommandPresentation): string | null {
  if (!presentation.isFullscreen)
    return 'Shown above the prompt: this session runs on the main screen. The side dock needs the fullscreen layout ("tui": "fullscreen" in ~/.claude/settings.json, then restart or resume the session).'
  if (presentation.columns < DOCK_MIN_COLUMNS)
    return `Shown above the prompt: the terminal is ${presentation.columns} columns wide and the side dock needs ${DOCK_MIN_COLUMNS}. Widen or maximize the window, then /${COMMAND} again.`
  return null
}
