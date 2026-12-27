#!/usr/bin/env node
'use strict';

/*
  FAKE local pricing mock for preview and tests.
  These numbers are invented. They are not Joel's rates, Bob's prices, or the shop formula.
*/

const http = require('http');

const PORT = Number(process.env.MOCK_PRICING_PORT || 8091);

function money(n) {
  return Math.round(n * 100) / 100;
}

function fakePrice(payload) {
  const qty = Math.max(1, parseInt(payload.quantity, 10) || 1);
  const reasons = [];
  const messages = [];
  if (payload.parseFailed) {
    reasons.push('parse_failed');
    messages.push('The CAD file could not be opened, so this part needs a hand quote.');
  }
  if (payload.itarCui === 'yes') {
    reasons.push('itar_cui');
    messages.push('ITAR or CUI parts are quoted manually through a secure process. Do not upload controlled CAD here.');
  }
  if (payload.materialId === 'titanium') {
    reasons.push('quote_only_material');
    messages.push('Titanium is quote-only in this draft.');
  }
  if (payload.tolerance === 'tight') {
    reasons.push('tight_tolerance');
    messages.push('Tolerances tighter than ±0.005 in need a manual review.');
  }
  if (payload.looksRound || payload.looks_round) {
    reasons.push('looks_round');
    messages.push('This part looks round, so Joel will review the best way to make it and get back to you within one business day.');
  }
  if (payload.process && payload.process !== 'milling') {
    reasons.push('unsupported_process');
    messages.push('This draft prices CNC milling only. Use Request a Quote for other work.');
  }
  if (payload.finishSpecial || payload.inspection100 || payload.cmmReport || (payload.beadBlast && payload.anodize)) {
    reasons.push('unsupported_option');
    messages.push('That option is not offered in this draft. Use Request a Quote.');
  }
  if (payload.anodize && payload.anodizeColor && payload.anodizeColor !== 'clear' && payload.anodizeColor !== 'black') {
    reasons.push('unsupported_option');
    messages.push('That finish is not offered in this draft. Use Request a Quote.');
  }
  if (qty >= 100) {
    reasons.push('quantity');
    messages.push('Quantities of 100 or more are quoted by hand.');
  }
  const bbox = payload.measurements && payload.measurements.bboxIn;
  if (bbox && (Math.max(bbox[0], bbox[1], bbox[2]) > 21)) {
    reasons.push('oversize');
    messages.push('Part is larger than the placeholder VF-1 / VF-2 class work envelope (20 × 16 × 20 in).');
  }
  // Fake review cutoff for the local mock only. Not a shop limit.
  if (Number(payload.freeform_area_in2) > 500) {
    reasons.push('freeform_area');
    messages.push('This mock sends very large freeform areas to a hand quote.');
  }

  const result = {
    ok: true,
    mock: true,
    manual: reasons.length > 0,
    reasons: reasons,
    messages: messages,
    quantity: qty,
    leadTimeDays: payload.leadTime === 'rush' ? 4 : 9,
    breaks: [],
    finishLines: [],
    addonLines: [],
    cycleTimeMin: 1,
    operationCount: 1
  };
  if (result.manual) return result;

  function row(quantity) {
    const rush = payload.leadTime === 'rush' ? 1.2 : 1;
    const surfacing = payload.has_3d_surfacing ? 7 : 0;
    const each = money((20 + surfacing + (payload.beadBlast ? 3 : 0) + (payload.anodize ? 4 : 0) + (payload.dimensionalReport ? 2 : 0) + (payload.firstArticle ? 5 : 0) + (payload.certificateOfConformance ? 1 : 0) + (100 / quantity)) * rush);
    return {
      quantity: quantity,
      perPart: each,
      orderTotal: money(each * quantity),
      perPartLow: each,
      perPartHigh: money(each * 1.25)
    };
  }

  const current = row(qty);
  result.perPart = current.perPart;
  result.orderTotal = current.orderTotal;
  result.perPartLow = current.perPartLow;
  result.perPartHigh = current.perPartHigh;
  result.estimateLowUsd = current.perPartLow;
  result.estimateHighUsd = current.perPartHigh;
  result.breaks = [1, 5, 10, 25, 50].map(row);
  if (payload.beadBlast) result.finishLines.push({ label: 'Bead blast', cost: 3, extraLeadDays: 1 });
  if (payload.anodize) result.finishLines.push({ label: 'Type II anodize ' + (payload.anodizeColor || ''), cost: 4, extraLeadDays: 1 });
  if (payload.dimensionalReport) result.addonLines.push({ label: 'Dimensional inspection report (first piece)', cost: 2, extraLeadDays: 1 });
  if (payload.firstArticle) result.addonLines.push({ label: 'AS9102 First Article', cost: 5, extraLeadDays: 1 });
  if (payload.certificateOfConformance) result.addonLines.push({ label: 'Certificate of Conformance', cost: 1, extraLeadDays: 0 });
  if (payload.beadBlast) result.leadTimeDays += 1;
  if (payload.anodize) result.leadTimeDays += 1;
  if (payload.firstArticle) result.leadTimeDays += 1;
  return result;
}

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
