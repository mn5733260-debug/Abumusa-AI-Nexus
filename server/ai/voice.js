import { HttpError, fetchJson, truncate } from '../util.js';
import { readEnv } from './llm.js';

/**
 * Server-side neural speech for live voice conversation.
 *
 * The browser already provides speech recognition; this module provides the
 * spoken half of the loop so replies are real synthesised audio rather than a
 * robotic on-device voice. Providers are tried in order and the caller falls
 * back to the device voice only when nothing is configured.
 */

const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
const GEMINI_TTS_VOICE = process.env.GEMINI_TTS_VOICE || 'Kore';
const OPENAI_TTS_MODEL = process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts';

// Spoken replies are capped: a long essay costs latency and mobile data, and
// nobody listens to 3000 words of TTS.
const MAX_SPEECH_CHARS = 700;

export const VOICE_OPTIONS = [
  { id: 'Kore', label: 'Kore — warm, female' },
  { id: 'Puck', label: 'Puck — bright, male' },
  { id: 'Charon', label: 'Charon — deep, male' },
  { id: 'Aoede', label: 'Aoede — light, female' }
];

export function ttsProviders() {
  return [
    {
      id: 'gemini',
      label: 'Google Gemini TTS',
      env: 'GEMINI_API_KEY',
      ready: Boolean(readEnv('GEMINI_API_KEY')),
      model: GEMINI_TTS_MODEL
    },
    {
      id: 'openai',
      label: 'OpenAI TTS',
      env: 'OPENAI_API_KEY',
      ready: Boolean(readEnv('OPENAI_API_KEY')),
      model: OPENAI_TTS_MODEL
    }
  ];
}

export function ttsReady() {
  return ttsProviders().find((p) => p.ready) || null;
}

/** Wrap raw PCM in a WAV header so a browser can play it directly. */
function pcmToWav(pcm, sampleRate, channels = 1, bitsPerSample = 16) {
  const header = Buffer.alloc(44);
  const dataSize = pcm.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE((sampleRate * channels * bitsPerSample) / 8, 28);
  header.writeUInt16LE((channels * bitsPerSample) / 8, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * Halve the sample rate by averaging sample pairs. Speech at 12 kHz is still
 * clear and halves the bytes sent to a phone on mobile data.
 */
function halveSampleRate(pcm) {
  const samples = Math.floor(pcm.length / 4);
  const out = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const a = pcm.readInt16LE(i * 4);
    const b = pcm.readInt16LE(i * 4 + 2);
    out.writeInt16LE(Math.round((a + b) / 2), i * 2);
  }
  return out;
}

async function geminiSpeech(text, voice) {
  const key = encodeURIComponent(readEnv('GEMINI_API_KEY'));
  const body = {
    contents: [{ role: 'user', parts: [{ text: `Speak this reply naturally and warmly, as a helpful assistant: ${text}` }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || GEMINI_TTS_VOICE } } }
    }
  };
  const res = await fetchJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_TTS_MODEL)}:generateContent?key=${key}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: 45000
    }
  );
  if (!res.ok) {
    throw new HttpError(502, `Gemini speech failed: ${truncate(res.json?.error?.message || res.text || `HTTP ${res.status}`, 300)}`);
  }
  const parts = res.json?.candidates?.[0]?.content?.parts || [];
  const part = parts.find((p) => p.inlineData?.data || p.inline_data?.data);
  const inline = part?.inlineData || part?.inline_data;
  if (!inline?.data) throw new HttpError(502, 'Gemini returned no audio for that reply.');
  const mime = inline.mimeType || inline.mime_type || 'audio/L16;rate=24000';
  const rate = Number(/rate=(\d+)/i.exec(mime)?.[1] || 24000);
  let pcm = Buffer.from(inline.data, 'base64');
  let outRate = rate;
  if (rate >= 24000) {
    pcm = halveSampleRate(pcm);
    outRate = Math.round(rate / 2);
  }
  return {
    audio: `data:audio/wav;base64,${pcmToWav(pcm, outRate).toString('base64')}`,
    mimeType: 'audio/wav',
    provider: 'Google Gemini TTS',
    model: GEMINI_TTS_MODEL,
    sampleRate: outRate
  };
}

async function openAiSpeech(text, voice) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${readEnv('OPENAI_API_KEY')}` },
      body: JSON.stringify({
        model: OPENAI_TTS_MODEL,
        voice: /^[a-z]+$/.test(String(voice || '')) ? voice : 'alloy',
        input: text,
        response_format: 'mp3'
      }),
      signal: controller.signal
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new HttpError(502, `OpenAI speech failed: ${truncate(detail, 300)}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new HttpError(502, 'OpenAI returned no audio.');
    return {
      audio: `data:audio/mpeg;base64,${buf.toString('base64')}`,
      mimeType: 'audio/mpeg',
      provider: 'OpenAI TTS',
      model: OPENAI_TTS_MODEL
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Synthesise speech for a reply.
 * @returns {Promise<{audio: string, mimeType: string, provider: string, model: string}>}
 */
export async function synthesizeSpeech({ text, voice }) {
  const spoken = truncate(String(text || '').replace(/```[\s\S]*?```/g, ' code block ').trim(), MAX_SPEECH_CHARS);
  if (!spoken) throw new HttpError(400, 'There is nothing to speak.');

  const ready = ttsProviders().filter((p) => p.ready);
  if (!ready.length) {
    throw new HttpError(
      503,
      'Live voice audio needs a speech provider key (GEMINI_API_KEY or OPENAI_API_KEY). Add one in Settings → Environment variables; until then the browser voice is used.',
      { code: 'no_tts_provider', providers: ttsProviders() }
    );
  }

  const failures = [];
  for (const provider of ready) {
    try {
      const out = provider.id === 'gemini' ? await geminiSpeech(spoken, voice) : await openAiSpeech(spoken, voice);
      return { ...out, text: spoken };
    } catch (err) {
      failures.push(`${provider.id}: ${err.message}`);
      console.error(`[nexus-voice] ${provider.id} speech failed:`, err.message);
    }
  }
  throw new HttpError(502, `Speech synthesis failed. ${failures.join(' | ')}`, { code: 'tts_failure' });
}
