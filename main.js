'use strict';

const {
  Plugin,
  PluginSettingTab,
  Setting,
  Modal,
  Menu,
  ItemView,
  MarkdownView,
  setIcon,
  requestUrl,
  Notice,
  Platform,
} = require('obsidian');

const IS_MOBILE = !!(Platform && Platform.isMobile);

// Obsidian provides the CodeMirror 6 modules at runtime (externalized).
// Loaded lazily/guarded so Reading view still works if they're unavailable.
let CM_VIEW = null;
let CM_STATE = null;
try {
  CM_VIEW = require('@codemirror/view');
  CM_STATE = require('@codemirror/state');
} catch (e) {
  CM_VIEW = null;
  CM_STATE = null;
}

/* ------------------------------------------------------------------ *
 *  Bible book data
 *  fullName -> [abbreviations], plus chapter count for nav bounds.
 * ------------------------------------------------------------------ */
const BOOKS = [
  ['Genesis', ['Gen', 'Ge', 'Gn'], 50],
  ['Exodus', ['Exod', 'Exo', 'Ex'], 40],
  ['Leviticus', ['Lev', 'Lv'], 27],
  ['Numbers', ['Num', 'Nm', 'Nb'], 36],
  ['Deuteronomy', ['Deut', 'Deu', 'Dt'], 34],
  ['Joshua', ['Josh', 'Jos', 'Jsh'], 24],
  ['Judges', ['Judg', 'Jdg', 'Jg'], 21],
  ['Ruth', ['Rth', 'Ru'], 4],
  ['1 Samuel', ['1 Sam', '1Sa', '1 Sm'], 31],
  ['2 Samuel', ['2 Sam', '2Sa', '2 Sm'], 24],
  ['1 Kings', ['1 Kgs', '1 Ki', '1Kin'], 22],
  ['2 Kings', ['2 Kgs', '2 Ki', '2Kin'], 25],
  ['1 Chronicles', ['1 Chr', '1 Chron', '1Ch'], 29],
  ['2 Chronicles', ['2 Chr', '2 Chron', '2Ch'], 36],
  ['Ezra', ['Ezr'], 10],
  ['Nehemiah', ['Neh', 'Ne'], 13],
  ['Esther', ['Est', 'Esth'], 10],
  ['Job', ['Jb'], 42],
  ['Psalms', ['Psalm', 'Pslm', 'Psa', 'Ps', 'Pss'], 150],
  ['Proverbs', ['Prov', 'Prv', 'Pro'], 31],
  ['Ecclesiastes', ['Eccles', 'Eccl', 'Ecc', 'Qoh'], 12],
  ['Song of Solomon', ['Song of Songs', 'Song', 'SOS', 'Canticles'], 8],
  ['Isaiah', ['Isa', 'Is'], 66],
  ['Jeremiah', ['Jer', 'Je'], 52],
  ['Lamentations', ['Lam', 'La'], 5],
  ['Ezekiel', ['Ezek', 'Eze', 'Ezk'], 48],
  ['Daniel', ['Dan', 'Dn'], 12],
  ['Hosea', ['Hos', 'Ho'], 14],
  ['Joel', ['Joe', 'Jl'], 3],
  ['Amos', ['Am'], 9],
  ['Obadiah', ['Obad', 'Oba', 'Ob'], 1],
  ['Jonah', ['Jon', 'Jnh'], 4],
  ['Micah', ['Mic', 'Mc'], 7],
  ['Nahum', ['Nah', 'Na'], 3],
  ['Habakkuk', ['Hab', 'Hb'], 3],
  ['Zephaniah', ['Zeph', 'Zep', 'Zp'], 3],
  ['Haggai', ['Hag', 'Hg'], 2],
  ['Zechariah', ['Zech', 'Zec', 'Zc'], 14],
  ['Malachi', ['Mal', 'Ml'], 4],
  ['Matthew', ['Matt', 'Mat', 'Mt'], 28],
  ['Mark', ['Mrk', 'Mar', 'Mk'], 16],
  ['Luke', ['Luk', 'Lk'], 24],
  ['John', ['Jhn', 'Jn'], 21],
  ['Acts', ['Act', 'Ac'], 28],
  ['Romans', ['Rom', 'Ro', 'Rm'], 16],
  ['1 Corinthians', ['1 Cor', '1 Co'], 16],
  ['2 Corinthians', ['2 Cor', '2 Co'], 13],
  ['Galatians', ['Gal', 'Ga'], 6],
  ['Ephesians', ['Eph', 'Ephes'], 6],
  ['Philippians', ['Phil', 'Php', 'Pp'], 4],
  ['Colossians', ['Col', 'Co'], 4],
  ['1 Thessalonians', ['1 Thess', '1 Thes', '1 Th'], 5],
  ['2 Thessalonians', ['2 Thess', '2 Thes', '2 Th'], 3],
  ['1 Timothy', ['1 Tim', '1 Ti'], 6],
  ['2 Timothy', ['2 Tim', '2 Ti'], 4],
  ['Titus', ['Tit', 'Ti'], 3],
  ['Philemon', ['Philem', 'Phlm', 'Phm'], 1],
  ['Hebrews', ['Heb'], 13],
  ['James', ['Jas', 'Jm'], 5],
  ['1 Peter', ['1 Pet', '1 Pe', '1 Pt'], 5],
  ['2 Peter', ['2 Pet', '2 Pe', '2 Pt'], 3],
  ['1 John', ['1 Jhn', '1 Jn'], 5],
  ['2 John', ['2 Jhn', '2 Jn'], 1],
  ['3 John', ['3 Jhn', '3 Jn'], 1],
  ['Jude', ['Jud', 'Jd'], 1],
  ['Revelation', ['Rev', 'Re', 'Apocalypse'], 22],
];

const ROMAN = { '1': 'I', '2': 'II', '3': 'III' };

// Map of normalized alias -> { canon, chapters }
const ALIAS_MAP = new Map();
// All surface aliases (for building the regex)
const ALL_SURFACE = [];

function norm(s) {
  return s.toLowerCase().replace(/\s+/g, '').replace(/\./g, '');
}

// Canonical book number (1..66) — bolls.life addresses books by number.
const BOOK_NUM = new Map();

BOOKS.forEach(([full, abbrs, chapters], i) => {
  BOOK_NUM.set(full, i + 1);
  const surfaces = new Set([full, ...abbrs]);
  // Add roman-numeral variants for numbered books (1 John -> I John).
  for (const s of [full, ...abbrs]) {
    const m = s.match(/^([123])\s*(.*)$/);
    if (m) surfaces.add(`${ROMAN[m[1]]} ${m[2]}`);
  }
  for (const s of surfaces) {
    ALL_SURFACE.push(s);
    ALIAS_MAP.set(norm(s), { canon: full, chapters });
  }
});

// Longest first so e.g. "Philippians" wins over "Phil", "1 John" over "John".
ALL_SURFACE.sort((a, b) => b.length - a.length);

function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Book part: each alias with flexible internal whitespace.
const BOOK_PART = ALL_SURFACE.map((s) => esc(s).replace(/ /g, '\\s*')).join('|');

// Case-SENSITIVE (no /i): references are virtually always capitalized,
// which avoids matching ordinary words like "job 2 days".
//   group1 = book   group2 = chapter   group3 = start verse   group4 = end verse
const REF_PATTERN =
  `(${BOOK_PART})\\.?\\s*(\\d{1,3})(?::(\\d{1,3})(?:\\s*[-\\u2013\\u2014]\\s*(\\d{1,3}))?)?`;

// A fresh regex per use — a single shared /g regex carries mutable lastIndex,
// which is unsafe across the post-processor, editor builder, and lookup modal.
function newRefRe() {
  return new RegExp(REF_PATTERN, 'g');
}

/* ------------------------------------------------------------------ *
 *  Translations — same list as the Bible Reference plugin.
 *  Public-domain versions come from bible-api.com; everything else
 *  (NIV, NLT, ESV, NKJV, NASB, …) from bolls.life.
 *  src: 'bibleapi' | 'bolls'   gw: BibleGateway version code for the link
 * ------------------------------------------------------------------ */
const BIBLE_API = 'https://bible-api.com/';
const BOLLS_API = 'https://bolls.life/get-text';

