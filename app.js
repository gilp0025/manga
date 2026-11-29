// ── State ──
let ghConfig = null;
let fileSha = null;
let synopsesSha = null;
let manga = [];
let synopses = {};
let currentReadingFilter = 'all';
let currentDemographic = null;
let currentGenre = null;
let currentStorageFilter = null;
let currentPubStatus = null;
let currentRepFilter = null; // 'lgbtq', 'disability', or a specific sub like 'lgbtq:gay'
let editingId = null;
let viewingId = null;
let currentGenres = [];
let currentThemes = [];
let currentLgbtq = [];
let currentDisability = [];
let currentRating = 0;
let saveTimeout = null;
let tagManagerType = 'genres'; // 'genres' or 'themes'
let currentAlphaFilter = null;
let currentThemeFilter = null;
let currentRatingFilter = null;
let sidebarCollapsed = { demographic: false, representation: true, genre: true, themes: true, storage: true };
const STORAGE_OPTIONS = ['laptop', 'hd', 'kobo'];

// ── GitHub Storage ──
function loadConfig() {
  try {
    const raw = localStorage.getItem('manga-library-gh');
    if (raw) { ghConfig = JSON.parse(raw); return true; }
  } catch(e) {}
  return false;
}

function saveConfig() { localStorage.setItem('manga-library-gh', JSON.stringify(ghConfig)); }

function openSetupModal() {
  if (ghConfig) {
    document.getElementById('ghUser').value = ghConfig.user || '';
    document.getElementById('ghRepo').value = ghConfig.repo || '';
    document.getElementById('ghToken').value = ghConfig.token || '';
    document.getElementById('setupCloseBtn').style.display = '';
  } else {
    document.getElementById('ghUser').value = '';
    document.getElementById('ghRepo').value = '';
    document.getElementById('ghToken').value = '';
    document.getElementById('setupCloseBtn').style.display = 'none';
  }
  document.getElementById('setupError').style.display = 'none';
  document.getElementById('setupModal').classList.add('open');
}

function closeSetupModal() { document.getElementById('setupModal').classList.remove('open'); }

async function saveSetup() {
  const user = document.getElementById('ghUser').value.trim();
  const repo = document.getElementById('ghRepo').value.trim();
  const token = document.getElementById('ghToken').value.trim();
  const errEl = document.getElementById('setupError');
  if (!user || !repo || !token) { errEl.textContent = 'All fields required.'; errEl.style.display = 'block'; return; }
  errEl.style.display = 'none';
  ghConfig = { user, repo, token };
  try {
    await loadFromGitHub();
    saveConfig(); closeSetupModal(); renderManga();
  } catch(e) {
    if (e.message === 'NOT_FOUND') {
      try { await saveToGitHub(); await saveSynopsesToGitHub(); saveConfig(); closeSetupModal(); renderManga(); }
      catch(e2) { errEl.textContent = 'Could not create library file. Check token and repo.'; errEl.style.display = 'block'; ghConfig = null; }
    } else { errEl.textContent = e.message || 'Connection failed.'; errEl.style.display = 'block'; ghConfig = null; }
  }
}

async function loadGitHubFile(filename) {
  const url = `https://api.github.com/repos/${ghConfig.user}/${ghConfig.repo}/contents/${filename}`;
  const res = await fetch(url, { headers: { 'Authorization': `Bearer ${ghConfig.token}`, 'Accept': 'application/vnd.github.v3+json' } });
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) throw new Error('Authentication failed.');
  if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
  const data = await res.json();
  const content = decodeURIComponent(escape(atob(data.content.replace(/\n/g, ''))));
  return { sha: data.sha, data: JSON.parse(content) };
}

async function loadFromGitHub() {
  const libResult = await loadGitHubFile('library.json');
  if (!libResult) throw new Error('NOT_FOUND');
  fileSha = libResult.sha;
  manga = libResult.data;

  // Normalize legacy field names
  manga.forEach(m => {
    if (m.publicationStatus) {
      if (!m.pubStatus || m.pubStatus === 'unknown') m.pubStatus = m.publicationStatus;
      delete m.publicationStatus;
    }
    if (!m.pubStatus) m.pubStatus = 'unknown';
    if (m.demographic === 'shonen') m.demographic = 'shounen';
    if (m.demographic === 'shojo') m.demographic = 'shoujo';
    // Migrate legacy tags → storage + themes
    if (m.tags) {
      const storageTags = ['laptop', 'hd', 'kobo'];
      const storageVals = [];
      const themeVals = [];
      m.tags.forEach(t => {
        if (storageTags.includes(t.toLowerCase())) storageVals.push(t.toLowerCase());
        else themeVals.push(t);
      });
      if (storageVals.length) m.storage = [...new Set([...(m.storage || []), ...storageVals])];
      if (themeVals.length) m.themes = [...new Set([...(m.themes || []), ...themeVals])];
      delete m.tags;
    }
  });

  // Load synopses
  const synResult = await loadGitHubFile('synopses.json');
  if (synResult) {
    synopsesSha = synResult.sha;
    synopses = synResult.data;
  } else {
    synopses = {};
    synopsesSha = null;
  }
}

function cleanForSave(entries) {
  return entries.map(m => {
    const clean = {};
    for (const [key, val] of Object.entries(m)) {
      if (key === 'synopsis') continue; // synopses stored separately
      if (val === '' || val === null || val === undefined) continue;
      if (Array.isArray(val) && val.length === 0) continue;
      if (key === 'rating' && val === 0) continue;
      if (key === 'reread' && val === false) continue;
      clean[key] = val;
    }
    return clean;
  });
}

async function saveGitHubFile(filename, data, sha) {
  const url = `https://api.github.com/repos/${ghConfig.user}/${ghConfig.repo}/contents/${filename}`;
  const content = btoa(unescape(encodeURIComponent(JSON.stringify(data, null, 2))));
  const body = { message: `Update ${filename.replace('.json','')} (${new Date().toISOString().split('T')[0]})`, content };
  if (sha) body.sha = sha;
  const res = await fetch(url, { method: 'PUT', headers: { 'Authorization': `Bearer ${ghConfig.token}`, 'Accept': 'application/vnd.github.v3+json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || `Save failed (${res.status})`); }
  const result = await res.json();
  return result.content.sha;
}

async function saveToGitHub() {
  if (!ghConfig) return;
  fileSha = await saveGitHubFile('library.json', cleanForSave(manga), fileSha);
}

async function saveSynopsesToGitHub() {
  if (!ghConfig) return;
  synopsesSha = await saveGitHubFile('synopses.json', synopses, synopsesSha);
}

function save() {
  showIndicator('saving…');
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(async () => {
    try { await saveToGitHub(); showIndicator('saved'); setTimeout(hideIndicator, 1500); }
    catch(e) {
      showIndicator('save failed — retrying…');
      setTimeout(async () => {
        try { await loadFromGitHub(); await saveToGitHub(); showIndicator('saved'); setTimeout(hideIndicator, 1500); }
        catch(e2) { showIndicator('save failed — use export as backup'); }
      }, 5000);
    }
  }, 2000);
}

function showIndicator(t) { const e = document.getElementById('saveIndicator'); e.textContent = t; e.style.display = 'block'; }
function hideIndicator() { document.getElementById('saveIndicator').style.display = 'none'; }
function genId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function escHtml(s) { const d = document.createElement('div'); d.textContent = s || ''; return d.innerHTML; }

// ── AniList Lookup ──
async function lookupManga() {
  const query = document.getElementById('lookupQuery').value.trim();
  if (!query) return;
  const btn = document.getElementById('lookupBtn');
  btn.disabled = true; btn.textContent = 'searching…';
  const resultsDiv = document.getElementById('lookupResults');
  resultsDiv.innerHTML = '';

  const gql = `query ($search: String) {
    Page(page: 1, perPage: 6) {
      media(search: $search, type: MANGA, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
        id
        title { romaji english }
        coverImage { large medium }
        description(asHtml: false)
        staff(sort: RELEVANCE, perPage: 3) { edges { role node { name { full } } } }
        genres
        volumes
        chapters
        status
        format
        countryOfOrigin
        tags { name category rank isMediaSpoiler }
      }
    }
  }`;

  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ query: gql, variables: { search: query } })
    });
    const json = await res.json();
    const results = json.data?.Page?.media || [];

    if (results.length === 0) {
      resultsDiv.innerHTML = '<div style="color:var(--text-tertiary);font-size:0.8rem;padding:0.4rem;">No results found.</div>';
      return;
    }

    window._lookupResults = results.map(m => {
      const authors = (m.staff?.edges || [])
        .filter(e => e.role && (e.role.toLowerCase().includes('story') || e.role.toLowerCase().includes('art') || e.role.toLowerCase().includes('original')))
        .map(e => e.node.name.full);
      const uniqueAuthors = [...new Set(authors)];

      // Map AniList status to our status
      let pubStatus = 'unknown';
      if (m.status === 'FINISHED') pubStatus = 'finished';
      else if (m.status === 'RELEASING') pubStatus = 'ongoing';
      else if (m.status === 'HIATUS') pubStatus = 'hiatus';
      else if (m.status === 'CANCELLED') pubStatus = 'cancelled';
      else if (m.status === 'NOT_YET_RELEASED') pubStatus = 'ongoing';

      // Extract demographic from AniList tags (category: "Demographic")
      let demographic = '';
      const demoTag = (m.tags || []).find(t => (t.category || '').toLowerCase() === 'demographic' && !t.isMediaSpoiler);
      if (demoTag) {
        demographic = demoTag.name.toLowerCase();
        if (demographic === 'shonen') demographic = 'shounen';
        if (demographic === 'shojo') demographic = 'shoujo';
      }

      // Clean synopsis (remove HTML tags)
      let synopsis = (m.description || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();
      if (synopsis.length > 400) synopsis = synopsis.slice(0, 397) + '…';

      return {
        title: m.title.english || m.title.romaji || '',
        titleRomaji: m.title.romaji || '',
        authors: uniqueAuthors.length ? uniqueAuthors : ['Unknown'],
        cover: m.coverImage?.large || m.coverImage?.medium || '',
        synopsis,
        genres: (m.genres || []).map(g => g.toLowerCase()),
        volumes: m.volumes || null,
        chapters: m.chapters || null,
        pubStatus,
        demographic,
        format: m.format
      };
    });

    resultsDiv.innerHTML = window._lookupResults.map((r, i) => {
      const subtitle = r.authors.join(', ') + (r.volumes ? ` · ${r.volumes} vol` : '') + (r.chapters ? ` · ${r.chapters} ch` : '') + (r.pubStatus !== 'unknown' ? ` · ${r.pubStatus}` : '');
      return `<div class="lookup-result" onclick="selectLookup(${i})">
        ${r.cover ? `<img src="${escHtml(r.cover)}" alt="">` : ''}
        <div class="lookup-result-info">
          <div class="lookup-result-title">${escHtml(r.title)}</div>
          <div class="lookup-result-meta">${escHtml(subtitle)}</div>
        </div>
      </div>`;
    }).join('');
  } catch(err) {
    resultsDiv.innerHTML = '<div style="color:var(--accent);font-size:0.8rem;padding:0.4rem;">Search failed. Check your connection.</div>';
  } finally {
    btn.textContent = 'wait…';
    setTimeout(() => { btn.disabled = false; btn.textContent = 'search'; }, 1500);
  }
}

