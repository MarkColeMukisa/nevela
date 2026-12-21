// Who may do what: every request is checked against the person's roles, and nobody signed out
// gets anything. The editor's exact rights are read from the API, not assumed.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { call, expectStatus, tokenFor, unique } from '../lib.mjs';

let admin;
let categoryId;
before(async () => {
  admin = await tokenFor('admin');
  categoryId = (await call('POST', '/categories', { token: admin, body: { name: unique('Category'), slug: unique('category') } })).json.id;
});
const product = () => ({ name: unique('Product'), sku: unique('SKU'), price: 1, categoryId, active: true, kind: 'stock' });

test('nobody signed out reads or changes anything', async () => {
  const id = (await call('POST', '/products', { token: admin, body: product() })).json.id;
  const attempts = [
    ['GET', '/products'],
    ['GET', `/products/${id}`],
    ['POST', '/products', product()],
    ['PATCH', `/products/${id}`, { price: 2 }],
    ['DELETE', `/products/${id}`],
    ['GET', '/_nevela/activity'],
  ];
  for (const [method, path, body] of attempts) {
    const response = await call(method, path, { body });
    expectStatus(response, 401, `${method} ${path} signed out`);
    assert.equal(typeof response.json.error, 'string');
  }
  expectStatus(await call('GET', `/products/${id}`, { token: admin }), 200, 'the product is untouched');
});

test('a person without the permissions gets 403 for everything, and changes nothing', async () => {
  const user = await tokenFor('user');
  const me = (await call('GET', '/auth/me', { token: user })).json.user;
  assert.deepEqual(me.permissions, [], 'a USER holds no permissions here');
  assert.equal(me.isAdmin, false);

  const id = (await call('POST', '/products', { token: admin, body: product() })).json.id;
  const attempts = [
    ['GET', '/products'],
    ['GET', `/products/${id}`],
    ['POST', '/products', product()],
    ['PATCH', `/products/${id}`, { price: 2 }],
    ['DELETE', `/products/${id}`],
    ['GET', '/_nevela/activity'],
  ];
  for (const [method, path, body] of attempts) {
    const response = await call(method, path, { token: user, body });
    expectStatus(response, 403, `${method} ${path} as a USER`);
    assert.equal(typeof response.json.error, 'string');
  }
  const after = (await call('GET', `/products/${id}`, { token: admin })).json;
  assert.equal(after.price, 1, 'the product is unchanged');
});

test('each permission an editor holds opens exactly its own action', async () => {
  const editor = await tokenFor('editor');
  const held = new Set((await call('GET', '/auth/me', { token: editor })).json.user.permissions);
  const id = (await call('POST', '/products', { token: admin, body: product() })).json.id;

  const checks = [
    ['products.view', 'GET', `/products/${id}`, undefined, 200],
    ['products.edit', 'PATCH', `/products/${id}`, { price: 3 }, 200],
    ['products.create', 'POST', '/products', product(), 201],
    ['products.delete', 'DELETE', `/products/${id}`, undefined, 204],
  ];
  for (const [permission, method, path, body, allowed] of checks) {
    const response = await call(method, path, { token: editor, body });
    expectStatus(response, held.has(permission) ? allowed : 403, `${method} ${path} as an editor ${held.has(permission) ? 'with' : 'without'} ${permission}`);
  }
});
