# Instant-quote wizard draft

This folder is a draft `/quote` page for Gate City Precision. It is not linked from the live homepage.

- CAD parsing and the 3D preview run in the browser.
- `pricing-config.js` marks workbook rates as `JOEL_RATE` and draft numbers as `PLACEHOLDER`.
- Joel's rates: machine, setup, and programming at $105/hr, tooling at $3 per billable hour, 15% material markup, and 10% outside-services markup.
- Programming minutes are a placeholder based on face count and operations, charged once per order.
- Cost floor: an estimate cannot go below machine time, setup, programming, marked-up material, tooling, marked-up outside services, and the placeholder minimum order.
- Competitiveness settings live in the `COMPETITIVENESS` section: placeholder range width, optional discount that cannot break the floor, minimum order, and rush premium.
- The Haas small-VMC machine profile drives the work-envelope check and the derived removal rate.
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
| Round part | `roundPart` | boolean |
| Process | `process` | `mill` or `turn` |
| Estimated operations | `estimatedOperationCount` | integer |
| Estimated setups | `estimatedSetupCount` | integer |
| Estimated cycle time | `estimatedCycleTimeMin` | minutes |
| Material | `material` | text |
| Tolerance | `tolerance` | `standard` or `tight` |
| Finish | `finish` | text |
| Inspection report | `inspectionReport` | boolean |
| First article | `firstArticle` | boolean |
| Quantity | `quantity` | pieces |
| Lead time | `leadTime` | `standard` or `rush` |
| ITAR or CUI | `itarCui` | `yes` or `no` |
| Manual-review reasons | `manualReviewReasons` | list of strings |
| Estimate low | `estimateLowUsd` | dollars per part, or null |
| Estimate high | `estimateHighUsd` | dollars per part, or null |

Contact fields, file metadata, and the dry-run flags sit beside these columns. See `apps-script-notes.md` for the later Apps Script hookup.
