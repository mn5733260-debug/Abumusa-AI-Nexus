import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Empty } from '../components/ui.jsx';

/**
 * Live voice conversation.
 *
 * Genuine two-way loop: the microphone transcribes what you say, the same
 * conversation is used by text chat (so context carries across both), and the
 * reply is spoken with server-side neural audio (Gemini/OpenAI TTS), falling
 * back to the device voice only when no speech provider is configured.
 *
 * Data notes: audio is fetched once per reply, only while the session is open,
 * and server PCM is downsampled before it leaves the backend.
 */

const Recognition =
  typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

const STATUS_COPY = {
  idle: 'Tap the microphone to start a live conversation',
  listening: 'Listening — speak naturally',
  thinking: 'Thinking…',
  speaking: 'Speaking — tap the orb to interrupt'
};

export default function VoicePage() {
  const { notify, settings } = useApp();
  const [status, setStatus] = useState('idle');
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(null);
  const [handsFree, setHandsFree] = useState(true);
  const [voiceName, setVoiceName] = useState('Kore');
  const [voiceStatus, setVoiceStatus] = useState(null);
  const [conversationId, setConversationId] = useState(null);
  const [micDenied, setMicDenied] = useState(false);

  const recognitionRef = useRef(null);
  const audioRef = useRef(null);
  const ttsAbortRef = useRef(null);
  const interruptedRef = useRef(false);
  const statusRef = useRef(status);
  const handsFreeRef = useRef(handsFree);
  const sendRef = useRef(null);
  const startRef = useRef(null);
  const turnsEndRef = useRef(null);

  statusRef.current = status;
  handsFreeRef.current = handsFree;

  useEffect(() => {
    let alive = true;
    api('/voice/status')
      .then((data) => alive && setVoiceStatus(data))
      .catch(() => alive && setVoiceStatus(null));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    turnsEndRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [turns, status]);

  const stopAudio = useCallback(() => {
    try {
      ttsAbortRef.current?.abort();
    } catch {
      /* ignore */
    }
    ttsAbortRef.current = null;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
      } catch {
        /* ignore */
      }
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
  }, []);

  const deviceSpeak = (text) =>
    new Promise((resolve) => {
      if (typeof window === 'undefined' || !window.speechSynthesis) return resolve(false);
      const utter = new SpeechSynthesisUtterance(String(text).slice(0, 4000));
      utter.rate = 1.02;
      utter.onend = () => resolve(true);
      utter.onerror = () => resolve(true);
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
      return undefined;
    });

  const speak = useCallback(
    async (text) => {
      if (!text) return;
      setStatus('speaking');
      try {
        const controller = new AbortController();
        ttsAbortRef.current = controller;
        const audio = await api('/voice/tts', {
          method: 'POST',
          body: { text, voice: voiceName },
          signal: controller.signal
        });
        if (interruptedRef.current) return;
        if (!audio?.audio) throw new Error('No audio returned');
        await new Promise((resolve) => {
          const el = new Audio(audio.audio);
          audioRef.current = el;
          el.onended = resolve;
          el.onerror = resolve;
          el.play().catch(() => resolve());
        });
      } catch (err) {
        if (interruptedRef.current) return;
        // No speech provider (503), provider hiccup (502) or an aborted fetch:
        // the device voice keeps the conversation two-way instead of dead.
        const spoke = await deviceSpeak(text);
        if (!spoke) setError('This browser could not play the spoken reply. You can still read it below.');
      } finally {
        ttsAbortRef.current = null;
        audioRef.current = null;
      }
    },
    [voiceName]
  );

  const startListening = useCallback(() => {
    if (!Recognition) {
      setError('This browser has no speech recognition. Chrome, Edge or Android Chrome support live voice.');
      return;
    }
    if (statusRef.current === 'thinking') return;
    stopAudio();
    interruptedRef.current = false;
    try {
      const rec = new Recognition();
      rec.lang = settings?.language === 'ar' ? 'ar-SA' : settings?.language === 'ha' ? 'ha-NG' : 'en-US';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      rec.onstart = () => {
        setStatus('listening');
        setError(null);
      };
      rec.onresult = (event) => {
        let finalText = '';
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (result.isFinal) finalText += result[0].transcript;
          else interim += result[0].transcript;
        }
        if (interim) setDraft(interim);
        if (finalText.trim()) {
          setDraft('');
          sendRef.current?.(finalText.trim());
        }
      };
      rec.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setMicDenied(true);
          setStatus('idle');
          setError('Microphone access was blocked. Allow the microphone for this site, then try again.');
          return;
        }
        if (event.error === 'no-speech') {
          setStatus('idle');
          if (handsFreeRef.current) setTimeout(() => startRef.current?.(), 400);
          return;
        }
        if (event.error === 'aborted') return;
        setStatus('idle');
        setError(`Voice input stopped: ${event.error}. Tap the microphone to retry.`);
      };
      rec.onend = () => {
        if (statusRef.current === 'listening') setStatus('idle');
      };
      recognitionRef.current = rec;
      rec.start();
    } catch (err) {
      setStatus('idle');
      setError(err.message || 'Could not start the microphone.');
    }
  }, [settings?.language, stopAudio]);

  const send = useCallback(
    async (raw) => {
      const message = String(raw || '').trim();
      if (!message || statusRef.current === 'thinking') return;
      interruptedRef.current = false;
      setError(null);
      setDraft('');
      setStatus('thinking');
      setTurns((prev) => [...prev, { role: 'user', text: message }]);
      try {
        let id = conversationId;
        if (!id) {
          const created = await api('/conversations', {
            method: 'POST',
            body: { mode: 'general', title: 'Voice session' }
          });
          id = created?.conversation?.id || created?.id;
          setConversationId(id);
        }
        // Same conversation as text chat, so voice and typing share context.
        const data = await api(`/conversations/${id}/messages`, {
          method: 'POST',
          body: { content: message, mode: 'general' }
        });
        const reply = data?.assistantMessage?.content || '';
        setTurns((prev) => [...prev, { role: 'assistant', text: reply }]);
        if (reply) {
          await speak(reply);
          if (handsFreeRef.current && !interruptedRef.current) {
            startRef.current?.();
            return;
          }
        }
        setStatus('idle');
      } catch (err) {
        setStatus('idle');
        setError(err.message);
        notify?.(err.message, 'error');
      }
    },
    [conversationId, notify, speak]
  );

  startRef.current = startListening;
  sendRef.current = send;

  const interrupt = useCallback(() => {
    interruptedRef.current = true;
    stopAudio();
    setStatus('idle');
    startRef.current?.();
  }, [stopAudio]);

  const endSession = useCallback(() => {
    interruptedRef.current = true;
    setHandsFree(false);
    try {
      recognitionRef.current?.abort();
    } catch {
      /* ignore */
    }
    recognitionRef.current = null;
    stopAudio();
    setStatus('idle');
  }, [stopAudio]);

  const newSession = useCallback(() => {
    endSession();
    setTurns([]);
    setConversationId(null);
    setError(null);
  }, [endSession]);

  useEffect(() => () => {
    try {
      recognitionRef.current?.abort();
    } catch {
      /* ignore */
    }
    stopAudio();
  }, [stopAudio]);

  const onOrb = () => {
    if (status === 'speaking') return interrupt();
    if (status === 'listening') {
      try {
        recognitionRef.current?.stop();
      } catch {
        /* ignore */
      }
      setStatus('idle');
      return;
    }
    if (status === 'thinking') return undefined;
    return startListening();
  };

  const serverVoice = (voiceStatus?.providers || []).find((p) => p.ready);

  return (
    <div className="page voice-page">
      <header className="page-head">
        <div>
          <h1>Live voice</h1>
          <p className="muted">
            Speak naturally and hear the answer. The same conversation continues in text chat.
          </p>
        </div>
        <div className="row gap">
          <button type="button" className="btn ghost" onClick={newSession}>
            New session
          </button>
          <button type="button" className="btn ghost" onClick={endSession} disabled={status === 'idle'}>
            End session
          </button>
        </div>
      </header>

      {!Recognition && (
        <Alert tone="warn" title="Speech recognition unavailable">
          This browser cannot transcribe speech. Use Chrome, Edge or Android Chrome for live voice, or type below.
        </Alert>
      )}
      {error && <Alert tone="warn" title="Voice session">{error}</Alert>}
      {micDenied && (
        <Alert tone="warn" title="Microphone blocked">
          Allow microphone access in your browser's site settings, then tap the orb again.
        </Alert>
      )}

      <section className={`voice-stage ${status}`}>
        <button
          type="button"
          className={`mic-orb ${status}`}
          onClick={onOrb}
          aria-label={status === 'speaking' ? 'Interrupt the spoken reply' : 'Start listening'}
          aria-pressed={status === 'listening'}
        >
          <span className="mic-orb-core" />
        </button>
        <p className="voice-status" aria-live="polite">
          {STATUS_COPY[status] || STATUS_COPY.idle}
        </p>
        {draft && <p className="voice-draft">“{draft}”</p>}
        <div className="row gap center">
          <label className="voice-toggle">
            <input type="checkbox" checked={handsFree} onChange={(e) => setHandsFree(e.target.checked)} />
            <span>Hands-free loop</span>
          </label>
          {voiceStatus?.voices?.length ? (
            <label className="voice-toggle">
              <span>Voice</span>
              <select value={voiceName} onChange={(e) => setVoiceName(e.target.value)}>
                {voiceStatus.voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label || v.id}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        <p className="muted small">
          {serverVoice
            ? `Spoken replies use ${serverVoice.label}.`
            : 'No speech provider key is configured, so the device voice reads replies. Add GEMINI_API_KEY or OPENAI_API_KEY in Settings → Environment variables for neural audio.'}
        </p>
      </section>

      <section className="voice-transcript card">
        <div className="row between">
          <strong>Transcript</strong>
          <span className="muted small">
            {conversationId ? 'Saved to your conversation history' : 'Starts a saved conversation on your first turn'}
          </span>
        </div>
        {turns.length === 0 ? (
          <Empty title="Nothing said yet">
            Tap the orb and ask a question. Follow-ups keep their context, and you can finish the same thread in chat.
          </Empty>
        ) : (
          <ul className="voice-turns">
            {turns.map((turn, index) => (
              <li key={`${turn.role}-${index}`} className={`voice-turn ${turn.role}`}>
                <span className="voice-turn-who">{turn.role === 'user' ? 'You' : 'Nexus'}</span>
                <p>{turn.text}</p>
              </li>
            ))}
            {status === 'thinking' && (
              <li className="voice-turn assistant">
                <span className="voice-turn-who">Nexus</span>
                <p className="muted">Thinking…</p>
              </li>
            )}
          </ul>
        )}
        <div ref={turnsEndRef} />
      </section>

      <form
        className="row gap voice-type"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <input
          className="input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Or type here — it joins the same voice conversation"
          aria-label="Type instead of speaking"
        />
        <button type="submit" className="btn primary" disabled={!draft.trim() || status === 'thinking'}>
          Send
        </button>
      </form>
    </div>
  );
}
