// How the pane reads a team config: teamrig's own parser, with the person's home folder for the `~/` paths the
// config names (teamrig expands them as it reads, T6105). One reader per home, so every config read of one session
// expands its paths alike.
import { parseConfigText, type ConfigRead } from './core/read/index'

/** A team config's text read as teamrig reads it. */
export type ConfigReader = (text: string) => ConfigRead

/**
 * The reader for the person's `home` (USERPROFILE or HOME). With no home known, a `~` path stays as written: core's
 * expansion puts `home` in place of the `~`, so `~` itself keeps it, which is how the pane read such a path before
 * teamrig's parser expanded them.
 */
export function configReader(home: string | null): ConfigReader {
  const at = home ?? '~'
  return text => parseConfigText(text, at)
}
