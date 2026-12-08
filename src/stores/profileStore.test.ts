import { beforeEach, describe, expect, it, vi } from "vitest";

const backend = vi.hoisted(() => ({ active: "default", calls: [] as string[] }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: { id?: string }) => {
    backend.calls.push(cmd);
    if (cmd === "get_active_profile") return backend.active;
    if (cmd === "set_active_profile") {
      backend.active = args!.id!;
      return null;
    }
    if (cmd === "list_meetings" || cmd === "list_context_resources") return [];
    return null;
  }),
}));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ get: async () => undefined, set: async () => {}, onKeyChange: async () => () => {} }),
}));

import { DEFAULT_PROFILE, useProfileStore } from "./profileStore";
import { useAIActionsStore } from "./aiActionsStore";
import { useConfigStore } from "./configStore";
import { useMeetingStore } from "./meetingStore";

describe("profiles: each person has their own context", () => {
  beforeEach(() => {
    backend.active = DEFAULT_PROFILE;
    backend.calls = [];
    useMeetingStore.setState({ activeMeeting: null });
  });

  it("switching keeps each profile's own instructions, language and calendar", async () => {
    const store = useProfileStore.getState();
    await store.load();
    useAIActionsStore.getState().setCustomInstructions("Réponds en architecte d'entreprise.");
    useConfigStore.setState({ sttLanguage: "fr-FR", calendarUrl: "https://cal/me.ics" });

    const wife = store.addProfile("Sara");
    await useProfileStore.getState().switchTo(wife.id);
    expect(backend.active).toBe(wife.id);
    expect(useProfileStore.getState().activeId).toBe(wife.id);
    // A new profile starts without the other's instructions or calendar.
    expect(useAIActionsStore.getState().configs.customInstructions).toBe("");
    expect(useConfigStore.getState().calendarUrl).toBe("");

    useAIActionsStore.getState().setCustomInstructions("Réponds en infirmière clinicienne.");
    await useProfileStore.getState().switchTo(DEFAULT_PROFILE);
    expect(useAIActionsStore.getState().configs.customInstructions).toBe("Réponds en architecte d'entreprise.");
    expect(useConfigStore.getState().calendarUrl).toBe("https://cal/me.ics");

    await useProfileStore.getState().switchTo(wife.id);
    expect(useAIActionsStore.getState().configs.customInstructions).toBe("Réponds en infirmière clinicienne.");
  });

  it("doesn't switch during a meeting", async () => {
    const store = useProfileStore.getState();
    await store.load();
    const other = store.addProfile("Other");
    useMeetingStore.setState({ activeMeeting: { id: "m1" } as never });
    const before = useProfileStore.getState().activeId;
    await expect(useProfileStore.getState().switchTo(other.id)).rejects.toThrow("End the meeting");
    expect(useProfileStore.getState().activeId).toBe(before);
  });
});
