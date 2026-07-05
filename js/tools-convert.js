/* OmniPDF — optimize, convert, OCR and security tools. */
'use strict';

/* ---------- shared: rebuild a PDF from page renders (compress/grayscale/unlock) ---------- */
async function rasterRebuild(bytes, { scale, quality, grayscale = false, password }, prog, label) {
  const pdf = await openPdfJs(bytes, password);
  const out = await PDFLib.PDFDocument.create();
  for (let i = 1; i <= pdf.numPages; i++) {
    prog((i - 1) / pdf.numPages, `${label} page ${i} of ${pdf.numPages}`);
    const pg = await pdf.getPage(i);
    const vp1 = pg.getViewport({ scale: 1 });
    const canvas = await renderPageToCanvas(pg, scale);
    if (grayscale) {
      const ctx = canvas.getContext('2d');
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = img.data;
      for (let p = 0; p < d.length; p += 4) {
        const y = d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114;
        d[p] = d[p + 1] = d[p + 2] = y;
      }
      ctx.putImageData(img, 0, 0);
    }
    const jpg = await out.embedJpg(await blobBytes(await canvasToBlob(canvas, 'image/jpeg', quality)));
    const page = out.addPage([vp1.width, vp1.height]);
    page.drawImage(jpg, { x: 0, y: 0, width: vp1.width, height: vp1.height });
    canvas.width = 1; canvas.height = 1; // release memory
  }
  pdf.destroy();
  prog(1, 'Saving…');
  return new Blob([await out.save()], { type: 'application/pdf' });
}

/* ================= Compress ================= */
registerTool({
  id: 'compress', cat: 'optimize', icon: '🗜️', name: 'Compress PDF',
  desc: 'Shrink PDF file size with three quality levels — see the savings instantly.',
  accept: '.pdf', action: 'Compress PDF',
  options(root, state) {
    state.level = radioGroup('cmp', [
      ['less', 'Less compression', 'Best quality · ~150 DPI'],
      ['rec', 'Recommended', 'Good quality, much smaller · ~110 DPI'],
      ['extreme', 'Extreme compression', 'Smallest size · ~72 DPI'],
    ], 'rec');
    root.append(state.level.root);
  },
  async run(files, state, prog) {
    const params = { less: { scale: 2.0, quality: 0.8 }, rec: { scale: 1.5, quality: 0.6 }, extreme: { scale: 1.0, quality: 0.4 } }[state.level.value];
    const bytes = await readBytes(files[0]);
    const blob = await rasterRebuild(bytes, params, prog, 'Compressing');
    const saved = bytes.length - blob.size;
    const note = saved > 0
      ? `Original ${human(bytes.length)} → ${human(blob.size)} (${Math.round(saved / bytes.length * 100)}% smaller). Pages are re-rendered, so selectable text becomes an image — keep the original if you need the text layer.`
      : `The result (${human(blob.size)}) isn’t smaller than the original (${human(bytes.length)}) — this PDF is already highly optimized.`;
    return { outputs: [{ name: `${baseName(files[0].name)}-compressed.pdf`, blob }], note };
  },
});

/* ================= Grayscale ================= */
registerTool({
  id: 'grayscale', cat: 'optimize', icon: '🌗', name: 'Grayscale PDF',
  desc: 'Convert a color PDF to black & white — great for cheaper printing.',
  accept: '.pdf', action: 'Convert to grayscale',
  async run(files, state, prog) {
    const bytes = await readBytes(files[0]);
    const blob = await rasterRebuild(bytes, { scale: 2, quality: 0.85, grayscale: true }, prog, 'Converting');
    return [{ name: `${baseName(files[0].name)}-grayscale.pdf`, blob }];
  },
});

