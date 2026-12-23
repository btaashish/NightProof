import { randomUUID } from 'node:crypto';

// Prices are in USD cents. Orders keep a snapshot, not a reference to today's price.
export const products = [
  { sku: 'MUG', name: 'Stoneware mug', unitPriceCents: 1295 },
  { sku: 'TEA', name: 'Breakfast tea', unitPriceCents: 895 },
  { sku: 'FILTER', name: 'Tea filter', unitPriceCents: 450 },
] as const;

export const statuses = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'] as const;
export type Status = typeof statuses[number];
const transitions: Record<Status, readonly Status[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

export interface CreateOrder {
  customerId: string;
  items: { sku: string; quantity: number }[];
}

export interface Order {
  id: string;
  customerId: string;
  items: { sku: string; quantity: number; unitPriceCents: number }[];
  totalCents: number;
  status: Status;
  version: number;
  createdAt: Date;
}

export interface OrderStore {
  insert(order: Order): Promise<void>;
  get(id: string): Promise<Order | undefined>;
  // Return undefined if another writer has already changed this version.
  updateStatus(id: string, version: number, status: Status): Promise<Order | undefined>;
}

export const maxQuantity = 100;
export class InvalidOrder extends Error {}

export function createOrder({ customerId, items }: CreateOrder): Order {
  if (items.length === 0) throw new InvalidOrder('At least one item is required');
  const seen = new Set<string>();
  const lines = items.map(({ sku, quantity }) => {
    const product = products.find(item => item.sku === sku);
    if (!product) throw new InvalidOrder(`Unknown product: ${sku}`);
    if (seen.has(sku)) throw new InvalidOrder(`Duplicate product: ${sku}`);
    seen.add(sku);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxQuantity) {
      throw new InvalidOrder(`Quantity must be an integer from 1 to ${maxQuantity}`);
    }
    return { sku, quantity, unitPriceCents: product.unitPriceCents };
  });
  return {
    id: randomUUID(), customerId: customerId.toLowerCase(), items: lines,
    totalCents: lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0),
    status: 'pending', version: 1, createdAt: new Date(),
  };
}

export async function changeStatus(store: OrderStore, id: string, version: number, status: Status) {
  const order = await store.get(id);
  if (!order) return 'not_found';
  if (order.version !== version) return 'stale_version';
  if (!transitions[order.status].includes(status)) return 'invalid_transition';
  return (await store.updateStatus(id, version, status)) ?? 'stale_version';
}
