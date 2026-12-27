# Instant-quote wizard draft

This folder is a draft `/quote` page for Gate City Precision. It is not linked from the live homepage.

- CAD parsing and the 3D preview run in the browser.
- `pricing-config.js` marks workbook rates as `JOEL_RATE` and draft numbers as `PLACEHOLDER`.
- Joel's rates: machine, setup, and programming at $105/hr, tooling at $3 per billable hour, and 15% material markup.
- The 10% outside-services markup stays in the config but is not applied to finishes or quality add-ons. Bob's prices are final customer prices and already include his markup, surcharges, and handling fee.
- Programming minutes are a placeholder based on face count and operations, charged once per order.
- Cost floor: an estimate cannot go below machine time, setup, programming, marked-up material, tooling, Bob's finish and quality charges, and the placeholder minimum order.
- Competitiveness settings live in the `COMPETITIVENESS` section: placeholder range width, optional discount that cannot break the floor, minimum order, and rush premium.
- The Haas small-VMC machine profile drives the work-envelope check and the derived removal rate.
- Process choices are `Milling only` and `Milling + turning`. Payload `process` is `milling` or `milling_turning`.
- Milling + turning skips the instant price and goes to Send for review. No turning cost, setup, or envelope is calculated.
- If the roundness check flags a part, `looks_round` is true and the request goes to a hand quote even when Milling only is selected.
- Finish and quality prices are Bob's final customer prices, labeled `BOB_PRICE`. A lot charge is once per order.
- Blast plus anodize from the same vendor charges the anodize lot plus a $120 blast minimum, instead of the full $275 blast lot, plus both per-part prices. The lead time is the longer of the two finish lead times, not the sum. That same-vendor rule is an assumption until Bob confirms it.
- Lead time is the base lead time, plus the largest finish lead time, plus the largest inspection or quality lead time. Days are not stacked across every selected item.
- `ENABLE_SUBMIT` is `false`, so Send for review is a dry run.
- Job-fit rating is not built. The payload already stores the fields a later rating would read.

Serve the site root, then open `/quote/`.

```bash
python3 -m http.server 8080
node quote/tests/pricing.test.js
```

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
| Looks round | `looks_round` | boolean |
| Process | `process` | `milling` or `milling_turning` |
| Estimated operations | `estimatedOperationCount` | integer |
| Estimated setups | `estimatedSetupCount` | integer |
| Estimated cycle time | `estimatedCycleTimeMin` | minutes |
| Material | `material` | text |
| Tolerance | `tolerance` | `standard` or `tight` |
| Finish | `finish` | text |
| Bead blast | `beadBlast` | boolean |
| Anodize | `anodize` | boolean |
| Anodize color | `anodizeColor` | text |
| Special finish | `finishSpecial` | boolean |
| Dimensional report | `dimensionalReport` | boolean |
| 100% inspection | `inspection100` | boolean |
| CMM report | `cmmReport` | boolean |
| First article | `firstArticle` | boolean |
| Certificate of conformance | `certificateOfConformance` | boolean |
| Quantity | `quantity` | pieces |
| Lead time | `leadTime` | `standard` or `rush` |
| ITAR or CUI | `itarCui` | `yes` or `no` |
| Manual-review reasons | `manualReviewReasons` | list of strings |
| Estimate low | `estimateLowUsd` | dollars per part, or null |
| Estimate high | `estimateHighUsd` | dollars per part, or null |

Contact fields, file metadata, and the dry-run flags sit beside these columns. See `apps-script-notes.md` for the later Apps Script hookup.
