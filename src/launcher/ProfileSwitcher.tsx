// The profile switcher in the main window's header: who is using NexQ
// (you, your partner). Each profile has its own CV and documents, meetings,
// interviews and prepared answers, instructions, language and calendar.

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Loader2, Pencil, Plus, UserRound } from "lucide-react";
import { activeProfileName, useProfileStore } from "../stores/profileStore";
import { useMeetingStore } from "../stores/meetingStore";
import { showToast } from "../stores/toastStore";

export function ProfileSwitcher() {
  const profiles = useProfileStore((s) => s.profiles);
  const activeId = useProfileStore((s) => s.activeId);
  const switching = useProfileStore((s) => s.switching);
  const name = useProfileStore((s) => activeProfileName(s));
  const inMeeting = useMeetingStore((s) => !!s.activeMeeting);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: string | null; name: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) {
        setOpen(false);
        setEditing(null);
      }
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const switchTo = async (id: string) => {
    setOpen(false);
    try {
      await useProfileStore.getState().switchTo(id);
      showToast(`Profile: ${activeProfileName(useProfileStore.getState())}`, "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const save = async () => {
    if (!editing) return;
    const store = useProfileStore.getState();
    if (editing.id) {
      store.renameProfile(editing.id, editing.name);
      setEditing(null);
    } else {
      const created = store.addProfile(editing.name);
      setEditing(null);
      await switchTo(created.id);
    }
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={switching}
        aria-haspopup="menu"
        aria-expanded={open}
        title={inMeeting ? "End the meeting to switch profile" : "Who is using NexQ"}
        className="flex items-center gap-1.5 rounded-full border border-border/30 bg-secondary/20 py-1 pl-2 pr-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary/40 disabled:opacity-60"
      >
        {switching ? <Loader2 className="h-3 w-3 animate-spin" /> : <UserRound className="h-3 w-3 text-primary" />}
        <span className="max-w-[140px] truncate">{name}</span>
        <ChevronDown className="h-3 w-3 text-muted-foreground" />
      </button>

      {open && (
        <div role="menu" className="absolute left-0 top-full z-50 mt-1 w-64 rounded-xl border border-border/40 bg-card p-1.5 shadow-xl">
          {profiles.map((p) =>
            editing?.id === p.id ? (
              <ProfileNameInput key={p.id} value={editing.name} onChange={(v) => setEditing({ id: p.id, name: v })} onSave={save} onCancel={() => setEditing(null)} />
            ) : (
              <div key={p.id} className="group flex items-center gap-1 rounded-lg hover:bg-accent/50">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={p.id === activeId}
                  disabled={inMeeting && p.id !== activeId}
                  onClick={() => switchTo(p.id)}
                  className="flex flex-1 items-center gap-2 px-2.5 py-1.5 text-left text-xs text-foreground disabled:opacity-50"
                >
                  <Check className={`h-3 w-3 ${p.id === activeId ? "text-primary" : "invisible"}`} />
                  <span className="truncate">{p.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditing({ id: p.id, name: p.name })}
                  aria-label={`Rename ${p.name}`}
                  className="mr-1 rounded p-1 text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100"
                >
                  <Pencil className="h-3 w-3" />
                </button>
              </div>
            ),
          )}
          <div className="my-1 h-px bg-border/30" />
          {editing && editing.id === null ? (
            <ProfileNameInput value={editing.name} onChange={(v) => setEditing({ id: null, name: v })} onSave={save} onCancel={() => setEditing(null)} />
          ) : (
            <button
              type="button"
              disabled={inMeeting}
              onClick={() => setEditing({ id: null, name: "" })}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground disabled:opacity-50"
            >
              <Plus className="h-3 w-3" /> New profile
            </button>
          )}
          <p className="px-2.5 pb-1 pt-1.5 text-[10px] leading-snug text-muted-foreground/60">
            Each profile has its own CV and documents, meetings, interviews, instructions, language and calendar. Keys, audio and
            providers are shared.
          </p>
        </div>
      )}
    </div>
  );
}

function ProfileNameInput({ value, onChange, onSave, onCancel }: { value: string; onChange: (v: string) => void; onSave: () => void; onCancel: () => void }) {
  return (
    <form
      className="flex items-center gap-1 px-1 py-0.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSave();
      }}
    >
      <input
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
        placeholder="Name"
        aria-label="Profile name"
        className="min-w-0 flex-1 rounded-md border border-border/50 bg-background px-2 py-1 text-xs text-foreground focus:border-primary focus:outline-none"
      />
      <button type="submit" disabled={!value.trim()} className="rounded-md bg-primary/15 px-2 py-1 text-xs font-semibold text-primary disabled:opacity-50">
        OK
      </button>
    </form>
  );
}
