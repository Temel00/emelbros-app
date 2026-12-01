"use client";

// PROTOTYPE (#265): throwaway. Shared doc state + SVG canvas used by all variants.
import { useCallback, useEffect, useRef, useState } from "react";

import {
  allowanceD,
  edgeD,
  edgeGeom,
  edgeLabel,
  edgeLength,
  edgeMid,
  findEdge,
  fmt,
  moveVertex,
  outlineD,
  snap,
  starterDoc,
  bendThrough,
  sub,
  uid,
  type Doc,
  type Piece,
  type Pt,
  type SeamEnd,
} from "./model";

export function useEditor() {
  const [doc, setDoc] = useState<Doc>(starterDoc);
  const [sel, setSel] = useState<{ piece?: string; edge?: string }>({});
  const updatePiece = useCallback((id: string, fn: (p: Piece) => Piece) => {
    setDoc((d) => ({ ...d, pieces: d.pieces.map((p) => (p.id === id ? fn(p) : p)) }));
  }, []);
  const addPiece = useCallback((p: Piece) => {
    setDoc((d) => ({ ...d, pieces: [...d.pieces, p] }));
    setSel({ piece: p.id });
  }, []);
  const deletePiece = useCallback((id: string) => {
    setDoc((d) => ({
      ...d,
      pieces: d.pieces.filter((p) => p.id !== id),
      seams: d.seams.filter((s) => s.a.piece !== id && s.b.piece !== id),
    }));
    setSel({});
  }, []);
  const addSeam = useCallback((a: SeamEnd, b: SeamEnd) => {
    if (a.edge === b.edge) return;
    setDoc((d) => ({
      ...d,
      // an edge belongs to at most one Seam: re-sewing replaces
      seams: [
        ...d.seams.filter((s) => ![s.a.edge, s.b.edge].some((x) => x === a.edge || x === b.edge)),
        { id: uid("s"), a, b },
      ],
    }));
  }, []);
  const removeSeam = useCallback((id: string) => {
    setDoc((d) => ({ ...d, seams: d.seams.filter((s) => s.id !== id) }));
  }, []);
  const reset = useCallback(() => {
    setDoc(starterDoc());
    setSel({});
  }, []);
  return { doc, setDoc, sel, setSel, updatePiece, addPiece, deletePiece, addSeam, removeSeam, reset };
}
export type Editor = ReturnType<typeof useEditor>;

const SEAM_COLORS = ["#e11d48", "#2563eb", "#16a34a", "#d97706", "#9333ea", "#0891b2"];

export function seamTags(doc: Doc) {
  const m = new Map<string, { label: string; color: string }>();
  doc.seams.forEach((s, k) => {
    const t = { label: `S${k + 1}`, color: SEAM_COLORS[k % SEAM_COLORS.length] };
    m.set(s.a.edge, t);
    m.set(s.b.edge, t);
  });
  return m;
}

type Drag =
  | { kind: "vertex"; pid: string; vi: number }
  | { kind: "bend"; pid: string; ei: number }
  | { kind: "piece"; pid: string; start: Pt; orig: Pt };

