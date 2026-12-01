// PROTOTYPE (#265): throwaway. Rough shape of ADR-0025's doc, no persistence.
// Units are inches throughout; the SVG viewBox is in inches too.

export type Pt = { x: number; y: number };
export type Edge = {
  id: string;
  c1?: Pt; // cubic control points, Piece-local; absent = straight
  c2?: Pt;
  sa?: number; // per-edge Seam Allowance override
  fold?: boolean; // fold edge: no allowance
};
export type Piece = {
  id: string;
  name: string;
  cut: string;
  x: number; // placement on the canvas
  y: number;
  verts: Pt[]; // closed loop; edges[i] runs verts[i] -> verts[i+1]
  edges: Edge[];
};
export type SeamEnd = { piece: string; edge: string };
export type Seam = { id: string; a: SeamEnd; b: SeamEnd };
export type Doc = { sa: number; pieces: Piece[]; seams: Seam[] };

export const VARIANTS = ["A", "B", "C"] as const;
export type VariantId = (typeof VARIANTS)[number];

let n = 0;
export const uid = (p: string) => `${p}${(++n).toString(36)}${Date.now().toString(36).slice(-3)}`;

export const snap = (v: number, step = 0.125) => Math.round(v / step) * step;
export const fmt = (v: number) => {
  // nearest 1/16 as a mixed fraction, e.g. 6 3/8"
  const s = Math.round(v * 16);
  const whole = Math.trunc(s / 16);
  let num = Math.abs(s % 16);
  let den = 16;
  while (num && num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  return num ? `${whole ? whole + " " : ""}${num}/${den}"` : `${whole}"`;
};
export const parseLen = (s: string): number | null => {
  // accepts 6, 6.375, 6 3/8, 3/8, with or without "
  const t = s.replace(/["in]/g, "").trim();
  const m = t.match(/^(\d+(?:\.\d+)?)?\s*(?:(\d+)\/(\d+))?$/);
  if (!m || (!m[1] && !m[2])) return null;
  return (m[1] ? parseFloat(m[1]) : 0) + (m[2] ? +m[2] / +m[3] : 0);
};

export function rect(name: string, x: number, y: number, w: number, h: number): Piece {
  return {
    id: uid("p"),
    name,
    cut: "Cut 2",
    x,
    y,
    verts: [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ],
    edges: [0, 1, 2, 3].map(() => ({ id: uid("e") })),
  };
}

export function oval(name: string, x: number, y: number, w: number, h: number): Piece {
  const k = 0.5523;
  const rx = w / 2, ry = h / 2;
  const v = [
    { x: rx, y: 0 },
    { x: w, y: ry },
    { x: rx, y: h },
    { x: 0, y: ry },
  ];
  return {
    id: uid("p"),
    name,
    cut: "Cut 2",
    x,
    y,
    verts: v,
    edges: [
      { id: uid("e"), c1: { x: rx + rx * k, y: 0 }, c2: { x: w, y: ry - ry * k } },
      { id: uid("e"), c1: { x: w, y: ry + ry * k }, c2: { x: rx + rx * k, y: h } },
      { id: uid("e"), c1: { x: rx - rx * k, y: h }, c2: { x: 0, y: ry + ry * k } },
      { id: uid("e"), c1: { x: 0, y: ry - ry * k }, c2: { x: rx - rx * k, y: 0 } },
    ],
  };
}

export function trapezoid(name: string, x: number, y: number, top: number, bottom: number, h: number): Piece {
  const p = rect(name, x, y, bottom, h);
  const inset = (bottom - top) / 2;
  p.verts[0] = { x: inset, y: 0 };
  p.verts[1] = { x: bottom - inset, y: 0 };
  return p;
}

export function starterDoc(): Doc {
  const front = rect("Front", 1, 1, 8, 6);
  const back = rect("Back", 11, 1, 8, 6);
  // back's top edge bows up a little, like a flap
  back.edges[0].c1 = { x: 2.5, y: -1.2 };
  back.edges[0].c2 = { x: 5.5, y: -1.2 };
  back.cut = "Cut 1 on fold";
  back.edges[3].fold = true;
  return {
    sa: 0.5,
    pieces: [front, back],
    seams: [
      { id: uid("s"), a: { piece: front.id, edge: front.edges[2].id }, b: { piece: back.id, edge: back.edges[2].id } },
    ],
  };
}

// ---------- geometry ----------

export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: Pt, b: Pt, t: number) => add(a, mul(sub(b, a), t));

export function edgeGeom(p: Piece, i: number) {
  const a = p.verts[i];
  const b = p.verts[(i + 1) % p.verts.length];
  return { a, b, e: p.edges[i] };
}

export function cubicAt(a: Pt, c1: Pt, c2: Pt, b: Pt, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
  };
}

export function flatten(p: Piece, i: number, steps = 32): Pt[] {
  const { a, b, e } = edgeGeom(p, i);
  if (!e.c1 || !e.c2) return [a, b];
  const out: Pt[] = [];
  for (let s = 0; s <= steps; s++) out.push(cubicAt(a, e.c1, e.c2, b, s / steps));
  return out;
}

export function edgeLength(p: Piece, i: number) {
  const pts = flatten(p, i, 64);
  let L = 0;
  for (let k = 1; k < pts.length; k++) L += dist(pts[k - 1], pts[k]);
  return L;
}

export function edgeMid(p: Piece, i: number): Pt {
  const { a, b, e } = edgeGeom(p, i);
  return e.c1 && e.c2 ? cubicAt(a, e.c1, e.c2, b, 0.5) : lerp(a, b, 0.5);
}

export function edgeD(p: Piece, i: number, ox = p.x, oy = p.y) {
  const { a, b, e } = edgeGeom(p, i);
  const P = (q: Pt) => `${q.x + ox} ${q.y + oy}`;
  return e.c1 && e.c2 ? `M ${P(a)} C ${P(e.c1)} ${P(e.c2)} ${P(b)}` : `M ${P(a)} L ${P(b)}`;
}

export function outlineD(p: Piece) {
  const P = (q: Pt) => `${q.x + p.x} ${q.y + p.y}`;
  let d = `M ${P(p.verts[0])}`;
  p.edges.forEach((e, i) => {
    const b = p.verts[(i + 1) % p.verts.length];
    d += e.c1 && e.c2 ? ` C ${P(e.c1)} ${P(e.c2)} ${P(b)}` : ` L ${P(b)}`;
  });
  return d + " Z";
}

function signedArea(pts: Pt[]) {
  let A = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    A += a.x * b.y - b.x * a.y;
  }
  return A / 2;
}

