# Soft-Stitched 3D Preview of Sewing Patterns in the Browser

Research for ticket #260 (map #259, Sewing pattern module v1). The question: how can a Three.js browser app take flat 2D **Pattern Pieces** (straight and curved outlines, with cut multiplicity such as "Cut 2 mirrored" / "Cut 1 on fold") and soft-stitch them along their **Seams** into a rough 3D shape, so that bags, pouches, cushions and plushies look roughly right and a wrong Seam is obvious? Body-form draping is out of scope.

Sources are primary: the papers that define the methods (PBD, XPBD, Plushie), the source code of the reference implementations (Ten Minute Physics, Three.js, Jolt), and the READMEs / package metadata of the candidate libraries. Where something is my own estimate rather than a sourced fact, it is labelled **(estimate)**.

---

## TL;DR — recommendation

Write a **small hand-rolled position-based solver in TypeScript** (XPBD-style, a few hundred lines) and render with plain Three.js. Don't adopt a physics engine for v1.

1. **Mesh each Pattern Piece** (at its finished line, i.e. without Seam Allowance): resample every edge at arc-length spacing *h*, forcing the two edges of each Seam to have the **same number of samples**. Add interior Steiner points on a grid at spacing *h*, triangulate with `earcut` and run its `refine` pass to get Delaunay quality.
2. **Instantiate cut multiplicity**: "Cut 2 mirrored" → two copies, the second reflected (flip triangle winding); "Cut 1 on fold" → mirror the piece across its fold edge and weld it into one mesh before meshing.
3. **Simulate** with three constraint families, following Plushie (Mori & Igarashi 2007), which solved exactly this problem for plush toys:
   - **stretch-only edge constraints** from the flat rest lengths (resist stretch, allow compression → wrinkles/puckering);
   - **stitch constraints**: zero-rest-length distance constraints between paired Seam samples, with compliance ramped from soft to stiff so pieces are *pulled together* rather than snapped;
   - **inflation**: push each vertex along its area-weighted normal each iteration (Plushie's pressure term). It works on open meshes (bags with an opening), unlike a global volume constraint.
   - optional weak bending (distance across shared triangle edges) to keep bags from crumpling.
4. **Initial placement** is automatic: lay the pieces out around the shape's centre with their right sides facing out, ordered by the Seam graph (two-piece items: stack front over back). Stitching then closes the gaps; inflation rounds the shape.
5. **Budget**: target ~1–3k particles total, 10–20 constraint iterations per frame, stop simulating once motion settles. Plushie ran 1,000–2,000 vertices interactively in Java on a 1.1 GHz Pentium M; Ten Minute Physics runs a 6,000-particle cloth with self-collision in browser JS.
6. **Make wrong Seams obvious** by colouring stitch constraints by residual length/strain and by the fact that a reversed-direction Seam produces a visible twist.

Fallback if the hand-rolled solver proves too weak: **Jolt Physics' WASM build** (`jolt-physics`), which has XPBD-style soft bodies with a built-in pressure term, authored as one soft body containing all pieces with stitch edges as Edge constraints.

---

## 1. Simulation approaches

### 1.1 Position-based dynamics (PBD)

Müller, Heidelberger, Hennix & Ratcliff, *Position Based Dynamics*, VRIPHYS 2006 ([PDF](https://matthias-research.github.io/pages/publications/posBasedDyn.pdf)). Key points:

- PBD skips forces/velocities and projects particle **positions** directly onto constraints; "penetrations can be resolved completely by projecting points to valid locations". It was built for "a real time cloth simulator which is part of a physics software library for games".
- Constraints are solved Gauss-Seidel style: "modifications to point locations immediately get visible to the process. This speeds up convergence significantly".
- **§4.4 Cloth Balloons**: "For closed triangle meshes, overpressure inside the mesh can easily be modeled". One equality constraint over all N vertices compares the mesh's current volume to the rest volume times an overpressure factor: `C = Σ (x_i × x_j)·x_k − k_pressure·V0` (eq. 14). This is the global-volume way to inflate a plush toy, but it needs a **closed** mesh.

### 1.2 XPBD (compliant PBD)

Macklin, Müller & Chentanez, *XPBD: Position-Based Simulation of Compliant Constrained Dynamics*, MIG 2016 ([PDF](https://matthias-research.github.io/pages/publications/XPBD.pdf)):

- Plain PBD's stiffness depends on the time step and iteration count: "constraints become arbitrarily stiff as the iteration count increases, or as the time step decreases".
- XPBD adds a per-constraint **compliance** (inverse stiffness) and a Lagrange multiplier, so stiffness is "time step and iteration count independent". With zero compliance it equals PBD with stiffness 1.
- "XPBD does not converge faster than PBD, simply that behavior remains consistent at different iteration counts."

**Why it matters here**: we want to tune stretch, stitch and bending stiffness once and not have them change when the performance budget forces fewer iterations on a slow laptop.

### 1.3 Reference implementation: Ten Minute Physics (MIT)

Matthias Müller's tutorials ([index](https://matthias-research.github.io/pages/tenMinutePhysics/index.html)) ship single-file Three.js + JS demos with an MIT-style licence header ("Copyright 2022 Matthias Müller … Permission is hereby granted, free of charge…").

- **#14 Cloth** ([source](https://github.com/matthias-research/pages/blob/master/tenMinutePhysics/14-cloth.html)): XPBD with `alpha = compliance / dt / dt`, `numSubsteps: 15` at `dt = 1/60`, `stretchingCompliance = 0`, bending compliance default 1. **Bending is a distance constraint** between the two vertices opposite each shared triangle edge, not a dihedral angle, which is cheap and good enough. Inverse mass comes from triangle areas. Uses Three.js 0.139 from unpkg.
- **#15 Self-collision** ([source](https://github.com/matthias-research/pages/blob/master/tenMinutePhysics/15-selfCollision.html)): a 30×200 = **6,000-particle** cloth, 10 substeps, spatial-hash neighbour search (#11) with cell size = particle spacing, thickness 0.01, and velocity clamping to prevent tunnelling. This is the path to add self-collision later if pieces passing through each other becomes a real problem.
- **#10 Soft bodies** has a volume constraint, but on tetrahedra, which needs a volumetric mesh. Not a fit for cloth shells.

The cloth demo uses a regular grid mesh. Our meshes are irregular triangulations, which the same constraint code handles unchanged: it iterates triangle edges and triangle pairs.

### 1.4 Plushie: the closest prior art

Mori & Igarashi, *Plushie: An Interactive Design System for Plush Toys*, SIGGRAPH 2007 ([PDF](https://www-ui.is.s.u-tokyo.ac.jp/~takeo/papers/mori_siggraph2007_plushie.pdf)). It simulates the 3D shape of a sewn and stuffed toy from its 2D patches, which is very nearly our exact problem:

- Representation: "standard triangle mesh … relatively coarse mesh (1000–2000 vertices) to achieve interactive performance"; "the physical simulation applied to the 3D mesh is governed by the rest length of each edge, which is defined in the 2D mesh geometry."
- They tried FEM, dynamic simulation and energy minimisation, and chose "a simple static method … easy to implement, fast enough for interactive modeling, and sufficiently robust for dealing with adverse user operations. More importantly, it produces a reasonable estimation of the resulting plush toy shape."
- **Each cycle**: (a) move every vertex along the area-weighted average of its neighbouring face normals, scaled by a pressure factor (eq. 1); then (b) run edge-length correction **ten times**, applied only when an edge is *longer* than its rest length (eq. 3): "We decided to prevent stretching only and tolerate compression because plush toys' rotund shape is generated from compression (small wrinkles) along the seam lines."
- Converges in "approximately 30 simulation cycles (2 seconds)"; "test users preferred to see the inflation process", so they show it animating.
- Ran in Java, real-time, on a 1.1 GHz Pentium M. The real toys sewn from the printed patterns matched: "the physical simulation successfully captures the overall shape of the real objects."
- Initial geometry for a new part was "a flat two-sided mesh" which is then inflated. This confirms that a flat start inflates well for front/back pieces.

**Take-away**: the stuffing effect doesn't need a real volume solver. A normal-direction push plus stretch-only edges is published, validated against real sewn toys, and works on open meshes too. That last point matters for bags with an unsewn opening, where PBD's global volume constraint (§1.1) is undefined.

### 1.5 Maintained libraries

| Library | Soft body / cloth | Pressure | Notes |
|---|---|---|---|
| **Jolt Physics** via [`jolt-physics`](https://github.com/jrouwe/JoltPhysics.js) (MIT; v1.1.2 released 2026-11-21) | Yes. `SoftBodySharedSettings` has Edge (compliance = "inverse of the stiffness"), DihedralBend, Volume (tetrahedra), LRA, Skinned constraints; `CreateConstraints(…, EBendType::Distance \| Dihedral)` ([header](https://github.com/jrouwe/JoltPhysics/blob/master/Jolt/Physics/SoftBody/SoftBodySharedSettings.h)) | Yes: `SoftBodyCreationSettings::mPressure` ("n·R·T"), demoed in `SoftBodyPressureTest` with an inflated sphere ([source](https://github.com/jrouwe/JoltPhysics/blob/master/Samples/Tests/SoftBody/SoftBodyPressureTest.cpp)) | Docs: "Constraints cannot operate on soft bodies" and "collisions between soft bodies are not implemented yet" ([docs](https://jrouwe.github.io/JoltPhysics/)). So all pieces must be **one** soft body with stitch edges as internal Edge constraints. The WASM binary is ~2.0 MB (`jolt-physics.wasm.wasm`), and the single-file `wasm-compat` build is ~3.2 MB of JS (measured from the npm tarball). You have to free Emscripten objects by hand. |
| **ammo.js** (Bullet port) | Yes, `btSoftBody`. Three.js ships an official example, `physics_ammo_volume`, with `set_kPR(pressure)`, `set_viterations(40)`, `set_piterations(40)`, and vertex welding via `BufferGeometryUtils.mergeVertices` ([source](https://github.com/mrdoob/three.js/blob/dev/examples/physics_ammo_volume.html)) | Yes (`kPR`) | Repo is active (pushed 2026-09) but has **no GitHub releases**. The Three.js example loads it from a commit-pinned jsDelivr URL as a global `Ammo()` factory, which fits poorly with a Next.js bundle. |
| Rapier, cannon-es | Rigid bodies only | — | Not applicable. |

**Verdict on libraries**: Jolt is the credible fallback. Bullet/ammo works but is awkward to package. Neither buys much over ~300 lines of XPBD for 1–3k particles with no rigid bodies. They also cost bundle weight, an async WASM load, manual memory management, and a black box to tune. A hand-rolled solver is pure TS, unit-testable in Vitest, deterministic, and SSR-safe as long as it isn't run on the server.

---

## 2. Meshing a curved Pattern Piece with matching seam vertices

### 2.1 Sample the outline

Three.js curves expose arc-length sampling: `Curve.getSpacedPoints(divisions)` calls `getPointAt`, which "honors the length of the curve" via a cumulative arc-length table (`arcLengthDivisions`, default 200) ([source](https://github.com/mrdoob/three.js/blob/dev/src/extras/core/Curve.js)). Our own geometry kernel may evaluate curves itself, but the technique is the same: sample each **edge** separately (so corners are always vertices), at uniform arc-length spacing.

### 2.2 Make Seam edges match

For each Seam joining edge A (length L_A) and edge B (length L_B):

- choose `N = max(ceil(L_A / h), ceil(L_B / h))` segments and sample **both** edges with N segments, at the same arc-length fractions `k/N`, walking B in the Seam's stated direction;
- pair sample k on A with sample k on B → these are the stitch constraints.

Each side keeps its **own rest lengths** (L_A/N vs L_B/N). With a length mismatch (ease or gathering, which the map says should warn but not block), the shorter side gets stretched or the longer side compresses and puckers. That is exactly the visual you'd see in fabric. With stretch-only edges (Plushie) the compressed side wrinkles freely.

Edges not in any Seam are sampled at spacing *h* independently. A shared corner vertex belongs to both adjacent edges.

### 2.3 Fill the interior

Boundary-only triangulation gives long sliver triangles that can't bend. Add interior **Steiner points** on a square or hex grid at spacing *h*, dropping any point within ~0.5 *h* of the boundary **(estimate)**, then triangulate:

- **`earcut`** (ISC, v3.2.4 released 2026-09-28; it is also the triangulator inside Three.js's `ShapeUtils.triangulateShape`, [source](https://github.com/mrdoob/three.js/blob/dev/src/extras/ShapeUtils.js)). The README says: "If you pass a single vertex as a hole, Earcut treats it as a Steiner point", and `refine(triangles, vertices)` "legaliz[es] interior edges with Delaunay flips" to remove skinny triangles ([README](https://github.com/mapbox/earcut)). Output winding is consistent (CCW in y-up), and `.reverse()` flips it. **Recommended**: it is maintained and tiny, and Three.js already depends on it.
- `cdt2d` (MIT) is a true constrained Delaunay triangulator, taking boundary edges as constraints with `interior/exterior` options ([repo](https://github.com/mikolalysenko/cdt2d)). It is self-labelled "WORK IN PROGRESS" with its last push in 2019.
- `poly2tri.js` (BSD-3) supports `addPoints` Steiner points, but its README warns it fails on "duplicated or collinear points" (our grid points can be collinear with straight edges), and its last push was 2018.

Piece outlines are the **finished line** (seam line). Seam Allowance is a print concern and should not be meshed; the Seam is stitched along the seam line.

### 2.4 Cut multiplicity

- **"Cut 2 mirrored"**: create two instances, reflect the second (x → −x) and **reverse its triangle winding** so its normals still point to the right side of the fabric. Gotcha: if a Seam targets an edge of that Pattern Piece, the preview needs to know *which instance* it means (see "Open questions").
- **"Cut 1 on fold"**: mirror the outline across the fold edge and merge it into one closed outline *before* meshing, so the fold becomes interior and bends freely.

---

## 3. Initial placement

Every position-based solver is a local method: it settles into whatever minimum is nearest the starting state. Starting placement therefore decides whether a correct pattern lands right side out or tangled. Plushie sidesteps this by starting every part as a flat, two-sided mesh in a plane facing the viewer and inflating it (§1.4).

Recommended layered strategy **(design proposal, not sourced)**:

1. **Two-piece items** (pouch, cushion, simple plush): stack the front and back flat, a small gap apart, with right sides facing out. This is Plushie's case and needs nothing more.
2. **General case**: build the Seam graph (pieces = nodes, Seams = edges). Lay the pieces around the item's centre, e.g. on the faces of a bounding box or around a cylinder for a bag body plus a base, with each piece's right side facing outward and Seam-adjacent pieces next to each other. Rotate each piece so that its seamed edges face their partners.
3. **Ramp the stitches**: start stitch compliance high (weak) and tighten it over ~1 s. Start pressure only once the stitches are mostly closed, so pieces don't fly apart before they're joined.
4. **No self-collision in v1**: pieces can pass through each other while being pulled together, which helps poor initial layouts recover. Add the hash-grid self-collision from Ten Minute Physics #15 only if inverted or tangled results show up in practice.
5. **Gravity off or tiny**: the goal is the stitched shape, not draping. Collision with the ground isn't needed.

A user "reset / re-layout" button and the ability to drag a particle (Ten Minute Physics' raycast grab) make local-minimum failures easy to escape.

---

## 4. Performance budget

Data points:

- Plushie: 1,000–2,000 vertices, interactive in **Java on a 1.1 GHz Pentium M** (2007), with 10 edge passes per cycle.
- Ten Minute Physics #15: **6,000 particles**, 10 substeps per 1/60 s frame, with self-collision, in plain browser JS.
- XPBD paper benchmark: a 64×64 cloth (4,096 particles, 24k constraints) at 20–160 iterations, on a GPU solver.

Budget for v1 **(estimate)**:

- *h* chosen so that the **total particle count is ~1,000–3,000** across all pieces. For a 10″ pouch, *h* ≈ 0.3–0.5″ gives a few hundred particles per piece. Derive *h* from the total area rather than fixing it.
- 10–20 Gauss-Seidel iterations (or substeps) per frame on typed arrays (`Float32Array` positions, `Uint32Array` constraint indices). That is roughly 10k constraints × 15 = ~150k cheap projections per frame, which is a few ms in modern JS on a mid-range laptop. **Confirm with a prototype.**
- Run on the main thread first. Move to a Web Worker with transferable buffers only if frame time exceeds ~4 ms.
- **Sleep** when the max per-frame displacement falls below a threshold, so a settled preview costs nothing. Restart the simulation when the pattern changes, warm-starting from the previous result where the topology is unchanged.
- Rendering is a single `BufferGeometry` per piece (or one merged geometry with groups), with `computeVertexNormals()` each frame. That is trivial at this size.

---

## 5. Making a wrong Seam obvious

- **Wrong edge pairing** (e.g. sewing the bag's base to the strap): the pieces get dragged into an impossible configuration with large residual stitch gaps. Colour each stitch by `|xa − xb|` (green → red) and draw the Seam lines on the mesh.
- **Reversed direction**: pairing sample k with N−k twists the seam and produces a pinched "bow-tie". It is very visible, and it is the main reason a soft preview is worth having.
- **Length mismatch**: visible puckering or strain colouring on the edge triangles (stretch ratio of current length to rest length), in addition to the 2D warning.
- **Wrong side out** (one piece mirrored incorrectly): the right-side material colour shows on the inside. Render front faces and back faces in different colours (e.g. pattern colour vs. a lighter "wrong side" shade).

---

## 6. Integration notes (Next.js)

- `three` latest is 0.187.0. `@react-three/fiber` 9.8.2 supports React 19 (peer `react >=19 <19.4`), but plain Three.js inside a client component with a `useEffect`-owned renderer is enough for a single viewport. Pick based on whether other modules will want 3D.
- Load the preview with `next/dynamic(() => import(...), { ssr: false })` so Three.js / WebGL never runs server-side and stays out of the editor's initial bundle.
- Keep the solver (`modules/sewing/preview/sim.ts`) free of Three.js imports so it can be unit-tested headlessly: given a tiny two-square pattern, after N steps the paired samples are within ε and the volume proxy is > 0.

---

## Open questions surfaced (candidates for their own tickets)

1. **Seams on multi-cut pieces**: with "Cut 2 mirrored", does a Seam reference a Pattern Piece edge (ambiguous between the two instances) or a specific instance? The data model needs an answer before the preview can assemble anything except two-piece items.
2. **Right side / face orientation**: the preview needs each Pattern Piece's "right side" (which face points out). Is that implicit (drawn face-up = right side) or an explicit property?
3. **Initial-layout UX**: is fully automatic placement enough, or does v1 need a per-piece hint ("front / back / side / base", or a 3D arrangement slot like commercial garment tools offer)?
4. **Stuffing vs. unstuffed**: should the inflation amount be a per-Pattern setting (cushion = high, tote bag = low) or a viewer slider?
5. **Prototype to confirm the budget**: a throwaway XPBD + Plushie-inflation prototype on a pouch (2 pieces) and a boxed bag (body + base + gusset) on the target laptop, to validate the particle budget and the auto-layout heuristic.

---

## Sources

- Müller, Heidelberger, Hennix, Ratcliff. *Position Based Dynamics.* VRIPHYS 2006. https://matthias-research.github.io/pages/publications/posBasedDyn.pdf
- Macklin, Müller, Chentanez. *XPBD: Position-Based Simulation of Compliant Constrained Dynamics.* MIG 2016. https://matthias-research.github.io/pages/publications/XPBD.pdf
- Mori, Igarashi. *Plushie: An Interactive Design System for Plush Toys.* SIGGRAPH 2007. https://www-ui.is.s.u-tokyo.ac.jp/~takeo/papers/mori_siggraph2007_plushie.pdf
- Ten Minute Physics index and sources (#10, #11, #14, #15). https://matthias-research.github.io/pages/tenMinutePhysics/index.html · https://github.com/matthias-research/pages/tree/master/tenMinutePhysics
- Jolt Physics docs, `SoftBodySharedSettings.h`, `SoftBodyCreationSettings.h`, `SoftBodyPressureTest.cpp`. https://jrouwe.github.io/JoltPhysics/ · https://github.com/jrouwe/JoltPhysics
- JoltPhysics.js (npm `jolt-physics` 1.1.2). https://github.com/jrouwe/JoltPhysics.js
- Three.js `physics_ammo_volume` example, `Curve.js`, `ShapeUtils.js`. https://github.com/mrdoob/three.js
- earcut README (v3.2.4). https://github.com/mapbox/earcut
- cdt2d README. https://github.com/mikolalysenko/cdt2d
- poly2tri.js README. https://github.com/r3mi/poly2tri.js
- Release dates and push dates via the GitHub API and `npm view` on 2026-11-30.
