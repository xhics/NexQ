import { describe, expect, it } from "vitest";
import { EARLIER_ANSWERS_MAX, EARLIER_ANSWER_CHARS, earlierAnswersText } from "./earlierAnswers";

const answer = (content: string, mode = "Assist") => ({ content, mode }) as { content: string; mode: never };

describe("earlierAnswersText", () => {
  it("lists the start of each answer said, newest first, without notes or markdown", () => {
    const text = earlierAnswersText([
      answer("- At Intact, I cut the submission path from 13 to 2 minutes.\n- We used canary releases.\n---NOTES---\n- Intact"),
      answer("⚡ Teams · Graph\nAt National Bank, I designed a Teams-to-Graph-to-LLM flow."),
    ]);
    expect(text).toBe(
      "- At Intact, I cut the submission path from 13 to 2 minutes. We used canary releases. (notes: Intact)\n"
      + "- At National Bank, I designed a Teams-to-Graph-to-LLM flow.",
    );
  });

  it("leaves out recaps, empty judgments and the same answer twice", () => {
    const text = earlierAnswersText([
      answer("Summary of the meeting so far, with every topic.", "Recap"),
      answer("∅"),
      answer("↻\nAt Desjardins, I mapped the pre-sales processes in BPMN, then automated them."),
      answer("At Desjardins, I mapped the pre-sales processes in BPMN, then automated them. And more."),
    ]);
    expect(text).toBe("- At Desjardins, I mapped the pre-sales processes in BPMN, then automated them.");
  });

  it("keeps it short: the newest answers, each cut at a word", () => {
    const long = `At Intact, ${"the platform handled many submissions ".repeat(40)}`;
    const many = Array.from({ length: EARLIER_ANSWERS_MAX + 3 }, (_, i) => answer(`Answer number ${i} about a different project here.`));
    expect(earlierAnswersText(many).split("\n")).toHaveLength(EARLIER_ANSWERS_MAX);
    const line = earlierAnswersText([answer(long)]);
    expect(line.length).toBeLessThanOrEqual(EARLIER_ANSWER_CHARS + 4);
    expect(line.endsWith("…")).toBe(true);
    expect(earlierAnswersText([])).toBe("");
  });
});
