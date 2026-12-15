// Turns a documentation Markdown file into a PDF with a cover page, contents and page numbers,
// using headless Microsoft Edge (or Chrome):  node docs/tools/build-pdf.js docs/2-database/DATABASE.md
// The cover reads title / subtitle / subject from the "---" block at the top of the Markdown file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { Marked } = require('marked');

const ROOT = path.join(__dirname, '..', '..');
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const FONT = path.join(ROOT, 'frontend', 'assets', 'fonts', 'plus-jakarta-sans-latin-wght-normal.woff2');

const input = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(input)) {
  console.error('Usage: node docs/tools/build-pdf.js <file.md>');
  process.exit(2);
}
// PDF_BROWSER may name another Chrome/Chromium (for example on Linux); the Windows paths are tried otherwise.
const browser = [process.env.PDF_BROWSER, ...BROWSERS].find((b) => b && fs.existsSync(b));
if (!browser) { console.error('Microsoft Edge or Google Chrome was not found.'); process.exit(2); }

// Front matter: simple "key: value" lines between --- markers.
let src = fs.readFileSync(input, 'utf8').replace(/\r\n/g, '\n');
const meta = {};
const fm = src.match(/^---\n([\s\S]*?)\n---\n/);
if (fm) {
  for (const line of fm[1].split('\n')) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (m) meta[m[1]] = m[2].trim();
  }
  src = src.slice(fm[0].length);
}
src = src.replace(/^# .*\n/m, '').replace(/<!-- (BEGIN|END) GENERATED: [\w-]+ -->\n?/g, '');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/&\w+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Headings get ids; level 2 and 3 go into the contents.
const toc = [];
const used = new Set();
const marked = new Marked({
  gfm: true,
  renderer: {
    heading({ tokens, depth }) {
      const html = this.parser.parseInline(tokens);
      let id = slug(html) || 'section';
      while (used.has(id)) id += '-x';
      used.add(id);
      if (depth === 2 || depth === 3) toc.push({ depth, id, html });
      return `<h${depth} id="${id}">${html}</h${depth}>\n`;
    },
    image({ href, title, text }) {
      return `<figure${title === 'wide' ? ' class="wide"' : ''}><img src="${esc(href)}" alt="${esc(text)}"><figcaption>${esc(text)}</figcaption></figure>`;
    },
  },
});
// A wide figure gets a landscape page, together with the heading and notes around it.
const body = marked.parse(src)
  .replace(/(<h3 [^>]*>[^<]*<\/h3>\s*)<p>(<figure class="wide">[\s\S]*?<\/figure>)<\/p>(\s*<p>[\s\S]*?<\/p>)?/g, (m, h, f, p) => `<section class="wide">${h}${f}${p || ''}</section>`)
  .replace(/(<h3 [^>]*>[^<]*<\/h3>\s*)<p>(<figure>[\s\S]*?<\/figure>)<\/p>/g, '<div class="keep">$1$2</div>')
  .replace(/<p>((?:<figure>(?:(?!<\/figure>)[\s\S])*<\/figure>\s*){2,})<\/p>/g, '<div class="pair">$1</div>')
  .replace(/(<p><strong>[^<]*<\/strong><\/p>\s*)<p>(<figure>(?:(?!<\/figure>)[\s\S])*<\/figure>)<\/p>/g, '<div class="keep">$1$2</div>')
  .replace(/<table>(\s*<thead>\s*<tr>\s*<th>Column<\/th>\s*<th>Type<\/th>)/g, '<table class="dict">$1')
  .replace(/<table>(\s*<thead>\s*<tr>\s*<th>Method<\/th>)/g, '<table class="api">$1')
  .replace(/<td>((?:BR|R|A|ACT)-\d+)<\/td>/g, '<td class="nw">$1</td>');

// "blanks: no" in the front matter leaves the fill-in lines off the cover.
const blanks = meta.blanks === 'no' ? '' : ['Prepared by', 'Student number', 'Course and section', 'Instructor', 'Date submitted']
  .map((b) => `<tr><th>${b}</th><td></td></tr>`).join('');
const contents = toc.map((t) => `<li class="toc-${t.depth}"><a href="#${t.id}">${t.html}</a></li>`).join('\n');

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>${esc(meta.title || 'Document')} – ${esc(meta.subtitle || '')}</title>
<base href="${new URL('file:///' + path.dirname(input).replace(/\\/g, '/') + '/').href}">
<style>
@font-face { font-family: "Plus Jakarta Sans"; src: url("${new URL('file:///' + FONT.replace(/\\/g, '/')).href}") format("woff2"); font-weight: 200 800; }
:root {
  --navy-900: #0B1F3A; --navy-700: #1D4A7A; --teal-700: #0B7A6C; --teal-100: #E3F4F1;
  --text: #0F1B2D; --muted: #4A5568; --line: #CBD5E1; --row: #F4F7FA; --white: #FFFFFF;
}
@page { size: A4; margin: 18mm 16mm 20mm 16mm;
  @bottom-left { content: "${esc(meta.title || '')} · ${esc(meta.subtitle || '')}"; font: 8pt "Plus Jakarta Sans", "Segoe UI", sans-serif; color: var(--muted); }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt "Plus Jakarta Sans", "Segoe UI", sans-serif; color: var(--muted); } }
