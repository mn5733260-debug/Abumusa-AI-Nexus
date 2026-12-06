import express from 'express';
import { store, COLLECTIONS } from '../db.js';
import { requireAuth } from '../auth.js';
import { wrap, str, oneOf, num, rateLimit, nowIso, id, bad, notFound, HttpError } from '../util.js';
import { webSearch, researchProviderStatus } from '../ai/research.js';
import { generateImage, analyzeImage, editImage, imageFilePath, STYLES, imageProviderStatus } from '../ai/images.js';
import { synthesizeSpeech, ttsProviders, VOICE_OPTIONS } from '../ai/voice.js';
import { startVideoJob, pollVideoJob, videoProviders, FREE_VIDEO_SECONDS, PREMIUM_VIDEO_SECONDS } from '../ai/video.js';
import { complete, aiReady } from '../ai/llm.js';

const router = express.Router();
router.use(requireAuth);

const isPremium = (user) => user.plan === 'premium' && (!user.premiumUntil || user.premiumUntil > nowIso());

/* ------------------------------- research ------------------------------- */

router.get('/research/providers', wrap(async (req, res) => {
  res.json({ providers: researchProviderStatus() });
}));

router.post('/research', wrap(async (req, res) => {
  rateLimit({ key: `research:${req.user.id}`, limit: 20, windowMs: 60000 });
  const query = str(req.body?.query, { field: 'Query', required: true, max: 400 });
  const academic = Boolean(req.body?.academic);
  const result = await webSearch(query, { limit: 8, academic });

  let summary = null;
  let synthesisError = null;
  if (aiReady() && result.sources.length) {
    try {
      const sourcesBlock = result.sources
        .map((s, i) => `[${i + 1}] ${s.title} — ${s.url}\n${String(s.snippet || '').slice(0, 700)}`)
        .join('\n\n');
      const out = await complete({
        system: `You are ABUMUSA NEXUS AI in Live Research mode. Today is ${new Date().toISOString().slice(0, 10)}.
Summarise ONLY the supplied sources. Use inline markers like [1], [2] that match the source list. If sources disagree, say so. If the sources do not answer the question, say what is missing instead of guessing. Never invent facts, dates or quotations. End with a "Sources" list of the URLs you actually used.`,
        messages: [{ role: 'user', content: `Question: ${query}\n\nSOURCES:\n${sourcesBlock}` }],
        temperature: 0.3,
        maxTokens: 1800
      });
      summary = out.text;
    } catch (err) {
      synthesisError = err.message;
    }
  }

  res.json({
    query,
    academic,
    providersUsed: result.providersUsed,
    sources: result.sources,
    summary,
    synthesisError,
    retrievedAt: nowIso()
  });
}));

router.post('/research/trends', wrap(async (req, res) => {
  rateLimit({ key: `trends:${req.user.id}`, limit: 15, windowMs: 60000 });
  const topic = str(req.body?.topic, { field: 'Topic', required: true, max: 200 });
  const platforms = Array.isArray(req.body?.platforms) && req.body.platforms.length
    ? req.body.platforms.slice(0, 6).map((p) => str(p, { field: 'Platform', max: 40 }))
    : ['YouTube', 'X', 'TikTok', 'Instagram', 'Facebook'];

  const queries = [
    `${topic} trending ${new Date().getFullYear()}`,
    `${topic} public discussion`,
    ...platforms.map((p) => `${topic} site:${p === 'X' ? 'x.com' : `${p.toLowerCase()}.com`}`)
  ];
  const collected = [];
  const providerSet = new Set();
  for (const q of queries.slice(0, 5)) {
    try {
      const r = await webSearch(q, { limit: 4 });
      r.providersUsed.forEach((p) => providerSet.add(p));
      collected.push(...r.sources);
    } catch {
      /* one provider failure should not abort the trend scan */
    }
  }
  const seen = new Set();
  const sources = collected.filter((s) => (seen.has(s.url) ? false : seen.add(s.url))).slice(0, 18);

  let brief = null;
  if (aiReady() && sources.length) {
    try {
      const out = await complete({
        system: `You are ABUMUSA NEXUS AI in Social Trend Research mode. Using only the supplied public web results, produce:
1) Emerging themes (with [n] citations)
2) What audiences are discussing
3) Content ideas (3-5 angles) with suggested hooks
4) Gaps and risks
5) Verification notes: what you could NOT confirm, and that private/authenticated platform data is not accessible.
Never invent metrics, view counts, follower counts or platform APIs you do not have.`,
        messages: [{ role: 'user', content: `Topic: ${topic}\nPlatforms: ${platforms.join(', ')}\n\nPUBLIC RESULTS:\n${sources.map((s, i) => `[${i + 1}] ${s.title} — ${s.url}\n${String(s.snippet || '').slice(0, 500)}`).join('\n\n')}` }],
        temperature: 0.5,
        maxTokens: 1600
      });
      brief = out.text;
    } catch {
      brief = null;
    }
  }

  res.json({
    topic,
    platforms,
    sources,
    providersUsed: [...providerSet],
    brief,
    accessNote:
      'This module reads public web and search results only. Private accounts, logged-in feeds and platform APIs that require credentials are not accessed.'
  });
}));

