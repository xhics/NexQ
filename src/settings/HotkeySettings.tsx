// Settings → Hotkeys: every keyboard shortcut NexQ has, in one place. The two
// you can change (hide from screen share, Assist from any app) are edited
// here; the others are built in, listed as they work.

import { useMemo } from "react";
import { Keyboard } from "lucide-react";
import { DEFAULT_ASSIST_SHORTCUT, DEFAULT_STEALTH_SHORTCUT, useConfigStore } from "../stores/configStore";
import { formatShortcut, RESERVED_SHORTCUTS } from "../lib/shortcutLabel";
import { ShortcutButton } from "./ShortcutButton";

/** Keys the overlay answers to while it has focus during a meeting. */
const OVERLAY_KEYS: [string, string][] = [
  ["Space", "Assist: answer the question"],
  ["1", "What to Say"],
  ["2", "Shorten"],
  ["3", "Follow-up questions"],
  ["4", "Recap"],
  ["5", "Ask a question"],
  ["Escape", "Cancel"],
];

const key = "rounded-md bg-secondary/60 px-2 py-0.5 font-mono text-[11px] text-foreground";

export function HotkeySettings() {
  const stealth = useConfigStore((s) => s.stealthShortcut);
  const setStealth = useConfigStore((s) => s.setStealthShortcut);
  const assist = useConfigStore((s) => s.assistShortcut);
  const setAssist = useConfigStore((s) => s.setAssistShortcut);
  const stealthTaken = useMemo(() => ({ [assist]: "Assist" }), [assist]);
  const assistTaken = useMemo(() => ({ [stealth]: "Hide from screen share" }), [stealth]);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border/30 bg-card/50 p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-primary/80">
          <Keyboard className="h-4 w-4" /> Your shortcuts
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">Click one, then press the keys you want. Saved at once.</p>
        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <span className="text-xs font-medium text-foreground/80">Hide from screen share</span>
              <p className="mt-0.5 text-xs text-muted-foreground">Works from any app. Also in the tray menu and the meeting overlay.</p>
            </div>
            <ShortcutButton value={stealth} defaultValue={DEFAULT_STEALTH_SHORTCUT} onChange={setStealth} others={stealthTaken} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <span className="text-xs font-medium text-foreground/80">Assist from any app</span>
              <p className="mt-0.5 text-xs text-muted-foreground">During a meeting, asks for an answer without switching to NexQ.</p>
            </div>
            <ShortcutButton value={assist} defaultValue={DEFAULT_ASSIST_SHORTCUT} onChange={setAssist} others={assistTaken} />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ShortcutList
          title="Built in"
          subtitle="From any NexQ window (some from any app)"
          rows={Object.entries(RESERVED_SHORTCUTS).map(([accelerator, action]) => [formatShortcut(accelerator), action])}
        />
        <ShortcutList title="In the overlay" subtitle="While it has focus, during a meeting" rows={OVERLAY_KEYS} />
      </div>
    </div>
  );
}

function ShortcutList({ title, subtitle, rows }: { title: string; subtitle: string; rows: [string, string][] }) {
  return (
    <div className="rounded-xl border border-border/30 bg-card/50 p-5">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
      <ul className="mt-3 divide-y divide-border/20">
        {rows.map(([keys, action]) => (
          <li key={keys} className="flex items-center justify-between py-2 text-xs text-foreground/80">
            <span>{action}</span>
            <kbd className={key}>{keys}</kbd>
          </li>
        ))}
      </ul>
    </div>
  );
}
