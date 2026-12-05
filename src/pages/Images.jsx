import React, { useEffect, useState } from 'react';
import { api, fileToImage, timeAgo } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Empty, Icon, Markdown, Spinner } from '../components/ui.jsx';

const FALLBACK_STYLES = [
  { id: 'none', label: 'No style' },
  { id: 'photo', label: 'Photorealistic' },
  { id: 'digital-art', label: 'Digital art' },
  { id: 'islamic-geometric', label: 'Islamic geometric' },
  { id: 'watercolor', label: 'Watercolour' },
  { id: 'cinematic', label: 'Cinematic' }
];

export default function ImagesPage({ navigate }) {
  const { meta, notify } = useApp();
  const [tab, setTab] = useState('generate');
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('none');
  const [aspect, setAspect] = useState('square');
  const [busy, setBusy] = useState(false);
  const [generated, setGenerated] = useState(null);
  const [gallery, setGallery] = useState([]);
  const [status, setStatus] = useState(null);

  const [upload, setUpload] = useState(null);
  const [question, setQuestion] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [instruction, setInstruction] = useState('');
  const [preserve, setPreserve] = useState('face, clothing, background');
  const [edited, setEdited] = useState(null);

  const styles = meta?.styles?.length ? meta.styles : FALLBACK_STYLES;
  const providers = meta?.images?.providers || [];
  const readyProviders = providers.filter((p) => p.ready);

  useEffect(() => {
    api('/images/status')
      .then((data) => setStatus(data))
      .catch(() => {});
    api('/images')
      .then((data) => setGallery(data.images || []))
      .catch(() => {});
  }, []);

  const activeStyles = status?.styles?.length ? status.styles : styles;

  async function pickFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      setUpload(await fileToImage(file));
      setAnalysis(null);
      setEdited(null);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      event.target.value = '';
    }
  }

  async function generate(event) {
    event.preventDefault();
    if (!prompt.trim()) return;
    setBusy(true);
    setGenerated(null);
    try {
      const data = await api('/images/generate', { method: 'POST', body: { prompt, style, aspect } });
      setGenerated(data.image);
      setGallery((prev) => [data.image, ...prev]);
      notify(`Image generated with ${data.image.provider}.`, 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function analyse(event) {
    event.preventDefault();
    if (!upload) return;
    setBusy(true);
    setAnalysis(null);
    try {
      const data = await api('/images/analyze', { method: 'POST', body: { dataUrl: upload.dataUrl, question } });
      setAnalysis(data);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function applyEdit(event) {
    event.preventDefault();
    if (!upload || !instruction.trim()) return;
    setBusy(true);
    setEdited(null);
    try {
      const data = await api('/images/edit', {
        method: 'POST',
        body: {
          dataUrl: upload.dataUrl,
          instruction,
          preserve: preserve.split(',').map((p) => p.trim()).filter(Boolean)
        }
      });
      setEdited(data);
      setGallery((prev) => [data.image, ...prev]);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const download = (url, name = 'nexus-image.jpg') => {
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.target = '_blank';
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Image studio</div>
          <h1>See it, describe it, reshape it</h1>
          <p>Analyse uploaded images, generate originals from a prompt, or edit while explicitly preserving the details you name.</p>
        </div>
        <div className="card" style={{ minWidth: 230 }}>
          <div className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }}>Image provider</div>
          <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            {providers.length ? providers.map((p) => (
              <span key={p.id} className={`chip ${p.ready ? 'accent' : ''}`}>{p.label || p.id}{p.ready ? '' : ' — not configured'}</span>
            )) : <span className="chip warn">Checking…</span>}
          </div>
        </div>
      </header>

      {!readyProviders.length && (
        <Alert tone="warn" title="Image generation needs a provider key">
          Add <code>OPENAI_API_KEY</code> (gpt-image-1 / DALL·E) or <code>GEMINI_API_KEY</code> (Imagen) in Settings → Environment variables.
          Image <em>analysis</em> also uses a vision-capable model key. Nothing here fakes a result — the buttons will tell you what is missing.
        </Alert>
      )}

      <div className="tabs">
        {[['generate', 'Generate'], ['analyze', 'Analyse'], ['edit', 'Edit'], ['gallery', `History (${gallery.length})`]].map(([id, label]) => (
          <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'generate' && (
        <div className="grid two">
          <div className="card">
            <form className="col" onSubmit={generate}>
              <label className="label">Prompt</label>
              <textarea className="input" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="A quiet reading room with Islamic geometric screens, warm morning light, a wooden Qur'an stand, cinematic depth" />
              <div className="grid two" style={{ gap: 10 }}>
                <label className="col" style={{ gap: 4 }}>
                  <span className="label">Style</span>
                  <select className="input" value={style} onChange={(e) => setStyle(e.target.value)}>
                    {activeStyles.map((s) => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}
                  </select>
                </label>
                <label className="col" style={{ gap: 4 }}>
                  <span className="label">Aspect</span>
                  <select className="input" value={aspect} onChange={(e) => setAspect(e.target.value)}>
                    <option value="square">Square 1:1</option>
                    <option value="landscape">Landscape 16:9</option>
                    <option value="portrait">Portrait 9:16</option>
                  </select>
                </label>
              </div>
              <button className="btn primary" disabled={busy || !prompt.trim()}>{busy ? <Spinner /> : <Icon.Image size={15} />} Generate image</button>
            </form>
          </div>
          <div className="card">
            {busy && <div className="row" style={{ gap: 8 }}><Spinner /><span className="small muted">Rendering…</span></div>}
            {!busy && !generated && <Empty icon="Image" title="Your image appears here">Generated images are saved to your private history.</Empty>}
            {generated && (
              <div className="col">
                <img src={generated.url} alt={generated.prompt} className="image-result" />
                <div className="tiny muted">{generated.provider} · {generated.model || ''} · {timeAgo(generated.createdAt)}</div>
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn ghost sm" onClick={() => download(generated.url)}><Icon.Download size={14} /> Download</button>
                  <button className="btn ghost sm" onClick={() => { setPrompt(generated.prompt); setTab('generate'); }}>Reuse prompt</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'analyze' && (
        <div className="grid two">
          <div className="card">
            <form className="col" onSubmit={analyse}>
              <label className="label">Image</label>
              <input className="input" type="file" accept="image/*" onChange={pickFile} />
              {upload && <img src={upload.dataUrl} alt="Upload preview" className="image-result" style={{ maxHeight: 220, objectFit: 'contain' }} />}
              <label className="label">What do you want to know?</label>
              <textarea className="input" rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Describe this diagram and explain what it shows. Transcribe any Arabic text." />
              <button className="btn primary" disabled={busy || !upload}>{busy ? <Spinner /> : <Icon.Search size={15} />} Analyse image</button>
            </form>
          </div>
          <div className="card">
            {!analysis && !busy && <Empty icon="Spark" title="Vision analysis">Upload a photo, screenshot, diagram or document page.</Empty>}
            {busy && <div className="row" style={{ gap: 8 }}><Spinner /><span className="small muted">Reading the image…</span></div>}
            {analysis && (
              <>
                <Markdown text={analysis.analysis} />
                <div className="tiny muted">{analysis.provider} · {analysis.model}</div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'edit' && (
        <div className="grid two">
          <div className="card">
            <form className="col" onSubmit={applyEdit}>
              <label className="label">Source image</label>
              <input className="input" type="file" accept="image/*" onChange={pickFile} />
              {upload && <img src={upload.dataUrl} alt="Edit source" className="image-result" style={{ maxHeight: 200, objectFit: 'contain' }} />}
              <label className="label">Instruction</label>
              <textarea className="input" rows={3} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="Replace the background with a soft neutral studio backdrop and improve the lighting." />
              <label className="label">Preserve (comma separated)</label>
              <input className="input" value={preserve} onChange={(e) => setPreserve(e.target.value)} placeholder="face, clothing, background" />
              <button className="btn primary" disabled={busy || !upload || !instruction.trim()}>{busy ? <Spinner /> : <Icon.Layers size={15} />} Apply edit</button>
            </form>
            <p className="tiny muted" style={{ marginBottom: 0, lineHeight: 1.7 }}>
              Preservation instructions are sent explicitly to the provider so identity, clothing and background are kept unless you ask
              for them to change.
            </p>
          </div>
          <div className="card">
            {!edited && !busy && <Empty icon="Layers" title="Edited result">Your original stays untouched in history.</Empty>}
            {busy && <div className="row" style={{ gap: 8 }}><Spinner /><span className="small muted">Applying edit…</span></div>}
            {edited && (
              <div className="col">
                <img src={edited.image.url} alt={edited.image.prompt} className="image-result" />
                {edited.note && <Alert tone="warn">{edited.note}</Alert>}
                <button className="btn ghost sm" onClick={() => download(edited.image.url, 'nexus-edited.png')}><Icon.Download size={14} /> Download</button>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'gallery' && (
        <div className="card">
          {!gallery.length && <Empty icon="Image" title="No images yet">Generated and edited images are stored privately to your account.</Empty>}
          <div className="image-grid">
            {gallery.map((item) => (
              <div className="image-tile" key={item.id}>
                {item.url ? (
                  <img src={item.url} alt={item.prompt || 'Generated image'} />
                ) : (
                  <div className="image-tile-text">{String(item.analysis || '').slice(0, 160)}</div>
                )}
                <div className="image-tile-meta">
                  <span className="badge">{item.kind}</span>
                  <span className="tiny muted">{timeAgo(item.createdAt)}</span>
                </div>
                <div className="tiny" style={{ color: 'var(--text-dim)' }}>{String(item.prompt || '').slice(0, 90)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
