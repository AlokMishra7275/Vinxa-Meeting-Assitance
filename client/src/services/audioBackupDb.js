/**
 * IndexedDB Backup Store for Continuous Vinxa Audio Chunk & Session Persistence
 * - Stores binary audio chunks keyed deterministically by `${meetingId}:${seq}`
 * - Tracks chunk upload status, sequence numbers, and last upload timestamp
 * - Stores active session metadata, transcript segments, and bookmarks for recovery
 * - Never writes large audio data to localStorage
 */

const DB_NAME = 'vinxa_recording_backup_v1';
const DB_VERSION = 1;
const SESSIONS_STORE = 'sessions';
const CHUNKS_STORE = 'chunks';

let dbPromise = null;

function isIndexedDbSupported() {
  return typeof indexedDB !== 'undefined';
}

function openBackupDb() {
  if (!isIndexedDbSupported()) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
          const sessions = db.createObjectStore(SESSIONS_STORE, { keyPath: 'meetingId' });
          sessions.createIndex('userId', 'userId', { unique: false });
          sessions.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
          const chunks = db.createObjectStore(CHUNKS_STORE, { keyPath: 'id' });
          chunks.createIndex('meetingId', 'meetingId', { unique: false });
          chunks.createIndex('meetingStatus', ['meetingId', 'status'], { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function runTx(db, storeNames, mode, executor) {
  if (!db) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeNames, mode);
      let settled = false;
      const safeResolve = (val) => {
        if (!settled) {
          settled = true;
          resolve(val);
        }
      };
      tx.onerror = () => safeResolve(null);
      tx.onabort = () => safeResolve(null);
      executor(tx, safeResolve);
    } catch {
      resolve(null);
    }
  });
}