export function Canvas({
  ed,
  dims = "all",
  pendingEdge,
  draft,
  cursor,
  editable = true,
  onEdgeClick,
  onBackground,
  onMove,
  onDimClick,
  onVertexClick,
  className = "h-[70vh]",
}: {
  ed: Editor;
  dims?: "all" | "selected" | "none";
  pendingEdge?: string;
  draft?: Pt[];
  cursor?: Pt | null;
  editable?: boolean;
  onEdgeClick?: (p: Piece, i: number) => void;
  onBackground?: (pt: Pt) => void;
  onMove?: (pt: Pt) => void;
  onDimClick?: (p: Piece, i: number, client: { x: number; y: number }) => void;
  onVertexClick?: (p: Piece, vi: number) => void;
  className?: string;
}) {
  const { doc, sel, setSel, updatePiece } = ed;
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const tags = seamTags(doc);

  const toWorld = (e: { clientX: number; clientY: number }): Pt => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const w = toWorld(e);
      if (drag.kind === "piece") {
        const d = sub(w, drag.start);
        updatePiece(drag.pid, (p) => ({ ...p, x: snap(drag.orig.x + d.x, 0.25), y: snap(drag.orig.y + d.y, 0.25) }));
      } else if (drag.kind === "vertex") {
        updatePiece(drag.pid, (p) => moveVertex(p, drag.vi, { x: snap(w.x - p.x), y: snap(w.y - p.y) }));
      } else {
        updatePiece(drag.pid, (p) => bendThrough(p, drag.ei, { x: w.x - p.x, y: w.y - p.y }));
      }
    };
    const up = () => setDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [drag, updatePiece]);

  return (
    <svg
      ref={svg}
      viewBox="-1 -2.5 26 15"
      className={`w-full touch-none select-none rounded-md border bg-card ${className}`}
      onPointerMove={(e) => onMove?.(toWorld(e))}
      onPointerDown={(e) => {
        if (e.target === svg.current || (e.target as Element).getAttribute("data-bg")) {
          setSel({});
          onBackground?.(toWorld(e));
        }
      }}
    >
      <defs>
        <pattern id="g-minor" width="0.25" height="0.25" patternUnits="userSpaceOnUse">
          <path d="M 0.25 0 L 0 0 0 0.25" fill="none" stroke="currentColor" strokeOpacity="0.06" strokeWidth="0.01" />
        </pattern>
        <pattern id="g-major" width="1" height="1" patternUnits="userSpaceOnUse">
          <rect width="1" height="1" fill="url(#g-minor)" />
          <path d="M 1 0 L 0 0 0 1" fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="0.015" />
        </pattern>
      </defs>
      <rect data-bg="1" x="-1" y="-2.5" width="26" height="15" fill="url(#g-major)" className="text-foreground" />

      {doc.pieces.map((p) => {
        const pieceSel = sel.piece === p.id;
        const c = { x: p.x + p.verts.reduce((s, v) => s + v.x, 0) / p.verts.length, y: p.y + p.verts.reduce((s, v) => s + v.y, 0) / p.verts.length };
        return (
          <g key={p.id}>
            <path d={allowanceD(p, doc.sa)} fill="none" stroke="var(--muted-foreground)" strokeDasharray="4 3" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
            <path
              d={outlineD(p)}
              fill={pieceSel ? "color-mix(in oklab, var(--primary) 10%, transparent)" : "color-mix(in oklab, var(--foreground) 4%, transparent)"}
              stroke="none"
              className={editable ? "cursor-move" : "cursor-pointer"}
              onPointerDown={(e) => {
                e.stopPropagation();
                setSel({ piece: p.id });
                if (editable) setDrag({ kind: "piece", pid: p.id, start: toWorld(e), orig: { x: p.x, y: p.y } });
              }}
            />
            <text x={c.x} y={c.y} fontSize="0.35" textAnchor="middle" fill="var(--foreground)" pointerEvents="none" fontWeight={600}>
              {p.name}
            </text>
            <text x={c.x} y={c.y + 0.4} fontSize="0.25" textAnchor="middle" fill="var(--muted-foreground)" pointerEvents="none">
              {p.cut}
            </text>
            {p.edges.map((e, i) => {
              const tag = tags.get(e.id);
              const isSel = sel.edge === e.id;
              const isPending = pendingEdge === e.id;
              const m = { x: edgeMid(p, i).x + p.x, y: edgeMid(p, i).y + p.y };
              const showDim = dims === "all" || (dims === "selected" && (isSel || pieceSel));
              return (
                <g key={e.id}>
                  <path
                    d={edgeD(p, i)}
                    fill="none"
                    stroke={isPending ? "var(--primary)" : isSel ? "var(--primary)" : tag ? tag.color : "var(--foreground)"}
                    strokeWidth={isSel || isPending ? 3.5 : tag ? 2.5 : 1.75}
                    strokeDasharray={e.fold ? "10 3 2 3" : undefined}
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                  <path
                    d={edgeD(p, i)}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={16}
                    vectorEffect="non-scaling-stroke"
                    className="cursor-pointer"
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      setSel({ piece: p.id, edge: e.id });
                      onEdgeClick?.(p, i);
                    }}
                  />
                  {tag && (
                    <text x={m.x} y={m.y - 0.15} fontSize="0.26" textAnchor="middle" fill={tag.color} fontWeight={700} pointerEvents="none">
                      {tag.label}
                    </text>
                  )}
                  {showDim && (
                    <g
                      className={onDimClick ? "cursor-text" : undefined}
                      onPointerDown={(ev) => {
                        if (!onDimClick) return;
                        ev.stopPropagation();
                        ev.preventDefault(); // keep focus on the inline input that opens
                        setSel({ piece: p.id, edge: e.id });
                        onDimClick(p, i, { x: ev.clientX, y: ev.clientY });
                      }}
                    >
                      <rect x={m.x - 0.42} y={m.y + 0.08} width={0.84} height={0.32} rx={0.06} fill="var(--background)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                      <text x={m.x} y={m.y + 0.31} fontSize="0.22" textAnchor="middle" fill="var(--foreground)">
                        {fmt(edgeLength(p, i))}
                      </text>
                    </g>
                  )}
                  {editable && isSel && (
                    <>
                      {e.c1 && e.c2 && (
                        <g pointerEvents="none" stroke="var(--primary)" strokeOpacity={0.5} strokeWidth={1} vectorEffect="non-scaling-stroke">
                          <line x1={edgeGeom(p, i).a.x + p.x} y1={edgeGeom(p, i).a.y + p.y} x2={e.c1.x + p.x} y2={e.c1.y + p.y} vectorEffect="non-scaling-stroke" />
                          <line x1={edgeGeom(p, i).b.x + p.x} y1={edgeGeom(p, i).b.y + p.y} x2={e.c2.x + p.x} y2={e.c2.y + p.y} vectorEffect="non-scaling-stroke" />
                        </g>
                      )}
                      <circle
                        cx={m.x}
                        cy={m.y}
                        r={0.16}
                        fill="var(--background)"
                        stroke="var(--primary)"
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                        className="cursor-grab"
                        onPointerDown={(ev) => {
                          ev.stopPropagation();
                          setDrag({ kind: "bend", pid: p.id, ei: i });
                        }}
                      >
                        <title>Drag to bend this edge</title>
                      </circle>
                    </>
                  )}
                </g>
              );
            })}
            {editable &&
              p.verts.map((v, vi) => (
                <rect
                  key={vi}
                  x={v.x + p.x - 0.09}
                  y={v.y + p.y - 0.09}
                  width={0.18}
                  height={0.18}
                  fill={pieceSel ? "var(--primary)" : "var(--background)"}
                  stroke="var(--foreground)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  className="cursor-crosshair"
                  onPointerDown={(ev) => {
                    ev.stopPropagation();
                    setSel({ piece: p.id });
                    if (onVertexClick) onVertexClick(p, vi);
                    else setDrag({ kind: "vertex", pid: p.id, vi });
                  }}
                />
              ))}
          </g>
        );
      })}

      {draft && draft.length > 0 && (
        <g pointerEvents="none">
          <polyline
            points={[...draft, ...(cursor ? [cursor] : [])].map((q) => `${q.x},${q.y}`).join(" ")}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
          {draft.map((q, k) => (
            <circle key={k} cx={q.x} cy={q.y} r={k === 0 ? 0.18 : 0.09} fill={k === 0 ? "var(--primary)" : "var(--foreground)"} />
          ))}
          {cursor && draft.length > 0 && (
            <text x={cursor.x + 0.2} y={cursor.y - 0.2} fontSize="0.24" fill="var(--primary)">
              {fmt(Math.hypot(cursor.x - draft[draft.length - 1].x, cursor.y - draft[draft.length - 1].y))}
            </text>
          )}
        </g>
      )}
    </svg>
  );
}

