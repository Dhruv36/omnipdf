/* OmniPDF — extended toolset: alternate & mix, split in half, split by bookmarks,
 * n-up, resize, flip, repair, remove annotations, header & footer, bates numbering,
 * fill forms, redact, compare, scan to PDF, PDF to Excel. */
'use strict';

function sanitizeName(s, fallback) {
  const clean = String(s || '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60);
  return clean || fallback;
}

/* ================= Alternate & Mix ================= */
registerTool({
  id: 'alternate-mix', cat: 'organize', icon: '🔀', name: 'Alternate & Mix',
  desc: 'Interleave pages from two or more PDFs — perfect for combining front and back scans.',
  accept: '.pdf', multiple: true, action: 'Mix PDFs',
  options(root, state) {
    state.reverseSecond = checkRow('Reverse the second file’s page order (backs scanned last-to-first)', false);
    root.append(state.reverseSecond.root);
  },
  async run(files, state, prog) {
    if (files.length < 2) throw new Error('Add at least two PDFs to mix (use ↑ ↓ to set their order).');
    const out = await PDFLib.PDFDocument.create();
    const copied = [];
    for (let i = 0; i < files.length; i++) {
      prog(i / (files.length + 1), `Reading ${files[i].name}`);
      const doc = await loadPdfDoc(files[i]);
      const idx = doc.getPageIndices();
      if (i === 1 && state.reverseSecond.input.checked) idx.reverse();
      copied.push(await out.copyPages(doc, idx));
    }
    const maxLen = Math.max(...copied.map(c => c.length));
    for (let p = 0; p < maxLen; p++) for (const c of copied) if (c[p]) out.addPage(c[p]);
    prog(1, 'Saving…');
    return [{ name: 'mixed.pdf', blob: new Blob([await out.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Split in half ================= */
registerTool({
  id: 'split-half', cat: 'organize', icon: '🪓', name: 'Split in Half',
  desc: 'Cut every page into two — great for two-up scans of books and booklets.',
  accept: '.pdf', action: 'Split pages',
  options(root, state) {
    state.dir = radioGroup('sh-dir', [
      ['v', 'Vertically', 'Left half, then right half'],
      ['h', 'Horizontally', 'Top half, then bottom half'],
    ], 'v');
    root.append(state.dir.root);
  },
  async run(files, state, prog) {
    const src = await loadPdfDoc(files[0]);
    const out = await PDFLib.PDFDocument.create();
    const n = src.getPageCount();
    for (let i = 0; i < n; i++) {
      prog(i / n, `Splitting page ${i + 1} of ${n}`);
      const page = src.getPage(i);
      const w = page.getWidth(), h = page.getHeight();
      const boxes = state.dir.value === 'v'
        ? [{ left: 0, bottom: 0, right: w / 2, top: h }, { left: w / 2, bottom: 0, right: w, top: h }]
        : [{ left: 0, bottom: h / 2, right: w, top: h }, { left: 0, bottom: 0, right: w, top: h / 2 }];
      for (const box of boxes) {
        const emb = await out.embedPage(page, box, [1, 0, 0, 1, -box.left, -box.bottom]);
        out.addPage([box.right - box.left, box.top - box.bottom]).drawPage(emb, { x: 0, y: 0 });
      }
    }
    return [{ name: `${baseName(files[0].name)}-split.pdf`, blob: new Blob([await out.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Split by bookmarks ================= */
registerTool({
  id: 'split-bookmarks', cat: 'organize', icon: '🔖', name: 'Split by Bookmarks',
  desc: 'Split a PDF into one file per top-level bookmark (chapter).',
  accept: '.pdf', action: 'Split by bookmarks',
  async run(files, state, prog) {
    const bytes = await readBytes(files[0]);
    const pdf = await openPdfJs(bytes);
    const outline = await pdf.getOutline();
    if (!outline || !outline.length) {
      pdf.destroy();
      throw new Error('This PDF has no bookmarks. Try "Split PDF" with custom page ranges instead.');
    }
    prog(0.1, 'Resolving bookmarks…');
    const marks = [];
    for (const item of outline) {
      try {
        let dest = item.dest;
        if (typeof dest === 'string') dest = await pdf.getDestination(dest);
        if (!dest || !dest[0]) continue;
        marks.push({ title: item.title || '', start: await pdf.getPageIndex(dest[0]) });
      } catch (_) { /* skip unresolvable bookmark */ }
    }
    const total = pdf.numPages;
    pdf.destroy();
    if (!marks.length) throw new Error('The bookmarks in this PDF don’t point to pages that can be resolved.');
    marks.sort((a, b) => a.start - b.start);
    const parts = [];
    for (let i = 0; i < marks.length; i++) {
      if (i > 0 && marks[i].start === marks[i - 1].start) continue; // duplicate target
      parts.push(marks[i]);
    }
    if (parts[0].start > 0) parts.unshift({ title: 'front-matter', start: 0 });

    const src = await loadPdfDoc(bytes);
    const outputs = [];
    for (let i = 0; i < parts.length; i++) {
      prog(0.1 + 0.9 * (i / parts.length), `Creating part ${i + 1} of ${parts.length}`);
      const end = i + 1 < parts.length ? parts[i + 1].start - 1 : total - 1;
      const doc = await PDFLib.PDFDocument.create();
      (await doc.copyPages(src, rangeIdx(parts[i].start + 1, end + 1))).forEach(p => doc.addPage(p));
      const label = sanitizeName(parts[i].title, `part-${i + 1}`);
      outputs.push({ name: `${String(i + 1).padStart(2, '0')}-${label}.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) });
    }
    return outputs;
  },
});

/* ================= N-up ================= */
registerTool({
  id: 'n-up', cat: 'organize', icon: '🀄', name: 'N-up',
  desc: 'Place 2 or 4 pages on each sheet — save paper when printing.',
  accept: '.pdf', action: 'Combine pages',
  options(root, state) {
    state.n = selectInput([['2', '2 pages per sheet'], ['4', '4 pages per sheet']], '2');
    root.append(optRow('Layout', state.n));
  },
  async run(files, state, prog) {
    const src = await loadPdfDoc(files[0]);
    const out = await PDFLib.PDFDocument.create();
    const count = src.getPageCount();
    const per = parseInt(state.n.value, 10);
    const first = src.getPage(0);
    const W = first.getWidth(), H = first.getHeight();
    const sheetW = per === 2 ? H : W, sheetH = per === 2 ? W : H; // 2-up rotates to landscape
    const cols = 2, rows = per === 2 ? 1 : 2;
    const gut = 12;
    const cw = (sheetW - gut * (cols + 1)) / cols;
    const ch = (sheetH - gut * (rows + 1)) / rows;
    for (let i = 0; i < count; i += per) {
      prog(i / count, `Building sheet ${Math.floor(i / per) + 1}`);
      const sheet = out.addPage([sheetW, sheetH]);
      for (let k = 0; k < per && i + k < count; k++) {
        const emb = await out.embedPage(src.getPage(i + k));
        const col = k % cols, row = Math.floor(k / cols);
        const s = Math.min(cw / emb.width, ch / emb.height);
        const x = gut + col * (cw + gut) + (cw - emb.width * s) / 2;
        const y = sheetH - gut - (row + 1) * ch - row * gut + (ch - emb.height * s) / 2;
        sheet.drawPage(emb, { x, y, xScale: s, yScale: s });
      }
    }
    return [{ name: `${baseName(files[0].name)}-${per}up.pdf`, blob: new Blob([await out.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Resize ================= */
registerTool({
  id: 'resize', cat: 'organize', icon: '📐', name: 'Resize PDF',
  desc: 'Scale every page to a standard paper size (A4, Letter, A3, A5, Legal).',
  accept: '.pdf', action: 'Resize PDF',
  options(root, state) {
    state.size = selectInput([['a4', 'A4'], ['letter', 'Letter'], ['a5', 'A5'], ['a3', 'A3'], ['legal', 'Legal']], 'a4');
    state.orient = selectInput([['auto', 'Auto (match each page)'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], 'auto');
    root.append(optRow('Target size', state.size), optRow('Orientation', state.orient));
  },
  async run(files, state, prog) {
    const DIMS = { a4: [595.28, 841.89], letter: [612, 792], a5: [419.53, 595.28], a3: [841.89, 1190.55], legal: [612, 1008] };
    const src = await loadPdfDoc(files[0]);
    const out = await PDFLib.PDFDocument.create();
    const n = src.getPageCount();
    for (let i = 0; i < n; i++) {
      prog(i / n, `Resizing page ${i + 1} of ${n}`);
      const emb = await out.embedPage(src.getPage(i));
      let [pw, ph] = DIMS[state.size.value];
      const landscape = state.orient.value === 'landscape' || (state.orient.value === 'auto' && emb.width > emb.height);
      if (landscape) [pw, ph] = [ph, pw];
      const s = Math.min(pw / emb.width, ph / emb.height);
      out.addPage([pw, ph]).drawPage(emb, {
        x: (pw - emb.width * s) / 2, y: (ph - emb.height * s) / 2, xScale: s, yScale: s,
      });
    }
    return [{ name: `${baseName(files[0].name)}-${state.size.value}.pdf`, blob: new Blob([await out.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Flip ================= */
registerTool({
  id: 'flip', cat: 'organize', icon: '🪞', name: 'Flip PDF',
  desc: 'Mirror every page horizontally or vertically.',
  accept: '.pdf', action: 'Flip PDF',
  options(root, state) {
    state.dir = radioGroup('flip-dir', [
      ['h', 'Horizontal', 'Mirror left ↔ right'],
      ['v', 'Vertical', 'Mirror top ↕ bottom'],
    ], 'h');
    root.append(state.dir.root);
  },
  async run(files, state, prog) {
    const src = await loadPdfDoc(files[0]);
    const out = await PDFLib.PDFDocument.create();
    const n = src.getPageCount();
    for (let i = 0; i < n; i++) {
      prog(i / n, `Flipping page ${i + 1} of ${n}`);
      const emb = await out.embedPage(src.getPage(i));
      const page = out.addPage([emb.width, emb.height]);
      if (state.dir.value === 'h') page.drawPage(emb, { x: emb.width, y: 0, xScale: -1, yScale: 1 });
      else page.drawPage(emb, { x: 0, y: emb.height, xScale: 1, yScale: -1 });
    }
    return [{ name: `${baseName(files[0].name)}-flipped.pdf`, blob: new Blob([await out.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Repair ================= */
registerTool({
  id: 'repair', cat: 'optimize', icon: '🩹', name: 'Repair PDF',
  desc: 'Try to recover a corrupted PDF by rewriting its structure — with a page-render fallback.',
  accept: '.pdf', action: 'Repair PDF',
  async run(files, state, prog) {
    const bytes = await readBytes(files[0]);
    const base = baseName(files[0].name);
    prog(0.2, 'Rewriting document structure…');
    try {
      const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false });
      const saved = await doc.save();
      await PDFLib.PDFDocument.load(saved); // confirm the result is valid
      return {
        outputs: [{ name: `${base}-repaired.pdf`, blob: new Blob([saved], { type: 'application/pdf' }) }],
        note: 'The document structure was parsed and rewritten. Text and images are preserved.',
      };
    } catch (_) {
      prog(0.3, 'Structure rewrite failed — rebuilding from rendered pages…');
      try {
        const blob = await rasterRebuild(bytes, { scale: 2, quality: 0.85 }, prog, 'Rebuilding');
        return {
          outputs: [{ name: `${base}-repaired.pdf`, blob }],
          note: 'The file was too damaged to rewrite directly, so readable pages were re-rendered into a fresh PDF (text is no longer selectable).',
        };
      } catch (_) {
        throw new Error('This file could not be repaired — it may be too damaged, or it may not be a PDF.');
      }
    }
  },
});

/* ================= Remove annotations ================= */
registerTool({
  id: 'remove-annotations', cat: 'optimize', icon: '🧽', name: 'Remove Annotations',
  desc: 'Strip comments, highlights, links and form widgets from every page.',
  accept: '.pdf', action: 'Remove annotations',
  async run(files, state, prog) {
    const doc = await loadPdfDoc(files[0]);
    let count = 0;
    doc.getPages().forEach((page, i) => {
      prog(i / doc.getPageCount(), `Cleaning page ${i + 1}`);
      const annots = page.node.Annots && page.node.Annots();
      if (annots) count += annots.size();
      page.node.delete(PDFLib.PDFName.of('Annots'));
    });
    return {
      outputs: [{ name: `${baseName(files[0].name)}-clean.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }],
      note: count ? `${count} annotation${count === 1 ? '' : 's'} removed (comments, highlights, links and form widgets).` : 'No annotations were found — the file was re-saved unchanged.',
    };
  },
});

/* ================= Header & Footer ================= */
registerTool({
  id: 'header-footer', cat: 'edit', icon: '📰', name: 'Header & Footer',
  desc: 'Add header and footer text — supports {page}, {total} and {date} placeholders.',
  accept: '.pdf', action: 'Add header & footer',
  options(root, state) {
    state.headText = textInput('Header text — e.g. Annual Report {date}');
    state.headAlign = selectInput([['c', 'Center'], ['l', 'Left'], ['r', 'Right']], 'c');
    state.footText = textInput('Footer text — e.g. Page {page} of {total}');
    state.footAlign = selectInput([['c', 'Center'], ['l', 'Left'], ['r', 'Right']], 'c');
    state.size = numInput(10, 6, 24);
    root.append(optRow('Header', state.headText), optRow('Header align', state.headAlign),
      optRow('Footer', state.footText), optRow('Footer align', state.footAlign), optRow('Font size', state.size));
  },
  async run(files, state, prog) {
    const head = state.headText.value.trim(), foot = state.footText.value.trim();
    if (!head && !foot) throw new Error('Enter header text, footer text, or both.');
    const doc = await loadPdfDoc(files[0]);
    const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    const size = +state.size.value || 10;
    const margin = 28;
    const pages = doc.getPages();
    const date = new Date().toLocaleDateString();
    const render = (tpl, i) => winAnsiSafe(tpl.replace(/\{page\}/g, i + 1).replace(/\{total\}/g, pages.length).replace(/\{date\}/g, date));
    const xFor = (align, w, tw) => align === 'c' ? (w - tw) / 2 : align === 'r' ? w - margin - tw : margin;
    pages.forEach((p, i) => {
      prog(i / pages.length, `Stamping page ${i + 1}`);
      const w = p.getWidth(), h = p.getHeight();
      const color = PDFLib.rgb(0.25, 0.25, 0.25);
      if (head) {
        const t = render(head, i);
        p.drawText(t, { x: xFor(state.headAlign.value, w, font.widthOfTextAtSize(t, size)), y: h - margin - size * 0.7, size, font, color });
      }
      if (foot) {
        const t = render(foot, i);
        p.drawText(t, { x: xFor(state.footAlign.value, w, font.widthOfTextAtSize(t, size)), y: margin, size, font, color });
      }
    });
    return [{ name: `${baseName(files[0].name)}-headers.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Bates numbering ================= */
registerTool({
  id: 'bates', cat: 'edit', icon: '🧾', name: 'Bates Numbering',
  desc: 'Stamp sequential legal-style numbers across one or many documents.',
  accept: '.pdf', multiple: true, action: 'Apply Bates numbers',
  options(root, state) {
    state.prefix = textInput('e.g. CASE-2026-');
    state.start = numInput(1, 0, 999999999);
    state.digits = numInput(6, 1, 12);
    state.pos = selectInput([['br', 'Bottom right'], ['bl', 'Bottom left'], ['bc', 'Bottom center'], ['tr', 'Top right'], ['tl', 'Top left']], 'br');
    state.size = numInput(10, 6, 24);
    root.append(optRow('Prefix', state.prefix), optRow('Start number', state.start),
      optRow('Digits (zero-padded)', state.digits), optRow('Position', state.pos), optRow('Font size', state.size));
  },
  async run(files, state, prog) {
    let counter = parseInt(state.start.value, 10) || 1;
    const firstNum = counter;
    const digits = Math.max(1, parseInt(state.digits.value, 10) || 6);
    const prefix = winAnsiSafe(state.prefix.value || '');
    const size = +state.size.value || 10;
    const margin = 24;
    const outputs = [];
    for (let f = 0; f < files.length; f++) {
      prog(f / files.length, `Stamping ${files[f].name}`);
      const doc = await loadPdfDoc(files[f]);
      const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
      for (const p of doc.getPages()) {
        const label = prefix + String(counter).padStart(digits, '0');
        counter++;
        const w = p.getWidth(), h = p.getHeight();
        const tw = font.widthOfTextAtSize(label, size);
        const pos = state.pos.value;
        const x = pos.endsWith('c') ? (w - tw) / 2 : pos.endsWith('r') ? w - margin - tw : margin;
        const y = pos.startsWith('b') ? margin : h - margin - size * 0.7;
        p.drawText(label, { x, y, size, font, color: PDFLib.rgb(0.1, 0.1, 0.1) });
      }
      outputs.push({ name: `${baseName(files[f].name)}-bates.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) });
    }
    return { outputs, note: `Stamped ${prefix}${String(firstNum).padStart(digits, '0')} through ${prefix}${String(counter - 1).padStart(digits, '0')}.` };
  },
});

/* ================= Fill PDF Forms ================= */
registerTool({
  id: 'fill-forms', cat: 'edit', icon: '🖊️', name: 'Fill PDF Forms',
  desc: 'Fill in a PDF’s interactive form fields and download the completed file.',
  mount(page) {
    const state = { files: [] };
    const stage = el('div');
    const resultsEl = el('div', { class: 'results' });
    const prog = progressBar();
    const picker = filePicker({ accept: '.pdf' }, state, () => { if (state.files.length) build(); });
    page.append(picker.root, stage, prog.root, resultsEl);

    async function build() {
      stage.innerHTML = '';
      resultsEl.innerHTML = '';
      prog.show(); prog.set(0.3, 'Reading form fields…');
      try {
        const doc = await loadPdfDoc(state.files[0]);
        const form = doc.getForm();
        const fields = form.getFields();
        const editable = [];
        const card = el('div', { class: 'card options' });
        for (const f of fields) {
          const name = f.getName();
          if (f instanceof PDFLib.PDFTextField) {
            const input = el('input', { class: 'input grow', type: 'text', value: f.getText() || '' });
            card.append(optRow(name, input));
            editable.push(() => { try { f.setText(input.value); } catch (e) { return `${name}: ${e.message}`; } });
          } else if (f instanceof PDFLib.PDFCheckBox) {
            const c = checkRow(name, f.isChecked());
            card.append(c.root);
            editable.push(() => { try { c.input.checked ? f.check() : f.uncheck(); } catch (e) { return `${name}: ${e.message}`; } });
          } else if (f instanceof PDFLib.PDFRadioGroup) {
            const sel = selectInput([['', '— no selection —'], ...f.getOptions().map(o => [o, o])], f.getSelected() || '');
            card.append(optRow(name, sel));
            editable.push(() => { try { if (sel.value) f.select(sel.value); } catch (e) { return `${name}: ${e.message}`; } });
          } else if (f instanceof PDFLib.PDFDropdown || f instanceof PDFLib.PDFOptionList) {
            const cur = (f.getSelected() || [])[0] || '';
            const sel = selectInput([['', '— no selection —'], ...f.getOptions().map(o => [o, o])], cur);
            card.append(optRow(name, sel));
            editable.push(() => { try { if (sel.value) f.select(sel.value); } catch (e) { return `${name}: ${e.message}`; } });
          }
        }
        if (!editable.length) throw new Error('This PDF has no fillable form fields. Use "Edit PDF" to type on top of it instead.');
        const flat = checkRow('Flatten after filling (answers become permanent, fields are removed)', false);
        const saveBtn = el('button', { class: 'btn btn-primary btn-lg' }, 'Save filled PDF');
        stage.append(
          el('p', { class: 'muted', style: 'font-size:13.5px' }, `${editable.length} fillable field${editable.length === 1 ? '' : 's'} found:`),
          card, el('div', { class: 'card' }, flat.root),
          el('div', { class: 'run-row' }, saveBtn));
        saveBtn.addEventListener('click', async () => {
          prog.show(); prog.set(0.4, 'Filling form…');
          try {
            const problems = editable.map(fn => fn()).filter(Boolean);
            if (flat.input.checked) form.flatten();
            const blob = new Blob([await doc.save()], { type: 'application/pdf' });
            showResults(resultsEl, [{ name: `${baseName(state.files[0].name)}-filled.pdf`, blob }],
              problems.length ? 'Some fields could not be set: ' + problems.join(' · ') : null);
          } catch (err) { showError(resultsEl, err); }
          prog.hide();
        });
      } catch (err) { showError(resultsEl, err); }
      prog.hide();
    }
  },
});

/* ================= Redact ================= */
registerTool({
  id: 'redact', cat: 'security', icon: '⬛', name: 'Redact PDF',
  desc: 'Black out sensitive content permanently — the covered text is truly removed, not just hidden.',
  mount(page) {
    const state = { files: [], bytes: null, pdf: null, pages: [] };
    const stage = el('div');
    const resultsEl = el('div', { class: 'results' });
    const prog = progressBar();
    const picker = filePicker({ accept: '.pdf' }, state, () => { if (state.files.length) build(); });
    page.append(picker.root, stage, prog.root, resultsEl);

    async function build() {
      stage.innerHTML = '';
      resultsEl.innerHTML = '';
      state.pages = [];
      prog.show();
      try {
        state.bytes = await readBytes(state.files[0]);
        if (state.pdf) { try { state.pdf.destroy(); } catch (_) {} }
        state.pdf = await openPdfJs(state.bytes);
        const maxW = Math.min(720, Math.max(320, page.clientWidth - 8));
        const list = el('div', { class: 'editor-pages' });
        stage.append(
          el('p', { class: 'card', style: 'font-size:13.5px;color:var(--ink-soft)' },
            '🖱️ Drag on a page to draw a black redaction box. Click a box to remove it. When you save, pages are rebuilt as images so the covered content is permanently destroyed.'),
          list);
        for (let i = 1; i <= state.pdf.numPages; i++) {
          prog(i / state.pdf.numPages, `Rendering page ${i} of ${state.pdf.numPages}`);
          const pg = await state.pdf.getPage(i);
          const vp1 = pg.getViewport({ scale: 1 });
          const cssScale = maxW / vp1.width;
          const canvas = await renderPageToCanvas(pg, cssScale * 1.6);
          canvas.className = 'pg-canvas';
          canvas.style.width = Math.round(vp1.width * cssScale) + 'px';
          canvas.style.height = Math.round(vp1.height * cssScale) + 'px';
          const overlay = el('div', { class: 'rd-overlay' });
          const wrap = el('div', { class: 'pg-wrap', style: `width:${Math.round(vp1.width * cssScale)}px;height:${Math.round(vp1.height * cssScale)}px` }, canvas, overlay);
          list.append(el('div', { class: 'pg-outer' }, wrap, el('div', { class: 'pg-num' }, `Page ${i}`)));
          const info = { cssScale, boxes: [], overlay };
          state.pages.push(info);
          attachDrawBoxes(info);
        }
        const saveBtn = el('button', { class: 'btn btn-primary btn-lg' }, 'Apply redactions & Download');
        saveBtn.addEventListener('click', save);
        stage.append(el('div', { class: 'run-row' }, saveBtn));
      } catch (err) { showError(resultsEl, err); }
      prog.hide();
    }

    function attachDrawBoxes(info) {
      let start = null, boxEl = null;
      const pos = e => {
        const r = info.overlay.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top];
      };
      info.overlay.addEventListener('pointerdown', e => {
        if (e.target !== info.overlay) return;
        e.preventDefault();
        start = pos(e);
        boxEl = el('div', { class: 'rd-box' });
        info.overlay.append(boxEl);
        try { info.overlay.setPointerCapture(e.pointerId); } catch (_) {}
      });
      info.overlay.addEventListener('pointermove', e => {
        if (!start || !boxEl) return;
        const [x, y] = pos(e);
        const rect = {
          x: Math.min(start[0], x), y: Math.min(start[1], y),
          w: Math.abs(x - start[0]), h: Math.abs(y - start[1]),
        };
        Object.assign(boxEl.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.w + 'px', height: rect.h + 'px' });
        boxEl._rect = rect;
      });
      const finish = () => {
        if (!start || !boxEl) return;
        const rect = boxEl._rect;
        if (!rect || rect.w < 6 || rect.h < 6) { boxEl.remove(); }
        else {
          const committed = boxEl;
          info.boxes.push(rect);
          committed.title = 'Click to remove this redaction';
          committed.addEventListener('click', () => {
            info.boxes.splice(info.boxes.indexOf(rect), 1);
            committed.remove();
          });
        }
        start = null; boxEl = null;
      };
      info.overlay.addEventListener('pointerup', finish);
      info.overlay.addEventListener('pointercancel', finish);
    }

    async function save() {
      if (!state.pages.some(p => p.boxes.length)) {
        return showError(resultsEl, new Error('Draw at least one redaction box first.'));
      }
      prog.show();
      try {
        const out = await PDFLib.PDFDocument.create();
        for (let i = 0; i < state.pdf.numPages; i++) {
          prog(i / state.pdf.numPages, `Redacting page ${i + 1} of ${state.pdf.numPages}`);
          const pg = await state.pdf.getPage(i + 1);
          const vp1 = pg.getViewport({ scale: 1 });
          const canvas = await renderPageToCanvas(pg, 2);
          const info = state.pages[i];
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#000000';
          const f = 2 / info.cssScale; // css px -> render px
          for (const b of info.boxes) ctx.fillRect(b.x * f, b.y * f, b.w * f, b.h * f);
          const img = await out.embedJpg(await blobBytes(await canvasToBlob(canvas, 'image/jpeg', 0.85)));
          out.addPage([vp1.width, vp1.height]).drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
          canvas.width = 1; canvas.height = 1;
        }
        showResults(resultsEl, [{ name: `${baseName(state.files[0].name)}-redacted.pdf`, blob: new Blob([await out.save()], { type: 'application/pdf' }) }],
          'Pages were rebuilt as images with the redacted areas burned in — the underlying text is not recoverable. Text elsewhere is no longer selectable; run OCR if you need it back.');
      } catch (err) { showError(resultsEl, err); }
      prog.hide();
    }
  },
});

/* ================= Compare ================= */
registerTool({
  id: 'compare', cat: 'optimize', icon: '🆚', name: 'Compare PDFs',
  desc: 'View two PDFs side by side with visual difference highlighting on every page.',
  mount(page) {
    const stateA = { files: [] }, stateB = { files: [] };
    const stage = el('div');
    const resultsEl = el('div', { class: 'results' });
    const prog = progressBar();
    const goBtn = el('button', { class: 'btn btn-primary btn-lg' }, 'Compare');
    goBtn.disabled = true;
    const update = () => { goBtn.disabled = !(stateA.files.length && stateB.files.length); };
    const pickA = filePicker({ accept: '.pdf' }, stateA, update);
    const pickB = filePicker({ accept: '.pdf' }, stateB, update);
    page.append(
      el('div', { class: 'cmp-pickers' },
        el('div', {}, el('h3', { class: 'cmp-h' }, 'Original (A)'), pickA.root),
        el('div', {}, el('h3', { class: 'cmp-h' }, 'Modified (B)'), pickB.root)),
      el('div', { class: 'run-row' }, goBtn), prog.root, stage, resultsEl);

    goBtn.addEventListener('click', async () => {
      stage.innerHTML = '';
      resultsEl.innerHTML = '';
      goBtn.disabled = true;
      prog.show();
      let pa = null, pb = null;
      try {
        pa = await openPdfJs(await readBytes(stateA.files[0]));
        pb = await openPdfJs(await readBytes(stateB.files[0]));
        const n = Math.min(pa.numPages, pb.numPages, 40);
        if (pa.numPages !== pb.numPages) {
          stage.append(el('p', { class: 'card', style: 'color:#b45309;background:#fffbeb;border-color:#fde68a' },
            `⚠️ Page counts differ: A has ${pa.numPages}, B has ${pb.numPages}. Comparing the first ${n}.`));
        }
        const CW = 340;
        for (let i = 1; i <= n; i++) {
          prog(i / n, `Comparing page ${i} of ${n}`);
          const [ga, gb] = [await pa.getPage(i), await pb.getPage(i)];
          const va = ga.getViewport({ scale: 1 });
          const scale = CW / va.width;
          const ca = await renderPageToCanvas(ga, scale);
          const vb = gb.getViewport({ scale: 1 });
          const cb = await renderPageToCanvas(gb, CW / vb.width);
          const w = Math.min(ca.width, cb.width), h = Math.min(ca.height, cb.height);
          const diff = document.createElement('canvas');
          diff.width = w; diff.height = h;
          const dctx = diff.getContext('2d');
          dctx.drawImage(cb, 0, 0);
          const da = ca.getContext('2d').getImageData(0, 0, w, h).data;
          const db = cb.getContext('2d').getImageData(0, 0, w, h).data;
          dctx.fillStyle = 'rgba(255,0,80,0.5)';
          let changed = 0, total = 0;
          for (let y = 0; y < h; y += 2) {
            for (let x = 0; x < w; x += 2) {
              const k = (y * w + x) * 4;
              total++;
              if (Math.abs(da[k] - db[k]) + Math.abs(da[k + 1] - db[k + 1]) + Math.abs(da[k + 2] - db[k + 2]) > 90) {
                changed++;
                dctx.fillRect(x - 1, y - 1, 3, 3);
              }
            }
          }
          const pct = total ? (changed / total * 100) : 0;
          const cell = (canvas, label) => el('div', { class: 'cmp-cell' }, canvas, el('div', { class: 'cmp-label' }, label));
          stage.append(el('div', { class: 'card' },
            el('h3', { style: 'font-size:15px' }, `Page ${i} — ${pct < 0.05 ? 'identical ✅' : pct.toFixed(1) + '% differs 🔴'}`),
            el('div', { class: 'cmp-row' }, cell(ca, 'A'), cell(cb, 'B'), cell(diff, 'Differences'))));
        }
      } catch (err) { showError(resultsEl, err); }
      if (pa) try { pa.destroy(); } catch (_) {}
      if (pb) try { pb.destroy(); } catch (_) {}
      prog.hide();
    });
  },
});

/* ================= Scan to PDF ================= */
registerTool({
  id: 'scan-to-pdf', cat: 'to-pdf', icon: '📷', name: 'Scan to PDF',
  desc: 'Snap document photos with your camera and turn them into a clean PDF.',
  accept: '.jpg,.jpeg,.png,.webp', multiple: true, capture: 'environment', action: 'Create PDF',
  options(root, state) {
    state.enhance = checkRow('Document enhancement (boost contrast, reduce shadows)', true);
    state.gray = checkRow('Black & white (smaller file, cleaner look)', false);
    root.append(state.enhance.root, state.gray.root,
      el('p', { class: 'muted', style: 'font-size:12.5px;margin:0' }, 'On a phone, tapping the box above opens the camera. Snap one photo per page.'));
  },
  async run(files, state, prog) {
    const doc = await PDFLib.PDFDocument.create();
    const margin = 18;
    for (let i = 0; i < files.length; i++) {
      prog(i / files.length, `Processing photo ${i + 1} of ${files.length}`);
      const url = URL.createObjectURL(files[i]);
      let img;
      try {
        const image = await new Promise((res, rej) => {
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = () => rej(new Error(`Could not read "${files[i].name}".`));
          im.src = url;
        });
        const canvas = document.createElement('canvas');
        const maxSide = 2400; // cap resolution to keep files reasonable
        const s = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.round(image.naturalWidth * s);
        canvas.height = Math.round(image.naturalHeight * s);
        const ctx = canvas.getContext('2d');
        const filters = [];
        if (state.gray.input.checked) filters.push('grayscale(1)');
        if (state.enhance.input.checked) filters.push('contrast(1.35)', 'brightness(1.08)', 'saturate(0.9)');
        ctx.filter = filters.join(' ') || 'none';
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        img = await doc.embedJpg(await blobBytes(await canvasToBlob(canvas, 'image/jpeg', 0.85)));
      } finally { URL.revokeObjectURL(url); }
      let [pw, ph] = [595.28, 841.89]; // A4
      if (img.width > img.height) [pw, ph] = [ph, pw];
      const s2 = Math.min((pw - margin * 2) / img.width, (ph - margin * 2) / img.height);
      doc.addPage([pw, ph]).drawImage(img, {
        x: (pw - img.width * s2) / 2, y: (ph - img.height * s2) / 2,
        width: img.width * s2, height: img.height * s2,
      });
    }
    prog(1, 'Saving…');
    return [{ name: 'scan.pdf', blob: new Blob([await doc.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= PDF to Excel ================= */
registerTool({
  id: 'pdf-to-excel', cat: 'from-pdf', icon: '📊', name: 'PDF to Excel',
  desc: 'Extract text into a spreadsheet — one sheet per page, columns detected from layout.',
  accept: '.pdf', action: 'Convert to Excel',
  async run(files, state, prog) {
    await loadScript(CDN.xlsx);
    const pdf = await openPdfJs(await readBytes(files[0]));
    const wb = XLSX.utils.book_new();
    let anyText = false;
    for (let p = 1; p <= pdf.numPages; p++) {
      prog((p - 1) / pdf.numPages, `Reading page ${p} of ${pdf.numPages}`);
      const content = await (await pdf.getPage(p)).getTextContent();
      const items = content.items.filter(it => it.str && it.str.trim());
      if (items.length) anyText = true;
      items.sort((a, b) => (b.transform[5] - a.transform[5]) || (a.transform[4] - b.transform[4]));
      // group items into rows by y, then into cells by x-gaps
      const rows = [];
      let cur = null;
      for (const it of items) {
        const y = it.transform[5];
        if (cur && Math.abs(cur.y - y) < 4) cur.items.push(it);
        else { cur = { y, items: [it] }; rows.push(cur); }
      }
      const aoa = rows.map(row => {
        row.items.sort((a, b) => a.transform[4] - b.transform[4]);
        const cells = [];
        let cell = null, cellEnd = 0;
        for (const it of row.items) {
          const x = it.transform[4];
          if (cell !== null && x - cellEnd < 9) cell += (cell.endsWith(' ') ? '' : ' ') + it.str;
          else { if (cell !== null) cells.push(cell.trim()); cell = it.str; }
          cellEnd = x + (it.width || 0);
        }
        if (cell !== null) cells.push(cell.trim());
        return cells;
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa.length ? aoa : [['']]), `Page ${p}`.slice(0, 31));
    }
    pdf.destroy();
    if (!anyText) throw new Error('No selectable text found — this PDF is probably a scan. Run it through the OCR tool first.');
    prog(1, 'Writing workbook…');
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return {
      outputs: [{ name: `${baseName(files[0].name)}.xlsx`, blob: new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) }],
      note: 'Columns are detected from horizontal gaps in the layout — clean tables convert well; free-form text lands in one column. Opens in Excel, Google Sheets and LibreOffice.',
    };
  },
});
