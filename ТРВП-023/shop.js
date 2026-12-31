import { randomInt } from 'node:crypto';
import { pool, transaction } from './db.js';

export class RequestError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function badRequest(message) {
  return new RequestError(400, message);
}

function orderNotFound() {
  return new RequestError(404, 'Заказ не найден. Обновите список заказов.');
}

function checkFields(body, fields, requireAll = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Передайте данные в формате JSON.');
  }

  const keys = Object.keys(body);
  if (keys.length === 0 || keys.some(key => !fields.includes(key))) {
    throw badRequest('Заполните допустимые поля формы. Идентификатор записи менять нельзя.');
  }
  if (requireAll && keys.length !== fields.length) {
    throw badRequest('Заполните все поля формы.');
  }
}

function checkDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1000-01-01') {
    throw badRequest('Укажите корректную дату.');
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw badRequest('Укажите корректную дату.');
  }
  return value;
}

function checkPositiveInteger(value, message) {
  if (!Number.isInteger(value) || value < 1 || value > 4294967295) {
    throw badRequest(message);
  }
  return value;
}

function checkOrderId(value) {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,36}$/.test(value)) {
    throw badRequest('Выберите заказ для переноса.');
  }
  return value;
}

function orderValues(body, workingDate, current = {}) {
  const customerName = Object.hasOwn(body, 'customerName') ? body.customerName : current.customerName;
  const orderDate = checkDate(Object.hasOwn(body, 'orderDate') ? body.orderDate : current.orderDate);

  if (typeof customerName !== 'string' || customerName.trim().length === 0 || customerName.trim().length > 200) {
    throw badRequest('Введите ФИО заказчика длиной до 200 символов.');
  }
  if (orderDate < workingDate) {
    throw badRequest(`Дата заказа должна быть не раньше рабочего дня ${formatDate(workingDate)}.`);
  }
  return { customerName: customerName.trim(), orderDate };
}

function itemValues(body, orderId, current = {}) {
  const order = Object.hasOwn(body, 'orderId') ? checkOrderId(body.orderId) : orderId;
  const flower = Object.hasOwn(body, 'flowerId') ? body.flowerId : current.flowerId;
  const quantity = Object.hasOwn(body, 'quantity') ? body.quantity : current.quantity;
  return {
    orderId: order,
    flowerId: checkPositiveInteger(flower, 'Выберите вид цветка.'),
    quantity: checkPositiveInteger(quantity, 'Количество цветов должно быть положительным целым числом.')
  };
}

function formatDate(value) {
  return value.split('-').reverse().join('.');
}

async function workingDate(connection, lock = '') {
  const [[state]] = await connection.query(`SELECT working_date AS workingDate FROM shop_state WHERE id = 1 ${lock}`);
  if (!state) {
    throw new Error('В таблице shop_state отсутствует начальная дата.');
  }
  return state.workingDate;
}

function writeShop(operation) {
  return transaction(async connection => {
    const date = await workingDate(connection, 'FOR UPDATE');
    return operation(connection, date);
  });
}

export function prepareShop() {
  return writeShop(async (connection) => {
    await connection.query('UPDATE shop_state SET working_date = GREATEST(working_date, CURRENT_DATE()) WHERE id = 1');
    const date = await workingDate(connection);
    await connection.execute('DELETE FROM orders WHERE order_date < ?', [date]);
  });
}

export async function listOrders(connection = pool, orderId) {
  const [rows] = await connection.execute(`
    SELECT o.id, o.customer_name AS customerName, o.order_date AS orderDate,
           i.id AS itemId, i.flower_id AS flowerId, f.name AS flowerName, i.quantity
    FROM orders o
    LEFT JOIN order_items i ON i.order_id = o.id
    LEFT JOIN flowers f ON f.id = i.flower_id
    ${orderId === undefined ? '' : 'WHERE o.id = ?'}
    ORDER BY o.order_date, o.customer_name, o.id, f.name, i.id
  `, orderId === undefined ? [] : [orderId]);

  const orders = new Map();
  for (const row of rows) {
    if (!orders.has(row.id)) {
      orders.set(row.id, { id: row.id, customerName: row.customerName, orderDate: row.orderDate, items: [] });
    }
    if (row.itemId !== null) {
      orders.get(row.id).items.push({ id: row.itemId, flowerId: row.flowerId, flowerName: row.flowerName, quantity: row.quantity });
    }
  }
  return [...orders.values()];
}

export async function getOrder(id) {
  const [order] = await listOrders(pool, id);
  if (!order) throw orderNotFound();
  return order;
}

export async function listFlowers(connection = pool) {
  const [flowers] = await connection.query(`
    SELECT f.id, f.name, f.stock_quantity AS stockQuantity, COALESCE(SUM(i.quantity), 0) AS reservedQuantity
    FROM flowers f
    LEFT JOIN order_items i ON i.flower_id = f.id
    GROUP BY f.id, f.name, f.stock_quantity
    ORDER BY f.id
  `);
  return flowers.map(flower => ({
    ...flower,
    reservedQuantity: Number(flower.reservedQuantity),
    availableQuantity: flower.stockQuantity - Number(flower.reservedQuantity)
  }));
}

export function getShop() {
  return transaction(async connection => ({
    workingDate: await workingDate(connection, 'FOR SHARE'),
    orders: await listOrders(connection),
    flowers: await listFlowers(connection)
  }));
}