/* --------------------------------- voice -------------------------------- */

router.get('/voice/status', wrap(async (req, res) => {
  res.json({
    providers: ttsProviders().map(({ id, label, env, ready, model }) => ({ id, label, env, ready, model })),
    voices: VOICE_OPTIONS,
    browserFallback: true
  });
}));

// Spoken half of the live voice loop. The client posts the assistant reply and
// gets playable audio back, so the conversation is genuinely two-way.
router.post('/voice/tts', wrap(async (req, res) => {
  rateLimit({ key: `tts:${req.user.id}`, limit: 40, windowMs: 60000 });
  const text = str(req.body?.text, { field: 'Text', required: true, max: 4000 });
  const voice = str(req.body?.voice, { field: 'Voice', max: 40 }) || undefined;
  const out = await synthesizeSpeech({ text, voice });
  res.json(out);
}));

/* -------------------------------- images -------------------------------- */

router.get('/images/status', wrap(async (req, res) => {
  res.json({ providers: imageProviderStatus(), styles: STYLES });
}));

router.get('/images', wrap(async (req, res) => {
  const images = await store.list(COLLECTIONS.images, { where: { userId: req.user.id }, sort: { field: 'createdAt', dir: 'desc' } });
  res.json({ images: images.slice(0, 60) });
}));

// Generated OpenAI images are written to disk and referenced as /api/images/file/<name>.
// Without this route every stored generation renders as a broken image.
router.get('/images/file/:name', wrap(async (req, res) => {
  const file = imageFilePath(req.params.name);
  if (!file) throw notFound('Image not found.');
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.sendFile(file);
}));

router.post('/images/generate', wrap(async (req, res) => {
  rateLimit({ key: `imggen:${req.user.id}`, limit: 12, windowMs: 60000 });
  const prompt = str(req.body?.prompt, { field: 'Prompt', required: true, max: 1500 });
  const style = oneOf(req.body?.style, STYLES.map((s) => s.id), { field: 'Style', fallback: 'none' });
  const aspect = oneOf(req.body?.aspect, ['square', 'landscape', 'portrait'], { field: 'Aspect', fallback: 'square' });

  const image = await generateImage({ prompt, style, aspect });
  const record = {
    id: id(),
    userId: req.user.id,
    kind: 'generation',
    prompt,
    style,
    aspect,
    provider: image.provider,
    model: image.model,
    url: image.url,
    mimeType: image.mimeType || 'image/jpeg',
    revisedPrompt: image.revisedPrompt || null,
    createdAt: nowIso()
  };
  await store.put(COLLECTIONS.images, record);
  res.status(201).json({ image: record });
}));

