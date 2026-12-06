const test = require('node:test');
const assert = require('node:assert/strict');

const api = require('../../api-client.js');

test('reads both current and fallback auth cookies', () => {
  assert.equal(api.tokenFromCookieString('x=1; auth:token=abc123; y=2'), 'abc123');
  assert.equal(api.tokenFromCookieString('auth:server-token=Bearer%20fallback-token'), 'fallback-token');
});

test('rewrites legacy same-origin API URLs but leaves site pages alone', () => {
  assert.equal(
    api.resolveUrl('/api/v2/users/current/', 'https://remanga.org'),
    'https://api.remanga.org/api/v2/users/current/'
  );
  assert.equal(
    api.resolveUrl('https://remanga.org/api/battlepass/current/'),
    'https://api.remanga.org/api/battlepass/current/'
  );
  assert.equal(
    api.resolveUrl('/guild/example/posts', 'https://remanga.org'),
    'https://remanga.org/guild/example/posts'
  );
});

test('page requests use a fresh cookie token and Bearer authorization', async () => {
  const originalDocument = globalThis.document;
  const originalFetch = globalThis.fetch;
  let captured = null;
  globalThis.document = { cookie: 'auth:token=live-token' };
  globalThis.fetch = async (url, options) => {
    captured = { url, authorization: options.headers.get('Authorization') };
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    await api.fetch('/api/v2/users/current/', {}, { siteOrigin: 'https://remanga.org' });
    assert.deepEqual(captured, {
      url: 'https://api.remanga.org/api/v2/users/current/',
      authorization: 'Bearer live-token'
    });
  } finally {
    globalThis.document = originalDocument;
    globalThis.fetch = originalFetch;
  }
});

test('service worker reads auth from browser cookies without extension storage', async () => {
  const originalDocument = globalThis.document;
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  delete globalThis.document;
  globalThis.chrome = {
    runtime: {},
    cookies: {
      get(details, callback) {
        callback(details.name === 'auth:token' ? { value: 'profile-token' } : null);
      }
    }
  };
  let authorization = '';
  globalThis.fetch = async (_url, options) => {
    authorization = options.headers.get('Authorization');
    return new Response('{}', { status: 200 });
  };
  try {
    await api.fetch('/api/battlepass/current/', {}, { siteOrigin: 'https://remanga.org' });
    assert.equal(authorization, 'Bearer profile-token');
  } finally {
    globalThis.document = originalDocument;
    globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  }
});
