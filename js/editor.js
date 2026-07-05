/* OmniPDF — visual editor used by "Edit PDF" and "Sign PDF".
 * Pages are rendered with pdf.js; annotations live as positioned DOM elements
 * over each page and are baked into the PDF with pdf-lib on save. */
'use strict';

registerTool({
  id: 'edit-pdf', cat: 'edit', icon: '📝', name: 'Edit PDF',
  desc: 'Add text, images, shapes, highlights and freehand drawing anywhere in a PDF.',
  mount(page) { mountEditor(page, 'edit'); },
});
registerTool({
  id: 'sign-pdf', cat: 'edit', icon: '✍️', name: 'Sign PDF',
  desc: 'Draw, type or upload your signature, then place it — plus dates and text fields.',
  mount(page) { mountEditor(page, 'sign'); },
});

function mountEditor(page, mode) {
  const state = {
    files: [], bytes: null, pages: [], items: [],
    pending: null, drawing: false, focused: null,
    color: '#111111', fontSize: 16, penSize: 3,
  };
  const resultsEl = el('div', { class: 'results' });
  const prog = progressBar();
  const editorEl = el('div', { class: 'editor' });
  const picker = filePicker({ accept: '.pdf' }, state, () => { if (state.files.length) load(); });
  page.append(picker.root, editorEl, prog.root, resultsEl);

  /* ---------------- load & render pages ---------------- */
  async function load() {
    editorEl.innerHTML = '';
    resultsEl.innerHTML = '';
    state.pages = []; state.items = []; state.pending = null; state.drawing = false;
    prog.show();
    try {
      state.bytes = await readBytes(state.files[0]);
      const pdf = await openPdfJs(state.bytes);
      const pagesEl = el('div', { class: 'editor-pages' });
      editorEl.append(buildToolbar(), pagesEl);
      const maxW = Math.min(780, Math.max(320, page.clientWidth - 8));
      for (let i = 1; i <= pdf.numPages; i++) {
        prog(i / pdf.numPages, `Preparing page ${i} of ${pdf.numPages}`);
        const pg = await pdf.getPage(i);
        const vp1 = pg.getViewport({ scale: 1 });
        const cssScale = maxW / vp1.width;
        const cssW = Math.round(vp1.width * cssScale);
        const cssH = Math.round(vp1.height * cssScale);
        const canvas = await renderPageToCanvas(pg, cssScale * 2);
        canvas.className = 'pg-canvas';
        canvas.style.width = cssW + 'px';
        canvas.style.height = cssH + 'px';
        const ink = el('canvas', { class: 'pg-ink' });
        ink.width = cssW * 2; ink.height = cssH * 2;
        const overlay = el('div', { class: 'pg-overlay' });
        const wrap = el('div', { class: 'pg-wrap', style: `width:${cssW}px;height:${cssH}px` }, canvas, ink, overlay);
        pagesEl.append(el('div', { class: 'pg-outer' }, wrap, el('div', { class: 'pg-num' }, `Page ${i} of ${pdf.numPages}`)));
        const info = { wPt: vp1.width, hPt: vp1.height, cssScale, cssW, cssH, overlay, ink, inkCtx: ink.getContext('2d'), hasInk: false };
        state.pages.push(info);
        attachInk(info);
        attachPlacement(info, i - 1);
      }
      pdf.destroy();
    } catch (err) { showError(resultsEl, err); }
    prog.hide();
  }

  /* ---------------- toolbar ---------------- */
  let drawBtn;
  function buildToolbar() {
    const bar = el('div', { class: 'editor-toolbar' });
    const toolBtn = (label, title, fn) => {
      const b = el('button', { class: 'tb-btn', title }, label);
      b.addEventListener('click', fn);
      return b;
    };
    if (mode === 'sign') {
      bar.append(
        toolBtn('✍️ Signature', 'Create and place a signature', () => signatureModal(dataUrl => beginPlace({ type: 'image', dataUrl, w: 200 }))),
        toolBtn('📅 Date', 'Place today’s date', () => beginPlace({ type: 'text', text: new Date().toLocaleDateString(), fontSizePx: 15 })),
        toolBtn('🔤 Text', 'Place a text box (name, title…)', () => beginPlace({ type: 'text' })),
      );
    } else {
      const imgInput = el('input', { type: 'file', accept: 'image/*', style: 'display:none' });
      imgInput.addEventListener('change', () => {
        const f = imgInput.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => beginPlace({ type: 'image', dataUrl: r.result, w: 220 });
        r.readAsDataURL(f);
        imgInput.value = '';
      });
      bar.append(
        toolBtn('🔤 Text', 'Place a text box', () => beginPlace({ type: 'text' })),
        toolBtn('🖼️ Image', 'Insert an image', () => imgInput.click()),
        toolBtn('▭ Box', 'Place a rectangle', () => beginPlace({ type: 'rect', w: 160, h: 90 })),
        toolBtn('◯ Circle', 'Place an ellipse', () => beginPlace({ type: 'ellipse', w: 120, h: 120 })),
        toolBtn('🖍️ Highlight', 'Place a highlight box', () => beginPlace({ type: 'highlight', w: 180, h: 26 })),
        toolBtn('✍️ Signature', 'Create and place a signature', () => signatureModal(dataUrl => beginPlace({ type: 'image', dataUrl, w: 200 }))),
        imgInput,
      );
    }
    drawBtn = toolBtn('✏️ Draw', 'Freehand pen — click to toggle', () => setDrawing(!state.drawing));
    bar.append(drawBtn, el('span', { class: 'tb-sep' }));

    const colorIn = el('input', { type: 'color', class: 'input', value: state.color });
    colorIn.addEventListener('input', () => {
      state.color = colorIn.value;
      if (state.focused) {
        if (state.focused.type === 'text') state.focused.bodyEl.style.color = state.color;
        else if (state.focused.type === 'rect' || state.focused.type === 'ellipse') state.focused.el.style.color = state.color;
      }
    });
    const sizeIn = el('input', { type: 'number', class: 'input', value: state.fontSize, min: 8, max: 96 });
    sizeIn.addEventListener('input', () => {
      state.fontSize = Math.max(8, Math.min(96, +sizeIn.value || 16));
      if (state.focused && state.focused.type === 'text') state.focused.bodyEl.style.fontSize = state.fontSize + 'px';
    });
    const penIn = el('input', { type: 'number', class: 'input', value: state.penSize, min: 1, max: 20 });
    penIn.addEventListener('input', () => { state.penSize = Math.max(1, Math.min(20, +penIn.value || 3)); });
    bar.append(
      el('span', { class: 'tb-field' }, 'Color', colorIn),
      el('span', { class: 'tb-field' }, 'Text size', sizeIn),
      el('span', { class: 'tb-field' }, 'Pen', penIn),
      el('span', { class: 'tb-spacer' }));

    const saveBtn = el('button', { class: 'btn btn-primary' }, mode === 'sign' ? 'Sign & Download' : 'Save & Download');
    saveBtn.addEventListener('click', save);
    bar.append(saveBtn);
    return bar;
  }

  function beginPlace(spec) {
    setDrawing(false);
    state.pending = spec;
    editorEl.classList.add('placing');
  }
  function setDrawing(on) {
    state.drawing = on;
    state.pending = null;
    editorEl.classList.remove('placing');
    editorEl.classList.toggle('drawing', on);
    if (drawBtn) drawBtn.classList.toggle('active', on);
  }
  function setFocus(item) {
    if (state.focused && state.focused.el) state.focused.el.classList.remove('focus');
    state.focused = item;
    if (item && item.el) item.el.classList.add('focus');
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { state.pending = null; editorEl.classList.remove('placing'); setDrawing(false); }
  });

  /* ---------------- placement & items ---------------- */
  function attachPlacement(info, pageIndex) {
    info.overlay.addEventListener('pointerdown', e => {
      if (state.pending) {
        e.preventDefault();
        const r = info.overlay.getBoundingClientRect();
        const x = e.clientX - r.left, y = e.clientY - r.top;
        const item = createItem(info, pageIndex, x, y, state.pending);
        state.pending = null;
        editorEl.classList.remove('placing');
        setFocus(item);
        if (item.type === 'text') setTimeout(() => { item.bodyEl.focus(); document.execCommand('selectAll', false, null); }, 0);
        return;
      }
      if (e.target === info.overlay) setFocus(null);
    });
  }

  function createItem(info, pageIndex, x, y, spec) {
    const item = { pageIndex, type: spec.type };
    const root = el('div', { class: 'item it-' + spec.type });
    let body;
    if (spec.type === 'text') {
      body = el('div', { class: 'it-text', contenteditable: 'true' }, spec.text || 'Text');
      body.style.fontSize = (spec.fontSizePx || state.fontSize) + 'px';
      body.style.color = state.color;
      root.style.minWidth = '40px';
    } else if (spec.type === 'image') {
      body = el('img', { class: 'it-img', src: spec.dataUrl, draggable: 'false' });
      item.dataUrl = spec.dataUrl;
      root.style.width = (spec.w || 220) + 'px';
    } else {
      body = el('div', { class: 'it-shape' });
      root.style.width = (spec.w || 160) + 'px';
      root.style.height = (spec.h || 90) + 'px';
      root.style.color = state.color;
    }
    // center the item on the click point, clamped inside the page
    const w = spec.w || 120, h = spec.h || 30;
    root.style.left = Math.max(0, Math.min(info.cssW - w, x - w / 2)) + 'px';
    root.style.top = Math.max(0, Math.min(info.cssH - h, y - h / 2)) + 'px';

    const drag = el('div', { class: 'it-drag', title: 'Move' }, '⠿');
    const del = el('button', { class: 'it-del', title: 'Delete' }, '✕');
    const resize = el('div', { class: 'it-resize', title: 'Resize' });
    del.addEventListener('click', e => {
      e.stopPropagation();
      root.remove();
      state.items = state.items.filter(i => i !== item);
      if (state.focused === item) setFocus(null);
    });
    root.append(body, drag, del, resize);
    root.addEventListener('pointerdown', () => setFocus(item));
    info.overlay.append(root);
    item.el = root; item.bodyEl = body;

    const dragTargets = spec.type === 'text' ? [drag] : [drag, body, root];
    makeDraggable(root, dragTargets, info);
    makeResizable(root, resize, info, spec.type);
    state.items.push(item);
    return item;
  }

  function makeDraggable(root, targets, info) {
    let start = null;
    const down = e => {
      if (e.target.closest('.it-del') || e.target.closest('.it-resize')) return;
      if (e.target.classList && e.target.classList.contains('it-text')) return; // typing, not dragging
      e.preventDefault();
      start = { x: e.clientX, y: e.clientY, left: root.offsetLeft, top: root.offsetTop };
      root.setPointerCapture && root.setPointerCapture(e.pointerId);
    };
    for (const t of targets) t.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', e => {
      if (!start) return;
      const nx = start.left + e.clientX - start.x;
      const ny = start.top + e.clientY - start.y;
      root.style.left = Math.max(-10, Math.min(info.cssW - 20, nx)) + 'px';
      root.style.top = Math.max(-10, Math.min(info.cssH - 20, ny)) + 'px';
    });
    root.addEventListener('pointerup', () => { start = null; });
    root.addEventListener('pointercancel', () => { start = null; });
  }

  function makeResizable(root, handle, info, type) {
    let start = null;
    handle.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      start = { x: e.clientX, y: e.clientY, w: root.offsetWidth, h: root.offsetHeight };
      handle.setPointerCapture && handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', e => {
      if (!start) return;
      const nw = Math.max(24, start.w + e.clientX - start.x);
      root.style.width = Math.min(info.cssW, nw) + 'px';
      if (type === 'rect' || type === 'ellipse' || type === 'highlight') {
        const nh = Math.max(16, start.h + e.clientY - start.y);
        root.style.height = Math.min(info.cssH, nh) + 'px';
      }
    });
    handle.addEventListener('pointerup', () => { start = null; });
    handle.addEventListener('pointercancel', () => { start = null; });
  }

  /* ---------------- freehand ink ---------------- */
  function attachInk(info) {
    const ctx = info.inkCtx;
    let stroking = false;
    const pos = e => {
      const r = info.ink.getBoundingClientRect();
      return [(e.clientX - r.left) * (info.ink.width / r.width), (e.clientY - r.top) * (info.ink.height / r.height)];
    };
    info.ink.addEventListener('pointerdown', e => {
      if (!state.drawing) return;
      e.preventDefault();
      stroking = true;
      info.ink.setPointerCapture && info.ink.setPointerCapture(e.pointerId);
      ctx.strokeStyle = state.color;
      ctx.lineWidth = state.penSize * 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(...pos(e));
    });
    info.ink.addEventListener('pointermove', e => {
      if (!stroking) return;
      ctx.lineTo(...pos(e));
      ctx.stroke();
      info.hasInk = true;
    });
    const end = () => { stroking = false; };
    info.ink.addEventListener('pointerup', end);
    info.ink.addEventListener('pointercancel', end);
  }

  /* ---------------- save ---------------- */
  async function save() {
    if (!state.items.length && !state.pages.some(p => p.hasInk)) {
      return showError(resultsEl, new Error('Nothing to save yet — add a signature, text or drawing first.'));
    }
    prog.show(); prog.set(0.1, 'Building PDF…');
    try {
      const doc = await PDFLib.PDFDocument.load(state.bytes);
      const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
      const pages = doc.getPages();
      const embedCache = new Map();

      for (let n = 0; n < state.items.length; n++) {
        prog(0.1 + 0.6 * (n / state.items.length), 'Placing annotations…');
        const item = state.items[n];
        const info = state.pages[item.pageIndex];
        const pg = pages[item.pageIndex];
        if (!info || !pg) continue;
        const s = info.cssScale; // css px per PDF point
        const left = item.el.offsetLeft / s;
        const top = item.el.offsetTop / s;
        const w = item.el.offsetWidth / s;
        const h = item.el.offsetHeight / s;
        const yBottom = info.hPt - top - h;

        if (item.type === 'text') {
          const sizePt = (parseFloat(item.bodyEl.style.fontSize) || 16) / s;
          const color = cssColorToRgb01(item.bodyEl.style.color || '#111111');
          const lines = item.bodyEl.innerText.replace(/\u00A0/g, ' ').split('\n');
          let baseline = info.hPt - top - sizePt * 0.95;
          for (const line of lines) {
            const safe = winAnsiSafe(line);
            if (safe.trim()) pg.drawText(safe, { x: left, y: baseline, size: sizePt, font, color });
            baseline -= sizePt * 1.25;
          }
        } else if (item.type === 'image') {
          let img = embedCache.get(item.dataUrl);
          if (!img) {
            const bytes = dataUrlToBytes(item.dataUrl);
            img = item.dataUrl.startsWith('data:image/png') ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
            embedCache.set(item.dataUrl, img);
          }
          pg.drawImage(img, { x: left, y: yBottom, width: w, height: h });
        } else if (item.type === 'rect') {
          pg.drawRectangle({ x: left, y: yBottom, width: w, height: h, borderColor: cssColorToRgb01(item.el.style.color), borderWidth: 2.5 / s });
        } else if (item.type === 'ellipse') {
          pg.drawEllipse({ x: left + w / 2, y: yBottom + h / 2, xScale: w / 2, yScale: h / 2, borderColor: cssColorToRgb01(item.el.style.color), borderWidth: 2.5 / s });
        } else if (item.type === 'highlight') {
          pg.drawRectangle({ x: left, y: yBottom, width: w, height: h, color: PDFLib.rgb(0.99, 0.88, 0.28), opacity: 0.45 });
        }
      }

      prog(0.75, 'Merging drawings…');
      for (let i = 0; i < state.pages.length; i++) {
        const info = state.pages[i];
        if (!info.hasInk) continue;
        const png = await doc.embedPng(await blobBytes(await canvasToBlob(info.ink, 'image/png')));
        pages[i].drawImage(png, { x: 0, y: 0, width: info.wPt, height: info.hPt });
      }

      prog(0.9, 'Saving…');
      const name = `${baseName(state.files[0].name)}-${mode === 'sign' ? 'signed' : 'edited'}.pdf`;
      showResults(resultsEl, [{ name, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }]);
    } catch (err) {
      console.error(err);
      showError(resultsEl, err);
    }
    prog.hide();
  }
}

