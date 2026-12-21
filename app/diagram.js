'use client';
import { useEffect, useState } from 'react';

let count = 0;

function saveFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function Diagram({ code }) {
  const [svg, setSvg] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        // htmlLabels off keeps the SVG exportable as PNG
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default', htmlLabels: false, flowchart: { htmlLabels: false }, suppressErrorRendering: true });
        const result = await mermaid.render(`lumi-diagram-${++count}`, code);
        if (live) setSvg(result.svg);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => { live = false; };
  }, [code]);

  // Returns the SVG with a fixed size and white background, ready to save
  function standalone() {
    const el = new DOMParser().parseFromString(svg, 'text/html').querySelector('svg');
    const [, , w, h] = el.getAttribute('viewBox').split(/\s+/).map(Number);
    el.setAttribute('width', w);
    el.setAttribute('height', h);
    el.style.maxWidth = '';
    el.style.backgroundColor = '#fff';
    return { text: new XMLSerializer().serializeToString(el), w, h };
  }

  function downloadSvg() {
    saveFile(new Blob([standalone().text], { type: 'image/svg+xml' }), 'lumi-diagram.svg');
  }

  function downloadPng() {
    const { text, w, h } = standalone();
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(3, 4000 / Math.max(w, h));
      const canvas = document.createElement('canvas');
      canvas.width = w * scale;
      canvas.height = h * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => blob && saveFile(blob, 'lumi-diagram.png'), 'image/png');
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  }

  if (failed) {
    return (
      <div className="diagram-failed">
        <p>Diagram nahi ban saka. Regenerate karein.</p>
        <pre dir="ltr"><code>{code}</code></pre>
      </div>
    );
  }
  if (!svg) return <p>Diagram ban raha hai...</p>;
  return (
    <figure className="diagram" dir="ltr">
      <div dangerouslySetInnerHTML={{ __html: svg }} />
      <figcaption>
        <button onClick={downloadPng}>⬇ PNG</button>
        <button onClick={downloadSvg}>⬇ SVG</button>
      </figcaption>
    </figure>
  );
}
