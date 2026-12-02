// One generated resource end to end, as the dashboard and the phone use it: Product, which
// belongs to a Category and has a unique code, an enum and a field needed for one kind only.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { call, expectStatus, isIsoDate, issueFor, tokenFor, unique } from '../lib.mjs';

let token;
let category;
before(async () => {
  token = await tokenFor('admin');
  const response = await call('POST', '/categories', { token, body: { name: unique('Category'), slug: unique('category') } });
  expectStatus(response, 201, 'creating a category');
  category = response.json;
});

const product = (overrides = {}) => ({ name: unique('Product'), sku: unique('SKU'), price: 9.5, categoryId: category.id, active: true, kind: 'stock', ...overrides });
const create = (body) => call('POST', '/products', { token, body });

const FIELDS = ['id', 'name', 'sku', 'price', 'image', 'imageFile', 'gallery', 'galleryFiles', 'categoryId', 'active', 'kind', 'downloadUrl', 'notes', 'createdAt', 'updatedAt'];
function assertProduct(record, sent) {
  assert.deepEqual(Object.keys(record).sort(), [...FIELDS].sort(), 'a product has these fields and no others');
  assert.equal(typeof record.id, 'string');
  for (const [key, value] of Object.entries(sent)) assert.deepEqual(record[key], value, `${key} as sent`);
  assert.equal(typeof record.price, 'number', 'money is a number');
  assert.deepEqual(record.galleryFiles, []);
  assert.ok(isIsoDate(record.createdAt) && isIsoDate(record.updatedAt));
}

test('a category is created with what was sent', () => {
  assert.equal(typeof category.id, 'string');
  assert.ok(isIsoDate(category.createdAt));
  assert.ok(category.name.startsWith('Category-'));
});

test('creating a product answers 201 with the product, and where it lives', async () => {
  const sent = product({ notes: 'Fragile' });
  const response = await create(sent);
  expectStatus(response, 201, 'creating a product');
  assertProduct(response.json, sent);
  assert.ok(response.headers.get('location')?.endsWith(`/products/${response.json.id}`), 'a Location header');
  assert.equal(response.json.downloadUrl, null);
});

test('a product is read back as it was created', async () => {
  const created = (await create(product())).json;
  const shown = await call('GET', `/products/${created.id}`, { token });
  expectStatus(shown, 200, 'reading a product');
  assert.deepEqual(shown.json, created);
});

test('every missing field is listed at once', async () => {
  const response = await create({});
  expectStatus(response, 422, 'an empty product');
  assert.equal(typeof response.json.error, 'string');
  assert.deepEqual(response.json.issues.map((issue) => issue.path).sort(), ['categoryId', 'kind', 'name', 'price', 'sku'], 'the required fields');
  for (const issue of response.json.issues) assert.equal(typeof issue.message, 'string');
});

test('values of the wrong kind are refused', async () => {
  const cases = [
    [{ price: 'free' }, 'price'],
    [{ kind: 'service' }, 'kind'],
    [{ categoryId: '00000000-0000-0000-0000-000000000000' }, 'categoryId'],
    [{ active: 'perhaps' }, 'active'],
  ];
  for (const [overrides, path] of cases) {
    const response = await create(product(overrides));
    expectStatus(response, 422, `${path} ${JSON.stringify(overrides[path])}`);
    assert.ok(issueFor(response, path), `an issue for ${path}`);
  }
});

test('a code already taken is refused, and so is a name already in the category', async () => {
  const first = product();
  expectStatus(await create(first), 201, 'the first product');

  const sameSku = await create(product({ sku: first.sku }));
  expectStatus(sameSku, 422, 'the same sku');
  assert.deepEqual(sameSku.json.issues.map((issue) => issue.path), ['sku']);

  const sameName = await create(product({ name: first.name }));
  expectStatus(sameName, 422, 'the same name in the same category');
  assert.ok(sameName.json.issues.length >= 1);
});

test('a field needed for one kind only is asked for then', async () => {
  const digital = await create(product({ kind: 'digital' }));
  expectStatus(digital, 422, 'a digital product without its link');
  assert.deepEqual(digital.json.issues.map((issue) => issue.path), ['downloadUrl']);

  const withLink = await create(product({ kind: 'digital', downloadUrl: 'https://example.test/file.zip' }));
  expectStatus(withLink, 201, 'a digital product with its link');
  assert.equal(withLink.json.downloadUrl, 'https://example.test/file.zip');
});

test('fields nobody may set are ignored', async () => {
  const response = await create({ ...product(), id: 'chosen-by-me', createdAt: '2000-01-01T00:00:00Z' });
  expectStatus(response, 201, 'a product with extra fields');
  assert.notEqual(response.json.id, 'chosen-by-me');
  assert.notEqual(response.json.createdAt.slice(0, 4), '2000');
});

test('a list is a page of products and how many there are', async () => {
  const tag = unique('Listed');
  for (const name of [`${tag} A`, `${tag} B`, `${tag} C`]) expectStatus(await create(product({ name })), 201, `creating ${name}`);

  const firstPage = await call('GET', `/products?q=${encodeURIComponent(tag)}&perPage=2&sort=name`, { token });
  expectStatus(firstPage, 200, 'a page of products');
  assert.deepEqual(firstPage.json.meta, { page: 1, perPage: 2, total: 3, totalPages: 2 });
  assert.deepEqual(firstPage.json.data.map((p) => p.name), [`${tag} A`, `${tag} B`]);
  assertProduct(firstPage.json.data[0], {});

  const secondPage = await call('GET', `/products?q=${encodeURIComponent(tag)}&perPage=2&page=2&sort=name`, { token });
  assert.deepEqual(secondPage.json.data.map((p) => p.name), [`${tag} C`]);

  const backwards = await call('GET', `/products?q=${encodeURIComponent(tag)}&sort=-name`, { token });
  assert.deepEqual(backwards.json.data.map((p) => p.name), [`${tag} C`, `${tag} B`, `${tag} A`]);
});

test('a change saves only what was sent', async () => {
  const created = (await create(product())).json;
  const changed = await call('PATCH', `/products/${created.id}`, { token, body: { price: 12 } });
  expectStatus(changed, 200, 'changing the price');
  assert.equal(changed.json.price, 12);
  assert.equal(changed.json.name, created.name);
  assert.equal(changed.json.createdAt, created.createdAt);

  const invalid = await call('PATCH', `/products/${created.id}`, { token, body: { price: 'lots' } });
  expectStatus(invalid, 422, 'an invalid change');
  assert.equal((await call('GET', `/products/${created.id}`, { token })).json.price, 12, 'nothing saved from the invalid change');
});

test('a deleted product goes to the trash, and comes back from it', async () => {
  const created = (await create(product())).json;
  expectStatus(await call('DELETE', `/products/${created.id}`, { token }), 204, 'deleting');

  const gone = await call('GET', `/products/${created.id}`, { token });
  expectStatus(gone, 404, 'reading a deleted product');
  assert.equal(typeof gone.json.error, 'string');

  const restored = await call('POST', `/_nevela/trash/products/${created.id}/restore`, { token });
  assert.ok([200, 204].includes(restored.status), `restoring answered ${restored.status}`);
  expectStatus(await call('GET', `/products/${created.id}`, { token }), 200, 'reading it after restoring');
});

test('a product that never existed is a 404 like any other', async () => {
  for (const id of ['00000000-0000-0000-0000-000000000000', 'not-an-id']) {
    const response = await call('GET', `/products/${id}`, { token });
    expectStatus(response, 404, `GET products/${id}`);
  }
});
