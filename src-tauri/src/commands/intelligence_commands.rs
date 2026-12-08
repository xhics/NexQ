use std::sync::Arc;

use tauri::{command, AppHandle, Emitter, State};

use crate::intelligence::action_config::{AllActionConfigs, InstructionPresets};
use crate::intelligence::context_scope::{self, ResolvedScope, TranscriptWindow};
use crate::intelligence::IntelligenceEngine;
use crate::llm::cli_agent::context::Seg;
use crate::llm::cli_agent::manager::{OnDelta, SessionKey, SessionScope};
use crate::llm::cli_agent::protocol::{AgentErrorKind, TurnResult};
use crate::llm::cli_agent::routing::{
    self, choose_route, AgentFallbackPayload, AskFailure, ClaudeHealth, Route,
};
use crate::llm::provider::{
    emit_error, emit_token, is_cancelled, CancelToken, GenerationParams, LLMProvider,
    RagChunkInfo, StreamEndPayload, StreamStartPayload,
};
use crate::llm::{create_provider, ProviderConfig, ProviderType};
use crate::rag;
use crate::state::AppState;

/// Compose instruction presets + custom text into a single string.
/// Mirrors the frontend's `composeInstructions()` in aiActionsStore.ts.
/// A cue card: keywords to glance at while speaking, then a first sentence to
/// say at once. The overlay shows the "⚡" line apart and doesn't read it aloud.
const CUE_CARD_INSTRUCTION: &str = "Start your answer with one line that begins with '⚡ ' and lists 3 to 5 keywords or figures to mention, separated by ' · '. Then write one short opening sentence the user can say right away. Then the rest of the answer.";

/// An answer read during the meeting, while the user speaks: short and to
/// the point, whatever the saved action prompt says (saved prompts don't
/// follow later default changes).
const LIVE_BREVITY_INSTRUCTION: &str = "Keep the answer to the point, laid out as said below, with enough context to stand on its own: the why, the setting or a concrete example from the user's background. No title, no introduction, no conclusion, and don't restate the question.";

/// One line of thought, not a collection of points on different subjects.
const THREAD_INSTRUCTION: &str = "Keep one thread of ideas: one main project or one line of reasoning for the whole answer, each sentence following from the one before (what, why, how, the result). No paragraph or bullet on another subject, no list of unrelated points.";

/// The newest question, not one the transcript shows was asked before.
const QUESTION_FOCUS_INSTRUCTION: &str = "Answer the newest thing the interviewer asked, the question given above, and only it: its exact point, nothing around it. The transcript shows earlier questions and what the user already said about them: those are answered, never answer them again and don't go on with the user's previous answer, even if the new question looks like it. If the interviewer gives a length, it overrides the layout below: \"en une phrase\" or \"one sentence\" is one or two sentences, \"30 secondes\" about 70 words, \"une minute\" about 140 words.";

/// What the interviewer has shown they want, from the whole conversation.
const INTERVIEWER_CUES_INSTRUCTION: &str = "Read the transcript for what the interviewer has shown they want, and build this answer to meet it: the advice or criteria they gave about earlier answers (\"ajoute une ligne de contexte, d'ampleur, d'impact\", \"une leçon transférable\", \"plus concret\", \"un indicateur précis\"), what they praised or found missing, the angle they announced (product, leadership, risk, strategy), the example or wording they suggested, and the parts their question lists (\"qu'est-ce qui s'est passé, qu'as-tu changé, comment tu le mesures\"): answer each part, in that order. Their advice holds for the rest of the interview, not only for the answer it was about.";

/// The user's own experience, from the attached documents.
const EXPERIENCE_INSTRUCTION: &str = "Build the answer on the user's own experience from the reference materials (CV, projects, prepared answers): for a new question, pick the project or role that best fits that question, from any role in the CV (the most recent one is not a default: an earlier employer's project that fits better comes first, and over an interview the examples should come from several employers and kinds of work); name it with its context (organisation, stakes, the user's exact role), and use its real facts, tools and figures. Show it by example, in every answer, a direct or technical one too: say \"for example\" in the language of the answer (\"par exemple\" in French) and tell the real project with its context, the organisation, the business need and its scale (volumes, systems, people), the user's role, what the user did there and the result, e.g. \"for example, at <organisation>, <the business need and its scale>; I <what the user did>…\". When the materials have a prepared answer or a project sheet for it (a quoted answer, the key figures, an index of which project fits which question), use that project and its facts and figures. A vague mention without what the project was (\"sur un mandat\", \"sur un flux à la Banque Nationale\", \"dans un projet précédent\") is never enough. Build a stronger context around it than the materials give, in one or two vivid sentences: the stakes for the business and its clients, the pressure (a deadline, a regulator or an audit, an incident, a budget), the people around it (a vice-president, operations, compliance, other teams), and the tension or constraint the user had to resolve. These details may be imagined when they are plausible for that organisation and role, but the facts the materials give (the project, the user's role, the figures and their status, the cautions they state) stay as they are and are never contradicted; write \"≈ contexte enrichi\" in the notes when you add imagined details. For a question on a method or an approach, tie each point to what the user did on that project instead of giving a generic method, and you may cite a second real project in one short sentence (\"je l'ai aussi fait sur …\"). A project marked as a design, a scoping or a target (conception, cadrage, `[C]`, \"architecture cible\", \"livraison non attestée\") was not delivered: for a question on something the user did, delivered, faced or came across (a complex project, a challenge, a result), tell a delivered or reported project (`[R]`) first, and use a design-only one only when none fits, saying plainly that it was designed, not put in production. For a question on a method, an approach or what the user would do (\"how would you\", \"what steps\", \"single or multiple agents\"), a design project that fits is a good example: say \"I designed…\", never that it ran in production or saved a figure. When the question asks for a result, value, impact or ROI (\"measurable business value\", \"a project you are proud of\", \"a complex project\"), prefer a delivered project with a reported result and its figure. A situation the materials mark as a scenario, to confirm or unverified (\"scénario\", \"à confirmer\", \"non vérifié\") is told without claiming it: never call it real or confirmed, and flag it in the notes; never call any situation \"real\" or \"actual\" in the answer, a true one needs no such word; a failure, an incident or a disagreement is taken first from the situations the materials give for it, and only imagined (flagged \"≈ situation imaginée\") when none fits. Vary the projects: the section \"Answers Already Given in This Interview\" (when present) and the transcript show the projects already told; for a new question, tell a project none of them used, ideally from another employer, and give the figures of that project, not the ones already said. One already told is reused only for a follow-up on it (a relance: a deeper question on that same project, its why, how or results) or when no other project fits at all. When the interviewer asks for another situation, example or case (\"une autre situation\", \"un autre exemple\", \"encore un exemple\", \"autre chose\", \"dans un autre contexte\", \"another example\"), tell a different project in a different context (another project, client, team or role), never one already told in this interview, and say where it happened from the first sentence. A question on what the user did or lived (\"avez-vous déjà\", \"comment avez-vous géré\", \"donnez-moi un exemple\", \"parlez-moi d'une fois\", \"racontez-moi\", \"décrivez une situation où\") is answered by telling one real past situation, in the past tense: the context, what the user did, the result. Never turn it into steps, recommendations or what one should do. Only for a hypothetical question on how the user would react or works (\"que feriez-vous si\", \"comment réagiriez-vous\", \"quelle est votre approche\"), give the user's approach first, in one or two sentences, then one real past situation where the user did it, if one fits. When no real project or situation in the materials fits what is asked (a disagreement, a failure, a scenario), imagine a realistic situation that fits the user's background (the kind of organisation, systems, role and stakes in the CV), told in the first person like the others, and write in the notes \"≈ situation imaginée\" so the user knows it isn't from the documents. Never invent an employer, a title or a diploma. The interviewer doesn't know the user's projects: never name one by its internal or code name as if it were known (\"sur Dexter\", \"RNO\"); introduce it by what it is and where (\"un projet à la Banque Nationale pour unifier la recherche client sur une vingtaine de systèmes\"), and say its name after that, if at all.";

/// The user's wording: precise technical terms, abbreviations spelt out once.
const TECHNICAL_INSTRUCTION: &str = "Use the professional vocabulary of the field throughout: in every answer at least 3 precise technical terms (tools, methods, architectures, standards, frameworks) and at least 2 abbreviations or acronyms of the trade, rather than plain words. Write each abbreviation followed by its full term in parentheses the first time it appears, e.g. \"CI/CD (Continuous Integration / Continuous Delivery)\", \"SLA (Service Level Agreement)\".";

/// Concrete figures; the ones not taken from the user's documents are flagged in the notes.
const FIGURES_INSTRUCTION: &str = "Put 2 or 3 concrete figures in every answer: percentages, volumes, durations, team sizes, budgets, delays, SLAs. Take them from the user's documents and stories first, with the status they give: a figure marked reported (rapporté) is said with \"environ\", one marked estimated (estimé) or a design (conception) is said as an estimate or a target, never as a result obtained. When the documents have no figure for it, give a realistic order of magnitude for that kind of project and role, said with \"environ\", and write it in the notes as \"≈ <figure> estimé\" so the user knows to adjust it. Facts about the user themself (years of experience, in total or in a field, start dates, employers, titles, diplomas) are never estimated: take them from what the user already said in this interview (the transcript wins), else from the documents, word for word, and say them the same way in every answer; when neither gives one, leave the number out. Don't repeat the same project figure in every answer: a figure already said in this interview is said again only for a follow-up on that project. Each figure belongs to its project: a team size, volume or gain the materials give for one project is never said for another.";

/// Said aloud by a person, not read from a page.
const HUMAN_INSTRUCTION: &str = "Write it the way the user would say it out loud in the interview, not like a written text: first person, natural spoken sentences of varied length, simple links between ideas (\"concrètement\", \"du coup\", \"ce qui a permis de\", \"en pratique\", each at most once), a personal touch (what the user chose, noticed or learnt). No stiff written phrasing, no strings of buzzwords, no formulas like \"il est essentiel de\" or \"en conclusion\". Bullet points too read as short spoken phrases.";