@page wide { size: A4 landscape; margin: 14mm 16mm 18mm 16mm; }
@page cover { @bottom-left { content: none; } @bottom-right { content: none; } }
html { font: 10pt/1.5 "Plus Jakarta Sans", "Segoe UI", sans-serif; color: var(--text); }
body { margin: 0; }
.cover { page: cover; height: 255mm; display: flex; flex-direction: column; justify-content: center; break-after: page; }
.cover .band { border-left: 6px solid var(--teal-700); padding-left: 18px; }
.cover .subject { text-transform: uppercase; letter-spacing: .12em; font-size: 10pt; color: var(--teal-700); font-weight: 700; margin: 0 0 6px; }
.cover h1 { font-size: 26pt; line-height: 1.2; color: var(--navy-900); margin: 0; }
.cover .subtitle { font-size: 16pt; color: var(--navy-700); margin: 10px 0 0; }
.cover table { margin-top: 60px; width: 100%; border-collapse: collapse; font-size: 11pt; }
.cover th { text-align: left; width: 38%; padding: 14px 0 4px; font-weight: 600; border: 0; background: none; color: var(--text); }
.cover td { background: none !important; border: 0; border-bottom: 1px solid var(--text); padding: 14px 0 4px; }
nav.toc { break-after: page; }
nav.toc h2 { break-before: auto; }
nav.toc ol { list-style: none; padding: 0; margin: 0; }
nav.toc li { margin: 3px 0; }
nav.toc .toc-2 { font-weight: 700; margin-top: 8px; }
nav.toc .toc-3 { padding-left: 18px; font-size: 9.5pt; }
nav.toc a { color: var(--text); text-decoration: none; }
h2 { font-size: 16pt; color: var(--navy-900); border-bottom: 2px solid var(--teal-700); padding-bottom: 4px; margin: 0 0 12px; break-before: page; break-after: avoid; }
h3 { font-size: 12.5pt; color: var(--navy-700); margin: 18px 0 8px; break-after: avoid; }
h4 { font-size: 11pt; color: var(--teal-700); margin: 16px 0 6px; break-after: avoid; font-family: Consolas, monospace; }
p, li { orphans: 3; widows: 3; }
a { color: var(--navy-700); }
code { font-family: Consolas, monospace; font-size: 8.6pt; background: var(--row); padding: 0 3px; border-radius: 3px; overflow-wrap: anywhere; }
table { width: 100%; border-collapse: collapse; margin: 8px 0 12px; font-size: 8.8pt; line-height: 1.35; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th { background: var(--navy-900); color: var(--white); text-align: left; padding: 5px 6px; font-weight: 600; }
td { border-bottom: 1px solid var(--line); padding: 4px 6px; vertical-align: top; overflow-wrap: break-word; }
tbody tr:nth-child(even) td { background: var(--row); }
figure { margin: 10px 0 14px; text-align: center; break-inside: avoid; }
figure img { max-width: 100%; max-height: 225mm; }
.wide { page: wide; }
.wide figure img { max-height: 135mm; }
.wide h3 { margin-top: 0; }
.wide p { margin: 4px 0 0; }
td.nw { white-space: nowrap; }
.keep { break-inside: avoid; }
p:has(> strong:only-child) { break-after: avoid; }
td:first-child code { white-space: nowrap; }
table.dict td:nth-child(2), table.dict td:nth-child(3) { white-space: nowrap; }
figcaption { font-size: 8.5pt; color: var(--muted); margin-top: 4px; }
/* Screenshots (Document A): thin frame, room for a heading on the same page; two images in one paragraph sit side by side (.pair) */
figure img[src^="img/"] { border: 1px solid var(--line); border-radius: 4px; max-height: 190mm; }
.pair { display: flex; gap: 10mm; justify-content: center; align-items: flex-start; break-inside: avoid; }
.pair figure { margin: 0; }
.pair figure img { max-height: 150mm; }
table.api { font-size: 7.8pt; }
table.api td:nth-child(1), table.api td:nth-child(2), table.api td:nth-child(5) { white-space: nowrap; }
table.api td:nth-child(2) code { font-size: 7.4pt; }
ul { padding-left: 20px; }
h4 + p { margin-top: 0; }
</style></head>
<body>
<section class="cover"><div class="band">
  <p class="subject">${esc(meta.subject || '')}</p>
  <h1>${esc(meta.title || '')}</h1>
  <p class="subtitle">${esc(meta.subtitle || '')}</p>
</div>${blanks ? `<table>${blanks}</table>` : ''}</section>
<nav class="toc"><h2 id="contents">Contents</h2><ol>${contents}</ol></nav>
${body}
</body></html>`;

// The page is written next to the Markdown file (so diagrams load), printed, then removed.
const printPage = input.replace(/\.md$/i, '.print.html');
const output = input.replace(/\.md$/i, '.pdf');
const profile = path.join(os.tmpdir(), 'haven-pdf-browser');
fs.writeFileSync(printPage, html);
try {
  const r = spawnSync(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer', '--allow-file-access-from-files',
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    `--user-data-dir=${profile}`, `--print-to-pdf=${output}`, new URL('file:///' + printPage.replace(/\\/g, '/')).href,
  ], { stdio: 'ignore', timeout: 120000 });
  if (r.error) throw r.error;
  if (!fs.existsSync(output) || Date.now() - fs.statSync(output).mtimeMs > 120000) throw new Error('the browser did not write the PDF');
} finally {
  fs.rmSync(printPage, { force: true });
}
console.log(`PDF written: ${path.relative(ROOT, output)} (${Math.round(fs.statSync(output).size / 1024)} KB)`);
