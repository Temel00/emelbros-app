# Prior art: open-source sewing pattern tools

Research for #263 (map #259, `sewing` module v1). Question: how do established open-source pattern tools model **Pattern Pieces**, edges, **Seams**, **Seam Allowance** and markings, and what can this module borrow?

Tools surveyed, all from primary sources (schemas, source code, project docs):

- **Seamly2D** (fork of Valentina): `.sm2d` pattern files and `.smis`/`.smms` measurement files, XML. The schema used here is [`v0.7.6.xsd`](https://github.com/FashionFreedom/Seamly2D/blob/develop/src/libs/ifc/schema/pattern/v0.7.6.xsd). The extensions are confirmed in [`src/libs/vmisc/def.cpp`](https://github.com/FashionFreedom/Seamly2D/blob/develop/src/libs/vmisc/def.cpp) and in the shipped samples.
- **Valentina** (the upstream): `.val` pattern files, XML. The schema used here is [`v1.0.0.xsd`](https://gitlab.com/smart-pattern/valentina/-/blob/develop/src/libs/ifc/schema/pattern/v1.0.0.xsd).
- **FreeSewing**: a JavaScript library in which every pattern is code. Sources are the [core `path.mjs`](https://github.com/freesewing/freesewing/blob/develop/packages/core/src/path.mjs) and the reference docs at [freesewing.dev](https://freesewing.dev/reference/).
- **GarmentCode** (ETH Zurich research, Korosteleva et al.): a Python pattern DSL plus a JSON pattern specification that feeds 3D cloth simulation. Sources are the [repo](https://github.com/maria-korosteleva/GarmentCode) and its sample spec [`assets/Patterns/dress_pencil_specification.json`](https://github.com/maria-korosteleva/GarmentCode/blob/main/assets/Patterns/dress_pencil_specification.json). It is not a hobbyist tool, but it is the closest open prior art for "Seams feed a 3D preview".

---

## 1. Pieces and edges

### Seamly2D / Valentina: a piece is an ordered list of references into a draft

A pattern file has two layers:

1. The **draft**: a parametric graph of points, lines, arcs and curves (cubic Bézier `spline`/`splinePath`/`cubicBezier`), each defined by formulas that refer to other objects and to body measurements.
2. **Pieces**: `piece` in Seamly, `detail` in Valentina. A piece contains a required `nodes` list. Each `node` has a `type` and an `idObject` pointing at a draft object, plus `reverse` and `excluded` flags (both schemas).

The piece outline is therefore assembled by picking draft objects in order. The [Seamly user manual](https://wiki.seamly.io/wiki/UserManual:Detail) says the main path is traced by selecting points and curves clockwise, and that curves running the other way must be reversed.

Piece-level attributes (Valentina `detail`) include `seamAllowance` (on/off), `seamAllowanceBuiltIn`, `width` (default SA, a formula string), `forbidFlipping`/`forceFlipping`, `symmetricalCopy`, `united`, `hideMainPath`, `showFullPiece`, `mx`/`my` (position), `name`, and `inLayout`.

### FreeSewing: a Part is points + paths + snippets, drafted by code

A [Part](https://freesewing.dev/reference/api/part/) holds `points`, `paths` and `snippets` dictionaries, and its `draft()` function populates them from measurements and options. A Path is a sequence of `move`/`line`/`curve` (cubic Bézier) operations. Paths offer `length()`, which measures curves through bezier-js, and `split(point)`, which returns two halves ([`path.mjs`](https://github.com/freesewing/freesewing/blob/develop/packages/core/src/path.mjs)). There is no editable file format for pieces: the source of truth is JavaScript, and output is SVG/PDF. Internally it works in millimetres with SVG axes, y pointing down (FreeSewing [units](https://freesewing-a9bjk0efl-freesewing.vercel.app/guides/prerequisites/units) and [coordinate-system](https://freesewing-jbjtemxu9-freesewing.vercel.app/guides/prerequisites/coordinate-system) guides; these links are Vercel preview mirrors of freesewing.dev pages that now 404).

### GarmentCode: a panel is a vertex list + an edge loop

In the JSON spec, `pattern.panels.<name>` has `vertices` (2D points), `edges`, `translation` and `rotation` (3D placement), and an optional `label`. Each edge is:

```json
{"endpoints": [0, 1], "curvature": {"type": "quadratic", "params": [[0.55, 0.0027]]}}
```

Curvature control points are stored **relative to the edge** (`properties.curvature_coords: "relative"`), and `units_in_meter: 100` (cm). Because edges are first-class items in an indexed list, other records can point at them, as the next section shows.

**What this module should take:** the GarmentCode shape fits our direct-editing model best. Store a Piece's own vertices plus an ordered, closed edge loop, where each edge is a straight line or a curve with its own control points, so that an edge has a stable identity. The Seamly/Valentina "piece as references into a parametric draft" design exists to support grading and constraints, and both are out of scope for us.

---

## 2. Seam Allowance

### Seamly2D / Valentina: per-node before/after widths and a corner type

- There is a piece default `width`, and `seamAllowanceBuiltIn` covers outlines whose allowance is already drawn in.
- Each `node` can override the allowance on each side with `before` and `after` (formula strings). The [manual](https://wiki.seamly.io/wiki/UserManual:Detail) says to use 0 for a fold line or a hem width for a hem.
- Each node has an `angle` (`nodeAngle`) that picks how the allowance corner is built: `0` by length, `1` by points intersections, `2` by first edge symmetry, `3` by second edge symmetry, `4` by first edge right angle, `5` by second edge right angle ([Valentina xsd](https://gitlab.com/smart-pattern/valentina/-/blob/develop/src/libs/ifc/schema/pattern/v1.0.0.xsd)). In the Seamly 0.7.6 schema, the comments for 2 and 3 are swapped and 5's comment is a copy-paste duplicate of 4's. These are only comments, which shows how loosely the corner modes are documented.
- **Custom seam allowance** (`csa`): a separate path (`piecePathType` 1) that is spliced in between `start` and `end` nodes. It can be included "as main path" or "as custom seam allowance" (`includeAs`).

**Trap: per-node, not per-edge.** Setting an allowance "before" and "after" a vertex means one edge's allowance is spread across two nodes. Users struggle with this in practice. Forum threads (secondary sources, but they show the UX cost) report corners that vanish or clip on acute angles, and results that jump when a width changes slightly ([corner bug thread](https://forum.seamly.io/t/bug-seam-allowance-sometimes-doesnt-create-corners/4761)). Six corner modes are exposed under a field labelled "Angle" that users find opaque ([thread](https://forum.seamly.io/t/seam-allowance-without-a-corner/7928)).

### FreeSewing: offset each path, then join corners

- `Path.offset(distance)` offsets lines exactly. Curves go through **bezier-js `.offset()`**, which approximates the offset curve with several Bézier segments. The code first nudges control points that sit on an endpoint, because bezier-js breaks on them. Gaps between offset segments are bridged with straight lines. Overlaps are *not* resolved; that needs a separate `Path.trim()` ([`path.mjs`](https://github.com/freesewing/freesewing/blob/develop/packages/core/src/path.mjs)).
- The [`sa` macro](https://freesewing.dev/reference/macros/sa/) (path-utils plugin) is the better model:
  - It takes an ordered array of paths and offsets each one by the default `sa` or by a per-path `offset`.
  - It joins them circularly.
  - `mode: 'corner'` (the default) extends line ends to meet in a sharp corner and trims ends that intersect. `mode: 'cut'` joins them directly.
  - `limit` caps corner extension on very sharp angles.
  - Per-path `offset: 0` handles edges whose allowance is already built in (such as hems).
  - `hidden: true` keeps a segment for corner computation while drawing no allowance along it, which the docs suggest for cut-on-fold.
  - `null` inserts a gap.

**What this module should take:** FreeSewing's `sa` macro is very close to our v1 rules: a Pattern default, a **per-edge** override, and **no allowance on fold edges**, while the corner is still computed as though the fold edge were there. Adopt these semantics:

- Each edge carries an optional allowance override, and fold edges are forced to 0.
- The allowance outline is built by offsetting each edge, extending neighbours to meet in a mitred corner, trimming self-intersections, and capping very acute miters.
- Offset curves are approximated, either by flattening to a polyline (simplest, and fine for print and 3D) or by fitting Béziers. Do not attempt exact offset curves.

---

## 3. Sewn-together edges (Seams)

| Tool | Representation |
|---|---|
| Seamly2D / Valentina | **No first-class seam between pieces.** Correspondence is implied by matching notches, and by the *Union* tool, which permanently merges two pieces along a segment (`united` flag; the [manual](https://wiki.seamly.io/wiki/UserManual:Detail) says it rotates pieces but doesn't flip them). |
| FreeSewing | **None in data.** The [`sewTogether`](https://freesewing.dev/reference/macros/sewtogether/) macro is only an annotation (from/middle/to points with an optional hinge line) marking edges of the *same* part to sew together. |
| GarmentCode | **First-class stitch list.** `pattern.stitches` is an array of pairs, each side naming `{panel, edge}`. Example: `[{"panel": "skirt_back", "edge": 4}, {"panel": "skirt_back", "edge": 5}]`. The 3D simulator consumes these directly, together with each panel's `translation`/`rotation`. |

**What this module should take:** GarmentCode's `{piece, edge}` pair is exactly our v1 Seam ("joins exactly two whole edges"), and it is proven to drive cloth simulation. For two pieces cut from the same outline (for example "Cut 2 mirrored"), we also need an orientation flag (same direction or reversed) and a way to reference which **cut copy** the Seam uses, because Seams join cut instances and not just outlines. GarmentCode's sample stores per-panel 3D `translation`/`rotation` as initial placement for the simulator. That is a useful hint for our soft-stitched preview: the preview needs *some* initial 3D placement per piece, so the 3D ticket must decide whether it is stored or derived.

**Trap:** an edge index is only stable while the edge loop is not edited. Splitting an edge (our "split an edge to sew part of it" rule) renumbers indices. Give edges **stable IDs**, not positional indices, so that Seams survive splits and inserts.

---

## 4. Markings

### Notches

- **Valentina:** a notch is a property of a **piece node** (`passmark` flag). Its shape is `passmarkLine`: `one`, `two`, `three`, `tMark`, `vMark`, `vMark2`, `uMark`, `boxMark`, `checkMark`. Its direction is `passmarkAngleType`: `straightforward`, `bisector`, `intersection`, and so on. It also has length and width.
- **Seamly 0.7.6:** the same idea, renamed `notch*`. `notchType` is `slit`, `tNotch`, `uNotch`, `vInternal`, `vExternal`, `castle`, `diamond`, and `notchCount` can be 1, 2 or 3. The manual says "notch" replaced "passmark", which was considered misleading.
- **FreeSewing:** a notch is a **snippet** (`notch`, `bnotch`) anchored to a Point ([snippets](https://freesewing.dev/reference/snippets/)).

Notches sit at the seam line but are cut into the allowance. That is why Seamly notes that notches only appear when a seamline exists. **Take:** model a notch as a position *along an edge* (edge ID + distance or parameter), not as a free point. It then survives edge edits and can be matched across a Seam. One or two shapes (slit/single, double) are enough for v1.

### Grainline

- **Valentina/Seamly:** a `grainline` element per piece with position, length, rotation and `arrows` (`0` both, `1` front, `2` rear), which can be pinned to anchor points.
- **FreeSewing:** the [`grainline` macro](https://freesewing.dev/reference/macros/grainline/) is `from` + `to` + `text`.

**Take:** a Piece has one grainline (two points, or centre + angle + length).

### Fold line / cut on fold

- **Valentina 1.0:** a `mirrorLine` element per piece with `p1`/`p2` nodes, label and style (`foldLineType`: `2ArrowsTextAbove`, `2Arrows`, `text`, `3dots`, `3X`, `none`). There is a `showFullPiece` flag to render the unfolded piece. The label also carries `onFold` and `foldPosition`.
- **FreeSewing:** the [`cutonfold` macro](https://freesewing.dev/reference/macros/cutonfold/) (`from`, `to`, `grainline: true` if it doubles as the grainline). The cut list has `onFold` ([`cutlist.addCut`](https://freesewing.dev/reference/store-methods/cutlist.addcut/)).

**Take:** mark *an edge* as the fold edge. That one flag then drives allowance = 0, the fold symbol on print, "Cut 1 on fold" in the cut instruction, and mirroring in the 3D preview. Valentina's `showFullPiece` is a nice later extra.

### Cut instructions and labels

- **FreeSewing `cutlist.addCut`:** `cut` (count, default 2), `from` (material: fabric, lining, interfacing…), `identical` (false means even counts are mirrored), `onFold`, `onBias`.
- **Valentina/Seamly label `data`:** `letter`, `annotation`, `quantity`, `onFold`, `foldPosition`, plus free text `line`s.

**Take:** FreeSewing's `{cut, from, identical, onFold, onBias}` is a compact, proven cut-instruction shape. "Cut 2 mirrored" = `{cut: 2, identical: false}`.

### Internal lines

Seamly/Valentina **internal paths** (`iPaths`, `piecePathType` 2) are named paths with a line type (solid/dashed/dotted) and a "cut on fabric" checkbox for slits ([manual](https://wiki.seamly.io/wiki/UserManual:Detail)). **Take:** internal lines as open polylines/curves in piece coordinates, with a style, and no allowance.

---

## 5. File formats

| Tool | Format | Notes |
|---|---|---|
| Seamly2D | `.sm2d` (pattern), `.smis`/`.smms` (individual/multisize measurements), XML + XSD with a version per file | Many schema versions with converters. Pieces reference draft object IDs. |
| Valentina | `.val` (pattern), `.vit`/`.vst` (measurements), XML + XSD | Same lineage. Has diverged from Seamly (e.g. `mirrorLine`, passmark vs notch naming). |
| FreeSewing | none for pieces (pattern = JS package); outputs SVG/PDF | User settings and measurements are JSON. |
| GarmentCode | JSON spec: `pattern.{panels, stitches, panel_order}` + `parameters` + `properties` | Compact. Relative curve coordinates; units declared in `properties`. |

**Take:** a versioned JSON document per Pattern (a `version` field, as both XML formats have) in the GarmentCode style: pieces → vertices/edges, a seams list, units declared at Pattern level. The lesson from Seamly/Valentina: once a format is versioned, it needs migration code for every version. Keep the shape small and add a `version` from day one.

---

## 6. Editing UX: what works and what doesn't

**Gets right:**

- Seamly/Valentina separate the *seam line* (the drafted outline) from the *cut line* (the generated allowance). Users draw the stitching line, and the allowance is always derived. This is the sewing-correct mental model and matches our "automatic Seam Allowance".
- FreeSewing's `sa` semantics (per-edge override, zero on fold, corner mitring with a limit) are simple to explain.
- Notches are attached to the outline, so they move with it.

**Gets wrong (traps to avoid):**

- **Indirection.** In Seamly/Valentina you draft points and curves first, then build a piece with a separate tool by clicking objects clockwise and reversing curves by hand ([manual](https://wiki.seamly.io/wiki/UserManual:Detail)). That indirection is the cost of parametric drafting. With direct editing, the Piece *is* the outline.
- **Per-node allowance with six corner types** under a field called "Angle": hard to reason about, with fragile acute corners (forum threads above). Expose per-edge widths and one automatic corner rule.
- **No first-class seams** in the two hobbyist tools, so neither can check that sewn edges match in length or drive a 3D preview. Our Seam entity plus length-mismatch warning goes further than both.
- **Code-only authoring** (FreeSewing) is out of reach for non-programmers.
- **Exact curve offsets:** FreeSewing's offset relies on bezier-js approximation plus workarounds for degenerate control points, and doesn't resolve overlaps on its own. Plan for approximation and self-intersection trimming.

---

## 7. Summary: concepts to adopt

1. A **Piece** is its own closed loop of **edges with stable IDs**: line or cubic curve, with control points stored per edge.
2. **Seam Allowance**: Pattern default, optional per-edge override, 0 forced on fold edges. Generate by offset + mitre, with a miter limit and self-intersection trim. Curves are approximated, not exact.
3. **Seam** = `{a: {piece, edge}, b: {piece, edge}, reversed}`, as in GarmentCode, plus a way to name which cut copy is used when a Piece is cut more than once.
4. **Notch** = position along an edge. **Fold** = an edge flag. **Grainline** = one per piece. **Internal lines** = styled open paths with no allowance.
5. **Cut instruction** = `{count, mirrored/identical, onFold, material?}`, as in FreeSewing.
6. **Storage**: versioned JSON per Pattern, with units declared at Pattern level.

### Open questions surfaced

- How a Seam refers to cut copies ("Cut 2 mirrored": left vs right copy) and which side faces out (right sides together). Neither hobbyist tool models this, and it matters for the 3D preview.
- Whether a Piece's 3D starting placement is stored (as GarmentCode does) or derived automatically for the preview.
- Which geometry library to use for offsetting and trimming (bezier-js, as FreeSewing does; a polygon-clipping library on flattened polylines; or Paper.js). This belongs with the geometry-kernel decision.