// Rough per-edge offset with miter joins. Real thing: bezier-js + clipper2 (#262).
export function allowanceD(p: Piece, defaultSa: number) {
  const all: Pt[] = [];
  p.edges.forEach((_, i) => all.push(...flatten(p, i).slice(0, -1)));
  const sign = Math.sign(signedArea(all)) || 1;
  type Seg = { a: Pt; b: Pt };
  const segs: Seg[] = [];
  p.edges.forEach((e, i) => {
    const sa = e.fold ? 0 : (e.sa ?? defaultSa);
    const pts = flatten(p, i);
    for (let k = 1; k < pts.length; k++) {
      const d = sub(pts[k], pts[k - 1]);
      const len = Math.hypot(d.x, d.y) || 1;
      const nrm = { x: (sign * d.y) / len, y: (-sign * d.x) / len };
      segs.push({ a: add(pts[k - 1], mul(nrm, sa)), b: add(pts[k], mul(nrm, sa)) });
    }
  });
  const out: Pt[] = [];
  for (let k = 0; k < segs.length; k++) {
    const s1 = segs[k], s2 = segs[(k + 1) % segs.length];
    const d1 = sub(s1.b, s1.a), d2 = sub(s2.b, s2.a);
    const den = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(den) < 1e-9) {
      out.push(s1.b, s2.a);
      continue;
    }
    const t = ((s2.a.x - s1.a.x) * d2.y - (s2.a.y - s1.a.y) * d2.x) / den;
    const X = add(s1.a, mul(d1, t));
    if (dist(X, s1.b) > 3) out.push(s1.b, s2.a);
    else out.push(X);
  }
  return "M " + out.map((q) => `${q.x + p.x} ${q.y + p.y}`).join(" L ") + " Z";
}

