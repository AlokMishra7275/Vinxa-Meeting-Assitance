# Vinxa — AI-Powered Meeting Intelligence Platform

**Tagline:** *"Open a tab. Start talking."*

Vinxa Web is a browser-based AI meeting assistant built for desktop Google Chrome and Microsoft Edge. It captures real-time speech from your microphone, a shared browser tab (`getDisplayMedia`), or both mixed via the Web Audio API, streams audio over Socket.IO to Deepgram Nova-3 for speaker-diarized live transcription, measures end-to-end streaming latency, and generates grounded, structured meeting notes using Gemini immediately after recording stops.

---

## Key Capabilities

- **Multi-Source Browser Audio Capture:** Record Microphone only, Browser Tab audio (`getDisplayMedia` with audio-sharing guidance and ended-track detection), or Mic + Tab combined (`AudioContext` + `MediaStreamAudioDestinationNode`), with real-time waveform visualizer and live input level meter.
- **Low-Latency Multilingual Live Transcription (Deepgram Nova-3):** Real-time 250ms WebM/Opus or Ogg/Opus streaming with speaker diarization (`Speaker 1`, `Speaker 2`), `HH:MM:SS` timestamps, single-language selection (`en`, `hi`, `bn`, `ta`, `te`, `mr`, `gu`, `kn`, `ml`, `pa`, `ur`), mixed-language Hinglish (`multi`), Automatic Multilingual (`multi`), mid-recording language switching, non-destructive transcript language filters, and live `<2s` end-to-end latency telemetry.
- **Grounded AI Meeting Notes & Templates:** Extracts Summary, Key Discussion Points, Decisions Made, Action Items (`priority`, `description`, `assignee`, `deadline`, `sourceTimestamp`), Deadlines, Participants, and Highlights via Gemini (`gemini-3.5-flash-lite` primary with OpenAI fallback) using 6 meeting templates (`General`, `Daily Standup`, `Sprint Planning`, `Client Meeting`, `Interview`, `Project Review`).
- **Multilingual Notes & Non-Destructive Translation:** Regenerate notes in English, Hindi, Hinglish, Bengali, Tamil, Telugu, Marathi, or Gujarati, or translate saved transcripts separately without ever overwriting the original spoken text. Centralized English and Hindi UI translations with persisted Light/Dark theme support.
- **Live Meeting Highlights:** Bookmark key moments with notes and categories during recording or post-meeting, and click any highlight to jump directly to and highlight the corresponding transcript segment.
- **Ask Vinxa (Past Meeting Intelligence):** Query across all owned meetings, transcripts, decisions, and action items with grounded citations and clickable timestamp links.
- **Action Item Tracker & Secure Webhooks:** Cross-meeting task tracker (`/app/tasks`) with status/priority/assignee/deadline filters, inline editing, manual task creation, AES-256-GCM encrypted integration credentials, user-approved dispatch, idempotency deduplication, failure logs, and retry for **Generic Webhooks**, **Jira REST API**, and **Azure DevOps Work Items**.
- **Secure Shareable Read-Only Notes:** Cryptographic `24`-byte tokens with expiration (`24h`/`7d`/`30d`/none), token regeneration, instant revocation, owner-controlled visibility toggles (`includeTranscript`, `includeActionItems`, `includeHighlights`), and public rate limiting.
- **Search, Exports, Analytics & Recovery:** Multi-field meeting search (title, summary, participant, template, date range, transcript keywords), PDF/Markdown/TXT exports, MongoDB-backed dashboard analytics, duplicate-session protection, and local recovery across browser refreshes or network drops.

---

## Architecture Overview