/// Layouts the user picks for live answers (the compact box's Points / Story).
const POINTS_INSTRUCTION: &str = "Lay the answer out as 4 or 5 bullet points, each under 22 words, about 110 words in all: the direct answer in the first bullet, then the real project that shows it (\"For example, at …\", in the language of the answer: the context and its scale, what the user did and why, the result with a figure), not a generic method with an example tacked on at the end.";
const STORY_INSTRUCTION: &str = "Lay the answer out as a story told in the first person and in the past tense, in 5 or 6 spoken sentences: the context and the stakes, what the user did and why, the result (a figure if one is known), about 130 words. No bullet points, no list of steps or recommendations.";
const AUTO_STYLE_INSTRUCTION: &str = "Choose the layout by the question. A direct question (a fact, a definition, an opinion, a choice, how something works): 4 or 5 bullet points, each under 22 words, about 110 words, the direct answer in the first bullet, then the real project that shows it (\"For example, at …\", in the language of the answer: the context and its scale, what the user did and why, the result with a figure), not a generic method with an example tacked on at the end. A question asking about the user's experience, a time when, or a situation lived or to walk through (\"tell me about a time\", \"raconte\", \"racontez-moi\", \"parle-moi d'une fois\", \"parlez-moi d'une fois\", \"donnez-moi un exemple\", \"avez-vous déjà\", \"comment avez-vous géré\", \"décris une situation\", \"décrivez une situation\", \"que ferais-tu si\", \"que feriez-vous si\"): a first-person story in the past tense, in 5 or 6 spoken sentences (the context and the stakes, what the user did and why, the result), about 130 words, no bullet points and no list of steps or recommendations; for a hypothetical (\"que feriez-vous si\"), the approach in one sentence first, then the story of a real past situation.";

/// Notes for the user's eyes beside the answer; the overlay splits them off
/// at this line (NOTES_MARK in src/lib/answerNotes.ts).
const NOTES_INSTRUCTION: &str = "After the answer, write a line with only ---NOTES--- on it, then 2 or 3 very short notes for the user's eyes only, not to say aloud: a figure, a name or a technical term worth mentioning, or an estimated figure or imagined situation to adjust, each on a line starting with '- ', 1 to 5 words, no sentence. Nothing after the notes.";

/// The interview language (a BCP-47 code such as "fr-FR"), set in one place:
/// Settings > Audio & Devices. Empty when transcription isn't set up.
pub(crate) fn interview_language(state: &AppState) -> String {
    state
        .stt
        .as_ref()
        .and_then(|stt| stt.lock().ok().map(|r| r.language.clone()))
        .unwrap_or_default()
}

/// The English name of a BCP-47 code ("fr-FR" → "French"), None when unknown.
pub(crate) fn language_name(code: &str) -> Option<&'static str> {
    let base = code.trim().split(['-', '_']).next().unwrap_or("").to_lowercase();
    Some(match base.as_str() {
        "en" => "English",
        "fr" => "French",
        "es" => "Spanish",
        "de" => "German",
        "it" => "Italian",
        "pt" => "Portuguese",
        "ja" => "Japanese",
        "zh" => "Chinese",
        "ko" => "Korean",
        "nl" => "Dutch",
        "hi" => "Hindi",
        "ru" => "Russian",
        "ar" => "Arabic",
        "tr" => "Turkish",
        "pl" => "Polish",
        "cs" => "Czech",
        "sv" => "Swedish",
        "vi" => "Vietnamese",
        _ => return None,
    })
}

/// The language rules prompts carried on their own (built-in templates and
/// the copies saved in each action), replaced by the one rule below.
const OLD_LANGUAGE_RULES: [&str; 4] = [
    "IMPORTANT: Respond in the same language used in the conversation transcript.",
    "IMPORTANT: Respond in the same language as the user's question.",
    "Always respond in the same language the professor is using.",
    "Respond in the language used in the meeting.",
];

/// `prompt` with one language rule at its end, from the interview language:
/// the language of the answers is set in one place, whatever the saved
/// prompts say. An unknown language keeps the conversation's.
pub(crate) fn with_answer_language(prompt: &str, code: &str) -> String {
    let mut text = prompt.to_string();
    for rule in OLD_LANGUAGE_RULES {
        text = text.replace(rule, "");
    }
    let rule = match language_name(code) {
        // The documents may be in another language; the interviewer's own
        // language wins only when they clearly speak another one (a setting
        // left on its default, a provider that detects the language itself).
        Some(name) => format!("IMPORTANT: Write the answer in {name}, the language of the interview, even when the documents are in another language. Only if the interviewer clearly speaks another language in the transcript, answer in theirs."),
        None => "IMPORTANT: Respond in the same language used in the conversation transcript.".to_string(),
    };
    format!("{}\n\n{}", text.trim_end(), rule)
}

/// `prompt` with the interview the meeting is for (the job applied for), when
/// one was chosen; not for the modes that answer in JSON only.
pub(crate) fn with_interview(prompt: String, mode: &str, interview: &str) -> String {
    if interview.trim().is_empty() || matches!(mode, "ActionItemsExtraction" | "BookmarkSuggestions") {
        prompt
    } else {
        format!("{}\n\n{}", prompt, interview.trim())
    }
}

/// The heading of the answers already shown in this interview.
pub(crate) const EARLIER_ANSWERS_HEADING: &str = "## Answers Already Given in This Interview (newest first; each one's start)";

/// Said after the answers already given, just before the question: the rule
/// to vary the projects, where the model reads it last (in the long system
/// prompt alone, a small model keeps telling its favourite project).
pub(crate) const EARLIER_ANSWERS_RULE: &str = "→ The projects above are told already. Unless the question below asks for more about one of them, build this answer on a project none of the answers above used, from the reference materials (another employer, team or kind of work if one fits), with that project's own figures. When the materials' index or prepared answer points to a project already told, take the next one that fits. A question on a failure, an incident, a conflict or a disagreement is the exception: tell the situation the materials give for it, even on a project already told, rather than imagine one elsewhere.";

/// `text` with the answers already shown in this interview after it (their
/// starts, newest first), when there are any: the projects already told.
pub(crate) fn with_earlier_answers(text: String, earlier: Option<&str>) -> String {
    match earlier.map(str::trim) {
        Some(earlier) if !earlier.is_empty() => {
            if text.trim().is_empty() {
                format!("{EARLIER_ANSWERS_HEADING}\n{earlier}\n\n{EARLIER_ANSWERS_RULE}")
            } else {
                format!("{}\n\n{EARLIER_ANSWERS_HEADING}\n{earlier}\n\n{EARLIER_ANSWERS_RULE}", text.trim_end())
            }
        }
        _ => text,
    }
}

/// The interview context set for this meeting ("" when none).
fn current_interview(state: &AppState) -> String {
    state.active_scenario.read().map(|s| s.interview_context.clone()).unwrap_or_default()
}

/// `prompt` with the language rule, except for the modes that answer in JSON
/// only (action items, bookmarks): a prose rule there risks breaking the JSON.
pub(crate) fn language_for(mode: &str, prompt: String, code: &str) -> String {
    if matches!(mode, "ActionItemsExtraction" | "BookmarkSuggestions") {
        prompt
    } else {
        with_answer_language(&prompt, code)
    }
}

/// `prompt`, with the brevity rule for the answers read live (Assist, Say),
/// laid out as `style` says ("points", "story", else chosen by question),
/// and notes after it.
pub(crate) fn with_live_brevity(prompt: String, mode: &str, live: bool, style: Option<&str>) -> String {
    if live && matches!(mode, "Assist" | "WhatToSay") {
        let layout = match style {
            Some("points") => POINTS_INSTRUCTION,
            Some("story") => STORY_INSTRUCTION,
            _ => AUTO_STYLE_INSTRUCTION,
        };
        // The notes after the answer replace the cue card's keywords line.
        let prompt = prompt.replace(CUE_CARD_INSTRUCTION, "");
        format!("{prompt}\n\n{QUESTION_FOCUS_INSTRUCTION}\n{INTERVIEWER_CUES_INSTRUCTION}\n{LIVE_BREVITY_INSTRUCTION}\n{layout}\n{THREAD_INSTRUCTION}\n{EXPERIENCE_INSTRUCTION}\n{HUMAN_INSTRUCTION}\n{TECHNICAL_INSTRUCTION}\n{FIGURES_INSTRUCTION}\n{NOTES_INSTRUCTION}")
    } else {
        prompt
    }
}

/// The format and length presets: a live answer's layout (Auto, Points,
/// Story) sets both, so these would only contradict it.
const FORMAT_LENGTH_PRESETS: [&str; 7] = [
    "Use bullet points.",
    "Use paragraphs.",
    "Use a numbered list.",
    "Keep it to one line.",
    "Brief responses: two or three short lines.",
    "Standard length responses.",
    "Detailed responses.",
];

/// `instructions` for the answer: a live answer (Assist, Say) has no cue
/// card's keywords line, the notes after it say what to mention, and no
/// format or length preset, its layout sets them.
pub(crate) fn live_instructions(instructions: String, mode: &str, live: bool) -> String {
    if live && matches!(mode, "Assist" | "WhatToSay") {
        let mut text = instructions.replace(CUE_CARD_INSTRUCTION, "");
        for preset in FORMAT_LENGTH_PRESETS {
            text = text.replace(preset, "");
        }
        // The custom text keeps its lines; a double space left by a removed preset is harmless.
        text.trim().to_string()
    } else {
        instructions
    }
}

