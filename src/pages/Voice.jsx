import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Empty, Icon, Spinner } from '../components/ui.jsx';

const SpeechRecognition =
  typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

export default function VoicePage() {
  const { meta, notify, settings } = useApp();
  const [supported, setSupported] = useState(Boolean(SpeechRecognition));
  const [listening, setListening] = useState(false);
  const [handsFree, setHandsFree] = useState(true);
  const [transcript, setTranscript] = useState('');
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [turns, setTurns] = useState([]);
  const [voices, setVoices] = useState([]);
  const [voiceName, setVoiceName] = useState('');
  const [textInput, setTextInput] = useState('');
  const [error, setError] = useState(null);

  const recRef = useRef(null);
  const handsFreeRef = useRef(handsFree);
  const speakRef = useRef(null);
  handsFreeRef.current = handsFree;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    const load = () => {
      const list = window.speechSynthesis.getVoices();
      setVoices(list);
      if (!voiceName && list.length) {
        const preferred = list.find((v) => /en-GB|en-US/i.test(v.lang) && /female|zira|aria|samantha|google/i.test(v.name));
        setVoiceName((preferred || list[0]).name);
      }
    };
    load();
    window.speechSynthesis.onvoiceschanged = load;
    return () => {
      if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = null;
    };
  }, [voiceName]);

  const speak = useCallback(
    (text) =>
      new Promise((resolve) => {
        if (!window.speechSynthesis) return resolve();
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(String(text).slice(0, 4000));
        const chosen = voices.find((v) => v.name === voiceName);
        if (chosen) utter.voice = chosen;
        utter.rate = 1.02;
        utter.pitch = 1;
        utter.onstart = () => setSpeaking(true);
        utter.onend = () => {
          setSpeaking(false);
          resolve();
        };
        utter.onerror = () => {
          setSpeaking(false);
          resolve();
        };
        speakRef.current = utter;
        window.speechSynthesis.speak(utter);
      }),
    [voiceName, voices]
  );

  const stopSpeaking = () => {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const send = useCallback(
    async (text) => {
      const message = String(text || '').trim();
      if (!message) return;
      setThinking(true);
      setError(null);
      setTurns((prev) => [...prev, { role: 'user', text: message }]);
      try {
        const data = await api('/chat/ephemeral', {
          method: 'POST',
          body: { content: message, mode: 'general', voice: true }
        });
        const reply = data.content || data.message?.content || '';
        setTurns((prev) => [...prev, { role: 'assistant', text: reply, sources: data.sources || [] }]);
        if (reply) {
          await speak(reply);
          if (handsFreeRef.current) startListening();
        }
      } catch (err) {
        setError(err.message);
        notify(err.message, 'error');
      } finally {
        setThinking(false);
      }
    },
    [notify, speak]
  );

  const startListening = useCallback(() => {
    if (!SpeechRecognition) return;
    try {
      if (recRef.current) recRef.current.stop();
    } catch {
      /* ignore */
    }
    const rec = new SpeechRecognition();
    rec.lang = settings.language === 'ha' ? 'ha-NG' : settings.language === 'ar' ? 'ar-SA' : 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => {
      setListening(true);
      setError(null);
    };
    rec.onresult = (event) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      setTranscript(finalText || interim);
      if (finalText) {
        setTranscript('');
        send(finalText);
      }
    };
    rec.onerror = (event) => {
      setListening(false);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError('Microphone permission was blocked. Allow microphone access in your browser, then try again.');
      } else if (event.error === 'no-speech') {
        setError('No speech detected — tap the microphone and speak again.');
      } else if (event.error !== 'aborted') {
        setError(`Speech recognition error: ${event.error}`);
      }
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    try {
      rec.start();
    } catch {
      setError('Could not start the microphone. Close other tabs using it and try again.');
    }
  }, [send, settings.language]);

  const stopListening = () => {
    try {
      recRef.current?.stop();
    } catch {
      /* ignore */
    }
    setListening(false);
  };

  useEffect(
    () => () => {
      try {
        recRef.current?.abort();
      } catch {
        /* ignore */
      }
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    },
    []
  );

  const toggleMic = () => {
    if (listening) {
      stopListening();
      setHandsFree(false);
    } else {
      stopSpeaking();
      startListening();
    }
  };

  const statusLabel = speaking ? 'Speaking…' : thinking ? 'Thinking…' : listening ? 'Listening…' : 'Ready';

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Voice conversation</div>
          <h1>Talk with Nexus</h1>
          <p>
            Speech is transcribed in your browser, answered by the model, then spoken back — a two-way loop. Microphone audio never leaves
            your device except as text.
          </p>
        </div>
        <div className="card" style={{ minWidth: 240 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }}>Status</span>
            <span className={`chip ${listening || speaking ? 'accent' : ''}`}>{statusLabel}</span>
          </div>
          <label className="row" style={{ gap: 8, marginTop: 10, cursor: 'pointer' }}>
            <input type="checkbox" checked={handsFree} onChange={(e) => setHandsFree(e.target.checked)} />
            <span className="small">Hands-free (reopen the mic after each reply)</span>
          </label>
          <label className="col" style={{ gap: 4, marginTop: 10 }}>
            <span className="label">Voice</span>
            <select className="input" value={voiceName} onChange={(e) => setVoiceName(e.target.value)}>
              {voices.length ? voices.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>) : <option value="">System default</option>}
            </select>
          </label>
        </div>
      </header>

      {!supported && (
        <Alert tone="warn" title="Speech recognition is not available in this browser">
          Chrome, Edge and Android Chrome support the Web Speech API. You can still type below and Nexus will speak its reply through
          your device voice.
        </Alert>
      )}
      {!meta?.ai?.ready && (
        <Alert tone="warn" title="Model not connected">
          Add a model key in Settings → Environment variables so spoken questions can be answered.
        </Alert>
      )}
      {error && <Alert tone="error">{error}</Alert>}

      <div className="voice-stage card">
        <button
          className={`mic-orb ${listening ? 'live' : ''} ${speaking ? 'speaking' : ''}`}
          onClick={toggleMic}
          aria-label={listening ? 'Stop listening' : 'Start listening'}
        >
          {thinking ? <Spinner /> : listening ? <Icon.Mic size={30} /> : <Icon.Mic size={30} />}
        </button>
        <div className="mic-label">
          {listening ? transcript || 'Listening — speak now' : speaking ? 'Nexus is speaking' : 'Tap to speak'}
        </div>
        <div className="row" style={{ gap: 8, justifyContent: 'center' }}>
          <button className="btn ghost sm" onClick={stopSpeaking} disabled={!speaking}>
            <Icon.X size={13} /> Stop audio
          </button>
          <button className="btn ghost sm" onClick={() => setTurns([])} disabled={!turns.length}>
            Clear transcript
          </button>
        </div>
      </div>

      <div className="card">
        <form
          className="row"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            const value = textInput;
            setTextInput('');
            stopSpeaking();
            send(value);
          }}
        >
          <input
            className="input"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder="Or type a question — the reply is spoken aloud"
          />
          <button className="btn primary" disabled={thinking || !textInput.trim()}>
            {thinking ? <Spinner /> : <Icon.Send size={15} />}
          </button>
        </form>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Conversation</h3>
        {!turns.length && <Empty icon="Mic" title="No turns yet">Your spoken conversation appears here as text.</Empty>}
        <div className="col" style={{ gap: 10 }}>
          {turns.map((turn, index) => (
            <div key={index} className={`voice-turn ${turn.role}`}>
              <div className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.1em' }}>{turn.role === 'user' ? 'You' : 'Nexus'}</div>
              <div className="small" style={{ lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>{turn.text}</div>
              {turn.sources?.length ? (
                <div className="tiny muted">{turn.sources.length} source(s) used</div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
