/* ═══════════════════════════════════════════════════════════════════════════
   LUMINARY READER — App Logic
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ── State ───────────────────────────────────────────────────────────────── */
const state = {
  library:       [],
  currentBook:   null,
  currentPage:   0,      // chapter index (epub) | page index (pdf/manga)
  totalPages:    0,
  zoom:          1.0,
  // EPUB paged spread
  epubSpread:    false,
  epubScreen:    0,      // current screen (pair of columns) within chapter
  epubScreens:   0,      // total screens in current chapter
  // Manga
  mangaSpread:   false,
  mangaRtl:      false,
  // misc
  filter:        'all',
  search:        '',
  ctxTarget:     null,
};

/* ── DOM shortcuts ───────────────────────────────────────────────────────── */
const $   = id => document.getElementById(id);
const RC  = () => $('readerCanvas');    // readerCanvas (needed after DOM ready)

/* ── Init ────────────────────────────────────────────────────────────────── */
window.addEventListener('DOMContentLoaded', () => {
  loadTheme();
  loadLibrary();
  setupListeners();
});

/* ═══════════════════════════════════════════════════════════════ LIBRARY ══ */

async function loadLibrary() {
  const res     = await fetch('/api/library');
  state.library = await res.json();
  renderLibrary();
}

function renderLibrary() {
  const q     = state.search.toLowerCase();
  const type  = state.filter;
  const items = state.library.filter(b =>
    (!q || b.title.toLowerCase().includes(q)) &&
    (type === 'all' || b.type === type)
  );

  const grid = $('bookGrid');
  grid.innerHTML = '';
  $('bookCount').textContent = `${items.length} book${items.length !== 1 ? 's' : ''}`;

  if (!items.length) { $('emptyLibrary').style.display = 'flex'; return; }
  $('emptyLibrary').style.display = 'none';

  items.forEach((book, idx) => {
    const pct  = book.total > 0 ? Math.round((book.progress / book.total) * 100) : 0;
    const icon = { pdf: '📄', epub: '📖', manga: '📚' }[book.type] || '📄';
    const card = document.createElement('div');
    card.className  = 'book-card';
    card.dataset.id = book.id;
    card.style.animationDelay = `${idx * 0.04}s`;
    card.innerHTML  = `
      <div id="cv-${book.id}"><div class="book-cover-placeholder">${icon}</div></div>
      <div class="book-info">
        <div class="book-title" title="${esc(book.title)}">${esc(book.title)}</div>
        <span class="book-type-badge badge-${book.type}">${book.type.toUpperCase()}</span>
        <div class="book-progress-bar">
          <div class="book-progress-fill" style="width:${pct}%"></div>
        </div>
        <div class="book-progress-label">${pct}% complete${book.total ? ` · ${book.progress}/${book.total}` : ''}</div>
      </div>
      <div class="book-card-menu">
        <button class="menu-dot" data-id="${book.id}" title="Options">&#8942;</button>
      </div>`;
    grid.appendChild(card);
    loadCover(book.id);
  });
}

async function loadCover(bid) {
  const w = $(`cv-${bid}`);
  if (!w) return;
  try {
    const res = await fetch(`/api/cover/${bid}`);
    if (!res.ok) return;
    const url = URL.createObjectURL(await res.blob());
    w.innerHTML = `<img class="book-cover" src="${url}" alt="cover" loading="lazy"/>`;
  } catch {}
}

/* ═══════════════════════════════════════════════════════════ OPEN BOOK ══ */

async function openBook(bid) {
  const book = state.library.find(b => b.id === bid);
  if (!book) return;

  // Reset all state
  Object.assign(state, {
    currentBook:  book,
    currentPage:  book.progress || 0,
    zoom:         1.0,
    epubSpread:   false,
    epubScreen:   0,
    epubScreens:  0,
    mangaSpread:  false,
    mangaRtl:     false,
  });

  $('tocList').innerHTML = '';
  $('tocPanel').classList.add('hidden');
  $('mangaPills').classList.add('hidden');
  $('epubPills').classList.add('hidden');
  setActivePill('mSingle');
  setActivePill('eSingle');

  showView('reader');
  $('readerTitle').textContent = book.title;
  updateZoomDisplay();

  if      (book.type === 'pdf')   await openPDF(book);
  else if (book.type === 'epub') { $('epubPills').classList.remove('hidden'); await openEPUB(book); }
  else if (book.type === 'manga') { $('mangaPills').classList.remove('hidden'); await openManga(book); }
}

