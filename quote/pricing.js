/* Instant-quote pricing. All rates come from pricing-config.js. */

(function (root) {
  'use strict';

  function money(n) {
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  function findById(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function fitsEnvelope(measurements, process, config) {
    if (!measurements || !measurements.bboxIn) return { fits: false, reason: 'No measurements' };
    var bbox = measurements.bboxIn.slice().sort(function (a, b) { return b - a; });
    var machine = config.MACHINE_PROFILE;
    var millDims = [machine.travelXIn, machine.travelYIn, machine.travelZIn].sort(function (a, b) { return b - a; });
    if (bbox[0] > millDims[0] + 1e-6 || bbox[1] > millDims[1] + 1e-6 || bbox[2] > millDims[2] + 1e-6) {
      return {
        fits: false,
        reason: 'Part is larger than the placeholder ' + machine.modelClass +
          ' work envelope (' + machine.travelXIn + ' × ' + machine.travelYIn + ' × ' + machine.travelZIn + ' in).'
      };
    }
    return { fits: true };
  }

  function manualReasons(input, config) {
    var reasons = [];
    var measurements = input.measurements;
    if (input.parseFailed) {
      reasons.push('The CAD file could not be opened, so this part needs a hand quote.');
    }
    if (input.itarCui === 'yes') {
      reasons.push('ITAR or CUI parts are quoted manually through a secure process. Do not upload controlled CAD here.');
    }
    if (input.materialId) {
      var material = findById(config.MATERIALS, input.materialId);
      if (material && material.quoteOnly) {
        reasons.push(material.label + ' is quote-only in this draft.');
      }
    }
    if (input.tolerance === 'tight') {
      reasons.push('Tolerances tighter than ±0.005 in need a manual review.');
    }
    if (input.looksRound) {
      reasons.push('looks_round');
    }
    if (input.process === 'milling_turning') {
      reasons.push('Milling + turning parts are quoted by hand. We\'ll get back to you within one business day.');
    }
    if (input.finishSpecial) {
      reasons.push('Masking, plugging, or a special finish color is quoted by hand.');
    }
    if (input.quantity >= 100) {
      reasons.push('Quantities of 100 or more are quoted by hand.');
    }
    if (measurements) {
      var fit = fitsEnvelope(measurements, 'mill', config);
      if (!fit.fits) reasons.push(fit.reason);
    }
    return reasons;
  }

  function deriveCut(material, machine) {
    var rpmFromSpeed = material.surfaceSpeedSfm * 12 / (Math.PI * material.toolDiameterIn);
    var rpm = Math.min(machine.maxSpindleRpm, rpmFromSpeed);
    var feedFromChip = rpm * material.flutes * material.chipLoadIn;
    var feedIpm = Math.min(machine.maxCuttingFeedIpm, feedFromChip);
    var radialWidthIn = material.toolDiameterIn * material.radialStepover;
    var geometricMrr = radialWidthIn * material.axialDepthIn * feedIpm;
    var powerMrr = machine.spindlePowerHp * material.mrrIn3PerMinPerHp;
    var cappedMrr = Math.min(geometricMrr, powerMrr);
    var effectiveMrrIn3PerMin = cappedMrr * machine.cutEfficiency;
    return {
      rpm: rpm,
      rpmLimitedBySpindle: rpmFromSpeed > machine.maxSpindleRpm + 1e-9,
      feedIpm: feedIpm,
      feedLimitedByMachine: feedFromChip > machine.maxCuttingFeedIpm + 1e-9,
      geometricMrrIn3PerMin: geometricMrr,
      powerMrrIn3PerMin: powerMrr,
      cappedMrrIn3PerMin: cappedMrr,
      effectiveMrrIn3PerMin: effectiveMrrIn3PerMin,
      removalRateIn3PerHour: effectiveMrrIn3PerMin * 60
    };
  }

  function addonById(config, id) {
    return findById(config.ADDONS, id);
  }

  function selectedAddons(options, config) {
    return config.ADDONS.filter(function (addon) { return !!options[addon.flag]; });
  }

  function anodizeSpec(color, config) {
    var key = String(color || '').toLowerCase();
    if (key === 'clear') return config.FINISHES.anodize.clear;
    if (key === 'black') return config.FINISHES.anodize.black;
    if (key === 'blue' || key === 'red' || key === 'gold') return config.FINISHES.anodize.color;
    return null;
  }

  function finishQuote(options, quantity, config) {
    var lines = [];
    var cost = 0;
    var lead = 0;
    var blast = !!options.beadBlast;
    var anodize = !!options.anodize;
    if (anodize) {
      var spec = anodizeSpec(options.anodizeColor, config);
      if (spec) {
        var anodizeCost = spec.lot + spec.perPart * quantity;
        cost += anodizeCost;
        lead = Math.max(lead, spec.extraLeadDays);
        lines.push({ label: 'Type II anodize ' + String(options.anodizeColor).toLowerCase(), cost: anodizeCost, extraLeadDays: spec.extraLeadDays });
      }
    }
    var anodizePriced = anodize && !!anodizeSpec(options.anodizeColor, config);
    if (blast && anodizePriced) {
      var blastWithAnodize = config.FINISHES.blastMinimumWithAnodize + config.FINISHES.beadBlast.perPart * quantity;
      cost += blastWithAnodize;
      lead = Math.max(lead, config.FINISHES.beadBlast.extraLeadDays);
      lines.push({ label: 'Bead blast with anodize', cost: blastWithAnodize, extraLeadDays: config.FINISHES.beadBlast.extraLeadDays });
    } else if (blast) {
      var blastCost = config.FINISHES.beadBlast.lot + config.FINISHES.beadBlast.perPart * quantity;
      cost += blastCost;
      lead = Math.max(lead, config.FINISHES.beadBlast.extraLeadDays);
      lines.push({ label: 'Bead blast', cost: blastCost, extraLeadDays: config.FINISHES.beadBlast.extraLeadDays });
    }
    return { cost: cost, leadDays: lead, lines: lines };
  }

  function leadTimeDays(options, config) {
    var days = options.leadTime === 'rush' ? config.LEAD_TIME_DAYS.rush : config.LEAD_TIME_DAYS.standard;
    var finishLead = finishQuote(options, 1, config).leadDays;
    var inspectionLead = 0;
    selectedAddons(options, config).forEach(function (addon) {
      inspectionLead = Math.max(inspectionLead, addon.extraLeadDays);
    });
    return days + finishLead + inspectionLead;
  }

  function nonCutMinutes(measurements, process, config) {
    var machine = config.MACHINE_PROFILE;
    var operationCount = config.OPERATION_COUNT.mill || 1;
    var toolChanges = operationCount * machine.toolsPerOperation;
    var toolChangeMin = toolChanges * machine.toolChangeTimeSec / 60;
    var rapidIpm = Math.min(machine.rapidXIpm, machine.rapidYIpm, machine.rapidZIpm);
    var rapidDistanceIn = operationCount * machine.rapidMovesPerOperation *
      (measurements.bboxIn[0] + measurements.bboxIn[1] + measurements.bboxIn[2]);
    var rapidMin = rapidIpm > 0 ? rapidDistanceIn / rapidIpm : 0;
    return {
      operationCount: operationCount,
      toolChangeMin: toolChangeMin,
      rapidMin: rapidMin
    };
  }

  function stockFromBbox(bboxIn, allowance) {
    return {
      x: bboxIn[0] + 2 * allowance,
      y: bboxIn[1] + 2 * allowance,
      z: bboxIn[2] + 2 * allowance
    };
  }

  function priceForQuantity(measurements, options, quantity, config) {
    var material = findById(config.MATERIALS, options.materialId);
    var process = 'mill';
    var allowance = config.STOCK_ALLOWANCE_IN;
    var stock = stockFromBbox(measurements.bboxIn, allowance);
    var stockVolume = stock.x * stock.y * stock.z;
    var partVolume = measurements.volumeIn3;
    var removedVolume = Math.max(0, stockVolume - partVolume);
    var materialCost = stockVolume * material.pricePerCubicInch;
    var cut = deriveCut(material, config.MACHINE_PROFILE);
    var cutHours = cut.removalRateIn3PerHour > 0 ? removedVolume / cut.removalRateIn3PerHour : 0;
    var finishingHours =
      measurements.surfaceAreaIn2 * config.FINISHING_HOURS_PER_SQ_IN +
      measurements.faceCount * config.FINISHING_HOURS_PER_FACE;
    var extras = nonCutMinutes(measurements, process, config);
    var machiningHours = cutHours + finishingHours + (extras.toolChangeMin + extras.rapidMin) / 60;
    var machiningCost = machiningHours * config.MACHINE_RATE_USD_PER_HOUR;
    var operationCount = config.OPERATION_COUNT.mill || 1;
    var setupCount = operationCount;
    var setupHours = config.SETUP_HOURS[process] * setupCount;
    var setupCost = setupHours * config.SETUP_RATE_USD_PER_HOUR;
    var programmingMinutes =
      config.PROGRAMMING_MINUTES.base +
      measurements.faceCount * config.PROGRAMMING_MINUTES.perFace +
      operationCount * config.PROGRAMMING_MINUTES.perOperation;
    var programmingHours = programmingMinutes / 60;
    var programmingCost = programmingHours * config.PROGRAMMING_RATE_USD_PER_HOUR;
    var materialCostRaw = materialCost;
    materialCost = materialCostRaw * (1 + config.MATERIAL_MARKUP);
    var finish = finishQuote(options, quantity, config);
    var finishCostOrder = finish.cost;
    var finishCost = finishCostOrder / quantity;
    var addonLines = selectedAddons(options, config).map(function (addon) {
      var cost = addon.lot + addon.perPart * quantity;
      return {
        id: addon.id,
        label: addon.label,
        cost: cost,
        extraLeadDays: addon.extraLeadDays
      };
    });
    var addonCostOrder = addonLines.reduce(function (sum, line) { return sum + line.cost; }, 0);
    var billableHours = machiningHours * quantity + setupHours + programmingHours;
    var toolingCost = billableHours * config.TOOLING_ALLOWANCE_USD_PER_HOUR;
    var toleranceMultiplier = config.TOLERANCE_MULTIPLIER[options.tolerance] || 1;
    var rushMultiplier = options.leadTime === 'rush' ? config.RUSH_MULTIPLIER : 1;
    var costFloor = Math.max(
      config.MINIMUM_ORDER_USD,
      (machiningCost + materialCost) * quantity + setupCost + programmingCost + toolingCost + finishCostOrder + addonCostOrder
    );
    var orderBeforeDiscount =
      ((materialCost + machiningCost) * quantity + setupCost + programmingCost + toolingCost + finishCostOrder + addonCostOrder) *
      toleranceMultiplier *
      rushMultiplier;
    var discount = Math.max(0, config.DISCOUNT || 0);
    var orderAfterDiscount = orderBeforeDiscount * (1 - discount);
    var orderTotal = Math.max(costFloor, orderAfterDiscount);
    var perPart = orderTotal / quantity;
    var range = config.ESTIMATE_RANGE;
    var floorPerPart = costFloor / quantity;
    return {
      quantity: quantity,
      stockIn: stock,
      stockVolumeIn3: stockVolume,
      partVolumeIn3: partVolume,
      removedVolumeIn3: removedVolume,
      materialCostRaw: materialCostRaw,
      materialCost: materialCost,
      materialMarkup: config.MATERIAL_MARKUP,
      cutHours: cutHours,
      finishingHours: finishingHours,
      toolChangeMin: extras.toolChangeMin,
      rapidMin: extras.rapidMin,
      derivedRpm: cut.rpm,
      derivedFeedIpm: cut.feedIpm,
      derivedRemovalRateIn3PerHour: cut.removalRateIn3PerHour,
      machiningHours: machiningHours,
      cycleTimeMin: machiningHours * 60,
      operationCount: operationCount,
      setupCount: setupCount,
      machiningCost: machiningCost,
      setupHours: setupHours,
      setupCost: setupCost,
      setupPerPart: setupCost / quantity,
      programmingMinutes: programmingMinutes,
      programmingHours: programmingHours,
      programmingCost: programmingCost,
      billableHours: billableHours,
      toolingCost: toolingCost,
      finishLines: finish.lines,
      finishCost: finishCost,
      finishCostOrder: finishCostOrder,
      finishLeadDays: finish.leadDays,
      addonLines: addonLines,
      addonCostOrder: addonCostOrder,
      outsideServicesMarkupApplied: false,
      leadTimeDays: leadTimeDays(options, config),
      toleranceMultiplier: toleranceMultiplier,
      rushMultiplier: rushMultiplier,
      discount: discount,
      costFloor: money(costFloor),
      floorApplied: orderTotal > orderAfterDiscount + 1e-9,
      minimumApplied: costFloor === config.MINIMUM_ORDER_USD && orderTotal === config.MINIMUM_ORDER_USD,
      orderBeforeMin: orderBeforeDiscount,
      orderTotal: money(orderTotal),
      perPart: money(perPart),
      perPartLow: money(Math.max(floorPerPart, perPart * (1 - range))),
      perPartHigh: money(perPart * (1 + range)),
      orderLow: money(Math.max(costFloor, orderTotal * (1 - range))),
      orderHigh: money(orderTotal * (1 + range))
    };
  }

  function estimate(input, config) {
    config = config || root.GCP_QUOTE_CONFIG;
    var reasons = manualReasons(input, config);
    var quantity = Math.max(1, parseInt(input.quantity, 10) || 1);
    var result = {
      manual: reasons.length > 0,
      reasons: reasons,
      quantity: quantity,
      leadTimeDays: leadTimeDays(input, config),
      breaks: []
    };
    if (input.measurements && !input.parseFailed && input.materialId) {
      var material = findById(config.MATERIALS, input.materialId);
      if (material) {
        var timed = priceForQuantity(input.measurements, input, quantity, config);
        result.cycleTimeMin = timed.cycleTimeMin;
        result.operationCount = timed.operationCount;
        result.setupCount = timed.setupCount;
      }
    }
    if (result.manual || !input.measurements || input.parseFailed) {
      return result;
    }
    var current = priceForQuantity(input.measurements, input, quantity, config);
    result.current = current;
    result.breaks = config.QUANTITY_BREAKS.map(function (qty) {
      var row = priceForQuantity(input.measurements, input, qty, config);
      return {
        quantity: qty,
        perPart: row.perPart,
        orderTotal: row.orderTotal,
        perPartLow: row.perPartLow,
        perPartHigh: row.perPartHigh
      };
    });
    return result;
  }

  var api = {
    estimate: estimate,
    priceForQuantity: priceForQuantity,
    manualReasons: manualReasons,
    fitsEnvelope: fitsEnvelope,
    stockFromBbox: stockFromBbox,
    deriveCut: deriveCut,
    leadTimeDays: leadTimeDays,
    finishQuote: finishQuote,
    money: money
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.GCPPricing = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
