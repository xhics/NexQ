import { useEffect, useMemo, useRef, type RefObject } from "react";
import { OTHER_PARTY_QUIET_MS, otherPartyQuiet, youQuiet } from "../lib/otherPartySpeech";
import { plainWordList, readPosition, spokenWordsSinceAnswer, wordsSaidSinceAnswer } from "./useSaidSinceAnswer";

/**
 * How long the text stays still before it moves on its own: from when it
 * shows, and from the other party's last word, whichever comes later.
 */
export const READING_START_DELAY_MS = 8000;
/** After your own scroll, the text stays where you put it this long. */
const MANUAL_HOLD_MS = 5000;
/** How fast the text catches up with what you have said (px/s, at least): a glide, not a jump. */
const FOLLOW_MIN_SPEED = 40;
/**
 * Where the word you are at sits in the box (share of its height): about
 * the middle, so the line you are reading and the one before it stay in
 * view above it, and what is left to say below.
 */
const READ_LINE = 0.45;
/** Part of your words counted as read: "euh", repeats and asides don't run it ahead of you. */
const SPOKEN_SHARE = 0.85;
/**
 * The yellow marks never move the text further than this many times the
 * words you have said (plus a few): a sentence taken for said by mistake
 * further down doesn't throw the text past what you are reading.
 */
const SAID_AHEAD_SHARE = 1.3;
const SAID_AHEAD_WORDS = 8;

/** Handlers to put on the scrolled element. */
export interface ReadingScrollHandlers {
  onWheel: () => void;
  onTouchMove: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export interface ReadingScrollSignals {
  /** The other party has finished talking. */
  otherQuiet: () => boolean;
  /** You aren't speaking (reading the answer out). */
  youQuiet: () => boolean;
  /** How many words you have said since the answer showed. */
  wordsSaid?: () => number;
  /**
   * The words you have said since the answer showed, plain, in order: the
   * text follows where they are in it (not how many there are).
   */
  spokenWords?: () => readonly string[];
}

const LIVE_SIGNALS: ReadingScrollSignals = {
  otherQuiet: () => otherPartyQuiet(),
  youQuiet: () => youQuiet(),
  wordsSaid: () => wordsSaidSinceAnswer(),
  spokenWords: () => spokenWordsSinceAnswer(),
};

/** A word of the box's text, where it is, and plain. */
type BoxWord = { node: Text; at: number; len: number; plain: string };

/** The box's words in reading order (buttons left out), each with its plain form. */
function boxWords(el: HTMLElement): BoxWord[] {
  if (typeof document === "undefined" || !document.createTreeWalker) return [];
  const out: BoxWord[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest("[aria-label='Keywords'], button")) continue;
    const re = /[\p{L}\p{N}][^\s]*/gu;
    for (let m = re.exec(node.data); m; m = re.exec(node.data)) {
      // "l’usage" reads as "usage", "(API" as "api".
      const plain = plainWordList(m[0]).pop() ?? "";
      out.push({ node, at: m.index, len: m[0].length, plain });
    }
  }
  return out;
}

/**
 * Where to scroll to keep up with what you have said: the end of the last
 * part marked `data-said` (yellow), near the top, so what is left to say is
 * in view. 0 when nothing is said yet.
 */
function saidTarget(el: HTMLElement): number {
  const said = el.querySelectorAll("[data-said]");
  const last = said[said.length - 1] as HTMLElement | undefined;
  if (!last?.getBoundingClientRect) return 0;
  const bottom = last.getBoundingClientRect().bottom - el.getBoundingClientRect().top + el.scrollTop;
  // The last part said stays in view, at about the middle of the box.
  return Math.max(0, bottom - el.clientHeight * (1 - READ_LINE));
}

/**
 * Where to scroll so the `n`th word of the text in the box sits READ_LINE
 * down it: you have said that many words, so what is past them comes into
 * view, whatever your words were. The keywords line isn't counted (it isn't
 * read out). 0 when nothing is said, or the page can't measure text.
 */
function spokenTarget(el: HTMLElement, n: number): number {
  if (n <= 0 || typeof document === "undefined" || !document.createTreeWalker || !document.createRange) return 0;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let count = 0;
  let lastNode: Text | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest("[aria-label='Keywords'], button")) continue;
    const text = node.data;
    const re = /[\p{L}\p{N}][^\s]*/gu;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      count++;
      if (count >= n) return wordTop(el, node, m.index, m[0].length);
    }
    if (text.trim()) lastNode = node;
  }
  // Past the last word: the whole text is said.
  return lastNode ? Number.MAX_SAFE_INTEGER : 0;
}

function wordTop(el: HTMLElement, node: Text, at: number, len: number): number {
  const range = document.createRange();
  range.setStart(node, at);
  range.setEnd(node, at + len);
  if (typeof range.getBoundingClientRect !== "function") return 0;
  const top = range.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
  return Math.max(0, top - el.clientHeight * READ_LINE);
}

