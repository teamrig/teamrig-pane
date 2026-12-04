import { appendFileSync } from 'node:fs';
import { EXIT_CLEAN } from '../lib/exit.ts';
import { fetchGitHubApi, type AppKey, type Fetch, type GitHubApi, type TokenDeps } from './github-app.ts';

/**
 * The teamrig-release-pr App token release.yml opens and updates the release pull request with (T5833), run by
 * app-token-cli.ts, every value read from the environment and every effect passed in.
 * - `mintCommand`: masks a token of the App for this repository alone (contents and pull requests write, an hour at
 *   most) in the job's log, then writes it to GITHUB_OUTPUT as `token`.
 * - `revokeCommand`: ends that token at once; a refusal is only a warning, as the token lapses within the hour anyway.
 * A missing or malformed value throws, which the CLI exits 2 on, before the key is used.
 */

export type Env = Readonly<Record<string, string | undefined>>;

const DIGITS = /^\d+$/;

/** The clock the App token is signed by, in whole seconds since the epoch. */
export function epochSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** `name`'s value in `env`, which must be set, not empty, and match `pattern` when one is given; else it throws. */
export function envValue(env: Env, name: string, pattern?: RegExp): string {
  const value = env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  if (pattern !== undefined && !pattern.test(value)) throw new Error(`${name} is not in the form ${pattern.source}`);
  return value;
}

export interface MintCommandDeps {
  readonly mint: (repo: string, key: AppKey, deps: TokenDeps) => Promise<string>;
  readonly fetchFn: Fetch;
  readonly nowSeconds: () => number;
  readonly out: (line: string) => void;
}

export interface RevokeCommandDeps {
  readonly revoke: (api: GitHubApi, token: string) => Promise<boolean>;
  readonly fetchFn: Fetch;
  readonly out: (line: string) => void;
}

const apiRoot = (env: Env): string | undefined => env['GITHUB_API_URL'] || undefined;

export async function mintCommand(env: Env, deps: MintCommandDeps): Promise<number> {
  const repo = envValue(env, 'GITHUB_REPOSITORY');
  const output = envValue(env, 'GITHUB_OUTPUT');
  const key: AppKey = { appId: Number(envValue(env, 'APP_ID', DIGITS)), privateKey: envValue(env, 'APP_KEY') };
  const token = await deps.mint(repo, key, { api: fetchGitHubApi(deps.fetchFn, apiRoot(env)), nowSeconds: deps.nowSeconds });
  // The mask goes first: from this line on the runner hides the token wherever a later step would print it.
  deps.out(`::add-mask::${token}`);
  appendFileSync(output, `token=${token}\n`);
  deps.out(`minted a teamrig-release-pr token for ${repo}: contents and pull requests write, an hour at most`);
  return EXIT_CLEAN;
}

export async function revokeCommand(env: Env, deps: RevokeCommandDeps): Promise<number> {
  const token = envValue(env, 'TOKEN');
  const revoked = await deps.revoke(fetchGitHubApi(deps.fetchFn, apiRoot(env)), token);
  deps.out(revoked ? 'the teamrig-release-pr token was revoked' : '::warning::the teamrig-release-pr token could not be revoked: it expires within the hour');
  return EXIT_CLEAN;
}
