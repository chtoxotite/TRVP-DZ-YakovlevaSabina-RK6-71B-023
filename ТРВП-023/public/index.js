const ordersList = document.querySelector('#orders-list');
const flowersList = document.querySelector('#flowers-list');
const ordersEmpty = document.querySelector('#orders-empty');
const ordersCount = document.querySelector('#orders-count');
const workingDate = document.querySelector('#working-date');
const appMessage = document.querySelector('#app-message');
const addOrderButton = document.querySelector('#add-order-btn');
const advanceDayButton = document.querySelector('#advance-day-btn');
const refreshButton = document.querySelector('#refresh-btn');
const orderTemplate = document.querySelector('#order-template');
const itemTemplate = document.querySelector('#item-template');
const orderDialog = document.querySelector('#order-dialog');
const itemDialog = document.querySelector('#item-dialog');
const moveDialog = document.querySelector('#move-dialog');

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
});

let shop;
let busy = false;

function displayDate(value) {
  return dateFormat.format(new Date(`${value}T00:00:00Z`));
}

async function request(path, method = 'GET', body) {
  const options = { method };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`/api${path}`, options);
  } catch {
    throw new Error('Нет связи с сервером. Проверьте запуск приложения.');
  }
  if (response.status === 204) return;

  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.message || 'Не удалось выполнить операцию.');
    error.code = data.code;
    throw error;
  }
  return data;
}

function setMessage(message, warning = false) {
  appMessage.textContent = message;
  appMessage.hidden = !message;
  appMessage.classList.toggle('app-message-warning', warning);
}

function setBusy(value) {
  busy = value;
  refreshButton.disabled = value;
  addOrderButton.disabled = value || !shop;
  advanceDayButton.disabled = value || !shop;
  ordersList.inert = value;
}

function renderItem(order, item) {
  const row = itemTemplate.content.firstElementChild.cloneNode(true);
  row.querySelector('.task-name').textContent = `${item.flowerName} – ${item.quantity} шт.`;

  const moveButton = row.querySelector('.move-forward');
  moveButton.disabled = shop.orders.length < 2;
  if (moveButton.disabled) moveButton.title = 'Добавьте ещё один заказ, чтобы перенести позицию';
  moveButton.addEventListener('click', () => openMoveDialog(order, item));
  row.querySelector('.edit').addEventListener('click', () => openItemDialog(order, item));
  row.querySelector('.delete').addEventListener('click', () => {
    if (window.confirm(`Удалить позицию «${item.flowerName}» (${item.quantity} шт.)?`)) {
      runAction(() => request(`/order-items/${item.id}`, 'DELETE'), () => 'Позиция удалена.');
    }
  });
  return row;
}

function renderOrder(order) {
  const card = orderTemplate.content.firstElementChild.cloneNode(true);
  card.querySelector('.tasklist-name').textContent = order.customerName;
  const orderDate = card.querySelector('.order-date');
  orderDate.dateTime = order.orderDate;
  orderDate.textContent = displayDate(order.orderDate);
  card.querySelector('.positions-empty').hidden = order.items.length > 0;
  card.querySelector('.tasks-container').replaceChildren(...order.items.map(item => renderItem(order, item)));
  card.querySelector('.edit').addEventListener('click', () => openOrderDialog(order));
  card.querySelector('.delete').addEventListener('click', () => {
    if (window.confirm(`Удалить заказ «${order.customerName}» и все его позиции?`)) {
      runAction(() => request(`/orders/${order.id}`, 'DELETE'), () => 'Заказ удалён.');
    }
  });
  card.querySelector('.add-task-btn').addEventListener('click', () => openItemDialog(order));
  return card;
}

function renderFlower(flower) {
  const row = document.createElement('tr');
  const name = document.createElement('th');
  name.scope = 'row';
  name.textContent = flower.name;
  row.append(name);
  row.insertCell().textContent = flower.availableQuantity;
  row.insertCell().textContent = flower.reservedQuantity;
  return row;
}

async function loadShop() {
  shop = await request('/shop');
  workingDate.dateTime = shop.workingDate;
  workingDate.textContent = displayDate(shop.workingDate);
  ordersCount.hidden = false;
  ordersCount.textContent = `Всего заказов: ${shop.orders.length}`;
  ordersEmpty.textContent = 'Заказов пока нет. Добавьте первый заказ.';
  ordersEmpty.hidden = shop.orders.length > 0;
  ordersList.replaceChildren(...shop.orders.map(renderOrder));
  flowersList.replaceChildren(...shop.flowers.map(renderFlower));
}

async function refreshShop() {
  if (busy) return;
  setBusy(true);
  setMessage('');
  try {
    await loadShop();
  } catch (error) {
    if (!shop) ordersEmpty.textContent = 'Не удалось загрузить заказы.';
    setMessage(error.message, true);
  } finally {
    setBusy(false);
  }
}

async function refreshAfterChange(message) {
  try {
    await loadShop();
    setMessage(message);
  } catch {
    setMessage(`${message} Чтобы увидеть актуальные данные, нажмите «Обновить».`, true);
  }
}