const VERSIONS = [
  // English
  { key: 'niv', name: 'New International Version, 1984', lang: 'English', src: 'bolls', gw: 'NIV' },
  { key: 'niv2011', name: 'New International Version, 2011', lang: 'English', src: 'bolls', gw: 'NIV' },
  { key: 'nlt', name: 'New Living Translation, 2015', lang: 'English', src: 'bolls', gw: 'NLT' },
  { key: 'esv', name: 'English Standard Version', lang: 'English', src: 'bolls', gw: 'ESV' },
  { key: 'nkjv', name: 'New King James Version', lang: 'English', src: 'bolls', gw: 'NKJV' },
  { key: 'nasb', name: 'New American Standard Bible (1995)', lang: 'English', src: 'bolls', gw: 'NASB1995' },
  { key: 'amp', name: 'Amplified Bible', lang: 'English', src: 'bolls', gw: 'AMP' },
  { key: 'msg', name: 'The Message', lang: 'English', src: 'bolls', gw: 'MSG' },
  { key: 'net', name: 'New English Translation', lang: 'English', src: 'bolls', gw: 'NET' },
  { key: 'bsb', name: 'Berean Standard Bible', lang: 'English', src: 'bolls', gw: 'BSB' },
  { key: 'nabre', name: 'New American Bible Revised Edition', lang: 'English', src: 'bolls', gw: 'NABRE' },
  { key: 'nrsvce', name: 'New Revised Standard Version Catholic Edition', lang: 'English', src: 'bolls', gw: 'NRSVCE' },
  { key: 'rsv', name: 'Revised Standard Version', lang: 'English', src: 'bolls', gw: 'RSV' },
  { key: 'rsv2ce', name: 'Revised Standard Version, 2nd Catholic Edition', lang: 'English', src: 'bolls', gw: 'RSV' },
  { key: 'njb1985', name: 'New Jerusalem Bible, 1985', lang: 'English', src: 'bolls', gw: 'NJB' },
  { key: 'lsb', name: 'Legacy Standard Bible', lang: 'English', src: 'bolls', gw: 'LSB' },
  { key: 'lsv', name: 'Literal Standard Version', lang: 'English', src: 'bolls', gw: 'LSV' },
  { key: 'mev', name: 'Modern English Version', lang: 'English', src: 'bolls', gw: 'MEV' },
  { key: 'cjb', name: 'Complete Jewish Bible', lang: 'English', src: 'bolls', gw: 'CJB' },
  { key: 'drb', name: 'Douay-Rheims Bible', lang: 'English', src: 'bolls', gw: 'DRA' },
  { key: 'gnv', name: 'Geneva Bible', lang: 'English', src: 'bolls', gw: 'GNV' },
  { key: 'lxxe', name: 'English Translation of the Greek Septuagint', lang: 'English', src: 'bolls', gw: '' },
  { key: 'ylt', name: "Young's Literal Translation", lang: 'English', src: 'bolls', gw: 'YLT' },
  { key: 'web', name: 'World English Bible', lang: 'English', src: 'bibleapi', gw: 'WEB' },
  { key: 'kjv', name: 'King James Version', lang: 'English', src: 'bibleapi', gw: 'KJV' },
  { key: 'bbe', name: 'Bible in Basic English', lang: 'English', src: 'bibleapi', gw: 'BBE' },
  { key: 'oeb-us', name: 'Open English Bible, US Edition', lang: 'English', src: 'bibleapi', gw: 'OEB' },
  // English (UK)
  { key: 'webbe', name: 'World English Bible, British Edition', lang: 'English (UK)', src: 'bibleapi', gw: 'WEBBE' },
  { key: 'oeb-cw', name: 'Open English Bible, Commonwealth Edition', lang: 'English (UK)', src: 'bibleapi', gw: 'OEB' },
  // Latin
  { key: 'clementine', name: 'Clementine Latin Vulgate', lang: 'Latin', src: 'bibleapi', gw: 'VULGATE' },
  // Portuguese
  { key: 'almeida', name: 'João Ferreira de Almeida', lang: 'Portuguese', src: 'bibleapi', gw: '' },
  { key: 'ara', name: 'Almeida Revista e Atualizada 1993', lang: 'Portuguese', src: 'bolls', gw: '' },
  { key: 'naa', name: 'Nova Almeida Atualizada 2017', lang: 'Portuguese', src: 'bolls', gw: '' },
  { key: 'arc09', name: 'Almeida Revista e Corrigida 2009', lang: 'Portuguese', src: 'bolls', gw: '' },
  { key: 'ntlh', name: 'Nova Tradução na Linguagem de Hoje', lang: 'Portuguese', src: 'bolls', gw: '' },
  { key: 'nvipt', name: 'Nova Versão Internacional Português', lang: 'Portuguese', src: 'bolls', gw: '' },
  // German
  { key: 'elb', name: 'Elberfelder Bibel (1871)', lang: 'German', src: 'bolls', gw: '' },
  { key: 'lut', name: 'Luther (1912)', lang: 'German', src: 'bolls', gw: '' },
  { key: 'mb', name: 'Menge-Bibel', lang: 'German', src: 'bolls', gw: '' },
  { key: 'sch', name: 'Schlachter (1951)', lang: 'German', src: 'bolls', gw: '' },
  { key: 's00', name: 'Schlachter (2000)', lang: 'German', src: 'bolls', gw: '' },
  // Greek
  { key: 'lxx', name: 'Septuagint', lang: 'Greek', src: 'bolls', gw: '' },
  { key: 'ntgt', name: 'Greek NT: Tischendorf 8th Ed.', lang: 'Greek', src: 'bolls', gw: '' },
  { key: 'tr', name: 'Elzevir Textus Receptus (1624)', lang: 'Greek', src: 'bolls', gw: '' },
  // Hebrew
  { key: 'wlc', name: 'Westminster Leningrad Codex', lang: 'Hebrew', src: 'bolls', gw: '' },
  { key: 'dhnt', name: "Delitzsch's Hebrew New Testament", lang: 'Hebrew', src: 'bolls', gw: '' },
  // Chinese
  { key: 'cunps', name: 'Chinese Union New Punctuation (Simplified)', lang: 'Chinese', src: 'bolls', gw: '' },
  { key: 'cunp', name: 'Chinese Union New Punctuation', lang: 'Chinese', src: 'bolls', gw: '' },
  { key: 'cuv', name: 'Chinese Union Version (Traditional)', lang: 'Chinese', src: 'bolls', gw: '' },
  // Other public-domain (bible-api.com)
  { key: 'rccv', name: 'Romanian Corrected Cornilescu Version', lang: 'Romanian', src: 'bibleapi', gw: '' },
  { key: 'cherokee', name: 'Cherokee New Testament', lang: 'Cherokee', src: 'bibleapi', gw: '' },
];

const VERSION_MAP = new Map(VERSIONS.map((v) => [v.key, v]));

const DEFAULT_SETTINGS = {
  translation: 'niv2011', // NIV (2011)
  comparison: 'esv',
  follow: false,
  showOn: 'hover', // 'hover' | 'click'
};

// Fixed behavior (not settings): short delay before the hover preview shows,
// and the popover is always an interactive card you can mouse onto.
const HOVER_DELAY = 120;

const READER_VIEW = 'bible-verse-tips-reader';
const CACHE_KEY = 'bible-verse-tips:chapters:v1';
const CACHE_LIMIT = 40;

const LOOKUP_HINT = 'Try Jn3;16 or Jn3:16; Ps23';
// Keep generous abbreviations and alternate punctuation confined to the picker.
const LOOKUP_RE = /^([1-3]?[a-z.\s]*[a-z.])\s*(\d{1,3})(?:(?:\s*[:.]\s*|\s+)(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?)?$/i;
const LOOKUP_BOOKS = new Map(ALIAS_MAP);
for (const [key, canon] of Object.entries({
  pr: 'Proverbs', ep: 'Ephesians', mr: 'Mark', lu: 'Luke', de: 'Deuteronomy',
  '1s': '1 Samuel', '2s': '2 Samuel', '1k': '1 Kings', '2k': '2 Kings',
  '1c': '1 Corinthians', '2c': '2 Corinthians', '1p': '1 Peter', '2p': '2 Peter',
  '1j': '1 John', '2j': '2 John', '3j': '3 John',
})) LOOKUP_BOOKS.set(key, ALIAS_MAP.get(norm(canon)));

function lookupBook(value) {
  const key = norm(value);
  const exact = LOOKUP_BOOKS.get(key);
  if (exact || key.length < 2) return exact;
  const matches = BOOKS.filter(([name]) => norm(name).startsWith(key));
  if (matches.length === 1) return ALIAS_MAP.get(norm(matches[0][0]));
}

function versionLabel(key) {
  if (key === 'niv2011') return 'NIV 2011';
  if (key === 'niv') return 'NIV 1984';
  return key.toUpperCase();
}

function includesVerse(info, verse) {
  if (info.vStart == null) return true;
  const end = info.vEnd ?? info.vStart;
  return verse >= Math.min(info.vStart, end) && verse <= Math.max(info.vStart, end);
}

function chapterInfo(info, chapter) {
  return { canon: info.canon, chapters: info.chapters, chapter,
    vStart: null, vEnd: null, ref: info.canon + ' ' + chapter };
}

function adjacentChapter(info, delta) {
  const chapter = info.chapter + delta;
  if (chapter >= 1 && chapter <= info.chapters) return chapterInfo(info, chapter);
  const book = BOOKS[BOOK_NUM.get(info.canon) - 1 + delta];
  if (!book) return null;
  const [canon, , chapters] = book;
  return chapterInfo({ canon, chapters }, delta > 0 ? 1 : chapters);
}

// Compress consecutive numbers without attributing skipped verses to the quote.
function selectedReference(info, numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const ranges = [];
  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    while (sorted[i + 1] === sorted[i] + 1) i++;
    ranges.push(first === sorted[i] ? String(first) : first + '-' + sorted[i]);
  }
  return info.canon + ' ' + info.chapter + ':' + ranges.join(',');
}

function iconButton(parent, icon, label, action) {
  const button = parent.createEl('button', {
    cls: 'clickable-icon bvt-icon', attr: { 'aria-label': label, type: 'button' },
  });
  setIcon(button, icon);
  button.onclick = action;
  return button;
}

function showMenu(menu, button) {
  const rect = button.getBoundingClientRect();
  menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
}

function passageTitle(parent, info, onClick) {
  const title = parent.createEl('button', {
    cls: 'bvt-chap-title', attr: { 'aria-haspopup': 'dialog', 'aria-label': 'Choose passage, ' + info.ref },
  });
  const name = title.createSpan({ text: info.ref });
  if (info.canon.length > 7) {
    const aliases = BOOKS[BOOK_NUM.get(info.canon) - 1][1];
    const short = aliases.find((alias) => alias.length <= 7);
    name.addClass('bvt-title-full');
    title.createSpan({ cls: 'bvt-title-short',
      text: short.replace(/ /g, '\u00a0') + ' ' + info.ref.slice(info.canon.length + 1) });
  }
  setIcon(title.createSpan({ cls: 'bvt-disclosure' }), 'chevron-down');
  title.onclick = onClick;
  return title;
}