function selectLookup(i) {
  const item = window._lookupResults?.[i];
  if (!item) return;
  document.getElementById('mangaTitle').value = item.title;
  document.getElementById('mangaAuthor').value = item.authors.join(', ');
  document.getElementById('mangaCover').value = item.cover;
  document.getElementById('mangaSynopsis').value = item.synopsis;
  document.getElementById('mangaVolumes').value = item.volumes || '';
  document.getElementById('mangaChapters').value = item.chapters || '';
  document.getElementById('mangaPubStatus').value = item.pubStatus;
  if (item.demographic) document.getElementById('mangaDemographic').value = item.demographic;

  // Fill genres
  item.genres.forEach(g => { if (!currentGenres.includes(g)) currentGenres.push(g); });
  renderTagChips('genres');

  document.getElementById('lookupResults').innerHTML = '';
  document.getElementById('lookupQuery').value = '';
}

// ── Render ──
function starsHtml(rating, size) {
  let h = '';
  for (let i = 1; i <= 5; i++) h += `<span class="star${i <= rating ? ' filled' : ''}" style="font-size:${size};">★</span>`;
  return h;
}

function clickableStarsHtml(id, rating) {
  let h = '<div class="card-rating">';
  for (let i = 1; i <= 5; i++) {
    h += `<button class="star-click${i <= rating ? ' filled' : ''}" onclick="event.stopPropagation();quickRate('${id}',${i})" title="${i} star${i > 1 ? 's' : ''}">★</button>`;
  }
  h += '</div>';
  return h;
}

function quickRate(id, rating) {
  const m = manga.find(x => x.id === id);
  if (!m) return;
  m.rating = m.rating === rating ? 0 : rating;
  save();
  renderManga();
  if (viewingId === id) openDetail(id);
}

function renderManga() {
  const query = document.getElementById('searchBox').value.toLowerCase().trim();
  const grid = document.getElementById('mangaGrid');

  let filtered = manga.filter(m => {
    if (currentReadingFilter !== 'all' && m.readingStatus !== currentReadingFilter) return false;
    if (currentDemographic === 'unknown' && m.demographic) return false;
    if (currentDemographic && currentDemographic !== 'unknown' && m.demographic !== currentDemographic) return false;
    if (currentGenre && !(m.genres || []).includes(currentGenre)) return false;
    if (currentStorageFilter && !(m.storage || []).includes(currentStorageFilter)) return false;
    if (currentThemeFilter && !(m.themes || []).includes(currentThemeFilter)) return false;
    if (currentPubStatus && m.pubStatus !== currentPubStatus) return false;
    if (currentRatingFilter !== null && (m.rating || 0) !== currentRatingFilter) return false;
    if (currentAlphaFilter) {
      const firstChar = (m.title || '')[0]?.toUpperCase();
      if (currentAlphaFilter === '#') {
        if (firstChar && firstChar >= 'A' && firstChar <= 'Z') return false;
      } else if (firstChar !== currentAlphaFilter) return false;
    }
    if (currentRepFilter) {
      if (currentRepFilter === 'lgbtq' && (!m.lgbtq || !m.lgbtq.length)) return false;
      if (currentRepFilter === 'disability' && (!m.disability || !m.disability.length)) return false;
      if (currentRepFilter.startsWith('lgbtq:') && (!m.lgbtq || !m.lgbtq.includes(currentRepFilter.split(':')[1]))) return false;
      if (currentRepFilter.startsWith('disability:') && (!m.disability || !m.disability.includes(currentRepFilter.split(':')[1]))) return false;
    }
    if (query) {
      const searchable = [m.title, m.author, ...(m.genres || []), ...(m.storage || []), ...(m.themes || []), m.demographic || '', ...(m.lgbtq || []), ...(m.disability || [])].join(' ').toLowerCase();
      return searchable.includes(query);
    }
    return true;
  });

  filtered.sort((a, b) => (a.title || '').localeCompare(b.title || ''));

  document.getElementById('mangaCount').textContent = manga.length === 0 ? '' : `${manga.length} titles`;
  renderSidebar();
  renderAlphaBar();
  renderActiveFilters();

  if (filtered.length === 0) {
    grid.innerHTML = manga.length === 0
      ? '<div class="empty-state"><h2>Your library is empty</h2><p>Add your first manga to get started.</p></div>'
      : '<div class="empty-state"><p>No manga match your filters.</p></div>';
    return;
  }

  grid.innerHTML = filtered.map(m => {
    const coverHtml = m.cover
      ? `<img src="${escHtml(m.cover)}" alt="" loading="lazy">`
      : `<div class="manga-cover-placeholder">${(m.title || '?')[0]}</div>`;

    // Demographic line
    const demoLine = m.demographic ? `<div class="manga-info-line"><span class="info-label">Demographic:</span> ${escHtml(m.demographic)}</div>` : '';

    // Volume/Chapter line
    const countParts = [];
    if (m.volumes) countParts.push(escHtml(m.volumes) + ' vol');
    if (m.chapters) countParts.push(escHtml(m.chapters) + ' ch');
    const countLine = countParts.length ? `<div class="manga-info-line"><span class="info-label">Volumes:</span> ${countParts.join(' · ')}</div>` : '';

    // Genres as text with label
    const genreText = (m.genres || []).length ? `<div class="manga-info-line"><span class="info-label">Genre:</span> ${(m.genres || []).slice(0, 4).map(g => escHtml(g)).join(', ')}</div>` : '';

    // Representation as text with label
    const repParts = [];
    if (m.lgbtq && m.lgbtq.length) repParts.push(...m.lgbtq.map(v => escHtml(v)));
    if (m.disability && m.disability.length) repParts.push(...m.disability.map(v => escHtml(v)));
    const repLine = repParts.length ? `<div class="manga-info-line"><span class="info-label">Representation:</span> ${repParts.join(', ')}</div>` : '';

    // Theme line
    const themeLine = (m.themes || []).length ? `<div class="manga-info-line"><span class="info-label">Theme:</span> ${(m.themes || []).map(t => escHtml(t)).join(', ')}</div>` : '';

    // Storage line
    const storageLine = (m.storage || []).length ? `<div class="manga-info-line"><span class="info-label">Storage:</span> ${(m.storage || []).map(s => escHtml(s)).join(', ')}</div>` : '';

    // Synopsis preview (2 lines truncated) — from synopses object
    const synText = synopses[m.id] || '';
    const synopsisPreview = synText ? `<div class="manga-synopsis-preview">${escHtml(synText)}</div>` : '';

    // Clickable rating stars
    const cardRating = clickableStarsHtml(m.id, m.rating || 0);

    // Status dropdown with color class
    const stClass = 'st-' + (m.readingStatus || 'not-read');
    const statusOptions = [
      { val: 'not-read', label: 'Not Read' },
      { val: 'reading', label: 'Reading' },
      { val: 'read', label: 'Read' },
      { val: 'dropped', label: 'Dropped' }
    ];
    const dropdownHtml = `<select class="status-dropdown ${stClass}" onclick="event.stopPropagation()" onchange="event.stopPropagation();quickStatus('${m.id}',this.value)">${statusOptions.map(o => `<option value="${o.val}"${m.readingStatus === o.val ? ' selected' : ''}>${o.label}</option>`).join('')}</select>`;

    const pubBadgeLabels = { ongoing: 'ongoing', finished: 'finished', hiatus: 'hiatus', cancelled: 'cancelled' };
    const pubBadgeHtml = m.pubStatus && pubBadgeLabels[m.pubStatus] ? `<span class="card-pub-badge ${m.pubStatus}">${pubBadgeLabels[m.pubStatus]}</span>` : '';

    return `<div class="manga-card" onclick="openDetail('${m.id}')">
      ${pubBadgeHtml}
      <div class="manga-card-left">
        <div class="manga-cover-wrap">
          ${coverHtml}
        </div>
        ${cardRating}
      </div>
      <div class="manga-info">
        <div class="manga-title">${escHtml(m.title || 'Untitled')}</div>
        <div class="manga-author">${escHtml(m.author || '')}</div>
        ${synopsisPreview}
        ${demoLine}
        ${countLine}
        ${genreText}
        ${themeLine}
        ${storageLine}
        ${repLine}
        <div class="manga-card-footer">
          ${dropdownHtml}
        </div>
      </div>
    </div>`;
  }).join('');
}