/**
 * Scrolls an answer like a teleprompter that waits for you:
 * - While you speak, it moves on only past what you have said: the parts
 *   that turned yellow, or as many words of the box's text as you have
 *   said (in your own words too), never ahead of you.
 * - Otherwise it moves on its own at `speed` px/s once the text has been on
 *   screen READING_START_DELAY_MS and the other party has been quiet that
 *   long, and holds still again if they speak.
 * Hovering holds the pace still (not the following); scrolling yourself takes over for a moment. A new
 * answer (`key` changes, or the text gets shorter) starts again from the top.
 */
export function useReadingScroll(
  ref: RefObject<HTMLElement | null>,
  content: string,
  key: string | null,
  speed: number,
  signals: ReadingScrollSignals = LIVE_SIGNALS,
): ReadingScrollHandlers {
  const state = useRef({
    pos: 0, startAt: Infinity, holdUntil: 0, hovered: false, lastLen: 0, key: null as string | null,
    // The spoken target, measured again only when your words or the text change.
    spoken: { n: -1, height: -1, target: 0, cap: 0 },
    // Where you are in the text, found again when your words or the text change.
    read: { spoken: null as readonly string[] | null, height: -1, target: 0 },
  });
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const signalsRef = useRef(signals);
  signalsRef.current = signals;

  // A new answer: back to the top. The wait starts when its text shows.
  useEffect(() => {
    const s = state.current;
    if (key !== s.key || content.length < s.lastLen) {
      s.key = key;
      s.pos = 0;
      s.startAt = Infinity;
      s.spoken = { n: -1, height: -1, target: 0, cap: 0 };
      s.read = { spoken: null, height: -1, target: 0 };
      if (ref.current) ref.current.scrollTop = 0;
    }
    if (content && s.startAt === Infinity) s.startAt = performance.now() + READING_START_DELAY_MS;
    s.lastLen = content.length;
  }, [content, key, ref]);

  useEffect(() => {
    const s = state.current;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100) / 1000;
      last = now;
      const el = ref.current;
      if (el) {
        const max = el.scrollHeight - el.clientHeight;
        const { otherQuiet, youQuiet: youSilent } = signalsRef.current;
        if (!otherQuiet() && s.startAt !== Infinity) {
          // They are still talking: the wait runs from their last word.
          s.startAt = Math.max(s.startAt, now + READING_START_DELAY_MS - OTHER_PARTY_QUIET_MS);
        }
        const spoken = signalsRef.current.spokenWords?.();
        let words = signalsRef.current.wordsSaid?.() ?? 0;
        let follow: number;
        if (spoken) {
          // Where you are in the text, from the words you said found in it in order.
          words = spoken.length;
          if (spoken !== s.read.spoken || el.scrollHeight !== s.read.height) {
            const box = boxWords(el);
            const at = spoken.length ? readPosition(box.map((w) => w.plain), spoken) : -1;
            const word = at >= 0 ? box[at] : undefined;
            s.read = { spoken, height: el.scrollHeight, target: word ? wordTop(el, word.node, word.at, word.len) : 0 };
          }
          follow = Math.min(max, s.read.target);
        } else {
          const n = Math.floor(words * SPOKEN_SHARE);
          if (n !== s.spoken.n || el.scrollHeight !== s.spoken.height) {
            const capAt = words > 0 ? Math.ceil(words * SAID_AHEAD_SHARE) + SAID_AHEAD_WORDS : 0;
            s.spoken = { n, height: el.scrollHeight, target: spokenTarget(el, n), cap: capAt ? spokenTarget(el, capAt) : 0 };
          }
          // No words of yours counted (or no text to measure): the yellow marks alone.
          const said = s.spoken.cap > 0 ? Math.min(saidTarget(el), s.spoken.cap) : saidTarget(el);
          follow = Math.min(max, Math.max(said, s.spoken.target));
        }
        if (now < s.holdUntil) {
          s.pos = el.scrollTop;
        } else if (follow > s.pos + 1) {
          // You said it: move on past it.
          s.pos = Math.min(follow, s.pos + Math.max(FOLLOW_MIN_SPEED, speedRef.current * 2) * dt);
          el.scrollTop = s.pos;
        } else if (s.hovered) {
          // The mouse on the box holds the pace still, not the following.
          s.pos = el.scrollTop;
        } else if (!spoken && words === 0 && now >= s.startAt && youSilent() && s.pos < max) {
          // Its own pace only where your reading isn't followed. Where it is
          // (a live answer), the text moves only as you read it out: never
          // while the other party is still talking or before you start.
          s.pos = Math.min(max, s.pos + speedRef.current * dt);
          el.scrollTop = s.pos;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ref]);

  return useMemo(() => {
    const s = state.current;
    const takeOver = () => { s.holdUntil = performance.now() + MANUAL_HOLD_MS; };
    return {
      onWheel: takeOver,
      onTouchMove: takeOver,
      onMouseEnter: () => { s.hovered = true; },
      onMouseLeave: () => { s.hovered = false; },
    };
  }, []);
}
