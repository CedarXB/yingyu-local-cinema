export function isIOSDevice({
  ua = typeof navigator !== "undefined" ? navigator.userAgent : "",
  platform = typeof navigator !== "undefined" ? navigator.platform : "",
  maxTouchPoints = typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0,
} = {}) {
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (platform === "MacIntel" && maxTouchPoints > 1)
  );
}

export function isMobileThirdPartyBrowser(
  ua = typeof navigator !== "undefined" ? navigator.userAgent : "",
) {
  return /Quark\/|UCBrowser\/|UBrowser\/|MQQBrowser\/|MicroMessenger\/|baiduboxapp\//i.test(
    ua,
  );
}

export function isMobileUi({
  ua = typeof navigator !== "undefined" ? navigator.userAgent : "",
  platform = typeof navigator !== "undefined" ? navigator.platform : "",
  maxTouchPoints = typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0,
  coarsePointer = typeof window !== "undefined"
    ? Boolean(window.matchMedia?.("(pointer: coarse)")?.matches)
    : false,
  width = typeof window !== "undefined" ? window.innerWidth : 1280,
  height = typeof window !== "undefined" ? window.innerHeight : 720,
  search = typeof location !== "undefined" ? location.search : "",
} = {}) {
  const mode = new URLSearchParams(search).get("ui");
  if (mode === "mobile") return true;
  if (mode === "desktop") return false;
  if (isIOSDevice({ ua, platform, maxTouchPoints })) return true;
  if (/Android|webOS|BlackBerry|IEMobile|Opera Mini|UCBrowser|Quark/i.test(ua)) {
    return true;
  }
  return Boolean(coarsePointer && Math.min(width, height) <= 900);
}

export function mobileVideoAttributes() {
  return 'playsinline webkit-playsinline x5-playsinline="true" x5-video-player-type="h5-page" x5-video-player-fullscreen="true" raw-controls="false" t7-video-player-type="inline" uc-video-player-type="inline" x-webkit-airplay="deny" controlslist="nodownload noremoteplayback noplaybackrate" disableremoteplayback preload="metadata" disablepictureinpicture';
}

export function mobileShellMarkup({ view, query, brandHtml, iconFn, iconButtonFn, esc }) {
  return `<div class="m-shell">
    <header class="m-topbar">
      ${brandHtml}
      <div class="m-topbar-actions">
        ${iconButtonFn("phone", "手机访问", "share")}
        ${iconButtonFn("settings", "影院设置", "settings")}
      </div>
    </header>
    <div class="m-search-bar">
      <label class="m-search">
        ${iconFn("search")}
        <input id="search" type="search" placeholder="搜索影片、剧集或年份…" value="${esc(query)}" aria-label="搜索全部视频">
      </label>
    </div>
    <main class="m-main" id="library-main">
      <div class="loading-skeleton" style="height:220px"></div>
    </main>
    <nav class="m-bottom-nav" aria-label="手机主导航">
      <button type="button" class="m-nav-item ${view === "library" ? "active" : ""}" data-view="library">
        ${iconFn("library")}
        <span>影片库</span>
        <span class="m-nav-count" id="nav-count"></span>
      </button>
      <button type="button" class="m-nav-item ${view === "recent" ? "active" : ""}" data-view="recent">
        ${iconFn("clock")}
        <span>最近观看</span>
      </button>
      <button type="button" class="m-nav-item ${view === "folders" ? "active" : ""}" data-view="folders">
        ${iconFn("folder")}
        <span>文件夹</span>
      </button>
    </nav>
  </div>`;
}

export function mobilePlayerMarkup({
  item,
  dirLabel,
  queueCount,
  speeds,
  speedLabel,
  brandHtml,
  iconButtonFn,
  iconFn,
  esc,
  formatSize,
  loadingMarkup,
}) {
  return `<div class="m-player-shell">
    <header class="m-player-topbar">
      <a class="m-back-link" href="/" aria-label="返回视频库">
        ${iconFn("chevron")}
        <span>视频库</span>
      </a>
      <div class="m-player-brand">${brandHtml}</div>
      <div class="m-topbar-actions">
        <span class="video-path m-video-path" id="video-path" title="${esc(item.directory || "视频库")}">${esc(dirLabel)}</span>
        ${iconButtonFn("settings", "影院设置", "settings")}
      </div>
    </header>
    <main class="m-player-layout">
      <section class="player-primary m-player-primary">
        <div class="video-stage m-video-stage">
          <video id="video" ${mobileVideoAttributes()}></video>
          <div class="player-message" id="player-message" data-state="loading">${loadingMarkup}</div>
        </div>
        <div class="fullscreen-clock" id="fullscreen-clock" aria-hidden="true"></div>
        <div class="player-controls m-player-controls">
          <div class="m-seek-row">
            <strong id="current-time" class="m-time-label">00:00</strong>
            <label class="sr-only" for="seek">播放进度</label>
            <input class="range m-seek-range" id="seek" type="range" min="0" max="1000" value="0" step="any" aria-label="播放进度">
            <span id="duration" class="m-time-label">00:00</span>
          </div>
          <div class="controls-row m-controls-row">
            <div class="m-controls-left">
              ${iconButtonFn("previous", "上一项", "previous")}
              ${iconButtonFn("play", "播放", "play")}
              ${iconButtonFn("next", "下一项", "next")}
            </div>
            <div class="m-controls-right">
              <div class="quality-wrapper m-quality-wrapper" hidden>
                <button type="button" class="quality-button m-quality-button" id="quality-button" aria-label="播放清晰度" aria-expanded="false" aria-controls="quality-menu">自动</button>
                <div class="quality-menu m-popup-menu" id="quality-menu" role="group" aria-label="播放清晰度选项" hidden></div>
              </div>
              <div class="speed-wrapper m-speed-wrapper">
                <button type="button" class="speed-button m-speed-button" id="speed-button" aria-label="播放速度" aria-expanded="false" aria-controls="speed-menu">1.0×</button>
                <div class="speed-menu m-popup-menu" id="speed-menu" role="group" aria-label="播放速度选项" hidden>
                  ${speeds.map((s) => `<button type="button" data-speed="${s}" class="${s === 1 ? "selected" : ""}" aria-pressed="${s === 1}">${speedLabel(s)}</button>`).join("")}
                </div>
              </div>
              <div class="subtitle-wrapper m-subtitle-wrapper" hidden>
                <button type="button" class="subtitle-button m-subtitle-button" id="subtitle-button" aria-label="字幕" aria-expanded="false" aria-controls="subtitle-menu">字幕关闭</button>
                <div class="subtitle-menu m-popup-menu" id="subtitle-menu" role="group" aria-label="字幕选项" hidden></div>
              </div>
              ${iconButtonFn("fullscreen", "全屏", "fullscreen")}
            </div>
          </div>
        </div>
        <div class="player-info m-player-info">
          <h1 id="video-title">${esc(item.displayTitle || item.title || item.name)}</h1>
          <div class="player-subtitle m-player-subtitle">
            <span id="video-details">${esc(item.extension?.toUpperCase() || "")} · ${formatSize(item.size)}</span>
          </div>
        </div>
      </section>
      <aside class="queue m-queue">
        <div class="queue-head m-queue-head">
          <div class="queue-title">播放列表 <span>${queueCount} 个视频</span></div>
          <p title="${esc(item.directory || "视频库")}">${esc(dirLabel)}</p>
        </div>
        <div class="queue-list m-queue-list" id="queue-list"></div>
      </aside>
    </main>
  </div>`;
}