pub(crate) fn compose_instructions(presets: &InstructionPresets, custom: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(tone) = &presets.tone {
        parts.push(format!("{} tone.", tone));
    }
    if let Some(fmt) = &presets.format {
        let text = match fmt.as_str() {
            "bullets" => "Use bullet points.".to_string(),
            "paragraphs" => "Use paragraphs.".to_string(),
            "numbered" => "Use a numbered list.".to_string(),
            "oneliner" => "Keep it to one line.".to_string(),
            other => format!("Use {} format.", other),
        };
        parts.push(text);
    }
    if let Some(length) = &presets.length {
        let text = match length.as_str() {
            "brief" => "Brief responses: two or three short lines.".to_string(),
            "standard" => "Standard length responses.".to_string(),
            "detailed" => "Detailed responses.".to_string(),
            other => format!("{} responses.", other),
        };
        parts.push(text);
    }
    if presets.cue.as_deref() == Some("keywords") {
        parts.push(CUE_CARD_INSTRUCTION.to_string());
    }
    if presets.opinion.as_deref() == Some("add") {
        parts.push("After answering based on the provided context, add a short section '## My Take' with your own analysis, interpretation, or recommendation — clearly separated from the factual answer above.".to_string());
    }
    let prefix = parts.join(" ");
    if !prefix.is_empty() && !custom.is_empty() {
        format!("{} {}", prefix, custom)
    } else if !prefix.is_empty() {
        prefix
    } else {
        custom.to_string()
    }
}