// ── Sidebar ──
function renderSidebar() {
  const sb = document.getElementById('sidebar');
  let html = '';

  // Reading status counts
  const readCounts = { all: manga.length, reading: 0, 'not-read': 0, read: 0, dropped: 0 };
  manga.forEach(m => { if (readCounts.hasOwnProperty(m.readingStatus)) readCounts[m.readingStatus]++; });
  const readLabels = { all: 'All', reading: 'Reading', 'not-read': 'Not Read', read: 'Read', dropped: 'Dropped' };

  html += '<div class="sidebar-section"><div class="sidebar-heading">Shelves</div>';
  for (const [key, label] of Object.entries(readLabels)) {
    const active = currentReadingFilter === key && !currentDemographic && !currentGenre && !currentStorageFilter && !currentPubStatus && !currentRepFilter && !currentThemeFilter && !currentAlphaFilter && !currentRatingFilter ? ' active' : '';
    html += `<div class="sidebar-item${active}" onclick="clearFilters();setReadingFilter('${key}')"><span class="sidebar-item-name">${label}</span><span class="sidebar-item-count">${readCounts[key]}</span></div>`;
  }
  html += '</div>';

  // Demographic counts
  const demCounts = {};
  let unknownDemCount = 0;
  manga.forEach(m => {
    if (m.demographic) demCounts[m.demographic] = (demCounts[m.demographic] || 0) + 1;
    else unknownDemCount++;
  });
  const demOrder = ['shounen', 'shoujo', 'seinen', 'josei'];
  const demLabels = { shounen: 'Shounen', shoujo: 'Shoujo', seinen: 'Seinen', josei: 'Josei' };
  const demKeys = demOrder.filter(k => demCounts[k]);

  if (demKeys.length > 0 || unknownDemCount > 0) {
    const demCollapsed = sidebarCollapsed.demographic;
    html += '<div class="sidebar-section"><div class="sidebar-heading collapsible' + (demCollapsed ? ' collapsed' : '') + '" onclick="toggleSidebarCollapse(\'demographic\')"><span>Demographic</span><div style="display:flex;align-items:center;"><span class="collapse-chevron">›</span></div></div>';
    html += '<div class="sidebar-section-items' + (demCollapsed ? ' collapsed' : '') + '">';
    demKeys.forEach(key => {
      const active = currentDemographic === key ? ' active' : '';
      html += `<div class="sidebar-item${active}" onclick="toggleDemographic('${key}')"><span class="sidebar-item-name">${demLabels[key]}</span><span class="sidebar-item-count">${demCounts[key]}</span></div>`;
    });
    if (unknownDemCount > 0) {
      const active = currentDemographic === 'unknown' ? ' active' : '';
      html += `<div class="sidebar-item${active}" onclick="toggleDemographic('unknown')"><span class="sidebar-item-name">Unknown</span><span class="sidebar-item-count">${unknownDemCount}</span></div>`;
    }
    html += '</div></div>';
  }

  // Genre counts (collapsible)
  const genreCounts = {};
  manga.forEach(m => { (m.genres || []).forEach(g => { genreCounts[g] = (genreCounts[g] || 0) + 1; }); });
  const sortedGenres = Object.keys(genreCounts).sort((a, b) => a.localeCompare(b));

  if (sortedGenres.length > 0) {
    const genCollapsed = sidebarCollapsed.genre;
    html += '<div class="sidebar-section"><div class="sidebar-heading collapsible' + (genCollapsed ? ' collapsed' : '') + '" onclick="toggleSidebarCollapse(\'genre\')"><span>Genres</span><div style="display:flex;align-items:center;gap:0.5rem;"><span class="sidebar-edit" onclick="event.stopPropagation();openTagManager(\'genres\')">edit</span><span class="collapse-chevron">›</span></div></div>';
    html += '<div class="sidebar-section-items' + (genCollapsed ? ' collapsed' : '') + '">';
    sortedGenres.forEach(g => {
      const active = currentGenre === g ? ' active' : '';
      html += `<div class="sidebar-item${active}" onclick="toggleGenre('${g.replace(/'/g, "\\'")}')"><span class="sidebar-item-name">${escHtml(g)}</span><span class="sidebar-item-count">${genreCounts[g]}</span></div>`;
    });
    html += '</div></div>';
  }

  // Theme counts (collapsible)
  const themeCounts = {};
  manga.forEach(m => { (m.themes || []).forEach(t => { themeCounts[t] = (themeCounts[t] || 0) + 1; }); });
  const sortedThemes = Object.keys(themeCounts).sort((a, b) => a.localeCompare(b));

  if (sortedThemes.length > 0) {
    const thCollapsed = sidebarCollapsed.themes;
    html += '<div class="sidebar-section"><div class="sidebar-heading collapsible' + (thCollapsed ? ' collapsed' : '') + '" onclick="toggleSidebarCollapse(\'themes\')"><span>Themes</span><div style="display:flex;align-items:center;gap:0.5rem;"><span class="sidebar-edit" onclick="event.stopPropagation();openTagManager(\'themes\')">edit</span><span class="collapse-chevron">›</span></div></div>';
    html += '<div class="sidebar-section-items' + (thCollapsed ? ' collapsed' : '') + '">';
    sortedThemes.forEach(t => {
      const active = currentThemeFilter === t ? ' active' : '';
      html += `<div class="sidebar-item${active}" onclick="toggleTheme('${t.replace(/'/g, "\\'")}')"><span class="sidebar-item-name">${escHtml(t)}</span><span class="sidebar-item-count">${themeCounts[t]}</span></div>`;
    });
    html += '</div></div>';
  }

  // Storage counts (collapsible)
  const storageCounts = {};
  manga.forEach(m => { (m.storage || []).forEach(s => { storageCounts[s] = (storageCounts[s] || 0) + 1; }); });
  const sortedStorage = STORAGE_OPTIONS.filter(s => storageCounts[s]);

  if (sortedStorage.length > 0) {
    const storageCollapsed = sidebarCollapsed.storage;
    html += '<div class="sidebar-section"><div class="sidebar-heading collapsible' + (storageCollapsed ? ' collapsed' : '') + '" onclick="toggleSidebarCollapse(\'storage\')"><span>Storage</span><span class="collapse-chevron">›</span></div>';
    html += '<div class="sidebar-section-items' + (storageCollapsed ? ' collapsed' : '') + '">';
    sortedStorage.forEach(s => {
      const active = currentStorageFilter === s ? ' active' : '';
      html += `<div class="sidebar-item${active}" onclick="toggleStorage('${s}')"><span class="sidebar-item-name">${escHtml(s)}</span><span class="sidebar-item-count">${storageCounts[s]}</span></div>`;
    });
    html += '</div></div>';
  }

  // Representation section (collapsible)
  const lgbtqCount = manga.filter(m => m.lgbtq && m.lgbtq.length).length;
  const disabilityCount = manga.filter(m => m.disability && m.disability.length).length;

  if (lgbtqCount > 0 || disabilityCount > 0) {
    const repCollapsed = sidebarCollapsed.representation;
    html += '<div class="sidebar-section"><div class="sidebar-heading collapsible' + (repCollapsed ? ' collapsed' : '') + '" onclick="toggleSidebarCollapse(\'representation\')"><span>Representation</span><span class="collapse-chevron">›</span></div>';
    html += '<div class="sidebar-section-items' + (repCollapsed ? ' collapsed' : '') + '">';
    if (lgbtqCount > 0) {
      const active = currentRepFilter === 'lgbtq' ? ' active' : '';
      html += `<div class="sidebar-item${active}" onclick="toggleRep('lgbtq')"><span class="sidebar-item-name">LGBTQ+</span><span class="sidebar-item-count">${lgbtqCount}</span></div>`;
      const lgbtqSubs = {};
      manga.forEach(m => { (m.lgbtq || []).forEach(v => { lgbtqSubs[v] = (lgbtqSubs[v] || 0) + 1; }); });
      Object.keys(lgbtqSubs).sort().forEach(sub => {
        const subActive = currentRepFilter === 'lgbtq:' + sub ? ' active' : '';
        html += `<div class="sidebar-item sidebar-sub${subActive}" onclick="toggleRep('lgbtq:${sub}')" style="padding-left:2rem;font-size:0.8rem;"><span class="sidebar-item-name">${escHtml(sub)}</span><span class="sidebar-item-count">${lgbtqSubs[sub]}</span></div>`;
      });
    }
    if (disabilityCount > 0) {
      const active = currentRepFilter === 'disability' ? ' active' : '';
      html += `<div class="sidebar-item${active}" onclick="toggleRep('disability')"><span class="sidebar-item-name">Disability</span><span class="sidebar-item-count">${disabilityCount}</span></div>`;
      const disSubs = {};
      manga.forEach(m => { (m.disability || []).forEach(v => { disSubs[v] = (disSubs[v] || 0) + 1; }); });
      Object.keys(disSubs).sort().forEach(sub => {
        const subActive = currentRepFilter === 'disability:' + sub ? ' active' : '';
        html += `<div class="sidebar-item sidebar-sub${subActive}" onclick="toggleRep('disability:${sub}')" style="padding-left:2rem;font-size:0.8rem;"><span class="sidebar-item-name">${escHtml(sub)}</span><span class="sidebar-item-count">${disSubs[sub]}</span></div>`;
      });
    }
    html += '</div></div>';
  }

  sb.innerHTML = html;
}

// ── Filters ──
function clearFilters() {
  currentDemographic = null; currentGenre = null; currentStorageFilter = null;
  currentPubStatus = null; currentRepFilter = null; currentThemeFilter = null;
  currentAlphaFilter = null; currentRatingFilter = null;
  const ratDd = document.getElementById('ratingFilterDropdown');
  const pubDd = document.getElementById('pubFilterDropdown');
  if (ratDd) ratDd.value = '';
  if (pubDd) pubDd.value = '';
  renderActiveFilters();
}

