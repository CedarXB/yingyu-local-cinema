// Map a full-movie timestamp to downloaded media data, never merely seekable data.
export function bufferedMediaTime(target, offset, buffered, endMargin = 0.15) {
  if (!Number.isFinite(target) || !Number.isFinite(offset) || !buffered)
    return null;
  const local = target - offset;
  if (local < 0) return null;
  for (let index = 0; index < buffered.length; index++) {
    if (
      local >= buffered.start(index) &&
      local < buffered.end(index) - endMargin
    )
      return local;
  }
  return null;
}

export const QUALITY_PRESETS = Object.freeze([
  Object.freeze({
    id: "original",
    label: "自动",
    height: Infinity,
    description: "原画优先",
  }),
  Object.freeze({
    id: "1080p",
    label: "1080p",
    height: 1080,
    description: "超清 · 流畅高画质",
  }),
  Object.freeze({
    id: "720p",
    label: "720p",
    height: 720,
    description: "高清 · 更少流量",
  }),
  Object.freeze({
    id: "480p",
    label: "480p",
    height: 480,
    description: "流畅 · 节省流量",
  }),
  Object.freeze({
    id: "320p",
    label: "320p",
    height: 320,
    description: "省流 · 弱网适用",
  }),
]);

// Availability comes from the probed source, including its orientation and size.
// An older server exposing no quality contract may only use its original path.
export function mediaQualityOptions(options) {
  const reported = new Map(
    (Array.isArray(options) ? options : []).map((option) => [
      option?.id,
      option,
    ]),
  );
  return QUALITY_PRESETS.map((preset) => ({
    ...reported.get(preset.id),
    ...preset,
    available:
      preset.id === "original" || reported.get(preset.id)?.available === true,
  }));
}

// Keep the preference separately: a small queue item must not erase a user's
// chosen limit for the next, larger movie. Never replace it with a higher tier.
export function effectiveQuality(preference, options) {
  const normalized = mediaQualityOptions(options);
  const preferred =
    normalized.find((option) => option.id === preference) || normalized[0];
  if (preferred.available) return preferred.id;
  return (
    normalized.find(
      (option) => option.available && option.height < preferred.height,
    )?.id || "original"
  );
}

export function qualityPlaybackMode(info, quality) {
  return quality !== "original" || info?.mode === "hls" ? "hls" : "direct";
}

export function qualityVideoMode(quality, originalMode = "copy") {
  return quality === "original" ? originalMode : "h264";
}

// Bound compressed media memory at high source bitrates. This adjusts buffer
// duration only; it never changes resolution, codec or bitrate of the video.
export function sourceBufferSettings(info) {
  const reported = Number(info?.video?.bitRate || info?.bitRate);
  const bitRate = Number.isFinite(reported) && reported > 0 ? reported : 16000000;
  const budget = 48 * 1024 * 1024;
  const seconds = Math.max(8, Math.min(30, Math.floor(budget * 8 / bitRate)));
  const backBudget = 16 * 1024 * 1024;
  return {
    maxBufferLength: seconds,
    maxMaxBufferLength: Math.max(12, Math.ceil(seconds * 1.5)),
    maxBufferSize: budget,
    backBufferLength: Math.max(2, Math.min(30, Math.floor(backBudget * 8 / bitRate))),
  };
}