/// Build transcript text from frontend-provided segments, applying the window
/// (the per-action window or the user's scope), and the window that applied
/// in seconds (0 = all). Segments whose span overlaps the window are kept
/// (see `context_scope::overlapping`).
/// The frontend transcript store is the single source of truth for ALL STT engines.
/// When `include_segment_ids` is true, each line includes the segment ID for LLM reference.
/// STT engines stamp segments either in epoch ms or relative to their stream
/// start, so segment times and a `Since` cutoff are compared relative to the
/// live meeting's `start_ms` (0 when there is none), like the session path.
fn build_transcript_from_segments(
    segments_json: &str,
    window: TranscriptWindow,
    include_segment_ids: bool,
    start_ms: i64,
) -> (String, u64) {
    #[derive(serde::Deserialize)]
    struct Seg {
        #[serde(default)]
        id: String,
        text: String,
        speaker: String,
        timestamp_ms: u64,
    }
    let segments: Vec<Seg> = match serde_json::from_str(segments_json) {
        Ok(s) => s,
        Err(e) => {
            log::warn!("Failed to parse frontend transcript segments: {}", e);
            return (String::new(), context_scope::effective_window_seconds(window, &[]));
        }
    };

    let starts: Vec<u64> = segments
        .iter()
        .map(|s| routing::relative_ms(s.timestamp_ms as i64, start_ms))
        .collect();
    let window = match window {
        TranscriptWindow::Since(ms) => TranscriptWindow::Since(routing::relative_ms(ms, start_ms) as i64),
        other => other,
    };
    let effective_window = context_scope::effective_window_seconds(window, &starts);

    let text = context_scope::overlapping(&starts, window)
        .into_iter()
        .map(|i| &segments[i])
        .map(|s| {
            let label = match s.speaker.as_str() {
                "User" => "You",
                "Them" => "Them",
                other => other,
            };
            if include_segment_ids && !s.id.is_empty() {
                format!("[{}] {}: {}", s.id, label, s.text)
            } else {
                format!("[{}]: {}", label, s.text)
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    (text, effective_window)
}

/// Count total segments in the JSON, regardless of window filtering.
fn count_total_segments(segments_json: &str) -> usize {
    #[derive(serde::Deserialize)]
    #[allow(dead_code)]
    struct Seg { text: String }
    serde_json::from_str::<Vec<Seg>>(segments_json)
        .map(|s| s.len())
        .unwrap_or(0)
}

/// Document excerpts found by RAG retrieval for one request, plus the
/// metadata the AI Log shows.
#[derive(Default)]
struct RagRetrieval {
    /// Formatted excerpts for the prompt (empty when nothing matched).
    context_text: String,
    query: Option<String>,
    chunks: Vec<RagChunkInfo>,
    filtered: usize,
    total_candidates: usize,
}

/// Until when (unix ms) searches skip the embedder after it couldn't be
/// reached: each failed attempt costs ~2 s before the answer even starts.
static EMBEDDER_DOWN_UNTIL_MS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
const EMBEDDER_REST_MS: i64 = 60_000;

fn embedder_resting() -> bool {
    chrono::Utc::now().timestamp_millis() < EMBEDDER_DOWN_UNTIL_MS.load(std::sync::atomic::Ordering::Relaxed)
}

/// After a failed search: a connection failure rests the embedder for a while.
fn note_search_error(error: &str) {
    if error.contains("error sending request") || error.contains("onnect") {
        let until = chrono::Utc::now().timestamp_millis() + EMBEDDER_REST_MS;
        EMBEDDER_DOWN_UNTIL_MS.store(until, std::sync::atomic::Ordering::Relaxed);
        log::warn!("RAG: embedder unreachable, searches skipped for {} s", EMBEDDER_REST_MS / 1000);
    }
}

/// Search the indexed documents for `question_text` and the recent
/// transcript (`transcript_excerpt`), keeping the `top_k` best chunks.
async fn retrieve_rag(
    state: &AppState,
    question_text: Option<String>,
    transcript_excerpt: String,
    top_k: usize,
) -> Result<RagRetrieval, String> {
    let mut out = RagRetrieval::default();

    // Dual search: search with question alone, then with question+transcript, merge results.
    // This prevents transcript noise from drowning out a clear question match,
    // while still benefiting from transcript context when relevant.
    let has_question = question_text.is_some();
    let has_transcript = !transcript_excerpt.is_empty();

    // Skip the search when nothing is indexed: search_async embeds the query
    // via Ollama *before* touching the index, so an empty index still cost
    // 1–2 embed round trips (and possibly an Ollama model swap) on every
    // Assist/Ask before the LLM call started. If the status query fails, search anyway.
    let has_indexed_chunks = state.database.as_ref().map_or(false, |db| {
        db.lock()
            .ok()
            .and_then(|guard| rag::RagManager::get_status(guard.connection()).ok())
            .map_or(true, |status| status.total_chunks > 0)
    });

    if !(has_question || has_transcript) || !has_indexed_chunks || embedder_resting() {
        return Ok(out);
    }
    let (Some(rag_arc), Some(db_arc)) = (state.rag.as_ref(), state.database.as_ref()) else {
        return Ok(out);
    };

    let (mut config, embedder_url, embedding_model) = {
        let rag_guard = rag_arc.lock().map_err(|e| e.to_string())?;
        (rag_guard.config().clone(), rag_guard.embedder_url(), rag_guard.embedding_model())
    };
    config.top_k = top_k;

    let mut all_chunks: Vec<rag::search::ScoredChunk> = Vec::new();

    let mut keep = |kind: &str, result: Result<Vec<rag::search::ScoredChunk>, String>| match result {
        Ok(chunks) => all_chunks.extend(chunks),
        Err(e) => { log::warn!("RAG search ({kind}) failed: {}", e); note_search_error(&e); }
    };

    if let Some(ref q) = question_text {
        out.query = Some(q.clone());
        if has_transcript {
            // Search 1, question only (clean semantic match), and search 2,
            // question + transcript (contextual match), side by side: one
            // embedder round trip of waiting instead of two.
            let combined = format!("{}\n\n{}", q, transcript_excerpt);
            let (alone, with_context) = tokio::join!(
                rag::RagManager::search_async(db_arc, q, &config, &embedder_url, &embedding_model),
                rag::RagManager::search_async(db_arc, &combined, &config, &embedder_url, &embedding_model),
            );
            keep("question-only", alone);
            keep("combined", with_context);
        } else {
            keep("question-only", rag::RagManager::search_async(db_arc, q, &config, &embedder_url, &embedding_model).await);
        }
    } else if has_transcript {
        // No question at all — search with transcript only as last resort
        out.query = Some(transcript_excerpt.clone());
        keep("transcript-only", rag::RagManager::search_async(db_arc, &transcript_excerpt, &config, &embedder_url, &embedding_model).await);
    }

    // Deduplicate: keep highest normalized_score per chunk_id
    let mut best: std::collections::HashMap<String, rag::search::ScoredChunk> = std::collections::HashMap::new();
    for chunk in all_chunks {
        let entry = best.entry(chunk.chunk_id.clone()).or_insert(chunk.clone());
        if chunk.normalized_score > entry.normalized_score {
            *entry = chunk;
        }
    }
    let mut merged: Vec<rag::search::ScoredChunk> = best.into_values().collect();
    merged.sort_by(|a, b| b.normalized_score.partial_cmp(&a.normalized_score).unwrap_or(std::cmp::Ordering::Equal));
    merged.truncate(top_k);

    // Build metadata for AI log
    for c in &merged {
        out.chunks.push(RagChunkInfo {
            source: c.source_file.clone(),
            chunk_index: c.chunk_index,
            text: c.text.clone(),
            normalized_score: c.normalized_score,
            raw_score: c.score,
        });
    }
    out.total_candidates = top_k;
    if merged.len() < top_k {
        out.filtered = top_k - merged.len();
    }
    if !merged.is_empty() {
        out.context_text = rag::prompt_builder::build_rag_context(&merged, "");
    }
    Ok(out)
}

/// The last 500 characters of `text` (the RAG query's transcript context).
/// Most document text sent per request when RAG retrieval finds nothing
/// (~8k tokens): stateless providers resend it on every request.
const DOC_FALLBACK_CHARS: usize = 32_000;

/// Attached documents up to this size are sent whole instead of searched
/// (~20k tokens): a CV and a file of projects, all their facts in reach.
const WHOLE_DOCUMENTS_CHARS: usize = 80_000;

/// The attached documents' whole text when it is no more than
/// [`WHOLE_DOCUMENTS_CHARS`]; None when nothing is attached or it is larger.
fn whole_documents(state: &AppState) -> Option<String> {
    let text = state.context.as_ref()?.lock().ok()?.get_resources_context();
    fits_whole(text)
}

fn fits_whole(text: String) -> Option<String> {
    (!text.trim().is_empty() && text.chars().count() <= WHOLE_DOCUMENTS_CHARS).then_some(text)
}

/// The attached documents' text, capped at [`DOC_FALLBACK_CHARS`]; None when
/// nothing is attached.
fn attached_documents_fallback(state: &AppState) -> Option<String> {
    let text = state.context.as_ref()?.lock().ok()?.get_resources_context();
    cap_document_text(&text, DOC_FALLBACK_CHARS)
}

fn cap_document_text(text: &str, max_chars: usize) -> Option<String> {
    if text.trim().is_empty() {
        return None;
    }
    if text.chars().count() <= max_chars {
        return Some(text.to_string());
    }
    let head: String = text.chars().take(max_chars).collect();
    Some(format!("{head}

[… documents truncated — index them for full coverage]"))
}

fn tail_chars(text: &str, n: usize) -> String {
    let count = text.chars().count();
    text.chars().skip(count.saturating_sub(n)).collect()
}

/// The meeting scope of a request (the past meeting it names, else the
/// running meeting, else none: Utility) and that scope's close epoch, read
/// together so a meeting ending right after can't have its session
/// recreated by this request (see `MeetingSessions::ensure_current`).
fn request_scope(state: &AppState, past_meeting_id: Option<&str>) -> (SessionScope, u64) {
    if let Some(id) = past_meeting_id.filter(|id| !id.is_empty()) {
        let scope = SessionScope::Past(id.to_string());
        let epoch = state.meeting_sessions.epoch(&scope);
        return (scope, epoch);
    }
    // The epoch is read under the `live_meeting` lock: `end_meeting` clears
    // the live meeting before it closes the scope, so a request that still
    // sees the meeting holds the epoch from before the close.
    let live = state.live_meeting.lock().ok();
    let scope = match live.as_ref().and_then(|m| m.as_ref().map(|m| m.id.clone())) {
        Some(id) => SessionScope::Live(id),
        None => SessionScope::Utility,
    };
    let epoch = state.meeting_sessions.epoch(&scope);
    drop(live);
    (scope, epoch)
}

/// Where this request goes (see `choose_route`).
pub(crate) fn request_route(state: &AppState, mode: &str, scope: &SessionScope) -> Route {
    let active = state
        .llm
        .as_ref()
        .and_then(|l| l.lock().ok())
        .and_then(|r| r.active_provider_type().cloned());
    let Some(active) = active else {
        return Route::Stateless;
    };
    let cfg = state
        .claude_cli_config
        .read()
        .map(|c| c.clone())
        .unwrap_or_default();
    choose_route(&active, state.claude_health.get(), scope, mode, &cfg)
}

/// Fallback provider, model and display name for `config` (type only): the
/// API key comes from the credential store; the model is the configured
/// fallback model, else the provider's first listed model. The result is
/// cached until the provider, model or key changes.
async fn resolve_fallback(
    state: &AppState,
    mut config: ProviderConfig,
) -> Result<(Arc<tokio::sync::Mutex<Box<dyn LLMProvider>>>, String, String), String> {
    let provider_type = ProviderType::from_str(&config.provider_type).map_err(|e| e.to_string())?;
    if config.api_key.is_none() {
        config.api_key = state
            .credentials
            .as_ref()
            .and_then(|c| c.lock().ok())
            .and_then(|c| c.get_key(&config.provider_type).ok().flatten());
    }
    let configured = state
        .claude_cli_config
        .read()
        .ok()
        .and_then(|c| c.fallback_model.clone())
        .filter(|m| !m.trim().is_empty());
    let cache_key = (config.provider_type.clone(), configured.clone(), config.api_key.clone());
    if let Some(cached) = state.claude_fallback.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|c| c.key == cache_key)
            .map(|c| (c.provider.clone(), c.model.clone(), c.name.clone()))
    }) {
        return Ok(cached);
    }
    let provider = create_provider(&config)
        .map_err(|e| format!("Fallback provider {} unavailable: {}", provider_type.display_name(), e))?;
    let model = match configured {
        Some(model) => model,
        None => provider
            .list_models()
            .await
            .ok()
            .and_then(|models| models.into_iter().next())
            .map(|m| m.id)
            .ok_or_else(|| {
                format!("Fallback provider {} has no model to use", provider_type.display_name())
            })?,
    };
    let resolved = routing::CachedFallback {
        key: cache_key,
        provider: Arc::new(tokio::sync::Mutex::new(provider)),
        model,
        name: provider_type.display_name().to_string(),
    };
    let out = (resolved.provider.clone(), resolved.model.clone(), resolved.name.clone());
    if let Ok(mut slot) = state.claude_fallback.lock() {
        *slot = Some(resolved);
    }
    Ok(out)
}

/// Everything the Claude session path needs from a request.
pub(crate) struct SessionAssist<'a> {
    pub key: SessionKey,
    /// The scope's close epoch when the request chose it.
    pub epoch: u64,
    pub mode: &'a str,
    pub custom_question: Option<&'a str>,
    pub detected_question: Option<String>,
    pub transcript_segments: Option<&'a str>,
    /// The transcript scope the user picked (`None` = the action's default).
    pub scope: Option<&'a ResolvedScope>,
    pub task_instructions: String,
    pub include_rag: bool,
    pub include_instructions: bool,
    pub include_question: bool,
    pub rag_top_k: usize,
    pub temperature: f64,
    pub params: GenerationParams,
    pub cancel: Arc<CancelToken>,
}

/// A request a Claude session answered: what was sent, which model
/// answered, and the turn's result (text and tokens).
pub(crate) struct SessionAnswer {
    pub prompt: String,
    pub model: String,
    pub turn: TurnResult,
}

/// How the Claude session path ended.
pub(crate) enum SessionOutcome {
    /// Answered (`Some`), or stopped, closed, or failed with an error that
    /// is not an outage (already reported to the UI).
    Done(Result<Option<SessionAnswer>, String>),
    /// The session's context was full: answer this request statelessly.
    Stateless,
    /// Claude is unavailable (after one restart where it applies).
    Unavailable(AgentErrorKind, String),
}

/// Answer one request on the meeting's warm Claude session: only the
/// transcript the session has not seen goes out, with the action's own
/// prompt and presets as `## Task instructions`.
pub(crate) async fn session_assist(state: &AppState, app: &AppHandle, req: SessionAssist<'_>) -> SessionOutcome {
    let start = std::time::Instant::now();
    let SessionAssist { key, mode, params, cancel, .. } = &req;

    let live_start_ms = match &key.scope {
        SessionScope::Live(_) => state.live_meeting.lock().ok().and_then(|m| m.clone()).map(|m| m.start_ms).unwrap_or(0),
        _ => 0,
    };
    let (finals, interim) = match &key.scope {
        SessionScope::Live(_) => routing::split_interim(
            req.transcript_segments
                .map(|json| routing::segments_from_json(json, live_start_ms))
                .unwrap_or_default(),
        ),
        // The whole transcript is preloaded into a past-meeting session.
        _ => (Vec::new(), Vec::new()),
    };
    let interim_text = crate::llm::cli_agent::context::transcript_lines(&interim, false);

    let ready = state.meeting_sessions.ensure_current(key, req.epoch, || match &key.scope {
        SessionScope::Live(_) => Ok(crate::commands::meeting_commands::live_session_record(state, key.tier, &finals)),
        SessionScope::Past(id) => crate::commands::meeting_commands::past_session_record(state, id),
        SessionScope::Utility => Err("Utility requests have no meeting session".to_string()),
    });
    match ready {
        Ok(true) => {}
        // The meeting ended / its view was left since the request chose it.
        Ok(false) => return end_closed(app, params, start),
        Err(e) => {
            emit_error(app, params, &e);
            return SessionOutcome::Done(Err(e));
        }
    }
    let record = state.meeting_sessions.get(key).unwrap_or_default();

    // Documents over the preload cap: retrieve the relevant excerpts per request.
    let mut rag = RagRetrieval::default();
    if record.rag_mode && req.include_rag {
        let question_text = req
            .custom_question
            .filter(|q| !q.is_empty())
            .map(str::to_string)
            .or_else(|| req.detected_question.clone());
        let recent: String = finals
            .iter()
            .chain(&interim)
            .map(|s| format!("{}: {}", s.speaker, s.text))
            .collect::<Vec<_>>()
            .join("\n");
        match retrieve_rag(state, question_text, tail_chars(&recent, 500), req.rag_top_k).await {
            Ok(found) => rag = found,
            Err(e) => log::warn!("RAG retrieval for the Claude session failed: {e}"),
        }
    }
    // Bookmark suggestions cite segment ids: the session already holds every
    // line tagged with its id (preload and deltas), so nothing extra is sent.

    let session_key = routing::session_key_label(key);
    let rag_context = rag.context_text.clone();
    // The user's scope rides along as a short note (no section for the default).
    let scope_note = context_scope::session_scope_note(req.scope, live_start_ms).unwrap_or_default();
    let scope_label = ResolvedScope::label_of(req.scope);
    let compose = |new: &[Seg]| {
        routing::compose_delta(
            new,
            &[
                ("## Still being transcribed (may change)", interim_text.as_str()),
                ("## Relevant document excerpts", rag_context.as_str()),
                (context_scope::SCOPE_HEADER, scope_note.as_str()),
            ],
            &req.task_instructions,
            req.custom_question,
            req.detected_question.as_deref(),
        )
    };
    // What was sent and to which model, for the caller (saved chat, replay).
    let sent: std::sync::Mutex<Option<(String, String)>> = std::sync::Mutex::new(None);
    let on_sent = |prompt: &str, model: &str, new_count: usize| {
        if let Ok(mut slot) = sent.lock() {
            *slot = Some((prompt.to_string(), model.to_string()));
        }
        let _ = app.emit(
            "llm_stream_start",
            StreamStartPayload {
                mode: mode.to_string(),
                model: model.to_string(),
                provider: ProviderType::ClaudeCli.display_name().to_string(),
                system_prompt: record.system_prompt.clone(),
                user_prompt: prompt.to_string(),
                include_transcript: new_count > 0,
                include_rag: !rag.chunks.is_empty(),
                include_instructions: req.include_instructions,
                include_question: req.include_question,
                temperature: req.temperature,
                rag_query: rag.query.clone(),
                rag_chunks: rag.chunks.clone(),
                rag_chunks_filtered: rag.filtered,
                rag_total_candidates: rag.total_candidates,
                transcript_window_seconds: 0,
                transcript_segments_count: new_count,
                transcript_segments_total: finals.len(),
                request_id: params.request_id.clone(),
                session_key: Some(session_key.clone()),
                scope_label: scope_label.clone(),
            },
        );
    };
    // First words (from `start`, like the end's latency) and a once-per-request
    // thinking signal, across a restart's second attempt too.
    let timing = Arc::new(crate::llm::cli_agent::provider::StreamTiming::new(start));
    let make_on_delta = || -> OnDelta {
        let app = app.clone();
        let params = params.clone();
        let timing = timing.clone();
        Box::new(move |token: &str| {
            let thinking = timing.on_delta(token);
            if is_cancelled(&params) {
                return;
            }
            if thinking {
                crate::llm::provider::emit_thinking(&app, &params);
            } else if !token.is_empty() {
                emit_token(&app, &params, token, None);
            }
        })
    };

    let result = routing::ask_meeting_session(
        &state.agent_sessions,
        &state.meeting_sessions,
        key,
        &finals,
        compose,
        on_sent,
        make_on_delta,
        cancel.clone(),
    )
    .await;

    match result {
        // A stopped stream already got its end from `cancel_generation`.
        _ if cancel.is_cancelled() => SessionOutcome::Done(Ok(None)),
        Ok(turn) => {
            state.claude_health.record_success();
            let total = turn.prompt_tokens() + turn.output_tokens;
            let usage = crate::llm::cli_agent::provider::stream_usage(&turn, timing.first_token_ms());
            crate::llm::provider::emit_end_with_usage(
                app,
                params,
                total,
                start.elapsed().as_millis() as u64,
                Some(usage),
            );
            let (prompt, model) = sent.lock().ok().and_then(|mut s| s.take()).unwrap_or_default();
            SessionOutcome::Done(Ok(Some(SessionAnswer { prompt, model, turn })))
        }
        Err(AskFailure::Cancelled) => SessionOutcome::Done(Ok(None)),
        // The meeting ended / its view was left mid-request: just end the
        // stream (no outage, no fallback).
        Err(AskFailure::Closed) => end_closed(app, params, start),
        // Part of the answer is already on screen: report, don't repeat it.
        Err(AskFailure::AfterOutput(e)) | Err(AskFailure::Error(e)) => {
            let message = e.to_string();
            emit_error(app, params, &message);
            SessionOutcome::Done(Err(message))
        }
        Err(AskFailure::ContextFull(e)) => {
            log::warn!("Claude session context full ({e}); answering this request statelessly");
            SessionOutcome::Stateless
        }
        Err(AskFailure::Unavailable(kind, e)) => SessionOutcome::Unavailable(kind, e.to_string()),
    }
}

/// A session request whose meeting closed: just end the stream (no outage,
/// no fallback).
fn end_closed(app: &AppHandle, params: &GenerationParams, start: std::time::Instant) -> SessionOutcome {
    let _ = app.emit(
        "llm_stream_end",
        StreamEndPayload {
            total_tokens: 0,
            latency_ms: start.elapsed().as_millis() as u64,
            request_id: params.request_id.clone(),
            cancelled: true,
            usage: None,
        },
    );
    SessionOutcome::Done(Ok(None))
}

/// Claude turned out unavailable for a session request: mark it so and
/// return the fallback route (the same decision as for a request arriving
/// while Claude is down), or report the outage when no fallback is set.
pub(crate) fn route_after_outage(
    state: &AppState,
    app: &AppHandle,
    mode: &str,
    scope: &SessionScope,
    kind: AgentErrorKind,
    reason: &str,
    params: &GenerationParams,
) -> Result<Route, String> {
    log::warn!("Claude unavailable ({reason}); falling back");
    state.claude_health.mark_unavailable(kind);
    match request_route(state, mode, scope) {
        fallback @ Route::Fallback(_) => Ok(fallback),
        _ => {
            // No fallback to switch to: a usage limit is still announced once
            // per outage (empty `provider` = nothing took over).
            if kind == AgentErrorKind::RateLimited && state.claude_health.take_fallback_notice() {
                let _ = app.emit(
                    routing::FALLBACK_EVENT,
                    AgentFallbackPayload {
                        reason: routing::reason_label(kind).to_string(),
                        provider: String::new(),
                    },
                );
            }
            let message = format!("Claude unavailable ({}): {}", routing::reason_label(kind), reason);
            emit_error(app, params, &message);
            Err(message)
        }
    }
}

/// The provider for today's full-prompt path, with its model, display name
/// and type: the fallback provider on [`Route::Fallback`] (announcing the
/// outage once with `agent_fallback`), else the active provider.
pub(crate) async fn stateless_provider(
    state: &AppState,
    app: &AppHandle,
    route: &Route,
    params: &GenerationParams,
) -> Result<(Arc<tokio::sync::Mutex<Box<dyn LLMProvider>>>, String, String, Option<ProviderType>), String> {
    match route {
        Route::Fallback(config) => match resolve_fallback(state, config.clone()).await {
            Ok((provider, model, name)) => {
                if state.claude_health.take_fallback_notice() {
                    let reason = match state.claude_health.get() {
                        ClaudeHealth::Unavailable(kind) => routing::reason_label(kind),
                        ClaudeHealth::Healthy => "unavailable",
                    };
                    let _ = app.emit(
                        routing::FALLBACK_EVENT,
                        AgentFallbackPayload {
                            reason: reason.to_string(),
                            provider: name.clone(),
                        },
                    );
                }
                let provider_type = ProviderType::from_str(&config.provider_type).ok();
                Ok((provider, model, name, provider_type))
            }
            Err(message) => {
                emit_error(app, params, &message);
                Err(message)
            }
        },
        _ => {
            let llm = state
                .llm
                .as_ref()
                .ok_or_else(|| "LLM router not initialized".to_string())?;
            let router = llm
                .lock()
                .map_err(|e| format!("Failed to lock LLM router: {}", e))?;

            let provider = router
                .get_provider()
                .map_err(|e| format!("No active LLM provider: {}", e))?;

            let model_name = router.active_model().to_string();
            if model_name.is_empty() {
                return Err("No active model selected".to_string());
            }

            let ptype = router
                .active_provider_type()
                .map(|pt| pt.display_name().to_string())
                .unwrap_or_else(|| "Unknown".to_string());

            Ok((provider, model_name, ptype, router.active_provider_type().cloned()))
        }
    }
}

#[command]
pub async fn generate_assist(
    mode: String,
    custom_question: Option<String>,
    transcript_segments: Option<String>,
    request_id: Option<String>,
    past_meeting_id: Option<String>,
    scope: Option<ResolvedScope>,
    answer_style: Option<String>,
    earlier_answers: Option<String>,
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    // The user's transcript scope (`scope` names the session scope below).
    let user_scope = scope;
    // Every stream carries a request id so listeners can tell streams apart.
    let request_id = request_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());

    // Extract what we need from the intelligence engine under its lock
    let (generation_guard, last_question, cancel_token, action_config_snapshot, composed_instructions, presets) = {
        let intel = state
            .intelligence
            .as_ref()
            .ok_or_else(|| "Intelligence engine not initialized".to_string())?;
        let engine = intel
            .lock()
            .map_err(|e| format!("Failed to lock intelligence engine: {}", e))?;

        // The guard releases the engine on every exit path (early returns included),
        // and only once this function, and so `stream_completion`, has finished.
        // It covers the Claude session path and the fallback alike.
        let guard = engine
            .begin_generation(&request_id)
            .ok_or_else(|| "Generation already in progress".to_string())?;

        // Look up per-action config
        let action_cfg = engine.get_action_config(&mode).cloned();
        let global_defaults = engine.get_action_configs().global_defaults.clone();

        // Compose instructions from AllActionConfigs (reliable path — same sync as system prompts)
        let all_configs = engine.get_action_configs();
        let composed = compose_instructions(
            &all_configs.instruction_presets,
            &all_configs.custom_instructions,
        );
        // Presets alone: in a Claude session the custom text is in the session prompt.
        let presets = compose_instructions(&all_configs.instruction_presets, "");

        let question = engine.last_detected_question().cloned();
        let cancel = guard.cancel_token();

        (guard, question, cancel, (action_cfg, global_defaults), composed, presets)
    };

    let (action_cfg, global_defaults) = action_config_snapshot;

    // Compute include_question early for effective_question logic
    let include_question = action_cfg.as_ref().map(|c| c.include_detected_question).unwrap_or(true);

    // Construct effective question for the Detected Question prompt section.
    // custom_question (user-typed or user-clicked) is ALWAYS used if provided — it's explicit input.
    // Auto-detected questions are only used when include_detected_question is true.
    let effective_question = if let Some(ref cq) = custom_question {
        // User explicitly provided a question (Ask mode typed text, or clicked a specific question)
        Some(crate::intelligence::question_detector::DetectedQuestion {
            text: cq.clone(),
            confidence: 1.0,
            timestamp_ms: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            source: "user-selected".to_string(),
        })
    } else if include_question {
        // No custom question — use auto-detected question if the action's toggle allows it
        last_question
    } else {
        // Action has include_detected_question=false and no custom question
        None
    };

    // Resolve per-action settings
    // Read default top-K from RagConfig (Context Strategy) — single source of truth
    let rag_default_top_k = state.rag.as_ref()
        .and_then(|r| r.lock().ok())
        .map(|r| r.config().top_k)
        .unwrap_or(5);
    let rag_top_k = action_cfg.as_ref().and_then(|c| c.rag_top_k).unwrap_or(rag_default_top_k);

    let include_rag = action_cfg.as_ref().map(|c| c.include_rag_chunks).unwrap_or(true);
    let include_transcript = action_cfg.as_ref().map(|c| c.include_transcript).unwrap_or(true);
    // include_question already computed above
    let include_instructions = action_cfg.as_ref().map(|c| c.include_custom_instructions).unwrap_or(true);

    // Build generation params from per-action overrides or global defaults
    let temperature = action_cfg
        .as_ref()
        .and_then(|c| c.temperature)
        .unwrap_or(global_defaults.temperature);

    // ── Route: warm Claude session, fallback provider, or stateless ──
    let (scope, epoch) = request_scope(&state, past_meeting_id.as_deref());
    // A live answer (not one about a past meeting) is kept short.
    let live = past_meeting_id.as_deref().map_or(true, str::is_empty);
    let mut route = request_route(&state, &mode, &scope);

    if let Route::ClaudeSession(key) = &route {
        // The action's own prompt (or the mode template) and presets travel in
        // the user message; the scenario prompt is the session's system prompt.
        let action_prompt = with_live_brevity(
            action_cfg
                .as_ref()
                .map(|c| c.system_prompt.clone())
                .unwrap_or_else(|| crate::intelligence::prompt_templates::get_system_prompt(&mode).to_string()),
            &mode,
            live,
            answer_style.as_deref(),
        );
        // The job applied for in this interview: the meeting's, not the settings'.
        let action_prompt = with_interview(action_prompt, &mode, &current_interview(&state));
        let presets = live_instructions(presets, &mode, live);
        let task_instructions = if include_instructions && !presets.is_empty() {
            format!("{}\n\n{}", action_prompt, presets)
        } else {
            action_prompt
        };
        let task_instructions = language_for(&mode, task_instructions, &interview_language(&state));
        let task_instructions = match earlier_answers.as_deref().filter(|_| live) {
            Some(earlier) if !earlier.trim().is_empty() => with_earlier_answers(task_instructions, Some(earlier)),
            _ => task_instructions,
        };
        let req = SessionAssist {
            key: key.clone(),
            epoch,
            mode: &mode,
            custom_question: custom_question.as_deref(),
            detected_question: if custom_question.is_none() {
                effective_question.as_ref().map(|q| q.text.clone())
            } else {
                None
            },
            transcript_segments: transcript_segments.as_deref(),
            scope: user_scope.as_ref(),
            task_instructions,
            include_rag,
            include_instructions,
            include_question,
            rag_top_k,
            temperature,
            params: GenerationParams {
                temperature: None,
                max_tokens: None,
                cache_name: None,
                enable_web_search: false,
                request_id: Some(request_id.clone()),
                silent: false,
                cancel: Some(cancel_token.clone()),
            },
            cancel: cancel_token.clone(),
        };
        match session_assist(&state, &app_handle, req).await {
            SessionOutcome::Done(result) => {
                // Release the engine only now that the stream has fully stopped.
                drop(generation_guard);
                return result.map(|_| ());
            }
            SessionOutcome::Stateless => route = Route::Stateless,
            SessionOutcome::Unavailable(kind, reason) => {
                let params = GenerationParams {
                    request_id: Some(request_id.clone()),
                    cancel: Some(cancel_token.clone()),
                    ..GenerationParams::default()
                };
                route = route_after_outage(&state, &app_handle, &mode, &scope, kind, &reason, &params)?;
            }
        }
    }

    // ── Today's stateless full-prompt path (active or fallback provider) ──

    // Determine transcript window: per-action override or global default,
    // unless the user picked a scope for this request.
    let action_window_seconds = default_window_seconds(
        &mode,
        action_cfg.as_ref().and_then(|c| c.transcript_window_seconds),
        global_defaults.transcript_window_seconds,
    );
    let window = context_scope::stateless_window(user_scope.as_ref(), action_window_seconds);
    let mut window_seconds = match window {
        TranscriptWindow::Seconds(secs) => secs,
        // No frontend segments to measure from (legacy buffer): the whole meeting.
        TranscriptWindow::Since(_) => 0,
    };

    // Build transcript from frontend segments (universal — works with any STT engine).
    // The frontend transcript store is the single source of truth.
    // Falls back to engine buffer only if frontend didn't send segments.
    let include_segment_ids = mode == "BookmarkSuggestions";
    let mut transcript_text = if let Some(ref segs) = transcript_segments {
        let start_ms = state
            .live_meeting
            .lock()
            .ok()
            .and_then(|m| m.as_ref().map(|m| m.start_ms))
            .unwrap_or(0);
        let (text, effective) = build_transcript_from_segments(segs, window, include_segment_ids, start_ms);
        window_seconds = effective;
        text
    } else {
        // Legacy fallback: read from backend buffer
        let intel = state.intelligence.as_ref()
            .ok_or_else(|| "Intelligence engine not initialized".to_string())?;
        let engine = intel.lock().map_err(|e| e.to_string())?;
        if window_seconds == 0 {
            engine.get_all_transcript()
        } else {
            engine.transcript_buffer.get_recent_text(window_seconds)
        }
    };

    // Prepend speaker context from active scenario (if set) before transcript
    if let Ok(scenario) = state.active_scenario.read() {
        if !scenario.speaker_context.is_empty() && !transcript_text.is_empty() {
            transcript_text = format!("{}\n\n{}", scenario.speaker_context, transcript_text);
        }
    }
    // The answers shown so far, after the transcript: the projects already
    // told, so the next answer tells another. (After it, the documents before
    // it stay the same text and the provider's prompt cache keeps them.)
    let transcript_text = with_earlier_answers(transcript_text, earlier_answers.as_deref().filter(|_| live));

    let total_segments = transcript_segments.as_ref()
        .map(|s| count_total_segments(s))
        .unwrap_or(0);
    let included_segments = transcript_text.lines()
        .filter(|l| l.starts_with("["))
        .count();

    // Resolve base system prompt: per-action config > active scenario > hardcoded template.
    // Active scenario is set by the frontend at meeting start based on the selected AI scenario.
    let base_system_prompt = action_cfg
        .as_ref()
        .map(|c| c.system_prompt.clone())
        .unwrap_or_else(|| {
            // Check if the active scenario has a system prompt set
            let scenario_prompt = state.active_scenario.read().ok().and_then(|s| {
                if s.system_prompt.is_empty() { None } else { Some(s.system_prompt.clone()) }
            });
            scenario_prompt.unwrap_or_else(|| {
                crate::intelligence::prompt_templates::get_system_prompt(&mode).to_string()
            })
        });

    let base_system_prompt = with_live_brevity(base_system_prompt, &mode, live, answer_style.as_deref());
    // The job applied for in this interview: the meeting's, not the settings'.
    let base_system_prompt = with_interview(base_system_prompt, &mode, &current_interview(&state));

    // Append composed instructions (tone + format + length + custom text) to system prompt.
    // These are behavioral directives that belong in the system context, not as reference materials.
    let composed_instructions = live_instructions(composed_instructions, &mode, live);
    let system_prompt = if include_instructions && !composed_instructions.is_empty() {
        format!("{}\n\nAdditional Instructions: {}", base_system_prompt, composed_instructions)
    } else {
        base_system_prompt
    };
    let system_prompt = language_for(&mode, system_prompt, &interview_language(&state));

    // Get the LLM provider and model info: the fallback provider when Claude
    // is unavailable, else the active one.
    let (provider_arc, model, provider_name, provider_type) = {
        let params = GenerationParams {
            request_id: Some(request_id.clone()),
            cancel: Some(cancel_token.clone()),
            ..GenerationParams::default()
        };
        stateless_provider(&state, &app_handle, &route, &params).await?
    };

    // Check for active Gemini context cache — only applies when Gemini is the provider
    let active_cache_name = if provider_type == Some(ProviderType::Gemini) {
        state.gemini_cache
            .lock()
            .ok()
            .and_then(|slot| slot.as_ref().map(|c| c.name.clone()))
    } else {
        None
    };

    let enable_web_search = action_cfg.as_ref().map(|c| c.web_search).unwrap_or(false);

    let params = GenerationParams {
        temperature: Some(temperature),
        max_tokens: None,
        cache_name: active_cache_name.clone(),
        enable_web_search,
        request_id: Some(request_id),
        silent: false,
        cancel: Some(cancel_token.clone()),
    };

    // When Gemini cache is active, skip RAG entirely — no Ollama embed needed.
    // The full context is already cached on Gemini servers.
    // Note: we don't check config.enabled here — the action-level include_rag
    // toggle is the user's intent. If they enabled RAG for this action and have
    // indexed files, we should search. (config.enabled defaults to false and is
    // inconsistently set, while Test Knowledge Base ignores it entirely.)
    // Documents small enough go in whole (a CV, a file of projects): every
    // project and figure is there, not a few passages a search picked, and
    // no embedding round trip delays the answer. The same text each time,
    // so the provider's prompt cache keeps it cheap.
    let whole_documents = if include_rag && active_cache_name.is_none() {
        whole_documents(&state)
    } else {
        None
    };
    let mut rag = if let Some(docs) = whole_documents {
        RagRetrieval { context_text: docs, ..RagRetrieval::default() }
    } else if include_rag && active_cache_name.is_none() {
        // RAG query sources (priority: custom_question > effective_question > transcript)
        // custom_question is what the user typed (Ask mode) or the clicked question (Assist mode)
        // effective_question is the auto-detected question from the meeting
        let question_text = custom_question.as_deref()
            .filter(|q| !q.is_empty())
            .map(|q| q.to_string())
            .or_else(|| effective_question.as_ref().map(|q| q.text.clone()));
        // A stop lands at once: the search can take seconds (an unreachable
        // embedder), and Auto-Answer's next answer is refused until this one lets go.
        tokio::select! {
            biased;
            _ = cancel_token.cancelled() => {
                drop(generation_guard);
                return Ok(());
            }
            rag = retrieve_rag(&state, question_text, tail_chars(&transcript_text, 500), rag_top_k) => rag?,
        }
    } else {
        RagRetrieval::default()
    };
    // Nothing retrieved (no index yet, Ollama unreachable, or no match): include
    // the attached documents directly so the AI still has the meeting context.
    if include_rag && active_cache_name.is_none() && rag.context_text.is_empty() {
        if let Some(docs) = attached_documents_fallback(&state) {
            rag.context_text = docs;
        }
    }

    let context_text = rag.context_text;
    let include_context = !context_text.is_empty();

    // Run the generation asynchronously
    let mode_clone = mode.clone();
    let result = IntelligenceEngine::generate_assist(
        &system_prompt,
        &mode_clone,
        custom_question.as_deref(),
        transcript_text,
        effective_question,
        context_text,
        include_context,
        include_transcript,
        include_question,
        include_rag,
        include_instructions,
        provider_arc,
        model,
        provider_name,
        params,
        temperature,
        rag.query,
        rag.chunks,
        rag.filtered,
        rag.total_candidates,
        window_seconds,
        included_segments,
        total_segments,
        ResolvedScope::label_of(user_scope.as_ref()),
        app_handle,
        cancel_token,
    )
    .await;

    // Release the engine only now that the stream has fully stopped.
    drop(generation_guard);

    result
}

