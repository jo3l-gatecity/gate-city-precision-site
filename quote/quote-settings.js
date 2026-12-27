/* Public quote-page settings. No shop rates, markups, or pricing formulas. */

(function (root) {
  'use strict';

  var SETTINGS = {
    // Keep false so this draft cannot create real quote rows or emails.
    ENABLE_SUBMIT: false,

    // Existing homepage quote-form endpoint. This draft does not call it.
    QUOTE_ENDPOINT: 'https://script.google.com/macros/s/AKfycbzC9PCPjM4q3JDPziJKfN7-zIsOvMszSVlNdxtcdDoUCJjSCUSVDAA2MmIEYtbS8gt-/exec',

    // Private pricing web app. Leave empty until Joel deploys it.
    // While this is empty, the page shows no instant price.
    PRICING_ENDPOINT: '',
    PRICING_TIMEOUT_MS: 8000,
    PRICING_DEBOUNCE_MS: 450,

    MAX_CAD_BYTES: 50 * 1024 * 1024,
    MAX_DRAWING_BYTES: 15 * 1024 * 1024,
    ALLOWED_CAD_EXT: ['step', 'stp', 'iges', 'igs'],

    // Labels only. Prices are not stored in the browser.
    MATERIALS: [
      { id: 'al-6061', label: '6061 aluminum', quoteOnly: false },
      { id: 'al-7075', label: '7075 aluminum', quoteOnly: false },
      { id: 'ss-303', label: '303 stainless', quoteOnly: false },
      { id: 'ss-304', label: '304 stainless', quoteOnly: false },
      { id: 'ss-174', label: '17-4 stainless', quoteOnly: false },
      { id: 'delrin', label: 'Delrin', quoteOnly: false },
      { id: 'titanium', label: 'Titanium', quoteOnly: false }
    ],
    QUANTITY_BREAKS: [1, 5, 10, 25, 50],

    // Detection only. A part counts as 3D surfacing when freeform area is
    // above both of these. Small fillets, chamfers, and edge breaks stay below them.
    SURFACING_MIN_AREA_IN2: 0.5,
    SURFACING_MIN_AREA_PCT: 3,
    // Face normals within about 8 degrees count as planar.
    SURFACING_PLANAR_DOT: 0.99,
    // A 2.5D wall has every normal within about 7 degrees of perpendicular to X, Y, or Z.
    SURFACING_WALL_AXIS_TOL: 0.12
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = SETTINGS;
  }
  root.GCP_QUOTE_SETTINGS = SETTINGS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