// Both the reader and the clipboard use the same sequence of blocks. Tyndale
// marks paragraphs explicitly. Other sources get a break at a sentence end
// after a few verses, keeping direct speech together where possible.
function passageBlocks(verses) {
  const blocks = [];
  const explicit = verses.some((v) => v.para);
  let block;
  let depth = 0;
  for (const v of verses) {
    if (v.heading) blocks.push({ type: 'heading', text: v.heading });
    if (v.inscription) blocks.push({ type: 'inscription', text: v.inscription });
    if (v.heading || v.inscription || v.para) block = null;
    if (!v.text) continue;
    const lines = v.text.split('\n');
    const type = lines.length > 1 || v.poet ? 'poem' : 'paragraph';
    if (block?.type !== type) {
      block = { type, runs: [] };
      blocks.push(block);
      depth = 0;
    }
    lines.forEach((line, index) => block.runs.push({
      verse: v.verse, first: index === 0, indent: line.startsWith('\t'),
      text: line.replace(/^\t+/, ''),
    }));
    if (type === 'paragraph' && !explicit) {
      depth += (v.text.match(/“/g) || []).length - (v.text.match(/”/g) || []).length;
      const count = block.runs.length;
      if (count >= 3 && /[.!?”"’)]$/.test(v.text) && (depth <= 0 || count >= 8)) block = null;
    }
  }
  return blocks;
}

function exportPassage(reference, verses, version) {
  const citation = reference + ' (' + versionLabel(version) + ')';
  const html = document.createElement('div');
  const markdown = [];
  const plain = [];
  const escape = (text) => text.replace(/[\\*_\x60[\]<>|~]/g, '\\$&');
  for (const block of passageBlocks(verses)) {
    const p = html.createEl('p');
    if (block.text) {
      const heading = block.type === 'heading';
      p.createEl(heading ? 'strong' : 'em', { text: block.text });
      const marker = heading ? '**' : '*';
      markdown.push(marker + escape(block.text) + marker);
      plain.push(block.text);
      continue;
    }
    const poem = block.type === 'poem';
    const lines = [];
    const md = [];
    block.runs.forEach((run, i) => {
      if (i && poem) p.createEl('br');
      if (i && !poem) p.appendText(' ');
      // Em spaces survive Markdown parsing without creating a code block.
      const indent = poem ? '\u2003'.repeat(run.indent ? 2 : 1) : '';
      p.appendText(indent);
      let number = '';
      if (verses.length > 1 && run.first) {
        p.createEl('sup', { text: String(run.verse) });
        p.appendText('\u2009');
        number = String(run.verse).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d]) + '\u2009';
      }
      p.appendText(run.text);
      lines.push(indent + number + run.text);
      md.push(indent + number + escape(run.text));
    });
    plain.push(lines.join(poem ? '\n' : ' '));
    markdown.push(md.join(poem ? '  \n' : ' '));
  }
  const credit = '— ' + citation;
  html.createEl('p').createEl('em', { text: credit });
  const body = markdown.join('\n\n');
  return {
    html: html.outerHTML,
    plain: plain.join('\n\n') + '\n\n' + credit,
    markdown: body + '\n\n*' + credit + '*',
    callout: '> [!quote] ' + citation + '\n' +
      body.split('\n').map((line) => line ? '> ' + line : '>').join('\n'),
  };
}

async function copyPassage(formats) {
  const clipboard = navigator.clipboard;
  if (clipboard?.write && window.ClipboardItem) {
    try {
      await clipboard.write([new window.ClipboardItem({
        'text/html': new window.Blob([formats.html], { type: 'text/html' }),
        'text/plain': new window.Blob([formats.plain], { type: 'text/plain' }),
      })]);
      new Notice('Passage copied.');
      return;
    } catch {
      // Some mobile webviews support only text.
    }
  }
  try {
    await clipboard.writeText(formats.plain);
    new Notice('Passage copied.');
  } catch {
    new Notice('Could not access the clipboard.');
  }
}

// Decode the handful of entities bolls returns.
function decodeEntities(t) {
  return t
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

// Words allowed lowercase inside a Title Case heading.
const HEADING_SMALL_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'is',
  'of', 'on', 'or', 'over', 'the', 'to', 'with',
]);

// NIV(1984)-style headings arrive inline: "The Word Became Flesh<br/>In the
// beginning…". A heading line is short Title Case with no end punctuation —
// which poetry lines ("Even though I walk", "he restores my soul.") are not.
function isHeadingLine(line) {
  if (!line || line.length > 48) return false;
  if (/[.,;:!?”"’]$/.test(line)) return false;
  if (!/^[A-Z0-9“‘]/.test(line)) return false;
  for (const w of line.split(' ')) {
    const c = w.replace(/^[“”"'‘’(]+/, '').charAt(0);
    if (!c) return false;
    if (!/[A-Z0-9]/.test(c) && !HEADING_SMALL_WORDS.has(w.toLowerCase()))
      return false;
  }
  return true;
}

// Normalize a raw verse (bolls HTML or bible-api plain text) into
// { heading, text } — text keeps '\n' where the source marks poetry
// line breaks; heading is a section title to render above the verse.
function parseVerseText(raw) {
  let t = raw || '';
  // Strong's numbers / footnote markers carry no display text.
  t = t.replace(/<S>[^<]*<\/S>/gi, '').replace(/<sup>[^<]*<\/sup>/gi, '');
  t = t.replace(/<br\s*\/?>/gi, '\n');
  // Explicit heading (e.g. NIV 2011 psalm titles: "<b>A psalm of David.</b>").
  let heading = null;
  const b = t.match(/^\s*<b>([^<]+)<\/b>\s*/i);
  if (b) {
    heading = decodeEntities(b[1]).replace(/\s+/g, ' ').trim();
    t = t.slice(b[0].length);
  }
  t = t.replace(/<[^>]*>/g, '');
  t = decodeEntities(t);
  t = t
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (!heading) {
    const nl = t.indexOf('\n');
    if (nl > 0) {
      const first = t.slice(0, nl).trim();
      if (isHeadingLine(first)) {
        heading = first;
        t = t.slice(nl + 1).trim();
      }
    }
  }
  return { heading, text: t };
}

/* ------------------------------------------------------------------ *
 *  NLT — Tyndale's official API (api.nlt.to) returns the publisher's
 *  full markup: real section headings, paragraph breaks, and poetry
 *  indentation — the same structure Bible Gateway renders. Parsed into
 *  the shared verse model: heading, para (verse starts a new
 *  paragraph/stanza), '\n' poetry lines, leading '\t' = deeper indent.
 * ------------------------------------------------------------------ */
const NLT_API = 'https://api.nlt.to/api/passages';
// Tyndale's public sample key; register a personal one at api.nlt.to.
const NLT_KEY = 'TEST';

// Remove <span class="cls">…</span> including nested spans (footnote
// bodies contain inner spans, so a non-greedy regex would cut short).
function stripBalancedSpan(html, cls) {
  const open = new RegExp('<span class="' + cls + '"[^>]*>', 'i');
  let m;
  while ((m = open.exec(html))) {
    const re = /<\/?span\b[^>]*>/gi;
    re.lastIndex = m.index + m[0].length;
    let depth = 1;
    let t = null;
    while (depth > 0 && (t = re.exec(html)))
      depth += t[0][1] === '/' ? -1 : 1;
    const end = t ? t.index + t[0].length : html.length;
    html = html.slice(0, m.index) + html.slice(end);
  }
  return html;
}

function parseNltChapter(html) {
  const verses = [];
  const re = /<verse_export[^>]*\bvn="(\d+)"[^>]*>([\s\S]*?)<\/verse_export>/g;
  let m;
  while ((m = re.exec(html))) {
    const verse = parseInt(m[1], 10);
    // Collapse the source's own formatting whitespace first — only the
    // markers we insert below may carry line/paragraph meaning.
    let seg = m[2].replace(/\s+/g, ' ');
    // Section heading (h3/h4 "subhead") or psalm inscription ("psa-title").
    const cleanFrag = (s) =>
      decodeEntities(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
    const sub = seg.match(/<h[1-6] class="subhead">([\s\S]*?)<\/h[1-6]>/i);
    const psa = seg.match(/<p class="psa-title">([\s\S]*?)<\/p>/i);
    const heading = sub ? cleanFrag(sub[1]) : null;
    // Psalm inscriptions ("A psalm of David.") render as an italic line.
    const inscription = psa ? cleanFrag(psa[1]) : null;
    seg = seg
      .replace(/<h[1-6][\s\S]*?<\/h[1-6]>/gi, '') // headings & chapter numbers
      .replace(/<p class="psa-title">[\s\S]*?<\/p>/gi, '')
      .replace(/<a class="a-tn">[\s\S]*?<\/a>/gi, ''); // footnote asterisks
    seg = stripBalancedSpan(seg, 'tn'); // footnote bodies
    seg = seg
      .replace(/<span class="vn">[^<]*<\/span>/gi, '')
      // Map the NLT paragraph classes onto our markers: body*/sp*/"-sp"
      // start a paragraph or stanza (\u2029); poetN opens a line, with
      // tabs marking indent depth.
      .replace(/<p class="([^"]*)"[^>]*>/gi, (_all, cls) => {
        let out = '';
        if (/^body/.test(cls) || /(^|-)sp$/.test(cls) || /-sp(-|$)/.test(cls))
          out = '\u2029';
        if (/^poet/.test(cls)) {
          const lvl = parseInt((cls.match(/^poet(\d)/) || [])[1] || '1', 10);
          out += '\n' + '\t'.repeat(Math.max(0, Math.min(2, lvl - 1)));
        } else if (!out) {
          out = '\u2029';
        }
        return out;
      })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, '');
    seg = decodeEntities(seg)
      .replace(/[ \u00A0]+/g, ' ')
      .replace(/ ?([\n\u2029\t]) ?/g, '$1');
    const para = /^[\n ]*\u2029/.test(seg);
    const poet = /^[ \u2029]*\n/.test(seg); // verse opens as a poetry line
    seg = seg
      .replace(/^[\n \u2029]+/, '')
      .replace(/\u2029/g, '\n') // rare mid-verse paragraph → line break
      .replace(/\n{2,}/g, '\n')
      .replace(/[\n\t ]+$/, '');
    verses.push({ verse, heading, inscription, text: seg, para, poet });
  }
  return verses;
}

/* ------------------------------------------------------------------ *
 *  Live Preview / source editor decorations (CodeMirror 6)
 * ------------------------------------------------------------------ */
function buildEditorExtension(plugin) {
  const { ViewPlugin, Decoration } = CM_VIEW;
  const { RangeSetBuilder } = CM_STATE;

  function build(view) {
    const builder = new RangeSetBuilder();
    // visibleRanges are sorted ascending and each slice is scanned left to
    // right, so builder.add() always receives ranges in ascending order.
    for (const { from, to } of view.visibleRanges) {
      const text = view.state.doc.sliceString(from, to);
      const re = newRefRe();
      let m;
      while ((m = re.exec(text))) {
        const info = plugin.parseMatch(m);
        if (!info) continue;
        const start = from + m.index;
        const end = start + m[0].length;
        const attributes = {
          'data-canon': info.canon,
          'data-chapter': String(info.chapter),
          'data-chapters': String(info.chapters),
          'data-ref': info.ref,
        };
        if (info.vStart != null) attributes['data-vstart'] = String(info.vStart);
        if (info.vEnd != null) attributes['data-vend'] = String(info.vEnd);
        builder.add(start, end, Decoration.mark({ class: 'bvt-ref', attributes }));
      }
    }
    return builder.finish();
  }

  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = build(view);
      }
      update(u) {
        if (u.docChanged || u.viewportChanged) this.decorations = build(u.view);
        if (u.selectionSet || u.docChanged) plugin.followCursor(u.view);
      }
    },
    { decorations: (v) => v.decorations }
  );
}

