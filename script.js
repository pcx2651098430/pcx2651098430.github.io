(() => {
  const BASE_META = window.COLLECTION_META;
  const BASE_WORKS = window.COLLECTION_WORKS;
  const UI_I18N = window.UI_I18N;
  window.LOCALE_PACKS = window.LOCALE_PACKS || {};

  const SUPPORTED_LANGS = ['zh-Hans', 'zh-Hant', 'ja', 'en'];
  const THEMES = ['paper', 'sage', 'dark'];
  const BIG_NUMS = ['', '壹', '贰', '叁', '肆', '伍', '陆', '柒'];
  const BIG_NUMS_EN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

  const urlLang = new URLSearchParams(location.search).get('lang');
  const savedLang = localStorage.getItem('rw_lang');
  const initialLang = SUPPORTED_LANGS.includes(urlLang)
    ? urlLang
    : SUPPORTED_LANGS.includes(savedLang)
      ? savedLang
      : 'zh-Hans';

  const loadSet = (key) => {
    try {
      return new Set(JSON.parse(localStorage.getItem(key) || '[]'));
    } catch {
      return new Set();
    }
  };
  const saveSet = (key, set) => localStorage.setItem(key, JSON.stringify([...set]));

  const savedTheme = localStorage.getItem('rw_theme');
  const initialTheme = THEMES.includes(savedTheme) ? savedTheme : 'paper';

  const state = {
    lang: initialLang,
    volFilter: 0, // 0 = all, -1 = favorites
    query: '',
    mode: localStorage.getItem('rw_mode') || 'orig',
    vertical: localStorage.getItem('rw_vertical') === '1',
    showOrigRef: false,
    fontSize: parseInt(localStorage.getItem('rw_font') || '18', 10),
    theme: initialTheme,
    docVer: 'annot',
    currentWorkId: null,
    currentDoc: null,
    favs: loadSet('rw_favs'),
    reads: loadSet('rw_reads'),
  };

  const $ = (id) => document.getElementById(id);

  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const t = () => UI_I18N[state.lang] || UI_I18N['zh-Hans'];

  const bigNum = (volId) =>
    state.lang === 'en' ? BIG_NUMS_EN[volId] || String(volId) : BIG_NUMS[volId] || String(volId);

  let toastTimer = null;
  const toast = (msg) => {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2000);
  };

  // Lazy locale pack loader with deduplication
  const localePromises = {};
  const loadLocale = (lang) => {
    if (lang === 'zh-Hans') return Promise.resolve();
    if (window.LOCALE_PACKS && window.LOCALE_PACKS[lang]) return Promise.resolve();
    if (localePromises[lang]) return localePromises[lang];
    localePromises[lang] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `data/locale-${lang}.js`;
      s.async = true;
      s.onload = () => {
        if (window.LOCALE_PACKS && window.LOCALE_PACKS[lang]) resolve();
        else reject(new Error(`Locale pack missing: ${lang}`));
      };
      s.onerror = () => {
        delete localePromises[lang];
        reject(new Error(`Failed to load locale-${lang}.js`));
      };
      document.head.appendChild(s);
    });
    return localePromises[lang];
  };

  // Merged data accessors
  const getMeta = () => {
    if (state.lang === 'zh-Hans') return BASE_META;
    const lm = window.LOCALE_PACKS?.[state.lang]?.meta;
    if (!lm) return BASE_META;
    const volumes = BASE_META.volumes.map((bv, i) => ({
      ...bv,
      ...(lm.volumes?.[i] || {}),
    }));
    return { ...BASE_META, ...lm, volumes };
  };

  const mergeWork = (bw) => {
    if (state.lang === 'zh-Hans') {
      return { ...bw, origTitle: bw.title, origBody: bw.body };
    }
    const lw = window.LOCALE_PACKS?.[state.lang]?.works?.[String(bw.id)];
    if (!lw) return { ...bw, origTitle: bw.title, origBody: bw.body };
    return {
      ...bw,
      ...lw,
      id: bw.id,
      vol: bw.vol,
      numInVol: bw.numInVol,
      date: bw.date,
      isAppendix: bw.isAppendix,
      appreciation: {
        ...(bw.appreciation || {}),
        ...(lw.appreciation || {}),
      },
      origTitle: bw.title,
      origBody: bw.body,
    };
  };

  const getWorks = () => BASE_WORKS.map(mergeWork);
  const getWork = (id) => {
    const bw = BASE_WORKS.find((w) => w.id === id);
    return bw ? mergeWork(bw) : null;
  };

  const renderParas = (text, opts = {}) => {
    if (!text) return '';
    const lines = String(text)
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines
      .map((l) => {
        if (opts.doc) {
          if (
            /^▪?[一二三四五六七八九十]+、/.test(l) ||
            /^（[一二三四五六七八九十]+）/.test(l) ||
            /^(?:I{1,3}|IV|V|VI{0,3}|IX|X|XI{0,2})\.\s+/.test(l) ||
            /^\d{1,2}\.\s+[A-Z]/.test(l)
          ) {
            return `<p class="doc-subhead">${esc(l.replace(/^▪/, ''))}</p>`;
          }
          if (/^(逊志书屋|遜志書屋|丙午冬月|笺注谨记|箋注謹記|修订校补记|修訂校補記|改訂校補記|Xunzhi Studio)/.test(l) && l.length < 40) {
            return `<p class="doc-sign">${esc(l)}</p>`;
          }
          if (/^([一二三四五六七八九十]+、|修订校补记|修訂校補記|笺注谨记|箋注謹記|改訂校補記)/.test(l)) {
            return `<p class="no-indent">${esc(l)}</p>`;
          }
        }
        return `<p>${esc(l)}</p>`;
      })
      .join('');
  };

  // Build quote pool from all 94 works in the active language
  let SLIP_POOL = [];
  let lastSlipIdx = -1;
  let slipTimer = null;

  const rebuildSlipPool = () => {
    const meta = getMeta();
    const works = getWorks();
    const pool = [];
    const isEn = state.lang === 'en';
    const isJa = state.lang === 'ja';
    for (const w of works) {
      const v = meta.volumes[w.vol - 1];
      const src = `${v.num} · ${w.title}`;
      for (const line of w.body) {
        const clean = line.trim();
        if (!clean) continue;
        if (isEn) {
          if (clean.length >= 16 && clean.length <= 105) {
            pool.push({ text: clean, src, id: w.id });
          } else {
            const sents = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length >= 18 && s.length <= 105);
            for (const s of sents) pool.push({ text: s, src, id: w.id });
          }
        } else if (isJa) {
          if (clean.length >= 7 && clean.length <= 42) {
            pool.push({ text: clean, src, id: w.id });
          } else {
            const sents = clean.split(/(?<=[。！？])/).map((s) => s.trim()).filter((s) => s.length >= 8 && s.length <= 42);
            for (const s of sents) pool.push({ text: s, src, id: w.id });
          }
        } else {
          if (clean.length >= 6 && clean.length <= 30 && !/[a-zA-Z]/.test(clean)) {
            pool.push({ text: clean, src, id: w.id });
            continue;
          }
          const sents = clean.split(/(?<=[。！？])/).map((s) => s.trim()).filter((s) => s.length >= 8 && s.length <= 30);
          for (const s of sents) pool.push({ text: s, src, id: w.id });
        }
      }
    }
    SLIP_POOL = pool.length ? pool : [{ text: works[0].title, src: meta.volumes[0].num, id: works[0].id }];
    lastSlipIdx = -1;
  };

  const showRandomSlip = (animate = true) => {
    if (!SLIP_POOL.length) rebuildSlipPool();
    const inner = $('slipInner');
    const apply = () => {
      let idx = Math.floor(Math.random() * SLIP_POOL.length);
      if (SLIP_POOL.length > 1 && idx === lastSlipIdx) idx = (idx + 1) % SLIP_POOL.length;
      lastSlipIdx = idx;
      const q = SLIP_POOL[idx];
      $('heroQuote').textContent = q.text;
      $('heroQuoteSrc').textContent = q.src;
      $('coverSlip').href = `#work/${q.id}`;
      if (inner) inner.classList.remove('is-fading');
    };
    if (animate && inner) {
      inner.classList.add('is-fading');
      setTimeout(apply, 280);
    } else {
      apply();
    }
  };

  const initHeroQuote = () => {
    rebuildSlipPool();
    showRandomSlip(false);
    clearInterval(slipTimer);
    slipTimer = setInterval(() => {
      if ($('view-home').classList.contains('active') && !document.hidden) {
        showRandomSlip(true);
      }
    }, 8500);
  };

  const renderGlossList = (text) => {
    if (!text) return '';
    return String(text)
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const parts = l.split('——');
        if (parts.length >= 2) {
          const orig = parts[0].trim();
          const plain = parts.slice(1).join('——').trim();
          return `<div class="gloss-row"><div class="gloss-orig">${esc(orig)}</div><div class="gloss-plain">${esc(plain)}</div></div>`;
        }
        return `<div class="gloss-row"><div class="gloss-single">${esc(l)}</div></div>`;
      })
      .join('');
  };

  const applyTheme = () => {
    const tr = t();
    document.documentElement.setAttribute('data-theme', state.theme);
    $('themeIcon').textContent = tr.themeLabels[state.theme] || tr.themeLabels.paper;
    localStorage.setItem('rw_theme', state.theme);
  };

  const applyFont = () => {
    const clamped = Math.max(15, Math.min(26, state.fontSize));
    state.fontSize = clamped;
    document.documentElement.style.setProperty('--reader-size', `${clamped}px`);
    localStorage.setItem('rw_font', String(clamped));
  };

  const applyMode = () => {
    const isAnnot = state.mode === 'annot';
    $('modeOrigBtn').classList.toggle('active', !isAnnot);
    $('modeAnnotBtn').classList.toggle('active', isAnnot);
    $('annotLayers').hidden = !isAnnot;
    const hasIntro = $('readerIntro').textContent.trim().length > 0;
    $('readerIntroBlock').hidden = !isAnnot || !hasIntro;
    localStorage.setItem('rw_mode', state.mode);
  };

  // Force horizontal in English without overwriting CJK vertical preference
  const applyDir = () => {
    const tr = t();
    const wrap = $('workBodyWrap');
    const useVertical = state.lang !== 'en' && state.vertical;
    wrap.classList.toggle('vertical', useVertical);
    $('dirToggle').textContent = useVertical ? tr.dirHoriz : tr.dirVert;
    $('dirToggle').classList.toggle('active', useVertical);
    if (useVertical) {
      requestAnimationFrame(() => {
        wrap.scrollLeft = wrap.scrollWidth;
      });
    } else {
      wrap.scrollLeft = 0;
    }
  };

  const applyOrigRef = () => {
    const tr = t();
    const showBtn = state.lang === 'ja' || state.lang === 'en';
    const btn = $('origRefToggle');
    const box = $('origRefBox');
    btn.hidden = !showBtn;
    if (!showBtn) {
      box.hidden = true;
      btn.classList.remove('active');
      return;
    }
    btn.textContent = state.showOrigRef ? tr.origRefHide : tr.origRefShow;
    btn.classList.toggle('active', state.showOrigRef);
    box.hidden = !state.showOrigRef;
  };

  const applyFavButton = (id) => {
    const tr = t();
    const isFav = state.favs.has(id);
    const btn = $('favToggle');
    btn.classList.toggle('is-fav', isFav);
    btn.textContent = isFav ? tr.favSaved : tr.favAdd;
  };

  // Apply all static chrome text for current language
  const applyI18nChrome = () => {
    const tr = t();
    document.documentElement.lang = tr.htmlLang;
    document.querySelector('meta[name="description"]')?.setAttribute('content', tr.siteDesc);
    const canonicalHref = state.lang === 'zh-Hans'
      ? 'https://riverword.me/'
      : `https://riverword.me/?lang=${encodeURIComponent(state.lang)}`;
    document.getElementById('canonicalLink')?.setAttribute('href', canonicalHref);

    document.querySelectorAll('#langSwitch .lang-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.lang === state.lang);
    });

    const sealEl = document.querySelector('.brand .seal');
    if (sealEl) sealEl.textContent = tr.sealText;
    const brandName = document.querySelector('.brand-name');
    if (brandName) brandName.textContent = tr.brandName;

    document.querySelector('[data-nav="home"]').textContent = tr.navHome;
    document.querySelector('[data-nav="timeline"]').textContent = tr.navTimeline;
    document.querySelector('[data-nav="preface"]').textContent = tr.navPreface;
    document.querySelector('[data-nav="fanli"]').textContent = tr.navFanli;
    document.querySelector('[data-nav="afterword"]').textContent = tr.navAfterword;

    $('randomTopBtn').textContent = tr.randomBtn;
    $('randomTopBtn').title = tr.randomTitle;
    $('searchToggle').textContent = tr.searchBtn;
    $('searchToggle').title = tr.searchTitle;
    $('themeToggle').title = tr.themeTitle;
    $('themeIcon').textContent = tr.themeLabels[state.theme] || tr.themeLabels.paper;

    // Cover
    const ck = document.querySelector('.cover-kicker');
    if (ck) ck.textContent = tr.coverKicker;
    const ct = document.querySelector('.cover-title');
    if (ct) ct.innerHTML = tr.coverTitleLines.map(esc).join('<br />');
    const cm = document.querySelector('.cover-meta');
    if (cm) cm.textContent = tr.coverMeta;
    const cs = document.querySelector('.cover-actions a.ink-btn-solid');
    if (cs) cs.textContent = tr.coverStart;
    $('randomHeroBtn').textContent = tr.coverRandom;
    const ctl = document.querySelector('.cover-actions a.ink-link');
    if (ctl) ctl.textContent = tr.coverTimeline;

    document.querySelectorAll('.stage-item').forEach((btn, i) => {
      const st = tr.stages[i];
      if (!st) return;
      btn.dataset.stageYear = st.year;
      btn.querySelector('.stage-yr').textContent = st.year;
      btn.querySelector('.stage-name').textContent = st.name;
      btn.querySelector('small').textContent = st.sub;
    });

    const slipSeal = document.querySelector('.slip-seal');
    if (slipSeal) slipSeal.textContent = tr.sealText;
    $('coverSlip').title = tr.slipTitle;
    $('slipRefreshBtn').textContent = tr.slipRefresh;

    // Catalog search
    $('searchInput').placeholder = tr.searchPlaceholder;
    $('searchClear').textContent = tr.searchClear;

    // Timeline static header
    const tlk = document.querySelector('#view-timeline .page-kicker');
    if (tlk) tlk.textContent = tr.tlKicker;
    const tlt = document.querySelector('#view-timeline .page-title');
    if (tlt) tlt.textContent = tr.tlTitle;
    const tld = document.querySelector('#view-timeline .page-desc');
    if (tld) tld.textContent = tr.tlDesc;

    // Reader static labels
    document.querySelectorAll('.crumb-link').forEach((el) => { el.textContent = tr.backToc; });
    $('modeOrigBtn').textContent = tr.modeOrig;
    $('modeAnnotBtn').textContent = tr.modeAnnot;
    $('dirToggle').title = tr.dirTitle;
    $('favToggle').title = tr.favTitle;
    $('cardOpenBtn').textContent = tr.cardBtn;
    $('cardOpenBtn').title = tr.cardTitle;
    $('origRefLabel').textContent = tr.origRefLabel;
    const appTag = $('readerAppendixTag');
    if (appTag) appTag.textContent = tr.appendixBadge;
    const introTag = document.querySelector('.intro-tag');
    if (introTag) introTag.textContent = tr.introTag;
    const colSeal = document.querySelector('.colophon-seal');
    if (colSeal) colSeal.textContent = tr.sealText;
    const ad = document.querySelector('.annot-divider span');
    if (ad) ad.textContent = tr.annotDivider;
    const tt = document.querySelector('#transBlock .block-title');
    if (tt) tt.textContent = tr.transTitle;
    const at = document.querySelector('#apprBlock .block-title');
    if (at) at.textContent = tr.apprTitle;
    const ct2 = document.querySelector('#colBlock .block-title');
    if (ct2) ct2.textContent = tr.colTitle;
    document.querySelector('#prevWorkLink small').textContent = tr.prevLabel;
    document.querySelector('#nextWorkLink small').textContent = tr.nextLabel;
    const pmHome = document.querySelector('.pager-mid a.pager-center');
    if (pmHome) pmHome.textContent = tr.navHome;
    $('randomReaderBtn').textContent = tr.randomBtn;

    // Doc version switch
    document.querySelector('[data-doc-ver="annot"]').textContent = tr.docVerAnnot;
    document.querySelector('[data-doc-ver="orig"]').textContent = tr.docVerOrig;

    // Modal
    document.querySelector('.modal-head strong').textContent = tr.modalTitle;
    $('cardCloseBtn').textContent = tr.modalClose;
    $('cardDownloadBtn').textContent = tr.modalDownload;
    $('cardCopyBtn').textContent = tr.modalCopy;

    // Footer
    const fq = document.querySelector('.footer-quote');
    if (fq) fq.textContent = tr.footerQuote;
    const fms = document.querySelectorAll('.footer-meta');
    if (fms[0]) fms[0].textContent = tr.footerMeta1;
    if (fms[1]) fms[1].textContent = tr.footerMeta2;
    const fk = document.querySelector('.footer-keys');
    if (fk) fk.innerHTML = tr.footerKeys;
  };

  const switchLanguage = async (lang) => {
    if (!SUPPORTED_LANGS.includes(lang) || lang === state.lang) return;
    const trTarget = UI_I18N[lang];
    try {
      if (lang !== 'zh-Hans' && !window.LOCALE_PACKS?.[lang]) {
        toast(trTarget.toastLangLoading);
      }
      await loadLocale(lang);
      state.lang = lang;
      localStorage.setItem('rw_lang', lang);
      applyI18nChrome();
      rebuildSlipPool();
      showRandomSlip(false);
      // Re-render current active view
      if (state.currentWorkId) showWork(state.currentWorkId);
      else if (state.currentDoc) showDoc(state.currentDoc);
      else if ($('view-timeline').classList.contains('active')) {
        const hash = (location.hash || '').replace(/^#/, '');
        const yr = hash.includes('/') ? hash.split('/')[1] : null;
        document.title = `${t().tlTitle} · ${t().brandName}`;
        renderTimeline(yr);
      } else {
        showHome();
      }
      if (!$('cardModal').hidden && state.currentWorkId) {
        drawPoemCard(getWork(state.currentWorkId));
      }
      toast(trTarget.toastLangReady(trTarget.langName));
    } catch {
      toast(t().toastLangFail);
    }
  };

  const openRandomWork = () => {
    const pool = BASE_WORKS.filter((w) => w.id !== state.currentWorkId);
    const pick = pool[Math.floor(Math.random() * pool.length)] || BASE_WORKS[0];
    location.hash = `#work/${pick.id}`;
  };

  const updateProgress = () => {
    const doc = document.documentElement;
    const max = doc.scrollHeight - doc.clientHeight;
    const pct = max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0;
    $('readProgress').style.width = `${pct}%`;
  };

  const renderVolTabs = () => {
    const meta = getMeta();
    const tr = t();
    const tabs = [
      `<button type="button" class="vol-tab ${state.volFilter === 0 ? 'active' : ''}" data-vol="0">${esc(tr.allTab)}</button>`,
      `<button type="button" class="vol-tab fav-tab ${state.volFilter === -1 ? 'active' : ''}" data-vol="-1">${esc(tr.favTabFmt(state.favs.size))}</button>`,
      ...meta.volumes.map(
        (v) =>
          `<button type="button" class="vol-tab ${state.volFilter === v.id ? 'active' : ''}" data-vol="${v.id}">${esc(v.num)}</button>`
      ),
    ];
    $('volTabs').innerHTML = tabs.join('');
    $('volTabs').querySelectorAll('.vol-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.volFilter = parseInt(btn.dataset.vol, 10);
        renderVolTabs();
        renderCatalog();
        if (state.volFilter > 0) history.replaceState(null, '', `#vol/${state.volFilter}`);
        else history.replaceState(null, '', '#home');
      });
    });
  };

  const renderCatalog = () => {
    const meta = getMeta();
    const works = getWorks();
    const tr = t();
    const q = state.query.trim().toLowerCase();
    $('searchClear').hidden = !q;

    const filtered = works.filter((w) => {
      if (state.volFilter === -1 && !state.favs.has(w.id)) return false;
      if (state.volFilter > 0 && w.vol !== state.volFilter) return false;
      if (!q) return true;
      const hay = [
        w.title,
        w.origTitle,
        w.date,
        w.dateInfo,
        w.genre,
        w.intro || '',
        w.body.join(' '),
        (w.origBody || []).join(' '),
        meta.volumes[w.vol - 1]?.title || '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    const isDefault = !q && state.volFilter === 0;
    $('resultMeta').textContent = tr.resultMetaFmt(filtered.length, isDefault, state.reads.size, works.length);

    if (!filtered.length) {
      $('catalogContainer').innerHTML = `<div class="empty-state">${esc(tr.emptyCatalog)}</div>`;
      return;
    }

    const grouped = new Map();
    filtered.forEach((w) => {
      if (!grouped.has(w.vol)) grouped.set(w.vol, []);
      grouped.get(w.vol).push(w);
    });

    const html = [];
    for (const [volId, items] of grouped.entries()) {
      const v = meta.volumes[volId - 1];
      const showIntro = v.intro && (!q || state.volFilter === volId);
      html.push(`
        <section class="vol-section" id="vol-sec-${volId}">
          <div class="vol-banner">
            <div class="vol-big-num" aria-hidden="true">${bigNum(volId)}</div>
            <div class="vol-banner-body">
              <div class="vol-banner-top">
                <h2 class="vol-banner-title">${esc(v.title)}</h2>
                <span class="vol-banner-meta">${esc(v.num)} · ${esc(v.span)} · ${esc(tr.volCountFmt(items.length))}</span>
              </div>
              ${showIntro ? `<div class="vol-intro">${renderParas(v.intro)}</div>` : ''}
            </div>
          </div>
          <div class="ledger-rows">
            ${items
              .map((w) => {
                const idxStr = String(w.numInVol).padStart(2, '0');
                const genreShort = (w.genre || '').split(/[（(]/)[0].trim();
                const isFav = state.favs.has(w.id);
                const isRead = state.reads.has(w.id);
                return `
                  <a class="ledger-row" href="#work/${w.id}">
                    <span class="row-idx">${idxStr}</span>
                    <span class="row-main">
                      <span class="row-title">${esc(w.title)}</span>
                      ${w.isAppendix ? `<span class="badge-appendix">${esc(tr.appendixBadge)}</span>` : ''}
                      ${isFav ? '<span class="row-fav" title="★">★</span>' : isRead ? '<span class="row-dot"></span>' : ''}
                    </span>
                    <span class="row-meta">
                      ${genreShort ? `<span class="row-genre">${esc(genreShort)}</span>` : ''}
                      <span>${esc(w.date.slice(2))}</span>
                    </span>
                  </a>
                `;
              })
              .join('')}
          </div>
        </section>
      `);
    }

    $('catalogContainer').innerHTML = html.join('');
  };

  const renderTimeline = (focusYear = null) => {
    const meta = getMeta();
    const works = getWorks();
    const tr = t();
    const sorted = [...works].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    const byYear = new Map();
    sorted.forEach((w) => {
      const y = (w.date || '').slice(0, 4) || '—';
      if (!byYear.has(y)) byYear.set(y, []);
      byYear.get(y).push(w);
    });

    const years = [...byYear.keys()];
    $('timelineYearNav').innerHTML = years
      .map(
        (y) =>
          `<button type="button" class="year-pill ${focusYear === y ? 'active' : ''}" data-year="${y}">${y}</button>`
      )
      .join('');

    $('timelineYearNav').querySelectorAll('.year-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = $(`tl-year-${btn.dataset.year}`);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    $('timelineContainer').innerHTML = years
      .map((y) => {
        const items = byYear.get(y);
        const tag = (tr.tlYearTags[y] || '').replace(/\n/g, '<br />');
        return `
          <section class="tl-year-group" id="tl-year-${y}">
            <div class="tl-year-side">
              <div class="tl-year-num">${y}</div>
              ${tag ? `<div class="tl-year-tag">${tag}</div>` : ''}
              <div class="tl-year-count">${esc(tr.tlYearCountFmt(items.length))}</div>
            </div>
            <div class="tl-rows">
              ${items
                .map((w) => {
                  const v = meta.volumes[w.vol - 1];
                  return `
                    <a class="tl-item" href="#work/${w.id}">
                      <span class="tl-date">${esc(w.date.slice(5))}</span>
                      <span class="tl-title">${esc(w.title)}${w.isAppendix ? ` <span class="badge-appendix">${esc(tr.appendixBadge)}</span>` : ''}</span>
                      <span class="tl-vol">${esc(v.num)}</span>
                    </a>
                  `;
                })
                .join('')}
            </div>
          </section>
        `;
      })
      .join('');

    if (focusYear) {
      setTimeout(() => {
        const el = $(`tl-year-${focusYear}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  };

  const setView = (viewName, navName) => {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    $(`view-${viewName}`).classList.add('active');
    document.querySelectorAll('.nav-link').forEach((a) => {
      a.classList.toggle('active', a.dataset.nav === navName);
    });
    updateProgress();
  };

  const showWork = (id) => {
    const works = getWorks();
    const idx = works.findIndex((w) => w.id === id);
    if (idx < 0) return showHome();
    const w = works[idx];
    const bw = BASE_WORKS.find((x) => x.id === id);
    const meta = getMeta();
    const v = meta.volumes[w.vol - 1];
    const tr = t();

    state.currentWorkId = w.id;
    state.currentDoc = null;
    state.reads.add(w.id);
    saveSet('rw_reads', state.reads);

    setView('reader', 'home');
    document.title = `${w.title} · ${tr.brandName}`;

    $('readerVolCrumb').textContent = `${v.num} · ${v.title}`;
    $('leafWatermark').textContent = bigNum(w.vol);
    $('leafMarginVol').textContent = v.num;
    $('leafMarginTitle').textContent = w.title;
    $('readerVolTag').textContent = `${v.num} · ${v.title}`;
    $('readerGenreTag').textContent = w.genre || tr.genreFallback;
    $('readerGenreTag').hidden = !w.genre;
    $('readerAppendixTag').hidden = !w.isAppendix;
    $('readerTitle').textContent = w.title;
    $('readerDateInfo').textContent = w.dateInfo || w.date;
    $('readerOrigNote').textContent = w.origNote ? `${tr.origNotePrefix}${w.origNote}` : '';
    $('readerIntro').innerHTML = w.intro ? renderParas(w.intro) : '';

    const origMaxLen = bw.body.reduce((m, l) => Math.max(m, l.length), 0);
    const origChars = bw.body.reduce((s, l) => s + l.length, 0);
    const isProse = /论|记|书|散文|表/.test(bw.genre || '') || origMaxLen > 46;
    const isShortPoem = !isProse && bw.body.length <= 14 && origMaxLen <= 22 && origChars <= 160;
    const bodyEl = $('readerBody');
    bodyEl.classList.toggle('is-prose', isProse);
    bodyEl.classList.toggle('is-short-poem', isShortPoem);
    bodyEl.innerHTML = w.body.map((l) => `<p>${esc(l)}</p>`).join('');
    $('workColophon').classList.toggle('is-centered', isShortPoem);

    // Populate Original Chinese reference box (for ja/en)
    const origRefBody = $('origRefBody');
    origRefBody.classList.toggle('is-poem', !isProse);
    origRefBody.innerHTML = (bw.body || []).map((l) => `<p>${esc(l)}</p>`).join('');

    $('readerTrans').innerHTML = renderGlossList(w.translation);
    $('transBlock').hidden = !w.translation;

    const appr = w.appreciation || {};
    $('readerApprOverview').innerHTML = renderParas(appr.overview);
    const labels = tr.apprLabels;
    const cards = [
      [labels[0], appr.spatiotemporal],
      [labels[1], appr.mood],
      [labels[2], appr.art],
    ]
      .filter(([, text]) => text && text.trim())
      .map(
        ([label, text]) => `
          <div class="appr-card">
            <div class="appr-card-label">${state.lang === 'en' ? esc(label) : `〔${esc(label)}〕`}</div>
            <div class="appr-card-text">${renderParas(text)}</div>
          </div>
        `
      )
      .join('');
    $('readerApprGrid').innerHTML = cards;
    $('apprBlock').hidden = !(appr.overview || cards);

    $('readerCollation').innerHTML = renderParas(w.collation);
    $('colBlock').hidden = !w.collation;

    const prev = idx > 0 ? works[idx - 1] : null;
    const next = idx < works.length - 1 ? works[idx + 1] : null;

    if (prev) {
      $('prevWorkLink').href = `#work/${prev.id}`;
      $('prevWorkTitle').textContent = prev.title;
      $('prevWorkLink').classList.remove('disabled');
    } else {
      $('prevWorkLink').href = '#';
      $('prevWorkTitle').textContent = tr.atFirst;
      $('prevWorkLink').classList.add('disabled');
    }

    if (next) {
      $('nextWorkLink').href = `#work/${next.id}`;
      $('nextWorkTitle').textContent = next.title;
      $('nextWorkLink').classList.remove('disabled');
    } else {
      $('nextWorkLink').href = '#';
      $('nextWorkTitle').textContent = tr.atLast;
      $('nextWorkLink').classList.add('disabled');
    }

    applyFavButton(w.id);
    applyMode();
    applyDir();
    applyOrigRef();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const showDoc = (docKey) => {
    const meta = getMeta();
    const tr = t();
    state.currentDoc = docKey;
    state.currentWorkId = null;
    setView('doc', docKey);

    const dc = tr.docs[docKey] || tr.docs.preface;
    const isAnnot = state.docVer === 'annot';
    const bodyMap = {
      preface: isAnnot ? meta.prefaceAnnot : meta.prefaceOrig,
      fanli: isAnnot ? meta.fanli : meta.editorialNotes,
      afterword: isAnnot ? meta.postscriptAnnot : meta.afterwordOrig,
    };

    const title = isAnnot ? dc.titleAnnot : dc.titleOrig;
    const subtitle = isAnnot ? dc.subAnnot : dc.subOrig;
    document.title = `${title} · ${tr.brandName}`;
    $('docCrumb').textContent = dc.crumb;
    $('docTitle').textContent = title;
    $('docSubtitle').textContent = subtitle;
    $('docBody').innerHTML = renderParas(bodyMap[docKey] || bodyMap.preface, { doc: true });
    $('docEditionSwitch').hidden = false;
    $('docEditionSwitch').querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.docVer === state.docVer);
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const showHome = (volId = null) => {
    state.currentWorkId = null;
    state.currentDoc = null;
    if (volId !== null) state.volFilter = volId;
    setView('home', 'home');
    document.title = t().siteTitle;
    renderVolTabs();
    renderCatalog();
  };

  // Word-aware line wrapper for English Canvas cards
  const wrapEnglishLines = (ctx, paragraphs, maxWidth, maxLines) => {
    const out = [];
    for (const para of paragraphs) {
      const words = para.trim().split(/\s+/).filter(Boolean);
      let cur = '';
      for (const word of words) {
        const test = cur ? `${cur} ${word}` : word;
        if (ctx.measureText(test).width > maxWidth && cur) {
          out.push(cur);
          cur = word;
          if (out.length >= maxLines) return out;
        } else {
          cur = test;
        }
      }
      if (cur) out.push(cur);
      if (out.length >= maxLines) return out;
    }
    return out;
  };

  const drawPoemCard = (w) => {
    const meta = getMeta();
    const tr = t();
    const canvas = $('poemCardCanvas');
    const ctx = canvas.getContext('2d');
    const W = 720;
    const H = 960;
    canvas.width = W;
    canvas.height = H;

    const isDark = state.theme === 'dark';
    const isSage = state.theme === 'sage';
    const bg = isDark ? '#171613' : isSage ? '#ebf0e8' : '#faf6ec';
    const border = isDark ? '#3a362e' : isSage ? '#b9c4b5' : '#d5ccb8';
    const ink = isDark ? '#e8e2d5' : '#1e1d19';
    const soft = isDark ? '#a8a090' : '#635c50';
    const pine = isDark ? '#8bb098' : '#2f4a3c';
    const red = isDark ? '#d9756a' : '#9b372e';

    const fontSerif =
      state.lang === 'en'
        ? '"EB Garamond", Georgia, serif'
        : state.lang === 'ja'
          ? '"Noto Serif JP", "Yu Mincho", serif'
          : state.lang === 'zh-Hant'
            ? '"Noto Serif TC", "PMingLiU", serif'
            : '"Noto Serif SC", "Songti SC", Georgia, serif';
    const fontTitle = state.lang === 'en' ? '"Cormorant Garamond", Georgia, serif' : fontSerif;
    const fontBody =
      state.lang === 'en'
        ? '"EB Garamond", Georgia, serif'
        : state.lang === 'ja'
          ? '"Noto Serif JP", "Yu Mincho", serif'
          : '"Kaiti SC", "STKaiti", "Kaiti TC", ' + fontSerif;

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, W - 72, H - 72);
    ctx.lineWidth = 1;
    ctx.strokeRect(46, 46, W - 92, H - 92);

    const v = meta.volumes[w.vol - 1];
    ctx.fillStyle = pine;
    ctx.font = `500 21px ${fontSerif}`;
    ctx.textAlign = 'center';
    ctx.fillText(`${v.num} · ${v.title}`, W / 2, 118);

    ctx.fillStyle = ink;
    const titleSize = state.lang === 'en' ? (w.title.length > 26 ? 34 : 40) : 44;
    ctx.font = `600 ${titleSize}px ${fontTitle}`;
    const titleStr =
      state.lang === 'en'
        ? w.title.length > 34 ? w.title.slice(0, 32) + '…' : w.title
        : w.title.length > 12 ? w.title.slice(0, 12) + '…' : w.title;
    ctx.fillText(titleStr, W / 2, 198);

    ctx.strokeStyle = border;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 70, 232);
    ctx.lineTo(W / 2 + 70, 232);
    ctx.stroke();

    ctx.fillStyle = ink;
    let wrapped = [];
    let lineHeight = 52;
    if (state.lang === 'en') {
      const isShort = w.body.length <= 10 && w.body.join(' ').length < 320;
      const fontSize = isShort ? 26 : 22;
      lineHeight = isShort ? 44 : 38;
      ctx.font = `italic 400 ${fontSize}px ${fontBody}`;
      wrapped = wrapEnglishLines(ctx, w.body, W - 150, 12);
    } else {
      const isShort = w.body.length <= 8 && w.body.every((l) => l.length <= 20);
      const fontSize = isShort ? 32 : 25;
      lineHeight = isShort ? 62 : 46;
      ctx.font = `400 ${fontSize}px ${fontBody}`;
      const maxChars = isShort ? 18 : 19;
      for (const para of w.body) {
        let p = para.trim();
        while (p.length > maxChars) {
          wrapped.push(p.slice(0, maxChars));
          p = p.slice(maxChars);
          if (wrapped.length >= 11) break;
        }
        if (wrapped.length >= 11) break;
        if (p) wrapped.push(p);
        if (wrapped.length >= 11) break;
      }
      if (w.body.join('').length > wrapped.join('').length && wrapped.length) {
        wrapped[wrapped.length - 1] = wrapped[wrapped.length - 1].slice(0, -1) + '……';
      }
    }

    const blockH = wrapped.length * lineHeight;
    const startY = Math.max(296, Math.round((H - 220 - 250 - blockH) / 2 + 275));
    wrapped.forEach((line, i) => ctx.fillText(line, W / 2, startY + i * lineHeight));

    ctx.strokeStyle = red;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(W / 2 - 28, H - 186, 56, 56);
    ctx.fillStyle = red;
    ctx.font = '700 21px "Noto Serif SC", "Noto Serif TC", serif';
    ctx.fillText(tr.sealText, W / 2, H - 150);

    ctx.fillStyle = soft;
    ctx.font = `400 19px ${fontSerif}`;
    ctx.fillText(w.dateInfo ? w.dateInfo.split('·')[0].trim() : w.date, W / 2, H - 98);
    ctx.font = '400 16px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(`${tr.cardFooterLeft} · ${tr.cardFooterRight}`, W / 2, H - 68);
  };

  // Router
  const handleRoute = () => {
    const hash = (location.hash || '#home').replace(/^#/, '');
    if (hash.startsWith('work/')) {
      const id = parseInt(hash.slice(5), 10);
      if (id >= 1 && id <= BASE_WORKS.length) return showWork(id);
    }
    if (hash.startsWith('vol/')) {
      const vid = parseInt(hash.slice(4), 10);
      if (vid >= 1 && vid <= BASE_META.volumes.length) {
        showHome(vid);
        setTimeout(() => $('tocSection').scrollIntoView({ behavior: 'smooth' }), 40);
        return;
      }
    }
    if (hash.startsWith('timeline')) {
      const yr = hash.includes('/') ? hash.split('/')[1] : null;
      setView('timeline', 'timeline');
      document.title = `${t().tlTitle} · ${t().brandName}`;
      renderTimeline(yr);
      if (!yr) window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    if (hash === 'preface' || hash === 'fanli' || hash === 'afterword') {
      return showDoc(hash);
    }
    showHome();
  };

  const bindEvents = () => {
    document.querySelectorAll('#langSwitch .lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchLanguage(btn.dataset.lang));
    });

    $('themeToggle').addEventListener('click', () => {
      const i = (THEMES.indexOf(state.theme) + 1) % THEMES.length;
      state.theme = THEMES[i];
      applyTheme();
      toast(t().themeLabels[state.theme]);
    });

    $('randomTopBtn').addEventListener('click', openRandomWork);
    $('randomHeroBtn').addEventListener('click', openRandomWork);
    $('randomReaderBtn').addEventListener('click', openRandomWork);
    $('slipRefreshBtn').addEventListener('click', () => {
      showRandomSlip(true);
      clearInterval(slipTimer);
      slipTimer = setInterval(() => {
        if ($('view-home').classList.contains('active') && !document.hidden) {
          showRandomSlip(true);
        }
      }, 8500);
    });

    document.querySelectorAll('.stage-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        location.hash = `#timeline/${btn.dataset.stageYear}`;
      });
    });

    $('searchToggle').addEventListener('click', () => {
      if (location.hash !== '#home' && !location.hash.startsWith('#vol/')) {
        location.hash = '#home';
      }
      setTimeout(() => {
        $('tocSection').scrollIntoView({ behavior: 'smooth' });
        $('searchInput').focus();
      }, 60);
    });

    $('searchInput').addEventListener('input', (e) => {
      state.query = e.target.value;
      renderCatalog();
    });

    $('searchClear').addEventListener('click', () => {
      state.query = '';
      $('searchInput').value = '';
      renderCatalog();
      $('searchInput').focus();
    });

    $('modeOrigBtn').addEventListener('click', () => {
      state.mode = 'orig';
      applyMode();
    });
    $('modeAnnotBtn').addEventListener('click', () => {
      state.mode = 'annot';
      applyMode();
    });

    $('dirToggle').addEventListener('click', () => {
      if (state.lang === 'en') return;
      state.vertical = !state.vertical;
      localStorage.setItem('rw_vertical', state.vertical ? '1' : '0');
      applyDir();
    });

    $('origRefToggle').addEventListener('click', () => {
      state.showOrigRef = !state.showOrigRef;
      applyOrigRef();
    });

    $('favToggle').addEventListener('click', () => {
      if (!state.currentWorkId) return;
      const tr = t();
      if (state.favs.has(state.currentWorkId)) {
        state.favs.delete(state.currentWorkId);
        toast(tr.toastFavRemoved);
      } else {
        state.favs.add(state.currentWorkId);
        toast(tr.toastFavAdded);
      }
      saveSet('rw_favs', state.favs);
      applyFavButton(state.currentWorkId);
    });

    $('cardOpenBtn').addEventListener('click', () => {
      if (!state.currentWorkId) return;
      const w = getWork(state.currentWorkId);
      if (!w) return;
      drawPoemCard(w);
      $('cardModal').hidden = false;
    });

    $('cardCloseBtn').addEventListener('click', () => {
      $('cardModal').hidden = true;
    });
    $('cardModal').addEventListener('click', (e) => {
      if (e.target === $('cardModal')) $('cardModal').hidden = true;
    });

    $('cardDownloadBtn').addEventListener('click', () => {
      const w = getWork(state.currentWorkId);
      if (!w) return;
      const a = document.createElement('a');
      a.download = `riverword-${state.lang}-${w.id}.png`;
      a.href = $('poemCardCanvas').toDataURL('image/png');
      a.click();
      toast(t().toastDownloaded);
    });

    $('cardCopyBtn').addEventListener('click', async () => {
      const w = getWork(state.currentWorkId);
      if (!w) return;
      const tr = t();
      const text =
        state.lang === 'en'
          ? `${w.title}\n${w.dateInfo || w.date}\n\n${w.body.join('\n')}\n\n— ${tr.cardFooterLeft} · ${tr.cardFooterRight}`
          : `《${w.title}》\n${w.dateInfo || w.date}\n\n${w.body.join('\n')}\n\n—— ${tr.cardFooterLeft} · ${tr.cardFooterRight}`;
      try {
        await navigator.clipboard.writeText(text);
        toast(tr.toastCopied);
      } catch {
        toast('Copy failed');
      }
    });

    $('fontDownBtn').addEventListener('click', () => {
      state.fontSize -= 1;
      applyFont();
    });
    $('fontUpBtn').addEventListener('click', () => {
      state.fontSize += 1;
      applyFont();
    });

    $('docEditionSwitch').querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.docVer = btn.dataset.docVer;
        if (state.currentDoc) showDoc(state.currentDoc);
      });
    });

    window.addEventListener('hashchange', handleRoute);
    window.addEventListener('scroll', updateProgress, { passive: true });

    window.addEventListener('keydown', (e) => {
      const inInput = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
      if (e.key === 'Escape' && !$('cardModal').hidden) {
        $('cardModal').hidden = true;
        return;
      }
      if (inInput) return;
      if (e.key === '/') {
        e.preventDefault();
        $('searchToggle').click();
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        openRandomWork();
        return;
      }
      if (state.currentWorkId) {
        if (e.key === 'ArrowLeft' && state.currentWorkId > 1) {
          location.hash = `#work/${state.currentWorkId - 1}`;
        } else if (e.key === 'ArrowRight' && state.currentWorkId < BASE_WORKS.length) {
          location.hash = `#work/${state.currentWorkId + 1}`;
        } else if (e.key === 'm' || e.key === 'M') {
          state.mode = state.mode === 'orig' ? 'annot' : 'orig';
          applyMode();
        } else if ((e.key === 'v' || e.key === 'V') && state.lang !== 'en') {
          state.vertical = !state.vertical;
          localStorage.setItem('rw_vertical', state.vertical ? '1' : '0');
          applyDir();
        } else if (e.key === 'Escape') {
          location.hash = '#home';
        }
      }
    });
  };

  // Boot: load initial locale pack before first render if non-zh-Hans
  const boot = async () => {
    try {
      await loadLocale(state.lang);
    } catch {
      state.lang = 'zh-Hans';
    }
    applyTheme();
    applyFont();
    applyI18nChrome();
    initHeroQuote();
    bindEvents();
    handleRoute();
  };

  boot();
})();
