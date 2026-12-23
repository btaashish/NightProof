import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Pool } from 'pg';
import { buildApp } from './app.js';
import { initializeOrders, PostgresOrders } from './postgres.js';

const connectionString = process.env.TEST_DATABASE_URL;

test('PostgreSQL: HTTP round trip and conditional writes preserve the winning version', {
  skip: connectionString ? false : 'TEST_DATABASE_URL is not configured',
}, async () => {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
  try {
    const client = await pool.connect();
    try {
      // Keep even the DDL private and reversible; never truncate or reuse an existing table.
      await client.query('BEGIN');
      const schema = `orderflow_test_${randomUUID().replaceAll('-', '')}`;
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET LOCAL search_path TO ${schema}`);
      await initializeOrders(client);
      const store = new PostgresOrders(client);
      const app = await buildApp(store);
      try {
        const created = await app.inject({
          method: 'POST', url: '/orders',
          payload: { customerId: randomUUID(), items: [{ sku: 'FILTER', quantity: 3 }] },
        });
        assert.equal(created.statusCode, 201);
        const order = created.json();
        assert.equal(order.totalCents, 1350);
        const url = `/orders/${order.id}`;
        assert.deepEqual((await app.inject(url)).json(), order);
        const confirmed = await app.inject({
          method: 'PATCH', url: `${url}/status`, payload: { version: 1, status: 'confirmed' },
        });
        assert.equal(confirmed.statusCode, 200);
        assert.equal(await store.updateStatus(order.id, 1, 'cancelled'), undefined);
        assert.deepEqual((await app.inject(url)).json(), { ...order, version: 2, status: 'confirmed' });
      } finally {
        await app.close();
      }
    } finally {
      try { await client.query('ROLLBACK'); } finally { client.release(true); }
    }
  } finally {
    await pool.end();
  }
});
