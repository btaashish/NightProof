import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { buildApp } from './app.js';
import { changeStatus, createOrder, type Order, type OrderStore } from './orders.js';

// Exercise the actual HTTP handlers without making a database mandatory for unit tests.
const orders = new Map<string, Order>();
const store: OrderStore = {
  async insert(order) { orders.set(order.id, order); },
  async get(id) { return orders.get(id); },
  async updateStatus(id, version, status) {
    const order = orders.get(id);
    if (!order || order.version !== version) return undefined;
    const updated = { ...order, status, version: version + 1 };
    orders.set(id, updated);
    return updated;
  },
};
const app = await buildApp(store);
after(async () => app.close());

const customerId = '0380e8d4-dfa0-4918-a8fd-893ed0430085';
const items = [{ sku: 'TEA', quantity: 2 }, { sku: 'MUG', quantity: 1 }];
const place = (payload: object = { customerId, items }) => app.inject({ method: 'POST', url: '/orders', payload });
const update = (url: string, status: string, version: number) => app.inject({
  method: 'PATCH', url: `${url}/status`, payload: { status, version },
});

test('OpenAPI describes the registered routes and catalog prices are discoverable', async () => {
  const spec = await app.inject('/openapi.json');
  assert.equal(spec.statusCode, 200);
  const { openapi, paths } = spec.json();
  assert.match(openapi, /^3\./);
  assert.ok(paths['/orders'].post.responses['201']);
  assert.ok(paths['/orders/{id}'].get.responses['404']);
  assert.ok(paths['/orders/{id}/status'].patch.responses['409']);
  assert.ok(paths['/products'].get);
  const catalog = await app.inject('/products');
  assert.equal(catalog.statusCode, 200);
  assert.ok(catalog.json().some((product: { sku: string; unitPriceCents: number }) =>
    product.sku === 'TEA' && product.unitPriceCents === 895));
});

test('creation prices every line in cents and returns a retrievable snapshot', async () => {
  const response = await place();
  assert.equal(response.statusCode, 201);
  const order = response.json();
  assert.equal(order.status, 'pending');
  assert.equal(order.version, 1);
  assert.equal(order.customerId, customerId);
  assert.equal(order.totalCents, 3085);
  assert.deepEqual(order.items, [
    { sku: 'TEA', quantity: 2, unitPriceCents: 895 },
    { sku: 'MUG', quantity: 1, unitPriceCents: 1295 },
  ]);
  assert.equal(response.headers.location, `/orders/${order.id}`);
  const fetched = await app.inject(`/orders/${order.id}`);
  assert.equal(fetched.statusCode, 200);
  assert.deepEqual(fetched.json(), order);
});

test('malformed payloads and client-supplied prices are rejected before insertion', async () => {
  const initialSize = orders.size;
  for (const payload of [
    { customerId: 'not-a-uuid', items }, { customerId, items: [] },
    { customerId, items, totalCents: 1 },
    { customerId, items: [{ ...items[0], unitPriceCents: 1 }] },
    ...[0, -1, 101, 1.5, '2', true].map(quantity => ({ customerId, items: [{ sku: 'TEA', quantity }] })),
  ]) {
    assert.equal((await place(payload)).statusCode, 400, JSON.stringify(payload));
  }
  for (const lines of [[items[0], items[0]], [{ sku: 'MISSING', quantity: 1 }]]) {
    assert.equal((await place({ customerId, items: lines })).statusCode, 422);
  }
  assert.equal(orders.size, initialSize);
});

test('invalid identifiers and status bodies differ from missing orders', async () => {
  assert.equal((await app.inject('/orders/not-a-uuid')).statusCode, 400);
  const missing = `/orders/${customerId}`;
  assert.equal((await app.inject(missing)).statusCode, 404);
  assert.equal((await update(missing, 'confirmed', 1)).statusCode, 404);
  assert.equal((await update(missing, 'unknown', 1)).statusCode, 400);
  assert.equal((await update(missing, 'confirmed', 0)).statusCode, 400);
});

test('fulfillment cannot skip steps, cancel after shipping, or reopen a delivery', async () => {
  const url = `/orders/${(await place()).json().id}`;
  assert.equal((await update(url, 'shipped', 1)).statusCode, 409);
  for (const [index, status] of ['confirmed', 'shipped', 'delivered'].entries()) {
    const response = await update(url, status, index + 1);
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().status, status);
    assert.equal(response.json().version, index + 2);
    if (status === 'shipped') assert.equal((await update(url, 'cancelled', 3)).statusCode, 409);
  }
  assert.equal((await update(url, 'confirmed', 4)).statusCode, 409);
});

test('two decisions based on the same snapshot cannot both win', async () => {
  const order = createOrder({ customerId, items });
  await store.insert(order);
  // Both calls read version 1 before either async continuation writes.
  const results = await Promise.all([
    changeStatus(store, order.id, 1, 'cancelled'),
    changeStatus(store, order.id, 1, 'confirmed'),
  ]);
  assert.equal(results.filter(result => result === 'stale_version').length, 1);
  assert.equal((await store.get(order.id))?.version, 2);
});

test('a stale cancellation cannot overwrite confirmation; current cancellation is terminal', async () => {
  const url = `/orders/${(await place()).json().id}`;
  assert.equal((await update(url, 'confirmed', 1)).statusCode, 200);
  assert.equal((await update(url, 'cancelled', 1)).statusCode, 409);
  assert.equal((await update(url, 'cancelled', 2)).statusCode, 200);
  assert.equal((await update(url, 'shipped', 3)).statusCode, 409);
  assert.equal((await app.inject(url)).json().status, 'cancelled');
});
