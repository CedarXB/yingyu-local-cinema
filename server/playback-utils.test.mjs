import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {
  bufferedMediaTime,
  mediaQualityOptions,
  effectiveQuality,
  qualityPlaybackMode,
  qualityVideoMode,
  sourceBufferSettings,
} from "../public/playback-utils.js";

const ranges = (...entries) => ({
  length: entries.length,
  start: (index) => entries[index][0],
  end: (index) => entries[index][1],
});

// Exercise the real browser session functions with controlled media/network
// events: these regressions cannot be caught by pure resolution helpers alone.
function playbackHarness({
  paused = true,
  deferred = false,
  manualReady = false,
} = {}) {
  const source = fs.readFileSync(
    new URL("../public/app.js", import.meta.url),
    "utf8",
  );
  const nodes = new Map(),
    streams = [],
    requests = [],
    pending = [],
    closed = [];
  let active = 0,
    maximumActive = 0,
    plays = 0;
  const node = () => ({
    listeners: {},
    dataset: {},
    hidden: true,
    disabled: false,
    value: 0,
    style: { setProperty() {} },
    classList: { remove() {}, add() {}, toggle() {} },
    setAttribute() {},
    focus() {},
    addEventListener(name, listener, options) {
      (this.listeners[name] ||= []).push({ listener, once: options?.once });
    },
    emit(name) {
      const current = [...(this.listeners[name] || [])];
      this.listeners[name] = (this.listeners[name] || []).filter(
        (value) => !value.once,
      );
      for (const entry of current) entry.listener();
    },
  });
  const video = Object.assign(node(), {
    paused,
    duration: 600,
    currentTime: 37,
    error: null,
    buffered: ranges(),
    pause() {
      const changed = !this.paused;
      this.paused = true;
      if (changed) this.emit("pause");
    },
    load() {
      this.currentTime = 0;
    },
    removeAttribute() {},
    querySelectorAll() { return []; },
    play() {
      plays++;
      this.paused = false;
      this.emit("playing");
      return Promise.resolve();
    },
  });
  nodes.set("#video", video);
  class Hls {
    static Events = { MANIFEST_PARSED: "ready", ERROR: "error" };
    static ErrorTypes = { MEDIA_ERROR: "media" };
    static isSupported() {
      return true;
    }
    constructor() {
      this.handlers = {};
      streams.push(this);
    }
    on(name, callback) {
      this.handlers[name] = callback;
    }
    attachMedia() {
      if (!manualReady) this.handlers.ready();
    }
    loadSource() {}
    destroy() {}
    stopLoad() {}
  }
  const info = {
    id: "movie",
    mode: "direct",
    duration: 600,
    recommendedVideoMode: "copy",
    qualityOptions: ["720p", "480p", "320p"].map((id) => ({
      id,
      available: true,
    })),
  };
  const context = {
    player: {
      item: { id: "movie", extension: "mp4", size: 1024 },
      mediaInfo: info,
      quality: "original",
      effectiveQuality: "original",
      mode: "direct",
      rate: 1.5,
      totalDuration: 600,
      offset: 0,
      videoMode: "copy",
      wantPlaying: !paused,
    },
    nextInfo: info,
    window: { Hls },
    document: { fullscreenElement: null, activeElement: null },
    overlay: { childElementCount: 0 },
    fullscreenControlsTimer: null,
    updateFullscreenClock() {},
    history: { replaceState() {} },
    $: (selector) => {
      if (!nodes.has(selector)) nodes.set(selector, node());
      return nodes.get(selector);
    },
    $$: () => [],
    esc: String,
    icon: String,
    formatTime: String,
    formatSize: String,
    mediaQualityOptions,
    effectiveQuality,
    qualityPlaybackMode,
    qualityVideoMode,
    sourceBufferSettings,
    bufferedMediaTime,
    LOADING_MARKUP: '<div class="spinner"></div>',
    setTimeout: () => 1,
    clearTimeout() {},
    renderQueue() {},
    saveProgress() {},
    toast() {},
    api: async (path, body) => {
      if (path.endsWith("/close")) {
        closed.push(body.sessionId);
        return {};
      }
      if (!body) return { ...context.nextInfo, id: context.player.item.id };
      requests.push(body);
      active++;
      maximumActive = Math.max(active, maximumActive);
      const sessionId = `s${requests.length}`;
      if (deferred) await new Promise((resolve) => pending.push(resolve));
      active--;
      return {
        sessionId,
        quality: body.quality,
        offset: body.start,
        duration: 600,
        url: `/hls/${sessionId}/index.m3u8`,
      };
    },
  };
  vm.createContext(context);
  vm.runInContext(
    source.slice(
      source.indexOf("function closePlaybackMenus("),
      source.indexOf("async function switchVideo("),
    ),
    context,
  );
  vm.runInContext(
    source.slice(
      source.indexOf("async function togglePlay("),
      source.indexOf("async function saveProgress("),
    ),
    context,
  );
  vm.runInContext(
    source.slice(
      source.indexOf("function wirePlayer("),
      source.indexOf("async function toggleFullscreen("),
    ),
    context,
  );
  vm.runInContext(
    source.slice(
      source.indexOf("function isFullscreenPlayer("),
      source.indexOf('document.addEventListener("fullscreenchange"'),
    ),
    context,
  );
  context.wirePlayer();
  return {
    context,
    video,
    requests,
    pending,
    closed,
    streams,
    plays: () => plays,
    maximumActive: () => maximumActive,
  };
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test("high-bitrate source buffers use a bounded memory budget without quality changes", () => {
  const high=sourceBufferSettings({video:{bitRate:57000000}});
  const low=sourceBufferSettings({bitRate:4000000});
  assert.ok(high.maxBufferLength < low.maxBufferLength);
  assert.ok(high.maxBufferLength >= 8);
  assert.ok(low.maxBufferLength <= 30);
  assert.equal(high.maxBufferSize,48*1024*1024);
  assert.ok(high.backBufferLength < 8);
  assert.ok(Number.isFinite(sourceBufferSettings({bitRate:NaN}).maxBufferLength));
});

test("original sessions preserve source video through seek and resume", async () => {
  const h = playbackHarness();
  await h.context.startCompatiblePlayback(37);
  assert.equal(h.requests[0].quality, "original");
  assert.equal(h.requests[0].videoMode, "copy");
  assert.equal(h.requests[0].preserveVideo, true);
  assert.equal(h.video.paused, true);
  await h.context.seekPlayback(120);
  assert.equal(h.requests.at(-1).start, 120);
  assert.equal(h.requests.at(-1).videoMode, "copy");
  h.context.player.expired = true;
  h.context.player.frozenPosition = 120;
  await h.context.togglePlay();
  assert.equal(h.requests.at(-1).quality, "original");
  assert.equal(h.video.paused, false);
});

test("successive jumps move the video and playhead through buffered and published fragments", async () => {
  const h = playbackHarness();
  const { player, $, seekPlayback, playbackPosition } = h.context;
  player.mode = "hls";
  player.sessionId = "existing";
  player.offset = 100;
  player.hls = { latestLevelDetails: { fragmentStart: 0, fragmentEnd: 60 } };
  h.video.readyState = 4;
  h.video.buffered = ranges([20, 48]);

  for (const [delta, position] of [[-10, 127], [-10, 117], [10, 127], [10, 137]]) {
    const seek = seekPlayback(playbackPosition() + delta);
    assert.equal($("#current-time").textContent, String(position));
    assert.equal($("#seek").value, position / 600 * 1000);
    assert.equal(h.video.currentTime, position - player.offset);
    await seek;
  }
  player.frozenPosition = 137;
  player.expired = true;
  player.sessionId = null;
  await seekPlayback(127);
  assert.equal(h.video.currentTime, 27);
  assert.equal(playbackPosition(), 127);
  assert.equal(h.requests.length, 0);
});

test("rapid keyboard input waits for each buffered seek to paint before applying the next", () => {
  const h = playbackHarness();
  const { player, $, seekByKeyboard } = h.context;
  const frames = [];
  h.context.requestAnimationFrame = (callback) => frames.push(callback);
  player.mode = "hls";
  player.sessionId = "existing";
  h.video.buffered = ranges([0, 65]);

  seekByKeyboard(-10);
  h.video.seeking = true;
  seekByKeyboard(-10);
  seekByKeyboard(10);
  assert.equal(h.video.currentTime, 27);
  assert.equal($("#current-time").textContent, "27");

  h.video.seeking = false;
  h.video.emit("seeked");
  frames.shift()();
  assert.equal(h.video.currentTime, 27);
  frames.shift()();
  assert.equal(h.video.currentTime, 17);
  frames.shift()();
  frames.shift()();
  assert.equal(h.video.currentTime, 27);
  assert.equal($("#current-time").textContent, "27");
  assert.equal(h.requests.length, 0);
});

test("original sessions serialize rapid seeks and close stale streams", async () => {
  const h = playbackHarness({ paused: false, deferred: true });
  h.context.startCompatiblePlayback(37);
  await nextTurn();
  h.context.startCompatiblePlayback(80);
  h.context.startCompatiblePlayback(120);
  h.pending.shift()();
  await nextTurn();
  h.pending.shift()();
  await h.context.player.streamChain;
  assert.equal(h.maximumActive(), 1);
  assert.deepEqual(h.requests.map(r => r.start), [37, 120]);
  assert.ok(h.requests.every(r => r.quality === "original" && r.videoMode === "copy" && r.preserveVideo));
  assert.deepEqual(h.closed, ["s1"]);
});

test("a rejected play promise from an old video cannot pause or replace the new video's loading state", async () => {
  const h = playbackHarness({paused: false});
  h.context.player.loadEpoch = 1;
  let reject;
  h.video.play = () => new Promise((resolve, no) => {reject = no;});
  const oldPlay = h.context.attemptPlayback();
  h.context.player.loadEpoch = 2;
  h.context.player.wantPlaying = true;
  reject(Object.assign(new Error('old autoplay'), {name: 'NotAllowedError'}));
  await oldPlay;
  assert.equal(h.context.player.wantPlaying, true);
});

test("a smaller queue item falls back only to an available lower tier without changing the preference", () => {
  const preference = "720p";
  const small = [
    { id: "720p", available: false },
    { id: "480p", available: false },
    { id: "320p", available: true },
  ];
  assert.equal(effectiveQuality(preference, small), "320p");
  assert.equal(preference, "720p");
  assert.equal(
    effectiveQuality(preference, [{ id: "720p", available: true }]),
    "720p",
  );
  assert.equal(
    effectiveQuality("480p", [
      { id: "720p", available: true },
      { id: "480p", available: false },
    ]),
    "original",
  );
  assert.equal(effectiveQuality("original", small), "original");
});

test("missing quality metadata and unknown tiers cannot enable an upscale", () => {
  const options = mediaQualityOptions([
    { id: "1080p", available: true },
    { id: "720p", available: "true" },
  ]);
  assert.deepEqual(
    options.map((value) => value.id),
    ["original", "720p", "480p", "320p"],
  );
  assert.deepEqual(
    options.map((value) => value.available),
    [true, false, false, false],
  );
  assert.equal(effectiveQuality("720p", undefined), "original");
  assert.equal(
    effectiveQuality("unrecognized", [{ id: "320p", available: true }]),
    "original",
  );
});

test("every reduced quality forces HLS and H.264 even for directly playable source files", () => {
  for (const quality of ["720p", "480p", "320p"]) {
    assert.equal(qualityPlaybackMode({ mode: "direct" }, quality), "hls");
    assert.equal(qualityVideoMode(quality, "copy"), "h264");
  }
  assert.equal(qualityPlaybackMode({ mode: "direct" }, "original"), "direct");
  assert.equal(qualityPlaybackMode({ mode: "hls" }, "original"), "hls");
  assert.equal(qualityVideoMode("original", "copy"), "copy");
});

test("buffered seek maps full-movie time into downloaded data, including paused playback", () => {
  assert.equal(bufferedMediaTime(612, 600, ranges([0, 18])), 12);
  assert.equal(bufferedMediaTime(600, 600, ranges([0, 18])), 0);
  assert.equal(bufferedMediaTime(622, 600, ranges([0, 18], [20, 25])), 22);
});

test("buffered seek rejects future data, expired ranges, gaps and the unstable buffer edge", () => {
  const buffered = ranges([5, 18], [20, 25]);
  for (const target of [599, 600, 604, 618, 619, 618 - 0.1, 625, 630]) {
    assert.equal(bufferedMediaTime(target, 600, buffered), null);
  }
  assert.ok(Math.abs(bufferedMediaTime(617.7, 600, buffered) - 17.7) < 1e-9);
  assert.equal(bufferedMediaTime(NaN, 600, buffered), null);
  assert.equal(bufferedMediaTime(610, Infinity, buffered), null);
  assert.equal(bufferedMediaTime(610, 600, ranges()), null);
});

test("fullscreen mouse wheel adjusts volume regardless of current focus and ignores non-fullscreen or zoom", () => {
  const h = playbackHarness();
  const { document, $, handleFullscreenWheel } = h.context;
  h.video.volume = 1;
  h.video.muted = false;
  let prevented = 0, blurred = 0, revealed = 0;
  const focused = {
    closest: () => null,
    blur() {
      blurred++;
      document.activeElement = null;
    },
  };
  const container = {
    matches: (selector) => selector === ".player-primary",
    contains: (target) => target === focused,
    classList: {
      remove(name) {
        if (name === "controls-hidden") revealed++;
      },
      add() {},
    },
  };
  const wheelEvent = (deltaY, extra = {}) => ({
    deltaY,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: focused,
    preventDefault() {
      prevented++;
    },
    ...extra,
  });

  // Non-fullscreen wheel does not hijack volume or scrolling.
  handleFullscreenWheel(wheelEvent(120));
  assert.equal(prevented, 0);
  assert.equal(h.video.volume, 1);

  // Fullscreen wheel adjusts volume even when a control like #subtitle-button or #seek is focused.
  document.fullscreenElement = container;
  document.activeElement = focused;
  handleFullscreenWheel(wheelEvent(120));
  assert.equal(prevented, 1);
  assert.equal(blurred, 1);
  assert.equal(revealed, 1);
  assert.equal(h.video.volume, 0.95);
  assert.equal($("#volume").value, "0.95");

  // Ctrl+wheel (zoom) is untouched.
  handleFullscreenWheel(wheelEvent(120, { ctrlKey: true }));
  assert.equal(prevented, 1);
  assert.equal(h.video.volume, 0.95);

  // Scroll down to 0 mutes; scroll up unmutes and restores 0.05.
  for (let i = 0; i < 19; i++) handleFullscreenWheel(wheelEvent(120));
  assert.equal(h.video.volume, 0);
  assert.equal(h.video.muted, true);
  handleFullscreenWheel(wheelEvent(-120));
  assert.equal(h.video.volume, 0.05);
  assert.equal(h.video.muted, false);
  assert.equal($("#volume").value, "0.05");
});
