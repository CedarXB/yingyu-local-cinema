import { PGSOverlay } from "./pgs-subtitles.js";
import { TextSubtitleWindows } from "./text-subtitles.js";
import qrcode from "./vendor/qrcode.mjs";
import {
  bufferedMediaTime,
  effectiveQuality,
  mediaQualityOptions,
  qualityPlaybackMode,
  qualityVideoMode,
  sourceBufferSettings,
} from "./playback-utils.js";
import {
  isIOSDevice,
  isMobileThirdPartyBrowser,
  isMobileUi,
  mobilePlayerMarkup,
  mobileShellMarkup,
  mobileVideoAttributes,
} from "./device-ui.js";

const LOADING_MARKUP =
  '<div class="spinner" role="status" aria-label="加载中"></div>';

const paths = {
  play: '<path d="m9 5 11 7-11 7V5Z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  library:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  tiles:
    '<rect x="3" y="3" width="4" height="4" rx="1"/><rect x="10" y="3" width="4" height="4" rx="1"/><rect x="17" y="3" width="4" height="4" rx="1"/><rect x="3" y="10" width="4" height="4" rx="1"/><rect x="10" y="10" width="4" height="4" rx="1"/><rect x="17" y="10" width="4" height="4" rx="1"/><rect x="3" y="17" width="4" height="4" rx="1"/><rect x="10" y="17" width="4" height="4" rx="1"/><rect x="17" y="17" width="4" height="4" rx="1"/>',
  folder:
    '<path d="M3 8V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  settings:
    '<path d="m9.5 3-.7 2.2-2 .9-2.1-.5-2.5 4.3 1.5 1.7v2.3l-1.5 1.7 2.5 4.3 2.2-.5 1.9 1 .7 2.1h5l.7-2.2 2-.9 2.1.5 2.5-4.3-1.5-1.7v-2.3l1.5-1.7-2.5-4.3-2.2.5-1.9-1-.7-2.1Z" transform="translate(0 -1) scale(1 .95)"/><circle cx="12" cy="12" r="3"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  phone:
    '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  shield:
    '<path d="m12 3 8 3v6c0 5-8 9-8 9S4 17 4 12V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 8h4m-4 8h4M17 8h4m-4 8h4"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  volume:
    '<path d="M11 4 6 8H3v8h3l5 4V4ZM15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14"/>',
  muted: '<path d="M11 4 6 8H3v8h3l5 4V4ZM16 9l6 6m-6 0 6-6"/>',
  next: '<path d="m5 5 10 7-10 7V5ZM19 5v14"/>',
  previous: '<path d="m19 5-10 7 10 7V5ZM5 5v14"/>',
  fullscreen: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  collapse: '<path d="M8 3v5H3m18 0h-5V3M3 16h5v5m8 0v-5h5"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  drive:
    '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 13h18M16 16h2M6 16h1"/>',
  link: '<path d="m10 8 3-3a4 4 0 0 1 6 6l-3 3M14 16l-3 3a4 4 0 0 1-6-6l3-3m1 5 6-6"/>',
};
const icon = (name, extra = "") =>
  `<svg class="icon ${extra}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.film}</svg>`;
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => [
  ...parent.querySelectorAll(selector),
];
const app = $("#app");
const overlay = $("#overlay-root");
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
const speedLabel = (speed) =>
  `${Number.isInteger(speed) ? speed.toFixed(1) : speed}×`;
let serverState,
  libraryData,
  view = "library",
  directory = "",
  query = "",
  layout = "grid",
  allMode = false,
  page = 1;
let loadSequence = 0,
  searchTimer,
  toastTimer,
  stateTimer,
  player,
  lastFocus,
  thumbnailObserver,
  shelfObserver;
const thumbnails = new Map();
let thumbnailJobs = [],
  thumbnailActive = 0,
  thumbnailEpoch = 0;

async function api(url, body, options = {}) {
  const response = await fetch(url, {
    ...options,
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      data.error?.message ||
        data.error ||
        data.message ||
        `请求失败 (${response.status})`,
    );
  }
  return data;
}
function toast(message) {
  clearTimeout(toastTimer);
  $("#toast").textContent = message;
  $("#toast").classList.add("visible");
  toastTimer = setTimeout(() => $("#toast").classList.remove("visible"), 3500);
}
function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) return "00:00";
  const s = Math.floor(value),
    h = Math.floor(s / 3600),
    m = Math.floor(s / 60) % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
function formatSize(bytes) {
  return bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}
