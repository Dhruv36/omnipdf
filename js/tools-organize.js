/* OmniPDF — organize & page tools: merge, split, extract, remove, rotate,
 * visual organizer, crop, watermark, page numbers, metadata, flatten. */
'use strict';

/* ================= Merge ================= */
registerTool({
  id: 'merge', cat: 'organize', icon: '🗃️', name: 'Merge PDF',
  desc: 'Combine multiple PDFs into a single document, in the order you choose.',
  accept: '.pdf', multiple: true, action: 'Merge PDFs',
  async run(files, state, prog) {
    if (files.length < 2) throw new Error('Add at least two PDF files to merge. Use the ↑ ↓ buttons to set the order.');
    const out = await PDFLib.PDFDocument.create();
    for (let i = 0; i < files.length; i++) {
      prog(i / files.length, `Merging ${files[i].name}`);
      const src = await loadPdfDoc(files[i]);
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(p => out.addPage(p));
    }
    prog(1, 'Saving…');
    return [{ name: 'merged.pdf', blob: new Blob([await out.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Split ================= */
registerTool({
  id: 'split', cat: 'organize', icon: '✂️', name: 'Split PDF',
  desc: 'Split one PDF into several — by custom ranges, fixed chunks, or one file per page.',
  accept: '.pdf', action: 'Split PDF',
  options(root, state) {
    state.mode = radioGroup('split-mode', [
      ['ranges', 'Custom ranges', 'One PDF per range, e.g. 1-3, 5, 8-10'],
      ['chunk', 'Every N pages', 'Split into equal chunks'],
      ['all', 'Extract every page', 'One PDF per page'],
    ], 'ranges');
    state.ranges = textInput('e.g. 1-3, 5, 8-10');
    state.chunk = numInput(2, 1, 9999);
    root.append(state.mode.root, optRow('Page ranges', state.ranges), optRow('Pages per file', state.chunk));
  },
  async run(files, state, prog) {
    const src = await loadPdfDoc(files[0]);
    const n = src.getPageCount();
    const base = baseName(files[0].name);
    const mode = state.mode.value;
    let groups = [];
    if (mode === 'ranges') {
      const ranges = parseRanges(state.ranges.value, n);
      if (!ranges.length) throw new Error('Enter at least one page range, e.g. "1-3, 5".');
      groups = ranges.map(([a, b]) => ({ label: a === b ? `page-${a}` : `pages-${a}-${b}`, idx: rangeIdx(a, b) }));
    } else if (mode === 'chunk') {
      const k = Math.max(1, Math.floor(+state.chunk.value || 1));
      for (let i = 0; i < n; i += k) {
        groups.push({ label: `pages-${i + 1}-${Math.min(n, i + k)}`, idx: rangeIdx(i + 1, Math.min(n, i + k)) });
      }
    } else {
      for (let i = 1; i <= n; i++) groups.push({ label: `page-${i}`, idx: [i - 1] });
    }
    const outputs = [];
    for (let g = 0; g < groups.length; g++) {
      prog(g / groups.length, `Creating file ${g + 1} of ${groups.length}`);
      const doc = await PDFLib.PDFDocument.create();
      (await doc.copyPages(src, groups[g].idx)).forEach(p => doc.addPage(p));
      outputs.push({ name: `${base}-${groups[g].label}.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) });
    }
    return outputs;
  },
});

/* ================= Extract pages ================= */
registerTool({
  id: 'extract-pages', cat: 'organize', icon: '📑', name: 'Extract Pages',
  desc: 'Pull selected pages out of a PDF into a new document.',
  accept: '.pdf', action: 'Extract pages',
  options(root, state) {
    state.ranges = textInput('e.g. 2, 4-6, 9');
    state.separate = checkRow('Save each selected page as a separate PDF', false);
    root.append(optRow('Pages to extract', state.ranges), state.separate.root);
  },
  async run(files, state, prog) {
    const src = await loadPdfDoc(files[0]);
    const n = src.getPageCount();
    const base = baseName(files[0].name);
    const ranges = parseRanges(state.ranges.value, n);
    if (!ranges.length) throw new Error('Enter the pages to extract, e.g. "2, 4-6".');
    const idx = [...expandRanges(ranges)].sort((a, b) => a - b);
    if (state.separate.input.checked) {
      const outputs = [];
      for (let i = 0; i < idx.length; i++) {
        prog(i / idx.length, `Extracting page ${idx[i] + 1}`);
        const doc = await PDFLib.PDFDocument.create();
        (await doc.copyPages(src, [idx[i]])).forEach(p => doc.addPage(p));
        outputs.push({ name: `${base}-page-${idx[i] + 1}.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) });
      }
      return outputs;
    }
    const doc = await PDFLib.PDFDocument.create();
    (await doc.copyPages(src, idx)).forEach(p => doc.addPage(p));
    return [{ name: `${base}-extracted.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Remove pages ================= */
registerTool({
  id: 'remove-pages', cat: 'organize', icon: '🗑️', name: 'Remove Pages',
  desc: 'Delete unwanted pages and download the rest as a new PDF.',
  accept: '.pdf', action: 'Remove pages',
  options(root, state) {
    state.ranges = textInput('e.g. 1, 3-4');
    root.append(optRow('Pages to remove', state.ranges));
  },
  async run(files, state, prog) {
    const src = await loadPdfDoc(files[0]);
    const n = src.getPageCount();
    const remove = expandRanges(parseRanges(state.ranges.value, n));
    if (!remove.size) throw new Error('Enter the pages to remove, e.g. "1, 3-4".');
    const keep = [];
    for (let i = 0; i < n; i++) if (!remove.has(i)) keep.push(i);
    if (!keep.length) throw new Error('You can’t remove every page — nothing would be left.');
    prog(0.4, 'Rebuilding document…');
    const doc = await PDFLib.PDFDocument.create();
    (await doc.copyPages(src, keep)).forEach(p => doc.addPage(p));
    return [{ name: `${baseName(files[0].name)}-removed.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Rotate ================= */
registerTool({
  id: 'rotate', cat: 'organize', icon: '🔄', name: 'Rotate PDF',
  desc: 'Rotate all pages, or just the ones you pick, by 90°, 180° or 270°.',
  accept: '.pdf', multiple: true, action: 'Rotate',
  options(root, state) {
    state.angle = selectInput([['90', '90° clockwise'], ['180', '180°'], ['270', '90° counter-clockwise']], '90');
    state.ranges = textInput('Leave empty for all pages');
    root.append(optRow('Rotation', state.angle), optRow('Pages (optional)', state.ranges));
  },
  async run(files, state, prog) {
    const outputs = [];
    for (let f = 0; f < files.length; f++) {
      prog(f / files.length, `Rotating ${files[f].name}`);
      const doc = await loadPdfDoc(files[f]);
      const n = doc.getPageCount();
      const which = state.ranges.value.trim()
        ? expandRanges(parseRanges(state.ranges.value, n))
        : new Set(Array.from({ length: n }, (_, i) => i));
      const delta = parseInt(state.angle.value, 10);
      doc.getPages().forEach((p, i) => {
        if (which.has(i)) p.setRotation(PDFLib.degrees(((p.getRotation().angle || 0) + delta) % 360));
      });
      outputs.push({ name: `${baseName(files[f].name)}-rotated.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) });
    }
    return outputs;
  },
});

/* ================= Organize (visual) ================= */
registerTool({
  id: 'organize', cat: 'organize', icon: '🧩', name: 'Organize PDF',
  desc: 'See every page as a thumbnail — drag to reorder, rotate or delete pages visually.',
  mount(page) {
    const state = { files: [], bytes: null, pages: [] };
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
        const pdf = await openPdfJs(state.bytes);
        const grid = el('div', { class: 'page-grid card' });
        for (let i = 1; i <= pdf.numPages; i++) {
          prog(i / pdf.numPages, `Rendering page ${i} of ${pdf.numPages}`);
          const pg = await pdf.getPage(i);
          const vp1 = pg.getViewport({ scale: 1 });
          const canvas = await renderPageToCanvas(pg, 220 / vp1.width);
          state.pages.push({ srcIndex: i - 1, rot: 0, canvas });
        }
        pdf.destroy();
        const saveBtn = el('button', { class: 'btn btn-primary btn-lg' }, 'Save organized PDF');
        saveBtn.addEventListener('click', save);
        stage.append(grid, el('div', { class: 'run-row' }, saveBtn));
        renderGrid(grid);
      } catch (err) { showError(resultsEl, err); }
      prog.hide();
    }

    function renderGrid(grid) {
      grid.innerHTML = '';
      state.pages.forEach((p, i) => {
        const card = el('div', { class: 'page-card', draggable: 'true' },
          el('div', { class: 'pc-thumbwrap' }, p.canvas),
          el('div', { class: 'pc-num' }, 'Page ' + (p.srcIndex + 1)),
          el('div', { class: 'pc-actions' },
            el('button', { class: 'icon-btn', title: 'Rotate 90°', onclick() {
              p.rot = (p.rot + 90) % 360;
              p.canvas.style.transform = `rotate(${p.rot}deg)`;
              p.canvas.style.maxWidth = p.rot % 180 ? '70%' : '100%';
            } }, '⟳'),
            el('button', { class: 'icon-btn danger', title: 'Delete page', onclick() {
              state.pages.splice(i, 1); renderGrid(grid);
            } }, '✕')));
        card.addEventListener('dragstart', e => e.dataTransfer.setData('text/plain', String(i)));
        card.addEventListener('dragover', e => { e.preventDefault(); card.classList.add('drag-over'); });
        card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
        card.addEventListener('drop', e => {
          e.preventDefault();
          card.classList.remove('drag-over');
          const from = parseInt(e.dataTransfer.getData('text/plain'), 10);
          if (isNaN(from) || from === i) return;
          const [moved] = state.pages.splice(from, 1);
          state.pages.splice(i, 0, moved);
          renderGrid(grid);
        });
        grid.append(card);
      });
    }

    async function save() {
      if (!state.pages.length) return showError(resultsEl, new Error('All pages were deleted — nothing to save.'));
      prog.show(); prog.set(0.2, 'Building PDF…');
      try {
        const src = await PDFLib.PDFDocument.load(state.bytes);
        const out = await PDFLib.PDFDocument.create();
        const copied = await out.copyPages(src, state.pages.map(p => p.srcIndex));
        copied.forEach((pg, i) => {
          const rot = state.pages[i].rot;
          if (rot) pg.setRotation(PDFLib.degrees(((pg.getRotation().angle || 0) + rot) % 360));
          out.addPage(pg);
        });
        prog.set(0.8, 'Saving…');
        showResults(resultsEl, [{ name: `${baseName(state.files[0].name)}-organized.pdf`, blob: new Blob([await out.save()], { type: 'application/pdf' }) }]);
      } catch (err) { showError(resultsEl, err); }
      prog.hide();
    }
  },
});

/* ================= Crop ================= */
registerTool({
  id: 'crop', cat: 'edit', icon: '🖼️', name: 'Crop PDF',
  desc: 'Drag a crop box over the page to trim margins or focus on one area.',
  mount(page) {
    const state = { files: [], bytes: null, pageW: 0, pageH: 0, scale: 1 };
    const stage = el('div');
    const resultsEl = el('div', { class: 'results' });
    const prog = progressBar();
    const picker = filePicker({ accept: '.pdf' }, state, () => { if (state.files.length) build(); });
    page.append(picker.root, stage, prog.root, resultsEl);

    let rect = { x: 40, y: 40, w: 200, h: 200 };
    let allPages = null;

    async function build() {
      stage.innerHTML = '';
      resultsEl.innerHTML = '';
      prog.show(); prog.set(0.3, 'Rendering preview…');
      try {
        state.bytes = await readBytes(state.files[0]);
        const pdf = await openPdfJs(state.bytes);
        const pg = await pdf.getPage(1);
        const vp1 = pg.getViewport({ scale: 1 });
        state.pageW = vp1.width; state.pageH = vp1.height;
        const cssW = Math.min(620, page.clientWidth - 60);
        state.scale = cssW / vp1.width;
        const canvas = await renderPageToCanvas(pg, state.scale * 2);
        canvas.style.width = cssW + 'px';
        canvas.style.height = (vp1.height * state.scale) + 'px';
        pdf.destroy();

        const cssH = vp1.height * state.scale;
        rect = { x: cssW * 0.1, y: cssH * 0.1, w: cssW * 0.8, h: cssH * 0.8 };
        const box = el('div', { class: 'crop-rect' }, el('div', { class: 'crop-handle' }));
        const stageEl = el('div', { class: 'crop-stage' }, canvas, box);
        allPages = checkRow('Apply the same crop to all pages', true);
        const saveBtn = el('button', { class: 'btn btn-primary btn-lg' }, 'Crop PDF');
        saveBtn.addEventListener('click', save);
        stage.append(
          el('div', { class: 'card' },
            el('p', { class: 'muted', style: 'font-size:13px;margin-bottom:10px' }, 'Drag the box to move it · drag the round handle to resize'),
            el('div', { class: 'crop-wrap' }, stageEl),
            allPages.root),
          el('div', { class: 'run-row' }, saveBtn));

        // interactions
        const handle = box.querySelector('.crop-handle');
        const draw = () => {
          box.style.left = rect.x + 'px'; box.style.top = rect.y + 'px';
          box.style.width = rect.w + 'px'; box.style.height = rect.h + 'px';
        };
        draw();
        let dragging = null;
        const startDrag = (e, mode) => {
          e.preventDefault(); e.stopPropagation();
          dragging = { mode, sx: e.clientX, sy: e.clientY, orig: { ...rect } };
        };
        box.addEventListener('pointerdown', e => { if (e.target === handle) startDrag(e, 'resize'); else startDrag(e, 'move'); });
        window.addEventListener('pointermove', e => {
          if (!dragging) return;
          const dx = e.clientX - dragging.sx, dy = e.clientY - dragging.sy;
          const o = dragging.orig;
          if (dragging.mode === 'move') {
            rect.x = Math.max(0, Math.min(cssW - rect.w, o.x + dx));
            rect.y = Math.max(0, Math.min(cssH - rect.h, o.y + dy));
          } else {
            rect.w = Math.max(30, Math.min(cssW - rect.x, o.w + dx));
            rect.h = Math.max(30, Math.min(cssH - rect.y, o.h + dy));
          }
          draw();
        });
        window.addEventListener('pointerup', () => { dragging = null; });
      } catch (err) { showError(resultsEl, err); }
      prog.hide();
    }

    async function save() {
      prog.show(); prog.set(0.4, 'Applying crop…');
      try {
        const doc = await PDFLib.PDFDocument.load(state.bytes);
        // convert CSS-space rect (top-left origin) to PDF points (bottom-left origin)
        const fx = rect.x / state.scale / state.pageW;
        const fw = rect.w / state.scale / state.pageW;
        const fh = rect.h / state.scale / state.pageH;
        const fyTop = rect.y / state.scale / state.pageH;
        const pages = allPages.input.checked ? doc.getPages() : [doc.getPage(0)];
        for (const p of pages) {
          const w = p.getWidth(), h = p.getHeight();
          p.setCropBox(fx * w, h - (fyTop + fh) * h, fw * w, fh * h);
        }
        showResults(resultsEl, [{ name: `${baseName(state.files[0].name)}-cropped.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }],
          'The crop box hides content outside the selection. Most viewers and printers respect it; the hidden content is still in the file.');
      } catch (err) { showError(resultsEl, err); }
      prog.hide();
    }
  },
});

/* ================= Watermark ================= */
registerTool({
  id: 'watermark', cat: 'edit', icon: '💧', name: 'Watermark PDF',
  desc: 'Stamp text or an image over every page — control opacity, size, angle and tiling.',
  accept: '.pdf', action: 'Add watermark',
  options(root, state) {
    state.type = radioGroup('wm-type', [['text', 'Text watermark'], ['image', 'Image watermark']], 'text');
    state.text = textInput('e.g. CONFIDENTIAL', 'CONFIDENTIAL');
    state.size = numInput(48, 8, 300);
    state.color = el('input', { class: 'input', type: 'color', value: '#e11d48' });
    state.opacity = numInput(30, 5, 100);
    state.angle = selectInput([['45', 'Diagonal ↗'], ['0', 'Horizontal'], ['-45', 'Diagonal ↘']], '45');
    state.tile = checkRow('Tile the watermark across the page', false);
    state.imgInput = el('input', { class: 'input', type: 'file', accept: '.png,.jpg,.jpeg' });
    state.imgWidth = numInput(40, 5, 100);
    root.append(state.type.root,
      optRow('Text', state.text), optRow('Font size', state.size), optRow('Color', state.color),
      optRow('Image file', state.imgInput), optRow('Image width (% of page)', state.imgWidth),
      optRow('Opacity (%)', state.opacity), optRow('Angle', state.angle), state.tile.root);
  },
  async run(files, state, prog) {
    const doc = await loadPdfDoc(files[0]);
    const opacity = Math.min(1, Math.max(0.05, (+state.opacity.value || 30) / 100));
    const angle = parseInt(state.angle.value, 10);
    const pages = doc.getPages();

    if (state.type.value === 'text') {
      const text = winAnsiSafe(state.text.value.trim() || 'CONFIDENTIAL');
      const font = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
      const color = hexToRgb01(state.color.value);
      const rad = angle * Math.PI / 180;
      pages.forEach((p, i) => {
        prog(i / pages.length, `Stamping page ${i + 1} of ${pages.length}`);
        const w = p.getWidth(), h = p.getHeight();
        const stamp = (cx, cy, size) => {
          const tw = font.widthOfTextAtSize(text, size);
          p.drawText(text, {
            x: cx - (tw / 2) * Math.cos(rad),
            y: cy - (tw / 2) * Math.sin(rad) - size / 3,
            size, font, color, opacity, rotate: PDFLib.degrees(angle),
          });
        };
        if (state.tile.input.checked) {
          const size = Math.max(10, (+state.size.value || 48) * 0.55);
          for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
            stamp(w * (c + 0.5) / 3, h * (r + 0.5) / 4, size);
          }
        } else {
          stamp(w / 2, h / 2, +state.size.value || 48);
        }
      });
    } else {
      const imgFile = state.imgInput.files[0];
      if (!imgFile) throw new Error('Choose a PNG or JPG image to use as the watermark.');
      const bytes = await readBytes(imgFile);
      const img = /\.png$/i.test(imgFile.name) ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      const frac = Math.min(1, Math.max(0.05, (+state.imgWidth.value || 40) / 100));
      pages.forEach((p, i) => {
        prog(i / pages.length, `Stamping page ${i + 1} of ${pages.length}`);
        const w = p.getWidth(), h = p.getHeight();
        const iw = w * frac, ih = iw * (img.height / img.width);
        const draw = (x, y, dw, dh) => p.drawImage(img, { x, y, width: dw, height: dh, opacity });
        if (state.tile.input.checked) {
          const tw = iw * 0.6, th = ih * 0.6;
          for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
            draw(w * (c + 0.5) / 3 - tw / 2, h * (r + 0.5) / 4 - th / 2, tw, th);
          }
        } else {
          draw((w - iw) / 2, (h - ih) / 2, iw, ih);
        }
      });
    }
    prog(1, 'Saving…');
    return [{ name: `${baseName(files[0].name)}-watermarked.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Page numbers ================= */
registerTool({
  id: 'page-numbers', cat: 'edit', icon: '🔢', name: 'Add Page Numbers',
  desc: 'Insert page numbers in the position and format you want.',
  accept: '.pdf', action: 'Add page numbers',
  options(root, state) {
    state.pos = selectInput([
      ['bc', 'Bottom center'], ['br', 'Bottom right'], ['bl', 'Bottom left'],
      ['tc', 'Top center'], ['tr', 'Top right'], ['tl', 'Top left'],
    ], 'bc');
    state.fmt = selectInput([['n', '1, 2, 3…'], ['page-n', 'Page 1, Page 2…'], ['n-of-t', 'Page 1 of N']], 'n');
    state.start = numInput(1, 1, 99999);
    state.size = numInput(11, 6, 48);
    root.append(optRow('Position', state.pos), optRow('Format', state.fmt),
      optRow('Start numbering at', state.start), optRow('Font size', state.size));
  },
  async run(files, state, prog) {
    const doc = await loadPdfDoc(files[0]);
    const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    const pages = doc.getPages();
    const size = +state.size.value || 11;
    const start = parseInt(state.start.value, 10) || 1;
    const margin = 28;
    pages.forEach((p, i) => {
      prog(i / pages.length, `Numbering page ${i + 1}`);
      const num = start + i;
      const text = state.fmt.value === 'n' ? String(num)
        : state.fmt.value === 'page-n' ? `Page ${num}`
        : `Page ${num} of ${start + pages.length - 1}`;
      const w = p.getWidth(), h = p.getHeight();
      const tw = font.widthOfTextAtSize(text, size);
      const pos = state.pos.value;
      const x = pos.endsWith('c') ? (w - tw) / 2 : pos.endsWith('r') ? w - margin - tw : margin;
      const y = pos.startsWith('b') ? margin : h - margin - size * 0.7;
      p.drawText(text, { x, y, size, font, color: PDFLib.rgb(0.2, 0.2, 0.2) });
    });
    return [{ name: `${baseName(files[0].name)}-numbered.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Metadata ================= */
registerTool({
  id: 'metadata', cat: 'edit', icon: '🏷️', name: 'Edit Metadata',
  desc: 'View and change a PDF’s title, author, subject and keywords.',
  accept: '.pdf', action: 'Save metadata',
  options(root, state) {
    state.title = textInput('Title');
    state.author = textInput('Author');
    state.subject = textInput('Subject');
    state.keywords = textInput('Comma-separated keywords');
    state.creator = textInput('Creator application');
    root.append(optRow('Title', state.title), optRow('Author', state.author),
      optRow('Subject', state.subject), optRow('Keywords', state.keywords), optRow('Creator', state.creator));
  },
  async onFiles(state) {
    const doc = await loadPdfDoc(state.files[0], { updateMetadata: false });
    state.title.value = doc.getTitle() || '';
    state.author.value = doc.getAuthor() || '';
    state.subject.value = doc.getSubject() || '';
    state.keywords.value = doc.getKeywords() || '';
    state.creator.value = doc.getCreator() || '';
  },
  async run(files, state, prog) {
    prog(0.3, 'Updating metadata…');
    const doc = await loadPdfDoc(files[0]);
    doc.setTitle(state.title.value);
    doc.setAuthor(state.author.value);
    doc.setSubject(state.subject.value);
    doc.setKeywords(state.keywords.value.split(',').map(s => s.trim()).filter(Boolean));
    doc.setCreator(state.creator.value);
    doc.setModificationDate(new Date());
    return [{ name: `${baseName(files[0].name)}-metadata.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= Flatten ================= */
registerTool({
  id: 'flatten', cat: 'optimize', icon: '🧾', name: 'Flatten PDF',
  desc: 'Bake form fields into the page so they can no longer be edited.',
  accept: '.pdf', action: 'Flatten PDF',
  async run(files, state, prog) {
    prog(0.3, 'Flattening form fields…');
    const doc = await loadPdfDoc(files[0]);
    let fieldCount = 0;
    try {
      const form = doc.getForm();
      fieldCount = form.getFields().length;
      form.flatten();
    } catch (err) {
      throw new Error('Could not flatten this PDF: ' + (err.message || err));
    }
    prog(0.8, 'Saving…');
    return {
      outputs: [{ name: `${baseName(files[0].name)}-flattened.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) }],
      note: fieldCount ? `${fieldCount} form field${fieldCount === 1 ? '' : 's'} flattened into page content.` : 'This PDF had no fillable form fields — the file was re-saved unchanged.',
    };
  },
});
