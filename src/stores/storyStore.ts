// Prepared answers: STAR stories written from the CV before an interview and
// reviewed by the user. When a question matches one, its answer shows at once,
// before the AI has written anything.

import { create } from "zustand";
import type { Store } from "@tauri-apps/plugin-store";

export interface StarStory {
  id: string;
  title: string;
  /** Questions this story answers, as an interviewer would ask them. */
  questions: string[];
  /** Keywords or figures to glance at. */
  keywords: string[];
  /** The story, as the user would tell it. */
  answer: string;
  /** The answer as the AI first wrote it: your edits to it teach NexQ your style. */
  original?: string;
  /** The interview (job) it was prepared for; none: it fits every interview. */
  interviewId?: string;
}

/**
 * One interview: the job applied for. Each has its own prepared answers; the
 * CV, the other documents, your style and your instructions are shared.
 */
export interface Interview {
  id: string;
  company: string;
  role: string;
  /** The job offer, pasted: every answer is aimed at it. */
  offer: string;
  createdAt: number;
}

/** "Company — role", or what there is of it. */
export function interviewName(i: Interview): string {
  return [i.company.trim(), i.role.trim()].filter(Boolean).join(" — ") || "Untitled interview";
}

/** The stories for `interviewId`: its own, and those prepared for every interview. */
export function storiesFor(stories: StarStory[], interviewId: string | null): StarStory[] {
  return stories.filter((s) => !s.interviewId || s.interviewId === interviewId);
}

const KEY = "stories";
const INTERVIEWS_KEY = "interviews";
const ACTIVE_KEY = "activeInterview";

/**
 * Each profile keeps its interviews and prepared answers in its own file:
 * "stories.json" for the first (default) profile, "stories-<id>.json" else.
 */
export function storiesFile(profileId: string): string {
  return profileId === "default" ? "stories.json" : `stories-${profileId}.json`;
}

let profileId = "default";
let storeInstance: Store | null = null;
let storeFile = "";
/** Stop following the other window's edits to the previous profile's file. */
let unlisten: Array<() => void> = [];

async function getStore(): Promise<Store> {
  const file = storiesFile(profileId);
  if (!storeInstance || storeFile !== file) {
    const { load } = await import("@tauri-apps/plugin-store");
    storeInstance = await load(file, { autoSave: true, defaults: {} });
    storeFile = file;
  }
  return storeInstance;
}

/** The stories in the model's reply: a JSON array, possibly fenced or with text around it. */
export function parseStories(text: string): StarStory[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) throw new Error("The AI's reply holds no list of stories");
  const raw: unknown = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(raw)) throw new Error("The AI's reply holds no list of stories");
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      id: crypto.randomUUID(),
      title: String(r.title ?? "").trim(),
      questions: strings(r.questions),
      keywords: strings(r.keywords),
      answer: String(r.answer ?? "").trim(),
      original: String(r.answer ?? "").trim(),
    }))
    .filter((s) => s.title && s.answer);
}

// ── Matching ─────────────────────────────────────────────────────────

const STOPWORDS = new Set(
  (
    "le la les l un une des du de d et ou mais donc or ni car a à au aux en dans par pour sur sous avec sans ce cet cette ces " +
    "je j tu te t il elle on nous vous ils elles me m moi toi se s y que qu qui quoi dont où est es sont été être avoir as ai " +
    "avez avons ont eu fait faire fais faites ton ta tes votre vos mon ma mes son sa ses leur leurs ne n pas plus très bien " +
    "comment pourquoi quand quel quelle quels quelles est-ce qu'est-ce peux peut pouvez pourrais pourriez parle parlez raconte " +
    "racontez décris décrivez explique expliquez dis dites moi donne donnez exemple fois situation déjà alors oui ok " +
    "the a an and or but of to in on for with you your yours me my i is are was were be been do did does can could would " +
    "tell describe explain about what how why when where which who time example"
  ).split(" "),
);

