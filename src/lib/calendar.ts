// The user's calendar, from its secret iCal link: which meeting is on now,
// to name the NexQ meeting after it (and pick the interview it is for).
// Read only. Handles one-off events and simple daily/weekly repeats; an
// event moved within a series may still show at its usual time.

export interface CalendarEvent {
  title: string;
  start: Date;
  end: Date;
  description: string;
  location: string;
}

/** iCal text values: "\n", "\,", "\;" and "\\" escapes. */
function unescapeText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

/** The offset of time zone `tz` at UTC instant `utcMs`, in ms (null for a zone Intl doesn't know). */
function zoneOffset(utcMs: number, tz: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(utcMs));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    return asUtc - utcMs;
  } catch {
    return null;
  }
}

/**
 * An iCal date-time: "…Z" is UTC; with a TZID, that zone's time (Windows zone
 * names Intl doesn't know, as Outlook writes them, fall back to local time);
 * otherwise local time. Null for an all-day date or anything unreadable.
 */
export function parseIcsDate(value: string, tzid?: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/u.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  const fields = [Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)] as const;
  if (z) return new Date(Date.UTC(...fields));
  if (tzid) {
    const guess = Date.UTC(...fields);
    const offset = zoneOffset(guess, tzid);
    if (offset !== null) {
      // Once more at the corrected instant, for a time near a DST change.
      const again = zoneOffset(guess - offset, tzid) ?? offset;
      return new Date(guess - again);
    }
  }
  return new Date(...fields);
}

/** "PT1H30M", "P1D": a duration in ms (0 when unreadable). */
function parseDuration(value: string): number {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/u.exec(value.trim());
  if (!m) return 0;
  const [, sign, w, d, h, mi, s] = m;
  const ms = (((Number(w ?? 0) * 7 + Number(d ?? 0)) * 24 + Number(h ?? 0)) * 60 + Number(mi ?? 0)) * 60_000 + Number(s ?? 0) * 1000;
  return sign === "-" ? -ms : ms;
}

interface Prop {
  params: Record<string, string>;
  value: string;
}

/** Lines unfolded (a line starting with a space or tab goes on the one before). */
function unfold(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/u)) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && out.length) out[out.length - 1] += line.slice(1);
    else if (line) out.push(line);
  }
  return out;
}

function parseProp(line: string): [string, Prop] | null {
  // The value starts after the first ":" outside quotes.
  let quoted = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const [name, ...rawParams] = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return [name.toUpperCase(), { params, value: line.slice(colon + 1) }];
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DAY_MS = 86_400_000;

/**
 * The occurrences of a daily or weekly repeat between `from` and `to`.
 * Other repeats (monthly, yearly) give only their first occurrence.
 */
function occurrences(start: Date, durationMs: number, rrule: string, exdates: number[], from: Date, to: Date): Date[] {
  const rule: Record<string, string> = {};
  for (const part of rrule.split(";")) {
    const [k, v] = part.split("=");
    if (k && v) rule[k.toUpperCase()] = v;
  }
  const freq = rule.FREQ;
  if (freq !== "DAILY" && freq !== "WEEKLY") return [start];
  const interval = Math.max(1, Number(rule.INTERVAL ?? 1) || 1);
  const until = rule.UNTIL ? parseIcsDate(rule.UNTIL.length === 8 ? `${rule.UNTIL}T235959` : rule.UNTIL) : null;
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  const byDay = freq === "WEEKLY" && rule.BYDAY ? rule.BYDAY.split(",").map((d) => DAYS.indexOf(d.slice(-2))).filter((d) => d >= 0) : null;
  const out: Date[] = [];
  let n = 0;
  // Day by day from the series' start, keeping the days the rule names.
  for (let day = 0; day < 3660; day++) {
    const at = new Date(start.getFullYear(), start.getMonth(), start.getDate() + day, start.getHours(), start.getMinutes(), start.getSeconds());
    if (until && at > until) break;
    if (at.getTime() > to.getTime()) break;
    const daysFromStart = Math.round((Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / DAY_MS);
    let match: boolean;
    if (freq === "DAILY") match = daysFromStart % interval === 0;
    else {
      const week = Math.floor(daysFromStart / 7);
      match = week % interval === 0 && (byDay ? byDay.includes(at.getDay()) : at.getDay() === start.getDay());
    }
    if (!match) continue;
    n++;
    if (n > count) break;
    if (exdates.includes(at.getTime())) continue;
    if (at.getTime() + durationMs >= from.getTime()) out.push(at);
  }
  return out;
}

/**
 * The timed events of an iCal calendar that overlap `from`..`to` (repeats
 * expanded within it). All-day and cancelled events are left out.
 */
export function parseIcs(text: string, from: Date, to: Date): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  let current: Map<string, Prop[]> | null = null;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") {
      current = new Map();
      continue;
    }
    if (line === "END:VEVENT") {
      if (current) events.push(...toEvents(current, from, to));
      current = null;
      continue;
    }
    if (!current) continue;
    const prop = parseProp(line);
    if (!prop) continue;
    const [name, value] = prop;
    current.set(name, [...(current.get(name) ?? []), value]);
  }
  return events;
}