export const audioBackupDb = {
  async saveSession(session) {
    if (!session?.meetingId) return false;
    const db = await openBackupDb();
    if (!db) return false;
    return Boolean(
      await runTx(db, [SESSIONS_STORE], 'readwrite', (tx, done) => {
        const req = tx.objectStore(SESSIONS_STORE).put({
          ...session,
          meetingId: String(session.meetingId),
          userId: session.userId ? String(session.userId) : '',
          updatedAt: Date.now(),
        });
        req.onsuccess = () => done(true);
        req.onerror = () => done(false);
      })
    );
  },

  async getLatestActiveSession(userId = null) {
    const db = await openBackupDb();
    if (!db) return null;
    return runTx(db, [SESSIONS_STORE], 'readonly', (tx, done) => {
      const req = tx.objectStore(SESSIONS_STORE).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        const filtered = list
          .filter((item) => !userId || !item.userId || String(item.userId) === String(userId))
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        done(filtered[0] || null);
      };
      req.onerror = () => done(null);
    });
  },

  async deleteSession(meetingId) {
    if (!meetingId) return;
    const db = await openBackupDb();
    if (!db) return;
    await runTx(db, [SESSIONS_STORE], 'readwrite', (tx, done) => {
      const req = tx.objectStore(SESSIONS_STORE).delete(String(meetingId));
      req.onsuccess = () => done(true);
      req.onerror = () => done(false);
    });
  },

  async putChunk({ meetingId, seq, arrayBuffer, mimeType = 'audio/webm', clientSentAt = Date.now() }) {
    if (!meetingId || !Number.isInteger(Number(seq)) || Number(seq) < 1 || !arrayBuffer) {
      return false;
    }
    const cleanMeetingId = String(meetingId);
    const cleanSeq = Number(seq);
    const id = `${cleanMeetingId}:${cleanSeq}`;
    const db = await openBackupDb();
    if (!db) return false;

    return Boolean(
      await runTx(db, [CHUNKS_STORE], 'readwrite', (tx, done) => {
        const store = tx.objectStore(CHUNKS_STORE);
        const existingReq = store.get(id);
        existingReq.onsuccess = () => {
          if (existingReq.result) {
            // Avoid duplicate local chunk storage for same (meetingId, seq)
            done(true);
            return;
          }
          const copyBuffer =
            arrayBuffer instanceof ArrayBuffer
              ? arrayBuffer.slice(0)
              : arrayBuffer.buffer?.slice?.(
                  arrayBuffer.byteOffset || 0,
                  (arrayBuffer.byteOffset || 0) + (arrayBuffer.byteLength || 0)
                ) || arrayBuffer;

          const putReq = store.put({
            id,
            meetingId: cleanMeetingId,
            seq: cleanSeq,
            byteLength: copyBuffer.byteLength || 0,
            mimeType,
            buffer: copyBuffer,
            clientSentAt,
            status: 'pending',
            retryCount: 0,
            createdAt: Date.now(),
            uploadedAt: null,
          });
          putReq.onsuccess = () => done(true);
          putReq.onerror = () => done(false);
        };
        existingReq.onerror = () => done(false);
      })
    );
  },

  async getPendingChunks(meetingId) {
    if (!meetingId) return [];
    const db = await openBackupDb();
    if (!db) return [];
    const rows = await runTx(db, [CHUNKS_STORE], 'readonly', (tx, done) => {
      const index = tx.objectStore(CHUNKS_STORE).index('meetingId');
      const req = index.getAll(String(meetingId));
      req.onsuccess = () => {
        const all = Array.isArray(req.result) ? req.result : [];
        const pending = all
          .filter((c) => c.status !== 'uploaded')
          .sort((a, b) => a.seq - b.seq);
        done(pending);
      };
      req.onerror = () => done([]);
    });
    return rows || [];
  },

  async countPendingChunks(meetingId) {
    const list = await this.getPendingChunks(meetingId);
    return list.length;
  },

  async markChunkRetry(meetingId, seq) {
    if (!meetingId || !seq) return;
    const db = await openBackupDb();
    if (!db) return;
    await runTx(db, [CHUNKS_STORE], 'readwrite', (tx, done) => {
      const store = tx.objectStore(CHUNKS_STORE);
      const req = store.get(`${meetingId}:${seq}`);
      req.onsuccess = () => {
        const row = req.result;
        if (!row) {
          done(false);
          return;
        }
        row.retryCount = (row.retryCount || 0) + 1;
        row.status = 'pending';
        const putReq = store.put(row);
        putReq.onsuccess = () => done(true);
        putReq.onerror = () => done(false);
      };
      req.onerror = () => done(false);
    });
  },

  /**
   * Removes local chunk backups ONLY after backend confirmation of persistence.
   */
  async deleteConfirmedChunks(meetingId, seqs = []) {
    if (!meetingId || !Array.isArray(seqs) || seqs.length === 0) return;
    const db = await openBackupDb();
    if (!db) return;
    await runTx(db, [CHUNKS_STORE], 'readwrite', (tx, done) => {
      const store = tx.objectStore(CHUNKS_STORE);
      let remaining = seqs.length;
      for (const seq of seqs) {
        const req = store.delete(`${meetingId}:${seq}`);
        req.onsuccess = req.onerror = () => {
          remaining -= 1;
          if (remaining === 0) done(true);
        };
      }
    });
  },

  async clearMeetingChunks(meetingId) {
    if (!meetingId) return;
    const db = await openBackupDb();
    if (!db) return;
    await runTx(db, [CHUNKS_STORE], 'readwrite', (tx, done) => {
      const store = tx.objectStore(CHUNKS_STORE);
      const index = store.index('meetingId');
      const req = index.getAllKeys(String(meetingId));
      req.onsuccess = () => {
        const keys = Array.isArray(req.result) ? req.result : [];
        if (keys.length === 0) {
          done(true);
          return;
        }
        let remaining = keys.length;
        for (const k of keys) {
          const del = store.delete(k);
          del.onsuccess = del.onerror = () => {
            remaining -= 1;
            if (remaining === 0) done(true);
          };
        }
      };
      req.onerror = () => done(false);
    });
  },
};
