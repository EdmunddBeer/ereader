# Reader

Personal EPUB/PDF reader (PWA). Books, notes, stats and goals are stored in the browser on the device (IndexedDB). Nothing is uploaded unless you turn on sync. Word (.docx), text, Markdown and web page files are converted to EPUB on the device when added.

Sync (optional, More > Set up sync): books, positions, highlights, bookmarks, stats and goals go to a private GitHub repo of your own. The app refuses a public repo. The token stays in the browser on each device and is not part of any export. Limit: 100 MB per book. Deleted books are hidden everywhere but their files stay in the repo. The code is in `sync.js`; run its tests with `node test/sync.test.js`.

Privacy notes:
- The "Define" button sends the selected word to api.dictionaryapi.dev.
- With sync on, the app talks to api.github.com with your token.
- All other code (JSZip, epub.js, pdf.js 4.10.38 (legacy build)) is served from this repo's `lib/` folder; no third-party scripts are loaded.

Libraries: JSZip 3.10.1 (MIT/GPLv3), epub.js 0.3.93 (BSD-2), pdf.js 4.10.38 (legacy build) (Apache-2.0). Font: Manrope (SIL OFL 1.1), bundled in `lib/`. Licence texts in `lib/`.