export function SeamList({ ed, compact }: { ed: Editor; compact?: boolean }) {
  const tags = seamTags(ed.doc);
  if (!ed.doc.seams.length) return <p className="text-xs text-muted-foreground">No Seams yet.</p>;
  return (
    <ul className="space-y-1 text-xs">
      {ed.doc.seams.map((s) => {
        const A = findEdge(ed.doc, s.a), B = findEdge(ed.doc, s.b);
        if (!A || !B) return null;
        const la = edgeLength(A.p, A.i), lb = edgeLength(B.p, B.i);
        const diff = Math.abs(la - lb);
        const tag = tags.get(s.a.edge)!;
        return (
          <li key={s.id} className="flex items-start gap-2">
            <span className="mt-0.5 font-bold" style={{ color: tag.color }}>
              {tag.label}
            </span>
            <span className="flex-1">
              {edgeLabel(A.p, A.i)} ({fmt(la)}) ↔ {edgeLabel(B.p, B.i)} ({fmt(lb)})
              {diff > 1 / 32 && (
                <span className="block text-amber-600 dark:text-amber-400">
                  ⚠ lengths differ by {fmt(diff)}{!compact && " — fine if you mean to ease or gather"}
                </span>
              )}
            </span>
            <button className="text-muted-foreground hover:text-destructive" onClick={() => ed.removeSeam(s.id)} title="Unsew">
              ✕
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function StateDump({ ed }: { ed: Editor }) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">Pattern doc (live state)</summary>
      <pre className="mt-1 max-h-64 overflow-auto rounded bg-muted p-2">{JSON.stringify(ed.doc, (k, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v), 2)}</pre>
    </details>
  );
}
