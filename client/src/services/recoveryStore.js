const STORAGE_KEY = 'vinxa_recovery_session_v1';

/**
 * Persists active recording metadata and transcript segments locally so nothing is lost
 * if WebSocket connectivity drops or the tab experiences a temporary glitch.
 */
export const recoveryStore = {
  save(session) {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ...session,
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