/* ================= Images → PDF ================= */
registerTool({
  id: 'jpg-to-pdf', cat: 'to-pdf', icon: '🖼️', name: 'Image to PDF',
  desc: 'Turn JPG, PNG, WebP, GIF or BMP images into a PDF — one image per page.',
  accept: '.jpg,.jpeg,.png,.webp,.gif,.bmp', multiple: true, action: 'Create PDF',
  options(root, state) {
    state.size = selectInput([['auto', 'Fit page to image'], ['a4', 'A4'], ['letter', 'Letter']], 'a4');
    state.orient = selectInput([['auto', 'Auto (match image)'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], 'auto');
    state.margin = selectInput([['0', 'No margin'], ['24', 'Small margin'], ['48', 'Big margin']], '24');
    root.append(optRow('Page size', state.size), optRow('Orientation', state.orient), optRow('Margin', state.margin));
  },
  async run(files, state, prog) {
    const doc = await PDFLib.PDFDocument.create();
    const margin = parseInt(state.margin.value, 10);
    for (let i = 0; i < files.length; i++) {
      prog(i / files.length, `Adding ${files[i].name}`);
      const img = await embedAnyImage(doc, files[i]);
      let pw, ph;
      if (state.size.value === 'auto') {
        pw = img.width + margin * 2; ph = img.height + margin * 2;
      } else {
        [pw, ph] = state.size.value === 'a4' ? [595.28, 841.89] : [612, 792];
        const landscape = state.orient.value === 'landscape' || (state.orient.value === 'auto' && img.width > img.height);
        if (landscape) [pw, ph] = [ph, pw];
      }
      const page = doc.addPage([pw, ph]);
      const s = Math.min((pw - margin * 2) / img.width, (ph - margin * 2) / img.height);
      const w = img.width * s, h = img.height * s;
      page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    }
    prog(1, 'Saving…');
    return [{ name: 'images.pdf', blob: new Blob([await doc.save()], { type: 'application/pdf' }) }];
  },
});

async function embedAnyImage(doc, file) {
  const name = file.name.toLowerCase();
  const bytes = await readBytes(file);
  try {
    if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return await doc.embedJpg(bytes);
    if (name.endsWith('.png')) return await doc.embedPng(bytes);
  } catch (_) { /* fall through to canvas re-encode */ }
  // Re-encode anything else (webp/gif/bmp or malformed jpg/png) via canvas.
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error(`Could not read image "${file.name}".`));
      im.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return await doc.embedPng(await blobBytes(await canvasToBlob(canvas, 'image/png')));
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- shared: HTML → PDF pipeline (Word/Excel/HTML tools) ---------- */
async function htmlContainerToPdf(container, { orientation = 'portrait', filenameHint = 'document' } = {}) {
  await loadScript(CDN.html2pdf);
  document.body.append(container);
  try {
    const blob = await html2pdf().set({
      margin: 36,
      image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, logging: false },
      jsPDF: { unit: 'pt', format: 'a4', orientation },
      pagebreak: { mode: ['css', 'legacy'] },
    }).from(container).outputPdf('blob');
    return { name: filenameHint + '.pdf', blob };
  } finally { container.remove(); }
}

/* ================= Word → PDF ================= */
registerTool({
  id: 'word-to-pdf', cat: 'to-pdf', icon: '📘', name: 'Word to PDF',
  desc: 'Convert Word documents (.docx) to PDF, right in your browser.',
  accept: '.docx', multiple: true, action: 'Convert to PDF',
  async run(files, state, prog) {
    await loadScript(CDN.mammoth);
    const outputs = [];
    for (let i = 0; i < files.length; i++) {
      prog(i / files.length, `Converting ${files[i].name}`);
      const { value: html } = await mammoth.convertToHtml({ arrayBuffer: (await readBytes(files[i])).buffer });
      const container = el('div', { class: 'render-host', html });
      outputs.push(await htmlContainerToPdf(container, { filenameHint: baseName(files[i].name) }));
    }
    return {
      outputs,
      note: 'Conversion keeps text, headings, lists, tables and images. Very complex layouts (columns, text boxes, exotic fonts) may look different from the original.',
    };
  },
});