function setActivePill(activeId, ...groupIds) {
  // If called with just one id, make it active — used for single-item resets
  // If called with active + group, toggle within group
  const pill = $(activeId);
  if (pill) pill.classList.add('active');
}

function setPills(group, activeId) {
  // group = array of ids; activeId = the one to highlight
  group.forEach(id => {
    const el = $(id);
    if (el) el.classList.toggle('active', id === activeId);
  });
}

/* ════════════════════════════════════════════════════════════════ PDF ══ */

async function openPDF(book) {
  const info = await (await fetch(`/api/pdf/info?path=${enc(book.path)}`)).json();
  state.totalPages = info.pages;
  updatePageUI();
  await renderPDFPage();
}

async function renderPDFPage() {
  const pc = $('pageContainer');
  pc.innerHTML = '<div class="spinner"></div>';
  const url = `/api/pdf/page?path=${enc(state.currentBook.path)}&page=${state.currentPage}&scale=${(state.zoom * 1.5).toFixed(2)}`;
  const img = new Image();
  img.className = 'reader-page loading';
  img.onload    = () => img.classList.remove('loading');
  img.src       = url;
  pc.innerHTML  = '';
  pc.appendChild(img);
  applyZoomTransform();
  RC().scrollTop = 0;
  saveProgress();
}

/* ═══════════════════════════════════════════════════════════════ EPUB ══ */

async function openEPUB(book) {
  const data = await (await fetch(`/api/epub/chapters?path=${enc(book.path)}`)).json();
  if (data.error) {
    $('pageContainer').innerHTML = `<p style="color:var(--text2);padding:40px">${esc(data.error)}</p>`;
    return;
  }
  state.totalPages = data.total;

  // Build TOC
  $('tocList').innerHTML = data.chapters.map((ch, i) =>
    `<li class="toc-item" data-i="${i}">${esc(ch.title)}</li>`
  ).join('');
  $('tocList').querySelectorAll('.toc-item').forEach(li => {
    li.addEventListener('click', () => {
      state.currentPage = parseInt(li.dataset.i);
      state.epubScreen  = 0;
      renderEPUBChapter();
    });
  });

  updatePageUI();
  await renderEPUBChapter();
}

async function renderEPUBChapter() {
  $('pageContainer').innerHTML = '<div class="spinner"></div>';
  const data = await (await fetch(
    `/api/epub/chapter?path=${enc(state.currentBook.path)}&index=${state.currentPage}`
  )).json();
  if (data.error) { $('pageContainer').innerHTML = `<p>${esc(data.error)}</p>`; return; }

  $('pageContainer').innerHTML = '';

  if (state.epubSpread) {
    renderEPUBPaged(data.html);
  } else {
    renderEPUBSingle(data.html);
  }

  // Sync TOC highlight
  $('tocList').querySelectorAll('.toc-item').forEach(li =>
    li.classList.toggle('active', parseInt(li.dataset.i) === state.currentPage));

  updatePageUI();
  saveProgress();
}

/* Single-column scrollable mode */
function renderEPUBSingle(html) {
  const div = document.createElement('div');
  div.className = 'epub-single';
  div.innerHTML = html;
  div.querySelectorAll('a').forEach(a => a.addEventListener('click', e => e.preventDefault()));
  $('pageContainer').appendChild(div);
  RC().scrollTop = 0;
  state.epubScreen  = 0;
  state.epubScreens = 1;
}


/* ════════════════════════════════════════════════════════════════════════════
   EPUB PAGED / TWO-COLUMN SPREAD  —  clean implementation
   ═══════════════════════════════════════════════════════════════════════════

   Strategy:
   1. Build a hidden off-screen div with EXACTLY the right column geometry:
      - NO padding on the column container (padding causes border-box confusion)
      - height fixed → columns flow rightward
      - column-count:2 ONLY (no column-width) — browser sets each col = outerW/2
      - Horizontal breathing room via a thin wrapper div inside each column (col-gap)
   2. Measure scrollWidth after layout (3× rAF) → numScreens = scrollWidth / outerW
   3. Show with opacity:1, navigate with scrollLeft on a parent scroll div.
   ─────────────────────────────────────────────────────────────────────────── */