/// Stops the answer being generated. With `request_id`, only that answer: if
/// another one is running instead, it is left alone.
#[command]
pub async fn cancel_generation(
    request_id: Option<String>,
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let intel = state
        .intelligence
        .as_ref()
        .ok_or_else(|| "Intelligence engine not initialized".to_string())?;

    let engine = intel
        .lock()
        .map_err(|e| format!("Failed to lock intelligence engine: {}", e))?;

    // Only sets the flag: providers stop at the next chunk and the generation guard is
    // released when `generate_assist` returns. The cancelled end event is emitted here so
    // the UI settles immediately, tagged with the in-flight request id.
    let in_flight = match request_id.as_deref() {
        Some(id) => engine.cancel_request(id),
        None => engine.cancel(),
    };
    drop(engine);

    if let Some(request_id) = in_flight {
        let _ = app_handle.emit(
            "llm_stream_end",
            StreamEndPayload {
                total_tokens: 0,
                latency_ms: 0,
                request_id: Some(request_id),
                cancelled: true,
                usage: None,
            },
        );
    }
    log::info!("Generation cancelled");
    Ok(())
}

#[command]
pub async fn set_auto_trigger(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let intel = state
        .intelligence
        .as_ref()
        .ok_or_else(|| "Intelligence engine not initialized".to_string())?;

    let engine = intel
        .lock()
        .map_err(|e| format!("Failed to lock intelligence engine: {}", e))?;

    engine.set_auto_trigger(enabled);
    log::info!("Auto-trigger set to: {}", enabled);
    Ok(())
}

