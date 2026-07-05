/* OmniPDF — core: helpers, tool registry, router, landing page, tool scaffold.
 * All processing is client-side. pdf-lib (@cantoo fork w/ encryption) + pdf.js are
 * loaded eagerly in index.html; heavier libraries load on demand via loadScript(). */
'use strict';

/* ---------------- CDN registry (lazy-loaded libs) ---------------- */
const CDN = {
  pdfjsWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  mammoth: 'https://unpkg.com/mammoth@1.8.0/mammoth.browser.min.js',
  xlsx: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  html2pdf: 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js',
  tesseract: 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
};

pdfjsLib.GlobalWorkerOptions.workerSrc = CDN.pdfjsWorker;

const _scriptCache = {};
function loadScript(src) {
  if (!_scriptCache[src]) {
    _scriptCache[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Failed to load a required library. Check your internet connection.'));
      document.head.appendChild(s);
    });
  }
  return _scriptCache[src];
}

/* ---------------- tiny DOM builder ---------------- */
function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style') n.style.cssText = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    n.append(c.nodeType ? c : document.createTextNode(c));
  }
  return n;
}

/* ---------------- generic helpers ---------------- */
function human(bytes) {
  if (!(bytes >= 0)) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(2) + ' MB';
}
function baseName(name) { return String(name).replace(/\.[^.]+$/, ''); }
async function readBytes(file) { return new Uint8Array(await file.arrayBuffer()); }
function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Canvas export failed'))), type, quality));
}
async function blobBytes(blob) { return new Uint8Array(await blob.arrayBuffer()); }
function dataUrlToBytes(dataUrl) {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* Replace characters that Helvetica/WinAnsi can't encode. */
function winAnsiSafe(str) {
  const map = { '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"',
    '–': '-', '—': '-', '•': '*', '…': '...', ' ': ' ', '−': '-',
    'ﬁ': 'fi', 'ﬂ': 'fl', '​': '' };
  let out = '';
  for (const ch of String(str)) {
    if (ch === '\n' || ch === '\r') { out += ch; continue; }
    if (ch === '\t') { out += '    '; continue; }
    const c = ch.charCodeAt(0);
    if (c === 160) { out += ' '; continue; }
    if ((c >= 32 && c <= 126) || (c >= 161 && c <= 255)) out += ch;
    else out += (map[ch] !== undefined ? map[ch] : '?');
  }
  return out;
}

/* Parse "1-3, 5, 8-10" into [[1,3],[5,5],[8,10]] clamped to [1,max]. */
function parseRanges(str, max) {
  const out = [];
  for (const tok of String(str).split(',')) {
    const t = tok.trim();
    if (!t) continue;
    const m = t.match(/^(\d+)\s*-\s*(\d+)$/) || t.match(/^(\d+)$/);
    if (!m) throw new Error(`"${t}" is not a valid page or range. Use e.g. 1-3, 5, 8-10.`);
    let a = parseInt(m[1], 10);
    let b = m[2] ? parseInt(m[2], 10) : a;
    if (a > b) [a, b] = [b, a];
    a = Math.max(1, Math.min(max, a));
    b = Math.max(1, Math.min(max, b));
    out.push([a, b]);
  }
  return out;
}
function rangeIdx(a, b) { // 1-based inclusive -> 0-based index array
  const out = [];
  for (let i = a; i <= b; i++) out.push(i - 1);
  return out;
}
function expandRanges(ranges) {
  const set = new Set();
  for (const [a, b] of ranges) for (let i = a; i <= b; i++) set.add(i - 1);
  return set;
}

/* ---------------- PDF helpers ---------------- */
async function openPdfJs(bytes, password) {
  // pdf.js transfers the buffer to its worker, so always hand it a copy.
  const task = pdfjsLib.getDocument({ data: new Uint8Array(bytes), password, isEvalSupported: false });
  return task.promise;
}
async function renderPageToCanvas(page, scale, whiteBg = true) {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const ctx = canvas.getContext('2d');
  if (whiteBg) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}
async function loadPdfDoc(fileOrBytes, opts = {}) {
  const bytes = fileOrBytes instanceof Uint8Array ? fileOrBytes : await readBytes(fileOrBytes);
  try {
    return await PDFLib.PDFDocument.load(bytes, opts);
  } catch (err) {
    if (/encrypt/i.test(String(err)) && !opts.ignoreEncryption) {
      throw new Error('This PDF is password-protected. Use the "Unlock PDF" tool first.');
    }
    throw err;
  }
}
function hexToRgb01(hex) {
  const m = String(hex).match(/^#?([0-9a-f]{6})$/i);
  if (!m) return PDFLib.rgb(0, 0, 0);
  const v = parseInt(m[1], 16);
  return PDFLib.rgb(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
}
function cssColorToRgb01(css) {
  const m = String(css).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (m) return PDFLib.rgb(+m[1] / 255, +m[2] / 255, +m[3] / 255);
  return hexToRgb01(css);
}

/* ---------------- tool registry ---------------- */
const CATEGORIES = [
  { id: 'organize', name: 'Organize', blurb: 'Merge, split, rotate and rearrange pages', color: 'var(--c-organize)' },
  { id: 'optimize', name: 'Optimize & Inspect', blurb: 'Compress, repair, clean up and compare documents', color: 'var(--c-optimize)' },
  { id: 'to-pdf', name: 'Convert to PDF', blurb: 'Turn images, Office documents and text into PDFs', color: 'var(--c-to-pdf)' },
  { id: 'from-pdf', name: 'Convert from PDF', blurb: 'Export PDFs to images, Word, text and more', color: 'var(--c-from-pdf)' },
  { id: 'edit', name: 'Edit & Sign', blurb: 'Annotate, watermark, number and sign', color: 'var(--c-edit)' },
  { id: 'security', name: 'Security', blurb: 'Password-protect and unlock PDFs', color: 'var(--c-security)' },
];
const TOOLS = [];
function registerTool(tool) { TOOLS.push(tool); }

/* ---------------- shared UI widgets ---------------- */
function optRow(label, control) {
  return el('label', { class: 'opt-row' }, el('span', { class: 'opt-label' }, label), control);
}
function selectInput(options, value) {
  const s = el('select', { class: 'input' });
  for (const [v, t] of options) s.append(el('option', { value: v }, t));
  if (value != null) s.value = value;
  return s;
}
function numInput(value, min, max, step) {
  return el('input', { class: 'input', type: 'number', value, min, max, step: step || 1 });
}
function textInput(placeholder, value, type) {
  return el('input', { class: 'input grow', type: type || 'text', placeholder: placeholder || '', value: value || '' });
}
function checkRow(labelText, checked) {
  const input = el('input', { type: 'checkbox' });
  input.checked = !!checked;
  const root = el('label', { class: 'check-row' }, input, el('span', {}, labelText));
  return { root, input };
}
function radioGroup(name, items, value) {
  const root = el('div', { class: 'radio-group' });
  for (const [v, title, sub] of items) {
    const r = el('input', { type: 'radio', name, value: v });
    if (v === value) r.checked = true;
    root.append(el('label', { class: 'radio-item' }, r,
      el('span', {}, el('strong', {}, title), sub ? el('small', {}, sub) : null)));
  }
  return { root, get value() { const c = root.querySelector('input:checked'); return c ? c.value : value; } };
}

function progressBar() {
  const fill = el('div', { class: 'progress-fill' });
  const label = el('div', { class: 'progress-label' });
  const root = el('div', { class: 'progress hidden' }, el('div', { class: 'progress-track' }, fill), label);
  // Callable: prog(frac, text) === prog.set(frac, text). Custom-mount tools use both styles.
  const prog = (frac, text) => prog.set(frac, text);
  prog.root = root;
  prog.show = () => { root.classList.remove('hidden'); prog.set(0, 'Starting…'); };
  prog.hide = () => root.classList.add('hidden');
  prog.set = (frac, text) => {
    fill.style.width = Math.round(Math.min(1, Math.max(0, frac || 0)) * 100) + '%';
    if (text != null) label.textContent = text;
  };
  return prog;
}

function matchesAccept(file, accept) {
  const exts = accept.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const name = file.name.toLowerCase();
  return exts.some(x => name.endsWith(x));
}

function filePicker(tool, state, onChange) {
  const accept = tool.accept || '.pdf';
  const multiple = !!tool.multiple;
  const input = el('input', { type: 'file', accept, style: 'display:none' });
  if (multiple) input.multiple = true;
  if (tool.capture) input.setAttribute('capture', tool.capture);
  const drop = el('div', { class: 'dropzone' },
    el('div', { class: 'dz-icon' }, '📄'),
    el('div', { class: 'dz-title' }, multiple ? 'Choose files or drag & drop here' : 'Choose a file or drag & drop here'),
    el('div', { class: 'dz-sub' }, 'Accepted: ' + accept.split(',').map(s => s.trim().replace('.', '').toUpperCase()).join(', ') + ' · Processed locally, never uploaded'));
  const list = el('div', { class: 'file-list' });

  function refresh() {
    list.innerHTML = '';
    state.files.forEach((f, i) => {
      const row = el('div', { class: 'file-row' },
        el('span', { class: 'file-name', title: f.name }, f.name),
        el('span', { class: 'file-size' }, human(f.size)));
      if (multiple && state.files.length > 1) {
        row.append(
          el('button', { class: 'icon-btn', title: 'Move up', onclick() {
            if (i > 0) { [state.files[i - 1], state.files[i]] = [state.files[i], state.files[i - 1]]; refresh(); onChange(); }
          } }, '↑'),
          el('button', { class: 'icon-btn', title: 'Move down', onclick() {
            if (i < state.files.length - 1) { [state.files[i + 1], state.files[i]] = [state.files[i], state.files[i + 1]]; refresh(); onChange(); }
          } }, '↓'));
      }
      row.append(el('button', { class: 'icon-btn danger', title: 'Remove', onclick() {
        state.files.splice(i, 1); refresh(); onChange();
      } }, '✕'));
      list.append(row);
    });
    drop.classList.toggle('has-files', state.files.length > 0);
  }
  function addFiles(fileList) {
    const ok = [...fileList].filter(f => matchesAccept(f, accept));
    if (!ok.length) return;
    if (multiple) state.files.push(...ok);
    else state.files = [ok[0]];
    refresh(); onChange();
  }
  input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('drag'); addFiles(e.dataTransfer.files); });
  const root = el('div', { class: 'picker card' }, drop, list, input);
  return { root, refresh, addFiles };
}

function showResults(container, outputs, note) {
  container.innerHTML = '';
  if (!outputs || !outputs.length) return showError(container, new Error('Nothing was produced.'));
  const box = el('div', { class: 'card results-box' }, el('h3', {}, '✅ Done — your files are ready'));
  if (note) box.append(el('p', { class: 'result-note' }, note));
  for (const o of outputs) {
    const url = URL.createObjectURL(o.blob);
    box.append(el('div', { class: 'result-row' },
      el('span', { class: 'file-name', title: o.name }, o.name),
      el('span', { class: 'file-size' }, human(o.blob.size)),
      el('a', { class: 'btn btn-primary btn-sm', href: url, download: o.name }, 'Download')));
  }
  if (outputs.length > 1) {
    const zipBtn = el('button', { class: 'btn btn-outline' }, 'Download all (.zip)');
    zipBtn.addEventListener('click', async () => {
      zipBtn.disabled = true; zipBtn.textContent = 'Zipping…';
      try {
        const zip = new JSZip();
        for (const o of outputs) zip.file(o.name, o.blob);
        downloadBlob('omnipdf-files.zip', await zip.generateAsync({ type: 'blob' }));
      } finally { zipBtn.disabled = false; zipBtn.textContent = 'Download all (.zip)'; }
    });
    box.append(el('div', { class: 'zip-row' }, zipBtn));
  }
  container.append(box);
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function showError(container, err) {
  container.innerHTML = '';
  container.append(el('div', { class: 'card error-box' },
    el('h3', {}, '⚠️ Something went wrong'),
    el('p', {}, String((err && err.message) || err))));
}

/* ---------------- router ---------------- */
function route() {
  const view = document.getElementById('view');
  view.innerHTML = '';
  window.scrollTo(0, 0);
  const m = location.hash.match(/^#\/tool\/([\w-]+)/);
  if (m) {
    const tool = TOOLS.find(t => t.id === m[1]);
    if (tool) return mountTool(view, tool);
  }
  renderHome(view);
}
window.addEventListener('hashchange', route);
window.addEventListener('DOMContentLoaded', route);

/* ---------------- landing page ---------------- */
function renderHome(view) {
  document.title = 'OmniPDF — Free Online PDF Tools';
  const search = el('input', { class: 'hero-search', type: 'search', placeholder: '🔎  Search tools… e.g. merge, compress, sign' });
  const chips = el('div', { class: 'cat-chips' });
  for (const cat of CATEGORIES) {
    if (!TOOLS.some(t => t.cat === cat.id)) continue;
    chips.append(el('a', { class: 'cat-chip', href: '#cat-' + cat.id, style: 'color:' + cat.color, onclick(e) {
      e.preventDefault();
      const target = document.getElementById('cat-' + cat.id);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } }, cat.name));
  }
  view.append(el('section', { class: 'hero' },
    el('h1', {}, 'Every PDF tool you need, ', el('span', { class: 'grad' }, 'in one place')),
    el('p', {}, 'Merge, split, compress, convert, edit, sign and protect PDF files — completely free. Everything runs on your device: your documents are never uploaded, saved or shared.'),
    search,
    el('div', { class: 'hero-stats' }, `${TOOLS.length} tools · Free & unlimited · No signup · No uploads · No watermarks`),
    chips));

  const home = el('div', { class: 'tools-home' });
  const sections = [];
  for (const cat of CATEGORIES) {
    const tools = TOOLS.filter(t => t.cat === cat.id);
    if (!tools.length) continue;
    const grid = el('div', { class: 'tool-grid' });
    for (const t of tools) {
      grid.append(el('a', { class: 'tool-card', href: '#/tool/' + t.id, 'data-search': (t.name + ' ' + t.desc).toLowerCase() },
        el('div', { class: 'tool-icon cat-' + t.cat }, t.icon),
        el('h3', {}, t.name),
        el('p', {}, t.desc)));
    }
    const section = el('section', { class: 'cat-section', id: 'cat-' + cat.id },
      el('h2', {}, el('span', { class: 'cat-dot', style: 'background:' + cat.color }), cat.name),
      el('p', {}, cat.blurb),
      grid);
    sections.push(section);
    home.append(section);
  }
  view.append(home);

  view.append(el('div', { class: 'why-strip' },
    el('div', { class: 'why-card' }, el('span', { class: 'why-emoji' }, '🔒'), el('h3', {}, 'Private by design'),
      el('p', {}, 'Files are processed with JavaScript inside your browser. Nothing is uploaded, stored or logged — close the tab and it’s gone.')),
    el('div', { class: 'why-card' }, el('span', { class: 'why-emoji' }, '⚡'), el('h3', {}, 'Fast & unlimited'),
      el('p', {}, 'No queues, no file-size credits, no daily limits, no watermarks added to your documents. Process as many files as you like.')),
    el('div', { class: 'why-card' }, el('span', { class: 'why-emoji' }, '💸'), el('h3', {}, 'Free forever'),
      el('p', {}, 'Because there are no servers doing the heavy lifting, there’s nothing to pay for. Every tool is free, with no signup.'))));

  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    for (const section of sections) {
      let visible = 0;
      for (const card of section.querySelectorAll('.tool-card')) {
        const hit = !q || card.dataset.search.includes(q);
        card.style.display = hit ? '' : 'none';
        if (hit) visible++;
      }
      section.style.display = visible ? '' : 'none';
    }
  });
}

/* ---------------- tool page scaffold ---------------- */
function toolHeader(tool) {
  return [
    el('a', { class: 'back-link', href: '#/' }, '← All tools'),
    el('div', { class: 'tool-head' },
      el('div', { class: 'tool-icon cat-' + tool.cat }, tool.icon),
      el('div', {}, el('h1', {}, tool.name), el('p', { class: 'tool-desc' }, tool.desc))),
  ];
}

function mountTool(view, tool) {
  document.title = tool.name + ' — OmniPDF';
  const page = el('div', { class: 'tool-page' }, ...toolHeader(tool));
  view.append(page);

  if (tool.mount) { tool.mount(page); return; }

  const state = { files: [] };
  const optsEl = el('div', { class: 'options card' });
  const resultsEl = el('div', { class: 'results' });
  const prog = progressBar();
  const runBtn = el('button', { class: 'btn btn-primary btn-lg' }, tool.action || 'Process');

  const updateRun = () => { runBtn.disabled = tool.allowNoFiles ? false : state.files.length === 0; };
  const picker = filePicker(tool, state, () => {
    updateRun();
    if (tool.onFiles && state.files.length) {
      Promise.resolve(tool.onFiles(state, optsEl)).catch(err => showError(resultsEl, err));
    }
  });
  updateRun();
  if (tool.options) tool.options(optsEl, state);

  page.append(picker.root);
  if (optsEl.childNodes.length) page.append(optsEl);
  page.append(el('div', { class: 'run-row' }, runBtn), prog.root, resultsEl);

  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    resultsEl.innerHTML = '';
    prog.show();
    try {
      const res = await tool.run(state.files, state, (f, t) => prog.set(f, t));
      const outputs = Array.isArray(res) ? res : res.outputs;
      const note = Array.isArray(res) ? null : res.note;
      showResults(resultsEl, outputs, note);
    } catch (err) {
      console.error(err);
      showError(resultsEl, err);
    } finally {
      prog.hide();
      updateRun();
    }
  });
}