function playerSeriesParts(item) {
  const parts = (item.directory || "").split("/").filter(Boolean);
  const seasonFolder = parts.at(-1) || "";
  const numericEpisode = /^\d{1,3}$/.test(item.title || "");
  const season = /第[一二三四五六七八九十百\d]+季/i.exec(seasonFolder)?.[0]
    || /season[ _-]*\d+/i.exec(seasonFolder)?.[0];
  const series = (parts.at(-2) || "")
    .replace(/\s*\d+\s*[-–—~]\s*\d+\s*季.*$/u, "")
    .trim();
  return { seasonFolder, numericEpisode, season, series };
}
function playerDirectoryLabel(item) {
  const { season, series } = playerSeriesParts(item);
  if (series && season) return `${series} · ${season}`;
  if (season) return season;
  return item.directory || "视频库";
}
function itemContextualTitle(item) {
  const base = item.displayTitle || item.title || item.name;
  const { numericEpisode, season, series } = playerSeriesParts(item);
  if (!numericEpisode || !season) return base;
  return `${series ? `${series} · ` : ""}${season} · ${base}`;
}
function playerTabTitle(item) {
  const { numericEpisode, season, series } = playerSeriesParts(item);
  const episodeTitle = item.displayTitle || item.title || item.name;
  if (!numericEpisode || !season) return `${episodeTitle} · 映屿`;
  return `${series ? `${series} · ` : ""}${season} · 第 ${Number(item.title)} 集 · 映屿`;
}
function brand(compact = false) {
  return `<a href="/" class="brand" aria-label="映屿首页"><span class="brand-logo">${icon("play")}</span><span class="brand-text"><span class="brand-name">映屿</span>${compact ? "" : '<span class="brand-sub">私人影院</span>'}</span></a>`;
}
function iconButton(name, label, action, extra = "") {
  return `<button type="button" class="icon-button ${extra}" aria-label="${esc(label)}" data-action="${action}">${icon(name)}</button>`;
}
function readLocation() {
  const params = new URLSearchParams(location.search);
  view = ["recent", "folders"].includes(params.get("view"))
    ? params.get("view")
    : "library";
  directory = params.get("directory") || "";
  query = params.get("q") || "";
  allMode = view === "library" && !directory && !query && params.get("all") === "1";
  layout = history.state?.layout || "grid";
  page = history.state?.page || 1;
}
function saveLocation(push = false) {
  const params = new URLSearchParams();
  if (view !== "library") params.set("view", view);
  if (directory) params.set("directory", directory);
  if (query) params.set("q", query);
  if (allMode && view === "library" && !directory && !query) params.set("all", "1");
  history[push ? "pushState" : "replaceState"](
    { layout, page, scroll: scrollY },
    "",
    `/${params.size ? `?${params}` : ""}`,
  );
}
function syncUiMode() {
  const mobile = isMobileUi();
  document.documentElement.classList.toggle("mobile-ui", mobile);
  return mobile;
}
async function boot() {
  syncUiMode();
  try {
    serverState = await api("/api/state");
    if (location.pathname === "/watch") {
      await renderPlayer(new URLSearchParams(location.search).get("id"));
    } else {
      readLocation();
      renderShell();
      await loadLibrary(false);
      window.scrollTo(0, history.state?.scroll || 0);
    }
    clearInterval(stateTimer);
    stateTimer = setInterval(async () => {
      try {
        const old = serverState?.scan;
        serverState = await api("/api/state");
        if (
          !player &&
          ((old?.scanning && !serverState.scan?.scanning) ||
            old?.count !== serverState.scan?.count)
        )
          await loadLibrary(false);
        updateStatus();
      } catch {
        const el = $("#service-state");
        if (el) el.textContent = "连接中断 · 请检查服务";
      }
    }, 10000);
  } catch (error) {
    app.innerHTML = `<main class="main" style="padding-top:70px">${brand()}<div class="empty-state" style="margin-top:40px">${icon("link")}<h3>暂时无法连接影院</h3><p>${esc(error.message)}</p><button class="button primary" data-action="retry-connection">重新连接</button></div></main>`;
  }
}
function renderShell() {
  document.documentElement.classList.remove("has-pseudo-fullscreen");
  document.body.classList.remove("has-pseudo-fullscreen");
  const mobile = syncUiMode();
  app.innerHTML = mobile
    ? mobileShellMarkup({
        view,
        query,
        brandHtml: brand(true),
        iconFn: icon,
        iconButtonFn: iconButton,
        esc,
      })
    : `<div class="shell"><aside class="sidebar" aria-label="主导航">${brand()}<nav class="sidebar-nav">
    <button class="nav-item ${view === "library" ? "active" : ""}" data-view="library">${icon("library")}<span>影片库</span><span class="count" id="nav-count"></span></button>
    <button class="nav-item ${view === "recent" ? "active" : ""}" data-view="recent">${icon("clock")}<span>最近观看</span></button>
    <button class="nav-item ${view === "folders" ? "active" : ""}" data-view="folders">${icon("folder")}<span>文件夹</span></button></nav>
    <div class="sidebar-bottom"><button class="nav-item" data-action="share">${icon("phone")}<span>手机访问</span></button><button class="nav-item" data-action="settings">${icon("settings")}<span>影院设置</span></button></div></aside>
    <header class="topbar">${iconButton("menu", "打开导航", "menu", "mobile-menu")}<div class="topbar-context" id="topbar-context">${brand(true)}</div><label class="search">${icon("search")}<input id="search" type="search" placeholder="搜索影片、剧集或年份…" value="${esc(query)}" aria-label="搜索全部视频"><kbd>/</kbd></label><div class="topbar-actions topbar-mobile-actions">${iconButton("share", "手机访问", "share")}${iconButton("settings", "影院设置", "settings")}</div></header>
    <main class="main" id="library-main"><div class="loading-skeleton" style="height:240px"></div></main></div>`;
  $("#search").addEventListener("input", (event) => {
    clearTimeout(searchTimer);
    query = event.target.value.trim();
    page = 1;
    searchTimer = setTimeout(() => {
      saveLocation();
      loadLibrary();
    }, 250);
  });
  $$("[data-view]").forEach((button) =>
    button.addEventListener("click", () => {
      saveLocation();
      view = button.dataset.view;
      query = "";
      directory = "";
      allMode = false;
      page = 1;
      saveLocation(true);
      renderShell();
      loadLibrary();
    }),
  );
  updateStatus();
}
function updateStatus() {
  if (!serverState?.scan) return;
  const scan = serverState.scan;
  if ($("#nav-count")) $("#nav-count").textContent = scan.count || "";
}
function buildBannerSlides(mode, shelves, items, lastPlayed) {
  if (mode === "last_played") {
    if (!lastPlayed) return [];
    const artUrl = lastPlayed.bannerUrl || lastPlayed.posterUrl;
    if (!artUrl) return [];
    const p = lastPlayed.progress;
    const pct = p?.duration > 0 && p.position > 0
      ? Math.max(1, Math.min(99, Math.floor((p.position / p.duration) * 100)))
      : null;
    return [{
      key: `last:${lastPlayed.id}`,
      badge: pct ? `上次播放 · ${pct}%` : "上次播放",
      title: itemContextualTitle(lastPlayed),
      meta: [lastPlayed.year, formatSize(lastPlayed.size)].filter(Boolean).join(" · "),
      artUrl,
      posterUrl: lastPlayed.posterUrl || artUrl,
      isPosterFallback: !lastPlayed.bannerUrl,
      href: `/watch?id=${encodeURIComponent(lastPlayed.id)}`,
      cta: pct ? "继续播放" : "重新播放",
      actionIcon: "play",
    }];
  }
  if (mode !== "spotlight") return [];
  const slides = [];
  const seen = new Set();
  const seenDirs = new Set();
  const pushSlide = (slide, dirPath = null) => {
    if (!slide?.artUrl || seen.has(slide.key) || (dirPath && seenDirs.has(dirPath)) || slides.length >= 5) return;
    seen.add(slide.key);
    if (dirPath) seenDirs.add(dirPath);
    slides.push(slide);
  };
  const allItems = [
    ...items,
    ...shelves.flatMap((shelf) => shelf.entries.map((entry) => entry.item).filter(Boolean)),
  ];
  const resuming = allItems.find((item) => {
    const p = item.progress;
    return p?.duration > 0 && p.position > 0 && (p.position / p.duration) * 100 <= 98 && (item.bannerUrl || item.posterUrl);
  });
  if (resuming) {
    const pct = Math.max(1, Math.min(99, Math.floor((resuming.progress.position / resuming.progress.duration) * 100)));
    const resumingTopDir = (resuming.directory || "").split("/")[0] || null;
    pushSlide({
      key: `item:${resuming.id}`,
      badge: `继续观看 · ${pct}%`,
      title: itemContextualTitle(resuming),
      meta: [resuming.year, formatSize(resuming.size)].filter(Boolean).join(" · "),
      artUrl: resuming.bannerUrl || resuming.posterUrl,
      posterUrl: resuming.posterUrl || resuming.bannerUrl,
      isPosterFallback: !resuming.bannerUrl,
      href: `/watch?id=${encodeURIComponent(resuming.id)}`,
      cta: "继续播放",
      actionIcon: "play",
    }, resumingTopDir);
  }
  for (const shelf of shelves) {
    const firstArtItem = shelf.entries.map((e) => e.item || e.folder).find((e) => e?.bannerUrl || e?.posterUrl);
    if (!firstArtItem) continue;
    const label = shelf.kind === "show"
      ? `剧集 · ${shelf.seasons} 季 ${shelf.count} 集`
      : `系列 · ${shelf.totalEntries} 部`;
    const artUrl = firstArtItem.bannerUrl || firstArtItem.posterUrl;
    pushSlide({
      key: `dir:${shelf.path}`,
      badge: label,
      title: shelfTitle(shelf),
      meta: shelf.year ? `${shelf.year} · ${shelf.count} 个视频` : `${shelf.count} 个视频`,
      artUrl,
      posterUrl: firstArtItem.posterUrl || artUrl,
      isPosterFallback: !firstArtItem.bannerUrl,
      directory: shelf.path,
      cta: "浏览系列",
      actionIcon: "library",
    }, shelf.path);
  }
  for (const item of allItems) {
    const artUrl = item.bannerUrl || item.posterUrl;
    if (!artUrl) continue;
    pushSlide({
      key: `item:${item.id}`,
      badge: item.year ? `精选 · ${item.year}` : "精选影片",
      title: item.displayTitle || item.title || item.name,
      meta: [item.year, formatSize(item.size)].filter(Boolean).join(" · "),
      artUrl,
      posterUrl: item.posterUrl || artUrl,
      isPosterFallback: !item.bannerUrl,
      href: `/watch?id=${encodeURIComponent(item.id)}`,
      cta: "立即播放",
      actionIcon: "play",
    });
  }
  return slides;
}
function linkTabAttributes() {
  return isMobileUi() ? "" : ' target="_blank" rel="noopener"';
}
function renderSpotlight(slides, mode) {
  if (!slides.length) return "";
  const first = slides[0];
  const actionMarkup = first.href
    ? `<a class="button primary" href="${esc(first.href)}"${linkTabAttributes()}>${icon(first.actionIcon)}${esc(first.cta)}</a>`
    : `<button type="button" class="button primary" data-directory="${esc(first.directory)}">${icon(first.actionIcon)}${esc(first.cta)}</button>`;
  const controlsMarkup = slides.length > 1
    ? `<div class="spotlight-nav"><div class="spotlight-dots" role="tablist" aria-label="精选推荐">${slides.map((s, idx) => `<button type="button" class="spotlight-dot${idx === 0 ? " active" : ""}" data-slide="${idx}" aria-label="${esc(s.title)}" aria-selected="${idx === 0}"></button>`).join("")}</div><div class="spotlight-arrows"><button type="button" data-slide-step="-1" aria-label="上一部推荐">${icon("chevron")}</button><button type="button" data-slide-step="1" aria-label="下一部推荐">${icon("chevron")}</button></div></div>`
    : "";
  const ariaLabel = mode === "last_played" ? "上次播放" : "精选推荐";
  return `<section class="spotlight${first.isPosterFallback ? " is-poster-fallback" : ""}" aria-label="${ariaLabel}"><img class="spotlight-hero-img" src="${esc(first.artUrl)}" alt="" decoding="async"><div class="spotlight-inner"><div class="spotlight-copy"><span class="spotlight-badge">${esc(first.badge)}</span><h2 class="spotlight-title">${esc(first.title)}</h2><p class="spotlight-meta">${esc(first.meta)}</p><div class="spotlight-actions">${actionMarkup}${controlsMarkup}</div></div>${first.isPosterFallback ? `<div class="spotlight-art"><img src="${esc(first.posterUrl)}" alt="${esc(first.title)}" decoding="async"></div>` : ""}</div></section>`;
}
let spotlightTimer = null;
function wireSpotlight(slides) {
  clearInterval(spotlightTimer);
  const root = $(".spotlight");
  if (!root || slides.length <= 1) return;
  let currentIndex = 0;
  const showSlide = (nextIndex) => {
    currentIndex = (nextIndex + slides.length) % slides.length;
    const slide = slides[currentIndex];
    root.classList.toggle("is-poster-fallback", Boolean(slide.isPosterFallback));
    const heroImg = $(".spotlight-hero-img", root);
    if (heroImg) heroImg.src = slide.artUrl;
    $(".spotlight-badge", root).textContent = slide.badge;
    $(".spotlight-title", root).textContent = slide.title;
    $(".spotlight-meta", root).textContent = slide.meta;
    let artBox = $(".spotlight-art", root);
    if (slide.isPosterFallback) {
      if (!artBox) {
        artBox = document.createElement("div");
        artBox.className = "spotlight-art";
        artBox.innerHTML = `<img alt="">`;
        $(".spotlight-inner", root).append(artBox);
      }
      const img = $("img", artBox);
      img.src = slide.posterUrl;
      img.alt = slide.title;
    } else if (artBox) {
      artBox.remove();
    }
    const actions = $(".spotlight-actions", root);
    const oldTrigger = actions.firstElementChild;
    const nextTrigger = document.createElement(slide.href ? "a" : "button");
    nextTrigger.className = "button primary";
    if (slide.href) {
      nextTrigger.href = slide.href;
      if (!isMobileUi()) {
        nextTrigger.target = "_blank";
        nextTrigger.rel = "noopener";
      }
    } else {
      nextTrigger.type = "button";
      nextTrigger.dataset.directory = slide.directory;
      nextTrigger.addEventListener("click", () => {
        saveLocation();
        directory = slide.directory;
        query = "";
        allMode = false;
        page = 1;
        if ($("#search")) $("#search").value = "";
        saveLocation(true);
        loadLibrary();
      });
    }
    nextTrigger.innerHTML = `${icon(slide.actionIcon)}${esc(slide.cta)}`;
    oldTrigger.replaceWith(nextTrigger);
    $$(".spotlight-dot", root).forEach((dot, idx) => {
      const active = idx === currentIndex;
      dot.classList.toggle("active", active);
      dot.setAttribute("aria-selected", String(active));
    });
  };
  $$("[data-slide]", root).forEach((dot) =>
    dot.addEventListener("click", () => showSlide(Number(dot.dataset.slide))),
  );
  $$("[data-slide-step]", root).forEach((btn) =>
    btn.addEventListener("click", () => showSlide(currentIndex + Number(btn.dataset.slideStep))),
  );
  spotlightTimer = setInterval(() => {
    if (!root.isConnected) {
      clearInterval(spotlightTimer);
      return;
    }
    if (!root.matches(":hover, :focus-within")) showSlide(currentIndex + 1);
  }, 7500);
}
async function loadLibrary(scroll = true, append = false) {
  const sequence = ++loadSequence;
  if (scroll) window.scrollTo({ top: 0, behavior: "instant" });
  try {
    const flatAll = view === "library" && !query && !directory && allMode;
    const params = new URLSearchParams({
      directory: view === "library" && query ? "" : directory,
      q: query,
      pageSize: "60",
      ...(view === "recent" ? { recent: "true" } : {}),
      ...(flatAll ? { recursive: "true", sort: "year-desc" } : {}),
      ...(view === "library" && !query && !allMode ? { grouped: "true" } : {}),
      ...(view === "library" && !query && !directory && !allMode ? { shelves: "true" } : {}),
    });
    const key = params.toString();
    const canAppend =
      append &&
      libraryData?._key === key &&
      libraryData.items.length === (page - 1) * 60;
    const results = canAppend ? [libraryData] : [];
    for (let n = canAppend ? page : 1; n <= page; n++) {
      if (sequence !== loadSequence) return;
      params.set("page", String(n));
      results.push(await api(`/api/library?${params}`));
    }
    const data = {
      ...results[0],
      _key: key,
      total: results.at(-1).total,
      items: results.flatMap((result) => result.items),
    };
    if (sequence !== loadSequence) return;
    libraryData = data;
    renderLibrary();
  } catch (error) {
    if (sequence !== loadSequence) return;
    $("#library-main").innerHTML =
      `<div class="empty-state">${icon("folder")}<h3>资源暂时无法读取</h3><p>${esc(error.message)}</p><button class="button primary" data-action="settings">检查资源目录</button></div>`;
  }
}
function renderLibrary() {
  const configured = Boolean(serverState.settings.mediaRoot);
  const flatAll = view === "library" && !query && !directory && allMode;
  const grouped = view === "library" && !query && !flatAll;
  const home = grouped && !directory;
  const items = libraryData.items || [];
  const dirs = query || view === "recent" || flatAll ? [] : libraryData.directories || [];
  const shelves = home ? [...(libraryData.shelves || [])].sort((a,b) => Number(b.kind === "show") - Number(a.kind === "show")) : [];
  const current = libraryData.current;
  const kind = current?.kind;
  const heading = query
    ? `“${query}” 的搜索结果`
    : view === "recent"
      ? "最近观看"
      : flatAll
        ? "全部视频"
        : current?.displayTitle || directory.split("/").pop() || (view === "folders" ? "我的文件夹" : "我的影片库");
  const count = home ? libraryData.totalInLibrary : grouped ? current?.count : libraryData.total;
  const countText = !configured
    ? ""
    : flatAll
      ? `${count ?? 0} 个视频 · 按年份倒序`
      : view === "folders" && !query
        ? directory
          ? `${dirs.length ? `${dirs.length} 个子文件夹 · ` : ""}${current?.count ?? libraryData.total ?? 0} 个视频`
          : `${dirs.length ? `${dirs.length} 个文件夹 · ` : ""}${libraryData.totalInLibrary ?? libraryData.total ?? 0} 个视频`
        : `${count ?? 0} 个视频文件`;
  const gridClass = layout === "list" ? "list-view" : "";
  const rawCrumbs = libraryData.breadcrumbs || [];
  const crumbs = rawCrumbs.map((b, i) =>
    i === 0 && view === "folders" ? { ...b, name: "全部文件夹" } : b
  );
  const parentDir = crumbs.length > 1 ? crumbs.at(-2).path : null;
  const breadcrumbs = directory && !(view === "library" && query)
    ? `<nav class="breadcrumbs" aria-label="目录位置">${parentDir !== null ? `<button type="button" class="folder-back" data-directory="${esc(parentDir)}">${icon("chevron")}返回上级</button>` : ""}${crumbs.map((b,i) =>
        i === crumbs.length - 1
          ? `${i ? icon("chevron") : ""}<span aria-current="page">${esc(b.name)}</span>`
          : `${i ? icon("chevron") : ""}<button type="button" data-directory="${esc(b.path)}">${esc(b.name)}</button>`
      ).join("")}</nav>`
    : "";
  const showAllToggle = configured && view === "library" && !query && !directory;
  const allSegmentButton = showAllToggle
    ? `<button type="button" class="${flatAll ? "active" : ""}" data-action="toggle-all" aria-label="所有视频（按年份倒序）" aria-pressed="${flatAll}" title="所有视频（按年份倒序）">${icon("tiles")}</button>`
    : "";
  const segmentedControl = `<div class="segmented" aria-label="显示方式"><button type="button" class="${!flatAll && layout === "grid" ? "active" : ""}" data-layout="grid" aria-label="网格视图" title="网格视图">${icon("library")}</button><button type="button" class="${!flatAll && layout === "list" ? "active" : ""}" data-layout="list" aria-label="列表视图" title="列表视图">${icon("list")}</button>${allSegmentButton}</div>`;
  const headingActions = configured && (items.length || dirs.length || shelves.length || !home)
    ? `<div class="heading-actions">${segmentedControl}</div>`
    : configured && showAllToggle ? `<div class="heading-actions">${segmentedControl}</div>` : "";
  const loadMore = items.length < libraryData.total
    ? '<button class="button secondary load-more" data-action="more">加载更多视频</button>' : "";
  const empty = `<div class="empty-state">${icon(view === "recent" ? "clock" : "film")}<h3>${query ? "未找到匹配的视频" : view === "recent" ? "还没有观看记录" : serverState.scan?.scanning ? "正在扫描视频" : "这里还没有视频"}</h3><p>${query ? "可以用片名、年份或原文件名搜索。" : view === "recent" ? "开启缓存后，观看进度会记录在这里。" : "添加视频目录后即可浏览本地收藏。"}</p>${!configured ? '<button class="button primary" data-action="settings">添加视频目录</button>' : ""}</div>`;
  const films = items.map((item, i) => mediaCard(item, i, i < 12, flatAll)).join("");
  let content;
  if (home && (dirs.length || items.length)) {
    const rows = shelves.length ? shelves.map((shelf,i) => libraryShelf(shelf,i,gridClass)).join("") :
      dirs.length ? `<section class="library-shelf" aria-labelledby="series-heading"><h3 id="series-heading">系列与剧集 <small>${dirs.length}</small></h3><div class="media-grid series-grid ${gridClass}">${dirs.map((dir, i) => collectionCard(dir, i, i < 12)).join("")}</div></section>` : "";
    const singles = items.length ? `<section class="library-shelf" id="single-films" aria-labelledby="films-heading" tabindex="-1"><h3 id="films-heading">单片与散片 <small>${libraryData.total}</small></h3><div class="media-grid film-shelf ${gridClass}">${films}</div>${loadMore}</section>` : "";
    content = `${rows}${singles}`;
  } else if (grouped && (dirs.length || items.length)) {
    const label = kind === "show" ? "按季浏览" : kind === "season" ? "本季剧集" : kind === "versions" ? "选择视频版本" : "系列内的影片";
    const groups = dirs.map((dir, i) => collectionCard(dir, i, i < 12)).join("");
    content = `<section class="library-shelf" aria-label="${label}"><h3>${label}</h3><div class="media-grid ${kind === "show" ? "series-grid" : kind === "collection" ? "film-shelf" : ""} ${gridClass}">${films}${groups}</div>${loadMore}</section>`;
  } else {
    const folderSection = dirs.length
      ? `<section class="library-shelf" aria-label="文件夹列表">${items.length ? `<h3>文件夹 <small>${dirs.length}</small></h3>` : ""}<div class="folder-grid ${gridClass}">${dirs.map(folderCard).join("")}</div></section>`
      : "";
    const mediaSection = items.length
      ? `${dirs.length ? `<section class="library-shelf" aria-label="当前目录视频"><h3>当前目录视频 <small>${libraryData.total}</small></h3>` : ""}<div class="media-grid ${flatAll ? "film-shelf " : ""}${gridClass}">${films}</div>${loadMore}${dirs.length ? "</section>" : ""}`
      : dirs.length
        ? ""
        : empty;
    content = `${folderSection}${mediaSection}`;
  }
  const bannerMode = serverState.settings.homeBannerMode || "none";
  const bannerSlides = (home || flatAll) && configured ? buildBannerSlides(bannerMode, shelves, items, libraryData.lastPlayed) : [];
  const hero = !configured && home
    ? `<section class="hero"><div class="hero-image"></div><div class="hero-content"><div class="eyebrow"><i></i>映屿 · 私人影院</div><h1>你的本地影片库</h1><p>添加视频目录，按系列、季度和单片浏览。</p><div class="hero-actions"><button class="button primary" data-action="settings">${icon("folder")}添加视频目录</button></div></div></section>`
    : renderSpotlight(bannerSlides, bannerMode);
  $("#library-main").innerHTML =
    `${hero}${serverState.scan?.error ? `<div class="error-banner" style="margin-top:20px">${icon("folder")}${esc(serverState.scan.error)}</div>` : ""}${breadcrumbs}<section id="collection"><div class="section-heading library-heading"><div><h2>${esc(heading)}<small>${esc(countText)}</small></h2></div>${headingActions}</div>${configured || !home ? content : ""}</section>`;
  wireSpotlight(bannerSlides);
  $$("[data-action='toggle-all']").forEach((button) =>
    button.addEventListener("click", () => {
      allMode = !allMode;
      if (allMode) layout = "grid";
      page = 1;
      saveLocation(true);
      loadLibrary();
    }),
  );
  $$("[data-directory]").forEach((button) =>
    button.addEventListener("click", () => {
      saveLocation();
      directory = button.dataset.directory;
      query = "";
      allMode = false;
      page = 1;
      if ($("#search")) $("#search").value = "";
      saveLocation(true);
      loadLibrary();
    }),
  );
  $$("[data-layout]").forEach((button) =>
    button.addEventListener("click", () => {
      const wasAll = allMode;
      allMode = false;
      layout = button.dataset.layout;
      if (wasAll) {
        page = 1;
        saveLocation(true);
        loadLibrary();
      } else {
        saveLocation();
        renderLibrary();
      }
    }),
  );
  $$('a[target="_blank"]').forEach((link) =>
    link.addEventListener("click", () => saveLocation()),
  );
  wireShelfScrolling();
  observePosters([...items, ...shelves.flatMap(shelf => shelf.entries.flatMap(entry => entry.item ? [entry.item] : []))]);
}
function shelfTitle(shelf) {
  return shelf.related ? "陷落影片" : shelf.displayTitle || shelf.name;
}
function libraryShelf(shelf, index, gridClass) {
  const id = `library-shelf-${index}`;
  const title = shelfTitle(shelf);
  const count = shelf.kind === "show" ? `${shelf.seasons} 季 · ${shelf.count} 集` : `${shelf.totalEntries} 部`;
  const hasArtwork = shelf.entries.some(entry => entry.item?.posterUrl);
  const cards = shelf.entries.map((entry,i) => {
    const eager = index < 2 && i < 6;
    return entry.item ? mediaCard(entry.item, i, eager) : collectionCard(entry.folder, i, eager);
  }).join("");
  const all = shelf.related
    ? shelf.totalEntries > shelf.entries.length ? '<a class="shelf-all" href="/?q=%E9%99%B7%E8%90%BD">查看全部</a>' : ""
    : `<button type="button" class="shelf-all" data-directory="${esc(shelf.path)}" aria-label="查看${esc(title)}全部">查看全部 ${icon("chevron")}</button>`;
  const arrows = gridClass ? "" : `<div class="shelf-arrows" hidden><button type="button" aria-label="向左浏览${esc(title)}">${icon("chevron")}</button><button type="button" aria-label="向右浏览${esc(title)}">${icon("chevron")}</button></div>`;
  return `<section class="library-shelf library-row" id="${id}" aria-labelledby="${id}-title" tabindex="-1"><div class="shelf-heading"><h3 id="${id}-title">${esc(title)} <small>${count}</small></h3><div class="shelf-actions">${all}${arrows}</div></div><div class="media-grid shelf-track ${hasArtwork ? "shelf-with-art" : ""} ${gridClass}">${cards}</div></section>`;
}
function wireShelfScrolling() {
  shelfObserver?.disconnect();
  const rows = $$(".library-row");
  if (!rows.length) return;
  const updates = new Map();
  shelfObserver = new ResizeObserver(entries => entries.forEach(({target}) => updates.get(target)?.()));
  for (const shelf of rows) {
    const track = $(".shelf-track",shelf), arrows = $(".shelf-arrows",shelf);
    if (!arrows) continue;
    const [previous,next] = $$("button",arrows);
    const update = () => {
      const remaining = track.scrollWidth - track.clientWidth;
      arrows.hidden = remaining <= 1;
      previous.disabled = track.scrollLeft <= 1;
      next.disabled = track.scrollLeft >= remaining - 1;
    };
    previous.onclick = () => track.scrollBy({left:-track.clientWidth,behavior:"smooth"});
    next.onclick = () => track.scrollBy({left:track.clientWidth,behavior:"smooth"});
    track.addEventListener("scroll",update,{passive:true});
    updates.set(track,update);
    shelfObserver.observe(track);
    update();
  }
}
const coverPalette = ["#2b6478,#1b2c46", "#5e3d6e,#252242", "#26665b,#19333a", "#695530,#2a2a38", "#3d4f82,#202647"];
function folderCard(dir) {
  const countLabel = dir.count ? `${dir.count} 个视频` : "空文件夹";
  return `<button type="button" class="folder-card" data-directory="${esc(dir.path)}" aria-label="${esc(`打开文件夹 ${dir.name}，${countLabel}`)}" title="${esc(dir.name)}"><span class="folder-card-icon">${icon("folder")}</span><span class="folder-card-body"><strong>${esc(dir.name)}</strong><span>${countLabel}</span></span><span class="folder-card-arrow">${icon("chevron")}</span></button>`;
}
function posterImageMarkup(src, eager = false) {
  return `<img src="${esc(src)}" alt="" loading="${eager ? "eager" : "lazy"}"${eager ? ' fetchpriority="high"' : ""} decoding="async">`;
}
function collectionCard(dir, index, eager = false) {
  const title = dir.displayTitle || dir.name;
  const watchedCount = Number(dir.watchedCount) || 0;
  const watchedAll = dir.count > 0 && watchedCount >= dir.count;
  const partialSeason = dir.kind === "season" && watchedCount > 0 && !watchedAll;
  const labels = {
    show: ["剧集", `${dir.seasons} 季 · ${dir.count} 集`],
    season: ["剧季", `${dir.count} 集${partialSeason ? ` · 已看 ${watchedCount} 集` : ""}`],
    versions: ["多版本", `${dir.count} 个视频版本`],
    collection: ["系列", `${dir.count} 个视频`],
  };
  const [type, count] = labels[dir.kind] || labels.collection;
  const statusBadge = watchedAll ? '<span class="collection-watched">已看完</span>' : "";
  return `<button type="button" class="media-card collection-card${dir.posterUrl ? " has-cover" : ""}${watchedAll ? " is-watched" : ""}" data-directory="${esc(dir.path)}" aria-label="${esc(`打开${title}，${count}${watchedAll ? "，已看完" : ""}`)}" title="${esc(dir.name)}" style="--card-colors:${coverPalette[index % coverPalette.length]}">${dir.posterUrl ? posterImageMarkup(dir.posterUrl, eager) : `<span class="collection-icon">${icon(dir.kind === "versions" ? "copy" : "film")}</span>`}<div class="collection-badges"><span class="collection-type">${type}</span>${statusBadge}</div><span class="collection-info"><strong>${esc(title)}</strong><span>${count}</span></span><span class="collection-arrow">${icon("chevron")}</span></button>`;
}
function mediaCard(item, index, eager = false, showSeriesContext = false) {
  const rawTitle = (view === "folders" ? item.title : item.displayTitle) || item.title || item.name;
  const title = showSeriesContext ? itemContextualTitle(item) : rawTitle;
  const details = [item.year, formatSize(item.size)].filter(Boolean).join(" · ");
  const progress = item.progress?.duration
    ? Math.min(100, (item.progress.position / item.progress.duration) * 100) : 0;
  const cached = thumbnails.get(item.id);
  const poster = item.posterUrl || cached?.url;
  const duration = cached?.duration || item.progress?.duration;
  const unsupported = item.extension === "rmvb";
  const episodeMatch = libraryData?.current?.kind === "season" && /^第\s*(\d+)\s*集$/.exec(item.displayTitle || "");
  const episodeOverlay = episodeMatch
    ? `<div class="episode-badge-overlay" aria-hidden="true"><span class="episode-badge-num">${Number(episodeMatch[1])}</span><span class="episode-badge-text">第 ${Number(episodeMatch[1])} 集</span></div>`
    : "";
  const classes = `media-card${item.posterUrl ? " artwork-card" : ""}${unsupported ? " unavailable-card" : ""}${episodeOverlay ? " episode-card" : ""}`;
  const content = `<div class="poster" style="--poster-bg:linear-gradient(140deg,${coverPalette[index % coverPalette.length]})"><span class="poster-monogram">${icon("film")}</span>${poster ? posterImageMarkup(poster, eager) : ""}${episodeOverlay}${unsupported ? '<span class="format-badge">原画不支持</span>' : `<span class="card-play">${icon("play")}</span>`}<span class="duration-badge">${duration ? formatTime(duration) : ""}</span>${progress ? `<span class="card-progress" style="width:${progress}%"></span>` : ""}</div><h3>${esc(title)}</h3><div class="card-meta"><span>${esc(details)}</span>${progress ? `<span>${progress > 98 ? "已看完" : `已观看 ${Math.floor(progress)}%`}</span>` : ""}</div>`;
  const filename = `title="${esc(item.name)}"`;
  const tabAttrs = linkTabAttributes();
  const tabSuffix = tabAttrs ? "（新标签页）" : "";
  if (unsupported)
    return `<a class="${classes}" href="/watch?id=${encodeURIComponent(item.id)}"${tabAttrs} aria-label="查看 ${esc(title)} 的播放选项${tabSuffix}" ${filename}>${content}<p class="unavailable-note">打开播放选项</p></a>`;
  const capture = !poster && ["mp4", "m4v", "webm"].includes(item.extension);
  return `<a class="${classes}" href="/watch?id=${encodeURIComponent(item.id)}"${tabAttrs} ${capture ? `data-media-id="${esc(item.id)}"` : ""} aria-label="播放 ${esc(title)}${tabSuffix}" ${filename}>${content}</a>`;
}
function observePosters(items) {
  thumbnailObserver?.disconnect();
  thumbnailJobs = [];
  thumbnailEpoch++;
  if (!("IntersectionObserver" in window)) return;
  const byId = new Map(items.map((item) => [item.id, item]));
  thumbnailObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.isIntersecting) {
          thumbnailObserver.unobserve(entry.target);
          const id = entry.target.dataset.mediaId;
          if (!thumbnails.has(id))
            thumbnailJobs.push({
              item: byId.get(id),
              element: entry.target,
              epoch: thumbnailEpoch,
            });
        }
      runThumbnailJobs();
    },
    { rootMargin: "100px" },
  );
  $$("[data-media-id]").forEach((card) => thumbnailObserver.observe(card));
}
function runThumbnailJobs() {
  while (thumbnailActive < 2 && thumbnailJobs.length) {
    const job = thumbnailJobs.shift();
    if (job.epoch !== thumbnailEpoch || !job.item) continue;
    thumbnailActive++;
    capturePoster(job.item)
      .then((data) => {
        if (!data || !job.element.isConnected || job.epoch !== thumbnailEpoch)
          return;
        if (serverState.settings.cacheEnabled) {
          if (thumbnails.size >= 120)
            thumbnails.delete(thumbnails.keys().next().value);
          thumbnails.set(job.item.id, data);
        }
        if (data.url) {
          const img = document.createElement("img");
          img.src = data.url;
          img.alt = "";
          $(".poster", job.element).prepend(img);
        }
        $(".duration-badge", job.element).textContent = formatTime(
          data.duration,
        );
      })
      .finally(() => {
        thumbnailActive--;
        runThumbnailJobs();
      });
  }
}
function capturePoster(item) {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    let done = false,
      attempt = 0;
    const positions = [0.12, 0.38, 0.63];
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), 10000);
    video.addEventListener("error", () => finish(null), { once: true });
    video.addEventListener(
      "loadedmetadata",
      () => {
        if (Number.isFinite(video.duration))
          video.currentTime = video.duration * positions[0];
        else finish(null);
      },
      { once: true },
    );
    video.addEventListener("seeked", () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 480;
        canvas.height = Math.round(
          (480 * video.videoHeight) / video.videoWidth,
        );
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        ).data;
        let light = 0,
          samples = 0;
        for (let i = 0; i < pixels.length; i += 256) {
          light +=
            pixels[i] * 0.2126 +
            pixels[i + 1] * 0.7152 +
            pixels[i + 2] * 0.0722;
          samples++;
        }
        if (light / samples < 9) {
          attempt++;
          if (attempt < positions.length) {
            video.currentTime = video.duration * positions[attempt];
            return;
          }
          finish({ url: null, duration: video.duration });
          return;
        }
        finish({
          url: canvas.toDataURL("image/jpeg", 0.72),
          duration: video.duration,
        });
      } catch {
        finish(null);
      }
    });
    video.src = `/media/${encodeURIComponent(item.id)}`;
  });
}

