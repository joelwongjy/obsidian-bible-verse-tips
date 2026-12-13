'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(require.resolve('../main.js'), 'utf8');
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function setup(t, { mobile = false, store = {}, settings = {} } = {}) {
  const { window } = new JSDOM('<body></body>', { url: 'https://example.org' });
  const { document } = window;
  const notices = [], commands = {}, requests = [], leaves = [], timers = new Set();
  const clipboard = { writeText(text) { this.text = text; } };
  Object.assign(window.HTMLElement.prototype, {
    createEl(tag, { cls, text, attr, href } = {}) {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      if (text) el.textContent = text;
      if (href) el.href = href;
      for (const [key, value] of Object.entries(attr || {})) el.setAttribute(key, value);
      this.append(el);
      return el;
    },
    createDiv(options) { return this.createEl('div', options); },
    createSpan(options) { return this.createEl('span', options); },
    setAttr(name, value) { this.setAttribute(name, value); },
    setText(text) { this.textContent = text; },
    appendText(text) { this.append(text); },
    addClass(...classes) { this.classList.add(...classes); },
    empty() { this.replaceChildren(); },
  });

  class Plugin {
    loadData() { return settings; }
    saveData(data) { Object.assign(settings, data); }
    registerDomEvent(el, ...args) { el.addEventListener(...args); }
    registerView(type, factory) { this.factory = factory; }
    addCommand(cmd) { commands[cmd.id] = cmd; }
    addSettingTab() {}
    registerEvent() {}
    registerMarkdownPostProcessor() {}
    registerEditorExtension(ext) { this.extension = ext; }
  }
  class ItemView {
    constructor(leaf) {
      this.leaf = leaf;
      this.contentEl = document.body.createDiv({ cls: 'view-content' });
    }
    async setState() {}
  }
  class Modal {
    constructor(app) {
      this.app = app;
      this.modalEl = document.body.createDiv({ cls: 'modal' });
      this.contentEl = this.modalEl.createDiv();
    }
    open() { this.onOpen(); }
    close() { this.onClose(); this.modalEl.remove(); }
  }
  let menu;
  class Menu {
    constructor() { this.items = {}; }
    addItem(build) {
      const item = {
        setTitle(title) { this.title = title; return this; },
        setIcon() { return this; },
        setChecked() { return this; },
        setDisabled(value) { this.disabled = value; return this; },
        onClick(fn) { this.run = fn; return this; },
      };
      build(item);
      this.items[item.title] = item;
    }
    addSeparator() {}
    showAtPosition() { menu = this.items; }
  }
  const obsidian = { Menu,
    Plugin, ItemView, Modal, MarkdownView: class {}, PluginSettingTab: class {},
    Platform: { isMobile: mobile }, setIcon() {},
    Notice: class { constructor(message) { notices.push(message); } },
    async requestUrl({ url }) {
      requests.push(url);
      const verses = [15, 16, 17, 18].map((verse) => ({
        verse, text: 'verse ' + verse + (verse === 17 ? '\nsecond line' : ''),
      }));
      return { status: 200, json: url.includes('bible-api.com') ? { verses } : verses };
    },
  };
  const modules = {
    obsidian,
    '@codemirror/view': { ViewPlugin: { fromClass: (cls) => cls } },
    '@codemirror/state': { RangeSetBuilder: class { finish() {} } },
  };
  const context = {
    module: {}, require: (id) => modules[id], window, document,
    NodeFilter: window.NodeFilter, console,
    navigator: { clipboard },
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  };
  vm.runInNewContext(source, context, { filename: 'main.js' });
  const plugin = new context.module.exports();
  const workspace = {
    on() {}, requestSaveLayout() {}, setActiveLeaf() {},
    getActiveViewOfType: () => workspace.note || null,
    getLeavesOfType: (type) => type === 'markdown' ? [workspace.note?.leaf] : leaves,
    getRightLeaf() {
      const leaf = {
        async setViewState() { this.view = plugin.factory(this); },
      };
      leaves.push(leaf);
      return leaf;
    },
    async revealLeaf() {},
  };
  plugin.app = {
    workspace,
    loadLocalStorage: () => structuredClone(store.data),
    saveLocalStorage: (_, value) => { store.data = structuredClone(value); },
  };
  await plugin.onload();
  t.after(() => { plugin.onunload(); window.close(); });
  const query = (selector) => document.querySelector(selector);
  const click = (label) => query('[aria-label="' + label + '"]').click();
  const tick = async () => {
    for (const fn of timers) { timers.delete(fn); fn(); }
    await flush();
  };
  const option = (title, button) => {
    menu = null;
    if (button && !button.startsWith('.')) click(button);
    else query(button || '.bvt-chap-title').dispatchEvent(
      new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    return menu[title];
  };
  return { plugin, workspace, window, document, query, click, notices, commands, option,
    requests, clipboard, leaves, tick };
}

test('lookup accepts lowercase, aliases and roman numerals without changing inline detection', async (t) => {
  const { plugin, document } = await setup(t);
  assert.equal(plugin.lookup(' rom. 8:28 ').ref, 'Romans 8:28');
  assert.equal(plugin.lookup('ii cor 4:3–6').ref, '2 Corinthians 4:3-6');
  for (const value of ['John 22', 'John 3:0', 'John 3:16xyz', 'xjohn 3']) {
    assert.equal(plugin.lookup(value), null);
  }
  const note = document.body.createDiv({ text: 'my job 2 days ago, John 3:16' });
  note.createEl('code', { text: 'John 3' });
  plugin.processElement(note);
  assert.equal(note.querySelectorAll('.bvt-ref').length, 1);
});

test('picker accepts compact book names, common abbreviations and semicolons', async (t) => {
  const { plugin, document } = await setup(t);
  for (const [input, expected] of [
    ['Jn3;16', 'John 3:16'], ['EP 4 ; 5–7', 'Ephesians 4:5-7'],
    ['1Cor13:4-7', '1 Corinthians 13:4-7'], ['1c13;4', '1 Corinthians 13:4'],
    ['1jn 1 9', '1 John 1:9'], ['2tim3.16', '2 Timothy 3:16'],
    ['pr3；5-6', 'Proverbs 3:5-6'], ['Ps23', 'Psalms 23'],
    ['revel2:3', 'Revelation 2:3'], ['rom. 8 : 28', 'Romans 8:28'],
    ['song of solomon 2:1', 'Song of Solomon 2:1'], ['1K 3:16', '1 Kings 3:16'],
  ]) assert.equal(plugin.lookup(input)?.ref, expected, input);
  for (const input of ['jo3;16', 'jn22;16', 'Jn3;0', 'jn3;16-', 'Jn3:16;', 'Jn3;;16', 'Ps23; fake 2:1']) {
    assert.equal(plugin.lookup(input), null, input);
  }
  const note = document.body.createDiv({ text: 'ep4;5 or 1c13;4' });
  plugin.processElement(note);
  assert.equal(note.querySelector('.bvt-ref'), null);
});

test('the picker shows both examples and opens multiple references in order on demand', async (t) => {
  const { plugin, commands, window, query, document, requests, clipboard, leaves, workspace } = await setup(t);
  commands['open-reference'].callback();
  const search = query('.bvt-lookup-input');
  assert.match(search.placeholder, /Jn3;16/);
  assert.match(search.placeholder, /Jn3:16; Ps23/);
  search.value = 'jn3;16; 4:18; 1cor13:15-17; John 3:16';
  search.dispatchEvent(new window.Event('input'));
  assert.equal(requests.length, 0);
  search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await flush();
  assert.equal(requests.length, 1);
  assert.equal(plugin.reader.info.ref, 'John 3:16');
  assert.deepEqual([...document.querySelectorAll('.bvt-result-name')].map(b => b.textContent),
    ['John 3:16', 'John 4:18', '1 Corinthians 13:15-17']);
  query('.bvt-result:nth-child(2) .bvt-result-name').click();
  await flush();
  assert.equal(requests.length, 2);
  assert.equal(query('.bvt-results [aria-current]').textContent, 'John 4:18');
  assert.equal(query('.bvt-results button[aria-current]'), null);
  assert.equal(query('.bvt-highlight').dataset.verse, '18');
  query('.bvt-actions button').click();
  assert.equal(clipboard.text, 'verse 18\n\n— John 4:18 (NIV 2011)');
  let inserted;
  const note = {
    file: {}, getMode: () => 'source',
    editor: {
      getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lineCount: () => 1,
      posToOffset: () => 0, offsetToPos: () => ({}), setCursor() {}, focus() {},
      replaceRange: (text) => { inserted = text; },
    },
  };
  note.leaf = { view: note };
  workspace.note = note;
  query('.bvt-insert').click();
  assert.equal(inserted, 'verse 18\n\n*— John 4:18 (NIV 2011)*\n');
  const state = leaves[0].view.getState();
  query('.bvt-compare').click();
  await flush();
  query('.bvt-result:last-child .bvt-result-name').click();
  await flush();
  assert.equal(plugin.reader.compare, 'esv');
  assert.equal(plugin.reader.info.ref, '1 Corinthians 13:15-17');
  query('.bvt-navigation button:last-child').click();
  assert.equal(query('.bvt-results'), null);
  await leaves[0].view.setState(state, {});
  await flush();
  assert.equal(query('.bvt-results [aria-current]').textContent, 'John 4:18');
  assert.equal(plugin.recent[0].passages, undefined);
});

test('closing an inactive passage keeps the chapter, scroll position and selected verses', async (t) => {
  const { plugin, query, click, leaves, requests } = await setup(t);
  await plugin.openChapter(plugin.lookup('Jn3:16; 1Jn1:9; Ps23'));
  await flush();
  const body = query('.bvt-chap-body');
  body.scrollTop = 125;
  query('[data-verse="18"]').click();
  click('Close 1 John 1:9');
  assert.equal(query('.bvt-chap-body'), body);
  assert.equal(body.scrollTop, 125);
  assert.equal(query('.bvt-selected').dataset.verse, '18');
  assert.deepEqual([...leaves[0].view.getState().passages], ['John 3:16', 'Psalms 23']);
  click('Close Psalms 23');
  assert.equal(query('.bvt-results'), null);
  assert.equal(query('.bvt-chap-body'), body);
  assert.equal(query('.bvt-selected').dataset.verse, '18');
  assert.equal(leaves[0].view.getState().passages, undefined);
  assert.equal(requests.length, 1);
  click('Compare translations');
  await flush();
  assert.equal(query('.bvt-results'), null);
});

test('closing the active passage moves right then left and history keeps dismissed tabs closed', async (t) => {
  const { plugin, query, click, leaves, option } = await setup(t);
  await plugin.openChapter(plugin.lookup('Jn3:16; 1Jn1:9; Eph4:17'));
  await flush();
  query('.bvt-result:nth-child(2) .bvt-result-name').click();
  click('Close 1 John 1:9');
  await flush();
  assert.equal(plugin.reader.info.ref, 'Ephesians 4:17');
  assert.equal(query('.bvt-results [aria-current]').textContent, 'Ephesians 4:17');
  assert.deepEqual([...leaves[0].view.getState().passages], ['John 3:16', 'Ephesians 4:17']);
  assert.equal(query('.bvt-highlight').dataset.verse, '17');
  click('Close Ephesians 4:17');
  await flush();
  assert.equal(query('.bvt-results'), null);
  assert.equal(plugin.reader.info.ref, 'John 3:16');
  assert.equal(query('.bvt-highlight').dataset.verse, '16');
  option('Back to Ephesians 4:17').run();
  assert.equal(query('.bvt-results'), null);
  assert.equal(leaves[0].view.getState().passages, undefined);
});

test('preview numbers open the verse while full and compact sidebar titles show the chapter', async (t) => {
  const { plugin, document, query, clipboard } = await setup(t);
  await plugin.showPopover(document.body, plugin.lookup('Eph4:15-18'));
  assert.equal(query('.bvt-pop-ref .bvt-title-full').textContent, 'Ephesians 4:15-18');
  query('.bvt-pop-body [data-verse="16"] .bvt-vn').click();
  await flush();
  assert.equal(query('.bvt-chap-header .bvt-title-full').textContent, 'Ephesians 4');
  assert.equal(query('.bvt-chap-header .bvt-title-short').textContent, 'Eph 4');
  assert.equal(query('.bvt-highlight').dataset.verse, '16');
  assert.equal(query('.bvt-reader .bvt-insert').getAttribute('aria-label'), 'Insert Ephesians 4:16');
  query('.bvt-reader .bvt-actions button').click();
  assert.match(clipboard.text, /Ephesians 4:16/);
  query('.bvt-reader .bvt-chap-title').click();
  assert.equal(query('.bvt-chapters [aria-pressed=true]').textContent, '4');
});

test('invalid trailing references leave the picker open and avoid partial navigation', async (t) => {
  const { plugin, query, window, notices } = await setup(t);
  await plugin.openChapter(plugin.lookup('James 1'));
  query('.bvt-chap-title').click();
  const search = query('.bvt-lookup-input');
  const enter = (value) => {
    search.value = value;
    search.dispatchEvent(new window.Event('input'));
    search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  };
  enter('Jn3:16; Rom99:16');
  assert.equal(plugin.reader.info.ref, 'James 1');
  assert.ok(query('.bvt-picker'));
  assert.match(notices.at(-1), /Check the reference/);
  enter('Jn3:16; Ps23');
  assert.equal(query('.bvt-picker'), null);
  assert.equal(query('.bvt-result:last-child .bvt-result-name').textContent, 'Psalms 23');
});

test('one sidebar highlights ranges including poetry, navigates and restores pinned state', async (t) => {
  const { plugin, query, click, option, leaves, document, window } = await setup(t);
  const el = plugin.createRef('Jn 3:16-17', plugin.lookup('Jn 3:16-17'));
  document.body.append(el);
  el.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await flush();
  assert.equal(query('.bvt-chap-title').textContent, 'John 3');
  assert.equal(query('.bvt-chap-title').getAttribute('aria-label'), 'Choose passage, John 3');
  assert.deepEqual([...document.querySelectorAll('.bvt-highlight')].map(el => el.dataset.verse),
    ['16', '17']);
  click('Next chapter');
  assert.equal(plugin.reader.info.ref, 'John 4');
  option('Back to John 3:16-17').run();
  assert.equal(plugin.reader.info.ref, 'John 3:16-17');
  option('Forward to John 4').run();
  option('Back to John 3:16-17').run();
  await plugin.openChapter(plugin.lookup('Rom 8:16'));
  assert.equal(leaves.length, 1);
  assert.equal(option('Forward to John 4'), undefined);
  click('Pin passage');
  await plugin.openChapter(plugin.lookup('Ps 23'));
  assert.equal(query('.modal'), null);
  assert.equal(leaves[1].view.reader.info.ref, 'Psalms 23');
  await plugin.openChapter(plugin.lookup('John 1'));
  assert.equal(leaves.length, 2);
  assert.equal(leaves[1].view.reader.info.ref, 'John 1');
  assert.equal(leaves[0].view.reader.info.ref, 'Romans 8:16');
  const state = leaves[0].view.getState();
  const restored = plugin.factory({});
  await restored.setState(state, {});
  assert.equal(restored.reader.info.ref, 'Romans 8:16');
  assert.equal(restored.reader.pinned, true);
});

test('comparison fetches each translation separately, keeps the default and copies only selected lines', async (t) => {
  const { plugin, query, window, requests, clipboard, document, option } = await setup(t);
  await plugin.openChapter(plugin.lookup('John 3:17-16'));
  await flush();
  query('.bvt-compare').click();
  await flush();
  const select = query('[aria-label="Comparison translation"]');
  select.value = 'kjv';
  select.dispatchEvent(new window.Event('change'));
  await flush();
  assert.equal(plugin.settings.translation, 'niv2011');
  assert.equal(requests.length, 3);
  assert.match(requests[2], /translation=kjv/);
  const panes = document.querySelectorAll('.bvt-pane');
  assert.equal(panes.length, 2);
  panes[1].querySelector('.bvt-actions button').click();
  assert.equal(clipboard.text, '¹⁶\u2009verse 16\n\n\u2003¹⁷\u2009verse 17\n\u2003second line\n\n— John 3:17-16 (KJV)');
  let gateway;
  window.open = (url) => { gateway = url; };
  option('Open on Bible Gateway (KJV)').run();
  assert.match(gateway, /version=KJV/);
  assert.equal(option('Full reader'), undefined);
});

test('popover actions insert at the editor cursor and guard closed notes', async (t) => {
  const { plugin, workspace, document, notices, clipboard, option } = await setup(t);
  const info = plugin.lookup('John 3:17');
  await plugin.showPopover(document.body, info);
  const [copy, insert] = document.querySelectorAll('.bvt-actions button');
  copy.click();
  await flush();
  insert.click();
  assert.match(notices.at(-1), /editing mode/);
  const inserted = [];
  const note = {
    file: {}, getMode: () => 'source',
    editor: {
      getCursor: () => ({ line: 2, ch: 2 }), getLine: () => 'abcd',
      posToOffset: () => 12, offsetToPos: (offset) => offset, setCursor() {}, focus() {},
      replaceRange: (text, pos) => inserted.push([text, pos.line, pos.ch]),
    },
  };
  note.leaf = { view: note };
  workspace.note = note;
  insert.click();
  assert.match(clipboard.text, /second line\n\n— John/);
  assert.deepEqual(inserted[0], ['\n\n\u2003verse 17  \n\u2003second line\n\n*— John 3:17 (NIV 2011)*\n\n', 2, 2]);
  option('Insert as callout', '.bvt-insert').run();
  assert.deepEqual(inserted[1], ['\n\n> [!quote] John 3:17 (NIV 2011)\n> \u2003verse 17  \n> \u2003second line\n\n', 2, 2]);
});

test('follow is opt-in, debounces, skips selections and respects pins', async (t) => {
  const { plugin, tick, click, commands } = await setup(t);
  let text = 'John 3:16';
  const main = { head: 4, empty: true };
  const view = { visibleRanges: [], hasFocus: true,
    state: { doc: { lineAt: () => ({ text, from: 0 }) }, selection: { main } } };
  const extension = new plugin.extension(view);
  const move = () => extension.update({ view, selectionSet: true });
  move();
  await tick();
  assert.equal(plugin.reader, undefined);
  commands['toggle-follow'].callback();
  move();
  text = 'Romans 8:17';
  move();
  await tick();
  assert.equal(plugin.reader.info.ref, 'Romans 8:17');
  assert.equal(plugin.recent.length, 1);
  main.empty = false;
  text = 'John 1';
  move();
  await tick();
  assert.equal(plugin.reader.info.ref, 'Romans 8:17');
  main.empty = true;
  click('Pin passage');
  move();
  await tick();
  assert.equal(plugin.reader.info.ref, 'Romans 8:17');
  click('Pin passage');
  commands['open-at-cursor'].editorCallback({ getLine: () => 'see rom 8:28', getCursor: () => ({ ch: 11 }) });
  await flush();
  assert.equal(plugin.reader.info.ref, 'Romans 8:28');
  commands['open-reference'].callback();
  assert.equal(plugin.recent[0].ref, 'Romans 8:28');
});

test('cache survives restarts, bounds downloads, coalesces requests and clears offline data', async (t) => {
  const store = {};
  const { plugin, requests } = await setup(t, { store });
  await Promise.all([plugin.fetchChapter('John', 3), plugin.fetchChapter('John', 3)]);
  assert.equal(requests.length, 1);
  const restart = await setup(t, { store });
  assert.equal((await restart.plugin.fetchChapter('John', 3)).length, 4);
  assert.equal(restart.requests.length, 0);
  for (let i = 1; i <= 40; i++) await restart.plugin.fetchChapter('Psalms', i);
  assert.equal(store.data.length, 40);
  assert.ok(!store.data.some(([key]) => key.includes('John')));
  restart.plugin.clearCache();
  assert.equal(store.data, null);
});

test('latest click wins during startup and slow requests cannot overwrite the reader', async (t) => {
  const { plugin, leaves, query } = await setup(t);
  let finish;
  plugin.downloadChapter = (book) => book === 'John'
    ? new Promise(resolve => { finish = resolve; })
    : [{ verse: 1, text: book }];
  await Promise.all(['Gen 1', 'John 3'].map(ref => plugin.openChapter(plugin.lookup(ref))));
  assert.equal(leaves.length, 1);
  assert.equal(plugin.reader.info.ref, 'John 3');
  plugin.clearCache();
  await plugin.openChapter(plugin.lookup('Ps 23'));
  finish([{ verse: 1, text: 'John' }]);
  await flush();
  assert.equal(query('.bvt-chap-body').textContent.trim(), '1\u202fPsalms');
  assert.equal(plugin.cache.size, 1);
});

test('preview verse text opens that verse in the sidebar and keeps just Copy and Insert', async (t) => {
  const { plugin, query, document } = await setup(t, { settings: { showOn: 'click' } });
  const ref = plugin.createRef('John 3', plugin.lookup('John 3'));
  document.body.append(ref);
  ref.click();
  await flush();
  assert.ok(query('.bvt-popover.bvt-show'));
  assert.deepEqual([...document.querySelectorAll('.bvt-pop-footer button, .bvt-pop-footer a')]
    .map(button => button.getAttribute('aria-label')), ['Copy John 3', 'Insert John 3']);
  const line = query('.bvt-pop-body [data-verse="17"] .bvt-line:last-child');
  const range = document.createRange();
  range.selectNodeContents(line);
  document.getSelection().addRange(range);
  line.click();
  await flush();
  assert.equal(plugin.reader, undefined);
  document.getSelection().removeAllRanges();
  line.click();
  await flush();
  assert.equal(query('.modal'), null);
  assert.equal(query('.bvt-show'), null);
  assert.equal(plugin.reader.info.ref, 'John 3:17');
  assert.equal(document.querySelectorAll('.bvt-highlight').length, 1);
  assert.equal(query('.bvt-selected'), null);
  query('.bvt-chap-body [data-verse="18"]').click();
  assert.equal(query('.bvt-selected').dataset.verse, '18');
});

test('Enter on the preview body opens the entire referenced range', async (t) => {
  const { plugin, query, window, document } = await setup(t);
  await plugin.showPopover(document.body, plugin.lookup('John 3:16-18'));
  query('.bvt-pop-body').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await flush();
  assert.equal(plugin.reader.info.ref, 'John 3:16-18');
});

test('mobile tap previews, swipe down dismisses, swipe up opens the chapter', async (t) => {
  const { plugin, window, document, query } = await setup(t, { mobile: true });
  const ref = plugin.createRef('John 3:16', plugin.lookup('John 3:16'));
  document.body.append(ref);
  function swipe(end) {
    ref.click();
    const handle = query('.bvt-sheet.bvt-show .bvt-handle');
    const send = (type, props) => handle.dispatchEvent(Object.assign(
      new window.Event(type, { bubbles: true }), props));
    send('touchstart', { touches: [{ clientY: 100 }] });
    send('touchend', { changedTouches: [{ clientY: end }] });
  }
  swipe(180);
  assert.equal(query('.bvt-show'), null);
  swipe(25);
  await flush();
  assert.equal(query('.bvt-reader .bvt-highlight').dataset.verse, '16');
  assert.equal(query('.bvt-show'), null);
  assert.equal(plugin.reader.info.ref, 'John 3:16');
});

test('a failed download can be retried without losing the selected passage', async (t) => {
  const { plugin, query } = await setup(t);
  let calls = 0;
  plugin.downloadChapter = async () => {
    if (++calls === 1) throw new Error('Offline');
    return [{ verse: 16, text: 'Recovered' }];
  };
  await plugin.openChapter(plugin.lookup('John 3:16'));
  await flush();
  assert.equal(plugin.cache.size, 0);
  assert.equal(plugin.pending.size, 0);
  query('.bvt-chap-body button').click();
  await flush();
  assert.equal(query('.bvt-highlight').textContent.trim(), '16\u202fRecovered');
  assert.equal(plugin.reader.history.length, 1);
});

test('lookup opens with Enter, reuses recent passages and follows preview translation changes', async (t) => {
  const { plugin, query, window, commands, document } = await setup(t);
  commands['open-reference'].callback();
  const field = query('.bvt-lookup-input');
  field.value = 'jn 3:16';
  field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await flush();
  const info = plugin.lookup('Romans 8:17');
  await plugin.showPopover(document.body, info);
  const select = query('.bvt-popover select');
  select.value = 'kjv';
  select.dispatchEvent(new window.Event('change'));
  await flush();
  query('.bvt-pop-body .bvt-verse').click();
  await flush();
  assert.equal(plugin.reader.version, 'kjv');
  commands['open-reference'].callback();
  const recent = document.querySelectorAll('.bvt-recent button');
  assert.deepEqual([...recent].map(el => el.textContent), ['Romans 8:17', 'John 3:16']);
  recent[1].click();
  await flush();
  assert.equal(plugin.reader.info.ref, 'John 3:16');
});

test('editor clicks keep the caret in place and Alt-click passes through for editing', async (t) => {
  const { plugin, document, window } = await setup(t);
  const editor = document.body.createDiv({ cls: 'cm-content' });
  const ref = plugin.createRef('John 3', plugin.lookup('John 3'));
  editor.append(ref);
  const mouse = (type, altKey) => new window.MouseEvent(type, { bubbles: true, cancelable: true, altKey });
  assert.equal(ref.dispatchEvent(mouse('mousedown', false)), false);
  assert.equal(ref.dispatchEvent(mouse('mousedown', true)), true);
  assert.equal(ref.dispatchEvent(mouse('click', true)), true);
  await flush();
  assert.equal(plugin.reader, undefined);
});

test('the picker shows only books and chapters and opens a chapter with one click', async (t) => {
  const { plugin, query, document, requests } = await setup(t);
  await plugin.openChapter(plugin.lookup('John 3:16'));
  await flush();
  query('.bvt-chap-title').click();
  assert.equal(document.querySelectorAll('.bvt-books .bvt-choice').length, 66);
  assert.equal(query('.bvt-books [aria-pressed=true]').textContent, 'John');
  assert.equal(query('.bvt-chapters [aria-pressed=true]').textContent, '3');
  assert.deepEqual([...document.querySelectorAll('.bvt-column-label')].map(el => el.textContent),
    ['Book', 'Chapter']);
  assert.equal(query('.bvt-verses, .bvt-whole, .bvt-picker-footer, .bvt-picker .mod-cta'), null);
  query('.bvt-books [value="Psalms"]').click();
  assert.equal(document.querySelectorAll('.bvt-chapters .bvt-choice').length, 150);
  assert.equal(requests.length, 1);
  query('.bvt-chapters [value="119"]').click();
  assert.equal(query('.bvt-picker'), null);
  assert.equal(plugin.reader.info.ref, 'Psalms 119');
  assert.equal(plugin.reader.info.vStart, null);
  assert.equal(plugin.reader.history.length, 2);
  await flush();
  assert.equal(requests.length, 2);
  assert.equal(query('.bvt-insert').textContent, 'Insert chapter');
});

test('the mobile picker browses locally and opens single-chapter books from the chapter tab', async (t) => {
  const { plugin, query, commands, window, document, requests } = await setup(t, { mobile: true });
  commands['open-reference'].callback();
  assert.equal(document.querySelectorAll('.bvt-steps button').length, 2);
  assert.ok(query('.bvt-steps [data-step="chapters"]').disabled);
  query('.bvt-books [value="John"]').click();
  query('.bvt-steps [data-step="books"]').click();
  const search = query('.bvt-lookup-input');
  search.value = 'jud';
  search.dispatchEvent(new window.Event('input'));
  query('.bvt-books [value="Jude"]').click();
  assert.equal(query('.bvt-steps [aria-pressed="true"]').dataset.step, 'chapters');
  assert.equal(document.querySelectorAll('.bvt-chapters .bvt-choice').length, 1);
  assert.equal(requests.length, 0);
  query('.bvt-chapters [value="1"]').click();
  assert.equal(query('.bvt-picker'), null);
  await flush();
  assert.equal(plugin.reader.info.ref, 'Jude 1');
  assert.equal(requests.length, 1);
});

test('the preview picker opens the current chapter without retaining the cited verse', async (t) => {
  const { plugin, document, query } = await setup(t);
  await plugin.openChapter(plugin.lookup('James 1'));
  await plugin.showPopover(document.body, plugin.lookup('John 3:16'));
  query('.bvt-pop-ref .bvt-chap-title').click();
  assert.equal(query('.bvt-show'), null);
  assert.equal(query('.bvt-books [aria-pressed=true]').textContent, 'John');
  query('.bvt-chapters [aria-pressed=true]').click();
  assert.equal(query('.bvt-picker'), null);
  await flush();
  assert.equal(plugin.reader.info.ref, 'John 3');
  assert.equal(query('.bvt-reader .bvt-highlight'), null);
});

test('filtering books replaces the chapter grid before a chapter can be opened', async (t) => {
  const { plugin, query, window } = await setup(t);
  await plugin.openChapter(plugin.lookup('John 3:16'));
  query('.bvt-chap-title').click();
  const search = query('.bvt-lookup-input');
  search.value = 'zzzz';
  search.dispatchEvent(new window.Event('input'));
  assert.equal(query('.bvt-chapters button'), null);
  search.value = 'eph';
  search.dispatchEvent(new window.Event('input'));
  query('.bvt-chapters [value="5"]').click();
  assert.equal(plugin.reader.info.ref, 'Ephesians 5');
  assert.equal(query('.bvt-picker'), null);
});

test('search still opens typed verse ranges and moves keyboard focus from book to chapter', async (t) => {
  const { plugin, document, query, commands, window } = await setup(t);
  commands['open-reference'].callback();
  const search = query('.bvt-lookup-input');
  const enter = (term) => {
    search.value = term;
    search.dispatchEvent(new window.Event('input'));
    search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  };
  enter('ps');
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Psalms 1');
  enter('jn 3:16-17');
  await flush();
  assert.equal(query('.bvt-picker'), null);
  assert.equal(plugin.reader.info.ref, 'John 3:16-17');
  assert.equal(document.querySelectorAll('.bvt-highlight').length, 2);
});

test('rich copy, plain fallback, Markdown and callouts retain the same passage structure', async (t) => {
  const { plugin, query, window, document, workspace, option, clipboard } = await setup(t);
  const sample = [
    { verse: 1, heading: 'Title & theme', inscription: 'A song', para: true, text: 'First.' },
    { verse: 2, text: 'Second.' },
    { verse: 3, para: true, text: 'Next paragraph.' },
    { verse: 4, poet: true, text: 'First line\n\tSecond <line>' },
    { verse: 5, poet: true, para: true, text: 'Last line' },
  ];
  plugin.downloadChapter = async () => sample;
  let formats;
  window.ClipboardItem = class { constructor(items) { formats = items; } };
  window.Blob = class { constructor(parts) { this.text = parts.join(''); } };
  // The clipboard mock is kept separate from the user's system clipboard.
  clipboard.write = async () => {};
  const inserts = [];
  const note = {
    file: {}, getMode: () => 'source',
    editor: {
      getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lineCount: () => 1,
      posToOffset: () => 0, offsetToPos: () => ({}), setCursor() {}, focus() {},
      replaceRange: (text) => inserts.push(text),
    },
  };
  note.leaf = { view: note };
  workspace.note = note;
  await plugin.showPopover(document.body, plugin.lookup('Ps 23'));
  query('[aria-label="Copy Psalms 23"]').click();
  await flush();
  const html = new window.DOMParser().parseFromString(formats['text/html'].text, 'text/html');
  assert.equal(html.querySelector('strong').textContent, 'Title & theme');
  assert.equal(html.querySelector('em').textContent, 'A song');
  assert.equal(html.querySelectorAll('sup').length, 5);
  assert.equal(html.querySelectorAll('br').length, 1);
  assert.equal(html.querySelector('line'), null);
  assert.match(formats['text/plain'].text, /First\. ²\u2009Second\.\n\n³\u2009Next paragraph\./);
  assert.match(formats['text/plain'].text, /First line\n\u2003\u2003Second <line>\n\n\u2003⁵/);
  clipboard.write = async () => { throw new Error('Only plain text available'); };
  query('[aria-label="Copy Psalms 23"]').click();
  await flush();
  assert.equal(clipboard.text, formats['text/plain'].text);
  query('.bvt-insert').click();
  query('.bvt-insert').dispatchEvent(new window.MouseEvent('click', { shiftKey: true, bubbles: true }));
  assert.match(inserts[0], /^\*\*Title & theme\*\*\n\n\*A song\*\n\n¹/);
  assert.match(inserts[0], /First line  \n\u2003\u2003Second \\<line\\>/);
  assert.match(inserts[0], /\*— Psalms 23 \(NIV 2011\)\*\n$/);
  assert.match(inserts[1], /^> \[!quote\] Psalms 23 \(NIV 2011\)\n> \*\*Title & theme\*\*\n>\n> \*A song\*/);
  assert.ok(inserts[1].trimEnd().split('\n').every(line => line.startsWith('>')));
});

test('only a reader overlapping the floating status bar reserves its height', async (t) => {
  const { plugin, document, leaves } = await setup(t);
  await plugin.openChapter(plugin.lookup('Ecclesiastes 2'));
  const view = leaves[0].view;
  const el = view.contentEl;
  const bar = document.body.createDiv({ cls: 'status-bar' });
  const rect = { top: 60, bottom: 700, left: 800, right: 1200 };
  el.getBoundingClientRect = () => rect;
  bar.getBoundingClientRect = () => ({
    top: 672.5, bottom: 700, height: 27.5, left: 940, right: 1200, width: 260,
  });
  const inset = () => {
    view.onResize();
    return el.style.getPropertyValue('--bvt-status-overlap');
  };
  assert.equal(inset(), '28px');
  rect.bottom = 500;
  assert.equal(inset(), '0px');
  rect.bottom = 700;
  rect.left = 0;
  rect.right = 400;
  assert.equal(inset(), '0px');
  bar.remove();
  assert.equal(inset(), '0px');
});

test('Option-click inserts a single verse and plain number clicks use the shared actions', async (t) => {
  const { plugin, query, workspace, window, option, clipboard } = await setup(t);
  const inserts = [];
  const note = {
    file: {}, getMode: () => 'source',
    editor: {
      getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lineCount: () => 1,
      posToOffset: () => 0, offsetToPos: () => ({}), setCursor() {}, focus() {},
      replaceRange: (text) => inserts.push(text),
    },
  };
  note.leaf = { view: note };
  workspace.note = note;
  await plugin.openChapter(plugin.lookup('Ecclesiastes 2'));
  query('.bvt-compare').click();
  await flush();
  const secondary = query('.bvt-pane:last-child [data-verse="17"] .bvt-vn');
  secondary.dispatchEvent(new window.MouseEvent('click', { bubbles: true, altKey: true }));
  assert.equal(inserts[0], '\u2003verse 17  \n\u2003second line\n\n*— Ecclesiastes 2:17 (ESV)*\n');
  assert.equal(query('.bvt-selected'), null);
  const toggle = n => query('.bvt-pane:first-child [data-verse="' + n + '"] .bvt-vn').click();
  toggle(16);
  query('.bvt-insert').click();
  assert.equal(inserts[1], 'verse 16\n\n*— Ecclesiastes 2:16 (NIV 2011)*\n');
  toggle(16);
  toggle(15);
  option('Insert as callout', '.bvt-insert').run();
  assert.equal(inserts[2], '> [!quote] Ecclesiastes 2:15 (NIV 2011)\n> verse 15\n');
  toggle(15);
  toggle(18);
  query('.bvt-actions button').click();
  assert.equal(clipboard.text, 'verse 18\n\n— Ecclesiastes 2:18 (NIV 2011)');
  assert.equal(plugin.reader.info.ref, 'Ecclesiastes 2');
  assert.equal(plugin.reader.history.length, 1);
});

test('a verse is one keyboard target across number, text and poetry in the reader and preview', async (t) => {
  const { plugin, query, document, window, clipboard } = await setup(t);
  const send = (el, key, extra = {}) => el.dispatchEvent(
    new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
  await plugin.showPopover(document.body, plugin.lookup('John 3:16-18'));
  assert.equal(query('.bvt-pop-body button'), null);
  const first = query('.bvt-pop-body .bvt-verse[tabindex="0"]');
  assert.equal(first.getAttribute('role'), 'link');
  send(first, 'ArrowDown');
  assert.equal(document.activeElement.dataset.verse, '17');
  send(document.activeElement, 'Enter');
  await flush();
  const body = query('.bvt-chap-body');
  const verse = body.querySelector('[data-verse="17"]');
  assert.equal(body.querySelectorAll('.bvt-verse').length, 4);
  assert.equal(body.querySelectorAll('[tabindex="0"]').length, 1);
  assert.equal(body.querySelector('button'), null);
  assert.equal(verse.tabIndex, 0);
  assert.equal(verse.getAttribute('role'), 'button');
  assert.equal(verse.querySelectorAll('.bvt-line').length, 2);
  assert.equal(verse.querySelectorAll('sup').length, 1);
  assert.equal(send(verse, ' '), false);
  assert.equal(verse.getAttribute('aria-pressed'), 'true');
  assert.equal(send(verse, ' ', { repeat: true }), false);
  assert.equal(verse.getAttribute('aria-pressed'), 'true');
  send(verse, 'ArrowDown');
  assert.equal(document.activeElement.dataset.verse, '18');
  assert.equal(verse.tabIndex, -1);
  assert.equal(send(document.activeElement, 'Enter'), false);
  send(document.activeElement, 'c', { metaKey: true });
  assert.match(clipboard.text, /John 3:17-18/);
  send(document.activeElement, 'Escape');
  assert.equal(body.querySelector('.bvt-selected'), null);
  assert.equal(body.querySelectorAll('[tabindex="0"]').length, 1);
});

test('Option-click works on a poetry continuation without changing the selection', async (t) => {
  const { plugin, query, window } = await setup(t);
  await plugin.openChapter(plugin.lookup('Eph4'));
  await flush();
  let inserted;
  plugin.insert = (text) => { inserted = text; };
  query('[data-verse="15"]').click();
  query('[data-verse="17"] .bvt-line:last-child .bvt-line-text').dispatchEvent(
    new window.MouseEvent('click', { altKey: true, bubbles: true }));
  assert.match(inserted, /verse 17  \n\u2003second line/);
  assert.match(inserted, /Ephesians 4:17/);
  assert.equal(query('.bvt-selected').dataset.verse, '15');
});

test('bottom chapter controls and arrow keys navigate without capturing editor or select keys', async (t) => {
  const { plugin, query, window, document } = await setup(t);
  await plugin.openChapter(plugin.lookup('John 1:16'));
  await flush();
  const key = (target, key) => target.dispatchEvent(
    new window.KeyboardEvent('keydown', { key, cancelable: true, bubbles: true }));
  assert.equal(query('.bvt-navigation button').title, 'Luke 24');
  key(query('.bvt-pop-select'), 'ArrowRight');
  key(document.body, 'ArrowRight');
  assert.equal(plugin.reader.info.ref, 'John 1:16');
  const current = query('.bvt-verse[tabindex="0"]');
  assert.equal(current.dataset.verse, '16');
  key(current, 'ArrowDown');
  assert.equal(document.activeElement.dataset.verse, '17');
  query('.bvt-navigation button:last-child').click();
  assert.equal(plugin.reader.info.ref, 'John 2');
  key(document.activeElement, 'ArrowRight');
  assert.equal(plugin.reader.info.ref, 'John 3');
  key(document.activeElement, 'ArrowLeft');
  assert.equal(plugin.reader.info.ref, 'John 2');
  query('.bvt-navigation button').click();
  assert.equal(plugin.reader.info.ref, 'John 1');
  await plugin.openChapter(plugin.lookup('John 21'));
  assert.equal(query('.bvt-navigation button:last-child').title, 'Acts 1');
  key(query('.bvt-chap-body'), 'ArrowRight');
  assert.equal(plugin.reader.info.ref, 'Acts 1');
  key(document.activeElement, 'ArrowLeft');
  assert.equal(plugin.reader.info.ref, 'John 21');
});

test('navigation crosses single-chapter books and stops at the first and last book', async (t) => {
  const { plugin, query, click } = await setup(t);
  await plugin.openChapter(plugin.lookup('1 John 5:16'));
  click('Pin passage');
  query('.bvt-compare').click();
  for (const ref of ['2 John 1', '3 John 1', 'Jude 1', 'Revelation 1']) {
    click('Next chapter');
    assert.equal(plugin.reader.info.ref, ref);
    assert.equal(plugin.reader.info.vStart, null);
  }
  for (const ref of ['Jude 1', '3 John 1', '2 John 1', '1 John 5']) {
    click('Previous chapter');
    assert.equal(plugin.reader.info.ref, ref);
  }
  assert.equal(plugin.reader.pinned, true);
  assert.equal(plugin.reader.compare, 'esv');
  click('Pin passage');
  await plugin.openChapter(plugin.lookup('Genesis 1'));
  assert.equal(query('.bvt-navigation button').disabled, true);
  click('Previous chapter');
  assert.equal(plugin.reader.info.ref, 'Genesis 1');
  await plugin.openChapter(plugin.lookup('Revelation 22'));
  assert.equal(query('.bvt-navigation button:last-child').disabled, true);
  click('Next chapter');
  assert.equal(plugin.reader.info.ref, 'Revelation 22');
});

test('the reader has one set of chapter controls and no duplicate picker or overflow menu', async (t) => {
  const { plugin, query, document, option } = await setup(t);
  await plugin.openChapter(plugin.lookup('Ephesians 4'));
  await flush();
  const reader = plugin.reader.root;
  const count = (selector) => reader.querySelectorAll(selector).length;
  for (const comparing of [false, true]) {
    if (comparing) {
      query('.bvt-compare').click();
      await flush();
    }
    assert.equal(count('[aria-label="Next chapter"]'), 1);
    assert.equal(count('[aria-label="Previous chapter"]'), 1);
    assert.equal(count('.bvt-chap-header .bvt-navigation'), 0);
    assert.equal(count('.bvt-chap-footer .bvt-navigation'), 1);
    assert.equal(count('[aria-haspopup="dialog"]'), 1);
    assert.equal(count('[aria-label="More options"],[aria-label="Insert options"]'), 0);
    assert.equal(count('.bvt-chap-header select'), comparing ? 0 : 1);
    assert.equal(count('.bvt-pane-tools select'), comparing ? 2 : 0);
    assert.equal(count('.bvt-actions'), comparing ? 2 : 1);
    assert.equal(option('Choose passage…'), undefined);
    for (const body of reader.querySelectorAll('.bvt-chap-body')) {
      assert.ok(!body.hasAttribute('aria-label'));
      assert.match(document.getElementById(body.getAttribute('aria-labelledby')).textContent, /Ephesians 4/);
    }
  }
  query('.bvt-compare').click();
  await flush();
  assert.equal(count('.bvt-chap-footer .bvt-insert'), 1);
  assert.equal(count('.bvt-pane-tools'), 0);
});

test('mobile insertion offers the two formats through one button', async (t) => {
  const { plugin, query, document, option, notices } = await setup(t, { mobile: true });
  await plugin.showPopover(document.body, plugin.lookup('Matthew 6:16'));
  assert.equal(query('.bvt-insert').getAttribute('aria-haspopup'), 'menu');
  option('Insert Matthew 6:16', 'Insert Matthew 6:16').run();
  option('Insert as callout', 'Insert Matthew 6:16').run();
  assert.equal(notices.length, 2);
  assert.ok(notices.every((text) => text.includes('editing mode')));
});

test('clicking verse text selects whole verses for copy and insert without navigating', async (t) => {
  const { plugin, query, document, clipboard, window, workspace } = await setup(t);
  await plugin.openChapter(plugin.lookup('John 3:16'));
  await flush();
  const body = query('.bvt-chap-body');
  const verse = (n) => query('[data-verse="' + n + '"]');
  const copy = () => query('.bvt-actions .bvt-icon').click();
  const key = (key, mods = {}) => body.dispatchEvent(
    new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...mods }));
  // The second line of a poem must select every line of the verse.
  verse(17).querySelector('.bvt-line:last-child').click();
  assert.equal(document.querySelectorAll('.bvt-selected').length, 1);
  assert.equal(document.querySelectorAll('.bvt-selected .bvt-line').length, 2);
  assert.equal(document.activeElement, verse(17));
  assert.equal(query('.bvt-actions .bvt-icon').textContent, 'Copy');
  copy();
  assert.equal(clipboard.text, '\u2003verse 17\n\u2003second line\n\n— John 3:17 (NIV 2011)');
  verse(18).click();
  verse(15).click();
  assert.equal(key('c', { metaKey: true }), false);
  assert.match(clipboard.text, /John 3:15,17-18/);
  assert.doesNotMatch(clipboard.text, /verse 16/);
  assert.ok(clipboard.text.indexOf('verse 15') < clipboard.text.indexOf('verse 17'));
  verse(15).click();
  assert.equal(key('c', { ctrlKey: true }), false);
  assert.match(clipboard.text, /John 3:17-18/);
  let inserted;
  const note = {
    file: {}, getMode: () => 'source',
    editor: {
      getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lineCount: () => 1,
      posToOffset: () => 0, offsetToPos: () => ({}), setCursor() {}, focus() {},
      replaceRange: (text) => { inserted = text; },
    },
  };
  note.leaf = { view: note };
  workspace.note = note;
  query('.bvt-insert').click();
  assert.match(inserted, /John 3:17-18/);
  assert.doesNotMatch(inserted, /verse 16/);
  assert.equal(key('Escape'), false);
  assert.equal(query('.bvt-selected'), null);
  copy();
  assert.equal(clipboard.text, 'verse 16\n\n— John 3:16 (NIV 2011)');
  assert.equal(plugin.reader.history.length, 1);
});

