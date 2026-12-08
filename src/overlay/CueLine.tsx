import { useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { clauses, covered, saidInOrder } from "../hooks/useSaidSinceAnswer";
import { splitNotes } from "../lib/answerNotes";

/**
 * The cue card of an answer (Settings > AI Actions > Cue card): a first line
 * starting with "⚡" that lists the keywords to mention, shown apart and large.
 */
export function splitCue(content: string): { cue: string[] | null; rest: string } {
  const match = content.match(/^\s*⚡\s*([^\n]*)(?:\n|$)/u);
  if (!match) return { cue: null, rest: content };
  const words = match[1]
    .replace(/[*_`]/g, "")
    .split(/\s*[·•|]\s*/u)
    .map((w) => w.trim())
    .filter(Boolean);
  return { cue: words.length ? words : null, rest: content.slice(match[0].length).replace(/^\s+/u, "") };
}

/**
 * What you have said turns yellow (not struck out), so you see at a glance
 * how far you are; `data-said` lets the reading scroll follow you.
 */
export const SAID_CLASS = "text-yellow-300";
const saidProps = (isSaid: boolean) => (isSaid ? { className: SAID_CLASS, "data-said": "1" } : {});

export function CueLine({ words, fontSize, said }: { words: string[]; fontSize: number; said?: Set<string> }) {
  return (
    <div className="mb-1.5 flex flex-wrap gap-x-2 gap-y-1" aria-label="Keywords" style={{ fontSize: `${fontSize}px` }}>
      {words.map((w, i) => (
        <span
          key={`${i}-${w}`}
          className={`rounded px-1.5 py-0.5 font-semibold ${said && covered(w, said) ? "bg-yellow-400/35 text-yellow-200" : "bg-amber-400/15 text-amber-200"}`}
          data-said={said && covered(w, said) ? "1" : undefined}
          style={{ textShadow: "0 1px 2px rgba(0,0,0,0.9)" }}
        >
          {w}
        </span>
      ))}
    </div>
  );
}

type HastNode = { type: string; value?: string; children?: HastNode[] };

/** A paragraph or bullet that ends with a full stop: a line under it. */
const SENTENCE_BLOCK = "border-b border-white/20 pb-1";
function hastText(node: HastNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(hastText).join("");
}

/** Whether `piece` ends a sentence with a full stop (not "…", not "3.5"). */
export const endsSentence = (piece: string) => /(?<!\.)\.\s*$/u.test(piece);

/** The line drawn after a sentence that ends with a full stop. */
const SentenceBar = () => <span className="my-1 block border-t border-white/20" aria-hidden="true" data-sentence-bar="" />;

/**
 * The pieces of a paragraph or a bullet (up to a comma), each yellow once
 * said, with a line after each sentence that ends with a full stop (the
 * paragraph's or bullet's own last one is drawn by its block).
 */
function Sentences({ children, isSaid }: { children: ReactNode; isSaid?: (piece: string) => boolean }) {
  if (typeof children !== "string") return <>{children}</>;
  const parts = clauses(children);
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          <span {...saidProps(isSaid?.(p) ?? false)}>{p}</span>
          {i < parts.length - 1 && endsSentence(p) && <SentenceBar />}
        </span>
      ))}
    </>
  );
}

/**
 * An answer's markdown (a keywords line, if any, left out: the notes say what to mention) and its
 * notes (if any) apart below it.
 */
export function AnswerMarkdown({ content, cueSize, said }: { content: string; cueSize: number; said?: Set<string> }) {
  const { answer, notes } = splitNotes(content);
  const { rest } = splitCue(answer);
  const components = useMemo<Components>(() => {
    // Said in order: what comes before the last part you said is said too.
    const isSaid = said && said.size > 0 ? saidInOrder(rest, said) : () => false;
    // A block whose text ends with a full stop: a line under it.
    const bar = (node: unknown) => (endsSentence(hastText(node as HastNode)) ? SENTENCE_BLOCK : "");
    return {
      // A bullet of plain text goes yellow piece by piece too.
      li: ({ node, children, className, ...props }) =>
        typeof children === "string"
          ? <li {...props} className={`${className ?? ""} ${bar(node)}`}><Sentences isSaid={isSaid}>{children}</Sentences></li>
          : <li {...props} className={`${className ?? ""} ${bar(node)}`} {...saidProps(isSaid(hastText(node as HastNode)))}>{children}</li>,
      // A paragraph of plain text goes yellow sentence by sentence; one with
      // bold or links in it, as a whole.
      p: ({ node, children, className, ...props }) =>
        typeof children === "string"
          ? <p {...props} className={`${className ?? ""} ${bar(node)}`}><Sentences isSaid={isSaid}>{children}</Sentences></p>
          : <p {...props} className={`${className ?? ""} ${bar(node)}`} {...saidProps(isSaid(hastText(node as HastNode)))}>{children}</p>,
    };
  }, [said, rest]);
  return (
    <>
      {/* A keywords line, if one comes, isn't shown: the notes say what to mention.
          The last block's line is left out: nothing comes after it. */}
      <div className="[&>*:last-child]:border-b-0 [&>*:last-child]:pb-0">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{rest}</ReactMarkdown>
      </div>
      {notes.length > 0 && (
        <div className="not-prose mt-2 rounded border border-yellow-300/30 bg-yellow-300/5 px-2 py-1" role="note" aria-label="Notes">
          <div className="text-[9px] font-semibold uppercase tracking-wider text-yellow-300">Notes</div>
          <ul className="text-[0.9em] text-yellow-200">
            {notes.map((n, i) => <li key={i}>· {n}</li>)}
          </ul>
        </div>
      )}
    </>
  );
}