/* ------------------------------------------------------------------ */

module.exports = class BibleVerseTips extends Plugin {
  async onload() {
    // Pick only current keys so stale settings from old versions fall away.
    const saved = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.settings = {
      translation: VERSION_MAP.has(saved.translation) ? saved.translation : DEFAULT_SETTINGS.translation,
      comparison: VERSION_MAP.has(saved.comparison) ? saved.comparison : DEFAULT_SETTINGS.comparison,
      showOn: saved.showOn,
      follow: !!saved.follow,
    };
    this.recent = [];
    this.pending = new Map();
    this.cache = this.readCache();
    this.registerView(READER_VIEW, (leaf) => new BibleReaderView(leaf, this));
    const rememberNote = () => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (view) this.lastNote = view;
    };
    rememberNote();
    this.registerEvent(this.app.workspace.on('active-leaf-change', rememberNote));

    this.addSettingTab(new BibleVerseSettingsTab(this.app, this));

    // Single shared popover element.
    this.popover = document.body.createDiv({ cls: 'bvt-popover' });
    this.popover.inert = true;
    if (IS_MOBILE) this.setupSheet();
    this.popover.addEventListener('mouseenter', () => {
      // Mousing onto the popover keeps it open so the translation selector
      // and passage actions can be reached.
      this.popHovered = true;
    });
    this.popover.addEventListener('mouseleave', () => {
      this.popHovered = false;
      if (!IS_MOBILE) this.scheduleHide();
    });

    // Reading view.
    this.registerMarkdownPostProcessor((el) => this.processElement(el));

    // Live Preview / source editor.
    if (CM_VIEW && CM_STATE) {
      try {
        this.registerEditorExtension(buildEditorExtension(this));
      } catch (e) {
        console.error('Bible Verse Tips: editor extension failed', e);
      }
    }

    // Delegated events — one set of handlers covers reference spans in both
    // Reading view and the editor (CodeMirror decoration spans).
    // Hover is desktop-only (mobile has no hover).
    if (!IS_MOBILE) {
      // Keep the insertion point in the note when a reference opens the reader.
      // Alt-click lets CodeMirror place the caret inside the reference instead.
      this.registerDomEvent(document, 'mousedown', (e) => {
        if (e.button !== 0 || e.altKey || !e.target.closest?.('.cm-content .bvt-ref')) return;
        e.preventDefault();
        e.stopPropagation();
      }, true);
      this.registerDomEvent(document, 'mouseover', (e) => {
        if (this.settings.showOn !== 'hover') return;
        const el = e.target.closest && e.target.closest('.bvt-ref');
        if (!el || el === this._hoverEl) return;
        this._hoverEl = el;
        const info = this.readInfo(el);
        if (info) this.scheduleShow(el, info);
      });
      this.registerDomEvent(document, 'mouseout', (e) => {
        if (this.settings.showOn !== 'hover') return;
        const el = e.target.closest && e.target.closest('.bvt-ref');
        if (!el || el !== this._hoverEl) return;
        if (e.relatedTarget && el.contains(e.relatedTarget)) return;
        this._hoverEl = null;
        this.refHovered = false;
        this.scheduleHide();
      });
    }

    this.registerDomEvent(document, 'click', (e) => {
      const el = e.target.closest && e.target.closest('.bvt-ref');
      if (!el || e.altKey) {
        // Tap/click anywhere else dismisses an open preview.
        if (
          this.popover.classList.contains('bvt-show') &&
          !this.popover.contains(e.target)
        )
          this.hidePopover();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const info = this.readInfo(el);
      if (!info) return;
      if (IS_MOBILE || this.settings.showOn === 'click') this.showPopover(el, info);
      else this.openChapter(info);
    });

    this.registerDomEvent(document, 'keydown', (e) => {
      if (e.key === 'Escape' && this.popover.classList.contains('bvt-show')) {
        this.hidePopover();
      } else if (e.key === 'Enter' && e.target.matches?.('.bvt-ref[role="link"]')) {
        e.preventDefault();
        e.target.click();
      }
    });

    // Keep the popover pinned to its reference while scrolling; only close it
    // once the reference itself scrolls off screen. Ignore scrolls that happen
    // inside the popover (so you can scroll long passages).
    this.registerDomEvent(
      window,
      'scroll',
      (e) => {
        if (IS_MOBILE || !this.popover.classList.contains('bvt-show')) return;
        if (this.popover.contains(e.target)) return;
        const t = this._popTarget;
        if (!t || !t.isConnected) return this.hidePopover();
        const r = t.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight) return this.hidePopover();
        this.positionPopover(t);
      },
      true
    );

    this.registerEvent(this.app.workspace.on('layout-change', () => {
      if (!IS_MOBILE) this.hidePopover();
    }));

    // Command: open a chapter / look up a reference manually.
    this.addCommand({
      id: 'open-reference',
      name: 'Open reference',
      callback: () => new LookupModal(this.app, this).open(),
    });
    this.addCommand({
      id: 'open-at-cursor',
      name: 'Open reference under cursor',
      editorCallback: (editor) => {
        const pos = editor.getCursor();
        const info = this.atCursor(editor.getLine(pos.line), pos.ch, true);
        if (info) this.openChapter(info);
        else new Notice('Place the cursor on a Bible reference.');
      },
    });
    if (!IS_MOBILE) this.addCommand({
      id: 'toggle-follow',
      name: 'Toggle follow cursor',
      callback: () => this.setFollow(!this.settings.follow),
    });
  }

  onunload() {
    this.unloaded = true;
    clearTimeout(this._followT);
    this.sheetBackdrop?.remove();
    clearTimeout(this._hideT);
    this.hidePopover();
    if (this.popover) this.popover.remove();
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  /* --------------------------- detection --------------------------- */

  processElement(root) {
    const SKIP = new Set(['A', 'CODE', 'PRE', 'SCRIPT', 'STYLE', 'TEXTAREA']);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        if (!node.nodeValue || !/\d/.test(node.nodeValue))
          return NodeFilter.FILTER_REJECT;
        let p = node.parentElement;
        while (p && p !== root) {
          if (SKIP.has(p.tagName) || p.classList.contains('bvt-ref'))
            return NodeFilter.FILTER_REJECT;
          p = p.parentElement;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const targets = [];
    let n;
    while ((n = walker.nextNode())) targets.push(n);
    for (const node of targets) this.replaceInTextNode(node);
  }

  replaceInTextNode(node) {
    const text = node.nodeValue;
    const re = newRefRe();
    let match;
    let last = 0;
    let frag = null;

    while ((match = re.exec(text))) {
      const info = this.parseMatch(match);
      if (!info) continue;
      if (!frag) frag = document.createDocumentFragment();
      if (match.index > last)
        frag.appendChild(document.createTextNode(text.slice(last, match.index)));
      frag.appendChild(this.createRef(match[0], info));
      last = match.index + match[0].length;
    }

    if (frag) {
      if (last < text.length)
        frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    }
  }

  parseMatch(match, entry = ALIAS_MAP.get(norm(match[1]))) {
    if (!entry) return null;
    const chapter = parseInt(match[2], 10);
    const vStart = match[3] ? parseInt(match[3], 10) : null;
    const vEnd = match[4] ? parseInt(match[4], 10) : null;
    if (!chapter || chapter > entry.chapters || vStart === 0 || vEnd === 0) return null;
    let ref = `${entry.canon} ${chapter}`;
    if (vStart != null) {
      ref += `:${vStart}`;
      if (vEnd != null) ref += `-${vEnd}`;
    }
    return {
      canon: entry.canon,
      chapters: entry.chapters,
      chapter,
      vStart,
      vEnd,
      ref,
    };
  }

  lookup(value) {
    const parts = value.replace(/：/g, ':').split(/[;；]/).map(part => part.trim());
    const passages = new Map();
    let previous;
    for (let i = 0; i < parts.length; i++) {
      let part = parts[i];
      if (!part) return null;
      // A following chapter:verse can reuse the previous book.
      if (previous && /^\d{1,3}(?:\s*[:.]|$)/.test(part)) part = previous.canon + ' ' + part;
      const match = LOOKUP_RE.exec(part);
      if (!match) return null;
      // A bare number or range directly after a chapter means Jn3;16-18.
      // A new book or chapter:verse starts the next passage instead.
      if (!match[3] && i + 1 < parts.length) {
        const verse = /^(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?$/.exec(parts[i + 1]);
        if (verse) {
          match[3] = verse[1];
          match[4] = verse[2];
          i++;
        }
      }
      previous = this.parseMatch(match, lookupBook(match[1]));
      if (!previous) return null;
      passages.set(previous.ref, previous);
    }
    const entries = [...passages.values()];
    return entries.length > 1 ? { ...entries[0], passages: entries } : entries[0];
  }

  atCursor(line, ch, insensitive = false) {
    const re = insensitive ? new RegExp(REF_PATTERN, 'gi') : newRefRe();
    let match;
    while ((match = re.exec(line))) {
      if (match.index > ch) break;
      if (match.index + match[0].length >= ch && !/\w/.test(line[match.index - 1] || ''))
        return this.parseMatch(match);
    }
    return null;
  }

  setFollow(enabled) {
    clearTimeout(this._followT);
    this.settings.follow = enabled;
    this.saveSettings();
    new Notice(enabled ? 'Bible reader follows the cursor.' : 'Follow cursor off.');
  }

  followCursor(view) {
    if (IS_MOBILE || !this.settings.follow || !view.hasFocus) return;
    clearTimeout(this._followT);
    this._followT = setTimeout(() => {
      if (!view.hasFocus || this.reader?.pinned) return;
      const { main } = view.state.selection;
      if (!main.empty) return;
      const line = view.state.doc.lineAt(main.head);
      const info = this.atCursor(line.text, main.head - line.from);
      if (info && this.reader?.info?.ref !== info.ref) this.openChapter(info, true);
    }, 450);
  }

  createRef(display, info) {
    const a = document.createElement('span');
    a.className = 'bvt-ref';
    a.textContent = display;
    a.setAttribute('role', 'link');
    a.tabIndex = 0;
    a.dataset.canon = info.canon;
    a.dataset.chapter = String(info.chapter);
    a.dataset.chapters = String(info.chapters);
    a.dataset.ref = info.ref;
    if (info.vStart != null) a.dataset.vstart = String(info.vStart);
    if (info.vEnd != null) a.dataset.vend = String(info.vEnd);
    // Events are handled via delegation in onload().
    return a;
  }

  // Reconstruct reference info from a span's data attributes (works for both
  // Reading-view spans and editor decoration spans).
  readInfo(el) {
    const ds = el.dataset;
    if (!ds || !ds.ref) return null;
    return {
      canon: ds.canon,
      chapter: parseInt(ds.chapter, 10),
      chapters: parseInt(ds.chapters, 10),
      vStart: ds.vstart ? parseInt(ds.vstart, 10) : null,
      vEnd: ds.vend ? parseInt(ds.vend, 10) : null,
      ref: ds.ref,
    };
  }

  /* --------------------------- popover ----------------------------- */

  scheduleShow(target, info) {
    this.refHovered = true;
    clearTimeout(this._showT);
    clearTimeout(this._hideT);
    this._showT = setTimeout(() => this.showPopover(target, info), HOVER_DELAY);
  }

  scheduleHide() {
    clearTimeout(this._hideT);
    this._hideT = setTimeout(() => {
      if (!this.popHovered && !this.refHovered) this.hidePopover();
    }, 260);
  }

  hidePopover() {
    clearTimeout(this._showT);
    this.popHovered = false;
    this.popover.inert = true;
    if (this.sheetBackdrop) this.sheetBackdrop.hidden = true;
    this.popover.classList.remove('bvt-show');
    this._popToken = null;
    this._popTarget = null;
  }

  setupSheet() {
    this.popover.addClass('bvt-sheet');
    this.sheetBackdrop = document.body.createDiv({ cls: 'bvt-backdrop' });
    this.sheetBackdrop.hidden = true;
    let start = null;
    this.popover.addEventListener('touchstart', (e) => {
      const body = e.target.closest('.bvt-pop-body');
      // A scrollable excerpt keeps normal scrolling. The handle always works.
      start = e.touches.length === 1 && (!body || body.scrollHeight <= body.clientHeight)
        ? e.touches[0].clientY : null;
    }, { passive: true });
    this.popover.addEventListener('touchend', (e) => {
      if (start == null || !this._popToken) return;
      const dy = e.changedTouches[0].clientY - start;
      start = null;
      if (dy < -45) this.openChapter(this._popInfo);
      if (dy > 45) this.hidePopover();
    }, { passive: true });
  }

  buildVersionSelect(version, onChange, exclude) {
    const sel = document.createElement('select');
    sel.className = 'bvt-pop-select';
    sel.setAttr('aria-label', exclude ? 'Comparison translation' : 'Translation');
    let group = null;
    let lastLang = null;
    for (const v of VERSIONS) {
      if (v.key === exclude) continue;
      if (v.lang !== lastLang) {
        group = sel.createEl('optgroup');
        group.label = v.lang;
        lastLang = v.lang;
      }
      const opt = group.createEl('option', { text: versionLabel(v.key) });
      opt.value = v.key;
      opt.title = v.name;
    }
    sel.value = version;
    sel.onclick = (e) => e.stopPropagation();
    sel.onchange = () => onChange(sel.value);
    return sel;
  }

  async showPopover(target, info) {
    const token = {};
    this._popToken = token;
    this._popTarget = target;
    this._popInfo = info;
    const version = this.settings.translation;
    const pop = this.popover;
    pop.empty();
    pop.inert = false;
    if (IS_MOBILE) {
      this.sheetBackdrop.hidden = false;
      const handle = pop.createEl('button', {
        cls: 'bvt-handle', attr: { 'aria-label': 'Open chapter in sidebar' },
      });
      handle.onclick = () => this.openChapter(info);
    }

    const head = pop.createDiv({ cls: 'bvt-pop-ref' });
    passageTitle(head, info, () => {
      this.hidePopover();
      new LookupModal(this.app, this, info).open();
    });
    // Switch translation right here; re-render in the chosen version.
    head.appendChild(this.buildVersionSelect(version, (key) => {
      this.settings.translation = key;
      this.saveSettings();
      this.showPopover(target, info);
    }));

    const body = pop.createDiv({ cls: 'bvt-pop-body' });
    body.setText('Loading…');

    const foot = pop.createDiv({ cls: 'bvt-pop-footer' });

    this.positionPopover(target);
    pop.classList.add('bvt-show');

    try {
      const verses = await this.fetchChapter(info.canon, info.chapter, version);
      if (this._popToken !== token) return;
      const show = verses.filter((v) => includesVerse(info, v.verse));
      body.empty();
      this.renderPassage(body, foot, info, show, version);
      this.positionPopover(target);
    } catch (err) {
      if (this._popToken !== token) return;
      body.setText('Could not load this passage.');
    }
  }

  positionPopover(target) {
    if (IS_MOBILE) return;
    const pop = this.popover;
    const r = target.getBoundingClientRect();
    // measure (clamp width so it fits narrow phone screens)
    pop.style.maxWidth = Math.min(380, window.innerWidth - 16) + 'px';
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    const margin = 8;
    let left = r.left;
    if (left + pw > window.innerWidth - margin)
      left = window.innerWidth - margin - pw;
    if (left < margin) left = margin;

    let top = r.bottom + 6;
    if (top + ph > window.innerHeight - margin && r.top - ph - 6 > margin)
      top = r.top - ph - 6; // flip above
    pop.style.left = `${Math.round(left)}px`;
    top = Math.max(margin, Math.min(top, window.innerHeight - ph - margin));
    pop.style.top = `${Math.round(top)}px`;
  }

  renderPassage(body, toolbar, info, verses, version, selection) {
    const initial = verses.filter((v) => includesVerse(info, v.verse));
    if (selection && !initial.some((v) => v.text)) {
      body.createDiv({ cls: 'bvt-version', text: 'Verse unavailable in this translation.' });
    }
    const targets = this.renderVerses(body, verses, !!selection || verses.length > 1, selection ? info : null);
    if (!targets.length) return;

    const actions = this.addActions(toolbar, version);
    const hasTextSelection = () => {
      const range = body.ownerDocument.getSelection();
      return range?.rangeCount && !range.isCollapsed && range.getRangeAt(0).intersectsNode(body);
    };
    // One keyboard stop per passage. Pointer and keyboard use the same verse,
    // including its number and all continuation lines.
    let current = targets.find(el => selection?.numbers.has(Number(el.dataset.verse)))
      || targets.find(el => el.classList.contains('bvt-highlight')) || targets[0];
    current.tabIndex = 0;
    const focusVerse = (verse, scroll = false) => {
      current.tabIndex = -1;
      current = verse;
      current.tabIndex = 0;
      current.focus({ preventScroll: !scroll });
    };
    const activate = (span, insert) => {
      const number = Number(span.dataset.verse);
      if (insert) {
        const ref = selectedReference(info, [number]);
        const verse = verses.filter(v => v.verse === number);
        this.insert(exportPassage(ref, verse, version).markdown);
      } else if (!selection) {
        this.openChapter({ ...info, vStart: number, vEnd: null, ref: selectedReference(info, [number]) });
      } else {
        if (!selection.numbers.delete(number)) selection.numbers.add(number);
        selection.refresh();
        focusVerse(span);
      }
    };
    body.addEventListener('click', (event) => {
      const span = event.target.closest('.bvt-verse');
      if (span && event.detail <= 1 && !hasTextSelection()) activate(span, event.altKey);
    });
    body.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.isComposing || hasTextSelection()) return;
      const span = event.target.closest('.bvt-verse');
      if (!span) return;
      if (event.key === 'Enter' || event.key === ' ') {
        if (!event.repeat) activate(span, event.altKey);
      } else if (!event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        const next = targets[targets.indexOf(span) + (event.key === 'ArrowUp' ? -1 : 1)];
        if (next) focusVerse(next, true);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });

    if (!selection) {
      actions.update(info.ref, initial, false, info.vStart == null);
      body.tabIndex = targets.length > 1 ? 0 : -1;
      body.addEventListener('keydown', (event) => {
        if (event.target !== body || event.key !== 'Enter' || hasTextSelection()) return;
        event.preventDefault();
        this.openChapter(info);
      });
      return;
    }

    // Both translations share verse numbers. Each exports its own text and
    // cites only the verses actually present in that translation.
    const { numbers } = selection;
    const update = () => {
      body.classList.toggle('bvt-selecting', numbers.size > 0);
      for (const span of targets) {
        const selected = numbers.has(Number(span.dataset.verse));
        span.classList.toggle('bvt-selected', selected);
        span.setAttr('aria-pressed', String(selected));
      }
      if (numbers.size) {
        const selected = verses.filter((v) => numbers.has(v.verse) && v.text);
        const available = new Set(selected.map(v => v.verse));
        const ref = available.size ? selectedReference(info, available) : info.ref;
        actions.update(ref, selected, true);
      } else {
        actions.update(info.ref, initial, false, info.vStart == null);
      }
    };
    selection.updates.push(update);
    update();
    body.addEventListener('keydown', (event) => {
      if (!numbers.size || hasTextSelection()) return;
      if (event.key === 'Escape') {
        numbers.clear();
        selection.refresh();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
        actions.copy();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });
  }

  renderVerses(container, verses, showNumbers, info) {
    const targets = [];
    if (!verses.length) container.setText('No text.');
    for (const block of passageBlocks(verses)) {
      if (block.text) {
        container.createDiv({ cls: block.type === 'heading' ? 'bvt-h' : 'bvt-inscr', text: block.text });
        continue;
      }
      const poem = block.type === 'poem';
      const group = container.createDiv({ cls: poem ? 'bvt-poem' : 'bvt-p' });
      let span;
      for (const run of block.runs) {
        if (run.first) {
          if (!poem && span) group.appendText(' ');
          span = group.createSpan({ cls: 'bvt-verse', attr: { role: info ? 'button' : 'link' } });
          span.dataset.verse = String(run.verse);
          if (info?.vStart != null && includesVerse(info, run.verse)) span.addClass('bvt-highlight');
          span.tabIndex = -1;
          targets.push(span);
        }
        const text = poem ? span.createSpan({
          cls: run.indent ? 'bvt-line bvt-line-in' : 'bvt-line',
        }).createSpan({ cls: 'bvt-line-text' }) : span;
        if (showNumbers && run.first) text.createEl('sup', { cls: 'bvt-vn', text: run.verse + '\u202f' });
        text.appendText(run.text);
      }
    }
    return targets;
  }

  /* --------------------------- chapter ----------------------------- */

  get reader() {
    return this.app.workspace.getLeavesOfType(READER_VIEW)[0]?.view.reader;
  }

  remember({ passages, ...info }) {
    this.recent = [info, ...this.recent.filter((r) => r.ref !== info.ref)].slice(0, 12);
  }

  async revealReader(leaf) {
    const workspace = this.app.workspace;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      if (!leaf) throw new Error('No sidebar available');
      await leaf.setViewState({ type: READER_VIEW, active: false });
    }
    if (workspace.revealLeaf) await workspace.revealLeaf(leaf);
    else {
      // Compatibility with older Obsidian versions without revealLeaf.
      const previous = workspace.getActiveViewOfType(MarkdownView);
      workspace.rightSplit.expand();
      workspace.setActiveLeaf(leaf, { focus: false });
      if (previous) workspace.setActiveLeaf(previous.leaf, { focus: false });
    }
    return leaf.view.reader;
  }

  async openChapter(info, automatic = false) {
    if (!automatic) {
      clearTimeout(this._followT);
      this.hidePopover();
    }
    const request = {};
    this.openRequest = request;
    const workspace = this.app.workspace;
    try {
      // Wait for a pending leaf to finish loading before choosing a tab.
      // Deferred views can reveal their pinned state only after opening.
      if (this.opening) await this.opening;
      if (request !== this.openRequest || this.unloaded) return;
      const leaves = workspace.getLeavesOfType(READER_VIEW);
      const matching = leaves.find(leaf => leaf.view.reader?.info?.ref === info.ref &&
        !(info.passages && leaf.view.reader.pinned));
      const leaf = matching || leaves.find(leaf => !leaf.view.reader?.pinned);
      if (automatic && !leaf && leaves.length) return;
      this.opening = this.revealReader(leaf).finally(() => { this.opening = null; });
      const reader = await this.opening;
      if (request !== this.openRequest || this.unloaded) return;
      if (automatic && !this.settings.follow) return;
      if (reader.pinned) {
        if (leaf && !automatic && (info.passages || reader.info?.ref !== info.ref)) return this.openChapter(info);
        return;
      }
      reader.setPrimary(this.settings.translation);
      reader.go(info);
    } catch (err) {
      if (request !== this.openRequest || this.unloaded) return;
      console.error('Bible Verse Tips: sidebar unavailable', err);
      if (!automatic) new Notice('Could not open the Bible sidebar.');
    }
  }

  addActions(parent, version) {
    let ref, verses;
    const formats = () => exportPassage(ref, verses, version);
    const actions = parent.createDiv({ cls: 'bvt-actions' });
    const copy = () => {
      if (!actions.hidden) return copyPassage(formats());
    };
    const copyButton = iconButton(actions, 'copy', 'Copy passage', copy);
    const caption = copyButton.createSpan();
    const insert = actions.createEl('button', {
      cls: 'bvt-insert', attr: { type: 'button' },
    });
    const callout = () => this.insert(formats().callout);
    const options = (event) => {
      event.preventDefault();
      event.stopPropagation();
      const menu = new Menu();
      if (IS_MOBILE) menu.addItem((item) => item.setTitle('Insert ' + ref)
        .setIcon('text-cursor-input').onClick(() => this.insert(formats().markdown)));
      menu.addItem((item) => item.setTitle('Insert as callout').setIcon('quote').onClick(callout));
      showMenu(menu, insert);
    };
    insert.oncontextmenu = options;
    if (IS_MOBILE) insert.setAttr('aria-haspopup', 'menu');
    else insert.title = 'Shift-click to insert as a callout';
    insert.onclick = (event) => {
      if (event.shiftKey) callout();
      else if (IS_MOBILE) options(event);
      else this.insert(formats().markdown);
    };
    return {
      copy,
      update(reference, passage, selected, chapter = false) {
        ref = reference;
        verses = passage;
        actions.hidden = !verses.some((v) => v.text);
        actions.classList.toggle('bvt-has-selection', selected);
        caption.hidden = !selected;
        caption.setText(selected ? 'Copy' : '');
        copyButton.setAttr('aria-label', 'Copy ' + ref);
        insert.setAttr('aria-label', 'Insert ' + ref);
        insert.setText(chapter ? 'Insert chapter' : 'Insert');
      },
    };
  }

  insert(text) {
    const workspace = this.app.workspace;
    const note = workspace.getActiveViewOfType(MarkdownView) || this.lastNote;
    if (!note?.file || note.leaf.view !== note || note.getMode() !== 'source' ||
        !workspace.getLeavesOfType('markdown').includes(note.leaf)) {
      new Notice('Open a note in editing mode to insert a passage.');
      return;
    }
    const editor = note.editor;
    const pos = editor.getCursor();
    const line = editor.getLine(pos.line);
    // Never replace a selection. Keep both halves of the current line intact.
    const before = line.slice(0, pos.ch) || (pos.line && editor.getLine(pos.line - 1));
    const after = line.slice(pos.ch) ||
      (pos.line + 1 < editor.lineCount() && editor.getLine(pos.line + 1));
    if (before) text = (pos.ch ? '\n\n' : '\n') + text;
    text += after && pos.ch < line.length ? '\n\n' : '\n';
    const end = editor.posToOffset(pos) + text.length;
    editor.replaceRange(text, pos);
    editor.setCursor(editor.offsetToPos(end));
    this.hidePopover();
    workspace.setActiveLeaf(note.leaf, { focus: true });
    editor.focus();
  }

  // Keep a bounded cache per vault on this device, separate from synced settings.
  readCache() {
    try {
      const entries = this.app.loadLocalStorage
        ? this.app.loadLocalStorage(CACHE_KEY)
        : JSON.parse(localStorage.getItem(CACHE_KEY + ':' + this.app.vault.getName()));
      return new Map((entries || []).slice(-CACHE_LIMIT).filter(([key, verses]) =>
        typeof key === 'string' && Array.isArray(verses) && verses.length &&
        verses.every((v) => Number.isInteger(v.verse) && typeof v.text === 'string')));
    } catch {
      return new Map();
    }
  }

  persistCache() {
    const entries = this.cache.size ? [...this.cache] : null;
    try {
      if (this.app.saveLocalStorage) this.app.saveLocalStorage(CACHE_KEY, entries);
      else {
        const key = CACHE_KEY + ':' + this.app.vault.getName();
        if (entries) localStorage.setItem(key, JSON.stringify(entries));
        else localStorage.removeItem(key);
      }
    } catch {
      // A storage quota error must not prevent reading the passage.
      if (!this.storageWarning) new Notice('Bible cache unavailable. Using memory for this session.');
      this.storageWarning = true;
    }
  }

  clearCache() {
    this.pending.clear();
    this.cache.clear();
    this.persistCache();
  }

  async fetchChapter(canon, chapter, version = this.settings.translation) {
    const key = version + '|' + canon + '|' + chapter;
    if (this.cache.has(key)) return this.cache.get(key);
    if (this.pending.has(key)) return this.pending.get(key);
    const request = this.downloadChapter(canon, chapter, VERSION_MAP.get(version));
    this.pending.set(key, request);
    try {
      const verses = await request;
      if (verses.length && this.pending.get(key) === request && !this.unloaded) {
        this.cache.set(key, verses);
        if (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value);
        this.persistCache();
      }
      return verses;
    } finally {
      if (this.pending.get(key) === request) this.pending.delete(key);
    }
  }

  async downloadChapter(canon, chapter, ver) {
    let verses = null;
    if (ver.key === 'nlt') {
      // Tyndale's own API carries the NLT's real headings and paragraphs;
      // fall back to bolls (flat text) if it's unreachable.
      try {
        verses = await this.fetchNltChapter(canon, chapter);
      } catch (e) {
        verses = null;
      }
    }
    if (verses) {
      // done
    } else if (ver.src === 'bolls') {
      const num = BOOK_NUM.get(canon);
      const url = `${BOLLS_API}/${ver.key.toUpperCase()}/${num}/${chapter}/`;
      const res = await requestUrl({ url, throw: false });
      if (res.status < 200 || res.status >= 300)
        throw new Error('HTTP ' + res.status);
      const arr = res.json || JSON.parse(res.text);
      verses = arr.map((x) => ({ verse: Number(x.verse), ...parseVerseText(x.text) }));
    } else {
      const url =
        BIBLE_API +
        encodeURIComponent(`${canon} ${chapter}`) +
        `?translation=${encodeURIComponent(ver.key)}`;
      const res = await requestUrl({ url, throw: false });
      if (res.status < 200 || res.status >= 300)
        throw new Error('HTTP ' + res.status);
      const data = res.json || JSON.parse(res.text);
      verses = (data.verses || []).map((x) => ({
        verse: Number(x.verse),
        ...parseVerseText(x.text),
      }));
    }
    return verses;
  }

  async fetchNltChapter(canon, chapter) {
    // NLT names the Song "Song of Songs"; every other canonical name works.
    const book = canon === 'Song of Solomon' ? 'Song' : canon;
    const url =
      `${NLT_API}?ref=${encodeURIComponent(book)}.${chapter}` +
      `&key=${encodeURIComponent(NLT_KEY)}`;
    const res = await requestUrl({ url, throw: false });
    if (res.status < 200 || res.status >= 300)
      throw new Error('HTTP ' + res.status);
    const verses = parseNltChapter(res.text);
    if (!verses.length) throw new Error('empty NLT response');
    return verses;
  }

  gatewayUrl(reference, version = this.settings.translation) {
    const ver = VERSION_MAP.get(version);
    const code = ver.gw || ver.key.toUpperCase();
    return (
      'https://www.biblegateway.com/passage/?search=' +
      encodeURIComponent(reference) +
      '&version=' +
      encodeURIComponent(code)
    );
  }
};