function setReadingFilter(v) {
  currentReadingFilter = v;
  document.getElementById('readingFilter').value = v;
  renderManga();
}

function toggleDemographic(d) { currentDemographic = currentDemographic === d ? null : d; renderManga(); }
function toggleGenre(g) { currentGenre = currentGenre === g ? null : g; renderManga(); }
function toggleStorage(s) { currentStorageFilter = currentStorageFilter === s ? null : s; renderManga(); }
function toggleRep(r) { currentRepFilter = currentRepFilter === r ? null : r; renderManga(); }
function togglePubStatus(s) { currentPubStatus = currentPubStatus === s ? null : s; renderManga(); }
function toggleTheme(t) { currentThemeFilter = currentThemeFilter === t ? null : t; renderManga(); }
function toggleAlpha(letter) { currentAlphaFilter = currentAlphaFilter === letter ? null : letter; renderManga(); }
function toggleRatingFilter(n) { currentRatingFilter = currentRatingFilter === n ? null : n; renderManga(); }
function toggleSidebarCollapse(section) { sidebarCollapsed[section] = !sidebarCollapsed[section]; renderSidebar(); }

// ── Toolbar filter functions ──
function setToolbarRating(val) {
  currentRatingFilter = val === '' ? null : (val === '0' ? 0 : parseInt(val));
  renderManga();
}

function setToolbarPub(val) {
  currentPubStatus = val === '' ? null : val;
  renderManga();
}

function renderActiveFilters() {
  const container = document.getElementById('activeFilters');
  if (!container) return;
  const chips = [];

  if (currentReadingFilter !== 'all') {
    const labels = { reading: 'Reading', 'not-read': 'Not Read', read: 'Read', dropped: 'Dropped' };
    chips.push({ label: labels[currentReadingFilter] || currentReadingFilter, clear: "clearOneFilter('reading')" });
  }
  if (currentRatingFilter !== null) {
    const display = currentRatingFilter === 0 ? 'Unrated' : '★'.repeat(currentRatingFilter) + '☆'.repeat(5 - currentRatingFilter);
    chips.push({ label: display, clear: "clearOneFilter('rating')" });
  }
  if (currentPubStatus) {
    const pubLabels = { ongoing: 'Ongoing', finished: 'Finished', hiatus: 'Hiatus', cancelled: 'Cancelled' };
    chips.push({ label: pubLabels[currentPubStatus] || currentPubStatus, clear: "clearOneFilter('pub')" });
  }
  if (currentDemographic) {
    const demLabels = { shounen: 'Shounen', shoujo: 'Shoujo', seinen: 'Seinen', josei: 'Josei' };
    chips.push({ label: demLabels[currentDemographic] || currentDemographic, clear: "clearOneFilter('demographic')" });
  }
  if (currentGenre) {
    chips.push({ label: currentGenre, clear: "clearOneFilter('genre')" });
  }
  if (currentThemeFilter) {
    chips.push({ label: currentThemeFilter, clear: "clearOneFilter('theme')" });
  }
  if (currentStorageFilter) {
    chips.push({ label: currentStorageFilter, clear: "clearOneFilter('storage')" });
  }
  if (currentRepFilter) {
    const repLabel = currentRepFilter.includes(':') ? currentRepFilter.split(':')[1] : (currentRepFilter === 'lgbtq' ? 'LGBTQ+' : 'Disability');
    chips.push({ label: repLabel, clear: "clearOneFilter('rep')" });
  }
  if (currentAlphaFilter) {
    chips.push({ label: 'Letter: ' + currentAlphaFilter, clear: "clearOneFilter('alpha')" });
  }

  if (chips.length === 0) {
    container.innerHTML = '';
    return;
  }

  container.innerHTML = chips.map(c =>
    `<span class="filter-chip">${c.label}<button onclick="${c.clear}">✕</button></span>`
  ).join('') + (chips.length > 1 ? `<button class="clear-all-filters" onclick="clearAllFilters()">clear all</button>` : '');
}

function clearOneFilter(type) {
  if (type === 'reading') { currentReadingFilter = 'all'; document.getElementById('readingFilter').value = 'all'; }
  else if (type === 'rating') { currentRatingFilter = null; document.getElementById('ratingFilterDropdown').value = ''; }
  else if (type === 'pub') { currentPubStatus = null; document.getElementById('pubFilterDropdown').value = ''; }
  else if (type === 'demographic') currentDemographic = null;
  else if (type === 'genre') currentGenre = null;
  else if (type === 'theme') currentThemeFilter = null;
  else if (type === 'storage') currentStorageFilter = null;
  else if (type === 'rep') currentRepFilter = null;
  else if (type === 'alpha') currentAlphaFilter = null;
  renderManga();
}

function clearAllFilters() {
  clearFilters();
  currentReadingFilter = 'all';
  document.getElementById('readingFilter').value = 'all';
  renderManga();
}

// ── Rating ──
function setRating(n) {
  currentRating = currentRating === n ? 0 : n;
  updateRatingDisplay();
}

function updateRatingDisplay() {
  const stars = document.querySelectorAll('#ratingInput .star-btn');
  stars.forEach((s, i) => { s.classList.toggle('filled', i < currentRating); });
}

// ── Representation system ──
function getRepList(type) { return type === 'lgbtq' ? currentLgbtq : currentDisability; }

function renderRepChips(type) {
  const list = getRepList(type);
  const wrap = document.getElementById('rep' + capitalize(type) + 'Wrap');
  const input = document.getElementById('rep' + capitalize(type) + 'Input');
  wrap.querySelectorAll('.tag-chip').forEach(el => el.remove());
  list.forEach((val, i) => {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.innerHTML = `${escHtml(val)} <span class="chip-x" onclick="getRepList('${type}').splice(${i},1);renderRepChips('${type}')">&times;</span>`;
    wrap.insertBefore(chip, input);
  });
  input.placeholder = list.length ? '' : (type === 'lgbtq' ? 'e.g. gay, lesbian, bi…' : 'e.g. deaf, amputee…');
}

function handleRepKey(e, type) {
  if (e.key === 'Enter') {
    e.preventDefault();
    const raw = e.target.value.trim().toLowerCase();
    if (!raw) return;
    const list = getRepList(type);
    if (!list.some(v => v.toLowerCase() === raw)) { list.push(raw); renderRepChips(type); }
    e.target.value = '';
    hideRepSuggestions(type);
  } else if (e.key === 'Backspace' && !e.target.value) {
    const list = getRepList(type);
    if (list.length) { list.pop(); renderRepChips(type); }
  } else if (e.key === 'Escape') { hideRepSuggestions(type); }
}

function showRepSuggestions(type) {
  const input = document.getElementById('rep' + capitalize(type) + 'Input');
  const val = input.value.trim().toLowerCase();
  const container = document.getElementById('rep' + capitalize(type) + 'Suggestions');
  if (!val) { container.classList.remove('open'); return; }
  const all = new Set();
  manga.forEach(m => { (m[type] || []).forEach(v => all.add(v)); });
  const list = getRepList(type);
  const matches = [...all].filter(v => v.toLowerCase().includes(val) && !list.some(e => e.toLowerCase() === v.toLowerCase()));
  if (!matches.length) { container.classList.remove('open'); return; }
  container.innerHTML = matches.map(v =>
    `<div class="suggestion-item" onmousedown="getRepList('${type}').push('${v.replace(/'/g, "\\'")}');renderRepChips('${type}');document.getElementById('rep${capitalize(type)}Input').value='';hideRepSuggestions('${type}')">${escHtml(v)}</div>`
  ).join('');
  container.classList.add('open');
}

function hideRepSuggestions(type) {
  document.getElementById('rep' + capitalize(type) + 'Suggestions').classList.remove('open');
}

function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

function resetRep() {
  currentLgbtq = [];
  currentDisability = [];
  renderRepChips('lgbtq');
  renderRepChips('disability');
}

// ── Add/Edit Modal ──
function openAddModal() {
  editingId = null;
  currentGenres = []; currentThemes = []; currentRating = 0;
  clearFormError();
  document.getElementById('addModalTitle').textContent = 'Add Manga';
  document.getElementById('mangaTitle').value = '';
  document.getElementById('mangaAuthor').value = '';
  document.getElementById('mangaCover').value = '';
  document.getElementById('mangaSynopsis').value = '';
  document.getElementById('mangaVolumes').value = '';
  document.getElementById('mangaChapters').value = '';
  document.getElementById('mangaDemographic').value = '';
  document.getElementById('mangaPubStatus').value = 'unknown';
  document.getElementById('mangaReadingStatus').value = 'not-read';
  document.getElementById('lookupQuery').value = '';
  document.getElementById('lookupResults').innerHTML = '';
  resetRep();
  resetStorage();
  updateRatingDisplay();
  renderTagChips('genres'); renderTagChips('themes');
  document.getElementById('addModal').classList.add('open');
}

function openEditModal(id) {
  const m = manga.find(x => x.id === id);
  if (!m) return;
  editingId = id;
  currentGenres = [...(m.genres || [])];
  currentThemes = [...(m.themes || [])];
  currentRating = m.rating || 0;
  clearFormError();
  document.getElementById('addModalTitle').textContent = 'Edit Manga';
  document.getElementById('mangaTitle').value = m.title || '';
  document.getElementById('mangaAuthor').value = m.author || '';
  document.getElementById('mangaCover').value = m.cover || '';
  document.getElementById('mangaSynopsis').value = synopses[m.id] || '';
  document.getElementById('mangaVolumes').value = m.volumes || '';
  document.getElementById('mangaChapters').value = m.chapters || '';
  document.getElementById('mangaDemographic').value = m.demographic || '';
  document.getElementById('mangaPubStatus').value = m.pubStatus || 'unknown';
  document.getElementById('mangaReadingStatus').value = m.readingStatus || 'not-read';
  document.getElementById('lookupQuery').value = '';
  document.getElementById('lookupResults').innerHTML = '';
  currentLgbtq = [...(m.lgbtq || [])];
  currentDisability = [...(m.disability || [])];
  setStorageValues(m.storage || []);
  updateRatingDisplay();
  renderTagChips('genres'); renderTagChips('themes');
  renderRepChips('lgbtq'); renderRepChips('disability');
  document.getElementById('addModal').classList.add('open');
}

