#!/usr/bin/env node
'use strict';

/*
  FAKE local pricing mock for preview and tests.
  These numbers are invented. They are not Joel's rates, Bob's prices, or the shop formula.
*/

const http = require('http');
const { fakePrice } = require('../mock-pricing.js');

const PORT = Number(process.env.MOCK_PRICING_PORT || 8091);

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'fake-mock-pricing', mock: true }));
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'POST JSON only' }));
    return;
  }
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let payload;
    try {
      payload = JSON.parse(body || '{}');
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Request body must be JSON.' }));
      return;
    }
    if (!payload.materialId || !payload.process) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Material and process are required.' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(fakePrice(payload)));
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('FAKE mock pricing server on http://127.0.0.1:' + PORT + '/');
});
