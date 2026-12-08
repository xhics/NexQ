import { useEffect, useState } from "react";
import { useStreamStore } from "../stores/streamStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import { contentWords } from "../stores/storyStore";

// Your lines are labelled "User" (the "You" party).
const isYou = (speaker: string) => speaker === "User";

/**
 * A line of yours as shown, interim words included: a transcriber that
 * finalizes by turn (Flux) gives the final text only once you stop, which
 * would hold the marks back for as long as you read.
 */
const shown = (s: { text: string; pending_text?: string }) => s.pending_text?.trim() || s.text;

/** How many words you have said since the current answer started. */
let spokenCount = 0;
/** Those words, plain (lower case, no accents), in the order you said them. */
let spokenList: readonly string[] = [];

/** The words you have said since the answer on screen started, plain, in order. */
export function spokenWordsSinceAnswer(): readonly string[] {
  return spokenList;
}

/** `text`'s words, plain: lower case, no accents, split at anything not a letter or digit ("l'usage" gives "l", "usage"). */
export function plainWordList(text: string): string[] {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Words that tell where you are: "de", "la", "et" are everywhere, "gouvernance" or "17" isn't. */
const telling = (w: string) => w.length >= 4 || /\d/u.test(w);
/** The same word, with another ending too ("standard", "standards"; "mesure", "mesurer"). */
const sameWord = (a: string | undefined, b: string) => a !== undefined && (a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5)));

/** How far ahead of where you are the next word you say is looked for. */
const READ_WINDOW = 14;
/** A match further ahead than this is a jump: the word you say next must follow it too. */
const READ_JUMP = 5;
/** After this many of your words found nowhere near, look further ahead (you skipped a part). */
const READ_LOST = 4;
const READ_FAR = 60;

/**
 * Where you are in `answer` (its words, plain), from the words you said
 * (`spoken`, plain, in order): the index of the last answer word you said,
 * -1 before the first. Each word you say is looked for a little ahead of
 * where you are, so "euh", repeats ("je, je recadre") and words of your own
 * don't move you on; a word further ahead counts only if the next one you
 * say follows it too, so a word that comes back later in the text doesn't
 * throw you ahead.
 */
export function readPosition(answer: readonly string[], spoken: readonly string[]): number {
  const said = spoken.filter(telling);
  let pos = -1;
  let lost = 0;
  // A jump holds when the word you say next comes right after it, or the
  // one you said before comes right before it: two words in a row agree.
  const follows = (j: number, next: string | undefined) =>
    next !== undefined && answer.slice(j + 1, j + 2 + READ_JUMP).some((w) => sameWord(w, next));
  const precedes = (j: number, prev: string | undefined) =>
    prev !== undefined && answer.slice(Math.max(pos + 1, j - 1 - READ_JUMP), j).some((w) => sameWord(w, prev));
  for (let i = 0; i < said.length; i++) {
    const w = said[i];
    let found = -1;
    const end = Math.min(answer.length, pos + 1 + (lost >= READ_LOST ? READ_FAR : READ_WINDOW));
    for (let j = pos + 1; j < end; j++) {
      if (!sameWord(answer[j], w)) continue;
      if (j - pos > READ_JUMP && !follows(j, said[i + 1]) && !precedes(j, said[i - 1])) continue;
      found = j;
      break;
    }
    if (found >= 0) {
      pos = found;
      lost = 0;
    } else {
      lost++;
    }
  }
  return pos;
}

/** How many words (any, not only content words) you have said since the answer on screen started. */
export function wordsSaidSinceAnswer(): number {
  return spokenCount;
}

/**
 * The words you have said since the current answer started, so the parts of
 * it you already covered can be struck out. Empty between answers.
 */
export function useSaidSinceAnswer(): Set<string> {
  const [said, setSaid] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let request = useStreamStore.getState().answerSince;
    // Your lines when the answer started, and how much of each was said by then.
    let before = new Map<string, number>();
    const snapshot = () => {
      before = new Map(useTranscriptStore.getState().segments.filter((s) => isYou(s.speaker)).map((s) => [s.id, shown(s).length]));
    };
    snapshot();
    let lastText = "";

    const update = () => {
      // A continuation keeps answerSince: what you said of its start stays marked.
      const started = useStreamStore.getState().answerSince;
      if (started !== request) {
        request = started;
        snapshot();
      }
      const text = useTranscriptStore
        .getState()
        .segments.filter((s) => isYou(s.speaker))
        .map((s) => shown(s).slice(before.get(s.id) ?? 0))
        .join(" ");
      if (text === lastText) return;
      lastText = text;
      spokenCount = text.split(/\s+/u).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
      spokenList = plainWordList(text);
      setSaid(contentWords(text));
    };
    const a = useStreamStore.subscribe(update);
    const b = useTranscriptStore.subscribe(update);
    return () => { a(); b(); };
  }, []);

  return said;
}

/** Words this long are the same word when they start alike ("déploiement", "déployer" no; "résilience", "résiliente" yes). */
const STEM = 6;
const stemsOf = new WeakMap<Set<string>, Set<string>>();

/** The said words' stems, worked out once per set. */
function stems(said: Set<string>): Set<string> {
  let s = stemsOf.get(said);
  if (!s) {
    s = new Set([...said].filter((w) => w.length >= STEM).map((w) => w.slice(0, STEM)));
    stemsOf.set(said, s);
  }
  return s;
}

/** Whether `word` was said: as is, or with another ending (a plural, a mis-heard ending). */
function wasSaid(word: string, said: Set<string>): boolean {
  return said.has(word) || (word.length >= STEM && stems(said).has(word.slice(0, STEM)));
}

/**
 * Whether you have said most of `text`: at least two of its words, and half
 * of them. Words count with another ending too, as the transcriber or your
 * own wording may change it.
 */
export function covered(text: string, said: Set<string>): boolean {
  if (said.size === 0) return false;
  const words = contentWords(text);
  if (words.size === 0) return false;
  let hit = 0;
  for (const w of words) if (wasSaid(w, said)) hit++;
  return words.size === 1 ? hit === 1 : hit >= 2 && hit / words.size >= 0.5;
}

const plainWords = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * `text` cut where you pause: after a comma, a semicolon, a colon or a full
 * stop (not inside a number like 3,5), each piece keeping its punctuation and
 * the space after it.
 */
export function clauses(text: string): string[] {
  return text.match(/[^]+?(?:[.,;:!?…]+(?=\s|$)\s*|$)/gu) ?? [text];
}

/**
 * What of `answer` (markdown) you have said, read in order: the pieces (up to
 * a comma) up to the last one you said, those you said in your own words included.
 * Returns whether a piece of the answer is in it.
 */
export function saidInOrder(answer: string, said: Set<string>): (piece: string) => boolean {
  if (said.size === 0) return () => false;
  const plain = answer
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+/gmu, "")
    .replace(/[*_`#>]/gu, "");
  const units = plain.split("\n").flatMap((line) => (line.trim() ? clauses(line) : []));
  let last = -1;
  units.forEach((u, i) => { if (covered(u, said)) last = i; });
  const before = last < 0 ? "" : plainWords(units.slice(0, last + 1).join(" "));
  return (piece) => {
    if (covered(piece, said)) return true;
    const words = plainWords(piece);
    return words.length >= 2 && before.includes(words);
  };
}