// ---------- edits (pure) ----------

export const findEdge = (d: Doc, end: SeamEnd) => {
  const p = d.pieces.find((q) => q.id === end.piece);
  const i = p ? p.edges.findIndex((e) => e.id === end.edge) : -1;
  return p && i >= 0 ? { p, i } : null;
};

const clonePiece = (p: Piece): Piece => structuredClone(p);

/** A: scale the edge about its start, so only its end point (and handles) move. */
export function setLengthMoveEnd(p: Piece, i: number, L: number): Piece {
  const q = clonePiece(p);
  const cur = edgeLength(q, i);
  if (cur < 1e-6 || L <= 0) return q;
  const k = L / cur;
  const a = q.verts[i];
  const bi = (i + 1) % q.verts.length;
  const sc = (v: Pt) => add(a, mul(sub(v, a), k));
  const e = q.edges[i];
  if (e.c1) e.c1 = sc(e.c1);
  if (e.c2) e.c2 = sc(e.c2);
  const oldB = q.verts[bi];
  q.verts[bi] = sc(oldB);
  // drag the next edge's first handle along so its curve keeps its shape
  const nx = q.edges[bi];
  if (nx.c1) nx.c1 = add(nx.c1, sub(q.verts[bi], oldB));
  return q;
}

/** C: turtle-style; everything after the edge shifts rigidly, the closing edge absorbs it. */
export function setLengthAngleShift(p: Piece, i: number, L: number, angleDeg: number): Piece {
  const q = clonePiece(p);
  const n = q.verts.length;
  if (i === n - 1) return q; // closing edge is derived
  const a = q.verts[i];
  const cur = edgeLength(q, i);
  const oldB = q.verts[i + 1];
  const chord = dist(a, oldB) || 1;
  const ratio = cur / chord; // keep the curve's bulge ratio
  const r = (angleDeg * Math.PI) / 180;
  const newB = add(a, { x: (Math.cos(r) * L) / ratio, y: (Math.sin(r) * L) / ratio });
  // rotate+scale this edge's handles with the chord
  const e = q.edges[i];
  const oldAng = Math.atan2(oldB.y - a.y, oldB.x - a.x);
  const k = dist(a, newB) / chord;
  const rot = (v: Pt) => {
    const d = sub(v, a);
    const c = Math.cos(r - oldAng), s = Math.sin(r - oldAng);
    return add(a, mul({ x: d.x * c - d.y * s, y: d.x * s + d.y * c }, k));
  };
  if (e.c1) e.c1 = rot(e.c1);
  if (e.c2) e.c2 = rot(e.c2);
  const delta = sub(newB, oldB);
  for (let j = i + 1; j < n; j++) q.verts[j] = add(q.verts[j], delta);
  for (let j = i + 1; j < n - 1; j++) {
    const ej = q.edges[j];
    if (ej.c1) ej.c1 = add(ej.c1, delta);
    if (ej.c2) ej.c2 = add(ej.c2, delta);
  }
  const last = q.edges[n - 1];
  if (last.c1) last.c1 = add(last.c1, delta);
  return q;
}

