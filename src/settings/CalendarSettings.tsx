// Settings → General: the calendar's secret iCal link. A meeting is then
// named after the event on now, and an interview's card picked from it.

import { useState } from "react";
import { CalendarDays, Eye, EyeOff, Loader2 } from "lucide-react";
import { useConfigStore } from "../stores/configStore";
import { parseIcs, readCalendar, type CalendarEvent } from "../lib/calendar";

const DAY_MS = 86_400_000;

/** "jeu. 13 nov., 09:30", in the user's own language and clock. */
const when = (d: Date) => d.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function CalendarSettings() {
  const saved = useConfigStore((s) => s.calendarUrl ?? "");
  const setUrl = useConfigStore((s) => s.setCalendarUrl);
  const [draft, setDraft] = useState(saved);
  const [shown, setShown] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: true; next: CalendarEvent[] } | { ok: false; message: string } | null>(null);

  const save = () => {
    if (draft.trim() !== saved) {
      setUrl(draft.trim());
      setResult(null);
    }
  };

  const test = async () => {
    save();
    if (!draft.trim()) return;
    setTesting(true);
    setResult(null);
    try {
      const now = new Date();
      const text = await readCalendar(draft.trim(), true);
      const next = parseIcs(text, now, new Date(now.getTime() + 7 * DAY_MS))
        .sort((a, b) => a.start.getTime() - b.start.getTime())
        .slice(0, 3);
      setResult({ ok: true, next });
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="rounded-xl border border-border/30 bg-card/50 p-5">
      <div className="flex items-start gap-2">
        <CalendarDays className="mt-0.5 h-3.5 w-3.5 text-muted-foreground" />
        <div className="flex-1">
          <label className="text-sm font-medium text-foreground" htmlFor="calendar-url">Calendar</label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Paste your calendar&apos;s secret iCal link: a meeting is then named after the event on now, and an
            interview&apos;s card is picked from it. Google Calendar: calendar settings, &ldquo;Secret address in iCal
            format&rdquo;. Outlook: Settings, Calendar, Shared calendars, Publish. Read only.
          </p>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <div className="relative flex-1">
          <input
            id="calendar-url"
            type={shown ? "text" : "password"}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
            autoComplete="off"
            spellCheck={false}
            className="w-full rounded-lg border border-border/50 bg-background px-3 py-2 pr-9 text-xs text-foreground focus:border-primary focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setShown((v) => !v)}
            aria-label={shown ? "Hide the link" : "Show the link"}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        </div>
        <button
          type="button"
          onClick={test}
          disabled={testing || !draft.trim()}
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-border/50 px-3 py-2 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
        >
          {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Test
        </button>
      </div>
      {result?.ok === false && <p className="mt-2 text-xs text-destructive/80">{result.message}</p>}
      {result?.ok && (
        <div className="mt-2 text-xs text-muted-foreground">
          {result.next.length === 0 ? (
            <p className="text-success">Connected: no timed event in the next 7 days.</p>
          ) : (
            <>
              <p className="text-success">Connected. Next events:</p>
              <ul className="mt-1 space-y-0.5">
                {result.next.map((e) => (
                  <li key={`${e.start.getTime()}-${e.title}`}>
                    {when(e.start)} · <span className="text-foreground/80">{e.title}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