/* ---------------- signature modal (draw / type / upload) ---------------- */
function signatureModal(onUse) {
  let result = null;
  const back = el('div', { class: 'modal-back' });
  const close = () => back.remove();
  back.addEventListener('click', e => { if (e.target === back) close(); });

  /* draw tab */
  const drawCanvas = el('canvas', { class: 'sig-canvas' });
  drawCanvas.width = 960; drawCanvas.height = 320;
  const dctx = drawCanvas.getContext('2d');
  let penColor = '#111111';
  let drew = false;
  {
    let down = false;
    const pos = e => {
      const r = drawCanvas.getBoundingClientRect();
      return [(e.clientX - r.left) * (drawCanvas.width / r.width), (e.clientY - r.top) * (drawCanvas.height / r.height)];
    };
    drawCanvas.addEventListener('pointerdown', e => {
      e.preventDefault();
      down = true; drew = true;
      drawCanvas.setPointerCapture && drawCanvas.setPointerCapture(e.pointerId);
      dctx.strokeStyle = penColor; dctx.lineWidth = 5; dctx.lineCap = 'round'; dctx.lineJoin = 'round';
      dctx.beginPath(); dctx.moveTo(...pos(e));
    });
    drawCanvas.addEventListener('pointermove', e => { if (down) { dctx.lineTo(...pos(e)); dctx.stroke(); } });
    drawCanvas.addEventListener('pointerup', () => { down = false; });
    drawCanvas.addEventListener('pointercancel', () => { down = false; });
  }
  const clearBtn = el('button', { class: 'btn btn-outline btn-sm' }, 'Clear');
  clearBtn.addEventListener('click', () => { dctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height); drew = false; });
  const colorSel = selectInput([['#111111', 'Black ink'], ['#1d4ed8', 'Blue ink']], '#111111');
  colorSel.addEventListener('change', () => { penColor = colorSel.value; });
  const drawTab = el('div', {}, drawCanvas, el('div', { class: 'sig-row' }, clearBtn, colorSel,
    el('span', { class: 'muted', style: 'font-size:12.5px' }, 'Sign with your mouse, finger or stylus')));

  /* type tab */
  const typeIn = el('input', { class: 'input grow', type: 'text', placeholder: 'Type your name' });
  const fontSel = selectInput([["'Dancing Script', cursive", 'Dancing Script'], ["'Caveat', cursive", 'Caveat'], ['cursive', 'Simple cursive']], "'Dancing Script', cursive");
  const typePreview = el('div', { class: 'sig-type-preview' }, ' ');
  const refreshPreview = () => {
    typePreview.textContent = typeIn.value || ' ';
    typePreview.style.fontFamily = fontSel.value;
  };
  typeIn.addEventListener('input', refreshPreview);
  fontSel.addEventListener('change', refreshPreview);
  refreshPreview();
  const typeTab = el('div', { class: 'hidden' }, el('div', { class: 'sig-row' }, typeIn, fontSel), typePreview);

  /* upload tab */
  const upInput = el('input', { class: 'input', type: 'file', accept: 'image/*' });
  const upPreview = el('img', { class: 'sig-upload-preview hidden' });
  let upDataUrl = null;
  upInput.addEventListener('change', () => {
    const f = upInput.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { upDataUrl = r.result; upPreview.src = upDataUrl; upPreview.classList.remove('hidden'); };
    r.readAsDataURL(f);
  });
  const upTab = el('div', { class: 'hidden' }, upInput, upPreview,
    el('p', { class: 'muted', style: 'font-size:12.5px;margin-top:8px' }, 'Tip: a photo of your signature on white paper works well — PNGs with transparency look best.'));

  /* tabs */
  const tabs = [['Draw', drawTab], ['Type', typeTab], ['Upload', upTab]];
  const tabBar = el('div', { class: 'tabs' });
  let activeTab = 0;
  tabs.forEach(([label], i) => {
    const b = el('button', { class: 'tab-btn' + (i === 0 ? ' active' : '') }, label);
    b.addEventListener('click', () => {
      activeTab = i;
      tabBar.querySelectorAll('.tab-btn').forEach((x, k) => x.classList.toggle('active', k === i));
      tabs.forEach(([, elx], k) => elx.classList.toggle('hidden', k !== i));
    });
    tabBar.append(b);
  });

  const useBtn = el('button', { class: 'btn btn-primary' }, 'Use signature');
  const cancelBtn = el('button', { class: 'btn btn-outline' }, 'Cancel');
  cancelBtn.addEventListener('click', close);
  useBtn.addEventListener('click', async () => {
    try {
      if (activeTab === 0) {
        if (!drew) throw new Error('Draw your signature first.');
        result = trimCanvas(drawCanvas).toDataURL('image/png');
      } else if (activeTab === 1) {
        const name = typeIn.value.trim();
        if (!name) throw new Error('Type your name first.');
        result = await typedSignatureDataUrl(name, fontSel.value);
      } else {
        if (!upDataUrl) throw new Error('Choose an image first.');
        result = upDataUrl;
      }
      close();
      onUse(result);
    } catch (err) { alert(err.message || err); }
  });

  back.append(el('div', { class: 'modal' },
    el('h3', {}, 'Create your signature'),
    tabBar, drawTab, typeTab, upTab,
    el('p', { class: 'muted', style: 'font-size:12.5px;margin-top:12px' }, 'After clicking "Use signature", click on the page where you want to place it. Drag to reposition, use the round handle to resize.'),
    el('div', { class: 'modal-actions' }, cancelBtn, useBtn)));
  document.body.append(back);
}

function trimCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let minX = width, minY = height, maxX = 0, maxY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) return canvas;
  const pad = 8;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(width, maxX + pad); maxY = Math.min(height, maxY + pad);
  const out = document.createElement('canvas');
  out.width = maxX - minX; out.height = maxY - minY;
  out.getContext('2d').drawImage(canvas, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

async function typedSignatureDataUrl(name, fontFamily) {
  try { await document.fonts.load(`600 96px ${fontFamily}`); } catch (_) { /* fall back to whatever is available */ }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = `600 96px ${fontFamily}`;
  const w = Math.ceil(ctx.measureText(name).width) + 48;
  canvas.width = Math.max(200, w); canvas.height = 160;
  const ctx2 = canvas.getContext('2d');
  ctx2.font = `600 96px ${fontFamily}`;
  ctx2.fillStyle = '#111111';
  ctx2.textBaseline = 'middle';
  ctx2.fillText(name, 24, 84);
  return canvas.toDataURL('image/png');
}
