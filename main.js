'use strict';

const {
  Plugin,
  PluginSettingTab,
  Setting,
  Modal,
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
  showOn: 'hover', // 'hover' | 'click'
};

// Fixed behavior (not settings): short delay before the hover preview shows,
// and the popover is always an interactive card you can mouse onto.
const HOVER_DELAY = 120;

function currentVersion(plugin) {
  return VERSION_MAP.get(plugin.settings.translation) || VERSION_MAP.get('web');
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
    this.settings = { translation: saved.translation, showOn: saved.showOn };
    this.cache = new Map();

    this.addSettingTab(new BibleVerseSettingsTab(this.app, this));

    // Single shared popover element.
    this.popover = document.body.createDiv({ cls: 'bvt-popover' });
    this.popover.addEventListener('mouseenter', () => {
      // Mousing onto the popover keeps it open so the translation selector
      // and footer links can be reached.
      this.popHovered = true;
    });
    this.popover.addEventListener('mouseleave', () => {
      this.popHovered = false;
      this.scheduleHide();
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
      if (!el) {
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
      // Mobile tap, or "Show preview on: Click" → show the preview (the
      // chapter opens from the footer link inside it). In hover mode the
      // preview is already showing, so click opens the chapter directly.
      if (IS_MOBILE || this.settings.showOn === 'click') {
        this.showPopover(el, info);
      } else {
        this.openChapter(info);
      }
    });

    // Keep the popover pinned to its reference while scrolling; only close it
    // once the reference itself scrolls off screen. Ignore scrolls that happen
    // inside the popover (so you can scroll long passages).
    this.registerDomEvent(
      window,
      'scroll',
      (e) => {
        if (!this.popover.classList.contains('bvt-show')) return;
        if (this.popover.contains(e.target)) return;
        const t = this._popTarget;
        if (!t || !t.isConnected) return this.hidePopover();
        const r = t.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight) return this.hidePopover();
        this.positionPopover(t);
      },
      true
    );

    this.registerEvent(
      this.app.workspace.on('layout-change', () => this.hidePopover())
    );

    // Command: open a chapter / look up a reference manually.
    this.addCommand({
      id: 'open-reference',
      name: 'Open reference',
      callback: () => new LookupModal(this.app, this).open(),
    });
  }

  onunload() {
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

  parseMatch(match) {
    const entry = ALIAS_MAP.get(norm(match[1]));
    if (!entry) return null;
    const chapter = parseInt(match[2], 10);
    const vStart = match[3] ? parseInt(match[3], 10) : null;
    const vEnd = match[4] ? parseInt(match[4], 10) : null;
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
    this.popover.classList.remove('bvt-show');
    this._popToken = null;
    this._popTarget = null;
  }

  // Inline translation switcher, grouped by language.
  buildVersionSelect(onChange) {
    const sel = document.createElement('select');
    sel.className = 'bvt-pop-select';
    let group = null;
    let lastLang = null;
    for (const v of VERSIONS) {
      if (v.lang !== lastLang) {
        group = sel.createEl('optgroup');
        group.label = v.lang;
        lastLang = v.lang;
      }
      const opt = group.createEl('option', { text: v.key.toUpperCase() });
      opt.value = v.key;
      if (v.key === this.settings.translation) opt.selected = true;
    }
    sel.value = this.settings.translation;
    sel.addEventListener('click', (e) => e.stopPropagation());
    sel.addEventListener('change', async (e) => {
      e.stopPropagation();
      this.settings.translation = sel.value;
      await this.saveSettings();
      onChange();
    });
    return sel;
  }

  async showPopover(target, info) {
    const token = {};
    this._popToken = token;
    this._popTarget = target;
    const pop = this.popover;
    pop.empty();

    const head = pop.createDiv({ cls: 'bvt-pop-ref' });
    head.createSpan({ text: info.ref });
    // Switch translation right here; re-render in the chosen version.
    head.appendChild(this.buildVersionSelect(() => this.showPopover(target, info)));

    // Only the passage scrolls — header and footer stay pinned, so the
    // chapter / Bible Gateway links are always reachable.
    const body = pop.createDiv({ cls: 'bvt-pop-body' });
    body.setText('Loading…');

    const foot = pop.createDiv({ cls: 'bvt-pop-footer' });
    const chap = foot.createEl('a', {
      cls: 'bvt-pop-link',
      text: 'Read full chapter',
      href: '#',
    });
    chap.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openChapter(info);
    });
    const gw = foot.createEl('a', {
      cls: 'bvt-pop-link',
      text: 'Bible Gateway ↗',
      href: this.gatewayUrl(info.ref),
    });
    gw.setAttr('target', '_blank');
    gw.setAttr('rel', 'noopener noreferrer');
    gw.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hidePopover();
    });

    this.positionPopover(target);
    pop.classList.add('bvt-show');

    try {
      const verses = await this.fetchChapter(info.canon, info.chapter);
      if (this._popToken !== token) return; // superseded
      let show = verses;
      if (info.vStart != null) {
        // Tolerate a reversed range (e.g. 16-2) by ordering the bounds.
        const a = info.vStart;
        const b = info.vEnd != null ? info.vEnd : info.vStart;
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        show = verses.filter((v) => v.verse >= lo && v.verse <= hi);
      }
      body.empty();
      this.renderVerses(body, show);
      this.positionPopover(target);
    } catch (err) {
      if (this._popToken !== token) return;
      body.setText('Could not load this passage.');
    }
  }

  positionPopover(target) {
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
    pop.style.top = `${Math.round(top)}px`;
  }

  // Bible Gateway-style layout: section headings, poetry as indented lines,
  // prose flowed into paragraphs. When the source provides real paragraph
  // breaks (v.para — Tyndale's NLT API), those are used verbatim; otherwise
  // prose paragraphs close heuristically — after a few verses, at a sentence
  // end, and not inside an open “…” quotation.
  renderVerses(container, verses, showNumbers) {
    if (!verses || !verses.length) {
      container.setText('No text.');
      return;
    }
    if (showNumbers == null) showNumbers = verses.length > 1;
    const explicit = verses.some((v) => v.para);
    let para = null;
    let poem = null;
    let paraVerses = 0;
    let quoteDepth = 0;
    const closePara = () => {
      para = null;
      paraVerses = 0;
      quoteDepth = 0;
    };
    for (const v of verses) {
      if (v.heading) {
        closePara();
        poem = null;
        container.createDiv({ cls: 'bvt-h', text: v.heading });
      }
      if (v.inscription) {
        closePara();
        poem = null;
        container.createDiv({ cls: 'bvt-inscr', text: v.inscription });
      }
      if (!v.text) continue;
      const lines = v.text.split('\n');
      if (lines.length > 1 || v.poet) {
        closePara();
        if (v.para) poem = null; // stanza break
        if (!poem) poem = container.createDiv({ cls: 'bvt-poem' });
        lines.forEach((line, i) => {
          const indented = line.startsWith('\t');
          const ln = poem.createDiv({
            cls: indented ? 'bvt-line bvt-line-in' : 'bvt-line',
          });
          if (i === 0 && showNumbers)
            ln.createSpan({ cls: 'bvt-vn', text: String(v.verse) });
          ln.appendText(line.replace(/^\t+/, ''));
        });
      } else {
        poem = null;
        if (explicit && v.para) closePara();
        if (!para) para = container.createDiv({ cls: 'bvt-p' });
        if (showNumbers)
          para.createSpan({ cls: 'bvt-vn', text: String(v.verse) });
        para.appendText(v.text + ' ');
        if (!explicit) {
          paraVerses++;
          quoteDepth += (v.text.match(/“/g) || []).length;
          quoteDepth -= (v.text.match(/”/g) || []).length;
          if (
            paraVerses >= 3 &&
            /[.!?”"’)]$/.test(v.text) &&
            (quoteDepth <= 0 || paraVerses >= 8)
          )
            closePara();
        }
      }
    }
  }

  /* --------------------------- chapter ----------------------------- */

  openChapter(info) {
    this.hidePopover();
    new ChapterModal(this.app, this, info.canon, info.chapter, info.chapters).open();
  }

  /* --------------------------- fetching ---------------------------- *
   * Always fetch a whole chapter (cached); the popover slices the
   * verses it needs. Works across both bible-api.com and bolls.life.
   * Returns [{ verse, text }].
   * ---------------------------------------------------------------- */
  async fetchChapter(canon, chapter) {
    const ver = currentVersion(this);
    const key = `${ver.key}|${canon}|${chapter}`;
    if (this.cache.has(key)) return this.cache.get(key);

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
      verses = arr.map((x) => ({ verse: x.verse, ...parseVerseText(x.text) }));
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
        verse: x.verse,
        ...parseVerseText(x.text),
      }));
    }
    this.cache.set(key, verses);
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

  gatewayUrl(reference) {
    const ver = currentVersion(this);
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
 *  Chapter modal
 * ================================================================== */
class ChapterModal extends Modal {
  constructor(app, plugin, canon, chapter, chapters) {
    super(app);
    this.plugin = plugin;
    this.canon = canon;
    this.chapter = chapter;
    this.chapters = chapters || 150;
  }

  onOpen() {
    this.modalEl.addClass('bvt-modal');
    this.render();
  }

  onClose() {
    this.contentEl.empty();
  }

  async render() {
    const { contentEl } = this;
    contentEl.empty();

    const header = contentEl.createDiv({ cls: 'bvt-chap-header' });
    const navL = header.createDiv({ cls: 'bvt-nav bvt-nav-left' });
    if (this.chapter > 1) {
      navL.setText('‹');
      navL.setAttr('aria-label', 'Previous chapter');
      navL.onclick = () => {
        this.chapter--;
        this.render();
      };
    }
    const titleWrap = header.createDiv({ cls: 'bvt-chap-titlewrap' });
    titleWrap.createDiv({
      cls: 'bvt-chap-title',
      text: `${this.canon} ${this.chapter}`,
    });
    titleWrap.createDiv({
      cls: 'bvt-chap-trans',
      text: currentVersion(this.plugin).name,
    });
    const navR = header.createDiv({ cls: 'bvt-nav bvt-nav-right' });
    if (this.chapter < this.chapters) {
      navR.setText('›');
      navR.setAttr('aria-label', 'Next chapter');
      navR.onclick = () => {
        this.chapter++;
        this.render();
      };
    }

    const body = contentEl.createDiv({ cls: 'bvt-chap-body' });
    body.setText('Loading…');

    const reference = `${this.canon} ${this.chapter}`;
    try {
      const verses = await this.plugin.fetchChapter(this.canon, this.chapter);
      body.empty();
      if (verses.length) this.plugin.renderVerses(body, verses, true);
      else body.setText('No text found for this chapter.');
    } catch (e) {
      body.setText('Could not load this chapter. Check your connection.');
    }

    const footer = contentEl.createDiv({ cls: 'bvt-chap-footer' });
    const ext = footer.createEl('a', {
      cls: 'bvt-ext',
      text: 'Open on Bible Gateway ↗',
      href: this.plugin.gatewayUrl(reference),
    });
    ext.setAttr('target', '_blank');
    ext.setAttr('rel', 'noopener noreferrer');
  }
}

/* ================================================================== *
 *  Lookup modal (command palette)
 * ================================================================== */
class LookupModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }
  onOpen() {
    this.modalEl.addClass('bvt-modal');
    const { contentEl } = this;
    contentEl.createDiv({ cls: 'bvt-chap-title', text: 'Open Bible reference' });
    const input = contentEl.createEl('input', {
      cls: 'bvt-lookup-input',
      attr: { type: 'text', placeholder: 'e.g. John 3 or Romans 8:28' },
    });
    input.focus();
    const go = () => {
      const m = newRefRe().exec(input.value.trim());
      const info = m ? this.plugin.parseMatch(m) : null;
      if (!info) {
        new Notice('Could not recognise that reference.');
        return;
      }
      this.close();
      this.plugin.openChapter(info);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go();
    });
    const btn = contentEl.createEl('button', {
      cls: 'mod-cta bvt-lookup-btn',
      text: 'Open chapter',
    });
    btn.onclick = go;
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
          d.addOption(v.key, `${prefix}${v.key.toUpperCase()} · ${v.name}`);
        }
        d.setValue(this.plugin.settings.translation).onChange(async (v) => {
          this.plugin.settings.translation = v;
          this.plugin.cache.clear();
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName('Show verse preview on')
      .setDesc(
        'Hover: preview on hover, click opens the chapter. Click: click shows the preview. Either way the preview links to the full chapter and Bible Gateway. Mobile always uses tap.'
      )
      .addDropdown((d) => {
        d.addOption('hover', 'Hover');
        d.addOption('click', 'Click');
        d.setValue(this.plugin.settings.showOn).onChange(async (v) => {
          this.plugin.settings.showOn = v;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl).setName('About').setHeading();
    new Setting(containerEl).setDesc(
      'References are detected in Reading view and Live Preview. Verse text is fetched online (bible-api.com / bolls.life) and cached for the session.'
    );
  }
}