function closeAddModal() { document.getElementById('addModal').classList.remove('open'); editingId = null; }

function showFormError(msg) { const e = document.getElementById('formError'); e.textContent = msg; e.style.display = 'block'; }
function clearFormError() { const e = document.getElementById('formError'); e.textContent = ''; e.style.display = 'none'; }

function getStorageValues() {
  const checked = [];
  document.querySelectorAll('.storage-opt:checked').forEach(cb => checked.push(cb.value));
  return checked;
}

function setStorageValues(values) {
  document.querySelectorAll('.storage-opt').forEach(cb => {
    cb.checked = (values || []).includes(cb.value);
  });
}

function resetStorage() {
  document.querySelectorAll('.storage-opt').forEach(cb => cb.checked = false);
}

function saveManga() {
  const title = document.getElementById('mangaTitle').value.trim();
  if (!title) { document.getElementById('mangaTitle').focus(); return; }

  const synopsisText = document.getElementById('mangaSynopsis').value.trim();

  const data = {
    title,
    author: document.getElementById('mangaAuthor').value.trim(),
    cover: document.getElementById('mangaCover').value.trim(),
    volumes: document.getElementById('mangaVolumes').value.trim(),
    chapters: document.getElementById('mangaChapters').value.trim(),
    demographic: document.getElementById('mangaDemographic').value,
    pubStatus: document.getElementById('mangaPubStatus').value,
    readingStatus: document.getElementById('mangaReadingStatus').value,
    rating: currentRating,
    genres: [...currentGenres],
    themes: [...currentThemes],
    storage: getStorageValues(),
    lgbtq: [...currentLgbtq],
    disability: [...currentDisability],
  };

  // Duplicate check
  if (!editingId) {
    const newTitle = data.title.toLowerCase();
    const dup = manga.find(m => m.title.toLowerCase() === newTitle);
    if (dup) { showFormError(`"${dup.title}" is already in your library.`); return; }
  }

  let mangaId;
  if (editingId) {
    const idx = manga.findIndex(m => m.id === editingId);
    if (idx > -1) {
      data.id = editingId;
      data.dateAdded = manga[idx].dateAdded;
      data.readStart = manga[idx].readStart;
      data.readFinish = manga[idx].readFinish;
      data.titleRomaji = manga[idx].titleRomaji;
      data.reread = manga[idx].reread;
      manga[idx] = data;
      mangaId = editingId;
    }
  } else {
    data.id = genId();
    data.dateAdded = new Date().toISOString().split('T')[0];
    manga.push(data);
    mangaId = data.id;
  }

  // Save synopsis separately
  if (synopsisText) {
    synopses[mangaId] = synopsisText;
  } else {
    delete synopses[mangaId];
  }

  save(); saveSynopsis(); closeAddModal(); renderManga();
  if (viewingId === editingId) openDetail(editingId);
}

function saveSynopsis() {
  if (saveTimeout?._syn) clearTimeout(saveTimeout._syn);
  saveTimeout._syn = setTimeout(async () => {
    try { await saveSynopsesToGitHub(); }
    catch(e) { /* synopsis save failure is non-critical */ }
  }, 3000);
}

// ── Tags / Genres input ──
function getList(type) { return type === 'genres' ? currentGenres : currentThemes; }
function setList(type, v) { if (type === 'genres') currentGenres = v; else currentThemes = v; }

function renderTagChips(type) {
  const wrap = document.getElementById(type + 'Wrap');
  const input = document.getElementById(type + 'Input');
  wrap.querySelectorAll('.tag-chip').forEach(c => c.remove());
  getList(type).forEach((tag, i) => {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.innerHTML = `${escHtml(tag)} <button onclick="removeChip('${type}',${i})">&times;</button>`;
    wrap.insertBefore(chip, input);
  });
}

function normalizeTagCase(type, val) {
  // Find existing tag with same text (case-insensitive) and use that casing
  const field = type === 'genres' ? 'genres' : 'themes';
  const lower = val.toLowerCase();
  for (const m of manga) {
    for (const t of (m[field] || [])) {
      if (t.toLowerCase() === lower) return t;
    }
  }
  return lower;
}

function handleTagKey(e, type) {
  if (e.key === 'Enter') {
    e.preventDefault();
    const raw = e.target.value.trim();
    if (!raw) return;
    const val = normalizeTagCase(type, raw);
    const list = getList(type);
    if (!list.some(t => t.toLowerCase() === val.toLowerCase())) { list.push(val); renderTagChips(type); }
    e.target.value = '';
    hideSuggestions(type);
  } else if (e.key === 'Backspace' && !e.target.value) {
    const list = getList(type);
    if (list.length) { list.pop(); renderTagChips(type); }
  } else if (e.key === 'Escape') { hideSuggestions(type); }
}

function getAllExisting(type) {
  const s = new Set();
  const field = type === 'genres' ? 'genres' : 'themes';
  manga.forEach(m => (m[field] || []).forEach(t => s.add(t)));
  return [...s].sort();
}

function showTagSuggestions(type) {
  const input = document.getElementById(type + 'Input');
  const val = input.value.trim().toLowerCase();
  const container = document.getElementById(type + 'Suggestions');
  if (!val) { hideSuggestions(type); return; }
  const all = getAllExisting(type);
  const list = getList(type);
  const matches = all.filter(t => t.includes(val) && !list.includes(t));
  if (!matches.length) { hideSuggestions(type); return; }
  container.innerHTML = matches.map(t =>
    `<div class="tag-suggestion-item" onmousedown="selectSuggestion('${type}','${t.replace(/'/g, "\\'")}')">${escHtml(t)}</div>`
  ).join('');
  container.classList.add('open');
}

function selectSuggestion(type, val) {
  const list = getList(type);
  if (!list.includes(val)) { list.push(val); renderTagChips(type); }
  document.getElementById(type + 'Input').value = '';
  hideSuggestions(type);
  document.getElementById(type + 'Input').focus();
}

function hideSuggestions(type) { document.getElementById(type + 'Suggestions').classList.remove('open'); }
function removeChip(type, i) { getList(type).splice(i, 1); renderTagChips(type); }

// ── Tag/Genre Manager ──
function openTagManager(type) {
  tagManagerType = type;
  const titles = { genres: 'Edit Genres', themes: 'Edit Themes' };
  document.getElementById('tagManagerTitle').textContent = titles[type] || 'Edit';
  renderTagManagerList();
  document.getElementById('tagManagerModal').classList.add('open');
}

function closeTagManager() { document.getElementById('tagManagerModal').classList.remove('open'); }

function renderTagManagerList() {
  const field = tagManagerType === 'genres' ? 'genres' : 'themes';
  const counts = {};
  manga.forEach(m => { (m[field] || []).forEach(t => { counts[t] = (counts[t] || 0) + 1; }); });
  const sorted = Object.keys(counts).sort((a, b) => a.localeCompare(b));
  const container = document.getElementById('tagManagerList');

  if (!sorted.length) { container.innerHTML = '<div style="color:var(--text-tertiary);font-size:0.8rem;">None yet.</div>'; return; }

  container.innerHTML = sorted.map(tag => {
    const safe = tag.replace(/'/g, "\\'").replace(/"/g, '&quot;');
    return `<div class="tag-manager-row">
      <span class="tag-manager-name">${escHtml(tag)}</span>
      <span class="tag-manager-count">${counts[tag]}</span>
      <button class="tag-manager-btn rename" onclick="startRename('${safe}')">rename</button>
      <button class="tag-manager-btn delete" onclick="deleteTagItem('${safe}')">delete</button>
    </div>`;
  }).join('');
}