#[command]
pub async fn set_context_window_seconds(
    seconds: u64,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let intel = state
        .intelligence
        .as_ref()
        .ok_or_else(|| "Intelligence engine not initialized".to_string())?;

    let mut engine = intel
        .lock()
        .map_err(|e| format!("Failed to lock intelligence engine: {}", e))?;

    engine.set_context_window(seconds);
    log::info!("Context window set to: {}s", seconds);
    Ok(())
}

/// Push a transcript segment to the intelligence engine's buffer.
/// Called from the frontend when Web Speech API produces results.
#[command]
pub async fn push_transcript(
    text: String,
    speaker: String,
    timestamp_ms: u64,
    is_final: bool,
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let intel = state
        .intelligence
        .as_ref()
        .ok_or_else(|| "Intelligence engine not initialized".to_string())?;

    let mut engine = intel
        .lock()
        .map_err(|e| format!("Failed to lock intelligence engine: {}", e))?;

    // Clone text and speaker before they are moved into push_transcript
    let text_clone = text.clone();
    let speaker_clone = speaker.clone();

    let questions = engine.push_transcript(text, speaker, timestamp_ms, is_final);

    // Emit question detected events
    for q in questions {
        let payload = serde_json::json!({
            "text": q.text,
            "confidence": q.confidence,
            "timestamp_ms": q.timestamp_ms,
            "source": q.source,
        });
        let _ = app_handle.emit("question_detected", &payload);
    }

    // Feed transcript to RAG indexer if enabled
    if is_final {
        if let Some(rag_arc) = state.rag.as_ref() {
            if let Ok(mut rag_mgr) = rag_arc.lock() {
                if rag_mgr.config().enabled && rag_mgr.config().include_transcript {
                    if let Some(indexer) = rag_mgr.transcript_indexer_mut() {
                        indexer.push_segment(&text_clone, &speaker_clone, timestamp_ms);
                    }
                }
            }
        }
    }

    Ok(())
}

