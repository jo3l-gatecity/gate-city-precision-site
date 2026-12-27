#!/usr/bin/env node
'use strict';

const http = require('http');

const PORT = Number(process.env.MOCK_QUOTE_PORT || 8092);
let last = null;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function decodedSize(files) {
  return (files || []).reduce((sum, file) => {
    const data = String((file && file.data) || '');
    return sum + Math.floor(data.length * 3 / 4);
  }, 0);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === 'GET' && req.url.indexOf('/last') === 0) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(last));
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'fake-mock-quote' }));
    return;
  }
  const raw = await readBody(req);
  let payload = {};
  try { payload = JSON.parse(raw); } catch (err) { payload = {}; }
  last = payload;
  const fail = req.url.indexOf('fail=1') !== -1 || payload.notes === 'FORCE_FAIL';
  if (fail) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Mock quote endpoint failed.' }));
    return;
  }
  if (payload.source !== 'instant-quote-wizard') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Expected a wizard payload.' }));
    return;
  }
  if (payload.itarCui === 'yes' || payload.itar_cui === true) {
    if (Array.isArray(payload.files) && payload.files.length) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'ITAR payload included a file.' }));
      return;
    }
  }
  if (decodedSize(payload.files) > 20 * 1024 * 1024) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'File is over the size limit.' }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, id: 'mock-quote-1' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('mock quote server on ' + PORT);
});