function startRename(oldTag) {
  const container = document.getElementById('tagManagerList');
  container.querySelectorAll('.tag-manager-row').forEach(row => {
    const name = row.querySelector('.tag-manager-name');
    if (name && name.textContent === oldTag) {
      const safe = oldTag.replace(/'/g, "\\'");
      row.innerHTML = `<input type="text" class="tag-manager-input" id="renameInput" value="${escHtml(oldTag)}" onkeydown="if(event.key==='Enter')confirmRename('${safe}');if(event.key==='Escape')renderTagManagerList();">
        <button class="tag-manager-btn save" onclick="confirmRename('${safe}')">save</button>
        <button class="tag-manager-btn cancel" onclick="renderTagManagerList()">cancel</button>`;
      document.getElementById('renameInput').focus();
      document.getElementById('renameInput').select();
    }
  });
}

function confirmRename(oldTag) {
  const input = document.getElementById('renameInput');
  const newTag = input.value.trim().toLowerCase();
  if (!newTag || newTag === oldTag) { renderTagManagerList(); return; }
  const field = tagManagerType === 'genres' ? 'genres' : 'themes';
  const existing = new Set();
  manga.forEach(m => (m[field] || []).forEach(t => existing.add(t)));

  manga.forEach(m => {
    if (m[field] && m[field].includes(oldTag)) {
      m[field] = m[field].filter(t => t !== oldTag);
      if (!m[field].includes(newTag)) m[field].push(newTag);
    }
  });

  save(); renderTagManagerList(); renderManga();
}

function deleteTagItem(tag) {
  if (!confirm(`Remove "${tag}" from all manga?`)) return;
  const field = tagManagerType === 'genres' ? 'genres' : 'themes';
  manga.forEach(m => { if (m[field]) m[field] = m[field].filter(t => t !== tag); });
  save();
  if (tagManagerType === 'genres' && currentGenre === tag) currentGenre = null;
  if (tagManagerType === 'themes' && currentThemeFilter === tag) currentThemeFilter = null;
  renderTagManagerList(); renderManga();
}

// ── Detail Modal ──
function openDetail(id) {
  const m = manga.find(x => x.id === id);
  if (!m) return;
  viewingId = id;
  const body = document.getElementById('detailBody');

  const coverHtml = m.cover
    ? `<img src="${escHtml(m.cover)}" alt="${escHtml(m.title)}">`
    : `<div class="detail-cover-placeholder">${(m.title || '?')[0]}</div>`;

  const pubLabel = { ongoing: 'Ongoing', finished: 'Finished', hiatus: 'Hiatus', cancelled: 'Cancelled', unknown: 'Unknown' };
  const pubClass = { ongoing: 'pub-ongoing', finished: 'pub-finished', hiatus: 'pub-hiatus', cancelled: 'pub-cancelled', unknown: '' };

  let badges = '';
  if (m.pubStatus && m.pubStatus !== 'unknown') badges += `<span class="badge ${pubClass[m.pubStatus] || ''}">${pubLabel[m.pubStatus] || m.pubStatus}</span>`;

  // Clickable rating in detail modal
  const ratingHtml = `<div class="detail-rating">${clickableStarsHtml(m.id, m.rating || 0)}</div>`;

  // Info lines (same format as card — label with colon)
  const demoLine = m.demographic ? `<div class="detail-info-line"><span class="info-label">Demographic:</span> ${escHtml(m.demographic)}</div>` : '';

  const countParts = [];
  if (m.volumes) countParts.push(escHtml(m.volumes) + ' vol');
  if (m.chapters) countParts.push(escHtml(m.chapters) + ' ch');
  const countLine = countParts.length ? `<div class="detail-info-line"><span class="info-label">Volumes:</span> ${countParts.join(' · ')}</div>` : '';

  const genreLine = (m.genres || []).length ? `<div class="detail-info-line"><span class="info-label">Genre:</span> ${(m.genres || []).map(g => escHtml(g)).join(', ')}</div>` : '';

  const storageEditor = `<div class="detail-storage-editor"><span class="info-label">Storage:</span> <span class="detail-storage-opts">${STORAGE_OPTIONS.map(s => `<label class="det-storage-label"><input type="checkbox" value="${s}" ${(m.storage || []).includes(s) ? 'checked' : ''} onchange="toggleDetailStorage('${m.id}','${s}',this.checked)"> ${escHtml(s)}</label>`).join('')}</span></div>`;

  const themeLine = (m.themes || []).length ? `<div class="detail-info-line"><span class="info-label">Theme:</span> ${(m.themes || []).map(t => escHtml(t)).join(', ')}</div>` : '';

  // Representation as text line
  const repParts = [];
  if (m.lgbtq && m.lgbtq.length) repParts.push(...m.lgbtq.map(v => escHtml(v)));
  if (m.disability && m.disability.length) repParts.push(...m.disability.map(v => escHtml(v)));
  const repLine = repParts.length ? `<div class="detail-info-line"><span class="info-label">Representation:</span> ${repParts.join(', ')}</div>` : '';

  // Representation editor — 2-column grid layout, click-to-expand
  // Representation editor — two chip inputs side by side, no collapse
  let repEditor = '<div class="detail-rep-editor"><div class="detail-rep-grid">';
  // Column 1: LGBTQ+
  repEditor += '<div class="detail-rep-col">';
  repEditor += '<div class="rep-col-label">LGBTQ+</div>';
  repEditor += `<div class="autocomplete-wrap"><div class="det-inline-tags-wrap" onclick="document.getElementById('detRepLgbtqInput').focus()">${(m.lgbtq || []).map(v => `<span class="det-rep-tag" onclick="event.stopPropagation();removeDetailRepTag('${m.id}','lgbtq','${v.replace(/'/g, "\\'")}')">${escHtml(v)} &times;</span>`).join('')}<input type="text" class="det-rep-input" id="detRepLgbtqInput" placeholder="${(m.lgbtq || []).length ? '' : 'Add...'}" onkeydown="if(event.key==='Enter'){event.preventDefault();addDetailRepTag('${m.id}','lgbtq',this.value);this.value='';hideDetailAutocomplete();}" oninput="showDetailRepAutocomplete(this,'lgbtq','${m.id}')" autocomplete="off"></div><div class="autocomplete-list" id="detRepLgbtqAutocomplete"></div></div>`;
  repEditor += '</div>';
  // Column 2: Disability
  repEditor += '<div class="detail-rep-col">';
  repEditor += '<div class="rep-col-label">Disability</div>';
  repEditor += `<div class="autocomplete-wrap"><div class="det-inline-tags-wrap" onclick="document.getElementById('detRepDisInput').focus()">${(m.disability || []).map(v => `<span class="det-rep-tag" onclick="event.stopPropagation();removeDetailRepTag('${m.id}','disability','${v.replace(/'/g, "\\'")}')">${escHtml(v)} &times;</span>`).join('')}<input type="text" class="det-rep-input" id="detRepDisInput" placeholder="${(m.disability || []).length ? '' : 'Add...'}" onkeydown="if(event.key==='Enter'){event.preventDefault();addDetailRepTag('${m.id}','disability',this.value);this.value='';hideDetailAutocomplete();}" oninput="showDetailRepAutocomplete(this,'disability','${m.id}')" autocomplete="off"></div><div class="autocomplete-list" id="detRepDisAutocomplete"></div></div>`;
  repEditor += '</div>';
  repEditor += '</div></div>';

  // Romaji title — show if it exists, even if same as title (AniList romaji is the Japanese reading)
  const romajiLine = m.titleRomaji ? `<div class="detail-romaji">${escHtml(m.titleRomaji)}</div>` : '';

  // Reading dates (month + year)
  const monthNames = ['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const startParsed = parseDateField(m.readStart);
  const finishParsed = parseDateField(m.readFinish);
  const curYear = new Date().getFullYear();
  const yearOptions = Array.from({length: 30}, (_, i) => curYear - i);

  function monthOpts(selected) {
    return '<option value="">—</option>' + monthNames.slice(1).map((name, i) =>
      `<option value="${i+1}"${selected === (i+1) ? ' selected' : ''}>${name}</option>`
    ).join('');
  }
  function yearOpts(selected) {
    return '<option value="">—</option>' + yearOptions.map(y =>
      `<option value="${y}"${selected === y ? ' selected' : ''}>${y}</option>`
    ).join('');
  }

  const startText = m.readStart || '';
  const finishText = m.readFinish || '';
  const startDisplay = startText || 'Mon YYYY';
  const finishDisplay = finishText || 'Mon YYYY';
  const startPlaceholder = !startText ? ' placeholder' : '';
  const finishPlaceholder = !finishText ? ' placeholder' : '';

  const datesHtml = `<div class="detail-dates">
    <div class="date-field">
      <span class="date-label">Started</span>
      <span class="date-text${startPlaceholder}" id="dateTextStart" onclick="toggleDateEdit('start')">${escHtml(startDisplay)}</span>
      <div class="date-edit" id="dateEditStart">
        <select id="dateMonthStart" onchange="saveDetailMonthYear('${m.id}','readStart','month',this.value);updateDateText('start','${m.id}')"><option value="">Mon</option>${monthNames.slice(1).map((name, i) => `<option value="${i+1}"${startParsed.month === (i+1) ? ' selected' : ''}>${name}</option>`).join('')}</select>
        <select id="dateYearStart" onchange="saveDetailMonthYear('${m.id}','readStart','year',this.value);updateDateText('start','${m.id}')"><option value="">YYYY</option>${yearOptions.map(y => `<option value="${y}"${startParsed.year === y ? ' selected' : ''}>${y}</option>`).join('')}</select>
      </div>
    </div>
    <div class="date-field">
      <span class="date-label">Finished</span>
      <span class="date-text${finishPlaceholder}" id="dateTextFinish" onclick="toggleDateEdit('finish')">${escHtml(finishDisplay)}</span>
      <div class="date-edit" id="dateEditFinish">
        <select id="dateMonthFinish" onchange="saveDetailMonthYear('${m.id}','readFinish','month',this.value);updateDateText('finish','${m.id}')"><option value="">Mon</option>${monthNames.slice(1).map((name, i) => `<option value="${i+1}"${finishParsed.month === (i+1) ? ' selected' : ''}>${name}</option>`).join('')}</select>
        <select id="dateYearFinish" onchange="saveDetailMonthYear('${m.id}','readFinish','year',this.value);updateDateText('finish','${m.id}')"><option value="">YYYY</option>${yearOptions.map(y => `<option value="${y}"${finishParsed.year === y ? ' selected' : ''}>${y}</option>`).join('')}</select>
      </div>
    </div>
  </div>
  <div class="reread-row">
    <label><input type="checkbox" ${m.reread ? 'checked' : ''} onchange="saveDetailReread('${m.id}',this.checked)"> Re-read</label>
  </div>`;

  body.innerHTML = `
    <div class="detail-top">
      <div class="detail-cover">
        ${coverHtml}
        <div style="margin-top:0.5rem;">${ratingHtml}</div>
      </div>
      <div class="detail-meta">
        <h3>${escHtml(m.title || 'Untitled')}</h3>
        ${romajiLine}
        <div class="author">${escHtml(m.author || 'Unknown')}</div>
        <div class="detail-badges">${badges}</div>
        ${demoLine}
        ${countLine}
        ${genreLine}
        ${storageEditor}
        ${repLine}
      </div>
    </div>
    ${synopses[m.id] ? `<div class="detail-section"><div class="detail-section-label">Synopsis</div><div class="detail-synopsis">${escHtml(synopses[m.id])}</div></div>` : ''}
    <div class="detail-section"><div class="detail-section-label">Themes</div>
      <div class="autocomplete-wrap"><div class="det-inline-tags-wrap" onclick="document.getElementById('detThemeInput').focus()">${(m.themes || []).map(t => `<span class="det-rep-tag" onclick="event.stopPropagation();removeDetailTheme('${m.id}','${t.replace(/'/g, "\\'")}')">${escHtml(t)} &times;</span>`).join('')}<input type="text" class="det-rep-input" id="detThemeInput" placeholder="${(m.themes || []).length ? '' : 'Add theme...'}" onkeydown="if(event.key==='Enter'){event.preventDefault();addDetailTheme('${m.id}',this.value);this.value='';hideDetailAutocomplete();}" oninput="showDetailAutocomplete(this,'themes','${m.id}')" autocomplete="off"></div><div class="autocomplete-list" id="detThemeAutocomplete"></div></div>
    </div>
    <div class="detail-section"><div class="detail-section-label">Representation</div>${repEditor}</div>
    <div class="detail-section"><div class="detail-section-label">Reading Dates</div>${datesHtml}</div>
  `;
  document.getElementById('detailModal').classList.add('open');
}

function closeDetailModal() { document.getElementById('detailModal').classList.remove('open'); viewingId = null; }

function toggleDetailStorage(id, value, checked) {
  const m = manga.find(x => x.id === id);
  if (!m) return;
  if (!m.storage) m.storage = [];
  if (checked && !m.storage.includes(value)) m.storage.push(value);
  if (!checked) m.storage = m.storage.filter(s => s !== value);
  save(); renderManga();
}

// Add a rep tag from input field
function addDetailRepTag(id, field, value) {
  const val = value.trim().toLowerCase();
  if (!val) return;
  const m = manga.find(x => x.id === id);
  if (!m) return;
  if (!m[field]) m[field] = [];
  if (!m[field].includes(val)) m[field].push(val);
  save();
  renderManga();
  renderSidebar();
  openDetail(id);
}

// Remove a rep tag
function removeDetailRepTag(id, field, value) {
  const m = manga.find(x => x.id === id);
  if (!m || !m[field]) return;
  m[field] = m[field].filter(v => v !== value);
  save();
  renderManga();
  renderSidebar();
  openDetail(id);
}

function showDetailRepAutocomplete(input, field, id) {
  const val = input.value.trim().toLowerCase();
  const acId = field === 'lgbtq' ? 'detRepLgbtqAutocomplete' : 'detRepDisAutocomplete';
  const container = document.getElementById(acId);
  if (!val) { container.classList.remove('open'); return; }
  // Collect all existing values for this field across library
  const all = new Set();
  manga.forEach(m => { (m[field] || []).forEach(v => all.add(v)); });
  const m = manga.find(x => x.id === id);
  const existing = m?.[field] || [];
  const matches = [...all].filter(t => t.toLowerCase().includes(val) && !existing.some(e => e.toLowerCase() === t.toLowerCase()));
  if (!matches.length) { container.classList.remove('open'); return; }
  container.innerHTML = matches.map(t =>
    `<div class="autocomplete-item" onmousedown="addDetailRepTag('${id}','${field}','${t.replace(/'/g, "\\'")}');document.getElementById('${field === 'lgbtq' ? 'detRepLgbtqInput' : 'detRepDisInput'}').value='';">${escHtml(t)}</div>`
  ).join('');
  container.classList.add('open');
}

