// The activity log, as people see it: each change, by whom, newest first. Changes of one kind,
// by one person, close together, are one entry with a count ("Ari created 3 products"), so
// this file signs in as someone nobody else's tests use. That the log is sealed
// is checked after the tests by each backend's own command (contract/run.mjs), not over HTTP.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { call, expectStatus, fixture, isIsoDate, tokenFor, unique } from '../lib.mjs';

let token;
let categoryId;
before(async () => {
  token = await tokenFor('activity');
  categoryId = (await call('POST', '/categories', { token, body: { name: unique('Category'), slug: unique('category') } })).json.id;
});

/** The newest entries, once there are this many about products. The log is written after the answer is sent, so it is asked again for a moment. */
async function newest(predicate, count) {
  for (let i = 0; i < 20; i++) {
    const response = await call('GET', '/_nevela/activity', { token });
    expectStatus(response, 200, 'GET _nevela/activity');
    const entries = response.json.data.filter(predicate);
    if (entries.length >= count) return entries;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`fewer than ${count} matching activity entries`);
}

test('creating, changing and deleting a product are each logged, by whom, newest first', async () => {
  const name = unique('Logged');
  const created = (await call('POST', '/products', { token, body: { name, sku: unique('SKU'), price: 1, categoryId, active: true, kind: 'stock' } })).json;
  await call('PATCH', `/products/${created.id}`, { token, body: { price: 2 } });
  await call('DELETE', `/products/${created.id}`, { token });

  const entries = await newest((entry) => entry.recordId === created.id, 3);
  assert.deepEqual(entries.map((entry) => entry.action), ['deleted', 'updated', 'created']);
  for (const entry of entries) {
    assert.equal(entry.resource, 'Product');
    assert.equal(entry.slug, 'products');
    assert.equal(entry.title, name);
    assert.equal(entry.user.name, fixture.users.activity.name);
    assert.equal(typeof entry.user.id, 'string');
    assert.equal(typeof entry.id, 'string');
    assert.ok(isIsoDate(entry.at));
  }
});

test('more changes of the same kind, close together, are one entry with a count', async () => {
  const isCreate = (entry) => entry.action === 'created' && entry.resource === 'Product';
  // This person's newest "created" entry, if the test above left one: the run the next creates join.
  const [before] = await newest(isCreate, 0);
  const tag = unique('Batch');
  for (const n of [1, 2, 3]) {
    const response = await call('POST', '/products', { token, body: { name: `${tag} ${n}`, sku: unique('SKU'), price: 1, categoryId, active: true, kind: 'stock' } });
    expectStatus(response, 201, `creating product ${n}`);
  }
  const expected = (before?.count ?? 0) + 3;
  const [run] = await newest((entry) => isCreate(entry) && entry.count >= expected, 1);
  assert.equal(run.count, expected, 'the three creates joined one entry');
  if (before) assert.equal(run.id, before.id, 'the same entry as before, counted up');
  assert.equal(run.recordId, null, 'an entry for several records names none of them');
  assert.ok(isIsoDate(run.startedAt) && Date.parse(run.startedAt) <= Date.parse(run.at), 'when the run began and when it was last added to');
});