function toEvents(props: Map<string, Prop[]>, from: Date, to: Date): CalendarEvent[] {
  const one = (name: string) => props.get(name)?.[0];
  if (one("STATUS")?.value.toUpperCase() === "CANCELLED") return [];
  const dtstart = one("DTSTART");
  if (!dtstart || dtstart.params.VALUE === "DATE") return [];
  const start = parseIcsDate(dtstart.value, dtstart.params.TZID);
  if (!start) return [];
  const dtend = one("DTEND");
  const endDate = dtend ? parseIcsDate(dtend.value, dtend.params.TZID) : null;
  const duration = endDate ? endDate.getTime() - start.getTime() : parseDuration(one("DURATION")?.value ?? "") || 3_600_000;
  const title = unescapeText(one("SUMMARY")?.value ?? "").trim();
  const description = unescapeText(one("DESCRIPTION")?.value ?? "").trim();
  const location = unescapeText(one("LOCATION")?.value ?? "").trim();
  const rrule = one("RRULE")?.value;
  const exdates = (props.get("EXDATE") ?? []).flatMap((p) =>
    p.value.split(",").map((v) => parseIcsDate(v, p.params.TZID)?.getTime()).filter((t): t is number => t !== undefined),
  );
  const starts = rrule ? occurrences(start, duration, rrule, exdates, from, to) : [start];
  return starts
    .filter((s) => s.getTime() <= to.getTime() && s.getTime() + duration >= from.getTime())
    .map((s) => ({ title: title || "Untitled event", start: s, end: new Date(s.getTime() + duration), description, location }));
}

/** How early a meeting about to start counts as the one on now. */
export const LEAD_MS = 10 * 60_000;

/** The event on now, or starting within LEAD_MS: the one whose start is closest to now. */
export function eventNow(events: CalendarEvent[], now = new Date()): CalendarEvent | null {
  const t = now.getTime();
  const on = events.filter((e) => e.start.getTime() - LEAD_MS <= t && t < e.end.getTime());
  on.sort((a, b) => Math.abs(a.start.getTime() - t) - Math.abs(b.start.getTime() - t));
  return on[0] ?? null;
}

/** Text without accents, lowercased, for matching names. */
function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * The interview an event is for: the one whose company (or else role) the
 * event's title, place or description names.
 */
export function interviewForEvent<T extends { id: string; company: string; role: string }>(event: CalendarEvent, interviews: T[]): T | null {
  const text = plain(`${event.title}\n${event.location}\n${event.description}`);
  const named = (s: string) => s.trim().length >= 2 && text.includes(plain(s.trim()));
  return interviews.find((i) => named(i.company)) ?? interviews.find((i) => named(i.role)) ?? null;
}

// ── Reading the calendar ─────────────────────────────────────────────

/** A calendar read is reused this long (meetings start often in a row). */
const CACHE_MS = 2 * 60_000;
/** Longest a meeting start waits for the calendar. */
const START_WAIT_MS = 3000;

let cache: { url: string; at: number; text: string } | null = null;

/** The calendar's iCal text (cached a little). Throws with a readable message. */
export async function readCalendar(url: string, fresh = false): Promise<string> {
  if (!fresh && cache && cache.url === url && Date.now() - cache.at < CACHE_MS) return cache.text;
  const { invoke } = await import("@tauri-apps/api/core");
  const text = await invoke<string>("fetch_calendar", { url });
  cache = { url, at: Date.now(), text };
  return text;
}

/**
 * The saved calendar link: from the loaded settings, else from the settings
 * file (a small window, such as the call prompt, doesn't load them all).
 */
async function savedCalendarUrl(): Promise<string> {
  const { useConfigStore } = await import("../stores/configStore");
  const loaded = useConfigStore.getState().calendarUrl?.trim();
  if (loaded) return loaded;
  try {
    const { load } = await import("@tauri-apps/plugin-store");
    const store = await load("config.json", { autoSave: false, defaults: {} });
    return ((await store.get<string>("calendarUrl")) ?? "").trim();
  } catch {
    return "";
  }
}

/** The calendar event on now, from the saved link: null without a link, an event, or an answer in time. */
export async function calendarEventNow(now = new Date()): Promise<CalendarEvent | null> {
  const url = await savedCalendarUrl();
  if (!url) return null;
  try {
    const text = await Promise.race([
      readCalendar(url),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), START_WAIT_MS)),
    ]);
    return eventNow(parseIcs(text, new Date(now.getTime() - DAY_MS), new Date(now.getTime() + DAY_MS)), now);
  } catch {
    return null;
  }
}
