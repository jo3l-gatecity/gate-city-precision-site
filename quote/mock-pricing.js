/* Clearly fake preview prices. Not Joel's rates, Bob's prices, or the shop formula. */

(function (root) {
  'use strict';

  // Invented preview factors only. Aluminum is lowest and titanium is highest.
  var FAKE_MATERIAL = {
    'al-6061': 1.25,
    'al-7075': 1.75,
    delrin: 2.25,
    'ss-304': 3.25,
    'ss-303': 3.75,
    'ss-174': 4.25,
    steel: 3.5,
    titanium: 9.5
  };

  function money(n) {
    return Math.round(n * 100) / 100;
  }

  function fakeMaterialFactor(materialId) {
    if (Object.prototype.hasOwnProperty.call(FAKE_MATERIAL, materialId)) return FAKE_MATERIAL[materialId];
    return 5;
  }

  function fakeSize(payload) {
    var measurements = payload.measurements || {};
    var bbox = measurements.bboxIn || [1, 1, 1];
    var stockVolume = Math.max(0, Number(bbox[0]) || 0) * Math.max(0, Number(bbox[1]) || 0) * Math.max(0, Number(bbox[2]) || 0);
    var partVolume = Math.max(0, Number(measurements.volumeIn3) || 0);
    var removedVolume = Math.max(0, stockVolume - partVolume);
    var area = Math.max(0, Number(measurements.surfaceAreaIn2) || 0);
    return { stockVolume: stockVolume, removedVolume: removedVolume, area: area };
  }

  function fakePrice(payload) {
    var qty = Math.max(1, parseInt(payload.quantity, 10) || 1);
    var reasons = [];
    var messages = [];
    if (payload.parseFailed) {
      reasons.push('parse_failed');
      messages.push('The CAD file could not be opened, so this part needs a hand quote.');
    }
    if (payload.tolerance === 'tight') {
      reasons.push('tight_tolerance');
      messages.push('Tolerances tighter than ±0.005 in need a manual review.');
    }
    if (payload.looksRound || payload.looks_round) {
      reasons.push('looks_round');
      messages.push('This part looks round, so Joel will review the best way to make it and get back to you within one business day.');
    }
    var bbox = payload.measurements && payload.measurements.bboxIn;
    if (bbox && Math.max(bbox[0], bbox[1], bbox[2]) > 21) {
      reasons.push('oversize');
      messages.push('Part is larger than the placeholder VF-1 / VF-2 class work envelope (20 × 16 × 20 in).');
    }

    var result = {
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

    var size = fakeSize(payload);
    var factor = fakeMaterialFactor(payload.materialId);
    var materialCost = size.stockVolume * factor;
    var removalCost = size.removedVolume * factor * 0.5;
    var areaCost = size.area * 0.2;
    var surfacingCost = payload.has_3d_surfacing ? 7 + Math.max(0, Number(payload.freeform_area_in2) || 0) * 1.5 : 0;

    function row(quantity) {
      var rush = payload.leadTime === 'rush' ? 1.2 : 1;
      var each = money((
        20 +
        materialCost +
        removalCost +
        areaCost +
        surfacingCost +
        (payload.beadBlast ? 3 : 0) +
        (payload.anodize ? 4 : 0) +
        (payload.dimensionalReport ? 2 : 0) +
        (payload.firstArticle ? 5 : 0) +
        (payload.certificateOfConformance ? 1 : 0) +
        (100 / quantity)
      ) * rush);
      return {
        quantity: quantity,
        perPart: each,
        orderTotal: money(each * quantity),
        perPartLow: each,
        perPartHigh: money(each * 1.25)
      };
    }

    var current = row(qty);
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

  var api = { fakePrice: fakePrice, fakeMaterialFactor: fakeMaterialFactor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GCP_FAKE_PRICING = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