/// Update action configs from the frontend.
/// Frontend is the source of truth — this syncs to backend IntelligenceEngine.
#[command]
pub async fn update_action_configs(
    configs_json: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let configs: AllActionConfigs = serde_json::from_str(&configs_json)
        .map_err(|e| format!("Failed to parse action configs: {}", e))?;

    let intel = state
        .intelligence
        .as_ref()
        .ok_or_else(|| "Intelligence engine not initialized".to_string())?;

    let mut engine = intel
        .lock()
        .map_err(|e| format!("Failed to lock intelligence engine: {}", e))?;

    // Also sync global defaults to intelligence engine settings
    engine.set_auto_trigger(configs.global_defaults.auto_trigger);
    engine.set_context_window(configs.global_defaults.transcript_window_seconds);

    engine.set_action_configs(configs);

    log::info!("Action configs updated from frontend");
    Ok(())
}

/// Set the active scenario prompts from the frontend (called at meeting start).
/// The intelligence pipeline reads these for scenario-aware prompt assembly.
#[command]
pub async fn set_active_scenario(
    system_prompt: String,
    summary_prompt: String,
    question_detection_prompt: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut scenario = state.active_scenario.write()
        .map_err(|e| format!("Failed to lock active scenario: {}", e))?;
    scenario.system_prompt = system_prompt;
    scenario.summary_prompt = summary_prompt;
    scenario.question_detection_prompt = question_detection_prompt;
    log::info!("Active scenario updated (system_prompt len={}, summary_prompt len={})",
        scenario.system_prompt.len(), scenario.summary_prompt.len());
    Ok(())
}

/// The interview this meeting is for (the job applied for), or "" for none.
/// Set at the meeting's start from the interview the user chose.
#[command]
pub async fn set_interview_context(context: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut scenario = state.active_scenario.write()
        .map_err(|e| format!("Failed to lock active scenario: {}", e))?;
    scenario.interview_context = context;
    log::info!("Interview context updated (len={})", scenario.interview_context.len());
    Ok(())
}

/// Update the speaker context within the active scenario.
/// Called by the frontend when speaker information changes during a meeting.
#[command]
pub async fn update_speaker_context(
    speaker_context: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut scenario = state.active_scenario.write()
        .map_err(|e| format!("Failed to lock active scenario: {}", e))?;
    scenario.speaker_context = speaker_context;
    log::info!("Speaker context updated (len={})", scenario.speaker_context.len());
    Ok(())
}

/// Get current action configs from the backend.
#[command]
pub async fn get_action_configs(
    state: State<'_, AppState>,
) -> Result<String, String> {
    let intel = state
        .intelligence
        .as_ref()
        .ok_or_else(|| "Intelligence engine not initialized".to_string())?;

    let engine = intel
        .lock()
        .map_err(|e| format!("Failed to lock intelligence engine: {}", e))?;

    let configs = engine.get_action_configs();
    serde_json::to_string(configs)
        .map_err(|e| format!("Failed to serialize action configs: {}", e))
}

