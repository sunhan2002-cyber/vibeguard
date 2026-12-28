import { inspect } from './inspection.js';
import { inspectWithAi } from './ai-inspection.js';

const IMAGE_TTL_MS = 15 * 60 * 1000;

// Team-owned modules are loaded only when the local persistence configuration is present.
// Until their PRs land, the existing stateless inspection API remains runnable.
export async function createIntegration({ dbPath = process.env.VG_DB_PATH, previewRunner } = {}) {
  if (!dbPath) return null;
  const [{ openStore }, { attachStore }, { previewCode }] = await Promise.all([
    import('../db/store.js'), import('../db/attach.js'), import('../preview/preview.js'),
  ]);
  const store = openStore({ path: dbPath });
  store.recoverInterrupted();
  const images = new Map();
  let activePreviews = 0;
  const waiting = [];
  const savePreview = (id, seen) => {
    if (!seen.image) return;
    images.set(id, { data: seen.image, expiresAt: Date.now() + IMAGE_TTL_MS });
    const timer = setTimeout(() => images.delete(id), IMAGE_TTL_MS);
    timer.unref();
  };
  const imageUrl = (id) => `/api/previews/${id}.png`;
  const preview = async ({ code, scanRunId, findings }) => {
    if (activePreviews >= 3) await new Promise(resolve => waiting.push(resolve));
    activePreviews++;
    try {
      const seen = await (previewRunner || previewCode)({ code, scanRunId, findings, imageUrl: imageUrl(scanRunId) });
      // The current DB adapter only marks preview.status === 'failed' as a failed part.
      // Keep the captured image, but mark incomplete observation as a failed part so
      // the overall run cannot be stored as fully completed.
      return seen.status === 'partial' ? { ...seen, status: 'failed', reason: 'OBSERVATION_INCOMPLETE' } : seen;
    }
    finally { activePreviews--; waiting.shift()?.(); }
  };
  const runBase = attachStore(store, { inspect, preview, onPreview: savePreview,
    onStoreError: (code) => console.error(`STORE ${code}`) });
  const getImage = (id) => {
    const entry = images.get(id);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) { images.delete(id); return null; }
    return entry.data;
  };
  return {
    run: async (code, ai) => {
      if (!ai) return runBase(code);
      const aiResult = await inspectWithAi(code);
      // The current DB adapter treats every successful function return as completed.
      // Do not persist or relabel partial AI coverage until its contract supports parts[].
      if (aiResult.status === 'partial') return { ...aiResult, stored: false, storageReason: 'PARTIAL_STORE_PENDING' };
      return attachStore(store, { inspect: async () => aiResult, preview, onPreview: savePreview,
        onStoreError: (code) => console.error(`STORE ${code}`) })(code);
    },
    getRun: (id) => store.getRun(id, { imageUrl: getImage(id) ? imageUrl(id) : null }),
    saveFeatures: (id, payload) => store.saveFeatures(id, payload),
    getImage,
    close: () => { images.clear(); store.close(); },
  };
}
