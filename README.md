# Reader

Personal EPUB/PDF reader (PWA). Books, notes, stats and goals are stored only in the browser on the device (IndexedDB); nothing is uploaded. Word (.docx), text, Markdown and web page files are converted to EPUB on the device when added.

Privacy notes:
- The "Define" button sends the selected word to api.dictionaryapi.dev.
- All other code (JSZip, epub.js, pdf.js 4.10.38 (legacy build)) is served from this repo's `lib/` folder; no third-party scripts are loaded.

Libraries: JSZip 3.10.1 (MIT/GPLv3), epub.js 0.3.93 (BSD-2), pdf.js 4.10.38 (legacy build) (Apache-2.0). Font: Manrope (SIL OFL 1.1), bundled in `lib/`. Licence texts in `lib/`.
