import express from 'express';
import { requireAuth } from '../auth.js';
import { wrap, str, oneOf, num, rateLimit, HttpError } from '../util.js';
import { complete } from '../ai/llm.js';
import {
  searchQuran, getVerse, listSurahs, getSurah, searchHadith, getHadith,
  HADITH_COLLECTIONS, TRANSLATIONS, buildQuiz, verseOfTheDay
} from '../ai/islamic.js';
import { ISLAMIC_RULES } from '../ai/prompts.js';

const router = express.Router();
router.use(requireAuth);

router.get('/meta', wrap(async (req, res) => {
  res.json({
    translations: TRANSLATIONS,
    collections: HADITH_COLLECTIONS.map(({ id, name, approx }) => ({ id, name, approx })),
    sources: [
      { name: 'AlQuran Cloud', purpose: "Qur'an text and translations", url: 'https://alquran.cloud' },
      { name: 'Quran.com', purpose: 'Verse links for verification', url: 'https://quran.com' },
      { name: 'Hadith API (fawazahmed0)', purpose: 'Hadith text and numbering', url: 'https://github.com/fawazahmed0/hadith-api' },
      { name: 'Sunnah.com', purpose: 'Reference links for verification', url: 'https://sunnah.com' }
    ]
  });
}));

router.get('/verse-of-the-day', wrap(async (req, res) => {
  const verse = await verseOfTheDay();
  res.json({ verse });
}));

router.get('/surahs', wrap(async (req, res) => {
  res.json({ surahs: await listSurahs() });
}));

router.get('/surah/:number', wrap(async (req, res) => {
  const number = num(req.params.number, { min: 1, max: 114, field: 'Surah' });
  const translation = oneOf(req.query.translation, TRANSLATIONS.map((t) => t.id), { field: 'Translation', fallback: 'en.sahih' });
  res.json({ surah: await getSurah(number, translation) });
}));

router.get('/quran/search', wrap(async (req, res) => {
  rateLimit({ key: `quran:${req.user.id}`, limit: 60, windowMs: 60000 });
  const q = str(req.query.q, { field: 'Query', required: true, max: 200 });
  const translation = oneOf(req.query.translation, TRANSLATIONS.map((t) => t.id), { field: 'Translation', fallback: 'en.sahih' });
  const verses = await searchQuran(q, { translation, limit: 12 });
  res.json({ query: q, translation, count: verses.length, verses });
}));

router.get('/quran/verse/:surah/:ayah', wrap(async (req, res) => {
  const surah = num(req.params.surah, { min: 1, max: 114 });
  const ayah = num(req.params.ayah, { min: 1, max: 286 });
  const translation = oneOf(req.query.translation, TRANSLATIONS.map((t) => t.id), { field: 'Translation', fallback: 'en.sahih' });
  const verse = await getVerse(surah, ayah, translation);
  if (!verse) throw new HttpError(404, 'That verse reference was not found.');
  res.json({ verse });
}));

router.get('/hadith/search', wrap(async (req, res) => {
  rateLimit({ key: `hadith:${req.user.id}`, limit: 40, windowMs: 60000 });
  const q = str(req.query.q, { field: 'Query', required: true, max: 200 });
  const collection = oneOf(req.query.collection, HADITH_COLLECTIONS.map((c) => c.id), { field: 'Collection', fallback: 'bukhari' });
  const hadiths = await searchHadith(q, { collection, limit: 10 });
  res.json({
    query: q,
    collection,
    count: hadiths.length,
    hadiths,
    notice: 'Grades are shown when the dataset provides them. Where a grade is missing, verify with the printed collection or a qualified scholar.'
  });
}));

router.get('/hadith/:collection/:number', wrap(async (req, res) => {
  const collection = oneOf(req.params.collection, HADITH_COLLECTIONS.map((c) => c.id), { field: 'Collection', fallback: 'bukhari' });
  const number = num(req.params.number, { min: 1, max: 20000 });
  res.json({ hadith: await getHadith(collection, number) });
}));

