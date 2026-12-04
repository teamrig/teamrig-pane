import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';
import { appJwt, fetchGitHubApi, mintAppToken, revokeAppToken, type ApiRequest, type Fetch, type GitHubApi } from './github-app.ts';

const REPO = 'acme/tool';

/** A fake GitHub: answers by `METHOD path`, a value or an Error to reject, and records each call. */
class FakeGitHub {
  readonly calls: ApiRequest[] = [];
  private readonly routes = new Map<string, unknown>();

  on(method: string, path: string, answer: unknown): this {
    this.routes.set(`${method} ${path}`, answer);
    return this;
  }

  readonly api: GitHubApi = async (request) => {
    this.calls.push(request);
    const key = `${request.method} ${request.path}`;
    if (!this.routes.has(key)) throw new Error(`no fake answer for ${key}`);
    const answer = this.routes.get(key);
    if (answer instanceof Error) throw answer;
    return answer;
  };
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const KEY = { appId: 42, privateKey: PEM };

const app = (): FakeGitHub =>
  new FakeGitHub()
    .on('GET', `/repos/${REPO}/installation`, { id: 9 })
    .on('POST', '/app/installations/9/access_tokens', { token: 'install-token' })
    .on('DELETE', '/installation/token', null);

const mint = (github: FakeGitHub) => mintAppToken(REPO, KEY, { api: github.api, nowSeconds: () => 1_000 });

describe('appJwt', () => {
  it('signs an RS256 token the public key verifies, issued a minute back for nine minutes', () => {
    const [header = '', payload = '', signature = ''] = appJwt(42, PEM, 1_000).split('.');
    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString('utf8')), { alg: 'RS256', typ: 'JWT' });
    assert.deepEqual(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')), { iat: 940, exp: 1_540, iss: 42 });
    assert.ok(createVerify('RSA-SHA256').update(`${header}.${payload}`).verify(publicKey, signature, 'base64url'));
  });
});

describe('mintAppToken', () => {
  it('asks with the JWT for a token of this repository alone, with contents and pull requests write only', async () => {
    const github = app();
    assert.equal(await mint(github), 'install-token');
    assert.deepEqual(
      github.calls.map((call) => `${call.method} ${call.path}`),
      [`GET /repos/${REPO}/installation`, 'POST /app/installations/9/access_tokens'],
    );
    const [installation, minted] = github.calls;
    assert.equal(installation?.token, appJwt(42, PEM, 1_000));
    assert.equal(minted?.token, installation?.token);
    assert.deepEqual(minted?.body, { repositories: ['tool'], permissions: { contents: 'write', pull_requests: 'write' } });
  });

  it('rejects an installation answer without a whole-number id', async () => {
    await assert.rejects(mint(app().on('GET', `/repos/${REPO}/installation`, { id: '9' })), /GitHub's installation\.id is not a whole number/);
    await assert.rejects(mint(app().on('GET', `/repos/${REPO}/installation`, [9])), /GitHub's installation is not an object/);
  });

  it('rejects a mint GitHub answers without a token, or refuses', async () => {
    await assert.rejects(mint(app().on('POST', '/app/installations/9/access_tokens', { expires_at: 'soon' })), /GitHub's access token\.token is not a string/);
    await assert.rejects(mint(app().on('POST', '/app/installations/9/access_tokens', new Error('with 403'))), /with 403/);
  });
});

describe('revokeAppToken', () => {
  it('ends the token with the token itself', async () => {
    const github = app();
    assert.equal(await revokeAppToken(github.api, 'install-token'), true);
    assert.deepEqual(github.calls, [{ method: 'DELETE', path: '/installation/token', token: 'install-token' }]);
  });

  it('answers false when GitHub refuses, as the token lapses within the hour', async () => {
    assert.equal(await revokeAppToken(app().on('DELETE', '/installation/token', new Error('500')).api, 'install-token'), false);
  });
});

describe('fetchGitHubApi', () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const fake =
    (response: () => Response): Fetch =>
    async (url, init) => {
      seen.push({ url, init });
      return response();
    };

  it('sends the token and the JSON body, and parses the answer', async () => {
    const api = fetchGitHubApi(fake(() => new Response('{"ok":1}', { status: 200 })), 'https://api.test');
    assert.deepEqual(await api({ method: 'POST', path: '/x?y=1', token: 't', body: { a: 1 } }), { ok: 1 });
    const last = seen.at(-1);
    assert.equal(last?.url, 'https://api.test/x?y=1');
    assert.equal(last?.init.body, '{"a":1}');
    assert.deepEqual(last?.init.headers, {
      accept: 'application/vnd.github+json',
      authorization: 'Bearer t',
      'user-agent': 'teamrig-pane-release',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    });
  });

  it('sends no body or content type on a call without one, to the public API by default', async () => {
    const api = fetchGitHubApi(fake(() => new Response('[]', { status: 200 })));
    assert.deepEqual(await api({ method: 'GET', path: '/repos/a/b/installation', token: 't' }), []);
    const last = seen.at(-1);
    assert.equal(last?.url, 'https://api.github.com/repos/a/b/installation');
    assert.equal(last?.init.body, undefined);
  });

  it('answers null for an empty body', async () => {
    const api = fetchGitHubApi(fake(() => new Response(null, { status: 204 })));
    assert.equal(await api({ method: 'DELETE', path: '/installation/token', token: 't' }), null);
  });

  it('rejects any other status, naming the path without its query and never the body', async () => {
    const api = fetchGitHubApi(fake(() => new Response('{"message":"secret detail"}', { status: 404 })));
    await assert.rejects(api({ method: 'GET', path: '/repos/a/b/pulls?head=x', token: 't' }), { message: 'GitHub answered GET /repos/a/b/pulls with 404' });
  });
});