function openOverlay(markup) {
  lastFocus = document.activeElement;
  overlay.innerHTML = `<div class="modal-backdrop">${markup}</div>`;
  document.body.style.overflow = "hidden";
  app.inert = true;
  $(".modal-backdrop").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeOverlay();
  });
  requestAnimationFrame(() => $("input,button,select", overlay)?.focus());
}
function closeOverlay() {
  overlay.innerHTML = "";
  document.body.style.overflow = "";
  app.inert = false;
  if (lastFocus?.isConnected) lastFocus.focus();
}
async function showSettings() {
  try {
    serverState = await api("/api/state");
  } catch (error) {
    toast(error.message);
    return;
  }
  const s = serverState.settings;
  const bannerMode = s.homeBannerMode || "none";
  openOverlay(
    `<section class="drawer" role="dialog" aria-modal="true" aria-labelledby="settings-title"><header class="drawer-head"><div><h2 id="settings-title">影院设置</h2></div>${iconButton("close", "关闭设置", "close-overlay")}</header><div class="drawer-body"><form id="settings-form"><section class="settings-section"><div class="section-label">${icon("folder")}片库与服务</div><label class="field"><span>视频目录</span><input class="text-input" name="mediaRoot" value="${esc(s.mediaRoot)}" placeholder="例如 D:\\视频" autocomplete="off"><small>填写电脑本地的影视文件夹路径。</small></label><label class="field"><span>服务端口</span><input class="text-input" name="port" type="number" min="1" max="65535" step="1" value="${s.port}" required inputmode="numeric"><small>修改端口保存后将自动打开新地址。</small></label><div id="settings-error" class="inline-error" role="alert"></div><button class="button primary settings-save" type="submit">保存并应用 ${icon("arrow")}</button></section></form><section class="settings-section"><div class="section-label">${icon("film")}首页横幅展示</div><div class="toggle-row"><div><h3>精选推荐横幅</h3><p>首页顶部轮播展示片库里的精选剧集与影片</p></div><button class="switch" id="banner-spotlight-switch" type="button" role="switch" aria-checked="${bannerMode === "spotlight"}" aria-label="精选推荐横幅"></button></div><div class="toggle-row" style="margin-top:14px"><div><h3>上次播放横幅</h3><p>首页顶部固定展示上一次播放的视频，不轮换</p></div><button class="switch" id="banner-last-switch" type="button" role="switch" aria-checked="${bannerMode === "last_played"}" aria-label="上次播放横幅"></button></div><p class="help-text">以上两项仅可开启其中一项，或全部关闭。</p><div id="banner-message" class="inline-success" role="status"></div></section><section class="settings-section"><div class="section-label">${icon("drive")}观看记录与缓存</div><div class="toggle-row"><div><h3>开启缓存</h3><p>记录观看进度，下次打开直接续播</p></div><button class="switch" id="cache-switch" type="button" role="switch" aria-checked="${s.cacheEnabled}" aria-label="开启缓存"></button></div><p class="help-text">关闭后将不再保存观看记录；视频原文件始终保留。</p><div class="cache-clean"><span>清理临时数据与不再使用的缓存</span><button type="button" class="button secondary" id="clear-cache">清理缓存</button></div><div id="cache-message" class="inline-success" role="status"></div></section></div></section>`,
  );
  $("#settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget,
      button = $("button[type=submit]", form),
      errorDisplay = $("#settings-error");
    button.disabled = true;
    button.textContent = "正在验证并应用…";
    errorDisplay.textContent = "";
    try {
      const data = await api("/api/settings", {
        mediaRoot: form.mediaRoot.value.trim(),
        port: Number(form.port.value),
        cacheEnabled: serverState.settings.cacheEnabled,
        homeBannerMode: serverState.settings.homeBannerMode || "none",
      });
      serverState = data;
      if (form.isConnected) closeOverlay();
      toast("设置已保存，正在更新视频库");
      if (
        data.redirectUrl &&
        new URL(data.redirectUrl, location.href).port !== location.port
      ) {
        location.assign(data.redirectUrl);
        return;
      }
      if (!player) {
        directory = "";
        query = "";
        page = 1;
        saveLocation();
        renderShell();
        await loadLibrary();
      } else {
        toast("设置已保存；当前播放会话保持独立");
      }
    } catch (error) {
      if (errorDisplay.isConnected) errorDisplay.textContent = error.message;
      else toast(error.message);
      button.disabled = false;
      button.innerHTML = `保存并应用 ${icon("arrow")}`;
    }
  });
  const spotlightSwitch = $("#banner-spotlight-switch");
  const lastPlayedSwitch = $("#banner-last-switch");
  const bannerMessage = $("#banner-message");
  const setHomeBanner = async (targetMode) => {
    const currentMode = serverState.settings.homeBannerMode || "none";
    const nextMode = currentMode === targetMode ? "none" : targetMode;
    spotlightSwitch.disabled = true;
    lastPlayedSwitch.disabled = true;
    try {
      serverState = await api("/api/settings", { homeBannerMode: nextMode });
      spotlightSwitch.setAttribute("aria-checked", String(nextMode === "spotlight"));
      lastPlayedSwitch.setAttribute("aria-checked", String(nextMode === "last_played"));
      bannerMessage.textContent =
        nextMode === "spotlight"
          ? "已开启精选推荐横幅。"
          : nextMode === "last_played"
            ? serverState.settings.cacheEnabled
              ? "已开启上次播放横幅。"
              : "已开启上次播放横幅（需同时开启缓存才会记录）。"
            : "首页横幅已关闭。";
      if (!player && libraryData) renderLibrary();
    } catch (error) {
      bannerMessage.textContent = error.message;
    } finally {
      spotlightSwitch.disabled = false;
      lastPlayedSwitch.disabled = false;
    }
  };
  spotlightSwitch.addEventListener("click", () => setHomeBanner("spotlight"));
  lastPlayedSwitch.addEventListener("click", () => setHomeBanner("last_played"));
  $("#cache-switch").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const message = $("#cache-message");
    button.disabled = true;
    try {
      const enabled = button.getAttribute("aria-checked") !== "true";
      serverState = await api("/api/settings", { cacheEnabled: enabled });
      button.setAttribute("aria-checked", String(enabled));
      if (!enabled) thumbnails.clear();
      if (!player && libraryData) await loadLibrary(false);
      message.textContent = enabled
        ? "缓存已开启，将记录你的观看进度。"
        : "缓存已关闭，观看记录已清理。";
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  $("#clear-cache").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const message = $("#cache-message");
    button.disabled = true;
    try {
      await api("/api/cache/clear", {});
      thumbnails.clear();
      if (!player && libraryData) await loadLibrary(false);
      message.textContent = "缓存已清理，当前播放不受影响。";
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}
async function showShare() {
  try {
    serverState = await api("/api/state");
  } catch (error) {
    toast(error.message);
    return;
  }
  const addresses = serverState.network?.addresses || [];
  const url = addresses[0];
  let qr = "";
  if (url) {
    const code = qrcode(0, "M");
    code.addData(url);
    code.make();
    qr = code.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }
  openOverlay(
    `<section class="dialog" role="dialog" aria-modal="true" aria-labelledby="share-title"><header class="modal-head"><h2 id="share-title">让故事，换一块屏幕</h2>${iconButton("close", "关闭手机访问", "close-overlay")}</header><p>手机与电脑连接同一局域网，扫描二维码，即可访问你的私人影院。</p>${qr ? `<div class="qr-wrap" role="img" aria-label="手机访问二维码">${qr}</div>` : '<div class="empty-state">暂未发现局域网地址，请检查网络连接。</div>'}${addresses.map((address) => `<div class="address-option"><span>${icon("globe")}</span><code>${esc(address)}</code><button class="copy-address icon-button" data-address="${esc(address)}" aria-label="复制访问地址">${icon("copy")}</button></div>`).join("")}<p class="help-text">请保持电脑开机、服务运行，并允许专用网络访问。</p></section>`,
  );
  $$(".copy-address").forEach((button) =>
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.address);
        toast("访问地址已复制");
      } catch {
        const input = document.createElement("input");
        input.value = button.dataset.address;
        $(".dialog").append(input);
        input.select();
        const copied = document.execCommand("copy");
        input.remove();
        toast(copied ? "访问地址已复制" : "请长按地址手动复制");
      }
    }),
  );
}

