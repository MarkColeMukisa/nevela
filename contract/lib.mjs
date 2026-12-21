// What every contract test uses: the API's address, requests, signing in, and names no other
// test uses. Nothing here knows which backend answers: only HTTP.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';

export const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:8765/api').replace(/\/$/, '');
export const fixture = JSON.parse(fs.readFileSync(new URL('./fixture.json', import.meta.url), 'utf8'));

/** A request to the API. The body is JSON when it is an object. */
export async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(BASE_URL + path, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    // A backend that stops answering fails the test, instead of the run waiting for ever.
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json = null;
  if (text !== '') {
    try {
      json = JSON.parse(text);
    } catch {
      assert.fail(`${method} ${path} answered ${res.status} with something that isn't JSON: ${text.slice(0, 200)}`);
    }
  }
  return { status: res.status, headers: res.headers, json };
}

/** The status, with what came back when it isn't the one expected. */
export function expectStatus(response, status, what) {
  assert.equal(response.status, status, `${what}: expected ${status}, got ${response.status} ${JSON.stringify(response.json)?.slice(0, 400)}`);
}

/** Signs in as one of the fixture's people, once per test file. Each file signs in its own way otherwise. */
const signedIn = new Map();
export async function tokenFor(who) {
  if (!signedIn.has(who)) {
    const person = fixture.users[who];
    const response = await call('POST', '/auth/token', { body: { email: person.email, password: fixture.password } });
    expectStatus(response, 201, `signing in as ${who}`);
    signedIn.set(who, response.json.token);
  }
  return signedIn.get(who);
}

/** A name, slug or code no other test or run has used. */
export const unique = (prefix) => `${prefix}-${randomUUID().slice(0, 8)}`;

/** The validation problem for a field, from a 422's issues. */
export const issueFor = (response, path) => response.json?.issues?.find((issue) => issue.path === path);

export const isIsoDate = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
