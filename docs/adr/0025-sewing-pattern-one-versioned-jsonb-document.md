# Sewing: a Pattern is stored as one versioned jsonb document

Every other module stores its data in normalised tables. The `sewing` module doesn't: it stores each Pattern as one jsonb document that is loaded and saved whole. The editor always opens and autosaves a complete Pattern, no query ever needs a single edge or Seam, and edge ids have to stay stable across edits.

Decided while resolving [Decide the Pattern data model and storage](https://github.com/Temel00/emelbros-app/issues/264) under map [Sewing pattern module (v1 spec)](https://github.com/Temel00/emelbros-app/issues/259).

## Decision

- **One row per Pattern** in `sewing_patterns`, with fixed Family scope (ADR-0004/0007). `name`, `updated_at`, `updated_by` and `schema_version` are real columns so the list page can read them without parsing the document. Everything else (Layers, Pattern Pieces, Seams, markings, `unit`, `defaultSeamAllowance`) lives in a `doc` jsonb.
- **Numbers are stored in the Pattern's unit** (inches or cm), so a value is exactly what the user typed. Switching the unit converts every number to keep the physical size, without rounding.
- **Only the structured geometry is stored.** Each Piece outline is a closed loop of `line`/`cubic` edges in Piece-local coordinates, and each Piece has a canvas placement `{x, y, rotation}`. Each edge stores a nanoid, its start point and any control points. SVG `d` strings, the Seam Allowance outline and the flattened geometry are derived on demand and never stored.
- **Edge ids are stable.** References (Seam ends, notches) point at edge ids, never at positions in the list. When an edge is split, the first half keeps its id.
- **Autosave writes the whole `doc`** about 1 s after the last change, and again when the page is left or the tab is hidden. Last write wins, with no conflict check.
- **Schema evolution is done in client code.** On load, a chain of upgrade functions (v1→v2→…) brings `doc` up to the current `schema_version` and then validates it. The next save writes the upgraded version back. No SQL migration rewrites document contents. A document that fails validation opens with an error and is never overwritten.

## Considered Options

- **Normalised tables** for Pieces, edges, Seams and markings: rejected. Autosave would have to diff and write many rows per change, splitting an edge would cascade across tables, and the database never needs to query that deep.
- **Hybrid, one row per Piece holding its own jsonb:** rejected. Seams span Pieces, so a save still touches several rows, and the document has no natural per-Piece boundary.
- **Storing millimetres and treating the unit as display only:** rejected. Inch fractions stop being exact, and the stored numbers no longer match what was typed.

## Consequences

The database can't enforce anything inside `doc`: the validation schema and the upgrade chain are the only guards, so every schema change needs an upgrade step and a test. Row Level Security still applies per Pattern, because scope sits on the row. Two people editing the same Pattern at once overwrite each other (live co-editing is out of scope).