// Parse date field (supports "YYYY-MM", "Mon YYYY", or old "YYYY-MM-DD")
function parseDateField(val) {
  if (!val) return { month: null, year: null };
  // Try "YYYY-MM-DD" or "YYYY-MM"
  const isoMatch = val.match(/^(\d{4})-(\d{1,2})/);
  if (isoMatch) return { year: parseInt(isoMatch[1]), month: parseInt(isoMatch[2]) };
  // Try "Mon YYYY"
  const monthNames = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  const textMatch = val.match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (textMatch) {
    const mi = monthNames.indexOf(textMatch[1].toLowerCase().slice(0,3));
    if (mi >= 0) return { year: parseInt(textMatch[2]), month: mi + 1 };
  }
  // Try month only "Mon"
  const monthOnly = val.match(/^([A-Za-z]+)$/);
  if (monthOnly) {
    const mi = monthNames.indexOf(monthOnly[1].toLowerCase().slice(0,3));
    if (mi >= 0) return { month: mi + 1, year: null };
  }
  // Try year only "YYYY"
  const yearOnly = val.match(/^(\d{4})$/);
  if (yearOnly) return { month: null, year: parseInt(yearOnly[1]) };
  return { month: null, year: null };
}

function formatDateField(month, year) {
  if (!month && !year) return '';
  const monthNames = ['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  if (month && year) return `${monthNames[month]} ${year}`;
  if (month) return `${monthNames[month]}`;
  if (year) return `${year}`;
  return '';
}

// Save reading date month/year from detail modal
function saveDetailMonthYear(id, field, part, value) {
  const m = manga.find(x => x.id === id);
  if (!m) return;
  const parsed = parseDateField(m[field]);
  if (part === 'month') parsed.month = value ? parseInt(value) : null;
  if (part === 'year') parsed.year = value ? parseInt(value) : null;
  m[field] = formatDateField(parsed.month, parsed.year);
  save();
}

function toggleDateEdit(which) {
  const textEl = document.getElementById('dateText' + capitalize(which));
  const editEl = document.getElementById('dateEdit' + capitalize(which));
  if (editEl.classList.contains('active')) {
    editEl.classList.remove('active');
    textEl.style.display = '';
  } else {
    editEl.classList.add('active');
    textEl.style.display = 'none';
  }
}

function updateDateText(which, id) {
  const m = manga.find(x => x.id === id);
  if (!m) return;
  const field = which === 'start' ? 'readStart' : 'readFinish';
  const textEl = document.getElementById('dateText' + capitalize(which));
  const val = m[field] || '';
  textEl.textContent = val || 'Mon YYYY';
  textEl.classList.toggle('placeholder', !val);
}

function saveDetailReread(id, checked) {
  const m = manga.find(x => x.id === id);
  if (!m) return;
  m.reread = checked;
  save();
}

// Alphabet bar
function renderAlphaBar() {
  const bar = document.getElementById('alphaBar');
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  // Count which letters have manga
  const available = new Set();
  let hasNonAlpha = false;
  manga.forEach(m => {
    const first = (m.title || '')[0]?.toUpperCase();
    if (first && first >= 'A' && first <= 'Z') available.add(first);
    else hasNonAlpha = true;
  });

  let html = `<button class="${!currentAlphaFilter ? '' : 'active'}" onclick="clearFilters();renderManga();" style="${!currentAlphaFilter ? 'color:var(--text);font-weight:600;' : ''}">All</button>`;
  letters.forEach(l => {
    const has = available.has(l);
    const active = currentAlphaFilter === l ? ' active' : '';
    const disabled = !has ? ' disabled' : '';
    html += `<button class="${active}${disabled}" onclick="${has ? `toggleAlpha('${l}')` : ''}">${l}</button>`;
  });
  if (hasNonAlpha) {
    const active = currentAlphaFilter === '#' ? ' active' : '';
    html += `<button class="${active}" onclick="toggleAlpha('#')">#</button>`;
  }
  bar.innerHTML = html;
}

// Detail modal theme functions
function addDetailTheme(id, value) {
  const raw = value.trim();
  if (!raw) return;
  const theme = normalizeTagCase('themes', raw);
  const m = manga.find(x => x.id === id);
  if (!m) return;
  if (!m.themes) m.themes = [];
  if (!m.themes.some(t => t.toLowerCase() === theme.toLowerCase())) m.themes.push(theme);
  save(); renderManga(); openDetail(id);
}

function removeDetailTheme(id, value) {
  const m = manga.find(x => x.id === id);
  if (!m || !m.themes) return;
  m.themes = m.themes.filter(t => t !== value);
  save(); renderManga(); openDetail(id);
}

function showDetailAutocomplete(input, type, id) {
  const val = input.value.trim().toLowerCase();
  const container = document.getElementById('detThemeAutocomplete');
  if (!val) { container.classList.remove('open'); return; }
  const all = getAllExisting(type);
  const m = manga.find(x => x.id === id);
  const existing = m?.themes || [];
  const matches = all.filter(t => t.toLowerCase().includes(val) && !existing.some(e => e.toLowerCase() === t.toLowerCase()));
  if (!matches.length) { container.classList.remove('open'); return; }
  container.innerHTML = matches.map(t =>
    `<div class="autocomplete-item" onmousedown="addDetailTheme('${id}','${t.replace(/'/g, "\\'")}');document.getElementById('detThemeInput').value='';">${escHtml(t)}</div>`
  ).join('');
  container.classList.add('open');
}

function hideDetailAutocomplete() {
  document.querySelectorAll('.autocomplete-list').forEach(el => el.classList.remove('open'));
}

function editCurrentManga() { if (!viewingId) return; const id = viewingId; closeDetailModal(); openEditModal(id); }

// ── Quick Status Change (inline on card) ──
function quickStatus(id, newStatus) {
  const m = manga.find(x => x.id === id);
  if (!m || m.readingStatus === newStatus) return;
  m.readingStatus = newStatus;
  save();
  renderManga();
}

// ── Delete ──
function confirmDelete() { document.getElementById('confirmOverlay').classList.add('open'); }
function closeConfirm() { document.getElementById('confirmOverlay').classList.remove('open'); }
function deleteManga() {
  if (!viewingId) return;
  delete synopses[viewingId];
  manga = manga.filter(m => m.id !== viewingId);
  save(); saveSynopsesToGitHub(); closeConfirm(); closeDetailModal(); renderManga();
}

// ── Export / Import ──
function exportLibrary() {
  // Re-merge synopses into entries for portable export
  const exportData = manga.map(m => {
    const syn = synopses[m.id];
    return syn ? { ...m, synopsis: syn } : { ...m };
  });
  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url;
  a.download = `manga-library-${new Date().toISOString().split('T')[0]}.json`;
  a.click(); URL.revokeObjectURL(url);
}

function importLibrary(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const imported = JSON.parse(e.target.result);
      if (!Array.isArray(imported)) throw new Error('Invalid');
      const ids = new Set(manga.map(m => m.id));
      let added = 0;
      imported.forEach(m => {
        if (!ids.has(m.id)) {
          // Extract synopsis to separate store if present
          if (m.synopsis) { synopses[m.id] = m.synopsis; delete m.synopsis; }
          // Migrate tags to storage/themes if importing old format
          if (m.tags && Array.isArray(m.tags)) {
            const storageWords = ['laptop', 'hd', 'kobo'];
            m.tags.forEach(t => {
              if (storageWords.includes(t.toLowerCase())) {
                if (!m.storage) m.storage = [];
                if (!m.storage.includes(t.toLowerCase())) m.storage.push(t.toLowerCase());
              } else {
                if (!m.themes) m.themes = [];
                if (!m.themes.some(th => th.toLowerCase() === t.toLowerCase())) m.themes.push(t);
              }
            });
            delete m.tags;
          }
          // Remove deprecated fields
          delete m.notes; delete m.noteDate;
          manga.push(m); added++;
        }
      });
      save(); saveSynopsesToGitHub(); renderManga();
      alert(`Imported ${added} new title${added !== 1 ? 's' : ''}. ${imported.length - added} already in library.`);
    } catch(err) { alert('Could not read that file.'); }
  };
  reader.readAsText(file);
  event.target.value = '';
}