test('numbers and text toggle the same selection while dragging keeps native text selection', async (t) => {
  const { plugin, query, document, window, clipboard } = await setup(t);
  await plugin.openChapter(plugin.lookup('Ephesians 6'));
  await flush();
  const text = query('[data-verse="16"]');
  const range = document.createRange();
  range.selectNodeContents(text.lastChild);
  const selection = document.getSelection();
  selection.addRange(range);
  text.click();
  assert.equal(query('.bvt-selected'), null);
  selection.removeAllRanges();
  text.click();
  assert.ok(query('.bvt-selected'));
  const number = query('[data-verse="17"] .bvt-vn');
  assert.equal(number.tagName, 'SUP');
  assert.equal(number.hasAttribute('tabindex'), false);
  assert.equal(number.hasAttribute('role'), false);
  const verse = number.closest('.bvt-verse');
  number.click();
  assert.equal(verse.getAttribute('aria-pressed'), 'true');
  assert.equal(document.activeElement, verse);
  query('.bvt-actions button').click();
  assert.match(clipboard.text, /Ephesians 6:16-17/);
  query('[data-verse="17"]').click();
  assert.equal(verse.getAttribute('aria-pressed'), 'false');
  assert.equal(query('.bvt-selected').dataset.verse, '16');
  assert.equal(document.querySelectorAll('.bvt-selected').length, 1);
  selection.removeAllRanges();
  selection.addRange(range);
  assert.equal(selection.toString().trim(), 'verse 16');
  assert.equal(text.dispatchEvent(new window.KeyboardEvent('keydown',
    { bubbles: true, cancelable: true, key: 'c', metaKey: true })), true);
  selection.removeAllRanges();
  text.click();
  assert.equal(query('.bvt-insert').textContent, 'Insert chapter');
  text.click();
  query('.bvt-navigation button:last-child').click();
  await flush();
  assert.equal(plugin.reader.info.ref, 'Philippians 1');
  assert.equal(query('.bvt-selected'), null);
  assert.equal(query('.bvt-insert').textContent, 'Insert chapter');
});