```
├── client/                  # React 19 + Vite + Tailwind CSS + React Router + Axios + Socket.IO Client
│   ├── vercel.json          # SPA rewrite rules for Vercel deployment
│   └── src/
│       ├── context/         # AuthContext, I18nContext (en/hi), ThemeContext (dark/light)
│       ├── services/
│       │   ├── audioEngine.js    # getUserMedia, getDisplayMedia, Web Audio mixer, MediaRecorder, AnalyserNode
│       │   ├── recoveryStore.js  # Local transcript recovery buffer for network drops & refreshes
│       │   ├── socket.js         # Authenticated Socket.IO client with reconnection
│       │   └── api.js            # Axios client with JWT interceptor
│       ├── components/
│       │   ├── layout/           # Landing Navbar & Dashboard AppShell (theme toggle, nav)
│       │   ├── recording/        # AudioSourceSelector, WaveformVisualizer, TranscriptFeed
│       │   └── notes/            # ShareModal (privacy toggles/expiry), PDF/Markdown/TXT exports
│       └── pages/                # Landing, Auth, Dashboard, Meetings, RecordWorkspace, Notes, Tasks, Highlights, Search, Settings, ShareNotes
└── server/                  # Node.js + Express + Mongoose + Socket.IO + Deepgram Nova-3 + Gemini
    ├── render.yaml          # Render deployment blueprint
    ├── tests/vinxa.test.js  # Automated unit, webhook, share-policy & API tests
    └── src/
        ├── config/          # Environment validation, MongoDB Atlas, languages & meeting templates
        ├── models/          # User (preferences + encrypted webhook configs) & Meeting schemas
        ├── middleware/      # JWT auth for HTTP and Socket.IO
        ├── utils/           # AES-256-GCM secret encryption helper (cryptoSecrets.js)
        ├── services/
        │   ├── sttService.js     # Real-time Deepgram Nova-3 WebSocket streaming & latency tracking
        │   ├── aiService.js      # Grounded Gemini structured notes, translation & AI search
        │   └── webhookService.js # Generic, Jira & Azure DevOps webhook adapters & verification
        ├── sockets/         # Live recording, mid-meeting switching, highlights & persistence
        └── routes/          # /api/auth, /api/meetings, /api/webhooks, /api/share, /api/health
```

---

## Local Setup

### 1. Prerequisites
- Node.js 20+ (tested on Node v22)
- MongoDB Atlas connection string (`MONGODB_URI`)
- Deepgram API key (`DEEPGRAM_API_KEY`) for real-time streaming speech-to-text with Nova-3
- Gemini API key (`GEMINI_API_KEY`) (and optionally `OPENAI_API_KEY`) for structured meeting notes, translation & AI search

### 2. Install Dependencies
```bash
npm run install:all
```

### 3. Configure Environment Variables
Copy the example files and populate your own credentials (never commit real secrets):
- `server/.env` (from `server/.env.example`)
  - `PORT=5000`
  - `NODE_ENV=development`
  - `CLIENT_URL=http://localhost:5173,https://client-three-flame-75.vercel.app`
  - `MONGODB_URI=...`
  - `JWT_SECRET=...`
  - `JWT_EXPIRES_IN=7d`
  - `WEBHOOK_ENCRYPTION_KEY=...` (optional 32+ char secret for AES-256-GCM encryption of webhook tokens; falls back to `JWT_SECRET`)
  - `DEEPGRAM_API_KEY=...`
  - `AI_PROVIDER=auto`
  - `GEMINI_API_KEY=...`
  - `GEMINI_MODEL=gemini-3.5-flash-lite`
- `client/.env` (from `client/.env.example`)
  - `VITE_API_URL=http://localhost:5000`
  - `VITE_SOCKET_URL=http://localhost:5000`

### 4. Run Development Servers
Terminal 1 (Backend):
```bash
npm run dev:server
```
Terminal 2 (Frontend):
```bash
npm run dev:client
```
Open `http://localhost:5173` in desktop Google Chrome or Microsoft Edge.

---

## Testing & Verification

Run backend automated tests:
```bash
npm run test:server
```

Build frontend for production:
```bash
npm run build:client
```

---

## Deployment

- **Database:** MongoDB Atlas cluster (`MONGODB_URI`).
- **Backend (Render):** Deploy `server/` as a Web Service (`render.yaml` included). Set `CLIENT_URL` to your Vercel frontend URL, plus `MONGODB_URI`, `JWT_SECRET`, `WEBHOOK_ENCRYPTION_KEY`, `DEEPGRAM_API_KEY`, and `GEMINI_API_KEY`.
- **Frontend (Vercel):** Deploy `client/` (`vercel.json` included). Set `VITE_API_URL` and `VITE_SOCKET_URL` to your Render backend URL.
