# OmniPDF — Free Online PDF Tools

A complete PDF toolkit web app (like Sejda / Smallpdf / iLovePDF) that runs **100% in the browser**.
There is no backend: every file is processed locally with JavaScript, so it's private by design,
free to host, and has no file-size credits or daily limits.

## Tools included (28)

| Category | Tools |
|---|---|
| **Organize** | Merge PDF · Split PDF · Extract Pages · Remove Pages · Rotate PDF · Organize PDF (visual drag & drop) |
| **Optimize** | Compress PDF · Grayscale PDF · Flatten PDF |
| **Convert to PDF** | Image to PDF (JPG/PNG/WebP/GIF/BMP) · Word to PDF (.docx) · Excel to PDF (.xlsx/.xls/.csv) · HTML to PDF · Text to PDF |
| **Convert from PDF** | PDF to JPG · PDF to PNG · PDF to Word · PDF to Text · Extract Images · OCR (searchable PDF, 12 languages) |
| **Edit & Sign** | Edit PDF (text, images, shapes, highlights, freehand) · Sign PDF (draw/type/upload signature) · Watermark · Page Numbers · Crop PDF · Edit Metadata |
| **Security** | Protect PDF (real AES/RC4 encryption + permissions) · Unlock PDF |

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

The ad plumbing is already wired in — it just needs your publisher ID:

1. Sign up at [adsense.google.com](https://adsense.google.com) and add your site's URL.
2. Copy your publisher ID (looks like `ca-pub-1234567890123456`).
3. Paste it into `ADSENSE_CLIENT` at the top of `js/ads.js`.
4. In `ads.txt`, replace `pub-0000000000000000` with your ID and delete the comment lines.
5. In the AdSense dashboard, enable **Auto ads** for the site — Google places ads automatically.
6. Commit and push; ads start serving once Google approves the site (typically a few days to a
   couple of weeks for a new site).

Tip: AdSense's **Privacy & messaging** section can generate the EU/UK cookie-consent banner
required to serve personalized ads there — enable it from the dashboard, no code changes needed.

## Customizing

- **Name/branding:** search for `OmniPDF` in `index.html` and `js/app.js`; colors live in the `:root` block of `css/style.css` (`--accent`).
- **Add a tool:** call `registerTool({...})` in any JS file loaded from `index.html` — see the simple tools in `js/tools-organize.js` as templates.
- **Remove a tool:** delete its `registerTool` block.

## Honest limitations (vs. server-based services)

- **Word/Excel → PDF** conversion is very good for typical documents, but not pixel-perfect for
  complex layouts (multi-column, text boxes, exotic fonts). Pixel-perfect fidelity requires a
  server running LibreOffice (e.g. [Gotenberg](https://gotenberg.dev/)) — can be added later as an API.
- **PDF → Word** exports editable text and paragraphs, not the exact visual layout.
- **Compress / Grayscale / OCR / Unlock-fallback** re-render pages, so selectable text becomes an
  image in the output of those tools (the OCR tool adds the text layer back).
- Very large PDFs (hundreds of pages) are limited by the visitor's device memory.
