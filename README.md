# Vinxa — AI-Powered Meeting Intelligence Platform

**Tagline:** *"Open a tab. Start talking."*

Vinxa is a full-stack, browser-based AI meeting assistant built for desktop Google Chrome and Microsoft Edge. It captures real-time audio from your microphone, a shared browser tab, or both combined via the Web Audio API, streams audio over Socket.IO to a live diarized speech-to-text pipeline, and generates structured, grounded meeting notes automatically when recording stops.

---

## Architecture Overview

```
├── client/                  # React + Vite + Tailwind CSS + React Router + Axios + Socket.IO Client
│   ├── vercel.json          # SPA rewrite rules for Vercel deployment
│   └── src/
│       ├── services/
│       │   ├── audioEngine.js    # getUserMedia, getDisplayMedia, Web Audio mixer, MediaRecorder, AnalyserNode
│       │   ├── recoveryStore.js  # Local transcript recovery buffer for network drops
│       │   ├── socket.js         # Authenticated Socket.IO client with reconnection
│       │   └── api.js            # Axios client with JWT interceptor
│       ├── components/
│       │   ├── layout/           # Landing Navbar & Dashboard AppShell sidebar
│       │   ├── recording/        # AudioSourceSelector, WaveformVisualizer, TranscriptFeed
│       │   └── notes/            # ShareModal & jsPDF export
│       └── pages/                # Landing, Auth, Dashboard, Meetings, RecordWorkspace, Notes, Highlights, Search, Settings, ShareNotes
└── server/                  # Node.js + Express + Mongoose + Socket.IO + Deepgram + Gemini/OpenAI
    ├── render.yaml          # Render deployment blueprint
    ├── tests/vinxa.test.js  # Automated unit & API tests
    └── src/
        ├── config/          # Environment validation & MongoDB Atlas connector
        ├── models/          # User & Meeting Mongoose schemas
        ├── middleware/      # JWT auth for HTTP and Socket.IO
        ├── services/
        │   ├── sttService.js     # Real-time Deepgram streaming WebSocket with speaker diarization
        │   └── aiService.js      # Grounded Gemini / OpenAI structured extraction & AI search
        ├── sockets/         # Live recording session & transcript persistence handlers
        └── routes/          # /api/auth, /api/meetings, /api/share, /api/health
```

---

## Local Setup

### 1. Prerequisites
- Node.js 20+ (tested on Node v22)
- MongoDB Atlas connection string (`MONGODB_URI`)
- Deepgram API key (`DEEPGRAM_API_KEY`) for real-time streaming speech-to-text with speaker diarization
- Gemini API key (`GEMINI_API_KEY`) or OpenAI API key (`OPENAI_API_KEY`) for structured meeting notes & AI search

### 2. Install Dependencies
```bash
npm run install:all
```

### 3. Configure Environment Variables
Copy the example env files and fill in your credentials:
- `server/.env` (from `server/.env.example`)
- `client/.env` (from `client/.env.example`)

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

Run backend tests:
```bash
npm run test:server
```

Build frontend for production:
```bash
npm run build:client
```

---

## Deployment

- **Database:** Create a MongoDB Atlas cluster and copy the connection URI into `MONGODB_URI`.
- **Backend (Render):** Deploy `server/` as a Web Service (`render.yaml` included). Set `CLIENT_URL` to your Vercel frontend URL, plus `MONGODB_URI`, `JWT_SECRET`, `DEEPGRAM_API_KEY`, and `GEMINI_API_KEY` (or `OPENAI_API_KEY`).
- **Frontend (Vercel):** Deploy `client/` (`vercel.json` included). Set `VITE_API_URL` and `VITE_SOCKET_URL` to your Render backend URL.
