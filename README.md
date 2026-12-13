# Bible Verse Tips

Read a passage alongside your Obsidian notes. Hover over a reference for a quick
preview, or click to open its chapter in the right sidebar. The sidebar title
shows the book and chapter. The reader scrolls to the cited verse and highlights
the whole range. No API key or setup is needed.

## Reading and writing

| Action | Desktop behavior |
| --- | --- |
| Hover over a reference | Preview the passage without moving the sidebar. |
| Click a reference | Open or update the same sidebar reader. |
| Alt-click (Option-click on Mac) | Edit the reference in the note. |
| Enter on a focused reference in Reading view | Use the click action. |

If you prefer a preview on click, change **Show verse preview on** in settings.
Click any verse in a preview to open the sidebar at that verse. Press Enter
with the preview text focused to open the original passage. The preview’s
Copy and Insert buttons apply to the whole excerpt.

### Choose a passage

Click the **passage title** in a preview or the sidebar. Choose a book,
then click a chapter number to open it immediately. On narrow screens,
the book list and chapter grid appear in separate tabs.

Type a book name or abbreviation to filter the list. To jump to a passage,
enter a reference and press Enter. Capitalization and spaces are optional.
The picker also lists your 12 most recent passages for this session.

| Search | Opens |
| --- | --- |
| `ps23` | Psalms 23 |
| `1Cor13:4-7` | 1 Corinthians 13:4–7 |
| `Jn3;16` | John 3:16 |
| `Jn3:16; Ps23` | John 3:16 and Psalms 23 |
| `Rom8:28; 12:2` | Romans 8:28 and Romans 12:2 |

A semicolon followed by a verse number can replace the colon. To look up
multiple passages, separate references with semicolons. The first opens
immediately. Choose another reference below the sidebar title to read it.
Click **×** beside a reference to close it. The row disappears when only one
passage remains. Copy and Insert apply to the active passage or selected verses.

### Reader controls

- **Pin** keeps the current passage in its sidebar tab and pauses Follow
  cursor. Other references open in a separate sidebar tab that you can
  reuse. You can still navigate directly inside the pinned reader.
- Set **Follow cursor** in settings or use **Toggle follow cursor** in the
  command palette. It opens a reference when you pause on it in the desktop
  editor. Selecting text or pinning the reader pauses this behavior.
- Use **Previous** and **Next** in the bottom bar or the left and right arrow
  keys when the passage has focus. Navigation continues across books in both
  directions, from Genesis 1 through Revelation 22. In a narrow sidebar,
  the buttons show just the chevrons.
- On desktop, right-click the sidebar title for passage history and links
  to Bible Gateway.
- Use the translation code to change versions. The two-column icon toggles
  comparison. In comparison mode, the translation selector, Copy and Insert
  sit together above each passage. The second translation appears below the
  first in narrow panes. The reader remembers your comparison translation
  separately from your default translation.

The reader preserves paragraphs, poetry, and section headings where supplied
by the translation. Available versions include NIV, NLT, ESV, NKJV, NASB, AMP,
MSG, NET, KJV and WEB, with additional translations in Latin, Portuguese,
German, Greek, Hebrew and Chinese.

## Quoting a passage

In the sidebar, **click or tap anywhere on a verse** to select it.
The number and all lines of poetry belong to the same verse. Select more
verses in any order, then choose **Copy** or **Insert**. You can also press
**⌘C** on Mac or **Ctrl+C** on Windows and Linux while the passage has focus.
Selected verses are underlined. Quotes follow chapter order and cite only
the selected verses, including gaps such as `John 3:15,17-18`.

Tap a selected verse again to remove it, or press Escape to clear the
selection. Drag over text to select just a few words as usual.

Both comparison panes highlight the same selection. Turning comparison on
or off and switching translations keep it intact. Copy or Insert uses the
translation in that pane and cites only the selected verses it contains.
Opening a different passage clears the selection.

**To insert one verse**, Option-click anywhere on it on Mac or Alt-click
on Windows and Linux. This preserves your existing selection.

With a verse focused, use the up and down arrows to move between verses.
Press Enter or Space to toggle the verse in the sidebar or open it from
a preview.

Without a selection, **Copy**, **Insert** and **Insert as callout** use
the original reference, including the entire chapter for a chapter-only
reference.

**Copy** provides rich text to apps that accept it. The plain-text fallback
keeps paragraph breaks, verse numbers and poetry indentation. Styling depends
on the app receiving the paste.

**Insert** puts a formatted Markdown passage at the cursor in the last active
note. Keep the note open in editing mode. Headings, inscriptions, paragraphs,
stanzas and line breaks follow the reader. Shift-click **Insert** to make
a callout, or right-click **Insert** and choose **Insert as callout**.
On mobile, tap **Insert** to choose the format.

> [!quote] Philippians 4:13 (KJV)
> I can do all things through Christ which strengtheneth me.

## Lookup and keyboard shortcuts

Find these commands in the command palette or assign shortcuts under
**Settings → Hotkeys** by searching for **Bible Verse Tips**.

- **Open reference** accepts searches like `rom 8:28`, `1 cor 13:4-7` and
  `ps 23`, and lists recent passages.
- **Open reference under cursor** opens the reference at the caret in the editor.
- **Toggle follow cursor** switches automatic opening on or off on desktop.

Automatic detection in Reading view and Live Preview is case-sensitive.
Use `John 3:16`, `1 Corinthians 13:4-7`, `Rom 8:28`, `Ps 23` or `Genesis 1`.
This keeps phrases like “my job 2 days ago” as ordinary text.

## Mobile

Tap a reference to preview it. Tap verse text to open that verse in the
sidebar, or swipe up on the handle to open the original passage. Swipe down
on the handle or tap outside to dismiss. Long excerpts scroll inside the sheet.

## Network and offline use

The plugin fetches whole chapters on demand, including for previews,
comparisons and cursor following. Browsing the picker works offline.
Requests identify the book, chapter and translation. Note contents are not sent. Providers include

- [api.nlt.to](https://api.nlt.to) for NLT section headings, paragraphs and poetry.
- [bolls.life](https://bolls.life) for NIV, ESV, NKJV, NASB and most other
  translations, including the NLT fallback.
- [bible-api.com](https://bible-api.com) for public-domain texts such as WEB and KJV.

The last 40 downloaded chapters across translations are cached locally for
this vault and device, including across restarts. Use **Clear cache** in
plugin settings to remove downloaded text. A chapter you have never opened
in a particular translation needs a connection. Bible Gateway links open
the selected passage on [biblegateway.com](https://www.biblegateway.com).

## Development

The plugin runs directly from `main.js`, `styles.css` and `manifest.json`.
No build is required. With Node.js 18 or newer, run `npm ci` followed by
`npm test` for the DOM and plugin tests. Tests use simulated Obsidian APIs
and sample data.

## Credits

Scripture is supplied by the providers listed above. Copyrighted translations
remain the property of their respective publishers.

## License

[MIT](LICENSE)