export function edgeAngle(p: Piece, i: number) {
  const { a, b } = edgeGeom(p, i);
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

/** Bend an edge so its midpoint passes through `through` (Piece-local). */
export function bendThrough(p: Piece, i: number, through: Pt): Piece {
  const q = clonePiece(p);
  const { a, b } = edgeGeom(q, i);
  const mid = lerp(a, b, 0.5);
  const h = mul(sub(through, mid), 1 / 0.75);
  if (dist(through, mid) < 0.06) {
    delete q.edges[i].c1;
    delete q.edges[i].c2;
    return q;
  }
  q.edges[i].c1 = add(lerp(a, b, 1 / 3), h);
  q.edges[i].c2 = add(lerp(a, b, 2 / 3), h);
  return q;
}

/** Bulge as a single signed number: inches the midpoint sits off the chord (+ = outward). */
export function edgeBulge(p: Piece, i: number) {
  const { a, b } = edgeGeom(p, i);
  const m = edgeMid(p, i);
  const d = sub(b, a);
  const len = Math.hypot(d.x, d.y) || 1;
  const all: Pt[] = p.verts;
  const sign = Math.sign(signedArea(all)) || 1;
  const nrm = { x: (sign * d.y) / len, y: (-sign * d.x) / len };
  const off = sub(m, lerp(a, b, 0.5));
  return off.x * nrm.x + off.y * nrm.y;
}
export function setBulge(p: Piece, i: number, bulge: number): Piece {
  const { a, b } = edgeGeom(p, i);
  const d = sub(b, a);
  const len = Math.hypot(d.x, d.y) || 1;
  const sign = Math.sign(signedArea(p.verts)) || 1;
  const nrm = { x: (sign * d.y) / len, y: (-sign * d.x) / len };
  return bendThrough(p, i, add(lerp(a, b, 0.5), mul(nrm, bulge)));
}

export function splitEdge(p: Piece, i: number): Piece {
  const q = clonePiece(p);
  const { a, b, e } = edgeGeom(q, i);
  if (e.c1 && e.c2) {
    // de Casteljau at t=.5
    const p01 = lerp(a, e.c1, 0.5), p12 = lerp(e.c1, e.c2, 0.5), p23 = lerp(e.c2, b, 0.5);
    const p012 = lerp(p01, p12, 0.5), p123 = lerp(p12, p23, 0.5);
    const m = lerp(p012, p123, 0.5);
    q.verts.splice(i + 1, 0, m);
    q.edges.splice(i, 1, { ...e, c1: p01, c2: p012 }, { id: uid("e"), c1: p123, c2: p23, sa: e.sa, fold: e.fold });
  } else {
    q.verts.splice(i + 1, 0, lerp(a, b, 0.5));
    q.edges.splice(i + 1, 0, { id: uid("e"), sa: e.sa, fold: e.fold });
  }
  return q;
}

export function moveVertex(p: Piece, vi: number, to: Pt): Piece {
  const q = clonePiece(p);
  const n = q.verts.length;
  const d = sub(to, q.verts[vi]);
  q.verts[vi] = to;
  // carry the adjacent handles so curves follow their corner
  const before = q.edges[(vi - 1 + n) % n];
  const after = q.edges[vi];
  if (before.c2) before.c2 = add(before.c2, d);
  if (after.c1) after.c1 = add(after.c1, d);
  return q;
}

/** Pen tool: a new straight-edged Piece from world-space clicks. */
export function pieceFromPoints(name: string, pts: Pt[]): Piece {
  const ox = Math.min(...pts.map((q) => q.x));
  const oy = Math.min(...pts.map((q) => q.y));
  return {
    id: uid("p"),
    name,
    cut: "Cut 1",
    x: ox,
    y: oy,
    verts: pts.map((q) => ({ x: q.x - ox, y: q.y - oy })),
    edges: pts.map(() => ({ id: uid("e") })),
  };
}

export const edgeLabel = (p: Piece, i: number) => `${p.name} · ${String.fromCharCode(97 + i)}`;
