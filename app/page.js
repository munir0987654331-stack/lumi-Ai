'use client';
import { memo, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import Diagram from './diagram';
import { ACCEPT, MAX_IMAGES, readFile, forApi, isLarge } from './files';

const STORE = 'lumi-chats-v1';
const LANGS = [['auto', 'Auto'], ['en', 'English'], ['ur', 'اردو'], ['roman', 'Roman Urdu'], ['ar', 'العربية'], ['hi', 'हिन्दी']];
function greeting() {
  const h = new Date().getHours();
  return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
}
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

const Answer = memo(function Answer({ content, streaming }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex, [rehypeHighlight, { plainText: ['mermaid'] }]]}
      components={{
        p: ({ node, ...p }) => <p dir="auto" {...p} />,
        li: ({ node, ...p }) => <li dir="auto" {...p} />,
        pre: ({ node, ...p }) => {
          const child = node?.children?.[0];
          const isDiagram = child?.properties?.className?.includes('language-mermaid');
          return isDiagram && !streaming ? <Diagram code={textOf(child)} /> : <pre dir="ltr" {...p} />;
        },
        a: ({ node, ...p }) => <a target="_blank" rel="noreferrer" {...p} />,
      }}
    >{fixMath(content)}</ReactMarkdown>
  );
});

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
  const [files, setFiles] = useState([]);
  const [reading, setReading] = useState(false);
  const picker = useRef(null);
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
    if (ready && !busy && !save(STORE, chats.map((c) => ({ ...c, messages: c.messages.map((m) => (m.files ? { ...m, files: m.files.map((f) => (f.image ? { name: f.name, photo: true } : f)) } : m)) })))) setError('Browser storage bhar gayi hai. Purani chats delete karein.');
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
        body: JSON.stringify({ messages: forApi(history), language }),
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
    const content = value.trim() || (files.length ? 'Is file ko samjhao' : '');
    if (!content || busy || reading) return;
    const message = { role: 'user', content, ...(files.length ? { files } : {}) };
    let id = activeId;
    let history;
    if (!chat) {
      id = newId();
      setChats((all) => [{ id, title: (value.trim() || files[0].name).slice(0, 40), messages: [] }, ...all]);
      setActiveId(id);
      history = [];
    } else {
      history = editing === null ? messages : messages.slice(0, editing);
    }
    setInput('');
    setFiles([]);
    setEditing(null);
    run(id, [...history, message]);
  }

  async function addFiles(list) {
    setError('');
    setReading(true);
    let next = files;
    for (const file of list) {
      try {
        const item = await readFile(file);
        if (item.image && next.filter((f) => f.image).length >= MAX_IMAGES) throw new Error(`Ek message mein ${MAX_IMAGES} photos tak bhej sakti hain.`);
        next = [...next, item];
      } catch (e) {
        setError(e.message || `"${file.name}" parhi nahi ja saki.`);
      }
    }
    setFiles(next);
    setReading(false);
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
    setFiles([]);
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
        <div className="brand"><span className="logo">✦</span>Lumi AI</div>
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
          <strong><span className="logo">✦</span>Lumi AI</strong>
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
              <span className="logo">✦</span>
              <h1>Hello Ashmal</h1>
              <p>{ready && greeting()}</p>
            </div>
          )}
          {messages.map((m, i) => (
            <article key={i} className={m.role}>
              <div className="bubble" dir="auto">
                {m.files?.map((f, n) => (f.image
                  ? <img key={n} className="shot" src={f.image} alt={f.name} />
                  : <span key={n} className="chip">{f.photo ? '🖼' : '📄'} {f.name}</span>))}
                {m.role === 'user' ? m.content : m.content ? (
                  <Answer content={m.content} streaming={busy && i === messages.length - 1} />
                ) : <span className="dots"><i /><i /><i /></span>}
              </div>
              {m.content && !(busy && i === messages.length - 1) && (
                <div className="actions">
                  <button onClick={() => copy(m.content, i)}>{copied === i ? 'Copied ✓' : 'Copy'}</button>
                  {m.role === 'user' && !busy && <button onClick={() => { setEditing(i); setInput(m.content); setFiles((m.files || []).filter((f) => !f.photo)); }}>Edit</button>}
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
            <button onClick={() => { setEditing(null); setInput(''); setFiles([]); }}>Cancel</button>
          </div>
        )}
        {(files.length > 0 || reading) && (
          <div className="tray">
            {files.map((f, n) => (
              <span key={n} className="chip">{f.image ? '🖼' : '📄'} {f.name}
                <button aria-label={`${f.name} hatayein`} onClick={() => setFiles(files.filter((_, k) => k !== n))}>✕</button>
              </span>
            ))}
            {reading && <span className="chip">File parh raha hoon...</span>}
            {isLarge(files) && <small>File bari hai: har sawal ke saath sirf kuch hisse bheje jayenge.</small>}
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); send(); }}>
          <div className="composer">
          <input ref={picker} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
          <button type="button" className="attach" aria-label="File attach karein" disabled={busy || reading} onClick={() => picker.current.click()}>📎</button>
          <textarea
            rows={1} dir="auto" placeholder="Message likhein..." value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
                e.preventDefault();
                send();
              }
            }}
          />
          {busy
            ? <button type="button" className="primary" aria-label="Stop" onClick={() => abort.current?.abort()}>■</button>
            : <button type="submit" className="primary" aria-label="Send" disabled={reading || (!input.trim() && !files.length)}>↑</button>}
          </div>
        </form>
      </main>
    </div>
  );
}
