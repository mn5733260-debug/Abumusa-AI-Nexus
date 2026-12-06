import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, timeAgo } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Empty, Icon, Spinner } from '../components/ui.jsx';

export default function VideoPage({ navigate }) {
  const { meta, notify, refreshUser } = useApp();
  const [usage, setUsage] = useState(null);
  const [videos, setVideos] = useState([]);
  const [providers, setProviders] = useState([]);
  const [prompt, setPrompt] = useState('');
  const [duration, setDuration] = useState(6);
  const [aspect, setAspect] = useState('16:9');
  const [imageUrl, setImageUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [exhausted, setExhausted] = useState(false);
  const pollRef = useRef(null);
  const pollsRef = useRef(0);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const poll = useCallback(
    async (id) => {
      try {
        const data = await api(`/video/${id}/poll`, { method: 'POST' });
        setVideos((prev) => prev.map((v) => (v.id === data.video.id ? data.video : v)));
        if (data.usage) setUsage(data.usage);
        if (['succeeded', 'failed', 'canceled'].includes(data.video.status)) {
          stopPolling();
          if (data.video.status === 'succeeded') {
            notify('Your video is ready.', 'success');
            refreshUser();
          } else if (data.video.status === 'failed') {
            notify(data.video.error || 'The video provider failed this job. No allowance was used.', 'error');
          }
        }
      } catch (err) {
        stopPolling();
        notify(err.message, 'error');
      }
    },
    [notify, refreshUser]
  );

  const load = useCallback(async () => {
    try {
      const data = await api('/video/usage');
      setUsage(data.usage);
      setVideos(data.videos || []);
      setProviders(data.providers || []);
      const active = (data.videos || []).filter((v) => ['starting', 'processing'].includes(v.status));
      if (active.length) {
        pollsRef.current = 0;
        stopPolling();
        pollRef.current = setInterval(() => {
          // Skip polls while the tab is hidden: a background tab should not spend
          // mobile data asking about jobs nobody is watching.
          if (typeof document !== 'undefined' && document.hidden) return;
          pollsRef.current += 1;
          if (pollsRef.current > 60) return stopPolling();
          active.forEach((v) => poll(v.id));
        }, 4000);
      }
    } catch (err) {
      notify(err.message, 'error');
    }
  }, [notify, poll]);

  useEffect(() => {
    load();
    return stopPolling;
  }, [load]);

  async function generate(event) {
    event.preventDefault();
    if (!prompt.trim()) return;
    setBusy(true);
    setExhausted(false);
    try {
      const data = await api('/video/generate', {
        method: 'POST',
        body: { prompt, durationSeconds: duration, aspect, imageUrl: imageUrl.trim() || null }
      });
      setVideos((prev) => [data.video, ...prev]);
      setUsage(data.usage);
      notify('Generation started. This can take a minute or two.', 'success');
      stopPolling();
      pollsRef.current = 0;
      pollRef.current = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        pollsRef.current += 1;
        if (pollsRef.current > 60) {
          stopPolling();
          notify('Still rendering after four minutes. Refresh to check the job again.', 'warn');
          return;
        }
        poll(data.video.id);
      }, 4000);
    } catch (err) {
      if (err.code === 'VIDEO_ALLOWANCE_EXHAUSTED') setExhausted(true);
      notify(err.message, 'error');
      load();
    } finally {
      setBusy(false);
    }
  }

  const readyProvider = providers.find((p) => p.ready);
  const allowance = usage?.allowanceSeconds ?? 120;
  const used = usage?.usedSeconds ?? 0;
  const pct = allowance ? Math.min(100, Math.round((used / allowance) * 100)) : 0;
  const remaining = usage?.remainingSeconds ?? allowance;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Video studio</div>
          <h1>From prompt to motion</h1>
          <p>
            Text-to-video and image-to-video through a real provider. Every generated second is metered server-side against your account —
            the free allowance is 120 seconds in total, and it follows you across devices.
          </p>
        </div>
        <div className="card" style={{ minWidth: 260 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }}>
              {usage?.premium ? 'Premium allowance' : 'Free allowance'}
            </span>
            <strong style={{ fontSize: '0.95rem' }}>{remaining}s left</strong>
          </div>
          <div className="meter" style={{ marginTop: 8 }}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <div className="tiny muted" style={{ marginTop: 6 }}>
            {used}s used of {allowance}s{usage?.reservedSeconds ? ` · ${usage.reservedSeconds}s reserved` : ''}
          </div>
          {!usage?.premium && (
            <button className="btn ghost sm block" style={{ marginTop: 10 }} onClick={() => navigate('premium')}>
              <Icon.Crown size={14} /> Get more video time
            </button>
          )}
        </div>
      </header>

      {exhausted && (
        <div className="card premium-cta">
          <div>
            <h3 style={{ margin: 0 }}>Your free video allowance is used up</h3>
            <p className="small" style={{ margin: '6px 0 0' }}>
              Premium extends generation to {meta?.video?.premiumSeconds || 900} seconds of video, plus longer single clips. Access is
              activated only after a Paystack transaction is verified on the server.
            </p>
          </div>
          <button className="btn primary" onClick={() => navigate('premium')}>
            <Icon.Crown size={15} /> Upgrade to Premium
          </button>
        </div>
      )}

      {!readyProvider && (
        <Alert tone="warn" title="No video provider connected">
          Add <code>REPLICATE_API_KEY</code> or <code>FAL_KEY</code> in Settings → Environment variables. Until then generation returns a
          clear error and <strong>no allowance is deducted</strong>.
        </Alert>
      )}

      <div className="grid two">
        <div className="card">
          <form className="col" onSubmit={generate}>
            <label className="label">Prompt</label>
            <textarea
              className="input"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Slow dolly through a lantern-lit mosque courtyard at blue hour, light rain, cinematic, 35mm"
            />
            <label className="label">Duration — {duration}s</label>
            <input
              type="range"
              min={2}
              max={Math.min(60, Math.max(2, remaining))}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              style={{ width: '100%' }}
            />
            <div className="row" style={{ gap: 8 }}>
              <select className="input" value={aspect} onChange={(e) => setAspect(e.target.value)}>
                <option value="16:9">Landscape 16:9</option>
                <option value="9:16">Portrait 9:16</option>
                <option value="1:1">Square 1:1</option>
              </select>
            </div>
            <label className="label">Source image URL (optional, image-to-video)</label>
            <input className="input" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://…" />
            <button className="btn primary" disabled={busy || !prompt.trim() || remaining < 2}>
              {busy ? <Spinner /> : <Icon.Video size={15} />} Generate {duration}s video
            </button>
            <p className="tiny muted" style={{ margin: 0, lineHeight: 1.6 }}>
              {duration}s will be reserved from your allowance while the job renders, then charged only if it succeeds.
            </p>
          </form>
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0 }}>Your videos</h3>
            <span className="tiny muted">{videos.length} job(s)</span>
          </div>
          {!videos.length && <Empty icon="Video" title="No videos yet">Your generated clips appear here with download links.</Empty>}
          <div className="col" style={{ gap: 12, marginTop: 10 }}>
            {videos.map((video) => (
              <div key={video.id} className="video-item">
                {video.status === 'succeeded' && video.videoUrl ? (
                  <video src={video.videoUrl} controls playsInline style={{ width: '100%', borderRadius: 10 }} />
                ) : (
                  <div className="video-placeholder">
                    {['starting', 'processing'].includes(video.status) ? <Spinner /> : <Icon.Video size={20} />}
                    <span className="small">{video.status}</span>
                  </div>
                )}
                <div className="tiny" style={{ marginTop: 6, color: 'var(--text-dim)' }}>{video.prompt}</div>
                <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                  <span className="badge">{video.durationSeconds}s</span>
                  <span className="badge">{video.aspect}</span>
                  <span className="tiny muted">{video.provider} · {timeAgo(video.createdAt)}</span>
                  {video.status === 'succeeded' && video.videoUrl && (
                    <a className="btn ghost sm" href={video.videoUrl} target="_blank" rel="noopener noreferrer" download>
                      <Icon.Download size={13} /> Download
                    </a>
                  )}
                </div>
                {video.error && <div className="tiny" style={{ color: 'var(--danger)' }}>{video.error}</div>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