router.post('/ask', wrap(async (req, res) => {
  rateLimit({ key: `islamask:${req.user.id}`, limit: 25, windowMs: 60000 });
  const question = str(req.body?.question, { field: 'Question', required: true, max: 3000 });
  const translation = oneOf(req.body?.translation, TRANSLATIONS.map((t) => t.id), { field: 'Translation', fallback: 'en.sahih' });
  const collection = oneOf(req.body?.collection, HADITH_COLLECTIONS.map((c) => c.id), { field: 'Collection', fallback: 'bukhari' });

  const sources = [];
  const retrievalNotes = [];
  try {
    sources.push(...(await searchQuran(question, { translation, limit: 6 })));
  } catch (err) {
    retrievalNotes.push(`Qur'an search failed: ${err.message}`);
  }
  try {
    sources.push(...(await searchHadith(question, { collection, limit: 5 })));
  } catch (err) {
    retrievalNotes.push(`Hadith search failed: ${err.message}`);
  }

  const sourcesBlock = sources.length
    ? `\n\nSOURCES (retrieved live from primary-text APIs — cite by number):\n${sources
        .map((s, i) => `[${i + 1}] ${s.reference}${s.grade ? ` (${s.grade})` : ''}: ${String(s.text).slice(0, 800)}${s.url ? `\nURL: ${s.url}` : ''}`)
        .join('\n\n')}`
    : '\n\nSOURCES: none retrieved. Say so plainly and do not quote any verse or hadith.';

  const result = await complete({
    system: `You are ABUMUSA NEXUS AI in Islamic Knowledge mode.\n${ISLAMIC_RULES}${sourcesBlock}`,
    messages: [{ role: 'user', content: question }],
    temperature: 0.35,
    maxTokens: 2200
  });

  res.json({
    answer: result.text,
    provider: result.provider,
    model: result.model,
    sources,
    retrievalNotes,
    translation
  });
}));

router.post('/compare', wrap(async (req, res) => {
  rateLimit({ key: `compare:${req.user.id}`, limit: 15, windowMs: 60000 });
  const topic = str(req.body?.topic, { field: 'Topic', required: true, max: 600 });
  const traditions = Array.isArray(req.body?.traditions) && req.body.traditions.length
    ? req.body.traditions.slice(0, 5).map((t) => str(t, { field: 'Tradition', max: 60 }))
    : ['Islam', 'Christianity', 'Judaism'];

  let sources = [];
  try {
    sources = await searchQuran(topic, { limit: 5 });
  } catch {
    sources = [];
  }
  const sourcesBlock = sources.length
    ? `\n\nQUR'AN SOURCES (quote only from these):\n${sources.map((s, i) => `[${i + 1}] ${s.reference}: ${s.text}`).join('\n')}`
    : '\n\nQUR\'AN SOURCES: none retrieved. Do not quote verses.';

  const result = await complete({
    system: `You are ABUMUSA NEXUS AI in Comparative Religion mode. Compare ${traditions.join(', ')} on the topic, fairly and accurately, using each tradition's own terminology.
Structure: "Overview", then one section per tradition, then "Points of convergence", "Real differences", "Common misreadings", "Reading list" (only well-known primary texts, no invented editions or page numbers).
Never caricature a tradition. Never quote scripture that is not supplied in SOURCES as verbatim text; you may name a passage by reference and say the reader should verify it.${sourcesBlock}`,
    messages: [{ role: 'user', content: `Topic: ${topic}` }],
    temperature: 0.4,
    maxTokens: 2400
  });

  res.json({ comparison: result.text, provider: result.provider, model: result.model, sources, traditions });
}));

router.get('/quiz', wrap(async (req, res) => {
  rateLimit({ key: `quiz:${req.user.id}`, limit: 20, windowMs: 60000 });
  const translation = oneOf(req.query.translation, TRANSLATIONS.map((t) => t.id), { field: 'Translation', fallback: 'en.sahih' });
  res.json(await buildQuiz({ translation, count: 5 }));
}));

export default router;