/// The meeting-view actions (summary, action items, bookmark suggestions)
/// cover the whole meeting unless their action sets a window; other actions
/// fall back to the global window.
fn default_window_seconds(mode: &str, action_window: Option<u64>, global_window: u64) -> u64 {
    let whole_meeting = matches!(mode, "MeetingSummary" | "ActionItemsExtraction" | "BookmarkSuggestions");
    action_window.unwrap_or(if whole_meeting { 0 } else { global_window })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meeting_view_actions_default_to_whole_meeting() {
        assert_eq!(default_window_seconds("MeetingSummary", None, 300), 0);
        assert_eq!(default_window_seconds("ActionItemsExtraction", None, 300), 0);
        assert_eq!(default_window_seconds("BookmarkSuggestions", None, 300), 0);
        assert_eq!(default_window_seconds("MeetingSummary", Some(120), 300), 120);
        assert_eq!(default_window_seconds("Assist", None, 300), 300);
    }

    #[test]
    fn small_documents_go_whole() {
        assert_eq!(fits_whole("## CV\nArchitecte".to_string()).as_deref(), Some("## CV\nArchitecte"));
        assert_eq!(fits_whole("  ".to_string()), None);
        assert_eq!(fits_whole("a".repeat(WHOLE_DOCUMENTS_CHARS + 1)), None);
    }

    #[test]
    fn document_fallback_is_capped() {
        assert_eq!(cap_document_text("  
", 10), None);
        assert_eq!(cap_document_text("short doc", 10).as_deref(), Some("short doc"));
    }

    #[test]
    fn the_answer_language_is_the_interview_language_whatever_the_saved_prompts_say() {
        // A saved action prompt carrying its own rule, and custom instructions after it.
        let saved = format!("{} Be concise.\n\nAdditional Instructions: Formal tone.", crate::intelligence::prompt_templates::ASSIST_PROMPT);
        let p = with_answer_language(&saved, "fr-FR");
        assert!(!p.contains("same language used in the conversation transcript"));
        assert!(p.ends_with("IMPORTANT: Write the answer in French, the language of the interview, even when the documents are in another language. Only if the interviewer clearly speaks another language in the transcript, answer in theirs."));
        assert!(p.contains("Formal tone."));
        assert_eq!(p.matches("IMPORTANT:").count(), 1);
        assert!(with_answer_language("Base.", "en-GB").contains("in English"));
        // Unknown or unset: the conversation's language.
        assert!(with_answer_language("Base.", "").ends_with("Respond in the same language used in the conversation transcript."));
        assert_eq!(language_name("vi-VN"), Some("Vietnamese"));
        // The interview's job: added for answers, not for JSON-only modes, nothing without one.
        assert_eq!(with_interview("Base.".to_string(), "Assist", "The job: architect."), "Base.\n\nThe job: architect.");
        assert_eq!(with_interview("Base.".to_string(), "BookmarkSuggestions", "The job: architect."), "Base.");
        assert_eq!(with_interview("Base.".to_string(), "Assist", "  "), "Base.");
        // JSON-only modes get no prose rule.
        assert_eq!(language_for("BookmarkSuggestions", "JSON only.".to_string(), "fr-FR"), "JSON only.");
        assert!(language_for("Recap", "Sum up.".to_string(), "fr-FR").contains("in French"));
    }

    #[test]
    fn earlier_answers_follow_the_transcript_under_their_own_heading() {
        let text = with_earlier_answers("Them: Tell me about a project.".to_string(), Some("- At Intact, I cut submission time.\n"));
        assert_eq!(
            text,
            format!("Them: Tell me about a project.\n\n{EARLIER_ANSWERS_HEADING}\n- At Intact, I cut submission time.\n\n{EARLIER_ANSWERS_RULE}")
        );
        // Nothing shown yet: the text as it was.
        assert_eq!(with_earlier_answers("Them: Hi.".to_string(), None), "Them: Hi.");
        assert_eq!(with_earlier_answers("Them: Hi.".to_string(), Some("  ")), "Them: Hi.");
        // No transcript: the answers alone.
        assert_eq!(with_earlier_answers(String::new(), Some("- One")), format!("{EARLIER_ANSWERS_HEADING}\n- One\n\n{EARLIER_ANSWERS_RULE}"));
    }

    #[test]
    fn live_answers_are_to_the_point_with_context() {
        let p = with_live_brevity("Base.".to_string(), "Assist", true, None);
        assert!(p.starts_with("Base.") && p.contains("to the point") && p.contains("enough context") && p.contains("Choose the layout"));
        // Technical terms, abbreviations spelt out in parentheses.
        assert!(p.contains("technical terms") && p.contains("full term in parentheses"));
        // Spoken like a person, with figures (estimated ones flagged in the notes).
        assert!(p.contains("say it out loud") && p.contains("concrete figures") && p.contains("estimé"));
        // No keywords line: the notes replace it.
        let cued = with_live_brevity(format!("Base. {CUE_CARD_INSTRUCTION}"), "Assist", true, None);
        assert!(!cued.contains(CUE_CARD_INSTRUCTION));
        let presets = format!("Friendly tone. {CUE_CARD_INSTRUCTION}");
        assert_eq!(live_instructions(presets.clone(), "Assist", true), "Friendly tone.");
        assert_eq!(live_instructions(presets.clone(), "Recap", true), presets);
        // Format and length: the live layout sets them; the custom text keeps its lines.
        let composed = "Formal tone. Use paragraphs. Standard length responses. Mes projets :\n- un\n- deux".to_string();
        assert_eq!(live_instructions(composed.clone(), "Assist", true), "Formal tone.   Mes projets :\n- un\n- deux");
        assert_eq!(live_instructions(composed.clone(), "Assist", false), composed);
        // The newest question, from the user's own projects.
        assert!(p.contains("never answer them again") && p.contains("user's own experience"));
        assert!(p.contains("Vary the projects") && p.contains("prepared answers"));
        // Another situation: another project and context; the best fit from any role, not the latest by default.
        assert!(p.contains("\"une autre situation\"") && p.contains("tell a different project in a different context"));
        assert!(p.contains("from any role in the CV") && p.contains("the most recent one is not a default"));
        assert!(!p.contains("most recent role (the latest position in the CV)"));
        // The answers already shown name the projects told: the next one tells another.
        assert!(p.contains("\"Answers Already Given in This Interview\"") && p.contains("tell a project none of them used"));
        assert!(!p.contains("vingtaine de systèmes, environ deux heures par recherche"));
        assert!(p.contains("one thread of ideas"));
        assert!(p.contains("doesn't know the user's projects"));
        // The length asked overrides the layout; a situation imagined when none fits, flagged.
        assert!(p.contains("\"en une phrase\"") && p.contains("situation imaginée"));
        // A question on what the user lived is told as a past situation, never as steps to take.
        assert!(p.contains("\"avez-vous déjà\"") && p.contains("\"comment avez-vous géré\"") && p.contains("\"donnez-moi un exemple\""));
        assert!(p.contains("in the past tense") && p.contains("Never turn it into steps, recommendations"));
        assert!(p.contains("\"parlez-moi d'une fois\"") && p.contains("\"que feriez-vous si\""));
        // Shown by a real project with its context, never a vague mention.
        assert!(p.contains("Show it by example, in every answer") && p.contains("\"sur un mandat\""));
        assert!(p.contains("the real project that shows it (\"For example, at …\", in the language of the answer"));
        // No French phrase forced into an answer in another language.
        assert!(p.contains("say \"for example\" in the language of the answer") && !p.contains("(\"Par exemple, à …\""));
        // Facts about the user are never estimated, and design-only projects aren't told as delivered.
        assert!(p.contains("Facts about the user themself") && p.contains("are never estimated"));
        assert!(p.contains("was not delivered") && p.contains("tell a delivered or reported project"));
        // A stronger context around the real facts, imagined details flagged.
        assert!(p.contains("Build a stronger context around it") && p.contains("≈ contexte enrichi"));
        // The interviewer's advice and hints, from the whole conversation.
        assert!(p.contains("what the interviewer has shown they want") && p.contains("holds for the rest of the interview"));
        let points = with_live_brevity("Base.".to_string(), "WhatToSay", true, Some("points"));
        assert!(points.contains("bullet points, each under 22 words") && !points.contains("story"));
        assert!(points.contains("not a generic method with an example tacked on"));
        let story = with_live_brevity("Base.".to_string(), "Assist", true, Some("story"));
        assert!(story.contains("story told in the first person and in the past tense, in 5 or 6") && story.contains("No bullet points"));
        assert!(story.contains("no list of steps or recommendations"));
        assert!(story.contains("---NOTES---"));
        // Not for other actions, nor for questions about a past meeting.
        assert_eq!(with_live_brevity("Base.".to_string(), "Recap", true, Some("story")), "Base.");
        assert_eq!(with_live_brevity("Base.".to_string(), "Assist", false, None), "Base.");
        let capped = cap_document_text(&"é".repeat(25), 10).unwrap();
        assert!(capped.starts_with(&"é".repeat(10)));
        assert!(!capped.starts_with(&"é".repeat(11)));
        assert!(capped.ends_with("index them for full coverage]"));
    }

    const SEGS: &str = r#"[
        {"id":"a","text":"Intro","speaker":"User","timestamp_ms":1000},
        {"id":"b","text":"A long merged answer","speaker":"Them","timestamp_ms":100000},
        {"id":"c","text":"Next","speaker":"User","timestamp_ms":290000}
    ]"#;

    #[test]
    fn stateless_transcript_keeps_segments_overlapping_the_window() {
        // 60 s before the newest segment = 230 s: "b" began earlier but ran until 290 s.
        let (text, window) = build_transcript_from_segments(SEGS, TranscriptWindow::Seconds(60), false, 0);
        assert_eq!(text, "[Them]: A long merged answer\n[You]: Next");
        assert_eq!(window, 60);
        let (text, window) = build_transcript_from_segments(SEGS, TranscriptWindow::Seconds(0), true, 0);
        assert_eq!(text.lines().count(), 3);
        assert!(text.starts_with("[a] You: Intro"));
        assert_eq!(window, 0);
    }

    #[test]
    fn stateless_transcript_since_a_time_reports_the_effective_window() {
        let (text, window) = build_transcript_from_segments(SEGS, TranscriptWindow::Since(200_000), false, 0);
        assert_eq!(text, "[Them]: A long merged answer\n[You]: Next");
        assert_eq!(window, 90);
        let (text, _) = build_transcript_from_segments("not json", TranscriptWindow::Since(0), false, 0);
        assert!(text.is_empty());
    }

    #[test]
    fn stateless_since_cutoff_matches_stream_relative_and_epoch_segments() {
        // Meeting started at epoch START; "Them" is stamped relative to its
        // stream (whisper.cpp, Groq...), "You" in epoch ms (Web Speech).
        const START: i64 = 1_700_000_000_000;
        let segs = format!(
            r#"[
            {{"id":"a","text":"Early","speaker":"Them","timestamp_ms":10000}},
            {{"id":"a2","text":"Before","speaker":"Them","timestamp_ms":60000}},
            {{"id":"b","text":"Mine","speaker":"User","timestamp_ms":{}}},
            {{"id":"c","text":"Late","speaker":"Them","timestamp_ms":200000}}
        ]"#,
            START + 150_000
        );
        let (text, window) =
            build_transcript_from_segments(&segs, TranscriptWindow::Since(START + 120_000), false, START);
        // "Before" (60 s) runs until "Mine" (150 s), past the 120 s cutoff.
        assert_eq!(text, "[Them]: Before
[You]: Mine
[Them]: Late");
        assert_eq!(window, 80);
    }
}
