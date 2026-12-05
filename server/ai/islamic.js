import { HttpError, fetchJson, truncate } from '../util.js';

const QURAN_API = 'https://api.alquran.cloud/v1';
const HADITH_CDN = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1';

const cache = new Map();
const CACHE_MAX = 24;

async function cached(key, ttlMs, loader) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await loader();
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

export const TRANSLATIONS = [
  { id: 'en.sahih', label: 'Saheeh International (English)' },
  { id: 'en.pickthall', label: 'Pickthall (English)' },
  { id: 'en.yusufali', label: 'Yusuf Ali (English)' },
  { id: 'ha.gumi', label: 'Abubakar Mahmoud Gumi (Hausa)' },
  { id: 'ar.alafasy', label: 'Arabic (Alafasy)' },
  { id: 'fr.hamidullah', label: 'Hamidullah (French)' },
  { id: 'ur.jalandhry', label: 'Jalandhry (Urdu)' }
];

export const HADITH_COLLECTIONS = [
  { id: 'bukhari', edition: 'eng-bukhari', arabic: 'ara-bukhari', name: 'Sahih al-Bukhari', approx: 7589 },
  { id: 'muslim', edition: 'eng-muslim', arabic: 'ara-muslim', name: 'Sahih Muslim', approx: 7500 },
  { id: 'abudawud', edition: 'eng-abudawud', arabic: 'ara-abudawud', name: 'Sunan Abu Dawud', approx: 5274 },
  { id: 'tirmidhi', edition: 'eng-tirmidhi', arabic: 'ara-tirmidhi', name: 'Jami at-Tirmidhi', approx: 3956 },
  { id: 'nasai', edition: 'eng-nasai', arabic: 'ara-nasai', name: 'Sunan an-Nasai', approx: 5758 },
  { id: 'ibnmajah', edition: 'eng-ibnmajah', arabic: 'ara-ibnmajah', name: 'Sunan Ibn Majah', approx: 4341 }
];

function quranUrl(surah, ayah) {
  return `https://quran.com/${surah}${ayah ? `/${ayah}` : ''}`;
}

export async function searchQuran(query, { translation = 'en.sahih', limit = 8 } = {}) {
  const clean = truncate(query, 160).trim();
  if (!clean) throw new HttpError(400, "Enter a word, topic or verse reference to search the Qur'an.");
  const referenceMatch = clean.match(/^\s*(\d{1,3})\s*[:.]\s*(\d{1,3})\s*$/);
  if (referenceMatch) {
    const verse = await getVerse(Number(referenceMatch[1]), Number(referenceMatch[2]), translation);
    return verse ? [verse] : [];
  }
  const res = await fetchJson(`${QURAN_API}/search/${encodeURIComponent(clean)}/all/${encodeURIComponent(translation)}`, { timeoutMs: 20000 });
  if (!res.ok || !res.json?.data) {
    throw new HttpError(502, "The Qur'an text service could not be reached. Please try again.");
  }
  const matches = res.json.data.matches || [];
  return matches.slice(0, limit).map((m) => ({
    provider: 'AlQuran Cloud',
    kind: 'quran',
    reference: `${m.surah.englishName} ${m.surah.number}:${m.numberInSurah}`,
    surah: m.surah.number,
    ayah: m.numberInSurah,
    surahName: m.surah.englishName,
    surahNameArabic: m.surah.name,
    revelationType: m.surah.revelationType,
    text: m.text,
    translation: m.edition?.englishName || translation,
    url: quranUrl(m.surah.number, m.numberInSurah)
  }));
}

export async function getVerse(surah, ayah, translation = 'en.sahih') {
  const res = await fetchJson(`${QURAN_API}/ayah/${surah}:${ayah}/editions/quran-uthmani,${encodeURIComponent(translation)}`, { timeoutMs: 20000 });
  if (!res.ok || !Array.isArray(res.json?.data)) return null;
  const [arabic, translated] = res.json.data;
  if (!translated) return null;
  return {
    provider: 'AlQuran Cloud',
    kind: 'quran',
    reference: `${translated.surah.englishName} ${surah}:${ayah}`,
    surah,
    ayah,
    surahName: translated.surah.englishName,
    surahNameArabic: translated.surah.name,
    revelationType: translated.surah.revelationType,
    arabic: arabic?.text || '',
    text: translated.text,
    translation: translated.edition?.englishName || translation,
    url: quranUrl(surah, ayah)
  };
}

export async function listSurahs() {
  return cached('surahs', 1000 * 60 * 60 * 24, async () => {
    const res = await fetchJson(`${QURAN_API}/surah`, { timeoutMs: 20000 });
    if (!res.ok || !Array.isArray(res.json?.data)) throw new HttpError(502, 'Could not load the surah list right now.');
    return res.json.data.map((s) => ({
      number: s.number,
      name: s.name,
      englishName: s.englishName,
      englishNameTranslation: s.englishNameTranslation,
      ayahs: s.numberOfAyahs,
      revelationType: s.revelationType
    }));
  });
}