async function requireOrder(connection, id) {
  const [[order]] = await connection.execute(`
    SELECT id, customer_name AS customerName, order_date AS orderDate FROM orders WHERE id = ?
  `, [id]);
  if (!order) throw orderNotFound();
  return order;
}

async function insertedId(connection, entity, prefix) {
  const [[entry]] = await connection.execute("SELECT CONCAT(?, '-', last_number) AS id FROM id_sequences WHERE entity = ?", [prefix, entity]);
  return entry.id;
}

export function addOrder(body) {
  checkFields(body, ['customerName', 'orderDate'], true);
  return writeShop(async (connection, date) => {
    const order = orderValues(body, date);
    await connection.execute('INSERT INTO orders (customer_name, order_date) VALUES (?, ?)',
      [order.customerName, order.orderDate]);
    return { id: await insertedId(connection, 'order', 'Z'), ...order, items: [] };
  });
}

export function updateOrder(id, body) {
  checkFields(body, ['customerName', 'orderDate']);
  return writeShop(async (connection, date) => {
    const order = await requireOrder(connection, id);
    const values = orderValues(body, date, order);
    await connection.execute('UPDATE orders SET customer_name = ?, order_date = ? WHERE id = ?',
      [values.customerName, values.orderDate, id]);
    const [saved] = await listOrders(connection, id);
    return saved;
  });
}

export function deleteOrder(id) {
  return writeShop(async connection => {
    const [result] = await connection.execute('DELETE FROM orders WHERE id = ?', [id]);
    if (result.affectedRows === 0) throw orderNotFound();
  });
}

async function requireItem(connection, id) {
  const [[item]] = await connection.execute(`
    SELECT id, order_id AS orderId, flower_id AS flowerId, quantity FROM order_items WHERE id = ?
  `, [id]);
  if (!item) throw new RequestError(404, 'Позиция не найдена. Обновите список заказов.');
  return item;
}

async function checkStock(connection, item, current) {
  const flower = (await listFlowers(connection)).find(entry => entry.id === item.flowerId);
  if (!flower) throw badRequest('Выбранного вида цветка нет в номенклатуре.');

  const previousQuantity = current?.flowerId === item.flowerId ? current.quantity : 0;
  const available = flower.availableQuantity + previousQuantity;
  if (item.quantity > available) {
    throw new RequestError(409, `Цветов «${flower.name}» в магазине недостаточно.`, 'INSUFFICIENT_STOCK');
  }
  return flower.name;
}

export function addItem(orderId, body) {
  checkFields(body, ['flowerId', 'quantity'], true);
  return writeShop(async connection => {
    const item = itemValues(body, orderId);
    await requireOrder(connection, orderId);
    const flowerName = await checkStock(connection, item);
    await connection.execute('INSERT INTO order_items (order_id, flower_id, quantity) VALUES (?, ?, ?)',
      [item.orderId, item.flowerId, item.quantity]);
    return { id: await insertedId(connection, 'item', 'P'), ...item, flowerName };
  });
}

export function updateItem(id, body) {
  checkFields(body, ['orderId', 'flowerId', 'quantity']);
  return writeShop(async connection => {
    const current = await requireItem(connection, id);
    const item = { id, ...itemValues(body, current.orderId, current) };
    if (item.orderId !== current.orderId) await requireOrder(connection, item.orderId);
    const flowerName = await checkStock(connection, item, current);
    await connection.execute('UPDATE order_items SET order_id = ?, flower_id = ?, quantity = ? WHERE id = ?',
      [item.orderId, item.flowerId, item.quantity, id]);
    return { ...item, flowerName };
  });
}

export function deleteItem(id) {
  return writeShop(async connection => {
    await requireItem(connection, id);
    await connection.execute('DELETE FROM order_items WHERE id = ?', [id]);
  });
}

export function advanceDay(body) {
  checkFields(body, ['workingDate'], true);
  const expectedDate = checkDate(body.workingDate);
  return writeShop(async (connection, date) => {
    if (date !== expectedDate) {
      throw new RequestError(409, 'Рабочая дата уже изменилась. Список обновлён.', 'WORKING_DATE_CHANGED');
    }

    await connection.execute(`
      UPDATE flowers f
      JOIN (
        SELECT i.flower_id, SUM(i.quantity) AS shipped_quantity
        FROM order_items i JOIN orders o ON o.id = i.order_id
        WHERE o.order_date = ?
        GROUP BY i.flower_id
      ) shipment ON shipment.flower_id = f.id
      SET f.stock_quantity = f.stock_quantity - shipment.shipped_quantity
    `, [date]);
    const [shipment] = await connection.execute('DELETE FROM orders WHERE order_date = ?', [date]);

    const [flowers] = await connection.query('SELECT id, name FROM flowers ORDER BY id');
    const deliveries = [];
    for (const flower of flowers) {
      const quantity = randomInt(5, 21);
      await connection.execute('UPDATE flowers SET stock_quantity = stock_quantity + ? WHERE id = ?', [quantity, flower.id]);
      deliveries.push({ flowerId: flower.id, flowerName: flower.name, quantity });
    }

    await connection.query('UPDATE shop_state SET working_date = DATE_ADD(working_date, INTERVAL 1 DAY) WHERE id = 1');
    return { workingDate: await workingDate(connection), shippedOrders: shipment.affectedRows, deliveries };
  });
}
