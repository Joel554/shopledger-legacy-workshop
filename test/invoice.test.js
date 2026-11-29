'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/store');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const orderRoutes = require('../routes/orders');

const postOrderLayer = orderRoutes.stack.find((layer) =>
  layer.route && layer.route.path === '/orders' && layer.route.methods.post
);
assert.ok(postOrderLayer, 'POST /orders route is available');
const postOrderHandler = postOrderLayer.route.stack[0].handle;

function createOrder(product, coupon) {
  const db = {
    products: [Object.assign({ stock: 100 }, product)],
    orders: [],
    customers: [],
    nextOrderId: 41
  };
  const originalStoreMethods = {
    read: store.read,
    write: store.write,
    appendAudit: store.appendAudit
  };
  const response = {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };

  store.read = () => db;
  store.write = (writtenDb) => assert.equal(writtenDb, db);
  store.appendAudit = () => {};

  try {
    postOrderHandler({
      body: {
        items: [{ id: product.id, qty: 1 }],
        coupon: coupon || ''
      }
    }, response);
  } finally {
    store.read = originalStoreMethods.read;
    store.write = originalStoreMethods.write;
    store.appendAudit = originalStoreMethods.appendAudit;
  }

  assert.equal(response.statusCode, 201);
  return response.body;
}

test('INVOICE MATCHES BILLING: HSN GST slab and total', () => {
  const order = createOrder({
    id: 1,
    sku: 'RICE-1',
    name: 'Rice',
    hsn: '1006',
    price: 100
  });
  const figures = invoice.computeInvoiceFigures(order);
  const html = invoice.render(order);

  assert.equal(order.tax, 5);
  assert.equal(order.total, 105);
  assert.equal(order.items[0].gstRate, undefined);
  assert.equal(figures.tax, 5);
  assert.equal(figures.cgst, 2.5);
  assert.equal(figures.sgst, 2.5);
  assert.equal(figures.total, 105);
  assert.equal(figures.rows[0].gstPercent, 5);
  assert.equal(figures.rows[0].lineTax, 5);
  assert.match(html, /5%/);
  assert.match(html, /105\.00/);
  assert.doesNotMatch(html, /Invoice computed total/);
});

test('INVOICE MATCHES BILLING: percent coupon discount and post-discount GST breakdown', () => {
  const order = createOrder({
    id: 2,
    sku: 'TEA-1',
    name: 'Tea',
    hsn: '0902',
    price: 1000
  }, 'SAVE10');
  const billedFigures = pricing.computeTotals(order.items, order.coupon);
  const invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(order.discount, 100);
  assert.equal(order.tax, 162);
  assert.equal(order.total, 1062);
  assert.equal(billedFigures.cgst, 81);
  assert.equal(billedFigures.sgst, 81);
  assert.equal(invoiceFigures.discount, 100);
  assert.equal(invoiceFigures.tax, 162);
  assert.equal(invoiceFigures.cgst, 81);
  assert.equal(invoiceFigures.sgst, 81);
  assert.equal(invoiceFigures.total, 1062);
  assert.equal(invoiceFigures.rows[0].gstPercent, billedFigures.lines[0].gstPercent);
  assert.equal(invoiceFigures.rows[0].lineTax, billedFigures.lines[0].tax);
});

test('INVOICE MATCHES BILLING: coupon maximum discount is applied to invoice totals', () => {
  const order = createOrder({
    id: 3,
    sku: 'TEA-BULK',
    name: 'Tea bulk pack',
    hsn: '0902',
    price: 3000
  }, 'SAVE10');
  const figures = invoice.computeInvoiceFigures(order);
  const html = invoice.render(order);

  assert.equal(order.discount, 150);
  assert.equal(order.tax, 513);
  assert.equal(order.total, 3363);
  assert.equal(figures.discount, 150);
  assert.equal(figures.tax, 513);
  assert.equal(figures.total, 3363);
  assert.match(html, /3363\.00/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});