// ── Modal event handlers ──
['addModal','detailModal','confirmOverlay','setupModal','tagManagerModal'].forEach(id => {
  document.getElementById(id).addEventListener('click', function(e) {
    if (e.target === this) {
      if (id === 'addModal') closeAddModal();
      else if (id === 'detailModal') closeDetailModal();
      else if (id === 'confirmOverlay') closeConfirm();
      else if (id === 'setupModal' && ghConfig) closeSetupModal();
      else if (id === 'tagManagerModal') closeTagManager();
    }
  });
});

document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape') {
    if (document.getElementById('confirmOverlay').classList.contains('open')) closeConfirm();
    else if (document.getElementById('tagManagerModal').classList.contains('open')) closeTagManager();
    else if (document.getElementById('setupModal').classList.contains('open') && ghConfig) closeSetupModal();
    else if (document.getElementById('addModal').classList.contains('open')) closeAddModal();
    else if (document.getElementById('detailModal').classList.contains('open')) closeDetailModal();
  }
});

// ── Auto-populate from AniList ──
let autopopRunning = false;

function cleanSearchTitle(title) {
  // Remove everything after underscore (alternative titles)
  let t = title.split('_')[0].trim();
  // Remove parenthetical notes
  t = t.replace(/\s*\(.*?\)\s*$/g, '').trim();
  return t;
}

async function anilistSearch(searchTitle) {
  const gql = `query ($search: String) {
    Page(page: 1, perPage: 3) {
      media(search: $search, type: MANGA, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
        title { romaji english }
        coverImage { large }
        description(asHtml: false)
        staff(sort: RELEVANCE, perPage: 5) { edges { role node { name { full } } } }
        genres
        volumes
        chapters
        status
        tags { name category rank isMediaSpoiler }
      }
    }
  }`;
  const res = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ query: gql, variables: { search: searchTitle } })
  });
  if (res.status === 429) {
    // Rate limited — wait 60s then retry
    await new Promise(r => setTimeout(r, 60000));
    return anilistSearch(searchTitle);
  }
  if (!res.ok) return null;
  const json = await res.json();
  const results = json.data?.Page?.media;
  return results && results.length > 0 ? results[0] : null;
}

function mapAnilistStatus(s) {
  const m = { FINISHED: 'finished', RELEASING: 'ongoing', HIATUS: 'hiatus', CANCELLED: 'cancelled', NOT_YET_RELEASED: 'ongoing' };
  return m[s] || 'unknown';
}

function cleanSynopsis(desc) {
  if (!desc) return '';
  let t = desc.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();
  if (t.length > 400) t = t.slice(0, 397) + '…';
  return t;
}

function getStaffAuthors(edges) {
  const authors = [];
  for (const e of (edges || [])) {
    const role = (e.role || '').toLowerCase();
    if (role.includes('story') || role.includes('art') || role.includes('original') || role.includes('creator')) {
      const name = e.node?.name?.full;
      if (name && !authors.includes(name)) authors.push(name);
    }
  }
  return authors;
}

function extractDemographic(tags) {
  const demoTag = (tags || []).find(t => (t.category || '').toLowerCase() === 'demographic' && !t.isMediaSpoiler);
  if (!demoTag) return '';
  let d = demoTag.name.toLowerCase();
  if (d === 'shonen') d = 'shounen';
  if (d === 'shojo') d = 'shoujo';
  return d;
}

async function startAutoPopulate() {
  // Normalize any legacy publicationStatus → pubStatus before starting
  manga.forEach(m => {
    if (m.publicationStatus && !m.pubStatus) {
      m.pubStatus = m.publicationStatus;
    }
    if (m.publicationStatus) delete m.publicationStatus;
    if (!m.pubStatus) m.pubStatus = 'unknown';
  });

  // Process ALL manga entries
  const entries = [...manga];
  if (entries.length === 0) {
    alert('Your library is empty!');
    return;
  }

  autopopRunning = true;
  document.getElementById('autopopOverlay').classList.add('open');
  document.getElementById('autopopTitle').textContent = 'Syncing with AniList…';
  document.getElementById('autopopStopBtn').style.display = '';
  document.getElementById('autopopDoneBtn').style.display = 'none';
  document.getElementById('autopopBar').style.width = '0%';

  let done = 0;
  let updated = 0;
  const total = entries.length;
  let saveCounter = 0;

  for (const entry of entries) {
    if (!autopopRunning) break;

    const searchTitle = cleanSearchTitle(entry.title);
    document.getElementById('autopopStatus').textContent = searchTitle;
    document.getElementById('autopopProgress').textContent = `${done} / ${total}`;
    document.getElementById('autopopFound').textContent = `${updated} updated`;

    try {
      const result = await anilistSearch(searchTitle);
      if (result) {
        let changed = false;

        // Cover — only fill if missing
        const cover = result.coverImage?.large || '';
        if (cover && !entry.cover) { entry.cover = cover; changed = true; }

        // Synopsis — only fill if missing (stored in synopses object)
        const synopsis = cleanSynopsis(result.description);
        if (synopsis && !synopses[entry.id]) { synopses[entry.id] = synopsis; changed = true; }

        // Author — only fill if missing
        const authors = getStaffAuthors(result.staff?.edges);
        if (authors.length && !entry.author) { entry.author = authors.join(', '); changed = true; }

        // Genres — only fill if missing
        const genres = (result.genres || []).map(g => g.toLowerCase());
        if (genres.length && (!entry.genres || !entry.genres.length)) { entry.genres = genres; changed = true; }

        // Volumes — only fill if missing
        if (result.volumes && !entry.volumes) { entry.volumes = String(result.volumes); changed = true; }

        // Chapters — only fill if missing
        if (result.chapters && !entry.chapters) { entry.chapters = String(result.chapters); changed = true; }

        // Publication status — ALWAYS update from AniList
        const apiStatus = mapAnilistStatus(result.status);
        if (apiStatus !== 'unknown' && entry.pubStatus !== apiStatus) {
          entry.pubStatus = apiStatus;
          changed = true;
        }

        // Demographic — ALWAYS update from AniList (overwrite if API has it)
        const apiDemo = extractDemographic(result.tags);
        if (apiDemo && entry.demographic !== apiDemo) {
          entry.demographic = apiDemo;
          changed = true;
        }

        // Romaji title — ALWAYS update from AniList
        const apiRomaji = result.title?.romaji || '';
        if (apiRomaji && entry.titleRomaji !== apiRomaji) {
          entry.titleRomaji = apiRomaji;
          changed = true;
        }

        if (changed) updated++;
      }
    } catch (err) {
      // Skip on error, continue with next
    }

    done++;
    document.getElementById('autopopBar').style.width = `${Math.round((done / total) * 100)}%`;

    // Save to GitHub every 20 entries
    saveCounter++;
    if (saveCounter >= 20) {
      saveCounter = 0;
      document.getElementById('autopopStatus').textContent = 'Saving progress…';
      try { await saveToGitHub(); await saveSynopsesToGitHub(); } catch(e) {}
    }

    // Rate limit: AniList allows 90 req/min, so ~700ms between requests
    await new Promise(r => setTimeout(r, 700));
  }

  // Final save
  document.getElementById('autopopStatus').textContent = 'Saving…';
  try { await saveToGitHub(); await saveSynopsesToGitHub(); } catch(e) {}

  document.getElementById('autopopTitle').textContent = autopopRunning ? 'Done!' : 'Stopped';
  document.getElementById('autopopStatus').textContent = `${updated} manga updated.`;
  document.getElementById('autopopProgress').textContent = `${done} / ${total}`;
  document.getElementById('autopopFound').textContent = `${updated} updated`;
  document.getElementById('autopopBar').style.width = `${Math.round((done / total) * 100)}%`;
  document.getElementById('autopopStopBtn').style.display = 'none';
  document.getElementById('autopopDoneBtn').style.display = '';
  autopopRunning = false;
  renderManga();
}

function stopAutoPopulate() { autopopRunning = false; }

function closeAutoPopulate() {
  document.getElementById('autopopOverlay').classList.remove('open');
  renderManga();
}

// ── Init ──
async function init() {
  if (loadConfig()) {
    try {
      showIndicator('loading library…');
      await loadFromGitHub();
      hideIndicator();
      renderManga();
    } catch(e) {
      hideIndicator();
      console.error('Init load failed:', e);
      openSetupModal();
    }
  } else {
    openSetupModal();
  }
  setReadingFilter('all');
}

init();
