// Files are read inside the browser; only the needed text or a resized photo is sent to the AI.
export const ACCEPT = 'image/*,.pdf,.docx,.pptx,.txt,.md,.csv,.json,.js,.jsx,.ts,.py,.java,.kt,.c,.cpp,.cs,.html,.css,.sql,.xml';
export const MAX_IMAGES = 2; // free vision model token budget
const DOC_BUDGET = 8000; // characters of file text sent with each question

async function readPdf(file) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    const text = content.items.map((i) => i.str + (i.hasEOL ? '\n' : ' ')).join('').trim();
    if (text) pages.push(`[Page ${n}]\n${text}`);
  }
  await task.destroy();
  return pages.join('\n\n');
}

async function readDocx(file) {
  const mammoth = (await import('mammoth')).default;
  return (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
}

async function readPptx(file) {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const number = (name) => Number(name.match(/(\d+)\.xml$/)[1]);
  const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => number(a) - number(b));
  const slides = [];
  for (const name of names) {
    const xml = new DOMParser().parseFromString(await zip.files[name].async('string'), 'application/xml');
    const text = [...xml.getElementsByTagName('a:p')]
      .map((p) => [...p.getElementsByTagName('a:t')].map((t) => t.textContent).join(''))
      .filter(Boolean).join('\n');
    if (text) slides.push(`[Slide ${number(name)}]\n${text}`);
  }
  return slides.join('\n\n');
}

async function readImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8);
}

export async function readFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (file.type.startsWith('image/')) return { name: file.name, image: await readImage(file) };
  if (['doc', 'ppt', 'xls', 'xlsx', 'zip', 'mp3', 'mp4'].includes(ext)) throw new Error(`"${file.name}": .${ext} file abhi support nahi hai.`);
  const reader = { pdf: readPdf, docx: readDocx, pptx: readPptx }[ext];
  const text = (reader ? await reader(file) : await file.text()).trim();
  if (!text) throw new Error(`"${file.name}" mein text nahi mila. Scanned page ho to us ki photo bhejein.`);
  return { name: file.name, text };
}

export const isLarge = (files) => files.reduce((n, f) => n + (f.text?.length || 0), 0) > DOC_BUDGET;

// Short files are sent whole. For long ones, pick the parts that match the question,
// or parts spread across the file for general requests such as a summary.
export function excerpt(files, question) {
  const docs = files.filter((f) => f.text);
  if (!docs.length) return '';
  const share = Math.floor(DOC_BUDGET / docs.length);
  return docs.map(({ name, text }) => {
    if (text.length <= share) return `--- File: ${name} ---\n${text}`;
    const size = Math.min(1000, share);
    const chunks = [];
    for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
    const words = question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [];
    const scores = chunks.map((c) => words.filter((w) => c.toLowerCase().includes(w)).length);
    const count = Math.max(1, Math.floor(share / size));
    let picked;
    if (Math.max(...scores) > 1) {
      picked = chunks.map((_, i) => i).sort((a, b) => scores[b] - scores[a]).slice(0, count);
    } else {
      picked = Array.from({ length: count }, (_, i) => Math.floor((i * chunks.length) / count));
    }
    return `--- File: ${name} (long file, only some parts are included) ---\n${picked.sort((a, b) => a - b).map((i) => chunks[i]).join('\n[...]\n')}`;
  }).join('\n\n');
}

// Builds what the API receives: the latest attached files stay available for follow-up questions.
export function forApi(history) {
  const latest = [...history].reverse().find((m) => m.files?.length);
  return history.map((m, i) => {
    const out = { role: m.role, content: m.content };
    if (i === history.length - 1 && latest) {
      const text = excerpt(latest.files, m.content);
      if (text) out.content = `${m.content}\n\n${text}`;
      const images = latest.files.filter((f) => f.image).map((f) => f.image);
      if (images.length) out.images = images;
    }
    return out;
  });
}