/* ================================================================== *
 *  Sidebar reader
 * ================================================================== */
let readerSequence = 0;
class Reader {
  constructor(plugin, root) {
    this.plugin = plugin;
    this.root = root;
    this.id = 'bvt-reader-' + ++readerSequence;
    this.history = [];
    this.index = -1;
    this.pinned = false;
    this.version = plugin.settings.translation;
    this.compare = null;
    this.lastCompare = plugin.settings.comparison;
    this.selection = {
      numbers: new Set(),
      updates: [],
      refresh() { for (const update of this.updates) update(); },
    };
    root.addClass('bvt-reader');
    root.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (!event.target.closest('.bvt-chap-body, .bvt-navigation')) return;
      event.preventDefault();
      event.stopPropagation();
      const pane = event.target.closest('.bvt-pane');
      const index = pane?.previousElementSibling ? 1 : 0;
      this.changeChapter(event.key === 'ArrowLeft' ? -1 : 1, index);
    });
  }

  changeChapter(delta, focusPane) {
    const destination = adjacentChapter(this.info, delta);
    if (!destination) return;
    this.go(destination);
    if (focusPane != null)
      this.root.querySelectorAll('.bvt-chap-body')[focusPane]?.focus({ preventScroll: true });
  }

  chapterButtons(parent) {
    for (const delta of [-1, 1]) {
      const prev = delta < 0;
      const label = prev ? 'Previous' : 'Next';
      const button = iconButton(parent, prev ? 'chevron-left' : 'chevron-right',
        label + ' chapter', () => this.changeChapter(delta, 0));
      const destination = adjacentChapter(this.info, delta);
      button.disabled = !destination;
      if (destination) button.title = destination.ref;
      button.createSpan({ text: label });
    }
  }

  go(info, record = true) {
    if (record && info.ref === this.info?.ref) {
      this.history[this.index] = info;
    } else if (record) {
      this.history.splice(this.index + 1);
      this.history.push(info);
      if (this.history.length > 50) this.history.shift();
      this.index = this.history.length - 1;
    }
    if (this.info?.ref !== info.ref) this.selection.numbers.clear();
    this.info = info;
    this.plugin.remember(info);
    this.plugin.hidePopover();
    this.render();
  }

  setPrimary(key) {
    if (key === this.compare) this.compare = this.version;
    this.version = key;
  }

  // History relates to the current passage. Keep these commands on the
  // title so chapter navigation has one unambiguous location.
  passageMenu(event) {
    event.preventDefault();
    event.stopPropagation();
    const menu = new Menu();
    for (const offset of [-1, 1]) {
      const target = this.history[this.index + offset];
      if (!target) continue;
      menu.addItem((item) => item.setIcon(offset < 0 ? 'arrow-left' : 'arrow-right')
        .setTitle((offset < 0 ? 'Back to ' : 'Forward to ') + target.ref)
        .onClick(() => {
          this.index += offset;
          this.go(target, false);
        }));
    }
    if (this.history.length > 1) menu.addSeparator();
    for (const version of [this.version, this.compare].filter(Boolean)) {
      const name = this.compare ? ' (' + versionLabel(version) + ')' : '';
      menu.addItem((item) => item.setIcon('external-link').setTitle('Open on Bible Gateway' + name)
        .onClick(() => window.open(this.plugin.gatewayUrl(this.info.ref, version), '_blank', 'noopener,noreferrer')));
    }
    showMenu(menu, event.currentTarget);
  }

  passageTabs({ ref, passages }) {
    const list = this.root.createEl('nav', { cls: 'bvt-results', attr: { 'aria-label': 'Passages' } });
    for (const passage of passages) {
      const tab = list.createDiv({ cls: 'bvt-result' });
      const active = passage.ref === ref;
      const label = tab.createEl(active ? 'span' : 'button', { cls: 'bvt-result-name', text: passage.ref });
      if (active) {
        label.setAttr('aria-current', 'true');
        label.tabIndex = -1;
      } else label.onclick = () => {
        this.go({ ...passage, passages });
        this.focusPassage();
      };
      const close = tab.createEl('button', {
        cls: 'bvt-result-close', attr: { type: 'button', 'aria-label': 'Close ' + passage.ref },
      });
      setIcon(close, 'x');
      close.onclick = () => {
        const index = passages.indexOf(passage);
        passages.splice(index, 1);
        // History entries share this list. Visiting a closed reference later
        // should open it on its own, without reviving dismissed tabs.
        for (const entry of this.history) {
          if (entry.passages === passages && (entry.ref === passage.ref || passages.length === 1))
            delete entry.passages;
        }
        if (passage.ref === ref) {
          const next = passages[index] || passages[index - 1];
          this.go(passages.length === 1 ? next : { ...next, passages });
        } else {
          // Leave the current text, selection and scroll position intact.
          if (passages.length === 1) list.remove();
          else tab.remove();
          this.plugin.app.workspace.requestSaveLayout();
        }
        this.focusPassage();
      };
    }
    list.querySelector('[aria-current]')?.parentElement.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  focusPassage() {
    const active = this.root.querySelector('.bvt-results [aria-current], .bvt-verse[tabindex="0"]')
      || this.root.querySelector('.bvt-chap-body');
    active?.focus({ preventScroll: true });
  }

  translationPicker(secondary) {
    const { plugin } = this;
    const version = secondary ? this.compare : this.version;
    const select = plugin.buildVersionSelect(version, (key) => {
      if (secondary) this.compare = key;
      else {
        this.setPrimary(key);
        plugin.settings.translation = key;
      }
      if (this.compare) plugin.settings.comparison = this.compare;
      plugin.saveSettings();
      const focused = select.ownerDocument.activeElement === select;
      this.render(true);
      if (focused) this.root.querySelectorAll('.bvt-pop-select')[secondary ? 1 : 0]?.focus({ preventScroll: true });
    }, secondary ? this.version : undefined);
    select.title = VERSION_MAP.get(version).name;
    return select;
  }

  // Keep the top visible verse in place even if its translation is a different length.
  anchor(body) {
    if (!body) return null;
    const { top, bottom } = body.getBoundingClientRect();
    const selected = body.querySelector('.bvt-highlight')?.getBoundingClientRect();
    // Recenter a visible citation when changing from one pane to two.
    if (selected && selected.top >= top && selected.top < bottom) return null;
    for (const el of body.querySelectorAll('.bvt-verse')) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > top) return { verse: el.dataset.verse, offset: rect.top - top };
    }
    return null;
  }

  render(keepPlace = false) {
    const { plugin, root, info } = this;
    // A selection made in either pane takes priority over the first pane's scroll position.
    const anchor = keepPlace && !this.selection.numbers.size
      ? this.anchor(root.querySelector('.bvt-chap-body')) : null;
    this.selection.updates.length = 0;
    plugin.app.workspace.requestSaveLayout();
    root.empty();
    const header = root.createDiv({ cls: 'bvt-chap-header' });
    const title = passageTitle(header, chapterInfo(info, info.chapter), () => {
      new LookupModal(plugin.app, plugin, info, (value) => this.go(value)).open();
    });
    title.oncontextmenu = (event) => this.passageMenu(event);
    const tools = header.createDiv({ cls: 'bvt-group bvt-tools' });
    if (!this.compare) tools.appendChild(this.translationPicker(false));
    const compare = iconButton(tools, 'columns-2', this.compare ? 'Stop comparing' : 'Compare translations', () => {
      if (this.compare) {
        this.lastCompare = this.compare;
        this.compare = null;
      } else {
        this.compare = this.lastCompare !== this.version ? this.lastCompare
          : (this.version === 'esv' ? 'niv2011' : 'esv');
      }
      this.render(true);
      root.querySelector('.bvt-compare')?.focus({ preventScroll: true });
    });
    compare.addClass('bvt-compare');
    compare.setAttr('aria-pressed', String(!!this.compare));
    const pin = iconButton(tools, 'pin', 'Pin passage', () => {
      this.pinned = !this.pinned;
      pin.setAttr('aria-pressed', String(this.pinned));
      plugin.app.workspace.requestSaveLayout();
    });
    pin.setAttr('aria-pressed', String(this.pinned));

    if (info.passages) this.passageTabs(info);
    const panes = root.createDiv({ cls: 'bvt-panes' });
    const footer = root.createDiv({ cls: 'bvt-chap-footer' });
    const nav = footer.createEl('nav', { cls: 'bvt-navigation', attr: { 'aria-label': 'Chapters' } });
    this.chapterButtons(nav);
    this.renderPane(panes, info, this.version, anchor, footer);
    if (this.compare) this.renderPane(panes, info, this.compare, anchor, footer);
  }

  async renderPane(panes, info, version, anchor, footer) {
    const { plugin } = this;
    const pane = panes.createDiv({ cls: 'bvt-pane' });
    // In comparison mode, each translation owns its controls.
    let actions = footer;
    if (this.compare) {
      actions = pane.createDiv({ cls: 'bvt-pane-tools' });
      actions.appendChild(this.translationPicker(version === this.compare));
    }
    // Obsidian turns aria-label into a floating tooltip over the text.
    const label = pane.createSpan({ text: info.ref + ' ' + versionLabel(version) });
    label.hidden = true;
    label.id = this.id + '-' + version;
    const body = pane.createDiv({ cls: 'bvt-chap-body', text: 'Loading…' });
    body.tabIndex = -1;
    body.setAttr('role', 'region');
    body.setAttr('aria-labelledby', label.id);

    let verses;
    try {
      verses = await plugin.fetchChapter(info.canon, info.chapter, version);
    } catch {
      body.setText('Could not load this chapter. Check your connection. ');
      const retry = body.createEl('button', { text: 'Retry' });
      retry.onclick = () => this.render(true);
      return;
    }
    if (!this.root.contains(pane)) return; // superseded or closed
    body.empty();
    if (!verses.length) {
      body.setText('No text found for this chapter.');
      return;
    }
    plugin.renderPassage(body, actions, info, verses, version, this.selection);
    if (body.ownerDocument.activeElement === body)
      body.querySelector('.bvt-verse[tabindex="0"]')?.focus({ preventScroll: true });
    const previous = anchor && body.querySelector('[data-verse="' + anchor.verse + '"]');
    const target = previous || body.querySelector('.bvt-selected') || body.querySelector('.bvt-highlight');
    if (target) {
      const offset = previous ? anchor.offset : body.clientHeight * 0.24;
      body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - offset;
    }
  }
}

