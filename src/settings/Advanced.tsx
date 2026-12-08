import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/** Whether `id` was left open (per viewer, a convenience: closed when unknown). */
function wasOpen(id: string): boolean {
  try {
    return localStorage.getItem(`nexq.advanced.${id}`) === "1";
  } catch {
    return false;
  }
}

function remember(id: string, open: boolean) {
  try {
    localStorage.setItem(`nexq.advanced.${id}`, open ? "1" : "0");
  } catch {
    // Storage blocked: it just opens closed next time.
  }
}

/**
 * Advanced settings, folded away: the first level of a settings screen shows
 * only what most people change; the rest opens here. `inline` sits inside a
 * card (no frame of its own); otherwise it is a card of its own.
 */
export function Advanced({
  id,
  label = "Advanced settings",
  hint,
  inline = false,
  children,
}: {
  id: string;
  label?: string;
  hint?: string;
  inline?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => wasOpen(id));
  const toggle = () => {
    setOpen((o) => {
      remember(id, !o);
      return !o;
    });
  };
  return (
    <div className={inline ? "" : "rounded-xl border border-dashed border-border/40 bg-card/20"}>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className={`flex w-full items-center gap-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground ${inline ? "py-1" : "px-4 py-3"}`}
      >
        <ChevronRight className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${open ? "rotate-90" : ""}`} />
        <span>{label}</span>
        {hint && <span className="truncate font-normal text-muted-foreground/50">· {hint}</span>}
      </button>
      {open && <div className={inline ? "mt-3 space-y-4" : "space-y-5 px-4 pb-4"}>{children}</div>}
    </div>
  );
}