test('Compare preserves selected verses, synchronizes changes and remembers the second translation', async (t) => {
  const settings = {};
  const { plugin, query, clipboard, document, window, workspace } = await setup(t, { settings });
  const change = async (label, key) => {
    const select = query('[aria-label="' + label + '"]');
    select.focus();
    select.value = key;
    select.dispatchEvent(new window.Event('change'));
    await flush();
    assert.equal(document.activeElement.getAttribute('aria-label'), label);
  };
  const toggle = async () => { query('.bvt-compare').click(); await flush(); };
  const selected = () => [...document.querySelectorAll('.bvt-pane')].map(pane =>
    [...pane.querySelectorAll('.bvt-selected')].map(span => span.dataset.verse));
  await plugin.openChapter(plugin.lookup('John 3:16'));
  await flush();
  query('[data-verse="17"]').click();
  query('[data-verse="15"]').click();
  await toggle();
  assert.deepEqual(selected(), [['15', '17'], ['15', '17']]);
  await change('Comparison translation', 'kjv');
  assert.deepEqual(selected(), [['15', '17'], ['15', '17']]);
  query('.bvt-pane:last-child [data-verse="18"]').click();
  assert.deepEqual(selected(), [['15', '17', '18'], ['15', '17', '18']]);
  query('.bvt-pane:last-child .bvt-actions button').click();
  assert.match(clipboard.text, /John 3:15,17-18 \(KJV\)/);
  assert.doesNotMatch(clipboard.text, /verse 16/);
  let inserted;
  const note = {
    file: {}, getMode: () => 'source',
    editor: {
      getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lineCount: () => 1,
      posToOffset: () => 0, offsetToPos: () => ({}), setCursor() {}, focus() {},
      replaceRange: (text) => { inserted = text; },
    },
  };
  note.leaf = { view: note };
  workspace.note = note;
  query('.bvt-pane:first-child .bvt-insert').click();
  assert.match(inserted, /John 3:15,17-18 \(NIV 2011\)/);
  assert.doesNotMatch(inserted, /verse 16/);
  await toggle();
  assert.deepEqual(selected(), [['15', '17', '18']]);
  await change('Translation', 'web');
  await toggle();
  assert.equal(query('[aria-label="Comparison translation"]').value, 'kjv');
  assert.deepEqual(selected(), [['15', '17', '18'], ['15', '17', '18']]);
  assert.equal(plugin.reader.history.length, 1);
  query('.bvt-pane:last-child .bvt-chap-body').dispatchEvent(
    new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.deepEqual(selected(), [[], []]);
  query('.bvt-pane:last-child .bvt-actions button').click();
  assert.match(clipboard.text, /John 3:16 \(KJV\)/);
  const restart = await setup(t, { settings });
  await restart.plugin.openChapter(restart.plugin.lookup('John 4'));
  restart.query('.bvt-compare').click();
  assert.equal(restart.plugin.reader.version, 'web');
  assert.equal(restart.plugin.reader.compare, 'kjv');
  assert.equal(restart.query('.bvt-selected'), null);
});

test('a late comparison uses the live selection and only cites available verses', async (t) => {
  const { plugin, query, clipboard } = await setup(t);
  await plugin.openChapter(plugin.lookup('John 3'));
  await flush();
  let finish;
  plugin.downloadChapter = () => new Promise(resolve => { finish = resolve; });
  query('[data-verse="16"]').click();
  query('.bvt-compare').click();
  await flush();
  query('[data-verse="18"]').click();
  finish([{ verse: 18, text: 'Translated' }]);
  await flush();
  const second = query('.bvt-pane:last-child');
  second.querySelector('.bvt-actions button').click();
  assert.equal(clipboard.text, 'Translated\n\n— John 3:18 (ESV)');
  second.querySelector('.bvt-selected').click();
  assert.ok(second.querySelector('.bvt-actions').hidden);
  assert.equal(query('.bvt-selected').dataset.verse, '16');
  query('.bvt-navigation button:last-child').click();
  await flush();
  assert.equal(query('.bvt-selected'), null);
  assert.equal(plugin.reader.selection.numbers.size, 0);
});

test('mobile preview text opens a single verse for copying in the sidebar', async (t) => {
  const mobile = await setup(t, { mobile: true });
  await mobile.plugin.showPopover(mobile.document.body, mobile.plugin.lookup('John 3:16-18'));
  mobile.query('[data-verse="18"]').click();
  await flush();
  assert.equal(mobile.plugin.reader.info.ref, 'John 3:18');
  mobile.query('.bvt-reader .bvt-actions button').click();
  assert.equal(mobile.clipboard.text, 'verse 18\n\n— John 3:18 (NIV 2011)');
});