class BibleReaderView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.reader = new Reader(plugin, this.contentEl);
  }
  getViewType() { return READER_VIEW; }
  getDisplayText() { return 'Bible reader'; }
  getIcon() { return 'book-open'; }

  async onOpen() {
    if (IS_MOBILE) return;
    const el = this.contentEl;
    const observer = new el.ownerDocument.defaultView.ResizeObserver(() => this.onResize());
    observer.observe(el, { box: 'border-box' });
    const status = el.ownerDocument.querySelector('.status-bar');
    if (status) observer.observe(status);
    this.register(() => observer.disconnect());
    this.registerEvent(this.reader.plugin.app.workspace.on('layout-change', () => this.onResize()));
    this.onResize();
  }

  onResize() {
    // Obsidian floats its status bar over the bottom corner of the workspace.
    // A reader docked elsewhere or above a split needs no extra inset.
    const el = this.contentEl;
    const bar = el.ownerDocument.querySelector('.status-bar')?.getBoundingClientRect();
    const pane = el.getBoundingClientRect();
    const overlaps = bar && bar.width && bar.height && pane.right > bar.left &&
      pane.left < bar.right && pane.bottom > bar.top && pane.top < bar.bottom;
    const inset = overlaps ? Math.ceil(pane.bottom - bar.top) : 0;
    el.style.setProperty('--bvt-status-overlap', inset + 'px');
  }

  getState() {
    const { info, pinned, version, compare } = this.reader;
    return { ref: info?.ref, pinned, version, compare, passages: info?.passages?.map(item => item.ref) };
  }

  async setState(state, result) {
    await super.setState(state, result);
    const reader = this.reader;
    const info = state?.ref && reader.plugin.lookup(state.ref);
    if (!info) return;
    if (Array.isArray(state.passages) && state.passages.includes(info.ref)) {
      info.passages = reader.plugin.lookup(state.passages.join('; '))?.passages;
    }
    reader.pinned = !!state.pinned;
    if (VERSION_MAP.has(state.version)) reader.version = state.version;
    reader.compare = VERSION_MAP.has(state.compare) && state.compare !== reader.version
      ? state.compare : null;
    reader.go(info);
  }

  async onClose() {
    this.contentEl.empty();
  }
}