export async function getSurah(number, translation = 'en.sahih') {
  const key = `surah:${number}:${translation}`;
  return cached(key, 1000 * 60 * 60 * 12, async () => {
    const res = await fetchJson(`${QURAN_API}/surah/${number}/editions/quran-uthmani,${encodeURIComponent(translation)}`, { timeoutMs: 25000 });
    if (!res.ok || !Array.isArray(res.json?.data)) throw new HttpError(502, 'Could not load this surah right now.');
    const [arabic, translated] = res.json.data;
    const info = translated;
    return {
      number: info.number,
      name: info.name,
      englishName: info.englishName,
      englishNameTranslation: info.englishNameTranslation,
      revelationType: info.revelationType,
      translation: translated.edition?.englishName || translation,
      ayahs: (translated.ayahs || []).map((a, i) => ({
        number: a.numberInSurah,
        arabic: arabic?.ayahs?.[i]?.text || '',
        text: a.text,
        sajda: Boolean(a.sajda)
      }))
    };
  });
}

async function loadCollection(collectionId) {
  const meta = HADITH_COLLECTIONS.find((c) => c.id === collectionId) || HADITH_COLLECTIONS[0];
  const key = `hadith:${meta.id}`;
  return cached(key, 1000 * 60 * 60 * 6, async () => {
    const res = await fetchJson(`${HADITH_CDN}/editions/${meta.edition}.min.json`, { timeoutMs: 90000 });
    if (!res.ok || !res.json?.hadiths) throw new HttpError(502, `Could not load ${meta.name} right now.`);
    return { meta, data: res.json };
  });
}

function normaliseHadith(meta, hadith, raw) {
  const gradeText = Array.isArray(hadith.grades)
    ? hadith.grades.map((g) => [g.grade, g.name].filter(Boolean).join(' — ')).filter(Boolean).join('; ')
    : '';
  const sectionNumber = hadith.reference?.book;
  const sectionName = sectionNumber !== undefined ? raw.metadata?.sections?.[String(sectionNumber)] || '' : '';
  return {
    provider: 'Hadith API (fawazahmed0, jsDelivr)',
    kind: 'hadith',
    collection: meta.name,
    collectionId: meta.id,
    number: hadith.hadithnumber,
    reference: `${meta.name} ${hadith.hadithnumber}`,
    section: sectionName,
    text: String(hadith.text || '').replace(/\s+/g, ' ').trim(),
    grade: gradeText || 'Grade not included in this dataset — verify with the printed collection or a qualified scholar.',
    url: `https://sunnah.com/${meta.id}:${hadith.hadithnumber}`
  };
}

export async function searchHadith(query, { collection = 'bukhari', limit = 6 } = {}) {
  const clean = truncate(query, 160).trim();
  if (!clean) throw new HttpError(400, 'Enter a word or topic to search the hadith collections.');
  const { meta, data } = await loadCollection(collection);
  const tokens = clean.toLowerCase().split(/\s+/).filter((t) => t.length > 2).slice(0, 6);
  if (!tokens.length) throw new HttpError(400, 'Use at least one word with three or more letters.');
  const scored = [];
  for (const hadith of data.hadiths) {
    const text = String(hadith.text || '').toLowerCase();
    if (!text) continue;
    let score = 0;
    for (const token of tokens) {
      const idx = text.indexOf(token);
      if (idx !== -1) score += 1 + (idx < 240 ? 0.5 : 0);
    }
    if (score > 0) scored.push({ hadith, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ hadith }) => normaliseHadith(meta, hadith, data));
}

export async function getHadith(collectionId, number) {
  const { meta, data } = await loadCollection(collectionId);
  const hadith = data.hadiths.find((h) => String(h.hadithnumber) === String(number));
  if (!hadith) throw new HttpError(404, `Hadith ${number} was not found in ${meta.name}.`);
  return normaliseHadith(meta, hadith, data);
}

const QUIZ_VERSES = [
  [1, 1], [1, 5], [2, 152], [2, 186], [2, 255], [2, 286], [3, 8], [3, 139],
  [4, 36], [4, 58], [5, 8], [6, 162], [7, 56], [9, 51], [13, 28], [14, 7],
  [16, 90], [17, 23], [17, 80], [18, 10], [24, 35], [25, 63], [31, 14],
  [33, 41], [39, 53], [49, 13], [55, 13], [59, 22], [65, 3], [94, 5], [103, 3], [112, 1]
];

export async function buildQuiz({ translation = 'en.sahih', count = 5 } = {}) {
  const surahs = await listSurahs();
  const pool = [...QUIZ_VERSES].sort(() => Math.random() - 0.5).slice(0, Math.max(1, Math.min(count, 10)));
  const questions = [];
  for (const [surah, ayah] of pool) {
    const verse = await getVerse(surah, ayah, translation);
    if (!verse) continue;
    const correct = verse.surahName;
    const distractors = surahs
      .filter((s) => s.englishName !== correct)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3)
      .map((s) => s.englishName);
    const options = [...distractors, correct].sort(() => Math.random() - 0.5);
    questions.push({
      id: `${surah}:${ayah}`,
      prompt: `Which surah contains this verse?\n\n"${truncate(verse.text, 320)}"`,
      options,
      answer: correct,
      reference: verse.reference,
      url: verse.url
    });
  }
  return { questions, translation, source: 'AlQuran Cloud' };
}

export async function verseOfTheDay() {
  const dayIndex = Math.floor(Date.now() / 86400000);
  const [surah, ayah] = QUIZ_VERSES[dayIndex % QUIZ_VERSES.length];
  return getVerse(surah, ayah);
}
