// Identical GETs fired together (mount + refresh, double-clicked buttons) share one
// request instead of sending the same bytes twice.
const inFlight = new Map();

export async function api(path, { method = 'GET', body, headers = {}, signal } = {}) {
  const key = method === 'GET' && !body && !signal ? path : null;
  if (key && inFlight.has(key)) return inFlight.get(key);
  const run = request(path, { method, body, headers, signal });
  if (!key) return run;
  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}

async function request(path, { method, body, headers, signal }) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || 'Unexpected response from the server.' };
  }
  if (!res.ok) {
    const error = new Error(data?.error || `Request failed (${res.status})`);
    error.status = res.status;
    error.details = data?.details;
    error.payload = data;
    throw error;
  }
  return data;
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.readAsDataURL(file);
  });
}

export const fileToImage = async (file, maxBytes = 6_000_000) => {
  if (!file) return null;
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file (PNG, JPEG, WebP or GIF).');
  if (file.size > maxBytes) throw new Error('That image is larger than 6 MB. Please use a smaller file.');
  return { dataUrl: await readFileAsDataUrl(file), mimeType: file.type, name: file.name, type: 'image' };
};

export function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function timeAgo(iso) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export const formatDate = (iso) => (iso ? new Date(iso).toLocaleString() : '—');
