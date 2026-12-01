"use client";

// PROTOTYPE (#265): throwaway. Three interaction models for drafting Pattern Pieces.
import { useEffect, useState } from "react";

import {
  dist,
  edgeAngle,
  edgeBulge,
  edgeLabel,
  edgeLength,
  findEdge,
  fmt,
  oval,
  parseLen,
  pieceFromPoints,
  rect,
  setBulge,
  setLengthAngleShift,
  setLengthMoveEnd,
  snap,
  splitEdge,
  trapezoid,
  type Piece,
  type Pt,
  type SeamEnd,
} from "./model";
import { Canvas, SeamList, StateDump, type Editor } from "./shared";

function LenField({
  value,
  onCommit,
  className = "w-20",
  autoFocus,
  onCancel,
  allowEmpty,
  plain,
}: {
  value: number | undefined;
  onCommit: (v: number | null) => void;
  className?: string;
  autoFocus?: boolean;
  onCancel?: () => void;
  allowEmpty?: boolean;
  plain?: boolean; // signed decimal, no fractions
}) {
  const show = (v: number | undefined) => (v === undefined ? "" : plain ? String(Math.round(v * 100) / 100) : fmt(v).replace('"', ""));
  const [text, setText] = useState(show(value));
  const [focused, setFocused] = useState(false);
  const shown = focused ? text : show(value);
  const commit = () => {
    if (allowEmpty && text.trim() === "") return onCommit(null);
    const v = plain ? parseFloat(text) : parseLen(text);
    if (v !== null && !Number.isNaN(v)) onCommit(v);
  };
  return (
    <input
      autoFocus={autoFocus}
      className={`rounded border bg-background px-1.5 py-0.5 text-sm tabular-nums ${className}`}
      value={shown}
      placeholder={allowEmpty ? "default" : undefined}
      onFocus={(e) => {
        setText(show(value));
        setFocused(true);
        requestAnimationFrame(() => e.target.select());
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
        onCancel?.();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          setText(show(value));
          setFocused(false);
          onCancel?.();
        }
      }}
    />
  );
}