function renderEPUBPaged(html) {
  const canvas = RC();
  const outerH = Math.max(300, canvas.clientHeight - 48);
  const outerW = Math.min(canvas.clientWidth - 40, 1280);

  /* ── outer: the visible clip window ── */
  const outer = document.createElement('div');
  outer.className = 'epub-paged-outer';
  outer.style.cssText = [
    `width:${outerW}px`,
    `height:${outerH}px`,
    'overflow:hidden',
    'position:relative',
    'border-radius:8px',
    'background:var(--surface)',
    'box-shadow:0 4px 24px var(--shadow)',
  ].join(';');

  /* ── track: horizontally scrollable strip inside outer ──
     overflow-x:auto so scrollLeft works; bar hidden via CSS rule injected once */
  const track = document.createElement('div');
  track.className = 'epub-paged-track';
  // Injected once — hides the scrollbar on WebKit
  if (!document.getElementById('epub-track-style')) {
    const st = document.createElement('style');
    st.id = 'epub-track-style';
    st.textContent = '.epub-paged-track::-webkit-scrollbar{display:none}';
    document.head.appendChild(st);
  }
  track.style.cssText = [
    `width:${outerW}px`,
    `height:${outerH}px`,
    'overflow-x:auto',
    'overflow-y:hidden',
    'scrollbar-width:none',
    '-ms-overflow-style:none',
    'white-space:nowrap',   // children sit side by side
  ].join(';');

  /* ── columns: the multi-column text strip ──
     CRITICAL rules:
     • NO padding/margin on this element — keep content-box clean
     • column-count:2 alone (no column-width) → each col = (outerW - gap) / 2
     • height FIXED → content overflows RIGHT into more columns
     • display:inline-block + white-space:normal → grows rightward, track clips it */
  const colGap   = 48;   // gap between left and right column
  const colPad   = 44;   // inner padding per column side (visual breathing room)
  const colH     = outerH; // columns fill full height

  const columns = document.createElement('div');
  columns.className = 'epub-paged-columns';
  columns.style.cssText = [
    `height:${colH}px`,
    `column-count:2`,
    `column-gap:${colGap}px`,
    // top/bottom padding for vertical breathing; left/right colPad for column inset.
    // margin-right adds trailing space AFTER the last column so the track can
    // scroll into it — without it the last column's right edge clips to the boundary.
    `padding:32px 0px 32px ${colPad}px`,
    `margin-right:${colPad}px`,
    'column-fill:auto',
    'column-rule:none',
    'display:inline-block',      // width = content width (grows with columns)
    'white-space:normal',
    'vertical-align:top',
    'line-height:1.85',
    'font-size:17px',
    'color:var(--text)',
  ].join(';');

  columns.innerHTML = html;
  columns.querySelectorAll('a').forEach(a => a.addEventListener('click', e => e.preventDefault()));

  track.appendChild(columns);
  outer.appendChild(track);
  $('pageContainer').appendChild(outer);

  const measure = () => {
    // With display:inline-block and no fixed width, offsetWidth = true content width
    const contentW  = columns.offsetWidth;
    // Each screen = outerW (the track's visible width)
    const numScreens = Math.max(1, Math.ceil(contentW / outerW));
    state.epubScreens = numScreens;
    if (state.epubScreen >= numScreens) state.epubScreen = numScreens - 1;

    // Snap to saved screen instantly
    track.scrollLeft = state.epubScreen * outerW;

    // Page label bottom-right
    if (!$('epubPageLabel')) {
      const lbl = document.createElement('div');
      lbl.className = 'epub-page-label';
      lbl.id = 'epubPageLabel';
      outer.appendChild(lbl);
    }
    updatePageUI();
  };

  // 3× rAF: multi-column layout needs multiple passes to stabilise
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(measure)));
  RC().scrollTop = 0;
}

/* Navigate within paged epub or across chapters */
function epubGoNext() {
  if (state.epubSpread && state.epubScreen < state.epubScreens - 1) {
    state.epubScreen++;
    scrollEPUBPaged();
    return;
  }
  if (state.currentPage < state.totalPages - 1) {
    state.currentPage++;
    state.epubScreen = 0;
    renderEPUBChapter();
  }
}

