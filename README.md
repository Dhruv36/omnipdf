# OmniPDF — Free Online PDF Tools

A complete PDF toolkit web app (like Sejda / Smallpdf / iLovePDF) that runs **100% in the browser**.
There is no backend: every file is processed locally with JavaScript, so it's private by design,
free to host, and has no file-size credits or daily limits.

## Tools included (43)

| Category | Tools |
|---|---|
| **Organize** | Merge · Split · Split in Half · Split by Bookmarks · Alternate & Mix · Extract Pages · Remove Pages · Rotate · Flip (mirror) · Organize (visual drag & drop) · N-up · Resize |
| **Optimize & Inspect** | Compress · Grayscale · Flatten · Repair · Remove Annotations · Compare PDFs (visual diff) |
| **Convert to PDF** | Image to PDF (JPG/PNG/WebP/GIF/BMP) · Scan to PDF (camera) · Word to PDF (.docx) · Excel to PDF · HTML to PDF · Text to PDF |
| **Convert from PDF** | PDF to JPG · PDF to PNG · PDF to Word · PDF to Excel · PDF to Text · Extract Images · OCR (searchable PDF, 12 languages) |
| **Edit & Sign** | Edit PDF (text, images, shapes, highlights, freehand) · Sign PDF (draw/type/upload) · Fill PDF Forms · Watermark · Page Numbers · Header & Footer · Bates Numbering · Crop · Edit Metadata |
| **Security** | Protect (real AES/RC4 encryption + permissions) · Unlock · Redact (permanent black-out) |

Not included on purpose (they require a server or paid APIs): PowerPoint conversion, PDF/A,
AI summarize/translate/chat, and multi-party signature requests.

## Tech

- Plain HTML/CSS/JS — **no build step, no dependencies to install**.
- [@cantoo/pdf-lib](https://github.com/cantoo-scribe/pdf-lib) (pdf-lib fork with encryption) — create/modify/encrypt PDFs.
- [pdf.js](https://mozilla.github.io/pdf.js/) — rendering, text extraction, decryption fallback.
- [JSZip](https://stuk.github.io/jszip/) — multi-file downloads.
- Loaded on demand: [mammoth](https://github.com/mwilliamson/mammoth.js) (Word), [SheetJS](https://sheetjs.com/) (Excel), [html2pdf.js](https://ekoopmans.github.io/html2pdf.js/) (HTML→PDF), [Tesseract.js](https://tesseract.projectnaptha.com/) (OCR).

All libraries are pulled from CDNs, so visitors need an internet connection on first load
(files being processed still never leave the browser).

## Run locally

Any static file server works:

```bash
# with Node
npx serve .

# or with Python
python -m http.server 8080
```

Then open http://localhost:8080 (or the URL the command prints).
Opening `index.html` directly from disk mostly works too, but a local server is more reliable.

## Host on the internet (free options)

The app is a static site — deploy the folder as-is:

**Netlify (easiest):** go to [app.netlify.com/drop](https://app.netlify.com/drop) and drag this folder onto the page. Done — you get a public URL, and you can attach a custom domain in the site settings.

**Vercel:** install the CLI (`npm i -g vercel`), run `vercel` in this folder, accept the defaults.

**GitHub Pages:** push this folder to a GitHub repo → repo Settings → Pages → deploy from the `main` branch, root folder. The site appears at `https://<user>.github.io/<repo>/`.

**Cloudflare Pages:** dash.cloudflare.com → Workers & Pages → Create → Pages → upload the folder (or connect the repo). Framework preset: **None**.

No server-side configuration is needed anywhere: there are no environment variables, no databases, no APIs.

## Google AdSense (ads)

The AdSense loader (`ca-pub-2014899451137915`, Auto ads) is embedded in the `<head>` of
`index.html`.

How verification works for this deployment: AdSense treats all of `dhruv36.github.io` as a
single site, and only reads `ads.txt` from the **domain root**. Both are already handled by the
root repo (`Dhruv36/Dhruv36.github.io`), which serves https://dhruv36.github.io/ads.txt — so this
app, living at `/omnipdf`, inherits that setup and needs no ads.txt of its own. In the AdSense
dashboard, make sure **Auto ads** is enabled for the `dhruv36.github.io` site.

If this app ever moves to its own custom domain: add that domain as a new site in AdSense, and
serve an `ads.txt` with the line `google.com, pub-2014899451137915, DIRECT, f08c47fec0942fa0`
from the new domain's root.

Tip: AdSense's **Privacy & messaging** section can generate the EU/UK cookie-consent banner
required to serve personalized ads there — enable it from the dashboard, no code changes needed.

## Customizing

- **Name/branding:** search for `OmniPDF` in `index.html` and `js/app.js`; colors live in the `:root` block of `css/style.css` (`--accent`).
- **Add a tool:** call `registerTool({...})` in any JS file loaded from `index.html` — see the simple tools in `js/tools-organize.js` as templates.
- **Remove a tool:** delete its `registerTool` block.

## Testing

`test-harness.html` drives **every tool end-to-end in a real browser** with synthetic files
(PDFs, images, DOCX, XLSX, an encrypted PDF) — including simulated drag-drop, clicks and pointer
events for the interactive tools (Sign, Edit, Organize, Crop, Fill Forms, Redact, Compare).

To run it: serve the folder locally, open `/test-harness.html`, and watch the tab title — it
changes to **HARNESS DONE** when finished; results are in `RESULTS` on the console and are
POSTed to `/report` if the server accepts it. Run it before pushing any change to tool code.

## Honest limitations (vs. server-based services)

- **Word/Excel → PDF** conversion is very good for typical documents, but not pixel-perfect for
  complex layouts (multi-column, text boxes, exotic fonts). Pixel-perfect fidelity requires a
  server running LibreOffice (e.g. [Gotenberg](https://gotenberg.dev/)) — can be added later as an API.
- **PDF → Word** exports editable text and paragraphs, not the exact visual layout.
- **Compress / Grayscale / OCR / Unlock-fallback** re-render pages, so selectable text becomes an
  image in the output of those tools (the OCR tool adds the text layer back).
- Very large PDFs (hundreds of pages) are limited by the visitor's device memory.
