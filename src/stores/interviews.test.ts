import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ get: async () => undefined, set: async () => {}, onKeyChange: async () => () => {} }),
}));

import {
  activeStories,
  interviewContext,
  interviewName,
  isInterviewScenario,
  storiesFor,
  useStoryStore,
  type Interview,
  type StarStory,
} from "./storyStore";

const story = (id: string, interviewId?: string): StarStory => ({ id, title: id, questions: [], keywords: [], answer: id, interviewId });
const job = (over: Partial<Interview> = {}): Interview => ({ id: "j1", company: "SOQUIJ", role: "Architecte d'entreprise", offer: "", createdAt: 0, ...over });

describe("interviews: each job applied for has its own context", () => {
  it("uses the chosen interview's prepared answers, and those kept for every interview", () => {
    const stories = [story("a", "j1"), story("b", "j2"), story("c")];
    expect(storiesFor(stories, "j1").map((s) => s.id)).toEqual(["a", "c"]);
    expect(storiesFor(stories, null).map((s) => s.id)).toEqual(["c"]);
    expect(activeStories({ stories, activeInterviewId: "j2" }).map((s) => s.id)).toEqual(["b", "c"]);
  });

  it("tells the AI the job applied for, with its offer when there is one", () => {
    expect(interviewName(job())).toBe("SOQUIJ — Architecte d'entreprise");
    expect(interviewName(job({ company: "", role: "" }))).toBe("Untitled interview");
    expect(interviewContext(null)).toBe("");
    expect(interviewContext(job({ company: "", role: "" }))).toBe("");
    expect(interviewContext(job())).toContain("SOQUIJ — Architecte d'entreprise");
    expect(interviewContext(job({ offer: "Définir les orientations." }))).toContain("The job offer:\nDéfinir les orientations.");
  });

  it("is used by interview scenarios only, built in or named so", () => {
    expect(isInterviewScenario("interview")).toBe(true);
    expect(isInterviewScenario("custom_1", "Entrevue technique")).toBe(true);
    expect(isInterviewScenario("team_meeting", "Team Meeting")).toBe(false);
  });

  it("a new interview becomes the active one; removing it removes its own answers", () => {
    const store = useStoryStore.getState();
    store.setStories([story("shared"), story("old", "gone")]);
    const created = store.addInterview({ company: "Acme" });
    expect(useStoryStore.getState().activeInterviewId).toBe(created.id);
    store.setStories([...useStoryStore.getState().stories, story("mine", created.id)]);
    store.removeInterview(created.id);
    expect(useStoryStore.getState().stories.map((s) => s.id)).toEqual(["shared", "old"]);
    expect(useStoryStore.getState().activeInterviewId).not.toBe(created.id);
  });
});
