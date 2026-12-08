import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { covered } from "./useSaidSinceAnswer";
import { contentWords } from "../stores/storyStore";
import { AnswerMarkdown } from "../overlay/CueLine";

describe("what you already said", () => {
  const said = contentWords("alors chez Capgemini j'ai automatisé quarante processus de facturation");

  it("counts a point as said once most of its words were", () => {
    expect(covered("Chez Capgemini, j'ai automatisé 40 processus de facturation.", said)).toBe(true);
    expect(covered("Le résultat : moins 30 % de délais de paiement.", said)).toBe(false);
    expect(covered("Capgemini", said)).toBe(true);
    expect(covered("Capgemini", new Set())).toBe(false);
  });

  it("turns the list items said yellow, without striking them out, and shows no keywords line", () => {
    render(
      <AnswerMarkdown
        content={"⚡ Capgemini · −30 % délais\n- Automatisé les processus de facturation chez Capgemini\n- Réduit les délais de paiement"}
        cueSize={14}
        said={said}
      />,
    );
    // The keywords line isn't shown: the notes say what to mention.
    expect(screen.queryByText("−30 % délais")).toBeNull();
    expect(screen.queryByText("Capgemini")).toBeNull();
    const item = screen.getByText(/Automatisé les processus/);
    expect(item).toHaveAttribute("data-said", "1");
    expect(item?.className).toContain("text-yellow-300");
    expect(screen.getByText(/Réduit les délais/)).not.toHaveAttribute("data-said");
    expect(document.body.innerHTML).not.toContain("line-through");
  });
});

describe("what you said since the answer started", () => {
  it("collects your words (lines labelled User) from the start of the answer on", async () => {
    const { act, renderHook } = await import("@testing-library/react");
    const { useSaidSinceAnswer } = await import("./useSaidSinceAnswer");
    const { useTranscriptStore } = await import("../stores/transcriptStore");
    const { useStreamStore } = await import("../stores/streamStore");
    const line = (id: string, speaker: string, text: string) => ({ id, speaker, text, timestamp_ms: 0, is_final: true, confidence: 1 }) as never;

    useTranscriptStore.setState({ segments: [line("u0", "User", "bonjour Capgemini")] });
    const { result } = renderHook(() => useSaidSinceAnswer());
    act(() => { useStreamStore.setState({ requestStartedAt: 1 }); });
    act(() => {
      useTranscriptStore.setState({ segments: [line("u0", "User", "bonjour Capgemini"), line("t1", "Them", "facturation"), line("u1", "User", "j'ai automatisé la facturation")] });
    });
    expect(result.current.has("facturation")).toBe(true);
    expect(result.current.has("automatise")).toBe(true);
    // Said before the answer started, and the other party's words: not counted.
    expect(result.current.has("capgemini")).toBe(false);
  });
});

describe("while you read the answer out", () => {
  it("counts your words as they come, before the transcriber finalizes the line", async () => {
    const { renderHook, act } = await import("@testing-library/react");
    const { useSaidSinceAnswer, wordsSaidSinceAnswer } = await import("./useSaidSinceAnswer");
    const { useTranscriptStore } = await import("../stores/transcriptStore");
    const { useStreamStore } = await import("../stores/streamStore");
    const line = { id: "u1", speaker: "User" as const, text: "", timestamp_ms: 1, is_final: true, confidence: 1 };
    useTranscriptStore.setState({ segments: [line] });
    act(() => useStreamStore.setState({ answerSince: 1 }));
    const { result } = renderHook(() => useSaidSinceAnswer());
    act(() => useTranscriptStore.setState({ segments: [{ ...line, pending_text: "je contiens l'incident tout de suite" }] }));
    expect(result.current.has("incident")).toBe(true);
    expect(wordsSaidSinceAnswer()).toBe(6);
  });
});

describe("sentence lines", () => {
  it("draws a line after each sentence that ends with a full stop, none after the last", () => {
    const { container } = render(
      <AnswerMarkdown content={"Je mesure l'usage réel. Ensuite, je compare 3,5 jours de délai. Enfin je conclus"} cueSize={14} />,
    );
    // Two sentences end with a full stop before the last one.
    expect(container.querySelectorAll("[data-sentence-bar]")).toHaveLength(2);
  });

  it("draws one under a bullet that ends with a full stop", () => {
    const { container } = render(<AnswerMarkdown content={"- Premier point.\n- Second point sans point\n- Dernier."} cueSize={14} />);
    const items = container.querySelectorAll("li");
    expect(items[0].className).toContain("border-b");
    expect(items[1].className).not.toContain("border-b");
  });
});
