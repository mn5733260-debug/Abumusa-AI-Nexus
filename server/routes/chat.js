import express from 'express';
import { store, COLLECTIONS } from '../db.js';
import { requireAuth } from '../auth.js';
import { wrap, str, oneOf, num, bad, notFound, nowIso, id, rateLimit, publicUser } from '../util.js';
import { modeSystem, MODES, MODE_IDS, memoryBlock, sourcesBlock, ISLAMIC_RULES } from '../ai/prompts.js';
import { complete, aiReady, providerCatalog } from '../ai/llm.js';
import { searchQuran, searchHadith } from '../ai/islamic.js';
import { webSearch } from '../ai/research.js';

const router = express.Router();
router.use(requireAuth);

const DEFAULT_SETTINGS = {
  theme: 'dark',
  language: 'en',
  responseStyle: 'balanced',
  memoryAuto: true,
  defaultMode: 'general',
  voiceEnabled: true
};

async function getSettings(userId) {
  const doc = await store.get(COLLECTIONS.settings, userId);
  return { ...DEFAULT_SETTINGS, ...(doc || {}), id: userId };
}

async function userMemories(userId) {
  return store.list(COLLECTIONS.memories, { where: { userId }, sort: { field: 'createdAt', dir: 'desc' } });
}

async function ownedConversation(userId, conversationId) {
  const conversation = await store.get(COLLECTIONS.conversations, conversationId);
  if (!conversation || conversation.userId !== userId) throw notFound('Conversation not found.');
  return conversation;
}

function titleFrom(text) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 57)}…` : clean || 'New conversation';
}

async function retrieveForMode(mode, text) {
  const sources = [];
  const notes = [];
  if (mode === 'islamic') {
    try {
      const verses = await searchQuran(text, { limit: 6 });
      sources.push(...verses);
      notes.push(`${verses.length} Qur'an matches from AlQuran Cloud`);
    } catch (err) {
      notes.push(`Qur'an retrieval unavailable: ${err.message}`);
    }
    try {
      const hadiths = await searchHadith(text, { collection: 'bukhari', limit: 4 });
      sources.push(...hadiths);
      notes.push(`${hadiths.length} hadith matches from Sahih al-Bukhari`);
    } catch (err) {
      notes.push(`Hadith retrieval unavailable: ${err.message}`);
    }
  } else if (mode === 'research') {
    try {
      const result = await webSearch(text, { limit: 8, academic: true });
      sources.push(...result.sources);
      notes.push(`${result.sources.length} live sources via ${result.providersUsed.join(', ')}`);
    } catch (err) {
      notes.push(`Live search unavailable: ${err.message}`);
    }
  }
  return { sources, notes };
}

export async function buildChatRequest({ user, mode, text, history, attachments }) {
  const settings = await getSettings(user.id);
  const memories = await userMemories(user.id);
  const { sources, notes } = await retrieveForMode(mode, text);
  let system = modeSystem(mode);
  if (settings.responseStyle === 'concise') system += '\n\nStyle: keep answers compact — lead with the answer, minimal preamble.';
  if (settings.responseStyle === 'detailed') system += '\n\nStyle: be thorough and structured, with examples and edge cases.';
  if (settings.language === 'ha') system += '\n\nPrefer responding in Hausa when the user writes in Hausa; keep technical terms in English where clearer.';
  if (settings.language === 'ar') system += '\n\nPrefer responding in Arabic when the user writes in Arabic.';
  system += memoryBlock(memories);
  if (sources.length) system += sourcesBlock(sources);
  const messages = history.map((m) => ({ role: m.role, content: m.content }));
  const images = (attachments || []).filter((a) => a.type === 'image' && a.dataUrl).slice(0, 3);
  if (images.length) {
    messages.push({ role: 'user', content: text, images: images.map((i) => ({ dataUrl: i.dataUrl, mimeType: i.mimeType })) });
  } else {
    messages.push({ role: 'user', content: text });
  }
  return { system, messages, sources, notes, needsVision: images.length > 0 };
}