function Btn({ on, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) {
  return (
    <button
      {...rest}
      className={`rounded px-2 py-1 text-sm ${on ? "bg-primary text-primary-foreground" : "hover:bg-muted"} ${rest.className ?? ""}`}
    >
      {children}
    </button>
  );
}

// =====================================================================
// A — Pen tool + dimensions typed right on the canvas
// =====================================================================
export function VariantA({ ed }: { ed: Editor }) {
  type Tool = "select" | "pen" | "seam";
  const [tool, setTool] = useState<Tool>("select");
  const [draft, setDraft] = useState<Pt[]>([]);
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [pending, setPending] = useState<SeamEnd | null>(null);
  const [editing, setEditing] = useState<{ pid: string; ei: number; x: number; y: number } | null>(null);

  const finishPen = () => {
    if (draft.length >= 3) ed.addPiece(pieceFromPoints(`Piece ${ed.doc.pieces.length + 1}`, draft));
    setDraft([]);
    setTool("select");
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key === "v") setTool("select");
      if (e.key === "p") setTool("pen");
      if (e.key === "s") setTool("seam");
      if (e.key === "Escape") {
        setDraft([]);
        setPending(null);
        setTool("select");
      }
      if (e.key === "Enter" && tool === "pen") finishPen();
      if (e.key === "/" && ed.sel.edge) {
        const pid = ed.sel.piece!;
        const p = ed.doc.pieces.find((q) => q.id === pid)!;
        ed.updatePiece(pid, (q) => splitEdge(q, p.edges.findIndex((x) => x.id === ed.sel.edge)));
      }
      if ((e.key === "Delete" || e.key === "Backspace") && ed.sel.piece && !ed.sel.edge) ed.deletePiece(ed.sel.piece);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const editingPiece = editing && ed.doc.pieces.find((q) => q.id === editing.pid);

  return (
    <div className="relative p-3">
      <Canvas
        ed={ed}
        dims="all"
        editable={tool === "select"}
        draft={tool === "pen" ? draft : undefined}
        cursor={cursor}
        pendingEdge={pending?.edge}
        onMove={(w) => setCursor({ x: snap(w.x), y: snap(w.y) })}
        onBackground={(w) => {
          if (tool !== "pen") return;
          const q = { x: snap(w.x), y: snap(w.y) };
          if (draft.length >= 3 && dist(q, draft[0]) < 0.3) return finishPen();
          setDraft((d) => [...d, q]);
        }}
        onEdgeClick={(p: Piece, i) => {
          if (tool !== "seam") return;
          const end = { piece: p.id, edge: p.edges[i].id };
          if (!pending) setPending(end);
          else {
            ed.addSeam(pending, end);
            setPending(null);
          }
        }}
        onDimClick={(p, i, c) => setEditing({ pid: p.id, ei: i, x: c.x, y: c.y })}
      />

      <div className="absolute left-5 top-5 flex gap-1 rounded-md border bg-background/95 p-1 shadow">
        <Btn on={tool === "select"} onClick={() => setTool("select")} title="V">Select</Btn>
        <Btn on={tool === "pen"} onClick={() => setTool("pen")} title="P">Pen</Btn>
        <Btn on={tool === "seam"} onClick={() => setTool("seam")} title="S">Sew</Btn>
        <span className="mx-1 w-px bg-border" />
        <Btn onClick={ed.reset}>Reset</Btn>
      </div>

      <div className="absolute right-5 top-5 w-72 space-y-2 rounded-md border bg-background/95 p-2 shadow">
        <p className="text-xs text-muted-foreground">
          {tool === "pen" && (draft.length ? "Click to add corners · click the first point or Enter to close · Esc cancels" : "Click on empty canvas to start a Piece")}
          {tool === "seam" && (pending ? "Now click the edge to sew it to" : "Click the first edge of the Seam")}
          {tool === "select" &&
            "Click a length label to type it · drag a corner · select an edge and drag its ○ to bend · / splits the selected edge · Del deletes a Piece"}
        </p>
        <SeamList ed={ed} compact />
        <StateDump ed={ed} />
      </div>

      {editing && editingPiece && (
        <div className="fixed z-50" style={{ left: editing.x - 40, top: editing.y - 14 }}>
          <LenField
            autoFocus
            value={edgeLength(editingPiece, editing.ei)}
            onCommit={(v) => v && ed.updatePiece(editing.pid, (p) => setLengthMoveEnd(p, editing.ei, v))}
            onCancel={() => setEditing(null)}
            className="w-24 border-primary shadow"
          />
        </div>
      )}
    </div>
  );
}

// =====================================================================
// B — Shape tools + inspector panel
// =====================================================================
export function VariantB({ ed }: { ed: Editor }) {
  const [shape, setShape] = useState<"rect" | "oval" | "trap" | null>(null);
  const [form, setForm] = useState({ name: "Gusset", w: 10, h: 3, top: 6 });
  const [sewFrom, setSewFrom] = useState<SeamEnd | null>(null);

  const piece = ed.doc.pieces.find((p) => p.id === ed.sel.piece);
  const ei = piece ? piece.edges.findIndex((e) => e.id === ed.sel.edge) : -1;
  const edge = piece && ei >= 0 ? piece.edges[ei] : null;

  const create = () => {
    const x = Math.max(1, ...ed.doc.pieces.map((p) => p.x + Math.max(...p.verts.map((v) => v.x)))) + 1.5;
    const y = 1;
    const p =
      shape === "rect" ? rect(form.name, x > 20 ? 1 : x, x > 20 ? 9 : y, form.w, form.h)
      : shape === "oval" ? oval(form.name, x > 20 ? 1 : x, x > 20 ? 9 : y, form.w, form.h)
      : trapezoid(form.name, x > 20 ? 1 : x, x > 20 ? 9 : y, form.top, form.w, form.h);
    ed.addPiece(p);
    setShape(null);
  };

  return (
    <div className="flex gap-3 p-3">
      <div className="flex w-28 shrink-0 flex-col gap-1">
        <p className="px-2 text-xs font-medium text-muted-foreground">New Piece</p>
        <Btn on={shape === "rect"} onClick={() => setShape("rect")}>▭ Rectangle</Btn>
        <Btn on={shape === "oval"} onClick={() => setShape("oval")}>◯ Oval</Btn>
        <Btn on={shape === "trap"} onClick={() => setShape("trap")}>⏢ Trapezoid</Btn>
        <hr className="my-2" />
        <Btn onClick={ed.reset}>Reset</Btn>
      </div>

      <div className="min-w-0 flex-1">
        <Canvas
          ed={ed}
          dims="selected"
          pendingEdge={sewFrom?.edge}
          onEdgeClick={(p, i) => {
            if (!sewFrom) return;
            ed.addSeam(sewFrom, { piece: p.id, edge: p.edges[i].id });
            setSewFrom(null);
          }}
        />
        {sewFrom && <p className="mt-1 text-sm text-primary">Click the edge to sew it to… <button className="underline" onClick={() => setSewFrom(null)}>cancel</button></p>}
      </div>

      <aside className="w-72 shrink-0 space-y-4 text-sm">
        {shape && (
          <section className="space-y-2 rounded-md border p-3">
            <h3 className="font-semibold">New {shape === "rect" ? "rectangle" : shape === "oval" ? "oval" : "trapezoid"}</h3>
            <label className="flex items-center justify-between gap-2">Name <input className="w-32 rounded border bg-background px-1.5 py-0.5" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            {shape === "trap" && <label className="flex items-center justify-between">Top width <LenField value={form.top} onCommit={(v) => v && setForm({ ...form, top: v })} /></label>}
            <label className="flex items-center justify-between">{shape === "trap" ? "Bottom width" : "Width"} <LenField value={form.w} onCommit={(v) => v && setForm({ ...form, w: v })} /></label>
            <label className="flex items-center justify-between">Height <LenField value={form.h} onCommit={(v) => v && setForm({ ...form, h: v })} /></label>
            <div className="flex justify-end gap-2"><Btn onClick={() => setShape(null)}>Cancel</Btn><Btn on onClick={create}>Create</Btn></div>
          </section>
        )}

        {edge && piece && (
          <section className="space-y-2 rounded-md border p-3">
            <h3 className="font-semibold">Edge {edgeLabel(piece, ei)}</h3>
            <label className="flex items-center justify-between">Length <LenField value={edgeLength(piece, ei)} onCommit={(v) => v && ed.updatePiece(piece.id, (p) => setLengthMoveEnd(p, ei, v))} /></label>
            <div className="flex items-center justify-between">
              Shape
              <div className="flex gap-1">
                <Btn on={!edge.c1} onClick={() => ed.updatePiece(piece.id, (p) => setBulge(p, ei, 0))}>Straight</Btn>
                <Btn on={!!edge.c1} onClick={() => !edge.c1 && ed.updatePiece(piece.id, (p) => setBulge(p, ei, 0.75))}>Curved</Btn>
              </div>
            </div>
            {edge.c1 && (
              <label className="flex items-center justify-between">Bulge (+ out / − in) <LenField plain value={edgeBulge(piece, ei)} onCommit={(v) => v !== null && ed.updatePiece(piece.id, (p) => setBulge(p, ei, v))} /></label>
            )}
            <label className="flex items-center justify-between">Seam Allowance <LenField allowEmpty value={edge.sa} onCommit={(v) => ed.updatePiece(piece.id, (p) => ({ ...p, edges: p.edges.map((e) => (e.id === edge.id ? { ...e, sa: v ?? undefined } : e)) }))} /></label>
            <label className="flex items-center justify-between">On fold <input type="checkbox" checked={!!edge.fold} onChange={(e) => ed.updatePiece(piece.id, (p) => ({ ...p, edges: p.edges.map((x) => (x.id === edge.id ? { ...x, fold: e.target.checked } : x)) }))} /></label>
            <div className="flex gap-1 pt-1">
              <Btn className="border" onClick={() => ed.updatePiece(piece.id, (p) => splitEdge(p, ei))}>Split in half</Btn>
              <Btn className="border" on={!!sewFrom} onClick={() => setSewFrom({ piece: piece.id, edge: edge.id })}>Sew to…</Btn>
            </div>
          </section>
        )}

        {piece && (
          <section className="space-y-2 rounded-md border p-3">
            <h3 className="font-semibold">Piece</h3>
            <label className="flex items-center justify-between gap-2">Name <input className="w-36 rounded border bg-background px-1.5 py-0.5" value={piece.name} onChange={(e) => ed.updatePiece(piece.id, (p) => ({ ...p, name: e.target.value }))} /></label>
            <label className="flex items-center justify-between gap-2">Cut <input className="w-36 rounded border bg-background px-1.5 py-0.5" value={piece.cut} onChange={(e) => ed.updatePiece(piece.id, (p) => ({ ...p, cut: e.target.value }))} /></label>
            <ul className="text-xs">
              {piece.edges.map((e, i) => (
                <li key={e.id}>
                  <button className={`w-full rounded px-1 text-left hover:bg-muted ${e.id === ed.sel.edge ? "bg-muted font-semibold" : ""}`} onClick={() => ed.setSel({ piece: piece.id, edge: e.id })}>
                    {String.fromCharCode(97 + i)} · {fmt(edgeLength(piece, i))}{e.c1 ? " · curved" : ""}{e.fold ? " · fold" : ""}
                  </button>
                </li>
              ))}
            </ul>
            <Btn className="text-destructive" onClick={() => ed.deletePiece(piece.id)}>Delete Piece</Btn>
          </section>
        )}

        <section className="space-y-2 rounded-md border p-3">
          <h3 className="font-semibold">Pattern</h3>
          <label className="flex items-center justify-between">Default Seam Allowance <LenField value={ed.doc.sa} onCommit={(v) => v !== null && ed.setDoc((d) => ({ ...d, sa: v }))} /></label>
          <h4 className="pt-1 font-medium">Seams</h4>
          <SeamList ed={ed} />
        </section>
        <StateDump ed={ed} />
      </aside>
    </div>
  );
}

// =====================================================================
// C — Typed outline: an edge table drives the shape, canvas is preview + picking
// =====================================================================
export function VariantC({ ed }: { ed: Editor }) {
  const piece = ed.doc.pieces.find((p) => p.id === ed.sel.piece) ?? ed.doc.pieces[0];
  const allEdges = ed.doc.pieces.flatMap((p) => p.edges.map((e, i) => ({ p, e, i })));
  const seamOf = (edgeId: string) => ed.doc.seams.find((s) => s.a.edge === edgeId || s.b.edge === edgeId);

  const addEdge = () => {
    if (!piece) return;
    // split the closing edge: the new edge gets half, the closing edge keeps absorbing
    const n = piece.edges.length;
    ed.updatePiece(piece.id, (p) => splitEdge(p, n - 1));
  };
  const newPiece = () => {
    const p = rect(`Piece ${ed.doc.pieces.length + 1}`, 1, 9, 6, 3);
    ed.addPiece(p);
  };

  return (
    <div className="flex gap-3 p-3">
      <aside className="w-[34rem] shrink-0 space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-1">
          {ed.doc.pieces.map((p) => (
            <Btn key={p.id} on={p.id === piece?.id} onClick={() => ed.setSel({ piece: p.id })}>{p.name}</Btn>
          ))}
          <Btn onClick={newPiece}>+ Piece</Btn>
          <Btn onClick={ed.reset} className="ml-auto">Reset</Btn>
        </div>

        {piece && (
          <>
            <div className="flex gap-2">
              <input className="flex-1 rounded border bg-background px-1.5 py-0.5 font-semibold" value={piece.name} onChange={(e) => ed.updatePiece(piece.id, (p) => ({ ...p, name: e.target.value }))} />
              <input className="w-40 rounded border bg-background px-1.5 py-0.5" value={piece.cut} onChange={(e) => ed.updatePiece(piece.id, (p) => ({ ...p, cut: e.target.value }))} />
            </div>
            <p className="text-xs text-muted-foreground">
              Walk the outline edge by edge. Angle: 0° → right, 90° ↓ down. Changing a row moves every corner after it; the last edge closes the loop and takes up the slack.
            </p>
            <table className="w-full text-left">
              <thead className="text-xs text-muted-foreground">
                <tr><th>Edge</th><th>Length</th><th>Angle°</th><th>Bulge</th><th>SA</th><th>Fold</th><th>Sewn to</th></tr>
              </thead>
              <tbody>
                {piece.edges.map((e, i) => {
                  const closing = i === piece.edges.length - 1;
                  const s = seamOf(e.id);
                  const other = s ? (s.a.edge === e.id ? s.b : s.a) : null;
                  const o = other && findEdge(ed.doc, other);
                  const L = edgeLength(piece, i);
                  const oL = o ? edgeLength(o.p, o.i) : 0;
                  return (
                    <tr key={e.id} className={`border-t ${e.id === ed.sel.edge ? "bg-primary/10" : ""}`} onClick={() => ed.setSel({ piece: piece.id, edge: e.id })}>
                      <td className="py-1 font-mono">{String.fromCharCode(97 + i)}{closing && <span className="text-xs text-muted-foreground"> (closes)</span>}</td>
                      <td>{closing ? <span className="tabular-nums text-muted-foreground">{fmt(L)}</span> : <LenField className="w-16" value={L} onCommit={(v) => v && ed.updatePiece(piece.id, (p) => setLengthAngleShift(p, i, v, edgeAngle(p, i)))} />}</td>
                      <td>{closing ? <span className="tabular-nums text-muted-foreground">{Math.round(edgeAngle(piece, i))}</span> : <LenField plain className="w-14" value={edgeAngle(piece, i)} onCommit={(v) => v !== null && ed.updatePiece(piece.id, (p) => setLengthAngleShift(p, i, edgeLength(p, i), v))} />}</td>
                      <td><LenField plain className="w-14" value={edgeBulge(piece, i)} onCommit={(v) => v !== null && ed.updatePiece(piece.id, (p) => setBulge(p, i, v))} /></td>
                      <td><LenField allowEmpty className="w-14" value={e.sa} onCommit={(v) => ed.updatePiece(piece.id, (p) => ({ ...p, edges: p.edges.map((x) => (x.id === e.id ? { ...x, sa: v ?? undefined } : x)) }))} /></td>
                      <td><input type="checkbox" checked={!!e.fold} onChange={(ev) => ed.updatePiece(piece.id, (p) => ({ ...p, edges: p.edges.map((x) => (x.id === e.id ? { ...x, fold: ev.target.checked } : x)) }))} /></td>
                      <td>
                        <select
                          className={`w-36 rounded border bg-background px-1 py-0.5 text-xs ${o && Math.abs(L - oL) > 1 / 32 ? "border-amber-500" : ""}`}
                          value={other?.edge ?? ""}
                          onChange={(ev) => {
                            if (s) ed.removeSeam(s.id);
                            const t = allEdges.find((x) => x.e.id === ev.target.value);
                            if (t) ed.addSeam({ piece: piece.id, edge: e.id }, { piece: t.p.id, edge: t.e.id });
                          }}
                          title={o && Math.abs(L - oL) > 1 / 32 ? `Lengths differ by ${fmt(Math.abs(L - oL))}` : undefined}
                        >
                          <option value="">—</option>
                          {allEdges.filter((x) => x.e.id !== e.id).map((x) => (
                            <option key={x.e.id} value={x.e.id}>{edgeLabel(x.p, x.i)} ({fmt(edgeLength(x.p, x.i))})</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="flex gap-2">
              <Btn className="border" onClick={addEdge}>+ Edge</Btn>
              <Btn className="border text-destructive" onClick={() => ed.deletePiece(piece.id)}>Delete Piece</Btn>
              <label className="ml-auto flex items-center gap-2 text-xs">Pattern SA <LenField className="w-14" value={ed.doc.sa} onCommit={(v) => v !== null && ed.setDoc((d) => ({ ...d, sa: v }))} /></label>
            </div>
          </>
        )}
        <h4 className="font-medium">Seams</h4>
        <SeamList ed={ed} />
        <StateDump ed={ed} />
      </aside>
      <div className="min-w-0 flex-1">
        <Canvas ed={ed} dims="none" editable={false} className="h-[60vh]" />
        <p className="mt-1 text-xs text-muted-foreground">Preview only: click an edge or Piece to jump to its row.</p>
      </div>
    </div>
  );
}