/* ================================================================== *
 *  Passage picker. Browsing books and chapters needs no network access.
 * ================================================================== */
class LookupModal extends Modal {
  constructor(app, plugin, initial, onChoose = (info) => plugin.openChapter(info)) {
    super(app);
    this.plugin = plugin;
    this.onChoose = onChoose;
    this.initial = initial;
  }

  onOpen() {
    this.modalEl.addClass('bvt-modal', 'bvt-picker');
    const root = this.contentEl;
    const search = root.createDiv({ cls: 'bvt-search' });
    setIcon(search.createSpan(), 'search');
    this.input = search.createEl('input', {
      cls: 'bvt-lookup-input',
      attr: { type: 'search', placeholder: LOOKUP_HINT,
        'aria-label': 'Find a book or passage', 'aria-description': LOOKUP_HINT },
    });
    this.input.oninput = () => {
      this.showBooks();
      this.step('books');
    };
    this.input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const match = this.plugin.lookup(this.input.value);
        if (match) this.choose(match);
        else if (this.input.value.trim()) {
          if (/[;；:：]/.test(this.input.value)) {
            new Notice('Check the reference. ' + LOOKUP_HINT + '.');
            return;
          }
          const alias = lookupBook(this.input.value);
          const book = [...this.books.querySelectorAll('button')].find((btn) => btn.value === alias?.canon);
          (book || this.books.querySelector('button'))?.click();
        }
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.step('books');
        this.books.querySelector('[tabindex="0"]')?.focus();
      }
    };
    if (this.plugin.recent.length) {
      const list = root.createDiv({ cls: 'bvt-recent' });
      setIcon(list.createSpan({ attr: { 'aria-label': 'Recent passages' } }), 'history');
      for (const info of this.plugin.recent) {
        list.createEl('button', { text: info.ref }).onclick = () => this.choose(info);
      }
    }
    const steps = root.createDiv({ cls: 'bvt-steps' });
    const columns = root.createDiv({ cls: 'bvt-columns' });
    this.steps = [];
    const column = (name, key) => {
      const tab = steps.createEl('button', { text: name });
      this.steps.push(tab);
      tab.onclick = () => this.step(key);
      tab.dataset.step = key;
      const panel = columns.createDiv({ cls: 'bvt-column bvt-' + key });
      panel.createDiv({ cls: 'bvt-column-label', text: name });
      const list = panel.createDiv({ cls: 'bvt-list', attr: { role: 'group', 'aria-label': name } });
      list.onkeydown = (event) => this.navigate(event, list);
      return list;
    };
    this.books = column('Book', 'books');
    this.chapters = column('Chapter', 'chapters');
    this.book = this.initial?.canon;
    this.step(this.book ? 'chapters' : 'books');
    this.showBooks();
    if (!IS_MOBILE) this.input.focus();
  }

  choose(info) {
    if (!info) return;
    this.close();
    this.onChoose(info);
  }

  step(key) {
    this.contentEl.dataset.step = key;
    for (const tab of this.steps) {
      tab.setAttr('aria-pressed', String(tab.dataset.step === key));
    }
  }

  // Keep each list to a single Tab stop, even for all 150 Psalms.
  navigate(event, list) {
    const buttons = [...list.querySelectorAll('.bvt-choice')];
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    const width = buttons.findIndex((button) => button.offsetTop > buttons[0].offsetTop);
    const row = width < 0 ? buttons.length : width;
    const movement = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row };
    const delta = movement[event.key];
    if (!delta) return;
    event.preventDefault();
    const next = buttons[index + delta];
    if (next) {
      event.target.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    }
  }

  mark(list, active, scroll = false) {
    const buttons = list.querySelectorAll('.bvt-choice');
    let current;
    for (const btn of buttons) {
      const selected = active(btn.value);
      btn.setAttr('aria-pressed', String(selected));
      btn.tabIndex = -1;
      if (selected && !current) current = btn;
    }
    if (current || buttons[0]) (current || buttons[0]).tabIndex = 0;
    if (scroll) current?.scrollIntoView?.({ block: 'nearest' });
  }

  showBooks(chapter) {
    const term = norm(this.input.value);
    const match = this.plugin.lookup(this.input.value);
    const alias = lookupBook(term);
    this.books.empty();
    let group;
    BOOKS.forEach(([name, aliases], index) => {
      const matches = match ? name === match.canon : alias?.canon === name ||
        [name, ...aliases].some((s) => norm(s).includes(term));
      if (!matches) return;
      const heading = index < 39 ? 'Old Testament' : 'New Testament';
      if (group !== heading) {
        group = heading;
        this.books.createDiv({ cls: 'bvt-testament', text: heading });
      }
      const btn = this.books.createEl('button', { cls: 'bvt-choice', text: name });
      btn.value = name;
      btn.onclick = (event) => {
        this.book = name;
        this.step('chapters');
        if (this.input.value) {
          this.input.value = '';
          this.showBooks(match?.chapter);
        } else {
          this.showChapters(name);
        }
        if (event.detail === 0) this.chapters.querySelector('[tabindex="0"]')?.focus();
      };
    });
    if (!group) this.books.setText('No matching books');
    // A filtered list must never leave another book's chapters clickable.
    const results = this.books.querySelectorAll('button');
    const filtered = match?.canon || alias?.canon || (results.length === 1 ? results[0].value : null);
    this.showChapters(term ? filtered : this.book, match?.chapter ?? chapter);
  }

  showChapters(name, chapter) {
    this.mark(this.books, (value) => value === name, true);
    this.steps[0].setText(name || 'Book');
    this.steps[1].disabled = !name;
    this.chapters.empty();
    if (!name) {
      this.chapters.setText('Choose a book');
      return;
    }
    const book = ALIAS_MAP.get(norm(name));
    for (let n = 1; n <= book.chapters; n++) {
      const btn = this.chapters.createEl('button', { cls: 'bvt-choice', text: String(n) });
      btn.value = String(n);
      btn.setAttr('aria-label', name + ' ' + n);
      btn.onclick = () => this.choose(chapterInfo(book, n));
    }
    const current = chapter ?? (this.initial?.canon === name ? this.initial.chapter : null);
    this.mark(this.chapters, (n) => Number(n) === current, true);
  }

  onClose() {
    this.contentEl.empty();
  }
}

