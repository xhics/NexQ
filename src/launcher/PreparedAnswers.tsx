// The editors for prepared answers and your learnt style, used by the
// Interview panel of the main window (each interview has its own answers).
import { useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Trash2, Wand2 } from "lucide-react";
import { styleBlockOf, styleEdits, useStoryStore, withStyleBlock, type StarStory } from "../stores/storyStore";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { learnStyle } from "../lib/ipc";
import { showToast } from "../stores/toastStore";


export const field =
  "w-full rounded-md border border-border/30 bg-secondary/30 px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/40 focus:border-primary/40 focus:outline-none";

/** One prepared answer, folded to its title; opened to edit. */
export function StoryItem({ story, open, onToggle }: { story: StarStory; open: boolean; onToggle: () => void }) {
  const update = useStoryStore((s) => s.updateStory);
  const remove = useStoryStore((s) => s.removeStory);
  const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

  return (
    <div className="rounded-lg border border-border/20 bg-card/10">
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-2 px-3 py-2 text-left" aria-expanded={open}>
        {open ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
        <span className="flex-1 truncate text-xs font-medium text-foreground">{story.title}</span>
        <span className="text-[10px] text-muted-foreground/60">{story.questions.length} {story.questions.length === 1 ? "question" : "questions"}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-border/10 px-3 pb-3 pt-2">
          <input className={field} value={story.title} onChange={(e) => update(story.id, { title: e.target.value })} aria-label="Title" />
          <label className="block text-[11px] text-muted-foreground">Keywords (separated by ·)</label>
          <input
            className={field}
            defaultValue={story.keywords.join(" · ")}
            onBlur={(e) => update(story.id, { keywords: e.target.value.split(/\s*[·,]\s*/u).filter(Boolean) })}
            aria-label="Keywords"
          />
          <label className="block text-[11px] text-muted-foreground">Questions it answers (one per line)</label>
          <textarea
            className={`${field} h-24 resize-y`}
            defaultValue={story.questions.join("\n")}
            onBlur={(e) => update(story.id, { questions: lines(e.target.value) })}
            aria-label="Questions"
          />
          <label className="block text-[11px] text-muted-foreground">The answer, as you would tell it</label>
          <textarea
            className={`${field} h-40 resize-y`}
            value={story.answer}
            onChange={(e) => update(story.id, { answer: e.target.value })}
            aria-label="Answer"
          />
          <button type="button" onClick={() => remove(story.id)} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-destructive/70 hover:bg-destructive/10 hover:text-destructive">
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Your style, learnt from your edits to AI-written answers: rules you review,
 * then add to the AI's instructions (Settings > AI Actions, where you can
 * still change or remove them).
 */
export function StyleSection({ stories, language }: { stories: StarStory[]; language: string }) {
  const edits = styleEdits(stories);
  const instructions = useAIActionsStore((s) => s.configs.customInstructions);
  const setInstructions = useAIActionsStore((s) => s.setCustomInstructions);
  const applied = styleBlockOf(instructions);
  const [rules, setRules] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const learn = async () => {
    setBusy(true);
    setError(null);
    try {
      setRules(await learnStyle(edits, language));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const apply = () => {
    if (rules === null) return;
    setInstructions(withStyleBlock(instructions, rules));
    setRules(null);
    showToast(rules.trim() ? "Your style is now in the AI's instructions" : "Your style was removed from the AI's instructions", "success");
  };

  return (
    <div className="space-y-2 rounded-xl border border-border/20 bg-card/20 p-3">
      <div className="flex items-center gap-2">
        <Wand2 className="h-3.5 w-3.5 text-primary" />
        <span className="flex-1 text-xs font-medium text-foreground">Your style</span>
        <button
          type="button"
          onClick={learn}
          disabled={busy || edits.length === 0}
          className="flex items-center gap-1.5 rounded-lg bg-primary/15 px-3 py-1 text-xs font-semibold text-primary hover:bg-primary/25 disabled:opacity-50"
          title={edits.length === 0 ? "Rewrite a few answers below first" : undefined}
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {busy ? "Learning…" : `Learn it from my ${edits.length} ${edits.length === 1 ? "edit" : "edits"}`}
        </button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        NexQ compares the answers it wrote with your rewrites and proposes rules (tone, length, figures…) for every answer.
        You review them before they are used.
      </p>
      {applied && rules === null && (
        <pre className="whitespace-pre-wrap rounded-md bg-secondary/20 p-2 text-[11px] text-foreground/80">{applied}</pre>
      )}
      {rules !== null && (
        <div className="space-y-1.5">
          <textarea className={`${field} h-28 resize-y`} value={rules} onChange={(e) => setRules(e.target.value)} aria-label="Style rules" />
          <div className="flex gap-2">
            <button type="button" onClick={apply} className="rounded-lg bg-primary/15 px-3 py-1 text-xs font-semibold text-primary hover:bg-primary/25">
              Use these rules
            </button>
            <button type="button" onClick={() => setRules(null)} className="rounded-lg px-3 py-1 text-xs text-muted-foreground hover:bg-accent/40">
              Cancel
            </button>
          </div>
        </div>
      )}
      {applied && rules === null && (
        <button type="button" onClick={() => { setInstructions(withStyleBlock(instructions, "")); showToast("Your style was removed from the AI's instructions", "info"); }} className="text-[11px] text-muted-foreground hover:text-destructive">
          Remove from the AI's instructions
        </button>
      )}
      {error && <p className="text-xs text-destructive/80">{error}</p>}
    </div>
  );
}
