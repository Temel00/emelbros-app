# 2D Geometry Kernel for Pattern Piece Outlines and Seam Allowance

Research for ticket #262 (part of map #259, Sewing pattern module v1). The question: which 2D geometry approach or library should represent and process **Pattern Piece** outlines made of straight and curved (Bézier) edges? It must offset a closed outline by a **Seam Allowance** that varies per edge (and is zero on fold edges), support sewing corner treatments, measure arc length to compare **Seam** edge lengths, split an edge at a point, and stay robust when the result self-intersects.

Sources are library source code, READMEs, changelogs and official docs, plus npm registry metadata (`npm view`) and unpkg file sizes, all as of 2026-11-30. Seamly2D, an open-source sewing CAD, is used as a domain precedent, read from its source.

---

## TL;DR

**Recommendation: a small hand-rolled domain kernel that owns the data model and the Seam Allowance algorithm. It uses `bezier-js` for per-curve math and `clipper2-ts` for the final self-intersection cleanup. All geometry renders as SVG `d` strings.**

- **Data model (ours):** a Pattern Piece outline is a closed loop of edges. Each edge is a `line` or a `cubic` (with two control points). Each edge carries its own allowance override, a fold flag and a corner treatment at its end vertex. This is plain JSON, so it serialises straight into storage, and no library object model leaks into React state or the database.
- **Curve math: `bezier-js`** (MIT, about 8 KB gzip). It provides `length()` (Legendre-Gauss quadrature), `split(t)`, `project(point)`, curve-curve and self `intersects()`, and `offset(d)`.
- **Seam Allowance: our own algorithm, following Seamly2D's.** Offset each edge by its own allowance, then resolve each corner by its treatment (intersection/mitre, squared, mirrored). The allowance outline is computed as a finely flattened polyline. That is accurate enough to print at 100% and to triangulate for the 3D preview.
- **Cleanup: `clipper2-ts`** (BSL-1.0, about 38 KB gzip, ESM, `sideEffects: false`). A NonZero `union` of the assembled allowance polygon removes the loops that offsetting concave curves produces. Seamly2D does the same job with a hand-rolled `CheckLoops`.
- **Fallback: paper.js 0.17.** It now has exact curve offsetting, booleans and arc length in one package. But it costs about 105 KB gzip, is not tree-shakeable and has a stateful scene-graph API. Its `offset()` also takes one distance per path, so the per-edge assembly would still be ours.

---

## 1. Candidates at a glance

| Library | Curves? | Offset | Arc length / split | Booleans / loop cleanup | Size (gzip) | License / activity |
|---|---|---|---|---|---|---|
| **bezier-js** 6.1.4 | Quadratic + cubic Bézier | `offset(d)` returns an *array* of approximating curves per curve | `length()`, `split(t)`, `project()` | Intersections only, no booleans | ~8 KB (`dist/bezier.js` 21 KB raw) | MIT; last release 2023-07 (stable, small) |
| **clipper2-ts** 2.0.1-20 | No: polygons (points) only | `inflatePaths`, `JoinType` Miter/Square/Bevel/Round, `deltaCallback` per vertex | No | Union/intersect/difference/xor, robust | ~38 KB (`clipper2.min.mjs` 136 KB raw) | BSL-1.0; actively published (latest 2026-11-29) |
| **paper.js** 0.17.0 | Cubic Bézier paths | `PathItem#offset(distance, {join})`, one distance, joins miter/round/bevel | `length`, `getPointAt`, `splitAt`, `divideAt`, `getNearestLocation` | `unite`/`subtract`/…, `getIntersections` | ~105 KB (`paper-core.min.js` 312 KB raw), monolithic | MIT; 0.14 to 0.17 released Oct-Nov 2026 |
| **@flatten-js/core** 1.6.16 | **No Bézier:** segments and circular arcs only | No | Segment/arc lengths | Boolean ops on segment/arc polygons | ~59 KB | MIT; active |
| **Hand-rolled only** | Whatever we write | Whatever we write | Arc length needs numeric quadrature | Loop removal is the hard, bug-prone part | Small | Ours to maintain |