/* ================= Excel → PDF ================= */
registerTool({
  id: 'excel-to-pdf', cat: 'to-pdf', icon: '📗', name: 'Excel to PDF',
  desc: 'Convert Excel spreadsheets (.xlsx, .xls, .csv) into PDF tables.',
  accept: '.xlsx,.xls,.csv', action: 'Convert to PDF',
  options(root, state) {
    state.orient = selectInput([['landscape', 'Landscape (best for wide sheets)'], ['portrait', 'Portrait']], 'landscape');
    root.append(optRow('Orientation', state.orient));
  },
  async run(files, state, prog) {
    await loadScript(CDN.xlsx);
    prog(0.2, 'Reading workbook…');
    const wb = XLSX.read(await readBytes(files[0]), { type: 'array' });
    const container = el('div', { class: 'render-host' });
    wb.SheetNames.forEach((sn, i) => {
      const holder = el('div', { class: i ? 'sheet-break' : '' , html: XLSX.utils.sheet_to_html(wb.Sheets[sn], { header: '', footer: '' }) });
      container.append(el('h3', { style: i ? 'page-break-before:always' : '' }, sn), holder);
    });
    prog(0.5, 'Rendering PDF…');
    const out = await htmlContainerToPdf(container, { orientation: state.orient.value, filenameHint: baseName(files[0].name) });
    return [out];
  },
});

/* ================= HTML → PDF ================= */
registerTool({
  id: 'html-to-pdf', cat: 'to-pdf', icon: '🌐', name: 'HTML to PDF',
  desc: 'Convert an HTML file — or HTML you paste — into a PDF document.',
  accept: '.html,.htm', allowNoFiles: true, action: 'Convert to PDF',
  options(root, state) {
    state.pasted = el('textarea', { class: 'input', rows: 6, placeholder: 'Or paste HTML here instead of choosing a file…\n<h1>Hello</h1><p>This becomes a PDF.</p>' });
    root.append(state.pasted);
  },
  async run(files, state, prog) {
    let html = state.pasted.value.trim();
    let name = 'document';
    if (files.length) { html = await files[0].text(); name = baseName(files[0].name); }
    if (!html) throw new Error('Choose an .html file or paste some HTML first.');
    // Strip scripts for safety, keep body markup.
    html = html.replace(/<script[\s\S]*?<\/script>/gi, '');
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    const container = el('div', { class: 'render-host', html: bodyMatch ? bodyMatch[1] : html });
    prog(0.4, 'Rendering PDF…');
    return {
      outputs: [await htmlContainerToPdf(container, { filenameHint: name })],
      note: 'Styles from external stylesheets and cross-origin images may not load; inline styles work best.',
    };
  },
});

/* ================= Text → PDF ================= */
registerTool({
  id: 'text-to-pdf', cat: 'to-pdf', icon: '📃', name: 'Text to PDF',
  desc: 'Turn plain text files into a neatly typeset PDF.',
  accept: '.txt,.md,.log,.csv', allowNoFiles: true, action: 'Create PDF',
  options(root, state) {
    state.pasted = el('textarea', { class: 'input', rows: 5, placeholder: 'Or type / paste text here instead of choosing a file…' });
    state.font = selectInput([['Helvetica', 'Helvetica'], ['TimesRoman', 'Times Roman'], ['Courier', 'Courier (monospace)']], 'Helvetica');
    state.size = numInput(11, 6, 32);
    root.append(state.pasted, optRow('Font', state.font), optRow('Font size', state.size));
  },
  async run(files, state, prog) {
    let text = state.pasted.value;
    let name = 'text';
    if (files.length) { text = await files[0].text(); name = baseName(files[0].name); }
    if (!text.trim()) throw new Error('Choose a text file or paste some text first.');
    text = winAnsiSafe(text.replace(/\r\n/g, '\n'));

    const doc = await PDFLib.PDFDocument.create();
    const font = await doc.embedFont(PDFLib.StandardFonts[state.font.value]);
    const size = +state.size.value || 11;
    const lineH = size * 1.45;
    const [pw, ph] = [595.28, 841.89];
    const margin = 56, maxW = pw - margin * 2;

    let page = doc.addPage([pw, ph]);
    let y = ph - margin;
    const newPage = () => { page = doc.addPage([pw, ph]); y = ph - margin; };
    const put = line => {
      if (y < margin) newPage();
      if (line) page.drawText(line, { x: margin, y, size, font, color: PDFLib.rgb(0.08, 0.08, 0.08) });
      y -= lineH;
    };
    prog(0.3, 'Typesetting…');
    for (const para of text.split('\n')) {
      if (!para.trim()) { put(''); continue; }
      let line = '';
      for (const word of para.split(/\s+/)) {
        const trial = line ? line + ' ' + word : word;
        if (font.widthOfTextAtSize(trial, size) <= maxW) { line = trial; continue; }
        if (line) put(line);
        // hard-break words longer than a line
        let w = word;
        while (font.widthOfTextAtSize(w, size) > maxW) {
          let cut = w.length;
          while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > maxW) cut--;
          put(w.slice(0, cut));
          w = w.slice(cut);
        }
        line = w;
      }
      put(line);
    }
    return [{ name: name + '.pdf', blob: new Blob([await doc.save()], { type: 'application/pdf' }) }];
  },
});

