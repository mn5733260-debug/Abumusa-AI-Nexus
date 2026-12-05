import { HttpError, fetchJson, truncate } from '../util.js';

export const FREE_VIDEO_SECONDS = Number(process.env.FREE_VIDEO_SECONDS || 120);
export const PREMIUM_VIDEO_SECONDS = Number(process.env.PREMIUM_VIDEO_SECONDS || 900);

export function videoProviders() {
  return [
    {
      id: 'replicate',
      label: 'Replicate',
      env: 'REPLICATE_API_KEY',
      model: process.env.REPLICATE_VIDEO_MODEL || 'minimax/video-01',
      configured: Boolean(process.env.REPLICATE_API_KEY)
    },
    {
      id: 'fal',
      label: 'fal.ai',
      env: 'FAL_KEY',
      model: process.env.FAL_VIDEO_MODEL || 'fal-ai/minimax/video-01',
      configured: Boolean(process.env.FAL_KEY)
    }
  ];
}

export function videoReady() {
  return videoProviders().some((p) => p.configured);
}

function pickProvider(preferred) {
  const providers = videoProviders();
  const chosen = preferred ? providers.find((p) => p.id === preferred && p.configured) : providers.find((p) => p.configured);
  if (!chosen) {
    throw new HttpError(503, 'Video generation needs a connected video provider. Add REPLICATE_API_KEY or FAL_KEY in Settings → Environment variables. Your free 120-second allowance is tracked and waiting.', {
      code: 'no_video_provider',
      providers: providers.map(({ id, label, env, configured }) => ({ id, label, env, configured }))
    });
  }
  return chosen;
}

function promptWithAspect(prompt, aspect) {
  return `${truncate(prompt, 900)}. Aspect ratio ${aspect}. Cinematic quality, coherent motion, no text overlays.`;
}

async function startReplicate(provider, { prompt, durationSeconds, aspect, imageUrl }) {
  const input = {
    prompt: promptWithAspect(prompt, aspect),
    ...(imageUrl ? { first_frame_image: imageUrl } : {})
  };
  if (durationSeconds) input.duration = Math.min(10, Math.max(1, Math.round(durationSeconds)));
  const res = await fetchJson(`https://api.replicate.com/v1/models/${provider.model}/predictions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.REPLICATE_API_KEY}` },
    body: JSON.stringify({ input }),
    timeoutMs: 45000
  });
  if (!res.ok) throw new HttpError(502, `Replicate rejected the request: ${truncate(res.json?.detail || res.text, 300)}`);
  return { jobId: String(res.json.id), status: mapReplicateStatus(res.json.status) };
}

function mapReplicateStatus(status) {
  if (status === 'succeeded') return 'succeeded';
  if (status === 'failed' || status === 'canceled') return 'failed';
  return 'processing';
}

export async function pollReplicate(jobId) {
  const res = await fetchJson(`https://api.replicate.com/v1/predictions/${encodeURIComponent(jobId)}`, {
    headers: { authorization: `Bearer ${process.env.REPLICATE_API_KEY}` },
    timeoutMs: 30000
  });
  if (!res.ok) throw new HttpError(502, `Could not read the Replicate job (HTTP ${res.status}).`);
  const output = res.json.output;
  const url = Array.isArray(output) ? output[output.length - 1] : typeof output === 'string' ? output : output?.video || null;
  return {
    status: mapReplicateStatus(res.json.status),
    videoUrl: url,
    error: res.json.error || null
  };
}

async function startFal(provider, { prompt, durationSeconds, aspect, imageUrl }) {
  const res = await fetchJson(`https://queue.fal.run/${provider.model}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Key ${process.env.FAL_KEY}` },
    body: JSON.stringify({
      prompt: promptWithAspect(prompt, aspect),
      ...(imageUrl ? { image_url: imageUrl } : {}),
      ...(durationSeconds ? { duration: Math.min(10, Math.max(1, Math.round(durationSeconds))) } : {})
    }),
    timeoutMs: 45000
  });
  if (!res.ok) throw new HttpError(502, `fal.ai rejected the request: ${truncate(res.json?.detail || res.text, 300)}`);
  return { jobId: String(res.json.request_id), status: 'processing', statusUrl: res.json.status_url, responseUrl: res.json.response_url };
}

export async function pollFal(job) {
  const statusUrl = job.statusUrl || `https://queue.fal.run/${process.env.FAL_VIDEO_MODEL || 'fal-ai/minimax/video-01'}/requests/${encodeURIComponent(job.providerJobId)}/status`;
  const res = await fetchJson(statusUrl, {
    headers: { authorization: `Key ${process.env.FAL_KEY}` },
    timeoutMs: 30000
  });
  if (!res.ok) throw new HttpError(502, `Could not read the fal.ai job (HTTP ${res.status}).`);
  const status = res.json.status;
  if (status === 'COMPLETED') {
    const result = await fetchJson(job.responseUrl || statusUrl.replace(/\/status$/, ''), {
      headers: { authorization: `Key ${process.env.FAL_KEY}` },
      timeoutMs: 30000
    });
    return { status: 'succeeded', videoUrl: result.json?.video?.url || null, error: null };
  }
  if (status === 'FAILED' || status === 'ERROR') return { status: 'failed', videoUrl: null, error: 'The provider reported a failed render.' };
  return { status: 'processing', videoUrl: null, error: null };
}

export async function startVideoJob({ prompt, durationSeconds, aspect = '16:9', imageUrl, providerId }) {
  const provider = pickProvider(providerId);
  const args = { prompt, durationSeconds, aspect, imageUrl };
  const started = provider.id === 'replicate' ? await startReplicate(provider, args) : await startFal(provider, args);
  return { provider: provider.id, providerLabel: provider.label, ...started };
}

export async function pollVideoJob(job) {
  if (job.provider === 'replicate') return pollReplicate(job.providerJobId);
  if (job.provider === 'fal') return pollFal(job);
  throw new HttpError(400, 'Unknown video provider for this job.');
}
