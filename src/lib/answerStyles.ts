import type { AnswerStyle } from "../stores/configStore";

/**
 * How live answers are laid out: one setting, shown in Settings > AI Actions
 * and as the compact box's quick switch.
 */
export const ANSWER_STYLES: { style: AnswerStyle; label: string; title: string }[] = [
  { style: "auto", label: "Auto", title: "Layout by question: points for a direct question, a story to tell an experience" },
  { style: "points", label: "Points", title: "Points: short bullet points, for direct questions" },
  { style: "story", label: "Story", title: "Story: a short first-person story, to tell an experience or a scenario" },
];