/* ================= PDF → images ================= */
function makePdfToImagesTool(fmt) {
  const isJpg = fmt === 'jpg';
  registerTool({
    id: 'pdf-to-' + fmt, cat: 'from-pdf', icon: isJpg ? '🏞️' : '🖌️', name: 'PDF to ' + fmt.toUpperCase(),
    desc: isJpg ? 'Export every PDF page as a high-quality JPG image.' : 'Export every PDF page as a lossless PNG image.',
    accept: '.pdf', action: 'Convert to ' + fmt.toUpperCase(),
    options(root, state) {
      state.dpi = selectInput([['1', 'Screen (72 DPI)'], ['2', 'High (144 DPI)'], ['3', 'Print (216 DPI)']], '2');
      if (isJpg) state.quality = selectInput([['0.7', 'Good'], ['0.85', 'High'], ['0.95', 'Maximum']], '0.85');
      root.append(optRow('Resolution', state.dpi), isJpg ? optRow('JPG quality', state.quality) : null);
    },
    async run(files, state, prog) {
      const bytes = await readBytes(files[0]);
      const pdf = await openPdfJs(bytes);
      const base = baseName(files[0].name);
      const outputs = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        prog((i - 1) / pdf.numPages, `Rendering page ${i} of ${pdf.numPages}`);
        const canvas = await renderPageToCanvas(await pdf.getPage(i), parseFloat(state.dpi.value), true);
        const blob = isJpg
          ? await canvasToBlob(canvas, 'image/jpeg', parseFloat(state.quality.value))
          : await canvasToBlob(canvas, 'image/png');
        outputs.push({ name: `${base}-page-${i}.${fmt}`, blob });
        canvas.width = 1; canvas.height = 1;
      }
      pdf.destroy();
      return outputs;
    },
  });
}
makePdfToImagesTool('jpg');
makePdfToImagesTool('png');

