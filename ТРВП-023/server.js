import express from 'express';
import { fileURLToPath } from 'node:url';
import './public/config.js';
import { pool } from './db.js';
import {
  RequestError, prepareShop, getShop, listOrders, getOrder, listFlowers,
  addOrder, updateOrder, deleteOrder, addItem, updateItem, deleteItem, advanceDay
} from './shop.js';

const app = express();
const api = express.Router();
const config = globalThis.appConfig;
const port = Number(process.env.PORT || config.port);
const publicDirectory = fileURLToPath(new URL('./public/', import.meta.url));

app.disable('x-powered-by');
api.use(express.json({ limit: '16kb' }));
api.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
});

api.get('/shop', async (_request, response) => response.json(await getShop()));
api.get('/flowers', async (_request, response) => response.json(await listFlowers()));
api.get('/orders', async (_request, response) => response.json(await listOrders()));
api.get('/orders/:id', async (request, response) => response.json(await getOrder(request.params.id)));

api.post('/orders', async (request, response) => {
  const order = await addOrder(request.body);
  response.location(`/api/orders/${order.id}`).status(201).json(order);
});

api.patch('/orders/:id', async (request, response) => response.json(await updateOrder(request.params.id, request.body)));
api.delete('/orders/:id', async (request, response) => {
  await deleteOrder(request.params.id);
  response.status(204).end();
});

api.post('/orders/:id/items', async (request, response) => {
  response.status(201).json(await addItem(request.params.id, request.body));
});

api.patch('/order-items/:id', async (request, response) => response.json(await updateItem(request.params.id, request.body)));
api.delete('/order-items/:id', async (request, response) => {
  await deleteItem(request.params.id);
  response.status(204).end();
});

api.post('/shop/day-advances', async (request, response) => response.json(await advanceDay(request.body)));
api.use((_request, response) => response.status(404).json({ message: 'Маршрут не найден.' }));
api.use((error, _request, response, _next) => {
  if (error instanceof RequestError) {
    return response.status(error.status).json({ message: error.message, code: error.code });
  }
  if (error.type === 'entity.parse.failed') {
    return response.status(400).json({ message: 'Некорректный JSON.' });
  }
  if (error.type === 'entity.too.large') {
    return response.status(413).json({ message: 'Слишком большой объём данных.' });
  }
  console.error(error);
  return response.status(500).json({ message: 'Ошибка сервера. Повторите попытку.' });
});

app.use('/api', api);
app.use(express.static(publicDirectory));

try {
  await prepareShop();
  const server = app.listen(port, config.host);
  server.once('listening', () => {
    console.log(`ТРВП-023: ${config.getUrl(server.address().port)}`);
  });
  server.once('error', async error => {
    const message = error.code === 'EADDRINUSE' ? `порт ${port} уже занят` : error.message;
    console.error(`Не удалось запустить HTTP-сервер: ${message}`);
    await pool.end();
    process.exitCode = 1;
  });
} catch (error) {
  console.error(`Не удалось подготовить базу MySQL: ${error.message}`);
  await pool.end();
  process.exitCode = 1;
}
