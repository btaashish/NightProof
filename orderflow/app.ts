import swagger from '@fastify/swagger';
import Fastify from 'fastify';
import {
  changeStatus, createOrder, InvalidOrder, products,
  type CreateOrder, type OrderStore, type Status,
} from './orders.js';
import * as schema from './schemas.js';

type Params = { id: string };
type StatusBody = { version: number; status: Status };
const notFound = { message: 'Order not found' };

export async function buildApp(store: OrderStore, logger = false) {
  const app = Fastify({
    logger,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  await app.register(swagger, {
    openapi: { info: { title: 'OrderFlow', version: '1.0.0' } },
  });
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof InvalidOrder) return reply.code(422).send({ message: error.message });
    if (error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
        && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ message: error.message });
    }
    request.log.error({ err: error }, 'Order request failed');
    return reply.code(500).send({ message: 'Internal server error' });
  });

  app.get('/products', {
    schema: { summary: 'List products and current USD prices', response: { 200: schema.catalog } },
  }, async () => products);

  app.post<{ Body: CreateOrder }>('/orders', {
    schema: {
      summary: 'Place an order with one line per product',
      body: schema.createBody,
      response: { 201: schema.order, 400: schema.error, 422: schema.error },
    },
  }, async (request, reply) => {
    const order = createOrder(request.body);
    await store.insert(order);
    return reply.code(201).header('Location', `/orders/${order.id}`).send(order);
  });

  app.get<{ Params: Params }>('/orders/:id', {
    schema: {
      summary: 'Get an order including its price snapshot',
      params: schema.params,
      response: { 200: schema.order, 400: schema.error, 404: schema.error },
    },
  }, async (request, reply) => {
    const order = await store.get(request.params.id.toLowerCase());
    if (!order) return reply.code(404).send(notFound);
    return order;
  });

  app.patch<{ Params: Params; Body: StatusBody }>('/orders/:id/status', {
    schema: {
      summary: 'Advance or cancel an order at the supplied version',
      description: 'pending → confirmed → shipped → delivered. Only pending or confirmed orders can be cancelled. A stale version or disallowed transition returns 409.',
      params: schema.params,
      body: schema.statusBody,
      response: { 200: schema.order, 400: schema.error, 404: schema.error, 409: schema.error },
    },
  }, async (request, reply) => {
    const { version, status } = request.body;
    const result = await changeStatus(store, request.params.id.toLowerCase(), version, status);
    if (result === 'not_found') return reply.code(404).send(notFound);
    if (result === 'stale_version') return reply.code(409).send({ message: 'Order version is stale' });
    if (result === 'invalid_transition') return reply.code(409).send({ message: 'Invalid status transition' });
    return result;
  });

  return app;
}