/* ---------- shared: extract text lines from a PDF via pdf.js ---------- */
async function extractPdfLines(bytes, prog) {
  const pdf = await openPdfJs(bytes);
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    prog((i - 1) / pdf.numPages, `Reading text from page ${i} of ${pdf.numPages}`);
    const content = await (await pdf.getPage(i)).getTextContent();
    const items = content.items.filter(it => it.str && it.str.trim());
    items.sort((a, b) => (b.transform[5] - a.transform[5]) || (a.transform[4] - b.transform[4]));
    const lines = [];
    let cur = null;
    for (const it of items) {
      const y = it.transform[5];
      if (cur && Math.abs(cur.y - y) < 4) {
        cur.text += (cur.text.endsWith(' ') || it.str.startsWith(' ') ? '' : ' ') + it.str;
      } else {
        cur = { y, h: it.height || 10, text: it.str };
        lines.push(cur);
      }
    }
    pages.push(lines);
  }
  pdf.destroy();
  return pages;
}
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ================= PDF → Word ================= */
registerTool({
  id: 'pdf-to-word', cat: 'from-pdf', icon: '📄', name: 'PDF to Word',
  desc: 'Extract the text of a PDF into an editable Word document.',
  accept: '.pdf', action: 'Convert to Word',
  async run(files, state, prog) {
    const pages = await extractPdfLines(await readBytes(files[0]), prog);
    if (!pages.some(p => p.length)) {
      throw new Error('No selectable text found — this PDF is probably a scan. Run it through the OCR tool first.');
    }
    let body = '';
    pages.forEach((lines, pi) => {
      if (pi) body += '<br style="page-break-before:always">';
      // group lines into paragraphs using vertical gaps
      const gaps = [];
      for (let i = 1; i < lines.length; i++) gaps.push(lines[i - 1].y - lines[i].y);
      gaps.sort((a, b) => a - b);
      const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 14;
      let para = [];
      const flush = () => { if (para.length) { body += '<p>' + escapeHtml(para.join(' ')) + '</p>'; para = []; } };
      lines.forEach((ln, i) => {
        para.push(ln.text);
        const gap = i + 1 < lines.length ? ln.y - lines[i + 1].y : 0;
        if (!gap || gap > median * 1.6) flush();
      });
      flush();
    });
    const html = `<html><head><meta charset="utf-8"><style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.5}p{margin:0 0 10pt}</style></head><body>${body}</body></html>`;
    return {
      outputs: [{ name: `${baseName(files[0].name)}.doc`, blob: new Blob(['﻿' + html], { type: 'application/msword' }) }],
      note: 'Text, paragraphs and reading order are preserved; exact layout, columns and images are not. Opens in Word, Google Docs and LibreOffice.',
    };
  },
});

/* ================= PDF → Text ================= */
registerTool({
  id: 'pdf-to-text', cat: 'from-pdf', icon: '🔤', name: 'PDF to Text',
  desc: 'Extract all text from a PDF into a plain .txt file.',
  accept: '.pdf', action: 'Extract text',
  async run(files, state, prog) {
    const pages = await extractPdfLines(await readBytes(files[0]), prog);
    if (!pages.some(p => p.length)) {
      throw new Error('No selectable text found — this PDF is probably a scan. Run it through the OCR tool first.');
    }
    const text = pages.map(lines => lines.map(l => l.text).join('\n')).join('\n\n----- page break -----\n\n');
    return [{ name: `${baseName(files[0].name)}.txt`, blob: new Blob([text], { type: 'text/plain;charset=utf-8' }) }];
  },
});