async function renderPlayer(id) {
  if (!id) throw new Error("播放地址缺少视频信息，请返回视频库重新打开。");
  const data = await api(`/api/media/${encodeURIComponent(id)}`);
  player = {
    item: data.item,
    queue: data.queue || [],
    rate: 1,
    quality: "original",
    hasResumed: false,
    saving: false,
    lastSaved: 0,
  };
  document.title = playerTabTitle(data.item);
  const dirLabel = playerDirectoryLabel(data.item);
  const mobile = syncUiMode();
  app.innerHTML = mobile
    ? mobilePlayerMarkup({
        item: data.item,
        dirLabel,
        queueCount: player.queue.length,
        speeds,
        speedLabel,
        brandHtml: brand(true),
        iconButtonFn: iconButton,
        iconFn: icon,
        esc,
        formatSize,
        loadingMarkup: LOADING_MARKUP,
      })
    : `<div class="player-shell"><header class="player-topbar"><div class="player-topbar-left">${brand(true)}<span class="video-path" id="video-path" title="${esc(data.item.directory || "视频库")}">${esc(dirLabel)}</span></div><div class="topbar-actions"><a class="button secondary" href="/">${icon("library")}视频库</a>${iconButton("settings", "影院设置", "settings")}</div></header><main class="player-layout"><div class="player-primary"><div class="video-stage"><video id="video" ${mobileVideoAttributes()}></video><div class="player-message" id="player-message" data-state="loading">${LOADING_MARKUP}</div></div><div class="fullscreen-clock" id="fullscreen-clock" aria-hidden="true"></div><div class="player-controls"><label class="sr-only" for="seek">播放进度</label><input class="range" id="seek" type="range" min="0" max="1000" value="0" step="any" aria-label="播放进度"><div class="controls-row">${iconButton("previous", "上一项", "previous")}${iconButton("play", "播放", "play")}${iconButton("next", "下一项", "next")}<span class="time-display"><strong id="current-time">00:00</strong> / <span id="duration">00:00</span></span><span class="controls-spacer"></span>${iconButton("volume", "静音", "mute")}<input class="range volume-range" id="volume" type="range" min="0" max="1" value="1" step="0.05" aria-label="音量"><div class="quality-wrapper" hidden><button class="quality-button" id="quality-button" aria-label="播放清晰度" aria-expanded="false" aria-controls="quality-menu">自动</button><div class="quality-menu" id="quality-menu" role="group" aria-label="播放清晰度选项" hidden></div></div><div class="speed-wrapper"><button class="speed-button" id="speed-button" aria-label="播放速度" aria-expanded="false" aria-controls="speed-menu">1.0×</button><div class="speed-menu" id="speed-menu" role="group" aria-label="播放速度选项" hidden>${speeds.map((s) => `<button data-speed="${s}" class="${s === 1 ? "selected" : ""}" aria-pressed="${s === 1}">${speedLabel(s)}</button>`).join("")}</div></div><div class="subtitle-wrapper" hidden><button class="subtitle-button" id="subtitle-button" aria-label="字幕" aria-expanded="false" aria-controls="subtitle-menu">字幕关闭</button><div class="subtitle-menu" id="subtitle-menu" role="group" aria-label="字幕选项" hidden></div></div>${iconButton("list", "收起播放列表", "queue")}${iconButton("fullscreen", "全屏", "fullscreen")}</div></div><div class="player-info"><h1 id="video-title">${esc(data.item.displayTitle || data.item.title || data.item.name)}</h1><div class="player-subtitle"><span id="video-details">${esc(data.item.extension?.toUpperCase() || "")} · ${formatSize(data.item.size)}</span></div></div><div class="keyboard-help"><span><kbd>Space</kbd>播放 / 暂停</span><span><kbd>← →</kbd>快退 / 快进</span><span><kbd>↑ ↓</kbd>音量</span><span><kbd>F</kbd>全屏</span><span><kbd>M</kbd>静音</span></div></div><aside class="queue"><div class="queue-head"><div class="queue-title">播放列表 <span>${player.queue.length} 个视频</span></div><p title="${esc(data.item.directory || "视频库")}">${esc(dirLabel)}</p></div><div class="queue-list" id="queue-list"></div></aside></main></div>`;
  renderQueue();
  wirePlayer();
  setVideo(data.item);
}
function renderQueue() {
  const count = $(".queue-title span");
  if (count) count.textContent = `${player.queue.length} 个视频`;
  const list = $("#queue-list");
  const season = /(?:^|\/)(?:(?:\d{1,2}[\s._-]+)?(第[一二三四五六七八九十百\d]+季)|(season[ _-]*\d+|s\d{1,2})(?![a-z0-9]))/i.exec(player.item.directory || "");
  const numericEpisodes = season && player.queue.length > 1 && player.queue.every(item => /^\d{1,3}$/.test(item.title || ""));
  list.classList.toggle("episode-queue", Boolean(numericEpisodes));
  list.innerHTML = player.queue.map((item, index) => {
    const current = item.id === player.item.id;
    const number = numericEpisodes ? Number(item.title) : index + 1;
    const label = numericEpisodes ? `第 ${number} 集` : item.title || item.name;
    return `<button class="queue-item ${numericEpisodes ? "episode-item" : ""} ${current ? "active" : ""}" data-queue-id="${esc(item.id)}" ${current ? 'aria-current="true"' : ""} aria-label="${esc(`${label}${current ? "，正在播放" : ""}`)}"><span class="queue-index">${current ? icon("play") : String(number).padStart(2, "0")}</span>${numericEpisodes ? `<span class="episode-label">${label}</span>` : `<span class="queue-item-content"><span class="queue-item-name">${esc(item.title || item.name)}</span><small>${esc(item.extension?.toUpperCase() || "")} · ${formatSize(item.size)}</small></span>`}</button>`;
  }).join("");
  $$("[data-queue-id]").forEach((button) =>
    button.addEventListener("click", () => switchVideo(button.dataset.queueId)),
  );
}
function playerMessage(title, description, { manual = false, transcode = false } = {}) {
  clearTimeout(player?.preparingTimer);
  if (player) player.preparingTimer = null;
  const message = $("#player-message");
  if (manual) message.dataset.state = "manual";
  else delete message.dataset.state;
  delete message.dataset.loadingMode;
  message.classList.remove("hidden");
  const actions = transcode
    ? '<div class="playback-message-actions"><button class="button primary" data-action="transcode">转码播放</button><button class="button secondary" data-action="retry">重试原码</button></div>'
    : '<button class="button secondary" data-action="retry">重新加载</button>';
  message.innerHTML = `${manual ? `<button class="big-play" data-action="play" aria-label="播放视频">${icon("play")}</button>` : ""}${title ? `<h2>${esc(title)}</h2>` : ""}${description ? `<p>${esc(description)}</p>` : ""}${manual ? "" : actions}`;
}
function closePlaybackMenus(except) {
  for (const name of ["speed", "quality", "subtitle"]) {
    if (name === except) continue;
    const menu = $(`#${name}-menu`),
      button = $(`#${name}-button`);
    if (menu) menu.hidden = true;
    button?.setAttribute("aria-expanded", "false");
  }
}
function renderPlaybackDetails(stream) {
  const item = player.item;
  const details = [
    `${item.extension?.toUpperCase() || ""} · ${formatSize(item.size)}`,
  ];
  const output = stream?.output;
  if (output?.width > 0 && output?.height > 0) {
    details.push(`${output.width} × ${output.height}`);
    if (output.maxVideoBitrate > 0)
      details.push(`${(output.maxVideoBitrate / 1000000).toFixed(1).replace(/\.0$/, "")} Mbps`);
  }
  $("#video-details").textContent = details.join(" · ");
}
function startDirectPlayback(target, autoplay = player.wantPlaying ?? true) {
  const epoch = (player.loadEpoch = (player.loadEpoch || 0) + 1);
  const video = $("#video"),
    previous = player.sessionId;
  player.sessionId = null;
  player.wantPlaying = autoplay;
  player.mode = "direct";
  player.offset = 0;
  player.expired = false;
  player.frozenPosition = Math.max(
    0,
    Math.min(target, playbackDuration() - 0.1),
  );
  player.pendingDirectPosition = player.frozenPosition;
  player.hasResumed = true;
  setPlaybackLoading(true);
  clearTimeout(player.pauseTimer);
  video.pause();
  player.hls?.destroy();
  player.hls = null;
  player.retirePromise = Promise.all([
    player.retirePromise,
    closePlaybackSession(previous),
  ]);
  showPreparing(250, "seek");
  renderPlaybackDetails();
  const onReady = () => {
    if (epoch !== player.loadEpoch) return;
    clearTimeout(metadataFallback);
    setPlaybackLoading(false);
    video.playbackRate = player.rate;
    if (player.wantPlaying) attemptPlayback();
    else if ($("#player-message")?.dataset.state !== "manual") {
      $("#player-message").classList.add("hidden");
    }
  };
  const metadataFallback = setTimeout(() => {
    if (epoch !== player.loadEpoch || !player.loading || video.readyState > 0 || video.error) return;
    player.wantPlaying = false;
    setPlaybackLoading(false);
    playerMessage("", "", { manual: true });
  }, 1800);
  video.addEventListener("loadedmetadata", onReady, { once: true });
  const ext = /^[a-z0-9]+$/i.test(player.item.extension || "") ? `.${player.item.extension.toLowerCase()}` : "";
  video.src = `/media/${encodeURIComponent(player.item.id)}${ext}`;
  video.load();
  attachSubtitleTrack();
}
function playbackDuration() {
  return (
    player?.totalDuration ||
    (Number.isFinite($("#video")?.duration) ? $("#video").duration : 0)
  );
}
function playbackPosition() {
  if (player?.loading || player?.expired) return player.frozenPosition || 0;
  return Math.min(
    playbackDuration() || Infinity,
    (player?.offset || 0) + ($("#video")?.currentTime || 0),
  );
}
function renderSeekProgress(position, updateSlider = true) {
  $("#current-time").textContent = formatTime(position);
  if (!updateSlider) return;
  const seek = $("#seek");
  const duration = playbackDuration();
  seek.value = duration ? (position / duration) * 1000 : 0;
  seek.style.setProperty("--fill", `${seek.value / 10}%`);
}
function showPreparing(delayMs = 0, mode = "open") {
  clearTimeout(player?.preparingTimer);
  const message = $("#player-message");
  if (!message) return;
  const show = () => {
    message.classList.remove("hidden");
    message.dataset.state = "loading";
    message.dataset.loadingMode = mode;
    message.innerHTML = LOADING_MARKUP;
  };
  if (delayMs > 0 && player) {
    if (message.dataset.state !== "loading") message.classList.add("hidden");
    player.preparingTimer = setTimeout(show, delayMs);
  } else {
    show();
  }
}
function setPlaybackLoading(value) {
  player.loading = value;
  if (!value) {
    clearTimeout(player.preparingTimer);
    player.preparingTimer = null;
  }
  $("#speed-button").disabled = value;
  if ($("#quality-button")) $("#quality-button").disabled = value;
  syncPlayButton();
  if (value) {
    closePlaybackMenus();
  }
}
function syncPlayButton() {
  const button = $(".controls-row [data-action=play]");
  if (!button) return;
  const playing = player.loading ? player.wantPlaying : !$("#video").paused;
  button.disabled = Boolean(player.originalUnavailable);
  button.innerHTML = icon(playing ? "pause" : "play");
  button.setAttribute("aria-label", playing ? "暂停" : "播放");
}
function schedulePausedSessionCleanup(timeoutMs = 8000) {
  clearTimeout(player.pauseTimer);
  const sessionId = player.sessionId;
  player.pauseTimer = setTimeout(() => {
    const video = $("#video");
    if (
      !video?.paused ||
      player.loading ||
      !sessionId ||
      player.sessionId !== sessionId
    )
      return;
    player.frozenPosition = playbackPosition();
    player.expired = true;
    player.hls?.stopLoad();
    player.sessionId = null;
    player.retirePromise = Promise.all([
      player.retirePromise,
      closePlaybackSession(sessionId),
    ]);
  }, timeoutMs);
}
async function closePlaybackSession(sessionId, keepalive = false) {
  if (!sessionId) return;
  try {
    await api("/api/playback/close", { sessionId }, { keepalive });
  } catch {
    /* Idle collection also releases disconnected sessions. */
  }
}
function showOriginalUnavailable() {
  if (player.originalUnavailable) return;
  const video = $("#video");
  if (video.readyState > 0) player.frozenPosition = playbackPosition();
  player.originalUnavailable = true;
  player.expired = true;
  player.wantPlaying = false;
  clearTimeout(player.pauseTimer);
  player.hls?.stopLoad();
  const sessionId = player.sessionId;
  player.sessionId = null;
  player.retirePromise = Promise.all([player.retirePromise, closePlaybackSession(sessionId)]);
  setPlaybackLoading(false);
  $("#current-time").textContent = formatTime(player.frozenPosition);
  const transcode = Boolean(window.Hls?.isSupported() || video.canPlayType("application/vnd.apple.mpegurl"));
  playerMessage(
    "当前设备无法原码播放",
    transcode ? "可在电脑上实时转为 H.264 播放，画面会重新编码。" : "请使用支持此视频编码的播放器。",
    { transcode },
  );
}
function reportPlaybackDiag(event, detail = {}) {
  try {
    if (typeof fetch !== "function") return;
    fetch("/api/playback/diagnostic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, mode: player?.mode, videoMode: player?.videoMode, ...detail }),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}
async function attemptPlayback() {
  const epoch = player.loadEpoch;
  const video = $("#video");
  try {
    await video.play();
  } catch (error) {
    if (epoch !== player.loadEpoch || player.originalUnavailable) return;
    reportPlaybackDiag("play-reject", { name: error?.name, message: error?.message, videoError: video.error?.code || null, readyState: video.readyState, networkState: video.networkState });
    if (video.error && [3, 4].includes(video.error.code) && player.videoMode === "copy") {
      showOriginalUnavailable();
      return;
    }
    const detail = `${error?.name || ""} ${error?.message || ""}`;
    if (error.name === "NotAllowedError" || /gesture|user|interact|allowed|autoplay/i.test(detail)) {
      player.wantPlaying = false;
      syncPlayButton();
      playerMessage("", "", { manual: true });
      if (player.mode === "hls") schedulePausedSessionCleanup(30000);
    } else if (
      (error.name === "NotSupportedError" || /not supported|decode|codec|format|source/i.test(detail)) &&
      player.videoMode === "copy"
    ) {
      showOriginalUnavailable();
    } else if (error.name !== "AbortError") {
      const canTranscode = player.videoMode === "copy" && Boolean(window.Hls?.isSupported() || video.canPlayType("application/vnd.apple.mpegurl"));
      playerMessage(
        "播放暂时无法开始",
        error?.message ? `${error.message}。可尝试重新加载${canTranscode ? "或转为 H.264 播放" : ""}。` : "请重新加载视频后重试。",
        { transcode: canTranscode },
      );
    }
  }
}
function attachSubtitleTrack(offset = 0) {
  const video = $("#video");
  player.subtitleRenderer?.destroy();
  player.subtitleRenderer = null;
  const subtitle = player.mediaInfo?.subtitles?.find(t => t.index === player.subtitleIndex);
  if (!subtitle?.url) return;
  if (subtitle.codec === "hdmv_pgs_subtitle") {
    player.subtitleRenderer = new PGSOverlay(video, subtitle.url, playbackPosition, message => toast(message));
    return;
  }
  player.subtitleRenderer = new TextSubtitleWindows(video, subtitle, {
    offset, position: playbackPosition, duration: player.mediaInfo.duration, report: message => toast(message),
  });
}
function startCompatiblePlayback(
  target,
  videoMode = player.videoMode || "copy",
  autoplay = player.wantPlaying ?? true,
) {
  const epoch = (player.loadEpoch = (player.loadEpoch || 0) + 1);
  player.videoMode = videoMode;
  player.wantPlaying = autoplay;
  player.mode = "hls";
  player.pendingDirectPosition = null;
  player.subtitleRenderer?.destroy();
  player.subtitleRenderer = null;
  setPlaybackLoading(true);
  player.frozenPosition = Math.max(
    0,
    Math.min(target, playbackDuration() - 0.1),
  );
  target = player.frozenPosition;
  clearTimeout(player.pauseTimer);
  const video = $("#video");
  video.pause();
  player.hls?.destroy();
  player.hls = null;
  if (video.getAttribute?.("src")) {
    video.removeAttribute("src");
    video.load();
  }
  showPreparing(350, "seek");
  const task = (player.streamChain || Promise.resolve())
    .catch(() => {})
    .then(() => {
      if (epoch !== player.loadEpoch) return;
      return createCompatiblePlayback(target, videoMode, epoch);
    });
  player.streamChain = task;
  return task;
}
async function createCompatiblePlayback(target, videoMode, epoch) {
  const id = player.item.id;
  const previous = player.sessionId;
  player.sessionId = null;
  player.expired = false;
  clearTimeout(player.pauseTimer);
  const video = $("#video");
  video.pause();
  player.hls?.stopLoad();
  await Promise.all([player.retirePromise, closePlaybackSession(previous)]);
  if (epoch !== player.loadEpoch) return;
  try {
    const Hls = window.Hls;
    const nativeHls = Boolean(video.canPlayType?.("application/vnd.apple.mpegurl"));
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const isIOS = typeof isIOSDevice === "function"
      ? isIOSDevice({ ua })
      : /iPad|iPhone|iPod/.test(ua) || (typeof navigator !== "undefined" && navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const thirdPartyMobile = typeof isMobileThirdPartyBrowser === "function" ? isMobileThirdPartyBrowser(ua) : false;
    const usesHlsJs = Boolean(Hls?.isSupported()) && (!(isIOS && nativeHls) || (thirdPartyMobile && videoMode === "copy"));
    const requestedQuality = typeof effectiveQuality === "function"
      ? effectiveQuality(player.quality || "original", player.mediaInfo?.qualityOptions)
      : player.quality || "original";
    const preserveVideo = videoMode === "copy" && requestedQuality === "original";
    const stream = await api(`/api/playback/${encodeURIComponent(id)}`, {
      start: target,
      videoMode: preserveVideo ? "copy" : "h264",
      rate: player.rate,
      quality: requestedQuality,
      preserveVideo,
      sourceTimeline: usesHlsJs,
    });
    if (epoch !== player.loadEpoch || player.item.id !== id) {
      await closePlaybackSession(stream.sessionId);
      return;
    }
    player.hls?.destroy();
    player.hls = null;
    player.sessionId = stream.sessionId;
    player.streamRate = stream.rate || player.rate || 1;
    player.offset = stream.offset || 0;
    attachSubtitleTrack(player.offset);
    player.totalDuration = stream.duration || player.totalDuration;
    player.expired = false;
    renderPlaybackDetails(stream);
    $("#duration").textContent = formatTime(playbackDuration());
    renderSeekProgress(target);
    const onReady = () => {
      if (epoch !== player.loadEpoch || player.expired) return;
      setPlaybackLoading(false);
      video.playbackRate = player.rate;
      if (player.wantPlaying) attemptPlayback();
      else {
        if ($("#player-message")?.dataset.state !== "manual") {
          $("#player-message").classList.add("hidden");
        }
        schedulePausedSessionCleanup();
      }
    };
    if (usesHlsJs) {
      const hls = (player.hls = new Hls({
        enableWorker: typeof Worker !== "undefined",
        startPosition: 0,
        ...sourceBufferSettings(player.mediaInfo),
        lowLatencyMode: false,
        startFragPrefetch: true,
        maxBufferHole: 0.5,
        nudgeMaxRetry: 10,
        maxStarvationDelay: 4,
        liveDurationInfinity: true,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: Infinity,
      }));
      if (stream.sourceTimeline) {
        // Load the first fragment for decoding, then seek past keyframe preroll.
        video.addEventListener("loadedmetadata", () => {
          if (epoch !== player.loadEpoch || player.expired) return;
          video.currentTime = Math.max(0, target - player.offset);
          onReady();
        }, { once: true });
      } else {
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (video.readyState === 0) {
            video.addEventListener("loadedmetadata", onReady, { once: true });
          } else {
            onReady();
          }
        });
      }
      hls.on(Hls.Events.ERROR, (_event, data) => {
        video.dispatchEvent(new CustomEvent("hls-diagnostic", { detail: {
          event: "error", type: data.type, details: data.details, fatal: data.fatal,
          reason: data.reason, time: video.currentTime,
        } }));
        if (!data.fatal || epoch !== player.loadEpoch || player.expired) return;
        reportPlaybackDiag("hls-error", {
          type: data.type, details: data.details, reason: data.reason,
          code: video.error?.code || null, readyState: video.readyState, networkState: video.networkState,
        });
        if (
          videoMode === "copy" &&
          (data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR ||
            data.details === Hls.ErrorDetails.BUFFER_ADD_CODEC_ERROR ||
            [3, 4].includes(video.error?.code))
        ) {
          showOriginalUnavailable();
        } else {
          setPlaybackLoading(false);
          playerMessage(
            "兼容流暂时无法播放",
            "请重新加载。若服务已重启或资源已切换，请返回视频库重新打开。",
            { transcode: videoMode === "copy" },
          );
        }
      });
      hls.loadSource(stream.url);
      hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      let metadataFallback;
      let alignedPreroll = false;
      const alignNativePreroll = () => {
        if (alignedPreroll || epoch !== player.loadEpoch || player.expired) return true;
        const preroll = target - player.offset;
        if (!(preroll > 0.25)) {
          alignedPreroll = true;
          return true;
        }
        const seekableTarget = bufferedMediaTime(target, player.offset, video.seekable, 0.2);
        if (seekableTarget === null) return false;
        alignedPreroll = true;
        if (video.currentTime < seekableTarget - 0.3) {
          try { video.currentTime = seekableTarget; } catch {}
        }
        return true;
      };
      const onNativeReady = () => {
        clearTimeout(metadataFallback);
        if (!alignNativePreroll()) {
          video.addEventListener("canplay", () => alignNativePreroll(), { once: true });
        }
        onReady();
      };
      metadataFallback = setTimeout(() => {
        if (epoch !== player.loadEpoch || player.expired || !player.loading || video.readyState > 0 || video.error) return;
        player.wantPlaying = false;
        setPlaybackLoading(false);
        playerMessage("", "", { manual: true });
        schedulePausedSessionCleanup(30000);
      }, 1800);
      video.addEventListener("loadedmetadata", onNativeReady, { once: true });
      video.src = stream.url;
      video.load();
    } else {
      setPlaybackLoading(false);
      playerMessage(
        "当前浏览器缺少兼容播放能力",
        "请使用支持 HLS 或 MediaSource 的浏览器。",
      );
    }
  } catch (error) {
    if (epoch !== player.loadEpoch) return;
    player.hls?.destroy();
    player.hls = null;
    setPlaybackLoading(false);
    player.expired = true;
    playerMessage("兼容播放准备失败", error.message);
  }
}
function clampSeekTime(target) {
  return Math.max(0, Math.min(playbackDuration() - 0.1, target));
}
function clearKeyboardSeeks() {
  if (player.keyboardSeekFrame) cancelAnimationFrame(player.keyboardSeekFrame);
  player.keyboardSeekFrame = null;
  player.keyboardSeekQueue = [];
}
function scheduleKeyboardSeek() {
  if (player.keyboardSeekFrame || !player.keyboardSeekQueue?.length) return;
  // Give the completed seek a paint before moving to the next keypress.
  player.keyboardSeekFrame = requestAnimationFrame(() => {
    player.keyboardSeekFrame = requestAnimationFrame(() => {
      player.keyboardSeekFrame = null;
      advanceKeyboardSeek();
    });
  });
}
function advanceKeyboardSeek() {
  const video = $("#video");
  if (video.seeking || !player.keyboardSeekQueue?.length) return;
  seekPlayback(player.keyboardSeekQueue.shift(), true);
  if (!video.seeking) scheduleKeyboardSeek();
}
function seekByKeyboard(delta) {
  if (!playbackDuration() || player.originalUnavailable) return;
  const queue = (player.keyboardSeekQueue ??= []);
  const base = queue.at(-1) ?? playbackPosition();
  const target = clampSeekTime(base + delta);
  if (target === base) return;
  if (player.loading) {
    // An unprepared stream only has a target time. Use the latest request
    // while the stream is rebuilt, instead of attempting intermediate reads.
    seekPlayback(target);
    return;
  }
  queue.push(target);
  if (!player.keyboardSeekFrame) advanceKeyboardSeek();
}
async function seekPlayback(target, keyboard = false) {
  if (!keyboard) clearKeyboardSeeks();
  if (player.originalUnavailable) return;
  target = clampSeekTime(target);
  renderSeekProgress(target);
  const video = $("#video");
  if (
    player.mode === "hls" &&
    !player.loading &&
    !video.error
  ) {
    const offset = player.offset || 0;
    const buffered = bufferedMediaTime(target, offset, video.buffered);
    const local = target - offset;
    const playlist = !player.expired && player.sessionId ? player.hls?.latestLevelDetails : null;
    // A listed fragment can be fetched within the current session even when
    // the browser has not buffered it or has evicted it from memory.
    const hasFragment = video.readyState >= 1 && playlist &&
      local >= playlist.fragmentStart && local < playlist.fragmentEnd - 0.15;
    if (buffered !== null || hasFragment) {
      if (player.expired) player.frozenPosition = target;
      video.currentTime = buffered ?? local;
      saveProgress(true);
      return;
    }
  }
  if (player.mode === "hls") {
    await startCompatiblePlayback(target);
  } else if (Number.isFinite(player.pendingDirectPosition)) {
    player.pendingDirectPosition = target;
    player.frozenPosition = target;
  } else {
    video.currentTime = target;
    saveProgress(true);
  }
}
async function setVideo(item) {
  clearKeyboardSeeks();
  player.subtitleRenderer?.destroy();
  player.subtitleRenderer = null;
  if (isFullscreenPlayer() && $(".player-controls")?.contains(document.activeElement) && $("#speed-menu")?.hidden !== false) {
    document.activeElement.blur();
  }
  const epoch = (player.loadEpoch = (player.loadEpoch || 0) + 1);
  const previous = player.sessionId;
  player.sessionId = null;
  player.wantPlaying = true;
  setPlaybackLoading(true);
  player.hls?.destroy();
  player.hls = null;
  clearTimeout(player.pauseTimer);
  // Release the old stream while probing the next file; every new stream still
  // waits for this shared barrier, including rapid consecutive switches.
  player.retirePromise = Promise.all([
    player.retirePromise,
    closePlaybackSession(previous),
  ]);
  player.item = item;
  player.mediaInfo = null;
  player.pendingDirectPosition = null;
  player.hasResumed = false;
  player.mode = "direct";
  player.videoMode = "copy";
  player.originalUnavailable = false;
  syncPlayButton();
  player.offset = 0;
  player.totalDuration = 0;
  player.expired = false;
  player.frozenPosition = item.progress?.position || 0;
  const video = $("#video");
  video.pause();
  if (video.getAttribute("src")) {
    video.removeAttribute("src");
    video.load();
  }
  video.playbackRate = player.rate;
  const dirLabel = playerDirectoryLabel(item);
  $("#video-title").textContent = item.displayTitle || item.title || item.name;
  $("#video-path").textContent = dirLabel;
  $("#video-path").title = item.directory || "视频库";
  const queuePath = $(".queue-head p");
  if (queuePath) {
    queuePath.textContent = dirLabel;
    queuePath.title = item.directory || "视频库";
  }
  $("#video-details").textContent =
    `${item.extension?.toUpperCase() || ""} · ${formatSize(item.size)}`;
  document.title = playerTabTitle(item);
  history.replaceState(null, "", `/watch?id=${encodeURIComponent(item.id)}`);
  $("#seek").value = 0;
  $("#seek").style.setProperty("--fill", "0%");
  $("#current-time").textContent = "00:00";
  $("#duration").textContent = "00:00";
    const subtitleWrapper = $(".subtitle-wrapper");
    if (subtitleWrapper) subtitleWrapper.hidden = true;
    const qualityWrapper = $(".quality-wrapper");
    if (qualityWrapper) qualityWrapper.hidden = true;
    closePlaybackMenus();
    showPreparing(250, "open");
    renderQueue();
    try {
      const info = await api(`/api/playback/${encodeURIComponent(item.id)}`);
      if (epoch !== player.loadEpoch || player.item.id !== item.id) return;
      player.mediaInfo = info;
      const qualityOptions = mediaQualityOptions(info.qualityOptions).filter(o => o.available);
      if (qualityWrapper) qualityWrapper.hidden = qualityOptions.length <= 1;
      const renderQualityMenu = () => {
        const resolved = effectiveQuality(player.quality || "original", info.qualityOptions);
        const current = qualityOptions.find(o => o.id === resolved) || qualityOptions[0];
        if ($("#quality-button")) $("#quality-button").textContent = current?.label || "自动";
        if ($("#quality-menu")) {
          $("#quality-menu").innerHTML = qualityOptions.map((o) => {
            const selected = o.id === resolved;
            return `<button type="button" data-quality="${o.id}" class="${selected ? "selected" : ""}" aria-pressed="${selected}">${esc(o.label)} · ${esc(o.description)}</button>`;
          }).join("");
          $$("[data-quality]").forEach((button) =>
            button.addEventListener("click", () => {
              if (player.loading) return;
              const nextQuality = button.dataset.quality;
              player.quality = nextQuality;
              const resolved = effectiveQuality(nextQuality, player.mediaInfo?.qualityOptions);
              const nextMode = qualityPlaybackMode(player.mediaInfo, resolved);
              const nextVideoMode = qualityVideoMode(resolved, player.mediaInfo?.recommendedVideoMode || "copy");
              const position = playbackPosition();
              const shouldPlay = !$("#video").paused || player.wantPlaying;
              closePlaybackMenus();
              renderQualityMenu();
              if (nextMode === "direct") startDirectPlayback(position, shouldPlay);
              else startCompatiblePlayback(position, nextVideoMode, shouldPlay);
              if (isFullscreenPlayer()) {
                button.blur();
                $("#quality-button")?.blur();
                revealFullscreenControls();
              }
            }),
          );
        }
      };
      renderQualityMenu();
      const tracks = (info.subtitles || []).filter(t => t.supported || t.codec === "hdmv_pgs_subtitle");
      if (subtitleWrapper) subtitleWrapper.hidden = tracks.length === 0;
      player.subtitleIndex = (tracks.find(t => /^(chi|zho|zh)(-|$)/i.test(t.language || "")) || tracks.find(t => t.default))?.index ?? null;
      const subtitleOptions = [{ index: null, label: "字幕关闭" }, ...tracks.map((t, i) => ({ index: t.index, label: `字幕 ${i + 1}` }))];
      const renderSubtitleMenu = () => {
        const active = subtitleOptions.find((o) => o.index === player.subtitleIndex) || subtitleOptions[0];
        $("#subtitle-button").textContent = active.label;
        $("#subtitle-menu").innerHTML = subtitleOptions.map((o) => {
          const selected = o.index === player.subtitleIndex;
          return `<button data-subtitle="${o.index === null ? "" : o.index}" class="${selected ? "selected" : ""}" aria-pressed="${selected}">${o.label}</button>`;
        }).join("");
        $$("[data-subtitle]").forEach((button) =>
          button.addEventListener("click", () => {
            player.subtitleIndex = button.dataset.subtitle === "" ? null : Number(button.dataset.subtitle);
            attachSubtitleTrack(player.mode === "hls" ? player.offset : 0);
            renderSubtitleMenu();
            closePlaybackMenus();
            if (isFullscreenPlayer()) {
              button.blur();
              $("#subtitle-button").blur();
              revealFullscreenControls();
            } else {
              $("#subtitle-button").focus();
            }
          }),
        );
      };
      renderSubtitleMenu();
      player.totalDuration = info.duration || 0;
      if (player.frozenPosition >= player.totalDuration - 5)
        player.frozenPosition = 0;
      const resolvedQuality = effectiveQuality(player.quality || "original", info.qualityOptions);
      player.mode = qualityPlaybackMode(info, resolvedQuality);
      const initialVideoMode = qualityVideoMode(resolvedQuality, info.recommendedVideoMode || "copy");
      $("#duration").textContent = formatTime(playbackDuration());
      if (player.mode === "hls") {
        if (resolvedQuality === "original" && info.recommendedVideoMode === "h264") showOriginalUnavailable();
        else await startCompatiblePlayback(player.frozenPosition, initialVideoMode);
      } else {
        startDirectPlayback(player.frozenPosition, player.wantPlaying);
      }
    } catch (error) {
    if (epoch === player.loadEpoch) {
      setPlaybackLoading(false);
      playerMessage("无法准备视频", error.message);
    }
  }
}
async function switchVideo(id) {
  clearKeyboardSeeks();
  const sequence = (player.switchSequence || 0) + 1;
  player.switchSequence = sequence;
  if (id === player.item.id) {
    player.wantPlaying = true;
    await seekPlayback(0);
    if (
      sequence === player.switchSequence &&
      player.item.id === id &&
      !player.loading &&
      $("#video").paused
    )
      togglePlay(true);
    return;
  }
  await saveProgress(true);
  if (player.switchSequence !== sequence) return;
  try {
    const data = await api(`/api/media/${encodeURIComponent(id)}`);
    if (player.switchSequence !== sequence) return;
    player.retryId = null;
    player.queue = data.queue;
    setVideo(data.item);
  } catch (error) {
    if (player.switchSequence !== sequence) return;
    $("#video").pause();
    player.retryId = id;
    playerMessage("这段故事暂时无法打开", error.message);
  }
}
function nextVideo(direction = 1, automatic = false) {
  if (!player?.queue.length) return;
  const index = player.queue.findIndex((item) => item.id === player.item.id);
  const next = index + direction;
  if (next >= player.queue.length || next < 0) {
    if (!automatic)
      toast(direction > 0 ? "已经是最后一个视频" : "已经是第一个视频");
    return;
  }
  switchVideo(player.queue[next].id);
}
async function togglePlay(force = false) {
  const video = $("#video");
  if (!video || player.originalUnavailable) return;
  if (player.loading) {
    player.wantPlaying = force || !player.wantPlaying;
    syncPlayButton();
    if (player.wantPlaying && (player.mode === "direct" || (!player.hls && player.sessionId && video.src))) {
      await attemptPlayback();
    }
    return;
  }
  if (video.paused || force) {
    player.wantPlaying = true;
    clearTimeout(player.pauseTimer);
    if (player.mode === "hls" && (player.expired || !player.sessionId)) {
      await startCompatiblePlayback(playbackPosition());
      return;
    }
    await attemptPlayback();
  } else {
    player.wantPlaying = false;
    video.pause();
  }
}
async function saveProgress(force = false) {
  const video = $("#video");
  if (
    !video ||
    !player ||
    player.loading ||
    player.originalUnavailable ||
    !serverState.settings.cacheEnabled ||
    !playbackDuration()
  )
    return;
  if (!force && Date.now() - player.lastSaved < 15000) return;
  player.lastSaved = Date.now();
  try {
    await api(
      "/api/progress",
      {
        id: player.item.id,
        position: playbackPosition(),
        duration: playbackDuration(),
      },
      { keepalive: force },
    );
  } catch {
    /* A stale tab must never interrupt current playback. */
  }
}
function wirePlayer() {
  const video = $("#video"),
    seek = $("#seek");
  let seeking = false, pointerSlider = false;
  video.addEventListener("loadedmetadata", () => {
    $("#duration").textContent = formatTime(playbackDuration());
    if (
      player.mode === "direct" &&
      Number.isFinite(player.pendingDirectPosition)
    ) {
      const limit = Number.isFinite(video.duration)
        ? video.duration
        : playbackDuration();
      video.currentTime = Math.max(
        0,
        Math.min(player.pendingDirectPosition, limit - 0.1),
      );
      $("#current-time").textContent = formatTime(video.currentTime);
      player.pendingDirectPosition = null;
      player.hasResumed = true;
    } else if (
      player.mode === "direct" &&
      !player.hasResumed &&
      player.item.progress?.position > 0 &&
      player.item.progress.position < video.duration - 5
    ) {
      video.currentTime = player.item.progress.position;
      player.hasResumed = true;
    }
    video.playbackRate = player.rate;
  });
  video.addEventListener("timeupdate", () => {
    if (player.loading) return;
    renderSeekProgress(playbackPosition(), !seeking);
    saveProgress();
  });
  video.addEventListener("seeked", scheduleKeyboardSeek);
  video.addEventListener("playing", () => {
    clearTimeout(player.preparingTimer);
    player.preparingTimer = null;
    $("#player-message").classList.add("hidden");
    syncPlayButton();
  });
  video.addEventListener("pause", () => {
    syncPlayButton();
    saveProgress(true);
    if (player.mode === "hls" && !player.loading && player.sessionId)
      schedulePausedSessionCleanup();
  });
  video.addEventListener("ended", () => {
    saveProgress(true);
    nextVideo(1, true);
  });
  video.addEventListener("error", () => {
    if (player.expired || !video.error) return;
    if (
      player.loading &&
      player.mode === "hls" &&
      (player.hls || !player.sessionId || !video.getAttribute?.("src"))
    )
      return;
    const code = video.error.code;
    reportPlaybackDiag("video-error", { code, message: video.error.message, readyState: video.readyState, networkState: video.networkState });
    if (player.videoMode === "copy" && [3, 4].includes(code)) {
      showOriginalUnavailable();
      return;
    }
    if (player.loading && player.hls) return;
    setPlaybackLoading(false);
    if (player.mode === "hls") {
      playerMessage("播放流暂时无法播放", `请重新加载，或检查电脑上的播放服务（错误码 ${code}）。`, { transcode: player.videoMode === "copy" });
      return;
    }
    const message = code === 2
      ? `视频连接已中断（错误码 ${code}）。请检查服务状态，或确认资源目录是否已切换。`
      : `请检查视频文件是否可以访问（错误码 ${code}）。`;
    playerMessage("这段故事，暂时无法播放", message);
  });
  video.addEventListener("click", () => togglePlay());
  video.addEventListener("webkitbeginfullscreen", () => updateFullscreenButton(true));
  video.addEventListener("webkitendfullscreen", () => {
    updateFullscreenButton(false);
    syncPlayButton();
    saveProgress(true);
  });
  const volumeSlider = $("#volume");
  for (const slider of [seek, volumeSlider].filter(Boolean)) {
    slider.addEventListener("pointerdown", () => { pointerSlider = true; });
    slider.addEventListener("pointerup", () => {
      setTimeout(() => {
        if (pointerSlider && isFullscreenPlayer()) {
          pointerSlider = false;
          slider.blur();
          revealFullscreenControls();
        }
      }, 0);
    });
    slider.addEventListener("blur", () => { pointerSlider = false; });
  }
  seek.addEventListener("input", () => {
    clearKeyboardSeeks();
    seeking = true;
    seek.style.setProperty("--fill", `${seek.value / 10}%`);
  });
  seek.addEventListener("change", () => {
    if (playbackDuration())
      seekPlayback((seek.value / 1000) * playbackDuration());
    seeking = false;
    saveProgress(true);
    if (pointerSlider && isFullscreenPlayer()) {
      pointerSlider = false;
      seek.blur();
      revealFullscreenControls();
    }
  });
  if (volumeSlider) {
    volumeSlider.addEventListener("input", (event) => {
      video.volume = Number(event.target.value);
      video.muted = false;
      event.target.style.setProperty("--fill", `${video.volume * 100}%`);
    });
    volumeSlider.addEventListener("change", (event) => {
      if (pointerSlider && isFullscreenPlayer()) {
        pointerSlider = false;
        event.target.blur();
        revealFullscreenControls();
      }
    });
    volumeSlider.style.setProperty("--fill", "100%");
  }
  video.addEventListener("volumechange", () => {
    const muteButton = $("[data-action=mute]");
    if (!muteButton) return;
    muteButton.innerHTML = icon(
      video.muted || !video.volume ? "muted" : "volume",
    );
    muteButton.setAttribute(
      "aria-label",
      video.muted ? "取消静音" : "静音",
    );
  });
  for (const name of ["speed", "quality", "subtitle"]) {
    $(`#${name}-button`)?.addEventListener("click", (event) => {
      const menu = $(`#${name}-menu`);
      closePlaybackMenus(name);
      menu.hidden = !menu.hidden;
      $(`#${name}-button`).setAttribute("aria-expanded", String(!menu.hidden));
      if (menu.hidden && event.detail > 0 && isFullscreenPlayer()) {
        $(`#${name}-button`).blur();
        revealFullscreenControls();
      }
    });
  }
  let speedCatchupTimer = null;
  video.addEventListener("playing", () => {
    clearTimeout(speedCatchupTimer);
    speedCatchupTimer = null;
  });
  video.addEventListener("waiting", () => {
    clearTimeout(speedCatchupTimer);
    if (
      player.loading ||
      player.expired ||
      player.mode !== "hls" ||
      video.paused ||
      !(player.rate > (player.streamRate || 1))
    )
      return;
    const catchupEpoch = player.loadEpoch;
    speedCatchupTimer = setTimeout(() => {
      if (
        catchupEpoch !== player.loadEpoch ||
        player.loading ||
        player.expired ||
        player.mode !== "hls" ||
        video.paused ||
        !(player.rate > (player.streamRate || 1))
      )
        return;
      const ahead = bufferedMediaTime(
        playbackPosition() + 1.5,
        player.offset || 0,
        video.buffered,
      );
      if (ahead === null) {
        startCompatiblePlayback(playbackPosition());
      }
    }, 900);
  });
  $$("[data-speed]").forEach((button) =>
    button.addEventListener("click", () => {
      if (player.loading) return;
      const rate = Number(button.dataset.speed);
      try {
        clearTimeout(speedCatchupTimer);
        video.playbackRate = rate;
        player.rate = rate;
        $("#speed-button").textContent = speedLabel(rate);
        $$("[data-speed]").forEach((b) => {
          b.classList.toggle("selected", b === button);
          b.setAttribute("aria-pressed", String(b === button));
        });
      } catch {
        toast("当前设备不支持此播放速度");
      }
      $("#speed-menu").hidden = true;
      $("#speed-button").setAttribute("aria-expanded", "false");
      if (isFullscreenPlayer()) {
        button.blur();
        $("#speed-button").blur();
        revealFullscreenControls();
      } else {
        $("#speed-button").focus();
      }
    }),
  );
}
function getNativeFullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}
function setPseudoFullscreen(active) {
  const container = $(".player-primary");
  if (!container) return;
  container.classList.toggle("pseudo-fullscreen", active);
  document.documentElement?.classList?.toggle?.("has-pseudo-fullscreen", active);
  document.body?.classList?.toggle?.("has-pseudo-fullscreen", active);
  syncFullscreenState();
  window.dispatchEvent(new Event("resize"));
}
async function toggleFullscreen() {
  recordFullscreenBounds();
  const container = $(".player-primary");
  const video = $("#video");
  if (!container) return;
  delete container.dataset.fullscreenError;
  container.dataset.fullscreenActivation = String(navigator.userActivation?.isActive ?? "unknown");
  if (typeof isIOSDevice === "function" && isIOSDevice() && typeof video?.webkitEnterFullscreen === "function") {
    if (video.webkitDisplayingFullscreen) {
      video.webkitExitFullscreen?.();
      return;
    }
    if (player?.originalUnavailable) {
      toast("当前视频尚未就绪，请先转码播放或重新加载");
      return;
    }
    const enterIosNative = () => {
      try {
        video.webkitEnterFullscreen();
        updateFullscreenButton(true);
      } catch (error) {
        container.dataset.fullscreenError = `${error.name}: ${error.message}`;
        setPseudoFullscreen(true);
      }
    };
    if (video.readyState >= 1) {
      enterIosNative();
    } else {
      video.addEventListener("loadedmetadata", enterIosNative, { once: true });
      if (player) player.wantPlaying = true;
      if (player?.mode === "hls" && (player.expired || !player.sessionId)) {
        await startCompatiblePlayback(playbackPosition());
      } else {
        await video.play?.().catch(() => {});
      }
      if (video.readyState >= 1) enterIosNative();
    }
    return;
  }
  const nativeEl = getNativeFullscreenElement();
  if (nativeEl) {
    try {
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch (error) {
      container.dataset.fullscreenError = `${error.name}: ${error.message}`;
    }
    return;
  }
  if (container.classList.contains("pseudo-fullscreen")) {
    setPseudoFullscreen(false);
    return;
  }
  const requestNative = container.requestFullscreen?.bind(container) || container.webkitRequestFullscreen?.bind(container);
  if (requestNative) {
    try {
      await requestNative();
      if (getNativeFullscreenElement()) return;
    } catch (error) {
      container.dataset.fullscreenError = `${error.name}: ${error.message}`;
    }
  }
  // Fall back to an in-viewport fullscreen layer when Element.requestFullscreen
  // is unavailable or rejected by mobile WebViews (e.g. Quark/UC/QQ).
  setPseudoFullscreen(true);
}

function updateFullscreenButton(active = Boolean(activeFullscreenContainer())) {
  const button = $('.controls-row [data-action="fullscreen"]');
  if (!button) return;
  button.innerHTML = icon(active ? "collapse" : "fullscreen");
  button.setAttribute("aria-label", active ? "退出全屏" : "全屏");
  button.setAttribute("aria-pressed", String(active));
}
function recordFullscreenBounds() {
  const container = $(".player-primary");
  if (!container) return;
  const rect = container.getBoundingClientRect();
  // CSS pixels are used for both screen and viewport, so Windows display
  // scaling cannot be mistaken for a smaller fullscreen surface.
  const activeEl = getNativeFullscreenElement() || (container.classList.contains("pseudo-fullscreen") ? container : null);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const display = { width: window.screen.width, height: window.screen.height };
  const coversDisplay = Boolean(activeEl)
    && Math.abs(viewport.width - display.width) <= 2
    && Math.abs(viewport.height - display.height) <= 2
    && Math.abs(rect.width - viewport.width) <= 2
    && Math.abs(rect.height - viewport.height) <= 2;
  container.dataset.fullscreenBounds = JSON.stringify({
    active: Boolean(activeEl),
    mode: getNativeFullscreenElement() ? "native" : container.classList.contains("pseudo-fullscreen") ? "pseudo" : "none",
    coversDisplay, viewport, display,
    player: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    pixelRatio: window.devicePixelRatio, enabled: document.fullscreenEnabled,
  });
}
window.addEventListener("resize", recordFullscreenBounds);
let fullscreenControlsTimer, fullscreenClockTimer;
function updateFullscreenClock() {
  const clock = $("#fullscreen-clock");
  if (!clock) return;
  const now = new Date();
  clock.textContent = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}
function isFullscreenPlayer() {
  return Boolean(player && activeFullscreenContainer());
}
function activeFullscreenContainer() {
  const nativeEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (nativeEl?.matches?.(".player-primary")) return nativeEl;
  const primary = $(".player-primary");
  return primary?.classList?.contains?.("pseudo-fullscreen") ? primary : null;
}
function isPlayerShortcutKey(event) {
  return !event.ctrlKey && !event.metaKey && !event.altKey && (
    event.code === "Space" ||
    ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) ||
    ["f", "m"].includes(event.key.toLowerCase())
  );
}
function adjustVolume(delta) {
  const video = $("#video");
  const slider = $("#volume");
  if (!video) return;
  const current = video.muted && video.volume === 0 ? 0 : video.volume;
  const next = Math.max(0, Math.min(1, Math.round((current + delta) * 20) / 20));
  video.volume = next;
  video.muted = next === 0;
  if (slider) {
    slider.value = String(next);
    slider.style.setProperty("--fill", `${next * 100}%`);
  }
}
function handlePlayerShortcut(event) {
  const video = $("#video");
  const lower = event.key.toLowerCase();
  if (event.repeat && (event.code === "Space" || ["f", "m"].includes(lower))) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  if (event.code === "Space") togglePlay();
  else if (event.key === "ArrowRight" || event.key === "ArrowLeft")
    seekByKeyboard(event.key === "ArrowRight" ? 10 : -10);
  else if (event.key === "ArrowUp" || event.key === "ArrowDown")
    adjustVolume(event.key === "ArrowUp" ? 0.05 : -0.05);
  else if (lower === "f") toggleFullscreen();
  else if (lower === "m") video.muted = !video.muted;
}
function handleFullscreenWheel(event) {
  if (
    overlay.childElementCount ||
    !isFullscreenPlayer() ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    !event.deltaY
  )
    return;
  event.preventDefault();
  const inPopupMenu = Boolean(
    (!$("#speed-menu")?.hidden &&
      (event.target.closest?.(".speed-menu") ||
        document.activeElement?.closest?.(".speed-menu"))) ||
    (!$("#quality-menu")?.hidden &&
      (event.target.closest?.(".quality-menu") ||
        document.activeElement?.closest?.(".quality-menu"))) ||
    (!$("#subtitle-menu")?.hidden &&
      (event.target.closest?.(".subtitle-menu") ||
        document.activeElement?.closest?.(".subtitle-menu"))),
  );
  if (
    !inPopupMenu &&
    document.activeElement &&
    activeFullscreenContainer()?.contains?.(document.activeElement)
  ) {
    document.activeElement.blur();
  }
  adjustVolume(event.deltaY < 0 ? 0.05 : -0.05);
  revealFullscreenControls();
}
function revealFullscreenControls() {
  clearTimeout(fullscreenControlsTimer);
  const container = activeFullscreenContainer();
  if (!container) return;
  updateFullscreenClock();
  container.classList.remove("controls-hidden");
  fullscreenControlsTimer = setTimeout(() => {
    const video = $("#video");
    if (activeFullscreenContainer() !== container || !video || video.paused || video.ended || container.querySelector('.player-controls:hover, .player-controls:focus-within, [aria-expanded="true"]')) return;
    container.classList.add("controls-hidden");
  }, 2500);
}
function syncFullscreenState() {
  recordFullscreenBounds();
  updateFullscreenButton();
  clearTimeout(fullscreenControlsTimer);
  clearInterval(fullscreenClockTimer);
  fullscreenClockTimer = null;
  $(".player-primary")?.classList.remove("controls-hidden");
  if (activeFullscreenContainer()) {
    document.activeElement?.blur();
    updateFullscreenClock();
    fullscreenClockTimer = setInterval(updateFullscreenClock, 1000);
    revealFullscreenControls();
  }
}
function handleNativeFullscreenChange() {
  if (getNativeFullscreenElement()) {
    $(".player-primary")?.classList.remove("pseudo-fullscreen");
    document.documentElement?.classList?.remove?.("has-pseudo-fullscreen");
    document.body?.classList?.remove?.("has-pseudo-fullscreen");
  }
  syncFullscreenState();
}
document.addEventListener("fullscreenchange", handleNativeFullscreenChange);
document.addEventListener("webkitfullscreenchange", handleNativeFullscreenChange);
document.addEventListener("pointermove", revealFullscreenControls);
document.addEventListener("pointerdown", revealFullscreenControls);
document.addEventListener("keydown", revealFullscreenControls);
document.addEventListener("wheel", handleFullscreenWheel, { passive: false, capture: true });
document.addEventListener("play", revealFullscreenControls, true);
document.addEventListener("pause", () => {
  clearTimeout(fullscreenControlsTimer);
  $(".player-primary")?.classList.remove("controls-hidden");
}, true);
document.addEventListener("click", async (event) => {
  if (player) {
    if (!event.target.closest(".speed-wrapper")) {
      $("#speed-menu").hidden = true;
      $("#speed-button").setAttribute("aria-expanded", "false");
    }
    if (!event.target.closest(".quality-wrapper")) {
      const qualMenu = $("#quality-menu");
      if (qualMenu) qualMenu.hidden = true;
      $("#quality-button")?.setAttribute("aria-expanded", "false");
    }
    if (!event.target.closest(".subtitle-wrapper")) {
      const subMenu = $("#subtitle-menu");
      if (subMenu) subMenu.hidden = true;
      $("#subtitle-button")?.setAttribute("aria-expanded", "false");
    }
  }
  const button = event.target.closest("[data-action]");
  if (!button) {
    return;
  }
  const action = button.dataset.action;
  if (event.detail > 0 && isFullscreenPlayer() && button.closest(".player-controls")) {
    button.blur();
    revealFullscreenControls();
  }
  if (action === "retry-connection") location.reload();
  else if (action === "settings") showSettings();
  else if (action === "share") showShare();
  else if (action === "close-overlay") closeOverlay();
  else if (action === "menu") $(".sidebar").classList.toggle("open");
  else if (action === "hero-library")
    $("#collection").scrollIntoView({ behavior: "smooth" });
  else if (action === "more") {
    page++;
    saveLocation();
    loadLibrary(false, true);
  } else if (action === "play") togglePlay();
  else if (action === "transcode" && player) {
    if (!player.originalUnavailable && $("#video")?.readyState > 0) {
      player.frozenPosition = playbackPosition();
    }
    player.originalUnavailable = false;
    startCompatiblePlayback(player.frozenPosition, "h264", true);
  }
  else if (action === "previous") nextVideo(-1);
  else if (action === "next") nextVideo(1);
  else if (action === "mute") $("#video").muted = !$("#video").muted;
  else if (action === "fullscreen") toggleFullscreen();
  else if (action === "queue") {
    const hidden = $(".player-layout").classList.toggle("queue-hidden");
    button.setAttribute("aria-label", hidden ? "展开播放列表" : "收起播放列表");
  } else if (action === "retry") {
    if (player.retryId) switchVideo(player.retryId);
    else if (player.videoMode === "h264") startCompatiblePlayback(playbackPosition());
    else setVideo(player.item);
  }
});
document.addEventListener("keydown", (event) => {
  if (overlay.childElementCount) {
    if (event.key === "Escape") closeOverlay();
    if (event.key === "Tab") {
      const focusable = $$("button:not(:disabled),input,select,a", overlay);
      const first = focusable[0],
        last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        last?.focus();
        event.preventDefault();
      } else if (!event.shiftKey && document.activeElement === last) {
        first?.focus();
        event.preventDefault();
      }
    }
    return;
  }
  if (event.key === "Escape") {
    $(".sidebar")?.classList.remove("open");
    if (player) {
      const opened = ["speed", "quality", "subtitle"].find(
        (name) => !$(`#${name}-menu`)?.hidden,
      );
      closePlaybackMenus();
      if (opened) $(`#${opened}-button`)?.focus();
      else if ($(".player-primary")?.classList?.contains("pseudo-fullscreen")) {
        setPseudoFullscreen(false);
      }
    }
  }
  const playbackMenu = event.target.closest(".speed-menu, .quality-menu, .subtitle-menu");
  if (
    playbackMenu &&
    ["ArrowUp", "ArrowDown", "Home", "End", "ArrowLeft", "ArrowRight"].includes(
      event.key,
    )
  ) {
    event.preventDefault();
    const options = $$("button:not(:disabled)", playbackMenu);
    const index = options.indexOf(document.activeElement);
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? options.length - 1
          : (index +
              (event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1) +
              options.length) %
            options.length;
    options[nextIndex]?.focus();
    return;
  }
  const inPopupMenu = Boolean(
    (event.target.closest(".speed-menu") && !$("#speed-menu")?.hidden) ||
    (event.target.closest(".quality-menu") && !$("#quality-menu")?.hidden) ||
    (event.target.closest(".subtitle-menu") && !$("#subtitle-menu")?.hidden),
  );
  if (isFullscreenPlayer() && !inPopupMenu && isPlayerShortcutKey(event)) {
    if (document.activeElement && activeFullscreenContainer()?.contains?.(document.activeElement)) {
      document.activeElement.blur();
    }
    handlePlayerShortcut(event);
    return;
  }
  const seekKey = event.key === "ArrowRight" || event.key === "ArrowLeft";
  const volumeKey = event.key === "ArrowUp" || event.key === "ArrowDown";
  const sliderShortcut =
    (seekKey && event.target.id === "seek") ||
    (volumeKey && (event.target.id === "volume" || event.target.id === "seek"));
  if (
    (["INPUT", "SELECT", "TEXTAREA"].includes(event.target.tagName) && !sliderShortcut) ||
    event.target.isContentEditable ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey
  )
    return;
  // Preserve native activation on buttons, while keeping F/M/arrows usable
  // immediately after a mouse click on a player control.
  if (
    event.target.closest("button") &&
    (event.code === "Space" || event.key === "Enter")
  )
    return;
  if (!player) {
    if (event.key === "/") {
      event.preventDefault();
      $("#search")?.focus();
    }
    return;
  }
  if (isPlayerShortcutKey(event)) handlePlayerShortcut(event);
}, true);
document.addEventListener("keyup", (event) => {
  if (overlay.childElementCount || !isFullscreenPlayer()) return;
  const inPopupMenu = Boolean(
    (event.target.closest(".speed-menu") && !$("#speed-menu")?.hidden) ||
    (event.target.closest(".subtitle-menu") && !$("#subtitle-menu")?.hidden),
  );
  if (!inPopupMenu && event.code === "Space" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
  }
}, true);
window.addEventListener("pagehide", () => {
  clearTimeout(fullscreenControlsTimer);
  clearInterval(fullscreenClockTimer);
  player?.subtitleRenderer?.destroy();
  if (player) {
    clearKeyboardSeeks();
    saveProgress(true);
    closePlaybackSession(player.sessionId, true);
  } else saveLocation();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && player) saveProgress(true);
});
window.addEventListener("popstate", () => {
  if (!player) {
    readLocation();
    renderShell();
    loadLibrary(false).then(() => scrollTo(0, history.state?.scroll || 0));
  }
});
boot();
if (new URLSearchParams(location.search).get("diagnostics") === "1") {
  import("./playback-diagnostics.js").then(({ observePlayback }) => observePlayback());
}
