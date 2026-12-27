# Apps Script notes for the instant-quote draft

The live homepage form in `quote.js` posts to a Google Apps Script web app. A GET to that URL currently returns:

```json
{"ok":true,"service":"Gate City Precision RFQ"}
```

The Apps Script source is not in this repository. From the live form, the script:

1. Accepts a POST with `Content-Type: text/plain` so the browser skips a CORS preflight.
2. Reads JSON with `name`, `company`, `email`, `phone`, `description`, `material`, `quantity`, `finish`, `delivery`, `deliveryDate`, `notes`, `website`, `page`, and `files`.
3. Treats `files` as `{ name, mimeType, data }` where `data` is base64.
4. Saves uploads to Drive under Gate City Precision > Quote Requests.
5. Emails the request to `joel@gatecityprecision.com`.
6. Returns JSON with `ok: true` on success.

This draft does **not** call that endpoint. `ENABLE_SUBMIT` is `false` in `quote/quote-settings.js`.

Pricing is a separate private Apps Script web app. That script and its Sheet are not in this repository. The existing quote-form script stays unchanged.

## What the Apps Script side would need later

To accept the wizard payload without breaking the current popup form:

- Keep accepting the existing popup fields so the homepage form keeps working.
- Also accept the flat wizard fields listed in `quote/README.md`, including bounding box, volume, cycle time, add-on booleans, `manualReviewReasons`, and estimate low/high.
- Keep file `role` so CAD and drawing PDFs can be stored separately.
- Raise the practical upload size toward 50 MB, knowing Apps Script and Drive have their own limits.
- If `itarCui` is `yes`, leave the CAD file out of storage. The measured numbers can still receive an instant estimate.
- If a dimensional inspection report or FAI is requested, require the drawing PDF. A certificate of conformance alone does not require a drawing.
- Store the placeholder estimate as an estimate only. Joel still confirms the final price.
- Keep returning `{"ok":true}` so the browser client can detect success.
- Optionally email the customer a copy. The current form does not do that.

Do not deploy those Apps Script changes until Joel has reviewed this draft.