router.get('/conversations', wrap(async (req, res) => {
  const conversations = await store.list(COLLECTIONS.conversations, {
    where: { userId: req.user.id },
    sort: { field: 'updatedAt', dir: 'desc' }
  });
  res.json({ conversations });
}));

router.post('/conversations', wrap(async (req, res) => {
  rateLimit({ key: `conv:${req.user.id}`, limit: 60, windowMs: 60000 });
  const mode = oneOf(req.body?.mode, MODE_IDS, { field: 'Mode', fallback: 'general' });
  const conversation = {
    id: id(),
    userId: req.user.id,
    title: str(req.body?.title, { field: 'Title', max: 120 }) || 'New conversation',
    mode,
    pinned: false,
    messageCount: 0,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  await store.put(COLLECTIONS.conversations, conversation);
  res.status(201).json({ conversation });
}));

router.get('/conversations/:id', wrap(async (req, res) => {
  const conversation = await ownedConversation(req.user.id, req.params.id);
  const messages = await store.list(COLLECTIONS.messages, {
    where: { conversationId: conversation.id },
    sort: { field: 'createdAt', dir: 'asc' }
  });
  res.json({ conversation, messages });
}));

router.patch('/conversations/:id', wrap(async (req, res) => {
  const conversation = await ownedConversation(req.user.id, req.params.id);
  if (req.body?.title !== undefined) conversation.title = str(req.body.title, { field: 'Title', max: 120, required: true });
  if (req.body?.pinned !== undefined) conversation.pinned = Boolean(req.body.pinned);
  if (req.body?.mode !== undefined) conversation.mode = oneOf(req.body.mode, MODE_IDS, { field: 'Mode', fallback: conversation.mode });
  conversation.updatedAt = nowIso();
  await store.put(COLLECTIONS.conversations, conversation);
  res.json({ conversation });
}));

router.delete('/conversations/:id', wrap(async (req, res) => {
  const conversation = await ownedConversation(req.user.id, req.params.id);
  const messages = await store.list(COLLECTIONS.messages, { where: { conversationId: conversation.id } });
  for (const message of messages) await store.del(COLLECTIONS.messages, message.id);
  await store.del(COLLECTIONS.conversations, conversation.id);
  res.json({ ok: true, deletedMessages: messages.length });
}));

router.get('/conversations/:id/search', wrap(async (req, res) => {
  const conversation = await ownedConversation(req.user.id, req.params.id);
  const q = str(req.query.q, { field: 'Search', max: 120 }).toLowerCase();
  const messages = await store.list(COLLECTIONS.messages, { where: { conversationId: conversation.id } });
  res.json({ matches: messages.filter((m) => m.content.toLowerCase().includes(q)).slice(0, 50) });
}));

router.post('/conversations/:id/messages', wrap(async (req, res) => {
  rateLimit({ key: `chat:${req.user.id}`, limit: 40, windowMs: 60000 });
  const conversation = await ownedConversation(req.user.id, req.params.id);
  const content = str(req.body?.content, { field: 'Message', required: true, max: 12000 });
  const mode = oneOf(req.body?.mode, MODE_IDS, { field: 'Mode', fallback: conversation.mode });
  const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments.slice(0, 4) : [];

  const priorMessages = await store.list(COLLECTIONS.messages, {
    where: { conversationId: conversation.id },
    sort: { field: 'createdAt', dir: 'asc' }
  });
  const userMessage = {
    id: id(),
    conversationId: conversation.id,
    userId: req.user.id,
    role: 'user',
    content,
    mode,
    attachments: attachments.map((a) => ({ type: a.type, name: a.name, mimeType: a.mimeType, dataUrl: a.type === 'image' ? a.dataUrl : undefined })),
    createdAt: nowIso()
  };
  await store.put(COLLECTIONS.messages, userMessage);

  const history = priorMessages.slice(-16).map((m) => ({ role: m.role, content: m.content }));
  const { system, messages, sources, notes, needsVision } = await buildChatRequest({
    user: req.user,
    mode,
    text: content,
    history,
    attachments
  });

  let assistantMessage;
  try {
    const result = await complete({ system, messages, needsVision, maxTokens: 2000 });
    assistantMessage = {
      id: id(),
      conversationId: conversation.id,
      userId: req.user.id,
      role: 'assistant',
      content: result.text,
      mode,
      provider: result.provider,
      model: result.model,
      sources,
      retrievalNotes: notes,
      createdAt: nowIso()
    };
    await store.put(COLLECTIONS.messages, assistantMessage);
  } catch (err) {
    await store.put(COLLECTIONS.errors, {
      id: id(),
      scope: 'chat',
      userId: req.user.id,
      message: err.message,
      status: err.status || 500,
      createdAt: nowIso()
    });
    throw err;
  }

  conversation.mode = mode;
  conversation.messageCount = priorMessages.length + 2;
  conversation.updatedAt = nowIso();
  if (conversation.title === 'New conversation' || !priorMessages.length) {
    conversation.title = titleFrom(content);
  }
  await store.put(COLLECTIONS.conversations, conversation);

  res.status(201).json({ userMessage, assistantMessage, conversation, aiReady: aiReady() });
}));

router.post('/chat/ephemeral', wrap(async (req, res) => {
  rateLimit({ key: `ephemeral:${req.user.id}`, limit: 30, windowMs: 60000 });
  const text = str(req.body?.content, { field: 'Message', required: true, max: 8000 });
  const mode = oneOf(req.body?.mode, MODE_IDS, { field: 'Mode', fallback: 'general' });
  const { system, messages, sources, notes, needsVision } = await buildChatRequest({
    user: req.user,
    mode,
    text,
    history: [],
    attachments: []
  });
  const result = await complete({ system, messages, needsVision, maxTokens: 2200 });
  res.json({ content: result.text, provider: result.provider, model: result.model, sources, retrievalNotes: notes, mode });
}));

router.get('/memories', wrap(async (req, res) => {
  res.json({ memories: await userMemories(req.user.id) });
}));

router.post('/memories', wrap(async (req, res) => {
  const content = str(req.body?.content, { field: 'Memory', required: true, max: 600 });
  const kind = oneOf(req.body?.kind, ['preference', 'fact', 'goal', 'context'], { field: 'Kind', fallback: 'fact' });
  const memory = { id: id(), userId: req.user.id, content, kind, createdAt: nowIso(), source: 'user' };
  await store.put(COLLECTIONS.memories, memory);
  res.status(201).json({ memory });
}));

router.patch('/memories/:id', wrap(async (req, res) => {
  const memory = await store.get(COLLECTIONS.memories, req.params.id);
  if (!memory || memory.userId !== req.user.id) throw notFound('Memory not found.');
  if (req.body?.content !== undefined) memory.content = str(req.body.content, { field: 'Memory', required: true, max: 600 });
  if (req.body?.kind !== undefined) memory.kind = oneOf(req.body.kind, ['preference', 'fact', 'goal', 'context'], { field: 'Kind', fallback: memory.kind });
  memory.updatedAt = nowIso();
  await store.put(COLLECTIONS.memories, memory);
  res.json({ memory });
}));

router.delete('/memories/:id', wrap(async (req, res) => {
  const memory = await store.get(COLLECTIONS.memories, req.params.id);
  if (!memory || memory.userId !== req.user.id) throw notFound('Memory not found.');
  await store.del(COLLECTIONS.memories, memory.id);
  res.json({ ok: true });
}));

router.post('/memories/extract', wrap(async (req, res) => {
  const conversationId = str(req.body?.conversationId, { field: 'Conversation', required: true, max: 80 });
  const conversation = await ownedConversation(req.user.id, conversationId);
  const messages = await store.list(COLLECTIONS.messages, { where: { conversationId: conversation.id } });
  if (!messages.length) throw bad('This conversation has no messages yet.');
  const transcript = messages.slice(-20).map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n');
  const result = await complete({
    system: `Extract durable, user-approved facts worth remembering across future conversations.
Return ONLY JSON: {"memories":[{"kind":"preference|fact|goal|context","content":"..."}]}.
Rules: at most 5 items; no sensitive data (passwords, payment details, health details, addresses, IDs); skip anything the user did not state about themselves; skip religious rulings or third-party private information. If nothing is worth saving, return {"memories":[]}.`,
    messages: [{ role: 'user', content: `Conversation:\n${transcript}` }],
    temperature: 0.2,
    maxTokens: 600
  });
  let parsed = { memories: [] };
  try {
    const jsonText = result.text.slice(result.text.indexOf('{'), result.text.lastIndexOf('}') + 1);
    parsed = JSON.parse(jsonText);
  } catch {
    parsed = { memories: [] };
  }
  const saved = [];
  for (const item of (parsed.memories || []).slice(0, 5)) {
    if (!item?.content || typeof item.content !== 'string') continue;
    const memory = {
      id: id(),
      userId: req.user.id,
      content: item.content.slice(0, 400),
      kind: ['preference', 'fact', 'goal', 'context'].includes(item.kind) ? item.kind : 'fact',
      createdAt: nowIso(),
      source: 'ai-extraction',
      conversationId: conversation.id
    };
    await store.put(COLLECTIONS.memories, memory);
    saved.push(memory);
  }
  res.json({ memories: saved, provider: result.provider });
}));

router.get('/settings', wrap(async (req, res) => {
  res.json({ settings: await getSettings(req.user.id) });
}));

router.patch('/settings', wrap(async (req, res) => {
  const current = await getSettings(req.user.id);
  const next = { ...current };
  if (req.body?.theme !== undefined) next.theme = oneOf(req.body.theme, ['dark', 'light'], { field: 'Theme', fallback: current.theme });
  if (req.body?.language !== undefined) next.language = oneOf(req.body.language, ['en', 'ar', 'ha', 'fr', 'ur'], { field: 'Language', fallback: current.language });
  if (req.body?.responseStyle !== undefined) next.responseStyle = oneOf(req.body.responseStyle, ['concise', 'balanced', 'detailed'], { field: 'Response style', fallback: current.responseStyle });
  if (req.body?.memoryAuto !== undefined) next.memoryAuto = Boolean(req.body.memoryAuto);
  if (req.body?.defaultMode !== undefined) next.defaultMode = oneOf(req.body.defaultMode, MODE_IDS, { field: 'Default mode', fallback: current.defaultMode });
  if (req.body?.voiceEnabled !== undefined) next.voiceEnabled = Boolean(req.body.voiceEnabled);
  await store.put(COLLECTIONS.settings, next);
  res.json({ settings: next });
}));

router.get('/profile', wrap(async (req, res) => {
  const conversationCount = await store.count(COLLECTIONS.conversations, (c) => c.userId === req.user.id);
  const memoryCount = await store.count(COLLECTIONS.memories, (m) => m.userId === req.user.id);
  const payments = await store.list(COLLECTIONS.payments, { where: { userId: req.user.id } });
  const images = await store.count(COLLECTIONS.images, (i) => i.userId === req.user.id);
  const videos = await store.list(COLLECTIONS.videos, { where: { userId: req.user.id } });
  res.json({
    user: publicUser(req.user),
    stats: {
      conversations: conversationCount,
      memories: memoryCount,
      payments: payments.length,
      images,
      videos: videos.length,
      videoSecondsGenerated: Math.round(videos.filter((v) => v.status === 'succeeded').reduce((sum, v) => sum + (v.durationSeconds || 0), 0))
    },
    modes: Object.values(MODES).map(({ id: modeId, label, tagline }) => ({ id: modeId, label, tagline })),
    providers: providerCatalog()
  });
}));

router.patch('/profile', wrap(async (req, res) => {
  const user = req.user;
  if (req.body?.name !== undefined) user.name = str(req.body.name, { field: 'Name', required: true, min: 2, max: 60 });
  if (req.body?.avatar !== undefined) user.avatar = oneOf(req.body.avatar, ['nexus', 'teal', 'violet', 'ivory'], { field: 'Avatar', fallback: 'nexus' });
  user.updatedAt = nowIso();
  await store.put(COLLECTIONS.users, user);
  res.json({ user: publicUser(user) });
}));

export { ISLAMIC_RULES, num, getSettings };
export default router;