function epubGoPrev() {
  if (state.epubSpread && state.epubScreen > 0) {
    state.epubScreen--;
    scrollEPUBPaged();
    return;
  }
  if (state.currentPage > 0) {
    state.currentPage--;
    if (state.epubSpread) state.epubScreen = 9999; // clamped in measure()
    renderEPUBChapter();
  }
}

function scrollEPUBPaged() {
  const track  = document.querySelector('.epub-paged-track');
  const canvas = RC();
  const outerW = Math.min(canvas.clientWidth - 40, 1280);
  if (!track) return;
  track.scrollLeft = state.epubScreen * outerW;
  const lbl = $('epubPageLabel');
  if (lbl) lbl.textContent = `${state.epubScreen + 1} / ${state.epubScreens}`;
  updatePageUI();
}

/* ═════════════════════════════════════════════════════════════ MANGA ══ */

async function openManga(book) {
  const data = await (await fetch(`/api/manga/pages?path=${enc(book.path)}`)).json();
  state.totalPages = data.total;
  updatePageUI();
  await renderMangaPage();
}

async function renderMangaPage() {
  const pc   = $('pageContainer');
  pc.innerHTML = '<div class="spinner"></div>';
  const book = state.currentBook;
  const p    = state.currentPage;

  if (state.mangaSpread && p + 1 < state.totalPages) {
    const i1 = state.mangaRtl ? p + 1 : p;
    const i2 = state.mangaRtl ? p     : p + 1;
    const [a, b] = await Promise.all([fetchMangaImg(book.path, i1), fetchMangaImg(book.path, i2)]);
    const wrap = document.createElement('div');
    wrap.className = 'manga-spread';
    if (state.mangaRtl) { wrap.appendChild(b); wrap.appendChild(a); }
    else                { wrap.appendChild(a); wrap.appendChild(b); }
    pc.innerHTML = '';
    pc.appendChild(wrap);
  } else {
    const img = await fetchMangaImg(book.path, p);
    pc.innerHTML = '';
    pc.appendChild(img);
  }

  applyZoomTransform();
  RC().scrollTop = 0;
  saveProgress();
}

function fetchMangaImg(path, index) {
  return new Promise(resolve => {
    const img = new Image();
    img.className = 'reader-page';
    img.src = `/api/manga/page?path=${enc(path)}&index=${index}`;
    img.onload  = () => resolve(img);
    img.onerror = () => resolve(img);
  });
}

/* ══════════════════════════════════════════════════════════ NAVIGATION ══ */

function goNext() {
  const type = state.currentBook?.type;
  if (type === 'epub') { epubGoNext(); return; }
  const step = (type === 'manga' && state.mangaSpread) ? 2 : 1;
  const n    = Math.min(state.currentPage + step, state.totalPages - 1);
  if (n !== state.currentPage) { state.currentPage = n; renderCurrentPage(); updatePageUI(); }
}

function goPrev() {
  const type = state.currentBook?.type;
  if (type === 'epub') { epubGoPrev(); return; }
  const step = (type === 'manga' && state.mangaSpread) ? 2 : 1;
  const n    = Math.max(state.currentPage - step, 0);
  if (n !== state.currentPage) { state.currentPage = n; renderCurrentPage(); updatePageUI(); }
}

function renderCurrentPage() {
  const type = state.currentBook?.type;
  if (type === 'pdf')   renderPDFPage();
  if (type === 'epub')  renderEPUBChapter();
  if (type === 'manga') renderMangaPage();
}