/* ================= Extract images ================= */
registerTool({
  id: 'extract-images', cat: 'from-pdf', icon: '🎞️', name: 'Extract Images',
  desc: 'Pull the original embedded JPG and PNG images out of a PDF.',
  accept: '.pdf', action: 'Extract images',
  async run(files, state, prog) {
    prog(0.2, 'Scanning file…');
    const b = await readBytes(files[0]);
    const outputs = [];
    const MAX = 300;
    // JPEG: FF D8 FF ... FF D9
    for (let i = 0; i < b.length - 3 && outputs.length < MAX; i++) {
      if (b[i] === 0xFF && b[i + 1] === 0xD8 && b[i + 2] === 0xFF) {
        for (let j = i + 2; j < b.length - 1; j++) {
          if (b[j] === 0xFF && b[j + 1] === 0xD9) {
            const end = j + 2;
            if (end - i > 4000) { // skip tiny thumbnails/icons
              outputs.push({ name: `image-${outputs.length + 1}.jpg`, blob: new Blob([b.slice(i, end)], { type: 'image/jpeg' }) });
            }
            i = end - 1;
            break;
          }
        }
      }
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A ... IEND + CRC
    const sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    for (let i = 0; i < b.length - 8 && outputs.length < MAX; i++) {
      if (sig.every((v, k) => b[i + k] === v)) {
        for (let j = i + 8; j < b.length - 7; j++) {
          if (b[j] === 0x49 && b[j + 1] === 0x45 && b[j + 2] === 0x4E && b[j + 3] === 0x44) {
            const end = j + 8;
            if (end - i > 4000) {
              outputs.push({ name: `image-${outputs.length + 1}.png`, blob: new Blob([b.slice(i, end)], { type: 'image/png' }) });
            }
            i = end - 1;
            break;
          }
        }
      }
    }
    if (!outputs.length) {
      throw new Error('No embedded JPG/PNG images were found. Images stored in other formats (CCITT, JBIG2, raw) can’t be extracted directly — try "PDF to JPG" to export the rendered pages instead.');
    }
    return outputs;
  },
});

/* ================= OCR ================= */
registerTool({
  id: 'ocr', cat: 'from-pdf', icon: '👁️', name: 'OCR PDF',
  desc: 'Recognize text in scanned PDFs — output a searchable PDF and a text file.',
  accept: '.pdf', action: 'Run OCR',
  options(root, state) {
    state.lang = selectInput([
      ['eng', 'English'], ['spa', 'Spanish'], ['fra', 'French'], ['deu', 'German'],
      ['ita', 'Italian'], ['por', 'Portuguese'], ['nld', 'Dutch'], ['rus', 'Russian'],
      ['ara', 'Arabic'], ['hin', 'Hindi'], ['chi_sim', 'Chinese (Simplified)'], ['jpn', 'Japanese'],
    ], 'eng');
    root.append(optRow('Document language', state.lang),
      el('p', { class: 'muted', style: 'font-size:12.5px;margin:0' },
        'The first run downloads the language model (~15 MB). OCR runs locally and can take ~5–20 s per page.'));
  },
  async run(files, state, prog) {
    await loadScript(CDN.tesseract);
    const bytes = await readBytes(files[0]);
    const pdf = await openPdfJs(bytes);
    const n = pdf.numPages;
    let pageBase = 0;
    const worker = await Tesseract.createWorker(state.lang.value, 1, {
      logger: m => {
        if (m.status === 'recognizing text') prog((pageBase + m.progress) / n, `Recognizing page ${pageBase + 1} of ${n}`);
        else prog(pageBase / n, m.status);
      },
    });
    const out = await PDFLib.PDFDocument.create();
    const font = await out.embedFont(PDFLib.StandardFonts.Helvetica);
    let fullText = '';
    try {
      for (let i = 1; i <= n; i++) {
        pageBase = i - 1;
        const pg = await pdf.getPage(i);
        const vp1 = pg.getViewport({ scale: 1 });
        const SCALE = 2;
        const canvas = await renderPageToCanvas(pg, SCALE);
        const { data } = await worker.recognize(canvas);
        fullText += (i > 1 ? '\n\n----- page break -----\n\n' : '') + (data.text || '').trim();

        // page image + invisible text layer => searchable PDF
        const img = await out.embedJpg(await blobBytes(await canvasToBlob(canvas, 'image/jpeg', 0.8)));
        const page = out.addPage([vp1.width, vp1.height]);
        page.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
        for (const word of data.words || []) {
          if (!word.text || !word.text.trim() || word.confidence < 35) continue;
          const bb = word.bbox;
          const size = Math.max(4, (bb.y1 - bb.y0) / SCALE * 0.9);
          try {
            page.drawText(winAnsiSafe(word.text), {
              x: bb.x0 / SCALE, y: vp1.height - bb.y1 / SCALE,
              size, font, opacity: 0,
            });
          } catch (_) { /* skip unencodable word */ }
        }
        canvas.width = 1; canvas.height = 1;
      }
    } finally {
      await worker.terminate();
      pdf.destroy();
    }
    prog(1, 'Saving…');
    const base = baseName(files[0].name);
    return {
      outputs: [
        { name: `${base}-searchable.pdf`, blob: new Blob([await out.save()], { type: 'application/pdf' }) },
        { name: `${base}-ocr.txt`, blob: new Blob([fullText], { type: 'text/plain;charset=utf-8' }) },
      ],
      note: 'The searchable PDF keeps the page images and adds an invisible text layer, so you can select, copy and search the text.',
    };
  },
});

/* ================= Protect ================= */
registerTool({
  id: 'protect', cat: 'security', icon: '🔒', name: 'Protect PDF',
  desc: 'Encrypt a PDF with a password and set what readers are allowed to do.',
  accept: '.pdf', action: 'Protect PDF',
  options(root, state) {
    state.userPw = textInput('Required to open the document', '', 'password');
    state.ownerPw = textInput('Optional — full-access password', '', 'password');
    state.printing = checkRow('Allow printing', true);
    state.copying = checkRow('Allow copying text & images', false);
    state.modifying = checkRow('Allow editing the document', false);
    root.append(optRow('Password', state.userPw), optRow('Owner password', state.ownerPw),
      state.printing.root, state.copying.root, state.modifying.root);
  },
  async run(files, state, prog) {
    const userPassword = state.userPw.value;
    const ownerPassword = state.ownerPw.value || undefined;
    if (!userPassword && !ownerPassword) throw new Error('Enter a password to protect the PDF with.');
    prog(0.3, 'Encrypting…');
    const doc = await loadPdfDoc(files[0]);
    doc.encrypt({
      userPassword: userPassword || undefined,
      ownerPassword,
      permissions: {
        printing: state.printing.input.checked ? 'highResolution' : false,
        copying: state.copying.input.checked,
        modifying: state.modifying.input.checked,
        annotating: state.modifying.input.checked,
        fillingForms: true,
        contentAccessibility: true,
        documentAssembly: state.modifying.input.checked,
      },
    });
    prog(0.7, 'Saving…');
    return {
      outputs: [{ name: `${baseName(files[0].name)}-protected.pdf`, blob: new Blob([await doc.save({ useObjectStreams: false })], { type: 'application/pdf' }) }],
      note: 'The PDF is encrypted — the password will be required to open it. Store the password safely: it cannot be recovered.',
    };
  },
});

/* ================= Unlock ================= */
registerTool({
  id: 'unlock', cat: 'security', icon: '🔓', name: 'Unlock PDF',
  desc: 'Remove a password from a PDF you own, so it opens without one.',
  accept: '.pdf', action: 'Unlock PDF',
  options(root, state) {
    state.pw = textInput('Current password (leave empty if none is needed to open it)', '', 'password');
    root.append(optRow('Password', state.pw),
      el('p', { class: 'muted', style: 'font-size:12.5px;margin:0' }, 'Only unlock documents you own or are authorized to modify.'));
  },
  async run(files, state, prog) {
    const bytes = await readBytes(files[0]);
    const base = baseName(files[0].name);
    const pw = state.pw.value;
    prog(0.2, 'Decrypting…');
    try {
      const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, password: pw || undefined });
      const saved = await doc.save();
      // sanity check: result must itself be loadable without a password
      await PDFLib.PDFDocument.load(saved);
      return {
        outputs: [{ name: `${base}-unlocked.pdf`, blob: new Blob([saved], { type: 'application/pdf' }) }],
        note: 'Encryption removed — the PDF now opens without a password.',
      };
    } catch (err) {
      // Fallback: decrypt with pdf.js and rebuild pages as high-quality images.
      prog(0.3, 'Direct decryption failed — rebuilding pages…');
      try {
        const blob = await rasterRebuild(bytes, { scale: 2, quality: 0.85, password: pw || undefined }, prog, 'Rebuilding');
        return {
          outputs: [{ name: `${base}-unlocked.pdf`, blob }],
          note: 'This PDF used an encryption variant that couldn’t be removed directly, so the pages were rebuilt as high-quality images (text is no longer selectable).',
        };
      } catch (err2) {
        if (err2 && err2.name === 'PasswordException') throw new Error('Wrong password — this PDF could not be decrypted.');
        throw err2;
      }
    }
  },
});
