import type { Pool, PoolClient } from 'pg';
import type { Order, OrderStore, Status } from './orders.js';

type Database = Pool | PoolClient;

export async function initializeOrders(db: Database) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS orderflow_orders (
      id uuid PRIMARY KEY,
      customer_id uuid NOT NULL,
      items jsonb NOT NULL CHECK (jsonb_array_length(items) > 0),
      total_cents integer NOT NULL CHECK (total_cents > 0),
      status text NOT NULL CHECK (status IN ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled')),
      version integer NOT NULL CHECK (version > 0),
      created_at timestamptz NOT NULL
    )
  `);
}

const columns = `id, customer_id AS "customerId", items, total_cents AS "totalCents",
                 status, version, created_at AS "createdAt"`;

export class PostgresOrders implements OrderStore {
  constructor(private readonly db: Database) {}

  async insert(order: Order) {
    await this.db.query(
      `INSERT INTO orderflow_orders (id, customer_id, items, total_cents, status, version, created_at)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7)`,
      [order.id, order.customerId, JSON.stringify(order.items), order.totalCents,
        order.status, order.version, order.createdAt],
    );
  }

  async get(id: string): Promise<Order | undefined> {
    const result = await this.db.query<Order>(`SELECT ${columns} FROM orderflow_orders WHERE id = $1`, [id]);
    return result.rows[0];
  }

  async updateStatus(id: string, version: number, status: Status): Promise<Order | undefined> {
    const result = await this.db.query<Order>(
      `UPDATE orderflow_orders SET status = $3, version = version + 1
       WHERE id = $1 AND version = $2 RETURNING ${columns}`,
      [id, version, status],
    );
    return result.rows[0];
  }
}
