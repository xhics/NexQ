import { describe, expect, it } from "vitest";
import { eventNow, interviewForEvent, LEAD_MS, parseIcs, parseIcsDate } from "./calendar";

const ics = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR"].join("\r\n");
const vevent = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");

const from = new Date("2026-11-01T00:00:00Z");
const to = new Date("2026-11-30T00:00:00Z");

describe("calendar: the meeting on now, from the iCal link", () => {
  it("reads UTC and zoned times, folded lines and escaped text", () => {
    const text = ics(
      vevent(
        "DTSTART:20261111T140000Z",
        "DTEND:20261111T150000Z",
        "SUMMARY:Entrevue SOQUIJ \\, architecte d'entre",
        " prise",
        "DESCRIPTION:Ligne 1\\nLigne 2",
      ),
      vevent("DTSTART;TZID=America/Toronto:20261112T090000", "DURATION:PT45M", "SUMMARY:Toronto"),
    );
    const [a, b] = parseIcs(text, from, to);
    expect(a.title).toBe("Entrevue SOQUIJ , architecte d'entreprise");
    expect(a.description).toBe("Ligne 1\nLigne 2");
    expect(a.start.toISOString()).toBe("2026-11-11T14:00:00.000Z");
    // 9:00 in Toronto in November (EST, UTC-5) is 14:00 UTC; 45 minutes long.
    expect(b.start.toISOString()).toBe("2026-11-12T14:00:00.000Z");
    expect(b.end.getTime() - b.start.getTime()).toBe(45 * 60_000);
  });

  it("leaves out all-day and cancelled events", () => {
    const text = ics(
      vevent("DTSTART;VALUE=DATE:20261111", "SUMMARY:Congé"),
      vevent("DTSTART:20261111T140000Z", "DTEND:20261111T150000Z", "STATUS:CANCELLED", "SUMMARY:Annulé"),
    );
    expect(parseIcs(text, from, to)).toEqual([]);
  });

  it("expands a weekly repeat on its days, without the excluded dates", () => {
    const text = ics(
      vevent(
        "DTSTART:20261102T150000Z",
        "DTEND:20261102T153000Z",
        "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6",
        "EXDATE:20261104T150000Z",
        "SUMMARY:Point d'équipe",
      ),
    );
    const days = parseIcs(text, from, to).map((e) => e.start.toISOString().slice(0, 10));
    expect(days).toEqual(["2026-11-02", "2026-11-09", "2026-11-11", "2026-11-16", "2026-11-18"]);
  });

  it("picks the event on now, or the one starting within minutes", () => {
    const events = parseIcs(
      ics(
        vevent("DTSTART:20261111T130000Z", "DTEND:20261111T170000Z", "SUMMARY:Bloc de travail"),
        vevent("DTSTART:20261111T140500Z", "DTEND:20261111T150000Z", "SUMMARY:Entrevue SOQUIJ"),
      ),
      from,
      to,
    );
    expect(eventNow(events, new Date("2026-11-11T14:00:00Z"))?.title).toBe("Entrevue SOQUIJ");
    expect(eventNow(events, new Date("2026-11-11T16:00:00Z"))?.title).toBe("Bloc de travail");
    expect(eventNow(events, new Date(new Date("2026-11-11T13:00:00Z").getTime() - LEAD_MS - 1))).toBeNull();
  });

  it("finds the interview an event names, by company first", () => {
    const [event] = parseIcs(ics(vevent("DTSTART:20261111T140000Z", "SUMMARY:Entrevue Société québécoise d'information juridique")), from, to);
    const interviews = [
      { id: "a", company: "Desjardins", role: "Architecte" },
      { id: "b", company: "Societe quebecoise d'information juridique", role: "Architecte d'entreprise" },
    ];
    expect(interviewForEvent(event, interviews)?.id).toBe("b");
    expect(interviewForEvent(event, [{ id: "c", company: "", role: "" }])).toBeNull();
  });

  it("reads only full date-times", () => {
    expect(parseIcsDate("20261111")).toBeNull();
    expect(parseIcsDate("not a date")).toBeNull();
  });
});
