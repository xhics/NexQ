// Auto-Answer on a provider's own turn detection (Cartesia, Deepgram Flux),
// and the rules for which automatic answer may be stopped:
// - an answer you asked for (a click or a shortcut) stops a running automatic one;
// - an automatic answer never stops yours;
// - an automatic answer to an incomplete question gives way to the
//   complete one.
// Stopped automatic answers aren't kept. Logs carry counts and timings only.

import { cancelGeneration } from "./ipc";
import { logToFile } from "./logger";
import { lastUserAction, runUserAction } from "./userAction";
import type { TurnSignal } from "./types";
import { useQuestionStore, type AutoAnswerRef } from "../stores/questionStore";
import { useStreamStore } from "../stores/streamStore";

/** Longest wait for a stopped answer to let go before the next one starts. */
export const RELEASE_WAIT_MS = 2000;

/** What the backend says when another answer is already running. */
export const REFUSED = "Generation already in progress";

/** The same words, whatever the punctuation or case ("…first" and "…first?"). */
export function sameQuestion(a: string | null | undefined, b: string | null | undefined): boolean {
  const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return a != null && b != null && words(a) === words(b);
}

/**
 * Words that acknowledge without asking anything new: "oui", "d'accord",
 * "ok", "très bien"... said while you answer, or glued to the question by a
 * transcriber that writes no punctuation ("parle-moi d'un échec oui").
 */
const BACKCHANNEL = new Set([
  "oui", "ouais", "ok", "okay", "d'accord", "daccord", "voilà", "voila", "hein", "bon", "bien",
  "très", "tres", "super", "parfait", "génial", "top", "merci", "exactement", "effectivement", "absolument",
  "entendu", "ah", "oh", "euh", "hum", "hmm", "mh", "mhm", "mm", "ben", "bah", "alors", "et", "donc", "c'est", "ça",
  "ca", "vas-y", "allez-y", "allez", "vas", "y", "je", "vois", "comprends", "intéressant", "interessant", "note",
  "yes", "yeah", "yep", "right", "sure", "great", "good", "fine", "cool", "nice", "perfect", "thanks", "uh", "um",
  "i", "see",
]);

