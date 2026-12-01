"use client";

// PROTOTYPE (#265): throwaway. Three drafting interaction models, switchable via ?variant=A|B|C.
// All three share one in-memory Pattern doc, so you can draw in one and inspect in another.
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { VARIANTS, type VariantId } from "./model";
import { useEditor } from "./shared";
import { VariantA, VariantB, VariantC } from "./variants";

const LABELS: Record<VariantId, string> = {
  A: "Pen tool + dimensions typed on the canvas",
  B: "Shape tools + inspector panel",
  C: "Typed edge table, canvas is preview",
};

export function Prototype({ variant }: { variant: VariantId }) {
  const router = useRouter();
  const ed = useEditor();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "SELECT" || t.isContentEditable) return;
      const i = VARIANTS.indexOf(variant);
      if (e.key === "ArrowRight") router.replace(`?variant=${VARIANTS[(i + 1) % VARIANTS.length]}`);
      if (e.key === "ArrowLeft") router.replace(`?variant=${VARIANTS[(i + VARIANTS.length - 1) % VARIANTS.length]}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [variant, router]);

  return (
    <>
      {variant === "A" && <VariantA ed={ed} />}
      {variant === "B" && <VariantB ed={ed} />}
      {variant === "C" && <VariantC ed={ed} />}
      {process.env.NODE_ENV !== "production" && (
        <div className="fixed inset-x-0 bottom-3 z-50 flex justify-center px-3">
          <div className="flex items-center gap-1 rounded-full border-2 border-input bg-background p-1 shadow-lg">
            {VARIANTS.map((v) => (
              <button
                key={v}
                onClick={() => router.replace(`?variant=${v}`)}
                className={
                  v === variant
                    ? "size-8 rounded-full bg-primary text-sm font-semibold text-primary-foreground"
                    : "size-8 rounded-full text-sm hover:bg-muted"
                }
              >
                {v}
              </button>
            ))}
            <span className="hidden px-2 text-xs text-muted-foreground sm:inline">{LABELS[variant]} · ←/→</span>
          </div>
        </div>
      )}
    </>
  );
}
