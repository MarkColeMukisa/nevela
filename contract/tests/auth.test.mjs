// Signing in, the signed-in person, and a sign-in's tokens from first to last. The riskiest part
// to build again: Laravel Rust has sessions, not Sanctum's tokens.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, expectStatus, fixture, isIsoDate } from '../lib.mjs';

const sam = fixture.users.sessions;
const signIn = (person = sam, password = fixture.password) => call('POST', '/auth/token', { body: { email: person.email, password } });

test('the sign-in settings are public', async () => {
  const response = await call('GET', '/auth/config');
  expectStatus(response, 200, 'GET auth/config');
  for (const key of ['registration', 'magicLink', 'emailCode', 'passkeys']) {
    assert.equal(typeof response.json[key], 'boolean', `auth/config ${key}`);
  }
  assert.ok(Array.isArray(response.json.social), 'auth/config social is a list');
});

test('a wrong password is refused, and says nothing about whether the account exists', async () => {
  const wrong = await signIn(sam, 'not-the-password');
  expectStatus(wrong, 401, 'a wrong password');
  assert.equal(wrong.json.code, 'INVALID_EMAIL_OR_PASSWORD');
  assert.equal(typeof wrong.json.error, 'string');

  const nobody = await signIn({ email: 'nobody-here@example.test' }, 'not-the-password');
  expectStatus(nobody, 401, 'an unknown email');
  assert.deepEqual(nobody.json, wrong.json, 'an unknown email answers exactly as a wrong password');
});

test('signing in gives an access token, a refresh token and who signed in', async () => {
  const response = await signIn();
  expectStatus(response, 201, 'signing in');
  const { token, refreshToken, expiresAt, refreshExpiresAt, user } = response.json;
  assert.ok(typeof token === 'string' && token.length >= 20, 'an access token');
  assert.ok(typeof refreshToken === 'string' && refreshToken.length >= 32, 'a refresh token');
  assert.notEqual(token, refreshToken);
  assert.ok(isIsoDate(expiresAt) && Date.parse(expiresAt) > Date.now(), 'the access token expires later');
  assert.ok(isIsoDate(refreshExpiresAt) && Date.parse(refreshExpiresAt) > Date.parse(expiresAt), 'the refresh token outlives it');
  assert.equal(user.email, sam.email);
  assert.equal(user.name, sam.name);
  assert.equal(typeof user.id, 'string', 'ids are strings');
  assert.equal(user.role, 'ADMIN');
  assert.deepEqual(user.roles, ['ADMIN']);
  assert.ok(user.permissions.includes('products.create'), 'an administrator may create products');
  assert.equal(user.isAdmin, true);
  assert.equal(user.staff, true);
  assert.equal('password' in user, false, 'the password hash is never sent');
});

test('the signed-in person, and nobody without a token', async () => {
  const { token } = (await signIn()).json;
  const me = await call('GET', '/auth/me', { token });
  expectStatus(me, 200, 'GET auth/me');
  assert.equal(me.json.user.email, sam.email);
  assert.equal(typeof me.json.session.id, 'string', 'which device is asking');

  const without = await call('GET', '/auth/me');
  expectStatus(without, 401, 'GET auth/me without a token');
  assert.equal(typeof without.json.error, 'string');

  const forged = await call('GET', '/auth/me', { token: `${token}x` });
  expectStatus(forged, 401, 'GET auth/me with a changed token');
});

test('a refresh token is swapped for a new pair, and works once', async () => {
  const first = (await signIn()).json;
  const refreshed = await call('POST', '/auth/refresh', { body: { refreshToken: first.refreshToken } });
  expectStatus(refreshed, 200, 'refreshing');
  assert.ok(refreshed.json.token && refreshed.json.token !== first.token, 'a new access token');
  assert.ok(refreshed.json.refreshToken && refreshed.json.refreshToken !== first.refreshToken, 'a new refresh token');
  assert.ok(isIsoDate(refreshed.json.expiresAt));
  expectStatus(await call('GET', '/auth/me', { token: refreshed.json.token }), 200, 'the new access token');

  // Sent again at once, as a second request that set out at the same moment would: an access
  // token, but no refresh token, so the new one stays the only one.
  const again = await call('POST', '/auth/refresh', { body: { refreshToken: first.refreshToken } });
  expectStatus(again, 200, 'the same refresh token again, at once');
  assert.ok(again.json.token, 'an access token');
  assert.equal(again.json.refreshToken ?? null, null, 'and no refresh token');
});

test('a refresh token used again after being replaced twice ends the sign-in for everyone holding it', async () => {
  const first = (await signIn()).json;
  const second = (await call('POST', '/auth/refresh', { body: { refreshToken: first.refreshToken } })).json;
  const third = (await call('POST', '/auth/refresh', { body: { refreshToken: second.refreshToken } })).json;
  expectStatus(await call('GET', '/auth/me', { token: third.token }), 200, 'the newest access token');

  const replayed = await call('POST', '/auth/refresh', { body: { refreshToken: first.refreshToken } });
  expectStatus(replayed, 401, 'an old refresh token');
  assert.equal(replayed.json.code, 'SESSION_REPLAYED');

  expectStatus(await call('GET', '/auth/me', { token: third.token }), 401, 'the newest access token, after the replay');
  const newest = await call('POST', '/auth/refresh', { body: { refreshToken: third.refreshToken } });
  expectStatus(newest, 401, 'the newest refresh token, after the replay');
});

test('a refresh token nobody issued is refused', async () => {
  for (const refreshToken of ['made-up-refresh-token-0123456789abcdef', '', 42]) {
    const response = await call('POST', '/auth/refresh', { body: { refreshToken } });
    expectStatus(response, 401, `refreshing with ${JSON.stringify(refreshToken)}`);
    assert.equal(response.json.code, 'SESSION_REVOKED');
  }
});

test('signing out ends the access token and the refresh token', async () => {
  const pair = (await signIn()).json;
  const out = await call('DELETE', '/auth/token', { token: pair.token });
  expectStatus(out, 204, 'signing out');
  expectStatus(await call('GET', '/auth/me', { token: pair.token }), 401, 'the access token after signing out');
  const refreshed = await call('POST', '/auth/refresh', { body: { refreshToken: pair.refreshToken } });
  expectStatus(refreshed, 401, 'the refresh token after signing out');
});

test('guessing passwords is slowed down', async () => {
  const lim = fixture.users.limits;
  let limited = null;
  for (let i = 0; i < 12 && !limited; i++) {
    const response = await signIn(lim, `wrong-${i}`);
    if (response.status === 429) limited = response;
    else expectStatus(response, 401, `wrong password ${i + 1}`);
  }
  assert.ok(limited, 'a 429 within 12 wrong passwords a minute');
  assert.ok(Number(limited.headers.get('retry-after')) > 0, 'with a Retry-After header');
});
