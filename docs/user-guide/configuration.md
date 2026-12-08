# Configuration Guide

NexQ supports multiple STT and LLM providers, configurable audio devices, and local RAG for document context. All settings are accessible via **Settings** (`Ctrl+,`).

## General Settings

![General Settings panel](../../website/public/screenshots/Setting/Setting-General.png)

The General settings panel controls app-wide behavior and preferences. Here you can configure:

- **App behavior** -- startup options, system tray behavior, and window preferences
- **Theme and appearance** -- light/dark mode and visual customization
- **Language** -- interface language selection
- **Update preferences** -- NexQ downloads updates quietly in the background and shows an "Update ready" button in the footer. Click it to see what's new and install when convenient, or it installs when you quit (never during a meeting). You always get the newest version, even if several came out since your last update. Turn this off under Settings > About > Automatic updates
- **Data management** -- storage location and cleanup options

### Profiles

Several people can use NexQ on one computer. Click the profile name next to **NexQ** at the top of the main window to switch, rename a profile, or add one (**New profile**).

- **Each profile has its own:** CV and documents (and their search index), meetings, interviews and prepared answers, AI instructions and learnt style, interview language and calendar link.
- **Shared by everyone:** API keys, LLM and STT providers, audio devices, hotkeys and appearance.

Everything you had before profiles is in the first profile, "Me" (rename it as you like). A new profile starts empty: add its CV in the main window. You can't switch during a meeting.

### Calendar

Paste your calendar's secret iCal link under **Settings > General > Calendar**:

- **Google Calendar**: calendar settings > "Secret address in iCal format".
- **Outlook / Microsoft 365**: Settings > Calendar > Shared calendars > Publish, then copy the ICS link.

Click **Test** to see the next events. A meeting you start is then named after the event on now, or starting within 10 minutes, instead of "Meeting <date>". A detected call's prompt is named the same way. For an interview, the Start Meeting window picks the interview card whose company (or role) the event names. NexQ only reads the link, and a meeting never waits more than 3 seconds for it. One-off events and daily or weekly repeats are understood.

## Speech-to-Text (STT) Providers

![STT Providers settings panel](../../website/public/screenshots/Setting/Setting-STT%20Providers.png)

NexQ uses a two-party audio model: **"You"** (microphone) and **"Them"** (system audio) each have independent STT providers, devices, and mute controls. See the [AI Providers Guide](ai-providers.md) for a detailed comparison of all STT providers and help choosing the right one.

### Web Speech API (Built-in)

- **Setup**: None -- works out of the box
- **Requires API Key**: No
- **Runs Locally**: Yes (browser engine)
- **Best For**: Quick start, low resource usage
- **Limitations**: Requires an active internet connection on some systems; accuracy varies by browser engine

### Deepgram

