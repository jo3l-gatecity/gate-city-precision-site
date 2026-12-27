# Instant-quote wizard draft

This folder is a draft `/quote` page for Gate City Precision. It is not linked from the live homepage.

- CAD parsing and the 3D preview run in the browser.
- The browser sends part measurements and customer choices to `PRICING_ENDPOINT`. It does not contain shop rates, markups, or the pricing formula.
- `PRICING_ENDPOINT` is empty in this draft. While it is empty, down, or slow, the page shows no instant price and asks the customer to send the part for review.
- `quote/tests/mock-pricing-server.js` is a clearly fake local mock so preview and tests can run without the private pricing script.
- The only process is CNC milling. Payload `process` is always `milling`.
- Turning or lathe work goes through Request a Quote on the homepage.
- If the roundness check flags a part, `looks_round` is true and the request goes to a hand quote.
- Each B-rep face is classed as planar, 2.5D wall, or freeform from its triangle normals. A part counts as 3D surfacing only when freeform area is above 0.5 in² and above 3% of classified face area. Those detection thresholds live in `quote-settings.js`. Surfacing parts still get an instant estimate.
- Finish choices are as-machined, bead blast, Type II anodize clear, and Type II anodize black.
- Quality choices are Certificate of Conformance, dimensional inspection report, and AS9102 First Article.
- `ENABLE_SUBMIT` is `false`, so Send for review is a dry run.
- Job-fit rating is not built. The payload already stores the fields a later rating would read.

Serve the site root, then open `/quote/`.

```bash
python3 -m http.server 8080
node quote/tests/mock-pricing-server.js
node quote/tests/pricing.test.js
```

For a local preview with fake prices, open:

`http://127.0.0.1:8080/quote/?pricing=http://127.0.0.1:8091/`

The localhost query override is ignored on any other host.

## Planned quote-sheet columns

These flat payload fields are the planned quote-sheet columns for a later job-fit rating. The rating itself is out of scope for this draft.

| Column | Field | Unit / type |
| --- | --- | --- |
| Bounding box X | `bboxXIn` | inches |
| Bounding box Y | `bboxYIn` | inches |
| Bounding box Z | `bboxZIn` | inches |
| Volume | `volumeIn3` | cubic inches |
| Surface area | `surfaceAreaIn2` | square inches |
| Face count | `faceCount` | integer |
| 3D surfacing | `has_3d_surfacing` | boolean |
| Freeform area | `freeform_area_in2` | square inches |
| Freeform area share | `freeform_area_pct` | percent of classified face area |
| Planar area | `planar_area_in2` | square inches |
| 2.5D wall area | `wall_area_in2` | square inches |
| Planar faces | `planar_faces` | integer |
| 2.5D wall faces | `wall_faces` | integer |
| Freeform faces | `freeform_faces` | integer |
| Looks round | `looks_round` | boolean |
| Process | `process` | `milling` |
| Estimated operations | `estimatedOperationCount` | integer |
| Estimated setups | `estimatedSetupCount` | integer |
| Estimated cycle time | `estimatedCycleTimeMin` | minutes |
| Material | `material` | text |
| Tolerance | `tolerance` | `standard` or `tight` |
| Finish | `finish` | text |
| Bead blast | `beadBlast` | boolean |
| Anodize | `anodize` | boolean |
| Anodize color | `anodizeColor` | `clear`, `black`, or empty |
| Dimensional report | `dimensionalReport` | boolean |
| First article | `firstArticle` | boolean |
| Certificate of conformance | `certificateOfConformance` | boolean |
| Quantity | `quantity` | pieces |
| Lead time | `leadTime` | `standard` or `rush` |
| ITAR or CUI | `itarCui` | `yes` or `no` |
| Manual-review reasons | `manualReviewReasons` | list of strings |
| Estimate low | `estimateLowUsd` | dollars per part, or null |
| Estimate high | `estimateHighUsd` | dollars per part, or null |

Contact fields, file metadata, and the dry-run flags sit beside these columns. See `apps-script-notes.md` for the later quote-form hookup. The private pricing script is not stored in this repository.