Sources: npm registry metadata (`npm view <pkg> version time license dist.unpackedSize`); unpkg dist files measured raw and `gzip -9`; feature rows cited in the sections below.

**Rejected:**
- **flatten-js.** Its README says polygons are "closed oriented chains of edges, which may be of type Segment or Arc". There is no Bézier type, so curved clothing and plushie edges would have to be approximated by circular arcs. ([flatten-js README](https://github.com/alexbol99/flatten-js))
- **Clipper2 alone.** It works on point paths, not curves. Its offset joins are generic (miter, square, bevel, round), and "concave joins will always be mitered" ([Clipper2 JoinType docs](https://www.angusj.com/clipper2/Docs/Units/Clipper/Types/JoinType.htm)), so the sewing corner treatments can't be expressed. Its `deltaCallback` is *per vertex* (`(path, pathNorms, currPt, prevPt) => number`, see `src/Offset.ts` in [countertype/clipper2-ts](https://github.com/countertype/clipper2-ts)). That tapers between vertices with different deltas rather than giving each edge a constant allowance. It is the right tool for the cleanup step, not for the whole job.
- **Old ports:** `clipper2-js` (last published 2024-01), `clipper-lib` (Clipper 1, 2022) and `js-angusj-clipper` (2023, WASM Clipper 1). The `clipper2-ts` README notes that upstream moved to [PolyClipping/Clipper2](https://github.com/PolyClipping/Clipper2) in 2026 and that the port tracks the new repo.

---

## 2. Requirement by requirement

### 2.1 Representing straight and curved edges

Store edges as `line` or `cubic` in Pattern units (inches or cm, per Pattern). Cubic Béziers cover everything the editor will draw. Quadratics can be raised to cubics, and circular arcs can be approximated by cubics to well under print tolerance. Both bezier-js and paper.js consume cubics directly.

This matches the SVG Sandbox precedent (ADR-0021): SVG `path` `d` syntax (`M`/`L`/`C`/`Z`) is a direct serialisation of this model. Rendering is therefore trivial in **SVG** (one `<path d>`), in **canvas** (`new Path2D(d)`) and in PDF (vector line and curve operators).

### 2.2 Arc length (comparing Seam edge lengths)

- bezier-js `length()`: "Length is calculated using numerical approximation, specifically the Legendre-Gauss quadrature algorithm" ([bezier-js docs](https://pomax.github.io/bezierjs/)). This is accurate far beyond what a length-mismatch warning needs. A Seam's length is the sum over its edge's pieces, since a line's length is exact.
- paper.js `Path#length` is documented as "the approximate length of the path" ([paper.js Path reference](http://paperjs.org/reference/path/)). Its 0.17.0 changelog notes a fix: "Measure curve lengths precisely near cusps, where `Curve#getLength()` and `Path#getPointAt()` were off by up to 6%" ([paper.js CHANGELOG](https://github.com/paperjs/paper.js/blob/develop/CHANGELOG.md)). Older paper versions are worth avoiding for this.

### 2.3 Splitting an edge at a point

Splitting matters because, under the map's rules, a Seam joins two *whole* edges, so the user splits an edge to sew part of it.

- bezier-js: `project(point)` finds the closest on-curve point (a "two-pass projection test based on the curve's LUT", so it is approximate). Then `split(t)` returns two curves "that together equal the original" ([bezier-js docs](https://pomax.github.io/bezierjs/)). Refining the projected `t` with a few Newton steps is cheap if snapping needs to be exact.
- Splitting at a *length* (for example, "split 4 in from the corner") needs a length-to-`t` inversion: bisection or Newton on `length()` of `split(0, t)`. That is a few lines on top of bezier-js. paper.js has it built in (`getLocationAt(offset)` then `splitAt`/`divideAt`).

### 2.4 Seam Allowance: varying per edge, zero on folds

**No candidate library offsets a closed mixed outline with a different distance per edge.** paper.js's new `offset(distance, options)` takes a single `distance`, with `options.join` limited to `'miter' | 'round' | 'bevel'` (JSDoc in [`src/path/PathItem.Offset.js`](https://github.com/paperjs/paper.js/blob/develop/src/path/PathItem.Offset.js)). Clipper2's per-vertex callback tapers, as noted above. The per-edge assembly is domain logic that we own whichever library we pick.

**Precedent: Seamly2D**, the open-source sewing pattern CAD:
- Every seam-allowance point (`VSAPoint`) carries its own before/after width and a corner type. `VAbstractPiece::Equidistant` walks the closed outline, computes each corner point with `EkvPoint(prev, curr, next, …, width)` from parallel offset lines (`createParallelLine`, `ParallelCrossPoint`), then runs `CheckLoops` "since the result path can contain loops".
- Curves are flattened to points first. ([`src/libs/vlayout/vabstractpiece.cpp`](https://github.com/FashionFreedom/Seamly2D/blob/develop/src/libs/vlayout/vabstractpiece.cpp))

**Proposed algorithm**, which mirrors Seamly2D:

1. For each edge `e` with allowance `w(e)` (the Pattern default, an override, or `0` if it is a fold edge), build its offset curve on the outer side:
   - Line: translate it along its normal.
   - Cubic: flatten to a polyline at a fixed tolerance (for example 0.005 in / 0.1 mm) and offset each segment. Alternatively, use bezier-js `offset(w)`, which returns approximating curves. Its docs warn that "the offset curve of a Bezier curve cannot ever be another Bezier curve" and that offsetting a PolyBezier "yields 'gaps' between discontinuities" that the caller must handle ([bezier-js docs](https://pomax.github.io/bezierjs/)).
   - Flattening is simpler and loses nothing that matters, because the allowance line is a *cutting* line, printed and triangulated, never edited.
2. At each vertex, join the end of the previous edge's offset to the start of the next one using that vertex's **corner treatment** (§2.5).
3. Union the assembled loop with **clipper2-ts** (`union(…, FillRule.NonZero)`, scaled to integers or via the `D` variants) to remove the self-loops that appear where an allowance exceeds a concave curve's radius of curvature. Keep the outer contour.
4. Zero-allowance fold edges work out naturally: the offset of a fold edge *is* the edge. The neighbouring edge's offset is extended until it meets the fold line, which is the "intersection" corner rule applied with `w = 0`.

The **seam line** (the outline itself) stays as exact Béziers for display, measurement and Seams. Only the derived allowance line is flattened, and it is recomputed on every edit. Outlines are tens of edges, so this is cheap enough to run per frame while dragging.

### 2.5 Sewing corner treatments

Seamly2D's corner enum, `PieceNodeAngle` in [`src/libs/vmisc/def.h`](https://github.com/FashionFreedom/Seamly2D/blob/develop/src/libs/vmisc/def.h), is the de-facto vocabulary: `ByLength`, `ByPointsIntersection`, `ByFirstEdgeSymmetry`, `BySecondEdgeSymmetry`, `ByFirstEdgeRightAngle`, `BySecondEdgeRightAngle`. Each has its own function in `vabstractpiece.cpp` (`AngleByLength`, `AngleByIntersection`, `AngleByFirstSymmetry`, …). Mapping them to the ticket's terms:

| Ticket term | Geometry | Seamly2D analogue |
|---|---|---|
| **Mitred** | Extend both offset lines to their intersection, falling back to squared if the spike exceeds a limit | `ByPointsIntersection` (+ `ByLength` cap) |
| **Squared** | Cut the corner with a segment perpendicular to the bisector (Clipper's "Square" definition: the squaring edge's midpoint sits at the offset distance from the vertex) | `ByLength` |
| **Mirrored at corner** | Reflect the neighbouring edge's allowance across the seam-line edge, so the allowance matches when folded back (hems, dart ends) | `ByFirstEdgeSymmetry` / `BySecondEdgeSymmetry` |
| (Right angle) | Close the corner perpendicular to one edge | `ByFirstEdgeRightAngle` / `BySecondEdgeRightAngle` |

All of these are a few lines of 2D vector math on the two offset end-segments and their tangents. No library offers them, and none needs to.

### 2.6 Robustness with self-intersection

- **Offset loops:** handled by the Clipper2 union in step 3. Clipper2 is the most battle-tested polygon clipper available in JS (a port of Angus Johnson's library, with an integer core and Shewchuk-style predicates shipped as `dist/Shewchuk.js`).
- **The outline itself self-intersecting** (the user drags a control point across another edge): detect it with bezier-js `intersects(curve)` pairwise between edges and `intersects()` per cubic for self-crossing. Then flag the piece as invalid in the UI, the same way a Seam length mismatch warns but does not block. Note that bezier-js curve-curve intersection works by "iterative subdivision", with a coarse default threshold of `0.5`, so pass a smaller threshold in Pattern units ([bezier-js docs](https://pomax.github.io/bezierjs/)).

---

## 3. Why not paper.js for everything?

paper.js 0.17.0 (2026-11-03) is the strongest all-in-one option. It added `PathItem#offset(distance, options)` and `PathItem#outline(options)`, which use "the offsets of curves after kurbo by Raph Levien" and Nehab's stroke-to-fill method. It also brought boolean fixes and precise curve lengths ([CHANGELOG](https://github.com/paperjs/paper.js/blob/develop/CHANGELOG.md), [`PathItem.Offset.js`](https://github.com/paperjs/paper.js/blob/develop/src/path/PathItem.Offset.js)). Against it:

- **Size:** `paper-core.min.js` is about 105 KB gzip, and the package is a monolith with no tree shaking. That is roughly 2.3x clipper2-ts plus bezier-js combined. Its `package.json` also lists `canvas` and `jsdom` for Node use, which are aliased to `false` for browsers.
- **Model mismatch:** paper.js is a retained scene graph with a global `PaperScope`, `project`, `insert` flags and canvas views. Our editor state is React and our storage is JSON. We would convert to and from paper objects at every boundary, and keep paper's renderer unused (we render SVG ourselves, as in the SVG Sandbox).
- **The core problem is still ours:** `offset()` takes one distance and three join styles. Per-edge allowances and sewing corners need the §2.4 assembly regardless.
- **Maturity:** the offset feature shipped weeks ago, while bezier-js and Clipper2 are long-stable.

Choose paper.js instead if it later turns out we want exact (non-flattened) offset curves in the PDF, or booleans on curved shapes (for example, merging pieces). The kernel's own data model makes that swap local.

---

## 4. Rendering

Everything the kernel produces is either cubic or line segments (the seam line) or a polyline (the allowance line).

- **SVG:** one `<path d="M… C… L… Z">` per line. This fits the repo's SVG Sandbox approach and gives crisp zoom, CSS styling, hit-testing per element and a dashed allowance line via `stroke-dasharray`.
- **Canvas:** `new Path2D(d)` accepts the same string, should the editor ever need canvas for performance.
- **PDF / 3D:** the same segments map to PDF path operators. The flattened allowance outline and the seam line are exactly what a triangulator needs for the 3D preview.

SVG is the natural default for the editor at pattern scale (a few pieces, tens of edges each).

---

## 5. Open questions surfaced

1. **The PDF library** (another ticket) should accept cubic Bézier path operators so the seam line prints as true curves. This is standard in jsPDF and pdf-lib, but confirm it there.
2. **Flattening tolerance and units:** choose a single tolerance in absolute length (for example 0.1 mm) and convert it per Pattern unit. Clipper2 needs coordinates scaled to integers, or its `D` variants with a decimal precision.
3. **Corner treatment storage:** per vertex (Seamly2D) or per edge end? This should be settled in the data-model ticket alongside the allowance override and fold flag.
4. **Notches on curves and in the allowance:** markings positioned by arc length along an edge reuse the same length-to-`t` inversion. Notch marks that cut into the allowance need the allowance line's local normal.
5. **Invalid-outline UX:** when an outline self-intersects, do we warn and still draw a best-effort allowance, or suppress it?
