/* Public quote-page settings. No shop rates, markups, or pricing formulas. */

(function (root) {
  'use strict';

  var SETTINGS = {
    // Live wizard submit. The existing Request a Quote form is unchanged.
    ENABLE_SUBMIT: true,
    SUBMIT_TIMEOUT_MS: 90000,
    MAX_SUBMIT_BYTES: 15 * 1024 * 1024,

    // Existing homepage quote-form endpoint. Wizard submits use this same URL.
    QUOTE_ENDPOINT: 'https://script.google.com/macros/s/AKfycbwTSyBhhx3L7-LpHZOt2PU-IGEHRPbIDL3Mexhtf04ox6izzls_a76CgvWjqcOJvxyvqA/exec',

    // Private pricing web app deployed by Joel. The URL exposes no rates.
    PRICING_ENDPOINT: 'https://script.google.com/macros/s/AKfycbzgkeYKFz0ZkR9TuFE0rMYoQwXvvbKy6jziso5Wdl9rb39V7kY_QumUoxntlOL-g3i93g/exec',
    PRICING_TIMEOUT_MS: 15000,
    PRICING_DEBOUNCE_MS: 400,

    MAX_CAD_BYTES: 50 * 1024 * 1024,
    MAX_DRAWING_BYTES: 15 * 1024 * 1024,
    ALLOWED_CAD_EXT: ['step', 'stp', 'iges', 'igs'],

    // Temporary: aluminum-only instant estimates.
    // Add ids from MATERIALS below to offer those materials again, here and on the homepage form.
    // Doesn't change any material data or prices.
    ENABLED_MATERIALS: ['al-6061', 'al-7075'],
    // Manual quote only. Never sent to the pricing service.
    OTHER_MATERIAL: { id: 'other', label: 'Other material (quoted on request)' },
    // Former homepage form option, shown only if 'steel' is added to ENABLED_MATERIALS.
    HOMEPAGE_EXTRA_MATERIALS: [{ id: 'steel', label: 'Carbon / Alloy Steel' }],

    // Labels only. Prices are not stored in the browser.
    // Keep all entries so hidden materials can be turned back on.
    MATERIALS: [
      { id: 'al-6061', label: '6061-T6 aluminum' },
      { id: 'al-7075', label: '7075-T6 aluminum' },
      { id: 'ss-303', label: '303 stainless' },
      { id: 'ss-304', label: '304 stainless' },
      { id: 'ss-174', label: '17-4 stainless' },
      { id: 'delrin', label: 'Delrin' },
      { id: 'titanium', label: 'Titanium' }
    ],
    // Hidden homepage form finishes. Set show to true to offer one again.
    HOMEPAGE_OPTIONAL_FINISHES: [
      { label: 'Passivate', before: 'Bead blast', show: false },
      { label: 'Heat treat', before: 'Per print', show: false }
    ],
    QUANTITY_BREAKS: [1, 5, 10, 25, 50],

    // Detection only. A part counts as 3D surfacing when freeform area is
    // above both of these. Small fillets, chamfers, and edge breaks stay below them.
    SURFACING_MIN_AREA_IN2: 0.5,
    SURFACING_MIN_AREA_PCT: 3,
    // Face normals within about 8 degrees count as planar.
    SURFACING_PLANAR_DOT: 0.99,
    // A 2.5D wall has every normal within about 7 degrees of perpendicular to X, Y, or Z.
    SURFACING_WALL_AXIS_TOL: 0.12,

    // Machined-side detection only.
    // Chamfer, fillet, and blend faces whose narrowest width is at or below this are edge breaks.
    EDGE_BREAK_MAX_WIDTH_IN: 0.06,
    // A planar face within this distance of a bounding-box plane is a stock face.
    SIDE_STOCK_PLANE_TOL_IN: 0.002,
    // Unassigned feature area above this share marks detection as uncertain.
    SIDE_UNASSIGNED_SHARE_MAX: 0.05,
    SIDE_DETECTION_BUDGET_MS: 200,
    // Longest sideways reach assumed for a tool, measured from the stock boundary on that side.
    MAX_REACH_IN: 2.0,
    // Drilled holes deeper than this multiple of their diameter need review.
    HOLE_MAX_DEPTH_TO_DIAMETER: 10,
    // Pockets and counterbores deeper than this multiple of their narrowest width need review.
    POCKET_MAX_DEPTH_TO_WIDTH: 4,
    // Corner fillet radius below this still counts as a sharp inside corner.
    SHARP_CORNER_MIN_RADIUS_IN: 0.031,
    // Walls shorter than this along the tool axis are ignored by the sharp-corner rule.
    SHARP_CORNER_MIN_WALL_HEIGHT_IN: 0.03,
    // Faces at or below this area are slivers and are ignored by the sharp-corner rule.
    SHARP_CORNER_SLIVER_AREA_IN2: 0.002,
    // If more than this share of planar area is off every axis by more than 8 degrees, detection is uncertain.
    SIDE_OFF_AXIS_SHARE_MAX: 0.30,

    // Programming face-count filter only. Faces that are cosmetic edge breaks,
    // modeled-thread faces, or zero-area slivers are left out of faceCount.
    // Largest edge break (chamfer leg or fillet radius), in inches, treated as cosmetic.
    FACE_FILTER_EDGE_BREAK_MAX_IN: 0.06,
    // A planar face more than this many degrees off every axis can be a chamfer.
    FACE_FILTER_OFF_AXIS_MIN_DEG: 15,
    // Faces at or below this area are zero-area slivers.
    FACE_FILTER_SLIVER_AREA_IN2: 0.0005,
    // Fractional allowance on the fillet-radius limit for tessellation. 0.06 * 1.05 = 0.063 in.
    FACE_FILTER_RADIUS_TOL: 0.05
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = SETTINGS;
  }
  root.GCP_QUOTE_SETTINGS = SETTINGS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
