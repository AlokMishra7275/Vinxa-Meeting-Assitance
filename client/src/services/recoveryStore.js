const STORAGE_KEY = 'vinxa_recovery_session_v1';

/**
 * Lightweight metadata pointer for active recording sessions.
 * Audio chunks and full recovery data are stored in IndexedDB (`audioBackupDb.js`)
 * rather than localStorage.
 */
export const recoveryStore = {
  save(session) {
    try {
      if (!session?.meetingId) return;
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          meetingId: String(session.meetingId),
          userId: session.userId ? String(session.userId) : '',
          title: session.title || 'Untitled Meeting',
          audioSource: session.audioSource || 'microphone',
          transcriptLanguage: session.transcriptLanguage || 'auto',
          outputLanguage: session.outputLanguage || 'same',
          template: session.template || 'general',
          status: session.status || 'recording',
          elapsedSeconds: Number(session.elapsedSeconds) || 0,
          lastChunkSeq: Number(session.lastChunkSeq) || 0,
          lastCaptureAt: session.lastCaptureAt || null,
          unloadedAt: session.unloadedAt || null,
          updatedAt: Date.now(),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  },

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  clear() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  },
};
