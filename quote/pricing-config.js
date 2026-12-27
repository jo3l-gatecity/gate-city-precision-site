/* ------------------------------------------------------------------
   Gate City Precision instant-quote DRAFT configuration.

   Values marked JOEL_RATE come from Joel's quote workbook and stay editable.
   Values marked PLACEHOLDER are still draft numbers.
   Joel also provided two machine limits: 8,000 RPM maximum spindle speed
   and 150 in/min maximum cutting feed. Do not treat estimates from this
   draft as quotes.

   ENABLE_SUBMIT must stay false until the Apps Script endpoint is
   updated to accept this payload. While it is false, Send for review
   never posts to the live quote pipeline.
   ------------------------------------------------------------------ */

(function (root) {
  'use strict';

  var CONFIG = {
    // PLACEHOLDER: keep false so this draft cannot create real quote rows or emails.
    ENABLE_SUBMIT: false,

    // Existing Google Apps Script web app used by the homepage quote popup.
    // The wizard stores the URL for a later hookup and does not call it while
    // ENABLE_SUBMIT is false.
    QUOTE_ENDPOINT: 'https://script.google.com/macros/s/AKfycbzC9PCPjM4q3JDPziJKfN7-zIsOvMszSVlNdxtcdDoUCJjSCUSVDAA2MmIEYtbS8gt-/exec',

    MAX_CAD_BYTES: 50 * 1024 * 1024, // PLACEHOLDER: about 50 MB per CAD file
    MAX_DRAWING_BYTES: 15 * 1024 * 1024, // PLACEHOLDER: drawing PDF limit, matching the current form
    ALLOWED_CAD_EXT: ['step', 'stp', 'iges', 'igs'],

    // PLACEHOLDER: extra stock on each side of the bounding box, inches.
    STOCK_ALLOWANCE_IN: 0.125,

    // JOEL_RATE, source: Joel's quote workbook. Dollars per hour.
    MACHINE_RATE_USD_PER_HOUR: 105,
    SETUP_RATE_USD_PER_HOUR: 105,
    PROGRAMMING_RATE_USD_PER_HOUR: 105,
    // JOEL_RATE, source: Joel's quote workbook. Dollars per billable hour.
    TOOLING_ALLOWANCE_USD_PER_HOUR: 3,
    // JOEL_RATE, source: Joel's quote workbook.
    MATERIAL_MARKUP: 0.15,
    // JOEL_RATE, source: Joel's quote workbook.
    // Unused for finishes and quality add-ons: Bob's prices are final customer
    // prices and already include his markup, surcharges, and handling fee.
    OUTSIDE_SERVICES_MARKUP: 0.10,

    // PLACEHOLDER: programming minutes charged once per order, like setup.
    // Minutes depend on part complexity: base time, faces, and operations.
    PROGRAMMING_MINUTES: {
      base: 30,
      perFace: 0.40,
      perOperation: 10
    },

    // PLACEHOLDER: setup time in hours for each milling operation.
    SETUP_HOURS: {
      mill: 0.75
    },

    // PLACEHOLDER: typical operation and setup counts.
    // Clock template is a two-operation mill job: back side, then front side.
    OPERATION_COUNT: {
      mill: 2
    },

    // PLACEHOLDER: finishing time from surface area and face count.
    // Tuned with the derived Haas removal rate so clock_template lands near
    // 12 minutes of cycle time across two operations. Joel's note: about
    // 8 minutes on the back side and 3 minutes on the front, unless the
    // engraving is intricate.
    FINISHING_HOURS_PER_SQ_IN: 0.00080,
    FINISHING_HOURS_PER_FACE: 0.00040,

    // MACHINE PROFILE
    // Haas small VMC. Joel gave the spindle-speed and cutting-feed caps.
    // Other values are typical VF-1 / VF-2 class numbers until he picks the model.
    MACHINE_PROFILE: {
      name: 'Haas small VMC',
      modelClass: 'VF-1 / VF-2 class', // PLACEHOLDER: exact model not chosen
      maxSpindleRpm: 8000,            // JOEL: maximum spindle speed
      maxCuttingFeedIpm: 150,         // JOEL: maximum cutting feed, in/min
      travelXIn: 20.0,                // PLACEHOLDER: VF-1 class X travel
      travelYIn: 16.0,                // PLACEHOLDER: VF-1 class Y travel
      travelZIn: 20.0,                // PLACEHOLDER: VF-1 class Z travel
      spindlePowerHp: 30,             // PLACEHOLDER: VF-1 / VF-2 class spindle power
      rapidXIpm: 1000,                // PLACEHOLDER: VF-1 / VF-2 class rapid
      rapidYIpm: 1000,                // PLACEHOLDER: VF-1 / VF-2 class rapid
      rapidZIpm: 1000,                // PLACEHOLDER: VF-1 / VF-2 class rapid
      toolChangerCapacity: 20,        // PLACEHOLDER: VF-1 / VF-2 class carousel
      toolChangeTimeSec: 4.2,         // PLACEHOLDER: VF-1 / VF-2 class tool-to-tool time
      toolsPerOperation: 3,           // PLACEHOLDER: tools used on each setup
      rapidMovesPerOperation: 8,      // PLACEHOLDER: rapid moves counted per operation
      cutEfficiency: 0.34             // PLACEHOLDER: share of capped MRR used after air cuts and small features
    },

    // COMPETITIVENESS
    // Keep estimates honest and competitive. A one-man shop should not lowball.
    // PLACEHOLDER: estimate band around the calculated per-part price.
    ESTIMATE_RANGE: 0.25,
    // PLACEHOLDER: optional discount. The price cannot fall below the cost floor.
    DISCOUNT: 0.0,
    // PLACEHOLDER: minimum order charge in dollars. Also part of the cost floor.
    MINIMUM_ORDER_USD: 150,
    // PLACEHOLDER: rush premium.
    RUSH_MULTIPLIER: 1.50,

    // PLACEHOLDER: multipliers.
    TOLERANCE_MULTIPLIER: {
      standard: 1.0,
      tight: 1.35 // unused for instant price; tight routes to manual review
    },

    // Mill envelope comes from MACHINE_PROFILE travels.
    QUANTITY_BREAKS: [1, 5, 10, 25, 50],
    MAX_INSTANT_QTY: 99, // PLACEHOLDER: 100+ routes to a hand quote

    LEAD_TIME_DAYS: {
      standard: 10, // PLACEHOLDER
      rush: 5       // PLACEHOLDER
    },

    // PLACEHOLDER material list. Titanium is quote-only.
    MATERIALS: [
      {
        id: 'al-6061',
        label: '6061 aluminum',
        pricePerCubicInch: 0.85,          // PLACEHOLDER $/in³
        surfaceSpeedSfm: 800,             // PLACEHOLDER
        chipLoadIn: 0.004,                // PLACEHOLDER
        flutes: 3,                        // PLACEHOLDER
        toolDiameterIn: 0.5,              // PLACEHOLDER
        radialStepover: 0.40,             // PLACEHOLDER: fraction of tool diameter
        axialDepthIn: 0.20,               // PLACEHOLDER
        mrrIn3PerMinPerHp: 1.20,          // PLACEHOLDER: power-limited MRR
        quoteOnly: false
      },
      {
        id: 'al-7075',
        label: '7075 aluminum',
        pricePerCubicInch: 1.40,          // PLACEHOLDER $/in³
        surfaceSpeedSfm: 700,             // PLACEHOLDER
        chipLoadIn: 0.0035,               // PLACEHOLDER
        flutes: 3,                        // PLACEHOLDER
        toolDiameterIn: 0.5,              // PLACEHOLDER
        radialStepover: 0.40,             // PLACEHOLDER
        axialDepthIn: 0.18,               // PLACEHOLDER
        mrrIn3PerMinPerHp: 1.00,          // PLACEHOLDER
        quoteOnly: false
      },
      {
        id: 'ss-303',
        label: '303 stainless',
        pricePerCubicInch: 2.20,          // PLACEHOLDER $/in³
        surfaceSpeedSfm: 250,             // PLACEHOLDER
        chipLoadIn: 0.0025,               // PLACEHOLDER
        flutes: 4,                        // PLACEHOLDER
        toolDiameterIn: 0.5,              // PLACEHOLDER
        radialStepover: 0.30,             // PLACEHOLDER
        axialDepthIn: 0.12,               // PLACEHOLDER
        mrrIn3PerMinPerHp: 0.40,          // PLACEHOLDER
        quoteOnly: false
      },
      {
        id: 'ss-304',
        label: '304 stainless',
        pricePerCubicInch: 2.00,          // PLACEHOLDER $/in³
        surfaceSpeedSfm: 220,             // PLACEHOLDER
        chipLoadIn: 0.0022,               // PLACEHOLDER
        flutes: 4,                        // PLACEHOLDER
        toolDiameterIn: 0.5,              // PLACEHOLDER
        radialStepover: 0.30,             // PLACEHOLDER
        axialDepthIn: 0.10,               // PLACEHOLDER
        mrrIn3PerMinPerHp: 0.35,          // PLACEHOLDER
        quoteOnly: false
      },
      {
        id: 'ss-174',
        label: '17-4 stainless',
        pricePerCubicInch: 3.50,          // PLACEHOLDER $/in³
        surfaceSpeedSfm: 180,             // PLACEHOLDER
        chipLoadIn: 0.0020,               // PLACEHOLDER
        flutes: 4,                        // PLACEHOLDER
        toolDiameterIn: 0.5,              // PLACEHOLDER
        radialStepover: 0.25,             // PLACEHOLDER
        axialDepthIn: 0.08,               // PLACEHOLDER
        mrrIn3PerMinPerHp: 0.28,          // PLACEHOLDER
        quoteOnly: false
      },
      {
        id: 'delrin',
        label: 'Delrin',
        pricePerCubicInch: 1.10,          // PLACEHOLDER $/in³
        surfaceSpeedSfm: 900,             // PLACEHOLDER
        chipLoadIn: 0.005,                // PLACEHOLDER
        flutes: 2,                        // PLACEHOLDER
        toolDiameterIn: 0.5,              // PLACEHOLDER
        radialStepover: 0.45,             // PLACEHOLDER
        axialDepthIn: 0.25,               // PLACEHOLDER
        mrrIn3PerMinPerHp: 1.50,          // PLACEHOLDER
        quoteOnly: false
      },
      {
        id: 'titanium',
        label: 'Titanium',
        pricePerCubicInch: 8.00,          // PLACEHOLDER $/in³, unused while quote-only
        surfaceSpeedSfm: 120,             // PLACEHOLDER, unused while quote-only
        chipLoadIn: 0.0015,               // PLACEHOLDER, unused while quote-only
        flutes: 4,                        // PLACEHOLDER, unused while quote-only
        toolDiameterIn: 0.5,              // PLACEHOLDER, unused while quote-only
        radialStepover: 0.20,             // PLACEHOLDER, unused while quote-only
        axialDepthIn: 0.06,               // PLACEHOLDER, unused while quote-only
        mrrIn3PerMinPerHp: 0.15,          // PLACEHOLDER, unused while quote-only
        quoteOnly: true
      }
    ],

    // BOB_PRICE, source: Bob's vendor pricing. Final customer prices.
    // Lot charges are once per order. Do not apply OUTSIDE_SERVICES_MARKUP.
    FINISHES: {
      beadBlast: { lot: 275, perPart: 2, extraLeadDays: 3 },
      blastMinimumWithAnodize: 120,
      anodize: {
        clear: { lot: 300, perPart: 2, extraLeadDays: 5 },
        black: { lot: 325, perPart: 2, extraLeadDays: 5 },
        color: { lot: 350, perPart: 3, extraLeadDays: 8 }
      }
    },

    // BOB_PRICE, source: Bob's vendor pricing. Final customer prices.
    // Lot or flat charges are once per order. Do not apply OUTSIDE_SERVICES_MARKUP.
    ADDONS: [
      { id: 'dimensionalReport', flag: 'dimensionalReport', label: 'Dimensional report, in-house, first piece', lot: 175, perPart: 0, extraLeadDays: 1, needsDrawing: true },
      { id: 'inspection100', flag: 'inspection100', label: '100% inspection', lot: 175, perPart: 12, extraLeadDays: 1, needsDrawing: true },
      { id: 'cmmReport', flag: 'cmmReport', label: 'Outside lab or CMM report', lot: 325, perPart: 0, extraLeadDays: 5, needsDrawing: true },
      { id: 'firstArticle', flag: 'firstArticle', label: 'AS9102 FAI, outsourced', lot: 695, perPart: 0, extraLeadDays: 10, needsDrawing: true },
      { id: 'certificateOfConformance', flag: 'certificateOfConformance', label: 'Certificate of conformance', lot: 30, perPart: 0, extraLeadDays: 0, needsDrawing: false }
    ],

    ANODIZE_COLORS: ['clear', 'black', 'blue', 'red', 'gold']
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = CONFIG;
  }
  root.GCP_QUOTE_CONFIG = CONFIG;
})(typeof globalThis !== 'undefined' ? globalThis : this);