- **Setup**: Create an account at [deepgram.com](https://deepgram.com) and generate an API key
- **Requires API Key**: Yes
- **Runs Locally**: No (cloud)
- **Best For**: High-accuracy real-time transcription
- **Models**: nova-3 (recommended), nova-2, nova, enhanced, base; Flux and Flux Multilingual for Auto-Answer
- **Flux**: tells NexQ when a speaker has finished, so Auto-Answer replies at once. It doesn't tell speakers apart. Quiet time counts toward Deepgram usage; muted time doesn't, since muting closes the stream
- **Configuration Options** (Flux uses only numerals, the profanity filter and key terms):
  - Smart formatting, punctuation, numerals
  - Endpointing threshold (silence detection)
  - Diarization, profanity filter
  - Custom key terms

### Groq Whisper

- **Setup**: Create an account at [groq.com](https://groq.com) and generate an API key
- **Requires API Key**: Yes
- **Runs Locally**: No (cloud)
- **Best For**: Fast Whisper inference at low cost
- **Models**: whisper-large-v3, whisper-large-v3-turbo
- **Configuration Options**:
  - Language (auto-detect or specify ISO 639-1 code)
  - Temperature (0.0--1.0)
  - Batch segment duration
  - Response format, timestamp granularity

### Cartesia

- **Setup**: Create an account at [cartesia.ai](https://cartesia.ai) and create an API key at [play.cartesia.ai/keys](https://play.cartesia.ai/keys)
- **Requires API Key**: Yes
- **Runs Locally**: No (cloud)
- **Best For**: Real-time transcription where each line ends when the speaker finishes a thought
- **Model**: ink-2. Cartesia decides where each turn ends and detects the language on its own, so there is nothing to configure
- **Languages**: English, French, Hindi, Japanese, Spanish. Settings warns when the selected language isn't one of them
- **Cost**: Billed per second of audio while a channel is unmuted, silence included (about 3 credits per second for each channel that uses Cartesia). Muted time isn't billed: muting closes the stream

### Whisper (Local)

- **Setup**: Download a Whisper model from Settings > STT > Local Models
- **Requires API Key**: No
- **Runs Locally**: Yes
- **Best For**: Offline use, privacy-sensitive environments
- **Engines**: whisper.cpp, Sherpa-ONNX, ORT Streaming, Parakeet TDT
- **Note**: Local models require significant CPU/RAM. Smaller models (tiny, base) are faster but less accurate. Larger models (large-v3) are more accurate but slower.

### Windows Native Speech

- **Setup**: None -- uses Windows built-in speech recognition
- **Requires API Key**: No
- **Runs Locally**: Yes
- **Best For**: Offline fallback

## LLM Providers

![LLM Providers settings panel](../../website/public/screenshots/Setting/Setting-LLM%20Providers.png)

The LLM provider powers all AI features: Assist, What to Say, Shorten, Follow-Up, Recap, Ask Question, Meeting Summary, and Action Items. See the [AI Providers Guide](ai-providers.md) for a detailed comparison of all LLM providers, including local vs cloud tradeoffs and setup instructions.

### Ollama (Local)

- **Setup**:
  1. Download and install from [ollama.ai](https://ollama.ai)
  2. Pull a model: `ollama pull llama3.2` (or `mistral`, `gemma2`, etc.)
  3. NexQ auto-detects Ollama on startup at `http://localhost:11434`
- **Requires API Key**: No
- **Runs Locally**: Yes
- **Best For**: Privacy, no usage costs, offline capability

### OpenAI

- **Setup**: Get an API key from [platform.openai.com](https://platform.openai.com)
- **Requires API Key**: Yes
- **Runs Locally**: No
- **Models**: GPT-4o, GPT-4o-mini, GPT-4-turbo, GPT-3.5-turbo, and more

### Anthropic

- **Setup**: Get an API key from [console.anthropic.com](https://console.anthropic.com)
- **Requires API Key**: Yes
- **Runs Locally**: No
- **Models**: Claude 4 Opus, Claude 4 Sonnet, Claude 3.5 Haiku, and more

### Groq

- **Setup**: Get an API key from [console.groq.com](https://console.groq.com)
- **Requires API Key**: Yes
- **Runs Locally**: No
- **Best For**: Ultra-fast inference
- **Models**: Llama 3, Mixtral, Gemma, and more

### Google Gemini

- **Setup**: Get an API key from [aistudio.google.com](https://aistudio.google.com)
- **Requires API Key**: Yes
- **Runs Locally**: No
- **Models**: Gemini 2.0 Flash, Gemini 1.5 Pro, Gemini 1.5 Flash

### LM Studio (Local)

- **Setup**:
  1. Download from [lmstudio.ai](https://lmstudio.ai)
  2. Download a model and start the local server
  3. NexQ connects to LM Studio's OpenAI-compatible API
- **Requires API Key**: No
- **Runs Locally**: Yes

### OpenRouter

- **Setup**: Get an API key from [openrouter.ai](https://openrouter.ai)
- **Requires API Key**: Yes
- **Runs Locally**: No
- **Best For**: Access to hundreds of models from multiple providers through a single API
- **Features**: Model catalog with pricing, context length, and capability info

## API Key Management

All API keys are stored securely in **Windows Credential Manager** (not in config files or plain text). NexQ uses the Windows `CredentialManager` API to:

- Store keys: `Settings > [Provider] > API Key > Save`
- Test keys: `Settings > [Provider] > Test Connection`
- Delete keys: `Settings > [Provider] > Remove API Key`

Keys are scoped to your Windows user account and persist across app updates.

## Audio Device Configuration

![Audio and Devices settings panel](../../website/public/screenshots/Setting/Setting-Audio%20and%20Devices.png)

See the [Audio Setup Guide](audio-setup.md) for a comprehensive guide to audio configuration, including device selection, WASAPI loopback details, and troubleshooting common audio issues.

### Interview language

The **Interview language** picker, at the top of Audio & Devices, is the only language setting. Transcription (every provider), the AI's answers, prepared answers, the interview debrief, practice scoring and the voice that reads answers all follow it. Translation keeps its own target language.

### Who transcribes with which provider

Each side ("You" and "Them") picks its speech-to-text provider here. **Settings > STT Providers** is only where each provider is set up (key, model, test); picking a card there doesn't change who uses it.

### Microphone ("You")

Select the input device used for capturing your voice. The device picker shows all available input devices with a live audio level meter for verification.

### System Audio ("Them")

Select the output device used to capture remote participants' audio via Windows loopback (WASAPI). This captures whatever audio is playing through that device -- perfect for Zoom, Teams, Google Meet, or any conferencing app.

### Audio Testing

Use the **Test** button next to each device to verify audio levels before starting a meeting. The live peak meter shows real-time audio levels from the selected device.

### Recording

Enable **Recording** to save meeting audio as WAV files alongside the transcript. Recordings are stored in the app data directory and can be played back from the meeting history.

## Context Intelligence (RAG)

![Context Strategy settings panel](../../website/public/screenshots/Setting/Setting-Context%20Strategy.png)

NexQ supports loading documents (PDF, TXT, MD, DOCX) as context for AI responses. When RAG is enabled, the AI uses relevant document chunks to provide more informed answers. See [Using Context Intelligence (RAG)](rag-context.md) for a complete guide to loading documents, best practices by use case, and optimization tips.

### Setup

1. Open Settings > Context
2. Load documents using the file picker
3. Enable RAG and configure the embedding model (requires Ollama with an embedding model like `nomic-embed-text`)
4. Documents are automatically chunked, embedded, and indexed

### Configuration

- **Chunk size and overlap**: Control how documents are split
- **Top-K results**: Number of relevant chunks included in AI context
- **Similarity threshold**: Minimum relevance score for chunk inclusion
- **Search mode**: Semantic, keyword (FTS), or hybrid search

## AI Actions

![AI Actions settings panel](../../website/public/screenshots/Setting/Setting-AI%20Actions.png)

The AI Actions panel configures how NexQ's AI assistance behaves during meetings. Key options include:

- **Action types** -- enable or disable specific AI modes (Assist, What to Say, Shorten, Follow-Up, Recap, Ask Question)
- **Question Detection** -- show questions from the other party as cards in the overlay; click a card to get an answer to that question
- **Auto-Answer** -- off by default. Turn it on to answer the newest detected question automatically, instead of clicking the card you need. With Cartesia or Deepgram Flux, the answer starts as soon as the speaker finishes, or earlier when they have probably finished; if they keep talking, that early answer stays and what they add is answered after it. Other engines wait for 0.7 seconds of quiet after a clear question (a question word, "tu peux…", or a question mark), and 1.1 seconds for a turn the AI has to judge or when every turn is answered; what the interviewer adds after that goes on from the answer instead of replacing it. Asking for something yourself during an automatic answer (`Space`, a number key, a button or a question card) stops it and runs what you asked for; an automatic answer never interrupts yours
- **Response style** -- adjust the tone, length, and format of AI responses
- **Context window** -- control how much conversation history is sent to the LLM with each request

## AI Scenarios

![AI Scenarios settings panel](../../website/public/screenshots/Setting/Setting-AI%20Scenarios.png)

Scenarios are a section at the bottom of **Settings > AI Actions**. A scenario sets the meeting's context, how its summary is written and how questions are detected:

- **Interview** -- interview questions, answers and follow-ups
- **Lecture** -- summarization and key concepts
- **Meeting** -- action items, decisions and discussion summaries
- **Custom** -- your own scenario, with its own prompts

How each answer is written is set in one place: AI Actions (the action's prompt, the response style and your instructions). The active scenario is also what the meeting setup and a detected call start as.

## Confidence Display

Part of **Settings > Audio & Devices**, at the bottom. Configure:

- **Highlight low confidence** -- mark words the transcriber was unsure of in amber
- **Confidence threshold** -- words below this score are highlighted

## Hotkeys

![Hotkey settings panel](../../website/public/screenshots/Setting/Setting-Hotkey.png)

**Settings > Hotkeys** lists every keyboard shortcut in one place:

- **Your shortcuts** -- the two you can change: hide from screen share, and Assist from any app
- **Built in** -- start/end meeting, show/hide the overlay, open settings, mute, and the other fixed shortcuts
- **In the overlay** -- `Space`, the number keys and `Esc`, while the overlay has focus

See [Keyboard Shortcuts](keyboard-shortcuts.md) for the full reference.

## Noise Preset

Part of **Settings > Audio & Devices**, with the new-line pause duration. Choose the environment that matches your meetings (quiet office, classroom, conference hall, café); it mostly affects in-person meetings.

## Translation

![Translation settings panel](../../website/public/screenshots/Setting/Setting-Translation.png)

The Translation settings configure real-time translation of meeting transcripts. Key options include:

- **Target language** -- select the language you want transcripts translated into
- **Source language** -- set the expected language of speakers, or use auto-detect
- **Translation provider** -- choose the translation engine (uses the configured LLM provider)
- **Display mode** -- show translations inline alongside the original text, or replace the original text entirely

Translation works in real-time during meetings, providing translated text alongside or in place of the original transcription.
