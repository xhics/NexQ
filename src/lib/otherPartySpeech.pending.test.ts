import { expect, it } from "vitest";
import { youQuiet, YOU_SPEAKING_MS } from "./otherPartySpeech";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { TranscriptSegment } from "./types";

it("counts you as speaking while only your interim words grow (Flux finalizes at the end of your turn)", () => {
  const line = { id: "u1", speaker: "User", text: "", timestamp_ms: 1, is_final: true, confidence: 1 } as TranscriptSegment;
  useTranscriptStore.setState({ segments: [line] });
  const start = Date.now();
  expect(youQuiet(start + YOU_SPEAKING_MS * 10)).toBe(true);
  // The final text stays empty; the interim words grow as you read.
  useTranscriptStore.setState({ segments: [{ ...line, pending_text: "je pars toujours du besoin" }] });
  expect(youQuiet()).toBe(false);
});
