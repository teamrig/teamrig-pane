// The plugin's own name, in one place: the dock's id, its slash command and the name its lines give it. The $.state
// atoms in register.tsx write it out as a literal, which the engine's scan reads.

/** The plugin's name in its marketplace. */
export const PLUGIN = 'teamrig-pane'

/**
 * The plugin this one stands down for when both are loaded (successor.ts): none here; the teamrig-pane copy names
 * teamrig-ui, written in by tools/release/old-name.ts.
 */
export const SUCCESSOR: string | null = 'teamrig-ui'
