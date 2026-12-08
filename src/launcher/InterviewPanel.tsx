// The main window's Interview panel: one card per job applied for, each with
// its company, role, job offer and its own prepared answers. The CV and other
// documents, your style and your instructions are shared by all interviews.
// The interview a meeting is for is chosen here (or when it starts), not in
// Settings.

import { useEffect, useState } from "react";
import { Briefcase, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import {
  activeInterview,
  generateStories,
  interviewName,
  migrateJobBlock,
  storiesFor,
  styleEdits,
  useStoryStore,
  type StarStory,
} from "../stores/storyStore";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useConfigStore } from "../stores/configStore";
import { languageLabel } from "../lib/sttLanguages";
import { showToast } from "../stores/toastStore";
import { Advanced } from "../settings/Advanced";
import { field, StoryItem, StyleSection } from "./PreparedAnswers";

export function InterviewPanel() {
  const interviews = useStoryStore((s) => s.interviews);
  const activeId = useStoryStore((s) => s.activeInterviewId);
  const stories = useStoryStore((s) => s.stories);
  const active = useStoryStore((s) => activeInterview(s));
  const { addInterview, updateInterview, removeInterview, setActiveInterview, setStories } = useStoryStore.getState();
  const aiLoaded = useAIActionsStore((s) => s.isLoaded);
  const language = languageLabel(useConfigStore((s) => s.sttLanguage));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    void useStoryStore.getState().load();
  }, []);

  // The job that used to be in the shared AI instructions becomes the first interview.
  useEffect(() => {
    if (!aiLoaded) return;
    void migrateJobBlock().then((done) => {
      if (done) showToast("Your job offer is now an interview card: each interview has its own", "info");
    });
  }, [aiLoaded]);

  const own = storiesFor(stories, activeId).filter((s) => s.interviewId === activeId);
  const shared = stories.filter((s) => !s.interviewId);

  const generate = async () => {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      const job = [interviewName(active), active.offer].filter((t) => t.trim()).join("\n\n");
      const written = await generateStories(job, language);
      setStories([...useStoryStore.getState().stories, ...written.map((s) => ({ ...s, interviewId: active.id }))]);
      showToast(`${written.length} answers written: review them before the interview`, "success");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const addEmpty = () => {
    if (!active) return;
    const story: StarStory = { id: crypto.randomUUID(), title: "New answer", questions: [], keywords: [], answer: "", interviewId: active.id };
    setStories([...useStoryStore.getState().stories, story]);
    setOpen(story.id);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 pt-1">
        <Briefcase className="h-3 w-3 text-muted-foreground/60" />
        <span className="text-meta font-semibold uppercase tracking-wider text-muted-foreground/60">Interview</span>
        <div className="flex-1 border-t border-border/20" />
      </div>

      <div className="flex items-center gap-2">
        <select
          aria-label="Interview"
          value={activeId ?? ""}
          onChange={(e) => setActiveInterview(e.target.value || null)}
          className="h-8 min-w-0 flex-1 cursor-pointer rounded-lg border border-border/40 bg-background/60 px-2 text-xs text-foreground focus:border-primary focus:outline-none"
        >
          {!activeId && <option value="">No interview chosen</option>}
          {interviews.map((i) => (
            <option key={i.id} value={i.id}>
              {interviewName(i)}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => addInterview()}
          className="flex h-8 shrink-0 items-center gap-1 rounded-lg bg-primary/15 px-2.5 text-xs font-semibold text-primary hover:bg-primary/25"
        >
          <Plus className="h-3.5 w-3.5" /> New
        </button>
      </div>

      {active && (
        <div className="space-y-2.5 rounded-xl border border-border/20 bg-card/20 p-3">
          <div className="grid grid-cols-2 gap-2">
            <input
              className={field}
              value={active.company}
              onChange={(e) => updateInterview(active.id, { company: e.target.value })}
              placeholder="Company"
              aria-label="Company"
            />
            <input
              className={field}
              value={active.role}
              onChange={(e) => updateInterview(active.id, { role: e.target.value })}
              placeholder="Role"
              aria-label="Role"
            />
          </div>
          <textarea
            className={`${field} h-20 resize-y`}
            value={active.offer}
            onChange={(e) => updateInterview(active.id, { offer: e.target.value })}
            placeholder="Paste the job offer: every answer in this interview is aimed at it"
            aria-label="Job offer"
          />

          <Advanced
            id="interview-answers"
            inline
            label={`Prepared answers (${own.length})`}
            hint="from your CV, aimed at this job"
          >
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-muted-foreground/70">In {language}, the interview language</span>
              <button
                type="button"
                onClick={generate}
                disabled={busy}
                className="ml-auto flex items-center gap-1.5 rounded-lg bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/25 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {busy ? "Writing…" : "Write answers from my CV"}
              </button>
            </div>
            {error && <p className="text-xs text-destructive/80">{error}</p>}
            {own.map((story) => (
              <StoryItem key={story.id} story={story} open={open === story.id} onToggle={() => setOpen(open === story.id ? null : story.id)} />
            ))}
            <button type="button" onClick={addEmpty} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground">
              <Plus className="h-3.5 w-3.5" /> Add one
            </button>
            {shared.length > 0 && (
              <p className="text-[11px] text-muted-foreground/60">
                Plus {shared.length} {shared.length === 1 ? "answer" : "answers"} kept for every interview.
              </p>
            )}
          </Advanced>

          <button
            type="button"
            onClick={() => {
              removeInterview(active.id);
              showToast("Interview removed, with its prepared answers", "info");
            }}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground/60 hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="h-3 w-3" /> Delete this interview
          </button>
        </div>
      )}

      {/* Shared by every interview: learnt from your edits to any of them. */}
      {styleEdits(stories).length > 0 && (
        <Advanced id="interview-style" label="Your style" hint="learnt from your edits, for every interview">
          <StyleSection stories={stories} language={language} />
        </Advanced>
      )}
    </div>
  );
}
