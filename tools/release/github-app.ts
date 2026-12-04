import { createSign } from 'node:crypto';
import { isRecord, type JsonRecord } from '../lib/guards.ts';

/**
 * The teamrig-release-pr App's short-lived token, which release.yml opens and updates the release pull request with
 * (T5833, ported from teamrig's tools/release/release-merge.ts): a pull request the job's own token writes starts no
 * workflow, so its required check never reports; one the App writes runs ci like a member's.
 * - `mintAppToken` signs a JWT with the App key and asks for an installation token for this repository alone, with
 *   contents and pull requests write and nothing else, valid for GitHub's hour at most.
 * - `revokeAppToken` ends it at once; a refusal is only `false`, as the token lapses within the hour anyway.
 * Errors name the method, the path without its query and the status, never a body or a token.
 */

export type Method = 'GET' | 'POST' | 'DELETE';

export interface ApiRequest {
  readonly method: Method;
  /** The path from the API root, with its query, such as `/repos/o/r/installation`. */
  readonly path: string;
  readonly token: string;
  readonly body?: JsonRecord;
}

/** One GitHub REST call: resolves to the parsed JSON body (null for an empty one) and rejects on any status but 2xx. */
export type GitHubApi = (request: ApiRequest) => Promise<unknown>;

/** The fetch the real `GitHubApi` calls, narrowed to what it uses. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface AppKey {
  readonly appId: number;
  readonly privateKey: string;
}

export interface TokenDeps {
  readonly api: GitHubApi;
  readonly nowSeconds: () => number;
}

/** The REST API over `fetch`; an error names the method, the path without its query and the status, nothing more. */
export function fetchGitHubApi(fetchFn: Fetch, root = 'https://api.github.com'): GitHubApi {
  return async ({ method, path, token, body }) => {
    const headers: Record<string, string> = {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'user-agent': 'teamrig-pane-release',
      'x-github-api-version': '2022-11-28',
    };
    const init: RequestInit = body === undefined ? { method, headers } : { method, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) };
    const response = await fetchFn(`${root}${path}`, init);
    const text = await response.text();
    if (!response.ok) throw new Error(`GitHub answered ${method} ${path.split('?')[0] ?? path} with ${response.status}`);
    if (text === '') return null;
    const parsed: unknown = JSON.parse(text);
    return parsed;
  };
}

function recordOf(value: unknown, what: string): JsonRecord {
  if (!isRecord(value)) throw new Error(`GitHub's ${what} is not an object`);
  return value;
}

function fieldString(record: JsonRecord, key: string, what: string): string {
  const value = record[key];
  if (typeof value !== 'string') throw new Error(`GitHub's ${what}.${key} is not a string`);
  return value;
}

function fieldNumber(record: JsonRecord, key: string, what: string): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`GitHub's ${what}.${key} is not a whole number`);
  return value;
}

/** A JWT the GitHub App signs for itself (RS256), valid from a minute ago, for nine minutes, under the ten GitHub allows. */
export function appJwt(appId: number, privateKey: string, nowSeconds: number): string {
  const part = (value: JsonRecord): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: appId })}`;
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(privateKey, 'base64url')}`;
}

/**
 * An installation token of the App for `repo` (`owner/name`) alone, with contents and pull requests write and nothing
 * else, valid for GitHub's hour unless `revokeAppToken` ends it first. Rejects when GitHub refuses or answers oddly.
 */
export async function mintAppToken(repo: string, key: AppKey, deps: TokenDeps): Promise<string> {
  const jwt = appJwt(key.appId, key.privateKey, deps.nowSeconds());
  const installation = recordOf(await deps.api({ method: 'GET', path: `/repos/${repo}/installation`, token: jwt }), 'installation');
  const minted = recordOf(
    await deps.api({
      method: 'POST',
      path: `/app/installations/${fieldNumber(installation, 'id', 'installation')}/access_tokens`,
      token: jwt,
      body: { repositories: [repo.split('/')[1] ?? repo], permissions: { contents: 'write', pull_requests: 'write' } },
    }),
    'access token',
  );
  return fieldString(minted, 'token', 'access token');
}

/** Ends an installation token at once; false when GitHub refused, as the token then lapses within the hour anyway. */
export async function revokeAppToken(api: GitHubApi, token: string): Promise<boolean> {
  return api({ method: 'DELETE', path: '/installation/token', token }).then(
    () => true,
    () => false,
  );
}
