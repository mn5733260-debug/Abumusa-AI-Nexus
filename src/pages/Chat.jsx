import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fileToImage, timeAgo } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, CopyButton, Empty, Icon, Markdown, Modal, Spinner } from '../components/ui.jsx';

const STARTERS = [
  { title: 'Explain a hard idea simply', text: 'Explain quantum entanglement in plain language, with one everyday analogy and one thing the analogy gets wrong.' },
  { title: 'Islamic research', text: 'What does the Qur\'an and authentic Sunnah say about patience (sabr) during hardship? Cite references carefully.' },
  { title: 'Plan something real', text: 'Build me a 30-day study plan to learn Python for data analysis in 45 minutes a day. I work full time.' },
  { title: 'Write with a purpose', text: 'Draft a short, warm fundraising letter for a community mosque library. Audience: local families, 250 words.' }
];

export default function ChatPage() {
  const { meta, settings, notify, user } = useApp();
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [mode, setMode] = useState(settings.defaultMode || 'general');
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [sending, setSending] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [extracting, setExtracting] = useState(false);

  const endRef = useRef(null);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const recognitionRef = useRef(null);

  const modes = meta?.modes?.length ? meta.modes : [{ id: 'general', label: 'Nexus Chat', tagline: 'General intelligence' }];
  const aiReady = Boolean(meta?.ai?.ready);

  const loadConversations = useCallback(async () => {
    try {
      const data = await api('/conversations');
      setConversations(data.conversations || []);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoadingList(false);
    }
  }, [notify]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingThread(true);
    api(`/conversations/${activeId}`)
      .then((data) => {
        if (cancelled) return;
        setMessages(data.messages || []);
        if (data.conversation?.mode) setMode(data.conversation.mode);
      })
      .catch((err) => notify(err.message, 'error'))
      .finally(() => !cancelled && setLoadingThread(false));
    return () => {
      cancelled = true;
    };
  }, [activeId, notify]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, query]);

  const speak = (text) => {
    if (!('speechSynthesis' in window)) {
      notify('This browser does not support speech playback.', 'error');
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/[#*`>_]/g, '').slice(0, 4000));
    utterance.lang = settings.language === 'ar' ? 'ar-SA' : settings.language === 'ha' ? 'ha-NG' : 'en-US';
    window.speechSynthesis.speak(utterance);
  };

  const toggleMic = () => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      notify('Live dictation needs a Chromium-based browser or Safari. Typing still works everywhere.', 'error');
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const recognition = new Recognition();
    recognition.lang = settings.language === 'ar' ? 'ar-SA' : settings.language === 'ha' ? 'ha-NG' : 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((result) => result[0].transcript)
        .join(' ');
      setInput(transcript);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    recognition.start();
    setListening(true);
  };

  async function attachFiles(event) {
    const files = Array.from(event.target.files || []).slice(0, 3);
    if (!files.length) return;
    try {
      const images = [];
      for (const file of files) images.push(await fileToImage(file));
      setAttachments((prev) => [...prev, ...images].slice(0, 3));
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function ensureConversation() {
    if (activeId) return activeId;
    const data = await api('/conversations', { method: 'POST', body: { mode } });
    setConversations((prev) => [data.conversation, ...prev]);
    setActiveId(data.conversation.id);
    return data.conversation.id;
  }

  async function send(textOverride) {
    const text = (textOverride ?? input).trim();
    if (!text && !attachments.length) return;
    if (sending) return;
    if (!aiReady) {
      notify('No AI model is connected yet. Add GROQ_API_KEY (or OPENAI_API_KEY / GEMINI_API_KEY) in Settings → Environment variables.', 'error');
      return;
    }
    setSending(true);
    const pendingAttachments = attachments;
    const optimistic = {
      id: `tmp-${Date.now()}`,
      role: 'user',
      content: text,
      attachments: pendingAttachments,
      createdAt: new Date().toISOString()
    };
    setInput('');
    setAttachments([]);
    let conversationId = activeId;
    try {
      conversationId = await ensureConversation();
      setMessages((prev) => [...prev, optimistic]);
      const data = await api(`/conversations/${conversationId}/messages`, {
        method: 'POST',
        body: { content: text || 'Please analyse the attached image.', mode, attachments: pendingAttachments }
      });
      setMessages((prev) => [...prev.filter((m) => m.id !== optimistic.id), data.userMessage, data.assistantMessage]);
      setConversations((prev) => {
        const others = prev.filter((c) => c.id !== data.conversation.id);
        return [data.conversation, ...others];
      });
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      setInput(text);
      notify(err.message, 'error');
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  async function removeConversation(id) {
    if (!window.confirm('Delete this conversation and all of its messages? This cannot be undone.')) return;
    try {
      await api(`/conversations/${id}`, { method: 'DELETE' });
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeId === id) {
        setActiveId(null);
        setMessages([]);
      }
      notify('Conversation deleted.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function saveRename() {
    if (!renaming) return;
    try {
      const data = await api(`/conversations/${renaming.id}`, { method: 'PATCH', body: { title: renaming.title } });
      setConversations((prev) => prev.map((c) => (c.id === data.conversation.id ? data.conversation : c)));
      setRenaming(null);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function extractMemories() {
    if (!activeId) return;
    setExtracting(true);
    try {
      const data = await api('/memories/extract', { method: 'POST', body: { conversationId: activeId } });
      notify(data.memories.length ? `Saved ${data.memories.length} memory item(s).` : 'Nothing new was worth remembering from this chat.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setExtracting(false);
    }
  }

  const startNew = () => {
    setActiveId(null);
    setMessages([]);
    setInput('');
    setAttachments([]);
    setHistoryOpen(false);
    inputRef.current?.focus();
  };

  const activeConversation = conversations.find((c) => c.id === activeId);

  return (
    <div className="chat-wrap">
      <aside className={`history ${historyOpen ? 'open' : ''}`} aria-label="Conversation history">
        <div className="row tight">
          <button className="btn primary grow sm" onClick={startNew}>
            <Icon.Plus size={14} /> New conversation
          </button>
          <button className="btn ghost icon mobile-only" onClick={() => setHistoryOpen(false)} aria-label="Close history">
            <Icon.X size={15} />
          </button>
        </div>
        <div style={{ position: 'relative' }}>
          <input
            className="input"
            style={{ paddingLeft: 32, fontSize: '0.8rem' }}
            placeholder="Search chats"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search conversations"
          />
          <Icon.Search size={14} style={{ position: 'absolute', left: 11, top: 13, color: 'var(--text-muted)' }} />
        </div>
        <div className="history-list">
          {loadingList && <div className="skeleton" style={{ margin: 8 }} />}
          {!loadingList && !filtered.length && (
            <div className="tiny muted" style={{ padding: 10, lineHeight: 1.6 }}>
              {conversations.length ? 'No conversations match that search.' : 'Your conversations will appear here. Everything is saved to your account.'}
            </div>
          )}
          {filtered.map((conversation) => (
            <div key={conversation.id} style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
              <button className={`conv ${activeId === conversation.id ? 'active' : ''}`} onClick={() => { setActiveId(conversation.id); setHistoryOpen(false); }}>
                <span className="conv-title">{conversation.title}</span>
                <span className="conv-meta">
                  {conversation.mode} · {timeAgo(conversation.updatedAt)}
                </span>
              </button>
              <div className="col" style={{ gap: 0 }}>
                <button
                  className="btn ghost icon"
                  style={{ width: 24, height: 20, padding: 0 }}
                  title="Rename"
                  aria-label={`Rename ${conversation.title}`}
                  onClick={() => setRenaming({ id: conversation.id, title: conversation.title })}
                >
                  <Icon.Settings size={12} />
                </button>
                <button
                  className="btn ghost icon"
                  style={{ width: 24, height: 20, padding: 0 }}
                  title="Delete"
                  aria-label={`Delete ${conversation.title}`}
                  onClick={() => removeConversation(conversation.id)}
                >
                  <Icon.Trash size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </aside>

      <section className="chat-main">
        <div className="chat-head">
          <button className="btn ghost icon mobile-only" onClick={() => setHistoryOpen(true)} aria-label="Open history">
            <Icon.Chat size={16} />
          </button>
          <div className="modes" role="tablist" aria-label="Conversation mode">
            {modes.map((m) => (
              <button
                key={m.id}
                role="tab"
                aria-selected={mode === m.id}
                className={`chip clickable ${mode === m.id ? 'active' : ''}`}
                onClick={() => setMode(m.id)}
                title={m.tagline}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className="row tight" style={{ marginLeft: 'auto' }}>
            {activeId && (
              <button className="btn ghost sm" onClick={extractMemories} disabled={extracting} title="Let Nexus propose memory items from this chat">
                {extracting ? <Spinner size={12} /> : <Icon.Brain size={13} />} Save memory
              </button>
            )}
            <button className="btn ghost icon" onClick={startNew} title="New conversation" aria-label="New conversation">
              <Icon.Plus size={16} />
            </button>
          </div>
        </div>

        {!aiReady && (
          <div style={{ padding: '12px 20px 0' }}>
            <Alert tone="warn" title="No AI model connected yet">
              {meta?.ai?.reason || 'Add a model key to enable chat.'} Go to <strong>Settings → Environment variables</strong> and add{' '}
              <code>GROQ_API_KEY</code> (free tier), <code>OPENAI_API_KEY</code>, <code>GEMINI_API_KEY</code> or <code>OPENROUTER_API_KEY</code>.
              Islamic source search, history and account features already work.
            </Alert>
          </div>
        )}

        <div className="messages" role="log" aria-live="polite">
          {!activeId && !messages.length && (
            <div className="welcome">
              <div className="orb">
                <Icon.Spark size={38} />
              </div>
              <span className="tiny" style={{ letterSpacing: '0.2em', textTransform: 'uppercase', color: 'var(--teal)' }}>
                Welcome back{user?.name ? `, ${user.name.split(' ')[0]}` : ''}
              </span>
              <h2>What should we think through?</h2>
              <p>
                Ask anything, or choose a mode above. Islamic Knowledge grounds answers in the Qur'an and hadith collections; Deep
                Research cites live sources; Coding and Maths work step by step.
              </p>
              <div className="starters">
                {STARTERS.map((starter) => (
                  <button key={starter.title} className="starter" onClick={() => send(starter.text)}>
                    <strong>{starter.title}</strong>
                    {starter.text}
                  </button>
                ))}
              </div>
            </div>
          )}

          {loadingThread && <div className="skeleton" style={{ maxWidth: 900, margin: '0 auto', height: 60 }} />}

          {messages.map((message) => (
            <article key={message.id} className={`msg ${message.role}`}>
              <div className="msg-avatar">{message.role === 'assistant' ? 'N' : (user?.name || 'You').slice(0, 1).toUpperCase()}</div>
              <div className="msg-body">
                <div className="msg-role">
                  <span>{message.role === 'assistant' ? 'Nexus AI' : 'You'}</span>
                  {message.mode && <span className="badge">{message.mode}</span>}
                  {message.provider && <span className="tiny muted">{message.provider}</span>}
                  {message.createdAt && <span className="tiny muted">{timeAgo(message.createdAt)}</span>}
                </div>
                {message.role === 'assistant' ? (
                  <div className="bubble">
                    <Markdown text={message.content} />
                  </div>
                ) : (
                  <div className="bubble">
                    {message.attachments?.filter((a) => a?.dataUrl).map((attachment, idx) => (
                      <img
                        key={idx}
                        src={attachment.dataUrl}
                        alt={attachment.name || 'Attached image'}
                        style={{ maxWidth: 220, borderRadius: 10, marginBottom: 8, display: 'block' }}
                      />
                    ))}
                    {message.content}
                  </div>
                )}

                {message.sources?.length ? (
                  <div className="sources">
                    <div className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.1em' }}>Sources used</div>
                    {message.sources.map((source, idx) => (
                      <div className="source" key={idx}>
                        <span className="source-index">{idx + 1}</span>
                        <div>
                          <div style={{ color: 'var(--text)' }}>{source.reference || source.title || 'Source'}</div>
                          <div className="tiny">{String(source.text || source.snippet || '').slice(0, 220)}</div>
                          {source.url && (
                            <a className="tiny" href={source.url} target="_blank" rel="noopener noreferrer">
                              {source.url.replace(/^https?:\/\//, '').slice(0, 70)}
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}

                {message.role === 'assistant' && (
                  <div className="msg-actions">
                    <CopyButton text={message.content} />
                    <button className="btn ghost sm" onClick={() => speak(message.content)} title="Read aloud">
                      <Icon.Mic size={13} /> Listen
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}

          {sending && (
            <article className="msg assistant">
              <div className="msg-avatar">N</div>
              <div className="msg-body">
                <div className="msg-role">Nexus AI</div>
                <div className="row" style={{ gap: 8, color: 'var(--text-muted)' }}>
                  <Spinner />
                  <span className="small">Thinking through your question…</span>
                </div>
              </div>
            </article>
          )}
          <div ref={endRef} />
        </div>

        <div className="composer">
          <div className="composer-box">
            {attachments.length > 0 && (
              <div className="attach-preview">
                {attachments.map((attachment, idx) => (
                  <div className="attach-thumb" key={idx}>
                    <img src={attachment.dataUrl} alt={attachment.name || 'Attachment'} />
                    <button
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Remove attachment"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            <textarea
              ref={inputRef}
              className="composer-input"
              placeholder={activeConversation ? 'Ask a follow-up…' : 'Message Nexus AI — or drop an image to analyse'}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={1}
              aria-label="Message"
            />
            <div className="composer-bar">
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={attachFiles} />
              <button className="btn ghost sm" onClick={() => fileRef.current?.click()} title="Attach image">
                <Icon.Upload size={14} /> Image
              </button>
              <button className={`btn ghost sm ${listening ? 'primary' : ''}`} onClick={toggleMic} title="Dictate with your voice">
                <Icon.Mic size={14} /> {listening ? 'Listening…' : 'Voice'}
              </button>
              <span className="tiny muted" style={{ marginLeft: 'auto' }}>
                Enter to send · Shift+Enter for a new line
              </span>
              <button className="btn primary sm" onClick={() => send()} disabled={sending || (!input.trim() && !attachments.length)}>
                {sending ? <Spinner size={13} /> : <Icon.Send size={14} />} Send
              </button>
            </div>
          </div>
        </div>
      </section>

      {renaming && (
        <Modal
          title="Rename conversation"
          onClose={() => setRenaming(null)}
          footer={
            <>
              <button className="btn ghost sm" onClick={() => setRenaming(null)}>
                Cancel
              </button>
              <button className="btn primary sm" onClick={saveRename}>
                Save
              </button>
            </>
          }
        >
          <input
            className="input"
            value={renaming.title}
            onChange={(e) => setRenaming((prev) => ({ ...prev, title: e.target.value }))}
            maxLength={120}
            aria-label="Conversation title"
          />
        </Modal>
      )}
    </div>
  );
}
