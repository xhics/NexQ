// The answers already shown in this meeting, sent with a live answer's
// request: the AI sees which projects and figures it already told, and tells
// another one for a new question instead of the same example every time.

import { splitNotes } from "./answerNotes";
import type { AIResponse } from "./types";

/** How many earlier answers are sent (the newest). */
export const EARLIER_ANSWERS_MAX = 8;
/** How much of each is sent: enough to name its project and figures (an answer is ~110 words). */
export const EARLIER_ANSWER_CHARS = 700;
/** Shorter than this, it isn't an answer ("∅", a word left by a stop). */
const MIN_CHARS = 20;

/** The modes whose answers are said in the interview. */
const LIVE_MODES = new Set(["Assist", "WhatToSay"]);

/** `content` as one plain line: no keywords line, redo mark, bullets or markdown; its notes (project, figures) after it. */
function plain(content: string): string {
  const { answer, notes } = splitNotes(content);
  const text = answer
    .split("\n")
    .filter((line) => !line.trim().startsWith("⚡"))
    .join(" ")
    .replace(/↻/gu, " ")
    .replace(/(^|\s)(?:[-+*•]|\d+[.)])\s+/gu, "$1")
    .replace(/[*_`#>]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return notes.length && text ? `${text} (notes: ${notes.join("; ")})` : text;
}

/** `text` cut at a word near `max` characters. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const at = text.lastIndexOf(" ", max);
  return `${text.slice(0, at > max / 2 ? at : max)}…`;
}

/**
 * The starts of the answers in `history` (newest first, as the stream store
 * keeps them), one "- " line each, for the request: empty when there are none.
 */
export function earlierAnswersText(history: readonly Pick<AIResponse, "content" | "mode">[]): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const response of history) {
    if (lines.length >= EARLIER_ANSWERS_MAX) break;
    if (!LIVE_MODES.has(response.mode)) continue;
    const text = plain(response.content);
    if (text.length < MIN_CHARS) continue;
    // A continuation keeps the answer it went on from: the same start once.
    const key = text.slice(0, 60).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`- ${cut(text, EARLIER_ANSWER_CHARS)}`);
  }
  return lines.join("\n");
}
