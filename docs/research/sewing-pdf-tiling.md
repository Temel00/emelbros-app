# Real-size tiled PDF export for Sewing Patterns (US Letter, client-side)

Research for ticket #261 (part of map #259, Sewing pattern module v1). Question: how should the app produce a real-size, tiled PDF of a **Pattern** on US Letter paper, entirely in the browser, so that printing at 100% gives exact dimensions?

Sources are library source code, package registries, browser source (Chromium, pdf.js), Mozilla's bug tracker and Adobe's help pages. Claims that rest on weaker sources (forum posts) or on convention are marked as such. Checked 2026-11-30.

---

## TL;DR

- **Library: `pdf-lib`** (MIT, no DOM dependency). `page.drawSvgPath(d, { x, y, scale })` takes an SVG path `d` string (M/L/H/V/C/S/Q/T/A/Z, arcs converted to cubic Béziers) and flips the y axis for you, so the same path strings that draw the editor canvas can draw the PDF. `embedPage(page, boundingBox)` + `drawPage` crops one master drawing into tiles. Risk: upstream's last release was v1.17.1 (Nov 2021) and it is effectively unmaintained; a maintained fork (`@cantoo/pdf-lib`) exists as a fallback. **jsPDF** (v4.2.1, Mar 2026, actively maintained) is the viable alternative and would work just as well (`unit: 'in'`, `moveTo/lineTo/curveTo`, `clip`, form objects), at the cost of converting paths to its own calls.
- **Geometry:** PDF user space is 72 pt per inch, origin bottom-left. Letter = 612 × 792 pt. 1 in = 72 pt; 1 cm = 72 / 2.54 ≈ 28.3465 pt; 5 cm ≈ 141.732 pt.
- **Tiling:** every page is exactly Letter portrait with a **0.5 in safe margin** (printable cell 7.5 × 10 in). Lay a fixed grid over the Pattern's bounding box; each page shows one cell, clipped to the cell, with a printed cell border, alignment marks straddling each border, and a row/column label (A1, A2, B1…). The user trims one margin to the border line and butts/overlaps it onto the neighbour. Add an assembly-map page (also Letter).
- **Scaling:** set `ViewerPreferences /PrintScaling /None` (pdf-lib `setPrintScaling(PrintScaling.None)`), keep **all pages the same size and equal to Letter**, and *still* print a calibration square plus "Print at 100% / Actual size" text on page 1, because viewers do not reliably honour the flag (pdf.js/Firefox ignores it; Acrobat's "Fit" is user-sticky).
- **Calibration:** a 1 in × 1 in square and a 5 cm × 5 cm square, side by side, labelled, on page 1 (optionally a small 1 in square on every page).

---

## 1. Client-side PDF libraries

### pdf-lib

- Package: `pdf-lib` v1.17.1 on npm; runtime deps `pako`, `tslib`, `@pdf-lib/upng`, `@pdf-lib/standard-fonts` ([npm registry](https://registry.npmjs.org/pdf-lib/latest)). MIT ([repo](https://github.com/Hopding/pdf-lib)).
- Maintenance: latest GitHub release v1.17.1 published 2021-11-06; last commit to the default branch 2021-11-12; repo not archived, ~320 open issues (GitHub API, `repos/Hopding/pdf-lib`). A maintained fork, [`cantoo-scribe/pdf-lib`](https://github.com/cantoo-scribe/pdf-lib) (published as `@cantoo/pdf-lib`), was last pushed 2026-11-18.
- Page sizes: `PageSizes.Letter = [612.0, 792.0]` ([src/api/sizes.ts](https://github.com/Hopding/pdf-lib/blob/master/src/api/sizes.ts)), so units are PDF points.
- **`drawSvgPath(path, options)`** ([src/api/PDFPage.ts](https://github.com/Hopding/pdf-lib/blob/master/src/api/PDFPage.ts), [src/api/operations.ts](https://github.com/Hopding/pdf-lib/blob/master/src/api/operations.ts)). The operator sequence is:
  ```ts
  pushGraphicsState(),
  translate(options.x, options.y),
  rotateRadians(...),
  // SVG path Y axis is opposite pdf-lib's
  options.scale ? scale(options.scale, -options.scale) : scale(1, -1),
  ...setLineWidth(options.borderWidth), setDashPattern(options.borderDashArray ?? [], ...),
  ...svgPathToOperators(path),
  ```
  Consequences:
  - Pass a y-down SVG path and set `x, y` to where the path's origin should land (in PDF space, y measured from the bottom of the page). The flip is done for you.
  - `scale` can be the unit conversion (72 for inch-based model coordinates, 72/2.54 for cm).
  - **Gotcha:** `scale` is applied *before* `setLineWidth` and `setDashPattern`, so line width and dash lengths are scaled too. Either pass `borderWidth: desiredPt / scale` (and divide dash lengths too), or convert path coordinates to points yourself and use `scale: 1`.
  - Options include `borderColor`, `borderWidth`, `borderDashArray`, `borderDashPhase`, `borderLineCap`, `color`, `opacity`. Useful for cut line (solid) vs stitch line (dashed) vs fold (dash-dot).
- SVG command support: `src/api/svgPath.ts` parses the full path grammar, including elliptical arcs, which it converts to cubic Béziers (`solveArc` → `segmentToBezier`, one segment per ≤90°) ([svgPath.ts](https://github.com/Hopding/pdf-lib/blob/master/src/api/svgPath.ts)). Cubic and quadratic curves map to native PDF curve operators, so Bézier edges stay vector and exact.
- **Tiling primitive:** `pdfDoc.embedPage(page, boundingBox?, transformationMatrix?)`: "Optionally, an area of the source page that should be embedded", e.g. `{ left, right, bottom, top }` ([src/api/PDFDocument.ts](https://github.com/Hopding/pdf-lib/blob/master/src/api/PDFDocument.ts)). Then `page.drawPage(embedded, { x, y })`. So: draw the whole Pattern once on a single oversized "master" page, embed one bounding-box crop per tile, and draw each crop at the safe-margin offset on its Letter page. The crop clips cleanly at the cell edge.
  - Alternative: low-level `pushOperators(pushGraphicsState(), rectangle(...), clip(), endPath(), ...)` (all exported from `src/api/operators.ts`) then redraw the paths per tile.
- Viewer preferences: `pdfDoc.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None)` with enum values `None` ("No page scaling") and `AppDefault` ("Use the PDF reader's default print scaling"; the getter's default) ([src/core/interactive/ViewerPreferences.ts](https://github.com/Hopding/pdf-lib/blob/master/src/core/interactive/ViewerPreferences.ts), [README "Set Viewer Preferences"](https://github.com/Hopding/pdf-lib#set-viewer-preferences)).
- Fonts: Standard 14 fonts (Helvetica, etc.) are built in via `@pdf-lib/standard-fonts`. That is enough for labels, piece names and cut instructions (WinAnsi characters only; embedding a TTF needs `@pdf-lib/fontkit`).

### jsPDF

- v4.2.1, released 2026-03-17; last commit 2026-09-13; MIT, ~31k stars (GitHub API, `repos/parallax/jsPDF`). Deps: `fflate`, `fast-png`, `@babel/runtime`; optional `canvg`, `dompurify`, `html2canvas`, `core-js` ([npm registry](https://registry.npmjs.org/jspdf/latest)).
- Constructor `unit`: "pt", "mm", "cm", "in", "px", "pc", "em", "ex"; `format` includes `letter: [612, 792]` ([src/jspdf.js](https://github.com/parallax/jsPDF/blob/master/src/jspdf.js)).
- Path API (same file): `moveTo(x, y)` ("The PDF 'm' operator"), `lineTo`, `curveTo(x1, y1, x2, y2, x3, y3)` ("Append a cubic Bézier curve"), `close`, `stroke`, `fill`, `path(lines)` (absolute coordinates), `lines(...)` (relative), `setLineDash(dashArray, dashPhase)`, `clip(rule)`, `saveGraphicsState`, `beginFormObject` / `doFormObject` (reusable XObjects for tiling).
- jsPDF's coordinate origin is top-left (y-down) in its public API, which matches SVG. But there is **no `d`-string path API in the core**. You would either walk your own segment list into `moveTo/lineTo/curveTo` calls (easy if the geometry model is already segment-based) or add `svg2pdf.js`.
- `doc.viewerPreferences({ PrintScaling: 'None' })`; allowed values `AppDefault` (default) and `None`, `pdfVersion: 1.6` ([src/modules/viewerpreferences.js](https://github.com/parallax/jsPDF/blob/master/src/modules/viewerpreferences.js)).

### Recommendation

**pdf-lib**, loaded with a dynamic `import()` only when the user clicks Export. Reasons:

1. `drawSvgPath` consumes SVG path strings directly. The editor will almost certainly render Pattern Pieces as SVG paths, so one geometry → `d` function feeds both the screen and the PDF, and what you see is what prints.
2. `embedPage` + bounding box gives tiling almost for free and keeps the file small (each tile references the cropped master rather than duplicating geometry).
3. It is pure TypeScript with no DOM or canvas dependency, so the export can be unit-tested in Vitest/Node by parsing the output.

Accept the maintenance risk knowingly: the API surface used here (pages, paths, text, embedPage, viewer prefs) is small and stable. If a blocker appears, swap to `@cantoo/pdf-lib` (same API) or jsPDF. If the geometry model ends up as a segment list rather than `d` strings, jsPDF is an equally good choice. Its active maintenance and `unit: 'in'` then tip the balance.

---

## 2. Physical scale

- PDF default user-space unit is 1/72 inch (ISO 32000-1 §8.3.2.3, "default user space"). Both libraries default to points (pdf-lib always; jsPDF unless `unit` is set).
- Conversions: `in → pt ×72`, `cm → pt ×72/2.54` (28.346…), `mm → pt ×72/25.4`. Keep the model in the Pattern's own unit and convert once at export.
- Don't use `UserUnit`. It is a PDF 1.6 feature that many viewers ignore, and nothing here needs it.
- Raster vs vector: Chrome's PDFium prints the vector content. Firefox's pdf.js **rasterizes each page to a canvas at `printResolution` = 150 DPI by default** for printing ([web/firefox_print_service.js](https://github.com/mozilla/pdf.js/blob/master/web/firefox_print_service.js), [web/app_options.js](https://github.com/mozilla/pdf.js/blob/master/web/app_options.js)). Dimensions stay correct (it sets `@page { size: <w>pt <h>pt }` from the PDF), but lines are slightly soft. That is fine for sewing.

---

## 3. Non-printable margins on home printers

- There is no standard. HP tells users to look in each model's "Specifications > Paper Handling > Margins". Published figures range from **3.2 mm (0.125 in)** (e.g. an HP LaserJet manual's Letter bottom margin) to **12 mm (≈0.47 in)** minimum bottom margin on some HP inkjets. Users also report drivers enforcing ~0.63 in. Sources: HP manual excerpt via [manualsonline](https://manualsonline.com/manuals/mfg/hewlettpackard_1/640c.html?p=61) and HP Community threads ([1](https://h30434.www3.hp.com/t5/Inkjet-Printing/borders-at-bottom-and-side-of-page/m-p/7245245), [2](https://h30434.www3.hp.com/t5/Printers-Archive-Read-Only/Cannot-print-to-stated-minimum-margins/m-p/4664264)). These are weak sources but enough to set a conservative bound.
- **Recommendation: 0.5 in safe margin on all four sides** → printable cell **7.5 × 10 in** per Letter portrait page. Nothing important (pattern lines, marks, labels) goes outside it. If something is clipped by the printer, the margin is merely blank paper being lost, never pattern content.
- Chromium detail: when a PDF's pages are all one size *and* that size equals the paper size, Chrome prints with **no margins** (`GetMarginsForPdf` → `kNoMargins`) ([components/printing/renderer/print_render_frame_helper.cc](https://chromium.googlesource.com/chromium/src/+/main/components/printing/renderer/print_render_frame_helper.cc)). So the PDF page maps 1:1 onto the sheet and the printer's hardware margin only crops the blank 0.5 in border.

---

## 4. "Actual size / 100%" vs "Fit to page" in viewers

### Chrome / Edge (Chromium PDF viewer)

The print preview `ScalingType` enum is `DEFAULT = 0, FIT_TO_PAGE = 1, FIT_TO_PAPER = 2, ACTUAL_SIZE = 3, CUSTOM = 4` ([print_preview/data/scaling.ts](https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/resources/print_preview/data/scaling.ts)). In `GetPrintScalingOption` (print_render_frame_helper.cc, linked above), for a PDF source:

- `CUSTOM` or `ACTUAL_SIZE` → `kNone` (no scaling).
- `DEFAULT` → `kNone`, unless the feature `kAlignPdfDefaultPrintSettingsWithHTML` is on (then `kCenterShrinkToFitPaper`). That feature is `FEATURE_DISABLED_BY_DEFAULT` ([printing/printing_features.cc](https://chromium.googlesource.com/chromium/src/+/main/printing/printing_features.cc)). Even if it ships, shrink-to-fit-*paper* is a no-op when the page already equals the paper.
- On the first preview request, if the PDF disables scaling (its `/PrintScaling`, read via `FPDF_VIEWERREF_GetPrintScaling` in [pdf/pdfium/pdfium_engine.cc](https://chromium.googlesource.com/chromium/src/+/main/pdf/pdfium/pdfium_engine.cc)) or all pages share a uniform size → `kNone`.
- Otherwise `FIT_TO_PAPER` → `kFitToPaper`; `FIT_TO_PAGE` → `kFitToPrintableArea`. **This is the one that shrinks the pattern** (to roughly 94–97%, depending on the printer's margins).

**Takeaway:** a uniform-Letter PDF printed from Chrome at "Default" comes out at 100%. The user can still break it by choosing "Fit to printable area".

### Firefox (pdf.js)

[Bug 1243580](https://bugzilla.mozilla.org/show_bug.cgi?id=1243580), "PDF.js doesn't honor '/ViewerPreferences <</PrintScaling /None>>' in Catalog", has been open ~10 years and is still unconfirmed. Firefox's print dialog scale setting ("Fit to page width" vs a percentage) applies regardless. Related: [bug 1711659](https://bugzilla.mozilla.org/show_bug.cgi?id=1711659), [bug 1448395](https://bugzilla.mozilla.org/show_bug.cgi?id=1448395). With Letter pages on Letter paper, "fit to page width" should be ~1.0, but this was not verified on hardware. **Must be checked with the calibration square.**

### Adobe Acrobat / Reader

Print dialog → Page Sizing & Handling → Size ([Adobe help: page size](https://helpx.adobe.com/acrobat/desktop/print-documents/set-up-and-print-pdfs/page-size.html)):
- **Actual size**: "Prints the pages without scaling. Pages or selections that don't fit on the paper are cropped."
- **Fit**: "Reduces or enlarges each page to fit the printable area of the currently selected paper size." This *shrinks* a full-Letter page.
- **Shrink oversized pages**: "Shrinks large pages to fit the currently selected paper size but doesn't enlarge small pages." Whether a page exactly equal to the paper counts as "oversized" against the printable area varies, so treat it as unsafe.
- Community reports say the chosen option persists across sessions, so a user who once picked "Fit" keeps getting it. `/PrintScaling` is a PDF 1.6 viewer preference designed for Acrobat to preselect no scaling. Adobe's help pages could not be fetched (HTTP 403) to confirm the current behaviour, so treat it as likely, not verified.

### macOS Preview

Not verified from a primary source in this pass. Preview's print sheet has "Scale" (100%) vs "Scale to Fit"; cover it with the same calibration instructions.

### Conclusion for the app

1. Set `/PrintScaling /None`. It is free and helps Acrobat and Chromium.
2. Make **every page exactly 612 × 792 pt, portrait**, including the assembly map and instructions page. Chromium's no-scaling and no-margin paths both key off "uniform page size == paper size".
3. Print an instruction line on every page ("Print at 100% / Actual size. Do not 'Fit to page'.") and show the same hint in the UI before download.
4. Rely on the **calibration square** as the ground truth. No viewer guarantees 100%.
5. Offer the PDF as a download (Blob + `a[download]`) and as "open in new tab". Recommend printing from the downloaded file in Acrobat or Chrome.

---

## 5. Tiling layout

There are two conventions in home-printable PDF patterns and poster-tiling tools. They come from common practice, not a spec:

- **Trim-and-butt (recommended):** cells don't share content. Each page prints its cell's content clipped exactly to the cell rectangle, plus a thin border line at the cell edge. The user trims one or two margins (e.g. right and bottom) off along the border line, then lays the trimmed edge on the neighbour's border line and tapes. No content is duplicated; the margin itself is the tape area.
- **Overlap:** each cell's content extends N in (e.g. 0.5 in) into the neighbour's area. The user overlaps the sheets until the duplicated content lines up. It is more forgiving of a sloppy trim, but every cell gets smaller, so you need more pages. You can get it later by shrinking the cell and expanding the clip rect; the algorithm is identical.

### Recommended v1 algorithm

1. Compute the Pattern's bounding box in points over *all* printed content: Pieces with Seam Allowance, markings and labels. Pieces print where they are placed (map #259), so take the canvas positions as-is and add a small padding.
2. `cols = ceil(bboxW / 7.5in)`, `rows = ceil(bboxH / 10in)`. Optionally centre the bbox in the `cols × rows` grid.
3. Draw all content once onto a master page sized to the grid (`cols×540 × rows×720` pt).
4. For each cell (r, c), `embedPage(master, { left, right, bottom, top } = cell rect)` and `drawPage` at `(36, 36)` on a new Letter page.
5. On each tile page draw, in this order:
   - Cell border (thin, e.g. 0.5 pt, mid-grey).
   - **Alignment marks** straddling each interior edge, so half the mark is on each sheet. Use half-diamonds or triangles at, say, 1/3 and 2/3 along each edge, numbered or lettered to match the neighbour's ("A1|A2 ◆"). Pattern lines that cross the edge are a second alignment check.
   - Page label "B3" (row letter + column number) and "page n / N", placed in the cell corner or inside the 0.5 in margin as long as it stays ≥0.3 in from the paper edge. Margin text may be cropped on some printers, which is acceptable.
   - Instruction line (100% / Actual size).
6. Page 1 (or a dedicated cover page): Pattern name, units, calibration squares, and an **assembly map**: a scaled-down drawing of the grid with cell labels and piece outlines, on its own Letter page. Scaled pieces here are fine because it is not to be cut.
7. Skip cells that contain no content? Not in v1. Blank cells keep the grid rectangular and the assembly simple. Worth revisiting later; see open questions.

### Calibration square

- On page 1, inside the safe area: a **1 in × 1 in** square (72 × 72 pt) and a **5 cm × 5 cm** square (141.732 × 141.732 pt), side by side, each labelled with its size ("1 inch", "5 cm"). Stroke width ~0.5–0.75 pt. The square is measured to the stroke centre line, so say "measure edge to edge of the outline".
- Add "If this square does not measure exactly 1 in / 5 cm, your print was scaled; reprint at 100% / Actual size."
- Optionally a short 1 in check square in a corner of every tile page, so a mis-scaled single page is caught before taping.
- Draw them with `drawRectangle({ x, y, width, height, borderWidth })` (pdf-lib, points, no scale gotcha) and `drawText` with Helvetica.

---

## Open questions surfaced

- **Geometry model → path format:** does the Pattern Piece model render to SVG `d` strings (favours pdf-lib) or a segment list (neutral)? Decided by the data-model and geometry-kernel tickets.
- **Overlap vs trim-and-butt, and skipping empty tiles:** a print-layout UX decision ("Print layout specifics" in #259's Not yet specified).
- **What prints on each Piece:** name, cut instruction, grainline, notches, Seam line (dashed) vs cut line (solid), fold marking. Needs the markings spec.
- **Hardware verification:** print one test PDF from Chrome, Firefox, Acrobat and macOS Preview on the family's actual printer(s) and measure the squares. This is cheap but must be done by a human.
- **Font coverage:** Standard-14 Helvetica only covers WinAnsi. If Piece names may contain emoji or non-Latin text, a TTF must be embedded (`@pdf-lib/fontkit`).