/* ================================================================== *
 *  Settings
 * ================================================================== */
class BibleVerseSettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Default translation')
      .setDesc('Starting version. You can switch translations right inside the preview popover.')
      .addDropdown((d) => {
        let lastLang = null;
        for (const v of VERSIONS) {
          const prefix = v.lang !== lastLang ? `— ${v.lang} —  ` : '';
          lastLang = v.lang;
          d.addOption(v.key, `${prefix}${versionLabel(v.key)} · ${v.name}`);
        }
        d.setValue(this.plugin.settings.translation).onChange(async (v) => {
          this.plugin.settings.translation = v;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName('Show verse preview on')
      .setDesc(
        'Hover or click to preview. Click verse text in the preview to open it in the sidebar. On mobile, tap to preview.'
      )
      .addDropdown((d) => {
        d.addOption('hover', 'Hover');
        d.addOption('click', 'Click');
        d.setValue(this.plugin.settings.showOn).onChange(async (v) => {
          this.plugin.settings.showOn = v;
          await this.plugin.saveSettings();
        });
      });

    if (!IS_MOBILE) new Setting(containerEl)
      .setName('Follow cursor')
      .setDesc('Open the passage in the sidebar when you pause on a reference in the editor. Pin the reader to pause following.')
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.follow)
        .onChange((value) => this.plugin.setFollow(value)));

    new Setting(containerEl)
      .setName('Offline chapters')
      .setDesc('Keep the last 40 downloaded chapters on this device, across translations.')
      .addButton((button) => button.setButtonText('Clear cache').onClick(() => {
        this.plugin.clearCache();
        new Notice('Chapter cache cleared.');
      }));

    new Setting(containerEl).setName('About').setHeading();
    new Setting(containerEl).setDesc(
      'References are detected in Reading view and Live Preview. Uncached chapters are fetched from api.nlt.to, bolls.life or bible-api.com.'
    );
  }
}
