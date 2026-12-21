'use client';
import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import Diagram from './diagram';

const STORE = 'lumi-chats-v1';
const LANGS = [['auto', 'Auto'], ['en', 'English'], ['ur', 'اردو'], ['roman', 'Roman Urdu'], ['ar', 'العربية'], ['hi', 'हिन्दी']];
const IDEAS = [
  'Mujhe database normalization asaan alfaaz mein samjhao',
  'Write a professional email asking for leave',
  'فوٹو سنتھیسز کیا ہے؟',
  'Python mein palindrome check karne ka code do',
];
// Plain text of a markdown node (used to read diagram source)
const textOf = (n) => n?.value ?? n?.children?.map(textOf).join('') ?? '';
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// AI models often write math as \[...\] or \(...\); convert it, leaving code untouched.
function fixMath(text) {
  return text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/).map((part, i) => (i % 2 ? part : part
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => `\n$$\n${m.trim()}\n$$\n`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => `$${m}$`))).join('');
}
function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export default function Home() {
  const [ready, setReady] = useState(false);
  const [chats, setChats] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [input, setInput] = useState('');
  const [language, setLanguage] = useState('auto');
  const [theme, setTheme] = useState('dark');
  const [menu, setMenu] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(null);
  const abort = useRef(null);
  const end = useRef(null);
  const stick = useRef(true);

  const chat = chats.find((c) => c.id === activeId);
  const messages = chat?.messages ?? [];

  useEffect(() => {
    setChats(load(STORE, []));
    setLanguage(load('lumi-lang', 'auto'));
    setTheme(load('lumi-theme', 'dark'));
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready && !busy && !save(STORE, chats)) setError('Browser storage bhar gayi hai. Purani chats delete karein.');
  }, [chats, ready, busy]);
  useEffect(() => { if (ready) save('lumi-lang', language); }, [language, ready]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    if (ready) save('lumi-theme', theme);
  }, [theme, ready]);
  useEffect(() => { if (stick.current) end.current?.scrollIntoView(); }, [chats, activeId]);

  const patch = (id, fn) => setChats((all) => all.map((c) => (c.id === id ? fn(c) : c)));

  async function run(id, history) {
    setError('');
    setBusy(true);
    stick.current = true;
    const controller = new AbortController();
    abort.current = controller;
    const show = (text) => patch(id, (c) => ({ ...c, messages: [...history, { role: 'assistant', content: text }] }));
    show('');
    let text = '';
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history, language }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Server error (${res.status})`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        show(text);
      }
      if (!text) throw new Error('Khali jawab aaya. Regenerate karein.');
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message);
      if (!text) patch(id, (c) => ({ ...c, messages: history }));
    } finally {
      setBusy(false);
    }
  }

  function send(value = input) {
    const content = value.trim();
    if (!content || busy) return;
    let id = activeId;
    let history;
    if (!chat) {
      id = newId();
      setChats((all) => [{ id, title: content.slice(0, 40), messages: [] }, ...all]);
      setActiveId(id);
      history = [];
    } else {
      history = editing === null ? messages : messages.slice(0, editing);
    }
    setInput('');
    setEditing(null);
    run(id, [...history, { role: 'user', content }]);
  }

  function regenerate() {
    const last = messages.map((m) => m.role).lastIndexOf('user');
    if (last >= 0 && !busy) run(activeId, messages.slice(0, last + 1));
  }

  function open(id) {
    abort.current?.abort();
    setActiveId(id);
    setEditing(null);
    setInput('');
    setError('');
    setMenu(false);
  }
  function rename(c) {
    const title = window.prompt('Naya naam', c.title)?.trim();
    if (title) patch(c.id, (x) => ({ ...x, title }));
  }
  function remove(c) {
    if (!window.confirm(`"${c.title}" delete karein?`)) return;
    if (c.id === activeId) open(null);
    setChats((all) => all.filter((x) => x.id !== c.id));
  }
  async function copy(text, i) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(i);
      setTimeout(() => setCopied(null), 1500);
    } catch { setError('Copy nahi ho saka.'); }
  }

  const q = query.toLowerCase();
  const found = chats.filter((c) => !q || c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q)));

  return (
    <div className="app">
      <aside className={menu ? 'side open' : 'side'}>
        <div className="brand">✦ Lumi AI</div>
        <button className="primary" onClick={() => open(null)}>+ New chat</button>
        <input className="search" placeholder="Chats search karein" value={query} onChange={(e) => setQuery(e.target.value)} />
        <nav>
          {found.map((c) => (
            <div key={c.id} className={c.id === activeId ? 'item on' : 'item'}>
              <button className="title" dir="auto" onClick={() => open(c.id)}>{c.title}</button>
              <button aria-label="Rename" onClick={() => rename(c)}>✎</button>
              <button aria-label="Delete" onClick={() => remove(c)}>🗑</button>
            </div>
          ))}
        </nav>
        <small>History sirf isi browser mein save hoti hai.</small>
      </aside>
      {menu && <div className="shade" onClick={() => setMenu(false)} />}

      <main>
        <header>
          <button className="menu" aria-label="Menu" onClick={() => setMenu(true)}>☰</button>
          <strong>Lumi AI</strong>
          <select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <button aria-label="Theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? '☀️' : '🌙'}</button>
        </header>

        <section className="feed" onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}>
          {!messages.length && (
            <div className="welcome">
              <h1>✦ Lumi AI</h1>
              <p>English, اردو, Roman Urdu, العربية, हिन्दी: kisi bhi zaban mein poochein.</p>
              <div className="ideas">{IDEAS.map((t) => <button key={t} dir="auto" onClick={() => send(t)}>{t}</button>)}</div>
            </div>
          )}
          {messages.map((m, i) => (
            <article key={i} className={m.role}>
              <div className="bubble" dir="auto">
                {m.role === 'user' ? m.content : m.content ? (
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm, remarkMath]}
                    rehypePlugins={[rehypeKatex, [rehypeHighlight, { plainText: ['mermaid'] }]]}
                    components={{
                      p: ({ node, ...p }) => <p dir="auto" {...p} />,
                      li: ({ node, ...p }) => <li dir="auto" {...p} />,
                      pre: ({ node, ...p }) => {
                        const child = node?.children?.[0];
                        const isDiagram = child?.properties?.className?.includes('language-mermaid');
                        const streaming = busy && i === messages.length - 1;
                        return isDiagram && !streaming ? <Diagram code={textOf(child)} /> : <pre dir="ltr" {...p} />;
                      },
                      a: ({ node, ...p }) => <a target="_blank" rel="noreferrer" {...p} />,
                    }}
                  >{fixMath(m.content)}</ReactMarkdown>
                ) : <span className="dots"><i /><i /><i /></span>}
              </div>
              {m.content && !(busy && i === messages.length - 1) && (
                <div className="actions">
                  <button onClick={() => copy(m.content, i)}>{copied === i ? 'Copied ✓' : 'Copy'}</button>
                  {m.role === 'user' && !busy && <button onClick={() => { setEditing(i); setInput(m.content); }}>Edit</button>}
                </div>
              )}
            </article>
          ))}
          {!busy && messages.length > 0 && <button className="regen" onClick={regenerate}>↻ Regenerate</button>}
          <div ref={end} />
        </section>

        {error && <div className="error" role="alert">{error}</div>}
        {editing !== null && (
          <div className="note">Message edit ho raha hai. Is ke baad wale messages hat jayenge.
            <button onClick={() => { setEditing(null); setInput(''); }}>Cancel</button>
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); send(); }}>
          <textarea
            rows={2} dir="auto" placeholder="Message likhein..." value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
                e.preventDefault();
                send();
              }
            }}
          />
          {busy
            ? <button type="button" className="primary" onClick={() => abort.current?.abort()}>■ Stop</button>
            : <button type="submit" className="primary" disabled={!input.trim()}>Send</button>}
        </form>
      </main>
    </div>
  );
}
