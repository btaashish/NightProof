import { Pool } from 'pg';
import { buildApp } from './app.js';
import { initializeOrders, PostgresOrders } from './postgres.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('OrderFlow requires DATABASE_URL');
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');

const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
const app = await buildApp(new PostgresOrders(pool), true);
pool.on('error', err => app.log.error({ err }, 'Idle database connection failed'));
app.addHook('onClose', async () => pool.end());
try {
  await initializeOrders(pool);
  await app.listen({ host: process.env.HOST ?? '127.0.0.1', port });
  const shutdown = async () => {
    await app.close();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  await app.close();
  throw error;
}