const answerWords = (text: string) =>
  text.toLowerCase().replace(/’/g, "'").replace(/[^\p{L}\p{N}'-]+/gu, " ").split(" ").filter(Boolean);

/** Sounds that only acknowledge, however long: "mmm", "mhmm", "hmmm", "uh-huh". */
const FILLER = /^(?:m+h*m*|h+m+|m+h+m*|u+h+|u+m+|uh-huh|mm-hmm|hum+|euh+|ah+|oh+)$/u;
const acknowledges = (w: string) => BACKCHANNEL.has(w) || FILLER.test(w);

/** Whether `text` only acknowledges ("Oui, d'accord, très bien", "Mhmm."), asking nothing. */
export function isBackchannel(text: string): boolean {
  const words = answerWords(text);
  return words.length > 0 && words.every(acknowledges);
}

/** The words of `text` without acknowledgements at its start or end. */
function core(text: string): string {
  const words = answerWords(text);
  let start = 0;
  let end = words.length;
  while (start < end && acknowledges(words[start])) start++;
  while (end > start && acknowledges(words[end - 1])) end--;
  return words.slice(start, end).join(" ");
}

/**
 * Whether `next` is still the question `prev` was, once acknowledgements
 * around it are left out: an answer on screen isn't redone because "oui" or
 * "d'accord" was glued to the question ("parle-moi d'un échec oui"). A word
 * that changes what is asked ("…do first?") still makes another question.
 */
export function samePoint(prev: string | null | undefined, next: string | null | undefined): boolean {
  if (prev == null || next == null) return false;
  if (sameQuestion(prev, next)) return true;
  const before = core(prev);
  return before !== "" && before === core(next);
}

export type TurnStep =
  /** Answer `question` now; first stop the line's early answer when `replaces`. */
  | { kind: "answer"; question: string; early: boolean; replaces: boolean }
  /** The early answer was right: it stands. */
  | { kind: "confirm" }
  /**
   * The turn ended on no question by the rules: the AI judges what they
   * said (nothing new, more to add, or something else to answer).
   */
  | { kind: "judge" }
  | { kind: "none" };

/**
 * What Auto-Answer does with a line from the other party that carries a turn
 * signal. `question` is the line's newest sentence when it looks like a
 * question, else null; `current` is the newest automatic answer.
 */
/** Words a question needs before it is answered on "probably done", closed with a question mark. */
export const EARLY_MIN_WORDS = 6;
/** The same, without a question mark: the transcriber often leaves it out. */
export const EARLY_MIN_WORDS_UNMARKED = 9;

/**
 * Whether `question` looks asked in full: answered on "probably done", a
 * question cut short ("Raconte-moi une décision") would be answered on its
 * start, and the answer often misses where it was going.
 */
export function looksComplete(question: string): boolean {
  const words = question.split(/\s+/u).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return /[?？]\s*$/u.test(question) ? words >= EARLY_MIN_WORDS : words >= EARLY_MIN_WORDS_UNMARKED;
}

export function decideTurnStep(
  turn: TurnSignal,
  segmentId: string,
  question: string | null,
  current: AutoAnswerRef | null,
): TurnStep {
  // Only an early answer for this line can turn out to be premature.
  const early = current && current.early && current.segmentId === segmentId ? current : null;
  switch (turn) {
    case "eager_end":
      if (!question || samePoint(early?.question, question)) return { kind: "none" };
      // Cut short, it waits for "done": answered on its start, the answer would miss it.
      if (!looksComplete(question)) return { kind: "none" };
      return { kind: "answer", question, early: true, replaces: !!early };
    case "resumed":
      // The early answer goes on: what they add is answered from it at the end.
      return { kind: "none" };
    case "end":
      if (early) {
        if (samePoint(early.question, question)) return { kind: "confirm" };
        return question
          ? { kind: "answer", question, early: false, replaces: true }
          : { kind: "judge" };
      }
      if (!question) return { kind: "judge" };
      // A repeated "done" for a question already answered.
      if (current?.segmentId === segmentId && samePoint(current.question, question)) return { kind: "none" };
      return { kind: "answer", question, early: false, replaces: false };
  }
}

/** Whether an answer (any) is being sent or streamed in this window. */
export function answerRunning(): boolean {
  const stream = useStreamStore.getState();
  return stream.isStreaming || stream.phase === "sending";
}

/**
 * Stops `ref` if it's still running, without keeping it. Resolves once it has
 * let go, at most RELEASE_WAIT_MS later, so the next answer isn't refused.
 */
export async function stopAutoAnswer(ref: AutoAnswerRef): Promise<void> {
  const stream = useStreamStore.getState();
  if (!stream.isRunning(ref.requestId)) return;
  stream.discardRequest(ref.requestId);
  await cancelGeneration(ref.requestId).catch(() => {});
  // Stopped while still sending: no end event will settle the progress.
  useStreamStore.getState().clearPending(ref.requestId);
  await Promise.race([ref.done, new Promise((resolve) => setTimeout(resolve, RELEASE_WAIT_MS))]);
}

/**
 * Stops `ref` if it's still running but keeps what it wrote on screen, so
 * the next answer goes on from it: the question grew, it wasn't wrong.
 * Resolves once it has let go, at most RELEASE_WAIT_MS later.
 */
export async function haltAutoAnswer(ref: AutoAnswerRef): Promise<void> {
  if (!useStreamStore.getState().isRunning(ref.requestId)) return;
  await cancelGeneration(ref.requestId).catch(() => {});
  useStreamStore.getState().clearPending(ref.requestId);
  await Promise.race([ref.done, new Promise((resolve) => setTimeout(resolve, RELEASE_WAIT_MS))]);
}

/**
 * The question grew after `ref` started: it stops but stays on screen, and
 * the answer to the whole question goes on from it (or starts over, if it
 * misread the question).
 */
export async function keepToContinue(ref: AutoAnswerRef): Promise<void> {
  useQuestionStore.getState().setAutoAnswer({ ...ref, draft: true, startedAt: Date.now(), grows: (ref.grows ?? 0) + 1 });
  logAutoAnswer("grown");
  await haltAutoAnswer(ref);
}

/** Whether the newest automatic answer is still being sent or streamed. */
export function autoAnswerRunning(): boolean {
  const ref = useQuestionStore.getState().autoAnswer;
  return !!ref && useStreamStore.getState().isRunning(ref.requestId);
}

/** The same, for a component: an automatic answer doesn't lock your actions. */
export function useAutoAnswerRunning(): boolean {
  const requestId = useQuestionStore((s) => s.autoAnswer?.requestId);
  return useStreamStore((s) => requestId !== undefined && s.isRunning(requestId));
}

/** Before an answer you asked for: stop a running automatic one. */
export async function makeWayForYou(): Promise<void> {
  const store = useQuestionStore.getState();
  const ref = store.autoAnswer;
  if (!ref || !useStreamStore.getState().isRunning(ref.requestId)) return;
  store.setAutoAnswer(null);
  // Its answer is dropped, so the question goes back to a card to click.
  store.holdBack(ref.segmentId, ref.question);
  logAutoAnswer("stoppedForYou");
  await stopAutoAnswer(ref);
}

/**
 * An answer you asked for (a click or a shortcut). A running automatic answer
 * stops for it; an answer you asked for earlier doesn't, so this one is refused.
 * Settles with your answer, without holding up the Auto-Answer steps meanwhile.
 */
export function runYourAction(mode: string, question?: string): Promise<void> {
  let answer: Promise<void> = Promise.resolve();
  return inTurn(async () => {
    if (autoAnswerRunning()) await makeWayForYou();
    logAutoAnswer("yours", mode);
    answer = runUserAction(mode, question);
  }).then(() => answer);
}

/** Asks again what the last action asked (the same question), or Assist. */
export function retryLastAnswer(): Promise<void> {
  const last = lastUserAction();
  return runYourAction(last?.mode ?? "Assist", last?.question);
}

// Decisions run one at a time, so one never starts while another's stop is
// still letting go. With nothing queued, a step runs at once.
let queued: Promise<unknown> | null = null;

/** Runs `task` once the previous Auto-Answer step has finished (now, if none is running). */
export function inTurn<T>(task: () => T | Promise<T>): Promise<T> {
  let result: Promise<T>;
  if (queued) {
    result = queued.then(task, task);
  } else {
    try {
      result = Promise.resolve(task());
    } catch (err) {
      result = Promise.reject(err);
    }
  }
  const settled = result.then(() => {}, () => {});
  queued = settled;
  void settled.then(() => {
    if (queued === settled) queued = null;
  });
  return result;
}

const counts = { early: 0, kept: 0, withdrawn: 0, answered: 0, held: 0, stoppedForYou: 0, drafted: 0, continued: 0, grown: 0, redone: 0, unsure: 0, notAsked: 0, followOn: 0, alreadyAnswered: 0, waitedForYou: 0, yours: 0 };
type AutoAnswerEvent = keyof typeof counts;

/** One log line per event, with running totals; never any transcript text. */
export function logAutoAnswer(event: AutoAnswerEvent, detail?: string): void {
  counts[event] += 1;
  const totals = Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ");
  logToFile("info", "auto-answer", `${event}${detail ? ` (${detail})` : ""}; totals: ${totals}`);
}