async function runAction(action, successMessage) {
  if (busy) return;
  setBusy(true);
  setMessage('');
  try {
    const data = await action();
    await refreshAfterChange(successMessage(data));
  } catch (error) {
    if (error.code === 'WORKING_DATE_CHANGED') {
      try {
        await loadShop();
      } catch {
        setMessage('Рабочая дата уже изменилась. Нажмите «Обновить».', true);
        return;
      }
    }
    setMessage(error.message, true);
  } finally {
    setBusy(false);
  }
}

function showDialog(dialog, action, successMessage) {
  const form = dialog.querySelector('form');
  const message = form.querySelector('.form-message');
  const submitButton = form.querySelector('button[type="submit"]');
  const cancelButton = form.querySelector('.cancel-btn');
  message.hidden = true;
  dialog.showModal();

  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    submitButton.disabled = true;
    cancelButton.disabled = true;
    message.hidden = true;
    setMessage('');
    try {
      await action(new FormData(form));
      dialog.close();
      await refreshAfterChange(successMessage);
    } catch (error) {
      message.textContent = error.message;
      message.hidden = false;
    } finally {
      submitButton.disabled = false;
      cancelButton.disabled = false;
      setBusy(false);
    }
  };
}

function openOrderDialog(order) {
  const form = orderDialog.querySelector('form');
  form.reset();
  orderDialog.querySelector('h2').textContent = order ? 'Редактировать заказ' : 'Добавить заказ';
  form.elements.customerName.value = order?.customerName || '';
  form.elements.orderDate.min = shop.workingDate;
  form.elements.orderDate.value = order?.orderDate || shop.workingDate;

  const path = order ? `/orders/${order.id}` : '/orders';
  showDialog(orderDialog, data => request(path, order ? 'PATCH' : 'POST', {
    customerName: data.get('customerName'), orderDate: data.get('orderDate')
  }), order ? 'Заказ сохранён.' : 'Заказ добавлен.');
}

function openItemDialog(order, item) {
  const form = itemDialog.querySelector('form');
  form.reset();
  itemDialog.querySelector('h2').textContent = item ? 'Редактировать позицию' : 'Добавить позицию';

  const prompt = new Option('Выберите цветок', '', true, true);
  prompt.disabled = true;
  const options = shop.flowers.map(flower => {
    const previousQuantity = item?.flowerId === flower.id ? item.quantity : 0;
    return new Option(`${flower.name} – до ${flower.availableQuantity + previousQuantity} шт.`, flower.id);
  });
  form.elements.flowerId.replaceChildren(prompt, ...options);
  if (item) form.elements.flowerId.value = item.flowerId;
  form.elements.quantity.value = item?.quantity || 1;

  const path = item ? `/order-items/${item.id}` : `/orders/${order.id}/items`;
  showDialog(itemDialog, data => request(path, item ? 'PATCH' : 'POST', {
    flowerId: Number(data.get('flowerId')), quantity: Number(data.get('quantity'))
  }), item ? 'Позиция сохранена.' : 'Позиция добавлена.');
}

function openMoveDialog(order, item) {
  moveDialog.querySelector('.move-item-name').textContent = `${item.flowerName} – ${item.quantity} шт.`;
  const select = moveDialog.querySelector('select');
  const options = [];
  for (const [index, target] of shop.orders.entries()) {
    if (target.id === order.id) continue;
    const sameNameAndDate = shop.orders.some(other => other.id !== target.id &&
      other.customerName === target.customerName && other.orderDate === target.orderDate);
    const cardNumber = sameNameAndDate ? ` – Карточка ${index + 1}` : '';
    const label = `${target.customerName} – ${displayDate(target.orderDate)}${cardNumber}`;
    options.push(new Option(label, target.id));
  }
  select.replaceChildren(...options);
  showDialog(moveDialog, data => request(`/order-items/${item.id}`, 'PATCH', {
    orderId: data.get('orderId')
  }), 'Позиция перенесена.');
}

for (const dialog of [orderDialog, itemDialog, moveDialog]) {
  dialog.querySelector('.cancel-btn').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
  });
}

refreshButton.addEventListener('click', refreshShop);
addOrderButton.addEventListener('click', () => openOrderDialog());
advanceDayButton.addEventListener('click', () => {
  const date = shop.workingDate;
  if (window.confirm(`Завершить ${displayDate(date)}? Заказы за этот день будут отгружены, затем поступят новые цветы.`)) {
    runAction(() => request('/shop/day-advances', 'POST', { workingDate: date }), result => {
      const delivery = result.deliveries.map(flower => `${flower.flowerName} +${flower.quantity}`).join(', ');
      return `Отгружено заказов: ${result.shippedOrders}. Поступление (шт.): ${delivery}.`;
    });
  }
});

if (window.location.protocol === 'file:') {
  window.location.replace(globalThis.appConfig.getUrl());
} else {
  refreshShop();
}
