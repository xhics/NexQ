// Profiles: several people using NexQ on one computer (you, your partner).
// Each profile has its own CV and documents (and their search index), its
// meetings, its interviews and prepared answers, its AI instructions and
// learnt style, its interview language and calendar link. API keys, audio,
// providers, hotkeys and appearance are shared.
//
// The backend holds the active profile (documents, meetings, index follow
// it); this store keeps the profiles' names and the settings each one has
// of its own, swapped in when switching.

import { create } from "zustand";
import type { Store } from "@tauri-apps/plugin-store";

export interface Profile {
  id: string;
  name: string;
  /** Its own settings, kept here while another profile is active. */
  settings?: ProfileSettings;
}

/** The settings each profile has of its own. */
export interface ProfileSettings {
  customInstructions: string;
  sttLanguage: string;
  calendarUrl: string;
}

export const DEFAULT_PROFILE = "default";
const STORE_FILE = "profiles.json";
const PROFILES_KEY = "profiles";
const ACTIVE_KEY = "active";

let storeInstance: Store | null = null;
async function getStore(): Promise<Store> {
  if (!storeInstance) {
    const { load } = await import("@tauri-apps/plugin-store");
    storeInstance = await load(STORE_FILE, { autoSave: true, defaults: {} });
  }
  return storeInstance;
}

interface ProfileState {
  profiles: Profile[];
  activeId: string;
  loaded: boolean;
  switching: boolean;
  load: () => Promise<void>;
  /** Adds a profile (empty: no documents, interviews or instructions yet) and returns it. */
  addProfile: (name: string) => Profile;
  renameProfile: (id: string, name: string) => void;
  /** Switches every window to profile `id`. Not during a meeting. */
  switchTo: (id: string) => Promise<void>;
}

function persist(profiles: Profile[], active: string): void {
  getStore()
    .then(async (s) => {
      await s.set(PROFILES_KEY, profiles);
      await s.set(ACTIVE_KEY, active);
    })
    .catch(() => {});
}

/** The profile list, with the first (default) profile always there. */
function withDefault(profiles: Profile[]): Profile[] {
  return profiles.some((p) => p.id === DEFAULT_PROFILE) ? profiles : [{ id: DEFAULT_PROFILE, name: "Me" }, ...profiles];
}

/** The settings of their own the active profile has now. */
async function currentSettings(): Promise<ProfileSettings> {
  const { useAIActionsStore } = await import("./aiActionsStore");
  const { useConfigStore } = await import("./configStore");
  const config = useConfigStore.getState();
  return {
    customInstructions: useAIActionsStore.getState().configs.customInstructions,
    sttLanguage: config.sttLanguage,
    calendarUrl: config.calendarUrl ?? "",
  };
}

/** Puts a profile's own settings in place (a new profile: no instructions, no calendar). */
async function applySettings(settings: ProfileSettings | undefined): Promise<void> {
  const { useAIActionsStore } = await import("./aiActionsStore");
  const { useConfigStore } = await import("./configStore");
  const config = useConfigStore.getState();
  useAIActionsStore.getState().setCustomInstructions(settings?.customInstructions ?? "");
  if (settings?.sttLanguage && settings.sttLanguage !== config.sttLanguage) config.setSTTLanguage(settings.sttLanguage);
  config.setCalendarUrl(settings?.calendarUrl ?? "");
}

/** This window's profile data follows profile `id` (interviews, documents, meetings). */
async function follow(id: string): Promise<void> {
  const { useStoryStore } = await import("./storyStore");
  await useStoryStore.getState().switchProfile(id);
  const { useContextStore } = await import("./contextStore");
  const { useMeetingStore } = await import("./meetingStore");
  const { useRagStore } = await import("./ragStore");
  await Promise.allSettled([
    useContextStore.getState().loadResources(),
    useMeetingStore.getState().loadRecentMeetings(),
    useRagStore.getState().refreshIndexStatus(),
  ]);
}

export const useProfileStore = create<ProfileState>((set, get) => ({
  profiles: [{ id: DEFAULT_PROFILE, name: "Me" }],
  activeId: DEFAULT_PROFILE,
  loaded: false,
  switching: false,

  load: async () => {
    if (get().loaded) return;
    try {
      const store = await getStore();
      const saved = await store.get<Profile[]>(PROFILES_KEY);
      const { invoke } = await import("@tauri-apps/api/core");
      // The backend's active profile is the truth (documents and meetings follow it).
      const active = await invoke<string>("get_active_profile").catch(() => DEFAULT_PROFILE);
      set({ profiles: withDefault(Array.isArray(saved) ? saved : []), activeId: active, loaded: true });
      await follow(active);
      // Another window switched: follow it.
      await store.onKeyChange<string>(ACTIVE_KEY, (value) => {
        if (value && value !== get().activeId) {
          set({ activeId: value });
          void follow(value);
        }
      });
      await store.onKeyChange<Profile[]>(PROFILES_KEY, (value) => {
        if (Array.isArray(value)) set({ profiles: withDefault(value) });
      });
    } catch {
      set({ loaded: true });
    }
  },

  addProfile: (name) => {
    const profile: Profile = { id: crypto.randomUUID(), name: name.trim() || "New profile" };
    const profiles = [...get().profiles, profile];
    set({ profiles });
    persist(profiles, get().activeId);
    return profile;
  },

  renameProfile: (id, name) => {
    const profiles = get().profiles.map((p) => (p.id === id ? { ...p, name: name.trim() || p.name } : p));
    set({ profiles });
    persist(profiles, get().activeId);
  },

  switchTo: async (id) => {
    const from = get().activeId;
    if (id === from || get().switching) return;
    const { useMeetingStore } = await import("./meetingStore");
    if (useMeetingStore.getState().activeMeeting) throw new Error("End the meeting before switching profile");
    set({ switching: true });
    try {
      // Keep the current profile's own settings with it, then switch.
      const mine = await currentSettings();
      let profiles = get().profiles.map((p) => (p.id === from ? { ...p, settings: mine } : p));
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("set_active_profile", { id });
      await applySettings(profiles.find((p) => p.id === id)?.settings);
      profiles = profiles.map((p) => (p.id === id ? { ...p, settings: undefined } : p));
      set({ profiles, activeId: id });
      persist(profiles, id);
      await follow(id);
    } finally {
      set({ switching: false });
    }
  },
}));

/** The active profile's name. */
export function activeProfileName(state: Pick<ProfileState, "profiles" | "activeId">): string {
  return state.profiles.find((p) => p.id === state.activeId)?.name ?? "Me";
}