function updatePageUI() {
  const p    = state.currentPage;
  const t    = state.totalPages;
  const type = state.currentBook?.type;

  // Page info label
  let info;
  if (type === 'epub' && state.epubSpread && state.epubScreens > 1) {
    info = `Ch ${p + 1}/${t}  ·  p ${state.epubScreen + 1}/${state.epubScreens}`;
    // Update the in-spread page label too
    const lbl = $('epubPageLabel');
    if (lbl) lbl.textContent = `${state.epubScreen + 1} / ${state.epubScreens}`;
  } else if (type === 'epub') {
    info = `Ch ${p + 1} / ${t}`;
  } else {
    info = `Page ${p + 1} / ${t}`;
  }
  $('readerPageInfo').textContent = info;

  // Jump input
  $('pageJumpInput').value     = p + 1;
  $('pageJumpTotal').textContent = `/ ${t}`;

  // Progress bar
  const pct = t > 1 ? (p / (t - 1)) * 100 : 100;
  $('readerProgress').style.width = pct + '%';

  // Prev / Next disabled state
  const atStart = type === 'epub'
    ? (p === 0 && state.epubScreen === 0)
    : p === 0;
  const atEnd   = type === 'epub'
    ? (p === t - 1 && (!state.epubSpread || state.epubScreen >= state.epubScreens - 1))
    : p === t - 1;

  $('prevPage').disabled = atStart;
  $('nextPage').disabled = atEnd;
}

async function saveProgress() {
  const book = state.currentBook;
  if (!book) return;
  try {
    await fetch('/api/library/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: book.id, page: state.currentPage }),
    });
    const i = state.library.findIndex(b => b.id === book.id);
    if (i !== -1) state.library[i].progress = state.currentPage;
  } catch {}
}

/* ════════════════════════════════════════════════════════════════ ZOOM ══ */

function applyZoomTransform() {
  const pc = $('pageContainer');
  if (!pc) return;
  pc.style.transform = `scale(${state.zoom})`;
}
function updateZoomDisplay() {
  $('zoomLevel').textContent = Math.round(state.zoom * 100) + '%';
}
function changeZoom(delta) {
  state.zoom = Math.min(3.0, Math.max(0.2, state.zoom + delta));
  applyZoomTransform();
  updateZoomDisplay();
  // Re-render PDF at new resolution
  if (state.currentBook?.type === 'pdf') renderPDFPage();
}

/* ══════════════════════════════════════════════════════════ FULLSCREEN ══ */

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen().catch(() => {});
  }
}

document.addEventListener('fullscreenchange', () => {
  const fs = !!document.fullscreenElement;
  $('fsExpand').style.display   = fs ? 'none' : 'block';
  $('fsCollapse').style.display = fs ? 'block' : 'none';
});

/* ════════════════════════════════════════════════════════════ ADD BOOK ══ */

