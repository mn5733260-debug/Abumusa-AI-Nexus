import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Empty, Icon, Markdown, Spinner } from '../components/ui.jsx';

const TABS = [
  { id: 'ask', label: 'Ask with sources' },
  { id: 'quran', label: "Qur'an" },
  { id: 'hadith', label: 'Hadith' },
  { id: 'compare', label: 'Comparative religion' },
  { id: 'quiz', label: 'Quiz' }
];

export default function IslamicPage() {
  const { meta, notify } = useApp();
  const [tab, setTab] = useState('ask');
  const [config, setConfig] = useState(null);
  const [daily, setDaily] = useState(null);

  const [translation, setTranslation] = useState('en.sahih');
  const [collection, setCollection] = useState('bukhari');

  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);
  const [asking, setAsking] = useState(false);

  const [surahs, setSurahs] = useState([]);
  const [surahNumber, setSurahNumber] = useState(1);
  const [surah, setSurah] = useState(null);
  const [verseQuery, setVerseQuery] = useState('');
  const [verses, setVerses] = useState([]);

  const [hadithQuery, setHadithQuery] = useState('');
  const [hadiths, setHadiths] = useState([]);
  const [hadithNotice, setHadithNotice] = useState('');

  const [topic, setTopic] = useState('');
  const [traditions, setTraditions] = useState('Islam, Christianity, Judaism');
  const [comparison, setComparison] = useState(null);

  const [quiz, setQuiz] = useState(null);
  const [picked, setPicked] = useState({});

  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/islam/meta')
      .then((data) => {
        setConfig(data);
        if (data.translations?.length) setTranslation((t) => data.translations.find((x) => x.id === t)?.id || data.translations[0].id);
      })
      .catch((err) => notify(err.message, 'error'));
    api('/islam/verse-of-the-day').then((data) => setDaily(data.verse)).catch(() => {});
    api('/islam/surahs').then((data) => setSurahs(data.surahs || [])).catch(() => {});
  }, [notify]);

  async function loadSurah(number) {
    setSurahNumber(number);
    setBusy(true);
    try {
      const data = await api(`/islam/surah/${number}?translation=${encodeURIComponent(translation)}`);
      setSurah(data.surah);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function askIslamic(event) {
    event?.preventDefault();
    if (!question.trim()) return;
    setAsking(true);
    setAnswer(null);
    try {
      const data = await api('/islam/ask', { method: 'POST', body: { question, translation, collection } });
      setAnswer(data);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setAsking(false);
    }
  }

  async function searchVerses(event) {
    event.preventDefault();
    if (!verseQuery.trim()) return;
    setBusy(true);
    try {
      const data = await api(`/islam/quran/search?q=${encodeURIComponent(verseQuery)}&translation=${encodeURIComponent(translation)}`);
      setVerses(data.verses || []);
      if (!data.verses?.length) notify('No verses matched that wording. Try a shorter phrase or a different translation.', 'warn');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function searchHadiths(event) {
    event.preventDefault();
    if (!hadithQuery.trim()) return;
    setBusy(true);
    try {
      const data = await api(`/islam/hadith/search?q=${encodeURIComponent(hadithQuery)}&collection=${collection}`);
      setHadiths(data.hadiths || []);
      setHadithNotice(data.notice || '');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function compare(event) {
    event.preventDefault();
    if (!topic.trim()) return;
    setBusy(true);
    setComparison(null);
    try {
      const data = await api('/islam/compare', {
        method: 'POST',
        body: { topic, traditions: traditions.split(',').map((t) => t.trim()).filter(Boolean) }
      });
      setComparison(data);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function loadQuiz() {
    setBusy(true);
    setPicked({});
    try {
      const data = await api(`/islam/quiz?translation=${encodeURIComponent(translation)}`);
      setQuiz(data);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const quizQuestions = quiz?.questions || quiz?.quiz || [];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Islamic Knowledge & Research</div>
          <h1>Grounded in primary texts</h1>
          <p>
            Every answer is retrieved live from Qur'an and hadith datasets, then reasoned over. Where evidence is missing, Nexus says so
            instead of inventing a citation. Verify rulings with a qualified scholar.
          </p>
        </div>
        <div className="card geo" style={{ minWidth: 250, padding: 16 }}>
          <div className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }}>Verse of the day</div>
          {daily ? (
            <>
              <p className="arabic" style={{ margin: '8px 0', fontSize: '1.15rem' }}>{daily.text?.arabic || daily.arabic || ''}</p>
              <p className="small" style={{ margin: 0 }}>{daily.text?.translation || daily.translation || daily.text}</p>
              <div className="tiny" style={{ marginTop: 6 }}>{daily.reference || daily.surahName}</div>
            </>
          ) : (
            <div className="skeleton" style={{ height: 48, marginTop: 8 }} />
          )}
        </div>
      </header>

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <label className="row tiny muted" style={{ gap: 6 }}>
          Translation
          <select className="input" style={{ width: 'auto' }} value={translation} onChange={(e) => setTranslation(e.target.value)}>
            {(config?.translations || [{ id: 'en.sahih', name: 'English — Sahih International' }]).map((t) => (
              <option key={t.id} value={t.id}>{t.name || t.id}</option>
            ))}
          </select>
        </label>
        <label className="row tiny muted" style={{ gap: 6 }}>
          Hadith collection
          <select className="input" style={{ width: 'auto' }} value={collection} onChange={(e) => setCollection(e.target.value)}>
            {(config?.collections || [{ id: 'bukhari', name: 'Sahih al-Bukhari' }]).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
      </div>

      {tab === 'ask' && (
        <div className="grid two">
          <div className="card">
            <form onSubmit={askIslamic} className="col">
              <label className="label">Your question</label>
              <textarea
                className="input"
                rows={4}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="e.g. What is the ruling on combining prayers while travelling, and what are the scholarly differences?"
              />
              <button className="btn primary" disabled={asking || !question.trim()}>
                {asking ? <Spinner /> : <Icon.Book size={15} />} Answer from sources
              </button>
            </form>
            <div className="tiny muted" style={{ marginTop: 14, lineHeight: 1.7 }}>
              Retrieval covers the Qur'an (all 114 surahs) and the major hadith collections. Grades appear when the dataset provides them;
              disagreements between scholars are named, not flattened.
            </div>
          </div>
          <div className="card">
            {!answer && !asking && <Empty icon="Book" title="Answers arrive with citations">Ask a question and the retrieved verses and narrations appear beside the answer.</Empty>}
            {asking && <div className="row" style={{ gap: 8 }}><Spinner /><span className="small muted">Retrieving primary texts…</span></div>}
            {answer && (
              <div className="col">
                <Markdown text={answer.answer} />
                {answer.retrievalNotes?.length ? <Alert tone="warn">{answer.retrievalNotes.join(' ')}</Alert> : null}
                {answer.sources?.length ? (
                  <div className="sources">
                    {answer.sources.map((source, idx) => (
                      <div className="source" key={idx}>
                        <span className="source-index">{idx + 1}</span>
                        <div>
                          <div style={{ color: 'var(--text)' }}>{source.reference}</div>
                          <div className="tiny">{String(source.text || '').slice(0, 300)}</div>
                          {source.grade && <span className="badge">{source.grade}</span>}
                          {source.url && <a className="tiny" href={source.url} target="_blank" rel="noopener noreferrer" style={{ display: 'block' }}>Verify on source</a>}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Alert tone="warn">No primary text was retrieved for this question. Treat the answer as general guidance only.</Alert>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'quran' && (
        <div className="col" style={{ gap: 16 }}>
          <div className="card">
            <form className="row" onSubmit={searchVerses} style={{ gap: 8, flexWrap: 'wrap' }}>
              <input className="input grow" value={verseQuery} onChange={(e) => setVerseQuery(e.target.value)} placeholder="Search the Qur'an by keyword, e.g. patience, mercy, knowledge" />
              <button className="btn primary" disabled={busy}>{busy ? <Spinner /> : <Icon.Search size={15} />} Search</button>
            </form>
            <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <select className="input" style={{ width: 'auto' }} value={surahNumber} onChange={(e) => loadSurah(Number(e.target.value))}>
                {(surahs.length ? surahs : Array.from({ length: 114 }, (_, i) => ({ number: i + 1, name: `Surah ${i + 1}` }))).map((s) => (
                  <option key={s.number} value={s.number}>{s.number}. {s.englishName || s.name}</option>
                ))}
              </select>
              <button className="btn ghost" onClick={() => loadSurah(surahNumber)}>Read surah</button>
            </div>
          </div>

          {verses.length > 0 && (
            <div className="card">
              <h3>{verses.length} matching verses</h3>
              {verses.map((verse) => (
                <div className="verse" key={verse.reference || verse.globalNumber}>
                  <p className="arabic">{verse.arabic}</p>
                  <p style={{ margin: '6px 0' }}>{verse.translation || verse.text}</p>
                  <div className="tiny muted">{verse.reference} · <a href={verse.url} target="_blank" rel="noopener noreferrer">quran.com</a></div>
                </div>
              ))}
            </div>
          )}

          {surah && (
            <div className="card">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h3 style={{ margin: 0 }}>{surah.number}. {surah.englishName || surah.name}</h3>
                <span className="tiny muted">{surah.verses?.length || surah.ayahs?.length || 0} verses</span>
              </div>
              {(surah.verses || surah.ayahs || []).map((verse) => (
                <div className="verse" key={verse.number || verse.ayah}>
                  <p className="arabic">{verse.arabic}</p>
                  <p style={{ margin: '6px 0' }}>{verse.translation || verse.text}</p>
                  <div className="tiny muted">{surah.englishName || surah.name} {surah.number}:{verse.number || verse.ayah}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'hadith' && (
        <div className="col" style={{ gap: 16 }}>
          <div className="card">
            <form className="row" onSubmit={searchHadiths} style={{ gap: 8, flexWrap: 'wrap' }}>
              <input className="input grow" value={hadithQuery} onChange={(e) => setHadithQuery(e.target.value)} placeholder="Search narrations, e.g. intention, neighbour, mercy" />
              <button className="btn primary" disabled={busy}>{busy ? <Spinner /> : <Icon.Search size={15} />} Search {collection}</button>
            </form>
            {hadithNotice && <Alert tone="warn">{hadithNotice}</Alert>}
          </div>
          {hadiths.map((hadith) => (
            <div className="card" key={hadith.reference || hadith.number}>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <strong>{hadith.collectionName || collection} {hadith.number ? `#${hadith.number}` : ''}</strong>
                {hadith.grade && <span className="badge">{hadith.grade}</span>}
              </div>
              {hadith.arabic && <p className="arabic">{hadith.arabic}</p>}
              <p style={{ margin: '6px 0' }}>{hadith.text}</p>
              {hadith.url && <a className="tiny" href={hadith.url} target="_blank" rel="noopener noreferrer">Open reference</a>}
            </div>
          ))}
        </div>
      )}

      {tab === 'compare' && (
        <div className="grid two">
          <div className="card">
            <form className="col" onSubmit={compare}>
              <label className="label">Topic</label>
              <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. fasting, charity, the nature of scripture, Jesus" />
              <label className="label">Traditions (comma separated)</label>
              <input className="input" value={traditions} onChange={(e) => setTraditions(e.target.value)} />
              <button className="btn primary" disabled={busy || !topic.trim()}>{busy ? <Spinner /> : <Icon.Globe size={15} />} Compare fairly</button>
            </form>
            <p className="tiny muted" style={{ marginTop: 12, lineHeight: 1.7 }}>
              Comparisons use each tradition's own terminology and avoid caricature. Qur'anic references come from the live dataset; other
              scriptures are named by reference only, with no invented quotations.
            </p>
          </div>
          <div className="card">
            {!comparison && !busy && <Empty icon="Globe" title="Respectful comparison">Enter a topic to see convergence, real differences and common misreadings.</Empty>}
            {busy && <div className="row" style={{ gap: 8 }}><Spinner /><span className="small muted">Comparing traditions…</span></div>}
            {comparison && <Markdown text={comparison.comparison} />}
          </div>
        </div>
      )}

      {tab === 'quiz' && (
        <div className="col" style={{ gap: 16 }}>
          <div className="card row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0 }}>Practice questions</h3>
              <p className="tiny muted" style={{ margin: 0 }}>Five questions drawn from real verses, with answers you can verify.</p>
            </div>
            <button className="btn primary" onClick={loadQuiz} disabled={busy}>{busy ? <Spinner /> : <Icon.Spark size={15} />} New quiz</button>
          </div>
          {quizQuestions.map((q, idx) => (
            <div className="card" key={idx}>
              <strong>{idx + 1}. {q.question}</strong>
              <div className="col" style={{ marginTop: 8 }}>
                {(q.options || []).map((option, oi) => {
                  const chosen = picked[idx] === oi;
                  const correct = q.answerIndex === oi;
                  const tone = picked[idx] === undefined ? '' : correct ? 'correct' : chosen ? 'wrong' : '';
                  return (
                    <button
                      key={oi}
                      className={`option ${tone}`}
                      onClick={() => setPicked((prev) => ({ ...prev, [idx]: oi }))}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
              {picked[idx] !== undefined && q.explanation && <p className="tiny muted" style={{ marginBottom: 0 }}>{q.explanation}</p>}
            </div>
          ))}
        </div>
      )}

      {config?.sources?.length ? (
        <div className="card">
          <h3>Data sources</h3>
          <div className="grid two">
            {config.sources.map((source) => (
              <div key={source.name} className="tiny">
                <a href={source.url} target="_blank" rel="noopener noreferrer">{source.name}</a> — {source.purpose}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
