import fs from 'node:fs';
import path from 'node:path';
import { complete } from './llm.js';
import { HttpError, fetchJson, truncate } from '../util.js';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const IMAGE_DIR = path.join(DATA_DIR, 'images');

export const STYLES = [
  { id: 'none', label: 'No style (natural)', suffix: '' },
  { id: 'photoreal', label: 'Photorealistic', suffix: ', photorealistic, natural light, 50mm lens, high detail' },
  { id: 'cinematic', label: 'Cinematic', suffix: ', cinematic lighting, dramatic composition, film still' },
  { id: 'digital-art', label: 'Digital art', suffix: ', digital painting, vivid colours, concept art' },
  { id: 'islamic-geometric', label: 'Islamic geometric', suffix: ', islamic geometric patterns, arabesque, gold and teal, elegant symmetry' },
  { id: 'watercolor', label: 'Watercolour', suffix: ', soft watercolour, paper texture, gentle wash' },
  { id: '3d', label: '3D render', suffix: ', 3d render, volumetric light, octane, polished' },
  { id: 'minimal', label: 'Minimal', suffix: ', minimal flat design, generous negative space, clean vector' }
];

export function imageCapabilities() {
  return {
    generate: [
      { id: 'openai', label: 'OpenAI Images', configured: Boolean(process.env.OPENAI_API_KEY), env: 'OPENAI_API_KEY' },
      { id: 'pollinations', label: 'Pollinations (keyless)', configured: true, env: null }
    ],
    analyze: { configured: Boolean(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.OPENROUTER_API_KEY), env: 'OPENAI_API_KEY or GEMINI_API_KEY' },
    edit: { configured: Boolean(process.env.OPENAI_API_KEY), env: 'OPENAI_API_KEY' },
    styles: STYLES
  };
}

// Alias kept for route modules that report provider readiness.
export const imageProviderStatus = imageCapabilities;

function ensureDir() {
  fs.mkdirSync(IMAGE_DIR, { recursive: true });
}

function styleSuffix(styleId) {
  return (STYLES.find((s) => s.id === styleId) || STYLES[0]).suffix;
}

function aspectSize(aspect) {
  const map = { '1:1': [1024, 1024], '16:9': [1344, 768], '9:16': [768, 1344], '4:3': [1152, 896], '3:4': [896, 1152] };
  return map[aspect] || map['1:1'];
}

async function openAiImage(prompt, aspect) {
  const [width, height] = aspectSize(aspect);
  const size = aspect === '1:1' ? '1024x1024' : aspect === '16:9' ? '1536x1024' : '1024x1536';
  const res = await fetchJson('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1', prompt, size, n: 1 }),
    timeoutMs: 120000
  });
  if (!res.ok) {
    throw new HttpError(502, `OpenAI image generation failed: ${truncate(res.json?.error?.message || res.text, 300)}`);
  }
  const item = res.json?.data?.[0];
  if (item?.b64_json) {
    ensureDir();
    const name = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
    fs.writeFileSync(path.join(IMAGE_DIR, name), Buffer.from(item.b64_json, 'base64'));
    return { url: `/api/images/file/${name}`, provider: 'OpenAI Images', width, height };
  }
  if (item?.url) return { url: item.url, provider: 'OpenAI Images', width, height };
  throw new HttpError(502, 'OpenAI returned no image data.');
}

async function pollinationsImage(prompt, aspect) {
  const [width, height] = aspectSize(aspect);
  const seed = Math.floor(Math.random() * 1_000_000);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&seed=${seed}&nologo=true&model=flux`;
  const probe = await fetchJson(url, { timeoutMs: 60000 });
  if (!probe.ok) throw new HttpError(502, 'The keyless image service is not responding right now. Try again, or add OPENAI_API_KEY for the OpenAI image provider.');
  return { url, provider: 'Pollinations (Flux)', width, height };
}

export async function generateImage({ prompt, style = 'none', aspect = '1:1' }) {
  const clean = truncate(prompt, 1200).trim();
  if (clean.length < 3) throw new HttpError(400, 'Describe the image you want in a few words.');
  const finalPrompt = `${clean}${styleSuffix(style)}`;
  if (process.env.OPENAI_API_KEY) {
    try {
      const result = await openAiImage(finalPrompt, aspect);
      return { ...result, prompt: clean, style, aspect };
    } catch (err) {
      console.error('[nexus-images] openai failed, falling back to keyless provider:', err.message);
    }
  }
  const result = await pollinationsImage(finalPrompt, aspect);
  return { ...result, prompt: clean, style, aspect };
}

export async function analyzeImage({ imageDataUrl, question, mimeType }) {
  if (!imageDataUrl) throw new HttpError(400, 'Attach an image to analyse.');
  if (!/^data:image\//.test(imageDataUrl)) throw new HttpError(400, 'Only image uploads are supported.');
  const ask = truncate(question || 'Describe this image in detail, then list anything important a reader should notice.', 1500);
  const result = await complete({
    system: `You are ABUMUSA NEXUS AI analysing an image. Describe only what is visible; say explicitly when something cannot be determined from the image.
Never guess a person's identity, and never claim to read text that is not legible. If the image contains Arabic or Hausa text, transcribe it carefully and note uncertainty.`,
    messages: [{ role: 'user', content: ask, images: [{ dataUrl: imageDataUrl, mimeType: mimeType || 'image/jpeg' }] }],
    needsVision: true,
    maxTokens: 1400
  });
  return { analysis: result.text, provider: result.provider, model: result.model };
}

export async function editImage({ imageDataUrl, prompt }) {
  if (!process.env.OPENAI_API_KEY) {
    throw new HttpError(503, 'Image editing needs an OpenAI key (OPENAI_API_KEY). Generation and analysis work without it. Add the key in Settings → Environment variables to enable editing.', { code: 'no_edit_provider' });
  }
  if (!imageDataUrl || !/^data:image\//.test(imageDataUrl)) throw new HttpError(400, 'Attach the image you want to edit.');
  const clean = truncate(prompt, 1200).trim();
  if (clean.length < 3) throw new HttpError(400, 'Describe the edit you want.');
  const [meta, base64] = imageDataUrl.split(',');
  const mime = /data:(image\/[a-z+]+)/.exec(meta)?.[1] || 'image/png';
  const form = new FormData();
  form.append('model', process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1');
  form.append('prompt', `${clean}. Preserve every element the user did not ask to change, including identity, clothing, background and composition.`);
  form.append('image', new Blob([Buffer.from(base64, 'base64')], { type: mime }), 'input.png');
  const res = await fetch('https://api.openai.com/v1/images/edits', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: form
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  if (!res.ok) throw new HttpError(502, `Image edit failed: ${truncate(json?.error?.message || text, 300)}`);
  const item = json?.data?.[0];
  if (item?.b64_json) {
    ensureDir();
    const name = `edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
    fs.writeFileSync(path.join(IMAGE_DIR, name), Buffer.from(item.b64_json, 'base64'));
    return { url: `/api/images/file/${name}`, provider: 'OpenAI Images (edit)' };
  }
  if (item?.url) return { url: item.url, provider: 'OpenAI Images (edit)' };
  throw new HttpError(502, 'The image edit returned no data.');
}

export function imageFilePath(name) {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return null;
  const full = path.join(IMAGE_DIR, name);
  if (!full.startsWith(IMAGE_DIR)) return null;
  return fs.existsSync(full) ? full : null;
}