async function addByPath(path) {
  path = (path || '').trim().replace(/^["']|["']$/g, '');
  if (!path) return;
  const st = $('addStatus');
  st.innerHTML = `Checking: <code style="font-size:11px;color:var(--text3)">${esc(path)}</code>`;
  st.className = 'add-status';
  try {
    const res  = await fetch('/api/library/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    const data = await res.json();
    if (data.error) {
      st.innerHTML = `Error: ${esc(data.error)}` +
        (data.tip ? `<br><small style="color:var(--text3);display:block;margin-top:4px">Tip: ${esc(data.tip)}</small>` : '');
      st.className = 'add-status err';
    } else {
      st.textContent = `Added: ${data.title}`;
      st.className   = 'add-status ok';
      $('pathInput').value = '';
      await loadLibrary();
    }
  } catch (e) {
    st.textContent = 'Network error: ' + e.message;
    st.className   = 'add-status err';
  }
}

async function uploadFiles(files) {
  const st = $('addStatus');
  for (const file of files) {
    st.innerHTML = `Uploading: <code style="font-size:11px;color:var(--text3)">${esc(file.name)}</code>`;
    st.className = 'add-status';
    const form = new FormData();
    form.append('file', file);
    try {
      const res  = await fetch('/api/library/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (data.error) {
        st.innerHTML = `Error: ${esc(data.error)}`;
        st.className = 'add-status err';
      } else {
        st.textContent = `Added: ${data.title}`;
        st.className   = 'add-status ok';
        await loadLibrary();
      }
    } catch (e) {
      st.textContent = 'Upload failed: ' + e.message;
      st.className   = 'add-status err';
    }
  }
}

/* ══════════════════════════════════════════════════════════════ VIEWS ══ */

function showView(name) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  $(`view-${name}`).classList.add('active');
  document.querySelectorAll('.nav-item').forEach(n =>
    n.classList.toggle('active',
      n.dataset.view === name ||
      (name === 'reader' && n.dataset.view === 'library')));
}

/* ══════════════════════════════════════════════════════════════ THEME ══ */

function setTheme(name) {
  document.body.dataset.theme = name;
  localStorage.setItem('luminary-theme', name);
  document.querySelectorAll('.theme-pill').forEach(p =>
    p.classList.toggle('active', p.dataset.theme === name));
}
function loadTheme() { setTheme(localStorage.getItem('luminary-theme') || 'dark'); }

/* ═══════════════════════════════════════════════════════════ LISTENERS ══ */

function setupListeners() {

  /* Logo → home */
  $('logoHomeBtn').addEventListener('click', () => { showView('library'); loadLibrary(); });

  /* Sidebar */
  $('sidebarToggle').addEventListener('click', () => $('sidebar').classList.toggle('collapsed'));

  /* Nav items */
  document.querySelectorAll('.nav-item').forEach(btn =>
    btn.addEventListener('click', () => btn.dataset.view && showView(btn.dataset.view)));

  /* Theme pills */
  document.querySelectorAll('.theme-pill').forEach(p =>
    p.addEventListener('click', () => setTheme(p.dataset.theme)));

  /* Brightness */
  $('brightnessSlider').addEventListener('input', e => {
    $('brightnessOverlay').style.opacity = ((100 - +e.target.value) / 100) * 0.7;
  });

  /* Search */
  $('searchInput').addEventListener('input', e => { state.search = e.target.value; renderLibrary(); });

  /* Filter tabs */
  document.querySelectorAll('.filter-tab').forEach(tab =>
    tab.addEventListener('click', () => {
      document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      state.filter = tab.dataset.filter;
      renderLibrary();
    }));

  /* Add book buttons */
  ['addBookBtn', 'addBookBtn2'].forEach(id => $(id)?.addEventListener('click', openModal));

  /* Book grid — open or context menu */
  $('bookGrid').addEventListener('click', e => {
    const dot  = e.target.closest('.menu-dot');
    const card = e.target.closest('.book-card');
    if (dot)  { e.stopPropagation(); showCtxMenu(dot.dataset.id, e.clientX, e.clientY); return; }
    if (card) openBook(card.dataset.id);
  });

  /* Back to library */
  $('backToLibrary').addEventListener('click', () => { showView('library'); loadLibrary(); });

  /* Prev / Next */
  $('prevPage').addEventListener('click', goPrev);
  $('nextPage').addEventListener('click', goNext);

  /* Page jump */
  $('pageJumpInput').addEventListener('change', e => {
    const n = parseInt(e.target.value) - 1;
    if (state.currentBook?.type === 'epub') {
      state.currentPage = Math.max(0, Math.min(n, state.totalPages - 1));
      state.epubScreen  = 0;
      renderEPUBChapter();
    } else {
      state.currentPage = Math.max(0, Math.min(n, state.totalPages - 1));
      renderCurrentPage();
      updatePageUI();
    }
  });

  /* Keyboard */
  document.addEventListener('keydown', e => {
    if (!state.currentBook) return;
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight' || e.key === ' ')  { e.preventDefault(); goNext(); }
    if (e.key === 'ArrowLeft')                     { e.preventDefault(); goPrev(); }
    if (e.key === 'ArrowDown')                     { e.preventDefault(); goNext(); }
    if (e.key === 'ArrowUp')                       { e.preventDefault(); goPrev(); }
    if (e.key === 'Escape') {
      if (!$('tocPanel').classList.contains('hidden')) { $('tocPanel').classList.add('hidden'); return; }
      showView('library'); loadLibrary();
    }
    if (e.key === '+' || e.key === '=') changeZoom(+0.1);
    if (e.key === '-')                  changeZoom(-0.1);
    if (e.key === '0')                  { state.zoom = 1.0; applyZoomTransform(); updateZoomDisplay(); }
    if (e.key === 'f' || e.key === 'F') toggleFullscreen();
  });

  /* Zoom buttons */
  $('zoomIn').addEventListener('click',  () => changeZoom(+0.15));
  $('zoomOut').addEventListener('click', () => changeZoom(-0.15));

  /* Fullscreen */
  $('fullscreenBtn').addEventListener('click', toggleFullscreen);

  /* TOC */
  $('tocToggleBtn').addEventListener('click', () => $('tocPanel').classList.toggle('hidden'));
  $('tocClose').addEventListener('click',     () => $('tocPanel').classList.add('hidden'));

  /* Manga pills */
  $('mSingle').addEventListener('click', () => {
    state.mangaSpread = false;
    setPills(['mSingle','mSpread'], 'mSingle');
    renderMangaPage();
  });
  $('mSpread').addEventListener('click', () => {
    state.mangaSpread = true;
    setPills(['mSingle','mSpread'], 'mSpread');
    renderMangaPage();
  });
  $('mRtl').addEventListener('click', () => {
    state.mangaRtl = !state.mangaRtl;
    $('mRtl').classList.toggle('active', state.mangaRtl);
    renderMangaPage();
  });

  /* EPUB pills */
  $('eSingle').addEventListener('click', () => {
    state.epubSpread  = false;
    state.epubScreen  = 0;
    setPills(['eSingle','eSpread'], 'eSingle');
    renderEPUBChapter();
  });
  $('eSpread').addEventListener('click', () => {
    state.epubSpread  = true;
    state.epubScreen  = 0;
    setPills(['eSingle','eSpread'], 'eSpread');
    renderEPUBChapter();
  });

  /* Modal */
  $('modalClose').addEventListener('click', closeModal);
  $('addModal').addEventListener('click',  e => { if (e.target === $('addModal')) closeModal(); });
  $('addPathBtn').addEventListener('click', () => addByPath($('pathInput').value));
  $('pathInput').addEventListener('keydown', e => { if (e.key === 'Enter') addByPath($('pathInput').value); });

  /* Browse / upload */
  $('browseBtn').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', e => {
    const f = Array.from(e.target.files);
    if (f.length) uploadFiles(f);
    e.target.value = '';
  });

  /* Drag & drop on drop zone */
  const dz = $('dropZone');
  dz.addEventListener('dragover',  e => { e.preventDefault(); dz.classList.add('drag-over'); });
  dz.addEventListener('dragleave', ()  => dz.classList.remove('drag-over'));
  dz.addEventListener('drop', e => {
    e.preventDefault(); dz.classList.remove('drag-over');
    const f = Array.from(e.dataTransfer.files);
    if (f.length) uploadFiles(f);
  });

  /* Context menu actions */
  $('ctxOpen').addEventListener('click', () => {
    closeCtxMenu();
    if (state.ctxTarget) openBook(state.ctxTarget);
  });
  $('ctxRemove').addEventListener('click', () => {
    if (state.ctxTarget) {
      fetch(`/api/library/remove/${state.ctxTarget}`, { method: 'DELETE' })
        .then(() => { closeCtxMenu(); loadLibrary(); });
    }
  });
  document.addEventListener('click', closeCtxMenu);

  /* Touch swipe */
  let tx = 0;
  $('readerCanvas').addEventListener('touchstart', e => { tx = e.touches[0].clientX; });
  $('readerCanvas').addEventListener('touchend',   e => {
    const dx = e.changedTouches[0].clientX - tx;
    if (Math.abs(dx) > 60) dx < 0 ? goNext() : goPrev();
  });

  /* Resize: re-render epub paged spread so column layout matches new size */
  window.addEventListener('resize', () => {
    if (state.currentBook?.type === 'epub' && state.epubSpread) {
      renderEPUBChapter();
    }
  });
}

/* Helpers */
function setPills(ids, activeId) {
  ids.forEach(id => $(id)?.classList.toggle('active', id === activeId));
}

function openModal()  { $('addModal').classList.remove('hidden'); $('addStatus').textContent = ''; $('pathInput').value = ''; setTimeout(() => $('pathInput').focus(), 50); }
function closeModal() { $('addModal').classList.add('hidden'); }

function showCtxMenu(bid, x, y) {
  state.ctxTarget = bid;
  const cm = $('contextMenu');
  cm.classList.remove('hidden');
  cm.style.left = Math.min(x, window.innerWidth  - 200) + 'px';
  cm.style.top  = Math.min(y, window.innerHeight - 100) + 'px';
}
function closeCtxMenu() { $('contextMenu').classList.add('hidden'); }

function esc(s) {
  return String(s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function enc(s) { return encodeURIComponent(s); }