router.post('/images/analyze', wrap(async (req, res) => {
  rateLimit({ key: `imgview:${req.user.id}`, limit: 20, windowMs: 60000 });
  const dataUrl = str(req.body?.dataUrl, { field: 'Image', required: true, max: 8_000_000 });
  if (!dataUrl.startsWith('data:image/')) throw bad('Upload a PNG, JPEG, WebP or GIF image.');
  const question = str(req.body?.question, { field: 'Question', max: 1000 }) || 'Describe this image in detail, then note any text, diagrams or data it contains.';
  const result = await analyzeImage({ dataUrl, question });
  const analysisText = result.analysis || result.text || '';
  const record = {
    id: id(),
    userId: req.user.id,
    kind: 'analysis',
    prompt: question,
    provider: result.provider,
    model: result.model,
    url: null,
    analysis: analysisText,
    createdAt: nowIso()
  };
  await store.put(COLLECTIONS.images, record);
  res.json({ analysis: analysisText, provider: result.provider, model: result.model, image: record });
}));

router.post('/images/edit', wrap(async (req, res) => {
  rateLimit({ key: `imgedit:${req.user.id}`, limit: 10, windowMs: 60000 });
  const dataUrl = str(req.body?.dataUrl, { field: 'Image', required: true, max: 8_000_000 });
  if (!dataUrl.startsWith('data:image/')) throw bad('Upload a PNG, JPEG or WebP image to edit.');
  const instruction = str(req.body?.instruction, { field: 'Instruction', required: true, max: 1500 });
  const preserve = Array.isArray(req.body?.preserve) ? req.body.preserve.slice(0, 8).map((p) => str(p, { field: 'Preserve item', max: 120 })) : [];
  const result = await editImage({ dataUrl, instruction, preserve });
  const record = {
    id: id(),
    userId: req.user.id,
    kind: 'edit',
    prompt: instruction,
    preserve,
    provider: result.provider,
    model: result.model,
    url: result.url,
    mimeType: result.mimeType || 'image/png',
    createdAt: nowIso()
  };
  await store.put(COLLECTIONS.images, record);
  res.status(201).json({ image: record, note: result.note || null });
}));

/* --------------------------------- video -------------------------------- */

function videoUsage(user) {
  const allowance = isPremium(user) ? PREMIUM_VIDEO_SECONDS : Number(user.videoAllowanceSeconds || FREE_VIDEO_SECONDS);
  const used = Number(user.videoSecondsUsed || 0);
  const reserved = Number(user.videoReservedSeconds || 0);
  return {
    allowanceSeconds: allowance,
    usedSeconds: Math.round(used * 100) / 100,
    reservedSeconds: Math.round(reserved * 100) / 100,
    remainingSeconds: Math.max(0, Math.round((allowance - used - reserved) * 100) / 100),
    premium: isPremium(user),
    plan: user.plan
  };
}

router.get('/video/usage', wrap(async (req, res) => {
  const videos = await store.list(COLLECTIONS.videos, { where: { userId: req.user.id }, sort: { field: 'createdAt', dir: 'desc' } });
  res.json({ usage: videoUsage(req.user), videos: videos.slice(0, 40), providers: videoProviders().map(({ id: pid, label, env, ready }) => ({ id: pid, label, env, ready })) });
}));

