// Interview simulation: plays a list of interview questions against the live
// LLM with the same system prompt and user message the app builds for a live
// Assist answer, one after another, as if the user read each answer out. The
// answers are written to a JSON file to judge (which project each one tells,
// repeats, language, invented facts).
//
// Never runs with the other tests (it calls a paid API). Run it with:
//   SIM_INPUT=<input.json> cargo test --lib interview_simulation -- --ignored --nocapture
// The input JSON holds the user's own prompt settings and documents:
//   { "assist_prompt", "custom_instructions", "presets": {tone, format, length, cue, opinion},
//     "interview_context", "docs", "language", "model", "temperature",
//     "questions": [..], "earlier_answers": true|false, "out": "<output.json>" }
// The OpenAI key is read from the OS credential store, as the app does; it is
// never printed or written.

use serde::Deserialize;

use super::intelligence_commands::{
    compose_instructions, language_for, live_instructions, with_earlier_answers, with_interview, with_live_brevity,
};
use crate::credentials::CredentialManager;
use crate::intelligence::action_config::InstructionPresets;
use crate::intelligence::context_builder::ContextBuilder;
use crate::intelligence::question_detector::DetectedQuestion;

#[derive(Deserialize)]
struct SimInput {
    assist_prompt: String,
    #[serde(default)]
    custom_instructions: String,
    #[serde(default)]
    presets: InstructionPresets,
    #[serde(default)]
    interview_context: String,
    docs: String,
    #[serde(default = "default_language")]
    language: String,
    #[serde(default = "default_model")]
    model: String,
    #[serde(default)]
    temperature: Option<f64>,
    questions: Vec<String>,
    #[serde(default = "yes")]
    earlier_answers: bool,
    out: String,
}

fn default_language() -> String {
    "en-US".into()
}
fn default_model() -> String {
    "gpt-5.4-mini".into()
}
fn yes() -> bool {
    true
}

/// The system prompt of a live Assist answer, built as `generate_assist` does
/// on its stateless path (the action's prompt, the live rules, the interview,
/// the composed instructions, the language rule).
fn system_prompt(input: &SimInput) -> String {
    let base = with_live_brevity(input.assist_prompt.clone(), "Assist", true, None);
    let base = with_interview(base, "Assist", &input.interview_context);
    let composed = live_instructions(compose_instructions(&input.presets, &input.custom_instructions), "Assist", true);
    let prompt = if composed.is_empty() { base } else { format!("{base}\n\nAdditional Instructions: {composed}") };
    language_for("Assist", prompt, &input.language)
}

/// An answer's start as the overlay sends it in "Answers Already Given" (see src/lib/earlierAnswers.ts).
fn answer_start(answer: &str) -> String {
    let mut parts = answer.splitn(2, "---NOTES---");
    let body = parts.next().unwrap_or("");
    let notes: Vec<&str> = parts
        .next()
        .unwrap_or("")
        .lines()
        .map(|l| l.trim().trim_start_matches('-').trim())
        .filter(|l| !l.is_empty())
        .collect();
    let plain: String = body
        .lines()
        .filter(|l| !l.trim_start().starts_with('⚡'))
        .map(|l| l.trim().trim_start_matches(['-', '*', '•']).trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let plain = if notes.is_empty() { plain } else { format!("{plain} (notes: {})", notes.join("; ")) };
    let mut cut: String = plain.chars().take(700).collect();
    if cut.len() < plain.len() {
        if let Some(at) = cut.rfind(' ') {
            cut.truncate(at);
        }
        cut.push('…');
    }
    cut
}

async fn complete(client: &reqwest::Client, key: &str, model: &str, temperature: Option<f64>, system: &str, user: &str) -> Result<String, String> {
    let mut body = serde_json::json!({
        "model": model,
        "messages": [ { "role": "system", "content": system }, { "role": "user", "content": user } ],
    });
    if let Some(t) = temperature {
        body["temperature"] = serde_json::json!(t);
    }
    let resp = client
        .post("https://api.openai.com/v1/chat/completions")
        .bearer_auth(key)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status();
    let value: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("{status}: {}", value["error"]["message"]));
    }
    Ok(value["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string())
}

#[tokio::test]
#[ignore = "calls the live LLM; run by hand with SIM_INPUT set"]
async fn interview_simulation() {
    let path = std::env::var("SIM_INPUT").expect("SIM_INPUT: path of the simulation input JSON");
    let input: SimInput = serde_json::from_str(&std::fs::read_to_string(&path).expect("read SIM_INPUT")).expect("parse SIM_INPUT");
    let key = CredentialManager::new().get_key("openai").expect("credential store").expect("no OpenAI key stored");
    let client = reqwest::Client::new();
    let system = system_prompt(&input);

    let mut transcript: Vec<String> = Vec::new();
    let mut starts: Vec<String> = Vec::new();
    let mut results = Vec::new();
    for (i, question) in input.questions.iter().enumerate() {
        transcript.push(format!("[Interviewer]: {question}"));
        let earlier = if input.earlier_answers && !starts.is_empty() {
            Some(starts.iter().rev().take(8).map(|s| format!("- {s}")).collect::<Vec<_>>().join("\n"))
        } else {
            None
        };
        let transcript_text = with_earlier_answers(transcript.join("\n"), earlier.as_deref());
        let detected = DetectedQuestion { text: question.clone(), confidence: 0.9, timestamp_ms: 0, source: "Them".into() };
        let messages = ContextBuilder::new().build_prompt_with_config(&system, &transcript_text, Some(&detected), &input.docs, None, true, true, true);
        let user = &messages[1].content;
        let answer = match complete(&client, &key, &input.model, input.temperature, &system, user).await {
            Ok(a) => a,
            Err(e) => format!("ERROR: {e}"),
        };
        println!("\n=== Q{} {question}\n{answer}", i + 1);
        // The user reads it out: the next question sees it said.
        let said = answer.split("---NOTES---").next().unwrap_or("").trim().replace('\n', " ");
        transcript.push(format!("[You]: {said}"));
        starts.push(answer_start(&answer));
        results.push(serde_json::json!({ "question": question, "answer": answer }));
    }
    let out = serde_json::json!({ "earlier_answers": input.earlier_answers, "model": input.model, "system_prompt": system, "results": results });
    std::fs::write(&input.out, serde_json::to_string_pretty(&out).unwrap()).expect("write output");
}