/** Content words, lowercased, without accents or plural endings. */
export function contentWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/’/g, "'")
    .split(/[^\p{L}\p{N}'-]+/u)
    .flatMap((w) => w.split("'"))
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .map((w) => w.normalize("NFD").replace(/\p{M}/gu, "").replace(/(?:s|x)$/u, ""));
  return new Set(words);
}

/** Share of the smaller set's words the two have in common. */
function overlap(a: Set<string>, b: Set<string>): { score: number; shared: number } {
  if (!a.size || !b.size) return { score: 0, shared: 0 };
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return { score: shared / Math.min(a.size, b.size), shared };
}

/** At least this share of words in common, and at least two words. */
export const MATCH_SCORE = 0.5;

/** The prepared story that answers `question`, if one clearly does. */
export function matchStory(question: string, stories: StarStory[]): StarStory | null {
  const asked = contentWords(question);
  if (asked.size < 2) return null;
  let best: { story: StarStory; score: number } | null = null;
  for (const story of stories) {
    for (const text of [story.title, ...story.questions]) {
      const { score, shared } = overlap(asked, contentWords(text));
      if (shared >= 2 && score >= MATCH_SCORE && (!best || score > best.score)) best = { story, score };
    }
  }
  return best?.story ?? null;
}

// ── Store ────────────────────────────────────────────────────────────

interface StoryState {
  /** Every story, of every interview. */
  stories: StarStory[];
  interviews: Interview[];
  /** The interview the next meeting is for (chosen when it starts). */
  activeInterviewId: string | null;
  loaded: boolean;
  load: () => Promise<void>;
  setStories: (stories: StarStory[]) => void;
  updateStory: (id: string, patch: Partial<StarStory>) => void;
  removeStory: (id: string) => void;
  /** Adds an interview, makes it the active one, and returns it. */
  addInterview: (fields?: Partial<Omit<Interview, "id" | "createdAt">>) => Interview;
  updateInterview: (id: string, patch: Partial<Omit<Interview, "id" | "createdAt">>) => void;
  /** Removes an interview and its own prepared answers. */
  removeInterview: (id: string) => void;
  setActiveInterview: (id: string | null) => void;
  /** Loads another profile's interviews and prepared answers in place of these. */
  switchProfile: (profileId: string) => Promise<void>;
}

function persist(stories: StarStory[]): void {
  getStore().then((s) => s.set(KEY, stories)).catch(() => {});
}

function persistInterviews(interviews: Interview[], active: string | null): void {
  getStore()
    .then(async (s) => {
      await s.set(INTERVIEWS_KEY, interviews);
      await s.set(ACTIVE_KEY, active);
    })
    .catch(() => {});
}

/** The active interview, if any. */
export function activeInterview(state: Pick<StoryState, "interviews" | "activeInterviewId">): Interview | null {
  return state.interviews.find((i) => i.id === state.activeInterviewId) ?? null;
}

/** The stories for the active interview. */
export function activeStories(state: Pick<StoryState, "stories" | "activeInterviewId">): StarStory[] {
  return storiesFor(state.stories, state.activeInterviewId);
}

export const useStoryStore = create<StoryState>((set, get) => ({
  stories: [],
  interviews: [],
  activeInterviewId: null,
  loaded: false,

  load: async () => {
    if (get().loaded) return;
    try {
      const store = await getStore();
      const saved = await store.get<StarStory[]>(KEY);
      const interviews = await store.get<Interview[]>(INTERVIEWS_KEY);
      const active = await store.get<string | null>(ACTIVE_KEY);
      // Stories saved before edits were tracked: their edits count from now on.
      const stories = (Array.isArray(saved) ? saved : []).map((s) => (s.original === undefined ? { ...s, original: s.answer } : s));
      set({ stories, interviews: Array.isArray(interviews) ? interviews : [], activeInterviewId: active ?? null, loaded: true });
      // Edited in the other window: follow it.
      unlisten = [
        await store.onKeyChange<StarStory[]>(KEY, (value) => {
          if (Array.isArray(value)) set({ stories: value });
        }),
        await store.onKeyChange<Interview[]>(INTERVIEWS_KEY, (value) => {
          if (Array.isArray(value)) set({ interviews: value });
        }),
        await store.onKeyChange<string | null>(ACTIVE_KEY, (value) => set({ activeInterviewId: value ?? null })),
      ];
    } catch {
      set({ loaded: true });
    }
  },

  switchProfile: async (id) => {
    if (id === profileId && get().loaded) return;
    for (const stop of unlisten) stop();
    unlisten = [];
    profileId = id;
    set({ stories: [], interviews: [], activeInterviewId: null, loaded: false });
    await get().load();
  },

  setStories: (stories) => {
    set({ stories });
    persist(stories);
  },

  updateStory: (id, patch) => {
    const stories = get().stories.map((s) => (s.id === id ? { ...s, ...patch } : s));
    set({ stories });
    persist(stories);
  },

  removeStory: (id) => {
    const stories = get().stories.filter((s) => s.id !== id);
    set({ stories });
    persist(stories);
  },

  addInterview: (fields = {}) => {
    const interview: Interview = { id: crypto.randomUUID(), company: "", role: "", offer: "", createdAt: Date.now(), ...fields };
    const interviews = [...get().interviews, interview];
    set({ interviews, activeInterviewId: interview.id });
    persistInterviews(interviews, interview.id);
    return interview;
  },

  updateInterview: (id, patch) => {
    const interviews = get().interviews.map((i) => (i.id === id ? { ...i, ...patch } : i));
    set({ interviews });
    persistInterviews(interviews, get().activeInterviewId);
  },

  removeInterview: (id) => {
    const interviews = get().interviews.filter((i) => i.id !== id);
    const stories = get().stories.filter((s) => s.interviewId !== id);
    const active = get().activeInterviewId === id ? interviews[interviews.length - 1]?.id ?? null : get().activeInterviewId;
    set({ interviews, stories, activeInterviewId: active });
    persist(stories);
    persistInterviews(interviews, active);
  },

  setActiveInterview: (id) => {
    set({ activeInterviewId: id });
    persistInterviews(get().interviews, id);
  },
}));

/** Whether a scenario is an interview (built in, or one named so), so a meeting with it uses the chosen interview. */
export function isInterviewScenario(id: string, name = ""): boolean {
  return /interview|entrevue|entretien/iu.test(`${id} ${name}`);
}

/**
 * What the AI is told about the interview a meeting is for: the job applied
 * for, so every answer shows the user fits it. Empty without one.
 */
export function interviewContext(interview: Interview | null): string {
  if (!interview) return "";
  const name = interviewName(interview);
  const offer = interview.offer.trim();
  if (!offer && name === "Untitled interview") return "";
  const lead = `The job applied for in this interview: ${name}. Every answer shows, with concrete examples, that the user fits this job.`;
  return offer ? `${lead}\n\nThe job offer:\n${offer}` : lead;
}

/**
 * The job block that used to sit in the AI's shared instructions becomes the
 * first interview, with the prepared answers there were: each interview now
 * has its own. Runs once (the block is removed); returns whether it did.
 */
export async function migrateJobBlock(): Promise<boolean> {
  const { useAIActionsStore } = await import("./aiActionsStore");
  const ai = useAIActionsStore.getState();
  if (!ai.isLoaded) return false;
  const job = jobBlockOf(ai.configs.customInstructions);
  if (!job) return false;
  const store = useStoryStore.getState();
  await store.load();
  const interview = store.addInterview({ role: job.split(/\r?\n/u)[0].slice(0, 80), offer: job });
  store.setStories(useStoryStore.getState().stories.map((s) => (s.interviewId ? s : { ...s, interviewId: interview.id })));
  ai.setCustomInstructions(withJobBlock(ai.configs.customInstructions, ""));
  return true;
}

/** Writes stories from the CV (and the job, when given), replacing none: they are added. */
export async function generateStories(jobDescription: string, language: string): Promise<StarStory[]> {
  const { generateStarStories } = await import("../lib/ipc");
  const text = await generateStarStories(jobDescription, language);
  return parseStories(text);
}

// ── Your style, learnt from your edits ───────────────────────────────

export interface StyleEdit {
  before: string;
  after: string;
}

/** Answers you rewrote, not just touched (at least a few words changed). */
export function styleEdits(stories: StarStory[]): StyleEdit[] {
  return stories
    .filter((s) => s.original !== undefined && s.original.trim() && s.answer.trim())
    .filter((s) => {
      const before = s.original!.trim().split(/\s+/u);
      const after = new Set(s.answer.trim().split(/\s+/u));
      const kept = before.filter((w) => after.has(w)).length;
      return Math.abs(before.length - after.size) >= 5 || kept / Math.max(before.length, 1) < 0.9;
    })
    .map((s) => ({ before: s.original!.trim(), after: s.answer.trim() }));
}

/** A block of the AI's instructions NexQ writes and can find again, between its two tags. */
type Block = { open: string; close: string };

const STYLE: Block = { open: "[Mon style, appris de mes corrections]", close: "[/Mon style]" };
const JOB: Block = {
  open: "[Le poste visé : chaque réponse montre, par des exemples concrets, que je corresponds à ce poste]",
  close: "[/Le poste visé]",
};

/** `instructions` with `block` replaced (or added, or removed when `text` is empty). */
function withBlock(instructions: string, { open, close }: Block, text: string): string {
  const start = instructions.indexOf(open);
  const end = instructions.indexOf(close);
  const without =
    start >= 0 && end > start
      ? (instructions.slice(0, start) + instructions.slice(end + close.length)).replace(/\n{3,}/g, "\n\n").trim()
      : instructions.trim();
  if (!text.trim()) return without;
  const block = `${open}\n${text.trim()}\n${close}`;
  return without ? `${without}\n\n${block}` : block;
}

/** What `block` holds in `instructions`, if it is there. */
function blockOf(instructions: string, { open, close }: Block): string {
  const start = instructions.indexOf(open);
  const end = instructions.indexOf(close);
  return start >= 0 && end > start ? instructions.slice(start + open.length, end).trim() : "";
}

/** `instructions` with the learnt style block replaced (or added, or removed when `rules` is empty). */
export const withStyleBlock = (instructions: string, rules: string) => withBlock(instructions, STYLE, rules);

/** The rules currently in the learnt style block, if any. */
export const styleBlockOf = (instructions: string) => blockOf(instructions, STYLE);

/** `instructions` with the job applied for (its offer) replaced, added, or removed when `job` is empty. */
export const withJobBlock = (instructions: string, job: string) => withBlock(instructions, JOB, job);

/** The job applied for, as the AI's instructions hold it, if they do. */
export const jobBlockOf = (instructions: string) => blockOf(instructions, JOB);