router.post('/video/generate', wrap(async (req, res) => {
  rateLimit({ key: `video:${req.user.id}`, limit: 6, windowMs: 60000 });
  const prompt = str(req.body?.prompt, { field: 'Prompt', required: true, max: 1200 });
  const durationSeconds = num(req.body?.durationSeconds ?? 6, { field: 'Duration', min: 2, max: 60 });
  const aspect = oneOf(req.body?.aspect, ['16:9', '9:16', '1:1'], { field: 'Aspect', fallback: '16:9' });
  const imageUrl = req.body?.imageUrl ? str(req.body.imageUrl, { field: 'Source image URL', max: 2000 }) : null;

  const user = req.user;
  const usage = videoUsage(user);
  if (usage.remainingSeconds < durationSeconds) {
    throw new HttpError(402, `Your ${usage.premium ? 'premium' : 'free'} video allowance has ${usage.remainingSeconds}s left, and this clip needs ${durationSeconds}s. Upgrade to Premium for more video time.`, {
      code: 'VIDEO_ALLOWANCE_EXHAUSTED',
      usage,
      upgradeRequired: true
    });
  }

  const providers = videoProviders();
  const readyProvider = providers.find((p) => p.ready);
  if (!readyProvider) {
    throw new HttpError(503, 'Video generation is not connected yet. Add a video provider key (REPLICATE_API_KEY or FAL_KEY) in Settings → Environment variables to enable it. No allowance was deducted.', {
      code: 'VIDEO_PROVIDER_MISSING',
      providers: providers.map(({ id: pid, label, env }) => ({ id: pid, label, env }))
    });
  }

  // Reserve the duration server-side so parallel requests cannot exceed the allowance.
  user.videoReservedSeconds = Number(user.videoReservedSeconds || 0) + durationSeconds;
  user.updatedAt = nowIso();
  await store.put(COLLECTIONS.users, user);

  const video = {
    id: id(),
    userId: user.id,
    prompt,
    durationSeconds,
    aspect,
    sourceImage: imageUrl,
    provider: readyProvider.id,
    model: readyProvider.model,
    status: 'starting',
    videoUrl: null,
    providerJobId: null,
    error: null,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  await store.put(COLLECTIONS.videos, video);

  try {
    const started = await startVideoJob({ provider: readyProvider, prompt, durationSeconds, aspect, imageUrl });
    video.providerJobId = started.jobId;
    video.status = started.status || 'processing';
    video.updatedAt = nowIso();
    await store.put(COLLECTIONS.videos, video);
  } catch (err) {
    user.videoReservedSeconds = Math.max(0, Number(user.videoReservedSeconds || 0) - durationSeconds);
    await store.put(COLLECTIONS.users, user);
    video.status = 'failed';
    video.error = err.message;
    await store.put(COLLECTIONS.videos, video);
    throw err;
  }

  res.status(202).json({ video, usage: videoUsage(user) });
}));

router.post('/video/:id/poll', wrap(async (req, res) => {
  const video = await store.get(COLLECTIONS.videos, req.params.id);
  if (!video || video.userId !== req.user.id) throw notFound('Video job not found.');
  if (['succeeded', 'failed', 'canceled'].includes(video.status)) {
    return res.json({ video, usage: videoUsage(req.user) });
  }

  const provider = videoProviders().find((p) => p.id === video.provider);
  let outcome;
  try {
    outcome = await pollVideoJob({ provider, jobId: video.providerJobId });
  } catch (err) {
    res.json({ video, usage: videoUsage(req.user), pollError: err.message });
    return;
  }

  const user = req.user;
  if (outcome.status === 'succeeded') {
    video.status = 'succeeded';
    video.videoUrl = outcome.videoUrl;
    video.completedAt = nowIso();
    user.videoSecondsUsed = Number(user.videoSecondsUsed || 0) + Number(video.durationSeconds || 0);
    user.videoReservedSeconds = Math.max(0, Number(user.videoReservedSeconds || 0) - Number(video.durationSeconds || 0));
  } else if (outcome.status === 'failed') {
    video.status = 'failed';
    video.error = outcome.error || 'The video provider rejected this job.';
    user.videoReservedSeconds = Math.max(0, Number(user.videoReservedSeconds || 0) - Number(video.durationSeconds || 0));
  } else {
    video.status = outcome.status || 'processing';
  }
  video.updatedAt = nowIso();
  await store.put(COLLECTIONS.videos, video);
  user.updatedAt = nowIso();
  await store.put(COLLECTIONS.users, user);
  res.json({ video, usage: videoUsage(user) });
}));

/* -------------------------------- agents -------------------------------- */

async function runAgentTask(taskId) {
  const task = await store.get(COLLECTIONS.agents, taskId);
  if (!task) return;
  const steps = [];
  const push = async (title, detail, status = 'done') => {
    steps.push({ title, detail, status, at: nowIso() });
    task.steps = steps;
    task.updatedAt = nowIso();
    await store.put(COLLECTIONS.agents, task);
  };

  try {
    if (!aiReady()) throw new HttpError(503, 'No AI model is connected yet. Add a provider key (for example GEMINI_API_KEY) in Settings → Environment variables, then reload.');
    await push('Understanding the request', task.goal.slice(0, 300));

    const planOut = await complete({
      system: 'You are ABUMUSA NEXUS AI in Agent mode. Break the goal into 3-6 concrete steps. Return ONLY JSON: {"steps":["..."]}. Each step must be something you can do with text reasoning, live web search, or the user\'s uploaded text. No claims of controlling other computers or accounts.',
      messages: [{ role: 'user', content: task.goal }],
      temperature: 0.3,
      maxTokens: 500
    });
    let plan = [];
    try {
      plan = JSON.parse(planOut.text.slice(planOut.text.indexOf('{'), planOut.text.lastIndexOf('}') + 1)).steps || [];
    } catch {
      plan = [];
    }
    plan = plan.slice(0, 6);
    await push('Plan drafted', plan.length ? plan.map((s, i) => `${i + 1}. ${s}`).join('\n') : 'Plan created from the goal directly.');

    const current = await store.get(COLLECTIONS.agents, taskId);
    if (current.status === 'canceled') return;

    let sources = [];
    if (task.research !== false) {
      try {
        const r = await webSearch(task.goal, { limit: 6 });
        sources = r.sources;
        await push('Live research', sources.length ? `${sources.length} public sources retrieved via ${r.providersUsed.join(', ')}` : 'No public sources returned for this goal.');
      } catch (err) {
        await push('Live research', `Search unavailable: ${err.message}`, 'warn');
      }
    }

    const afterResearch = await store.get(COLLECTIONS.agents, taskId);
    if (afterResearch.status === 'canceled') return;

    const reportOut = await complete({
      system: `You are ABUMUSA NEXUS AI Agent mode. Produce the deliverable for the goal. Use headings, then the result. Cite live sources with [n] when used, and clearly label anything you could not verify. Be explicit about what you did NOT do (no external account actions, no deployments, no background jobs). Today is ${new Date().toISOString().slice(0, 10)}.`,
      messages: [{
        role: 'user',
        content: `GOAL: ${task.goal}\n\nPLAN:\n${plan.map((s, i) => `${i + 1}. ${s}`).join('\n') || '(direct)'}\n\nLIVE SOURCES:\n${sources.map((s, i) => `[${i + 1}] ${s.title} — ${s.url}\n${String(s.snippet || '').slice(0, 400)}`).join('\n\n') || '(none)'}`
      }],
      temperature: 0.4,
      maxTokens: 2600
    });

    task.report = reportOut.text;
    task.sources = sources;
    task.status = 'completed';
    task.completedAt = nowIso();
    await push('Deliverable ready', 'Report generated with the evidence gathered above.');
  } catch (err) {
    task.status = 'failed';
    task.error = err.message;
    task.steps = steps;
    task.updatedAt = nowIso();
    await store.put(COLLECTIONS.agents, task);
  }
}

router.get('/agents', wrap(async (req, res) => {
  const tasks = await store.list(COLLECTIONS.agents, { where: { userId: req.user.id }, sort: { field: 'createdAt', dir: 'desc' } });
  res.json({ tasks: tasks.slice(0, 30) });
}));

router.post('/agents', wrap(async (req, res) => {
  rateLimit({ key: `agent:${req.user.id}`, limit: 8, windowMs: 60000 });
  const goal = str(req.body?.goal, { field: 'Goal', required: true, max: 4000 });
  if (!aiReady()) throw new HttpError(503, 'No AI model is connected yet. Add a provider key (for example GEMINI_API_KEY) in Settings → Environment variables, then reload.');
  const task = {
    id: id(),
    userId: req.user.id,
    goal,
    research: req.body?.research !== false,
    status: 'running',
    steps: [],
    report: null,
    sources: [],
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  await store.put(COLLECTIONS.agents, task);
  runAgentTask(task.id).catch((err) => console.error('[nexus-agent]', err.message));
  res.status(202).json({ task });
}));

router.get('/agents/:id', wrap(async (req, res) => {
  const task = await store.get(COLLECTIONS.agents, req.params.id);
  if (!task || task.userId !== req.user.id) throw notFound('Task not found.');
  res.json({ task });
}));

router.post('/agents/:id/cancel', wrap(async (req, res) => {
  const task = await store.get(COLLECTIONS.agents, req.params.id);
  if (!task || task.userId !== req.user.id) throw notFound('Task not found.');
  if (!['completed', 'failed'].includes(task.status)) {
    task.status = 'canceled';
    task.updatedAt = nowIso();
    await store.put(COLLECTIONS.agents, task);
  }
  res.json({ task });
}));

/* ------------------------------ code studio ----------------------------- */

const LANGUAGES = ['javascript', 'typescript', 'python', 'java', 'c', 'cpp', 'php', 'sql', 'html', 'css', 'bash', 'go', 'rust', 'csharp'];

router.post('/code', wrap(async (req, res) => {
  rateLimit({ key: `code:${req.user.id}`, limit: 25, windowMs: 60000 });
  const instruction = str(req.body?.instruction, { field: 'Instruction', required: true, max: 6000 });
  const language = oneOf(req.body?.language, LANGUAGES, { field: 'Language', fallback: 'javascript' });
  const task = oneOf(req.body?.task, ['generate', 'explain', 'debug', 'review', 'optimize', 'project'], { field: 'Task', fallback: 'generate' });
  const code = req.body?.code ? str(req.body.code, { field: 'Code', max: 20000 }) : '';

  const prompts = {
    generate: `Write production-quality ${language}. Return the complete code in one fenced block, then a short "How it works" and "Edge cases" note.`,
    explain: `Explain the supplied ${language} code line by line for a developer. Point out risks. Return no rewritten code unless something is wrong.`,
    debug: `Find the defect(s) in the supplied ${language} code. Explain the root cause, then give the corrected code in a fenced block, then a test you can run.`,
    review: `Perform a code review of the supplied ${language} code: correctness, security (injection, authz, secrets, unsafe deserialization), performance, readability. Prioritise findings P1/P2/P3 with concrete fixes.`,
    optimize: `Optimise the supplied ${language} code for clarity and performance without changing behaviour. Show the diff summary and the new code.`,
    project: `Design a small but complete project. Return ONLY JSON: {"name":"...","summary":"...","tree":["path/..."],"files":[{"path":"...","content":"..."}],"run":["command"],"notes":["..."]}. Files must be complete and runnable, include package/config files, and avoid placeholders like TODO. Maximum 8 files.`
  };

  const result = await complete({
    system: `You are ABUMUSA NEXUS AI Coding Studio. ${prompts[task]}\nNever claim the code is deployed or executed. If a runtime step is needed, list the exact commands. Never include real credentials; use environment variables.`,
    messages: [{ role: 'user', content: code ? `INSTRUCTION:\n${instruction}\n\nCODE:\n${code}` : instruction }],
    temperature: 0.25,
    maxTokens: 3000
  });

  let project = null;
  if (task === 'project') {
    try {
      project = JSON.parse(result.text.slice(result.text.indexOf('{'), result.text.lastIndexOf('}') + 1));
    } catch {
      project = null;
    }
  }

  const record = {
    id: id(),
    userId: req.user.id,
    task,
    language,
    instruction,
    code,
    output: result.text,
    project,
    provider: result.provider,
    model: result.model,
    createdAt: nowIso()
  };
  await store.put(COLLECTIONS.codeRuns, record);
  res.json({ run: record });
}));

router.get('/code', wrap(async (req, res) => {
  const runs = await store.list(COLLECTIONS.codeRuns, { where: { userId: req.user.id }, sort: { field: 'createdAt', dir: 'desc' } });
  res.json({ runs: runs.slice(0, 25) });
}));

export { isPremium, videoUsage };
export default router;
