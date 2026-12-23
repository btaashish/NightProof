import { maxQuantity, products, statuses } from './orders.js';

const uuid = { type: 'string', format: 'uuid', maxLength: 36 };
const cents = { type: 'integer', minimum: 1, description: 'USD cents' };
const status = { type: 'string', enum: statuses };
const version = { type: 'integer', minimum: 1, maximum: 2147483647 };
const item = {
  sku: { type: 'string', pattern: '^[A-Z0-9_-]{1,32}$' },
  quantity: { type: 'integer', minimum: 1, maximum: maxQuantity },
};

// All fields are required. Reject extra fields instead of silently removing them.
function object(properties: Record<string, unknown>) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

export const params = object({ id: uuid });
export const createBody = object({
  customerId: uuid,
  items: { type: 'array', minItems: 1, maxItems: products.length, items: object(item) },
});
export const statusBody = object({ version, status });
export const order = object({
  id: uuid, customerId: uuid, status, version,
  items: { type: 'array', items: object({ ...item, unitPriceCents: cents }) },
  totalCents: cents, createdAt: { type: 'string', format: 'date-time' },
});
export const catalog = {
  type: 'array',
  items: object({ sku: item.sku, name: { type: 'string' }, unitPriceCents: cents }),
};
export const error = object({ message: { type: 'string' } });
