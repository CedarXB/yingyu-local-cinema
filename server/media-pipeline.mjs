import { spawn } from "node:child_process";
import fs from "node:fs";
import { promises as fsp } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const failure = (status, message) =>
  Object.assign(new Error(message), { status });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TOKEN = /^[a-f0-9]{32}$/;
const PART = /^(index\.m3u8|init\.mp4|seg_\d{6,}\.m4s)$/;

function mp4Box(parent, type) {
  for (let offset = 0; offset + 8 <= parent.length;) {
    const size = parent.readUInt32BE(offset);
    if (size < 8 || offset + size > parent.length) break;
    if (parent.toString("ascii", offset + 4, offset + 8) === type)
      return parent.subarray(offset + 8, offset + size);
    offset += size;
  }
  return Buffer.alloc(0);
}

function fragmentSourceOffset(init) {
  // FFmpeg writes the preserved source time in the first (video) track's
  // edit list. Fragment timestamps themselves start at zero in the player.
  const movie = mp4Box(init, "moov");
  const video = mp4Box(movie, "trak");
  const edits = mp4Box(mp4Box(video, "edts"), "elst");
  if (!edits.length) return 0;
  const timescale = (box) => box.readUInt32BE(box[0] === 1 ? 20 : 12);
  const movieScale = timescale(mp4Box(movie, "mvhd"));
  const videoScale = timescale(mp4Box(mp4Box(video, "mdia"), "mdhd"));
  const wide = edits[0] === 1;
  const size = wide ? 20 : 12;
  let emptyDuration = 0;
  for (let index = 0; index < edits.readUInt32BE(4); index++) {
    const entry = 8 + index * size;
    const duration = wide ? Number(edits.readBigUInt64BE(entry)) : edits.readUInt32BE(entry);
    const mediaTime = wide ? Number(edits.readBigInt64BE(entry + 8)) : edits.readInt32BE(entry + 4);
    if (mediaTime !== -1)
      return Math.max(0, emptyDuration / movieScale - mediaTime / videoScale);
    emptyDuration += duration;
  }
  return 0;
}
const TEXT_SUBTITLES = new Set([
  "subrip",
  "ass",
  "ssa",
  "webvtt",
  "mov_text",
  "text",
]);
export const QUALITY_PROFILES = Object.freeze({
  "1080p": Object.freeze({
    label: "1080P · 超清",
    longEdge: 1920,
    shortEdge: 1080,
    maxVideoBitrate: 6000000,
    audioBitrate: 192000,
    crf: 22,
  }),
  "720p": Object.freeze({
    label: "720P · 高清",
    longEdge: 1280,
    shortEdge: 720,
    maxVideoBitrate: 2500000,
    audioBitrate: 128000,
    crf: 24,
  }),
  "480p": Object.freeze({
    label: "480P · 流畅",
    longEdge: 854,
    shortEdge: 480,
    maxVideoBitrate: 1200000,
    audioBitrate: 96000,
    crf: 25,
  }),
  "320p": Object.freeze({
    label: "320P · 省流",
    longEdge: 568,
    shortEdge: 320,
    maxVideoBitrate: 650000,
    audioBitrate: 96000,
    crf: 26,
  }),
});
const positive = (value) =>
  Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
const isHDR = (video) =>
  ["smpte2084", "arib-std-b67"].includes(video.colorTransfer);
function validateQuality(quality) {
  if (
    typeof quality !== "string" ||
    (quality !== "original" && !Object.hasOwn(QUALITY_PROFILES, quality))
  )
    throw failure(400, "播放清晰度无效，请选择原画、720P、480P或320P");
  return quality;
}
function fitSize(video, boxWidth, boxHeight) {
  const swap = video.rotation === 90 || video.rotation === 270;
  const width = swap ? video.height : video.width,
    height = swap ? video.width : video.height;
  if (!(width >= 2 && height >= 2)) return { width: 0, height: 0 };
  const ratio = Math.min(1, boxWidth / width, boxHeight / height);
  return {
    width: Math.floor(Math.round(width * ratio) / 2) * 2,
    height: Math.floor(Math.round(height * ratio) / 2) * 2,
  };
}
export function qualityOutput(probe, quality = "original", videoMode = "copy") {
  validateQuality(quality);
  const profile = QUALITY_PROFILES[quality];
  if (!profile) {
    const dimensions =
      videoMode === "copy"
        ? { width: probe.video.width, height: probe.video.height }
        : fitSize(probe.video, 1920, 1080);
    return {
      ...dimensions,
      maxVideoBitrate: videoMode === "copy" ? probe.video.bitRate : 10000000,
      audioBitrate: probe.audio ? 192000 : 0,
      bitrateEstimated: false,
      hdrToneMapped: videoMode !== "copy" && isHDR(probe.video),
    };
  }
  const swap = probe.video.rotation === 90 || probe.video.rotation === 270;
  const displayWidth = swap ? probe.video.height : probe.video.width;
  const displayHeight = swap ? probe.video.width : probe.video.height;
  const portrait = displayHeight > displayWidth;
  const dimensions = fitSize(
    probe.video,
    portrait ? profile.shortEdge : profile.longEdge,
    portrait ? profile.longEdge : profile.shortEdge,
  );
  const audioBitrate = probe.audio
    ? Math.floor(
        Math.min(
          profile.audioBitrate,
          probe.audio.bitRate || profile.audioBitrate,
        ),
      )
    : 0;
  // Exact elementary-stream rates are preferred. With no video rate in the
  // container, reserve audio and mux overhead from the measured whole-file rate.
  const estimatedVideo = probe.bitRate
    ? Math.min(
        probe.bitRate * 0.85,
        Math.max(
          1,
          probe.bitRate - audioBitrate - Math.max(16000, probe.bitRate * 0.03),
        ),
      )
    : null;
  const sourceLimit = probe.video.bitRate || estimatedVideo;
  const totalLimit = probe.bitRate
    ? Math.max(
        1,
        probe.bitRate - audioBitrate - Math.max(16000, probe.bitRate * 0.03),
      )
    : null;
  return {
    ...dimensions,
    maxVideoBitrate: Math.floor(
      Math.min(
        profile.maxVideoBitrate,
        sourceLimit || Infinity,
        totalLimit || Infinity,
      ),
    ),
    audioBitrate,
    bitrateEstimated:
      !probe.video.bitRate || Boolean(probe.audio && !probe.audio.bitRate),
    hdrToneMapped: isHDR(probe.video),
  };
}
export function qualityOptions(probe) {
  return [
    { id: "original", label: "原画", available: true, ...qualityOutput(probe) },
    ...Object.entries(QUALITY_PROFILES).map(([id, profile]) => ({
      id,
      label: profile.label,
      available:
        Math.max(probe.video.width, probe.video.height) >= profile.longEdge ||
        Math.min(probe.video.width, probe.video.height) >= profile.shortEdge,
      ...qualityOutput(probe, id, "h264"),
    })),
  ];
}
function transcodeFilter(probe, output) {
  const video = probe.video;
  if (!isHDR(video))
    return `scale=w=${output.width}:h=${output.height}:flags=lanczos,format=yuv420p`;
  const primaries = [
    "bt2020",
    "bt709",
    "smpte170m",
    "smpte432",
    "smpte431",
  ].includes(video.colorPrimaries)
    ? video.colorPrimaries
    : "bt2020";
  const matrix = [
    "bt2020nc",
    "bt2020c",
    "bt709",
    "smpte170m",
    "bt470bg",
    "smpte240m",
  ].includes(video.colorSpace)
    ? video.colorSpace
    : "bt2020nc";
  return `zscale=w=${output.width}:h=${output.height}:filter=bilinear:tin=${video.colorTransfer}:pin=${primaries}:min=${matrix}:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=limited,format=yuv420p`;
}

export function resolveMediaTools(projectRoot, overrides = {}) {
  const executable = (name) =>
    process.platform === "win32" ? `${name}.exe` : name;
  const resolve = (name) => {
    let packagePath;
    try {
      const value = require(`${name}-static`);
      packagePath = typeof value === "string" ? value : value.path;
    } catch {}
    let platformPackage;
    if (name === "ffprobe") {
      try {
        platformPackage = path.join(
          path.dirname(
            require.resolve("@ffprobe-installer/win32-x64/package.json"),
          ),
          "ffprobe.exe",
        );
      } catch {}
    }
    const candidates = [
      overrides[`${name}Path`],
      path.join(projectRoot, "runtime", executable(name)),
      process.env[`${name.toUpperCase()}_PATH`],
      packagePath,
      platformPackage,
    ];
    return (
      candidates.find((candidate) => {
        try {
          return (
            typeof candidate === "string" &&
            fs.statSync(candidate).isFile() &&
            fs.statSync(candidate).size > 0
          );
        } catch {
          return false;
        }
      }) || null
    );
  };
  return { ffmpeg: resolve("ffmpeg"), ffprobe: resolve("ffprobe") };
}

export function summarizeProbe(raw, extension) {
  const streams = Array.isArray(raw.streams) ? raw.streams : [];
  const video = streams.find(
    (stream) =>
      stream.codec_type === "video" && !stream.disposition?.attached_pic,
  );
  if (!video) throw failure(415, "媒体文件没有可识别的视频轨道");
  const audioTracks = streams.filter((stream) => stream.codec_type === "audio");
  const audio =
    audioTracks.find((stream) => stream.disposition?.default) ||
    audioTracks[0] ||
    null;
  const duration = [raw.format?.duration, video.duration, audio?.duration]
    .map(Number)
    .find((value) => Number.isFinite(value) && value > 0);
  if (!Number.isFinite(duration) || duration <= 0)
    throw failure(415, "无法识别视频总时长，暂时不能生成可跳转兼容流");
  const v = {
    index: video.index,
    codec: video.codec_name,
    width: video.width || 0,
    height: video.height || 0,
    pixelFormat: video.pix_fmt || null,
    profile: video.profile || null,
    colorTransfer: video.color_transfer || null,
    colorPrimaries: video.color_primaries || null,
    colorSpace: video.color_space || null,
    bitRate:
      positive(video.bit_rate) ||
      positive(video.tags?.BPS) ||
      positive(video.tags?.["BPS-eng"]),
    rotation:
      (((Number(
        video.side_data_list?.find((entry) =>
          Number.isFinite(Number(entry.rotation)),
        )?.rotation,
      ) || 0) %
        360) +
        360) %
      360,
  };
  const firstPacket = raw.packets?.find(
    (packet) => packet.stream_index === video.index &&
      Number.isFinite(Number(packet.pts_time)) &&
      Number.isFinite(Number(packet.dts_time)),
  );
  const timestampOffset = firstPacket
    ? Number(firstPacket.pts_time) - Number(firstPacket.dts_time)
    : 0;
  v.repairTimestamps = timestampOffset > 0.5;
  const audios = audioTracks.map((track) => ({
    index: track.index,
    codec: track.codec_name,
    channels: track.channels || 0,
    sampleRate: Number(track.sample_rate) || 0,
    language: track.tags?.language || null,
    title: track.tags?.title || null,
    default: Boolean(track.disposition?.default),
    bitRate:
      positive(track.bit_rate) ||
      positive(track.tags?.BPS) ||
      positive(track.tags?.["BPS-eng"]),
  }));
  const a = audios.find((track) => track.index === audio?.index) || null;
  const subtitles = streams
    .filter((track) => track.codec_type === "subtitle")
    .map((track) => ({
      index: track.index,
      codec: track.codec_name,
      language: track.tags?.language || null,
      title: track.tags?.title || null,
      default: Boolean(track.disposition?.default),
      supported: TEXT_SUBTITLES.has(track.codec_name),
      bitmap: ["hdmv_pgs_subtitle", "dvd_subtitle", "dvb_subtitle"].includes(track.codec_name),
    }));
  const directMP4 =
    ["mp4", "m4v"].includes(extension) &&
    ["h264", "hevc"].includes(v.codec) &&
    (!a || a.codec === "aac") &&
    (!v.pixelFormat || v.pixelFormat === "yuv420p" ||
      (v.codec === "hevc" && v.pixelFormat === "yuv420p10le"));
  const directWebM =
    extension === "webm" &&
    ["vp8", "vp9"].includes(v.codec) &&
    (!a || ["opus", "vorbis"].includes(a.codec));
  const mode = directMP4 || directWebM ? "direct" : "hls";
  const recommendedVideoMode = ["h264", "hevc"].includes(v.codec)
    ? "copy"
    : "h264";
  return {
    mode,
    duration,
    bitRate:
      positive(raw.format?.bit_rate) ||
      (positive(raw.format?.size)
        ? Math.floor((Number(raw.format.size) * 8) / duration)
        : null),
    video: v,
    audio: a,
    audios,
    subtitles,
    recommendedVideoMode,
    format: raw.format?.format_name || extension,
    description:
      mode === "direct"
        ? "浏览器直接播放"
        : `${recommendedVideoMode === "copy" ? "原视频无损转封装" : "H.264 兼容转码"}${a ? " · AAC 双声道音频" : " · 源文件无音轨"}`,
  };
}

export function buildFFmpegArguments({
  source,
  outputDirectory,
  probe,
  start,
  videoMode,
  rate,
  initialBurst = true,
  subtitleIndex = null,
  quality = "original",
  sourceTimeline = false,
}) {
  validateQuality(quality);
  if (quality !== "original" || subtitleIndex !== null) videoMode = "h264";
  const output = qualityOutput(probe, quality, videoMode);
  // Composite only at output resolution. Tone-map video before overlay so
  // subtitle whites remain white and 4K frames never enter the overlay stage.
  const subtitleFilter = subtitleIndex === null ? null :
    `[0:${probe.video.index}]${transcodeFilter(probe, output)}[picture];` +
    `[0:${subtitleIndex}]scale=${output.width}:${output.height}:flags=bilinear,format=rgba[captions];` +
    `[picture][captions]overlay=eof_action=pass:shortest=0:format=auto,format=yuv420p[subbed]`;
  if (videoMode !== "copy" && (!output.width || !output.height))
    throw failure(415, "无法识别视频尺寸，不能生成降码画面");
  const args = [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-nostdin",
    "-y",
    "-threads",
    videoMode === "copy" && subtitleIndex === null ? "2" : "0",
    "-readrate",
    String(rate),
  ];
  // Keep the keyframe preroll in both tracks, with source-relative timestamps.
  if (sourceTimeline) args.push("-copyts", "-start_at_zero", "-noaccurate_seek");
  // When copying video on a seek without sourceTimeline (e.g., Safari native HLS),
  // default accurate seek drops audio before the requested timestamp while still
  // keeping copied video back to the prior keyframe, creating multi-second A/V gaps.
  else if (start > 0 && videoMode === "copy") args.push("-noaccurate_seek");
  if (initialBurst) args.push("-readrate_initial_burst", "36");
  // Some MP4 muxers write hundreds of seconds of negative video DTS despite
  // valid presentation timestamps. Keeping those DTS defeats readrate pacing
  // and shifts the entire fMP4 timeline. Let the demuxer reconstruct DTS from
  // PTS; this preserves compressed video and A/V presentation timestamps.
  const mp4Input = /(^|,)(mov|mp4|m4a|3gp|3g2|mj2)(,|$)/.test(probe.format || "");
  if (mp4Input)
    args.push("-fflags", "+igndts");
  // The bounded FFprobe pass has already identified the selected tracks.
  // Avoid repeating FFmpeg's much larger default stream-analysis window.
  args.push("-analyzeduration", "1000000", "-probesize", "2097152");
  if (start > 0) args.push("-ss", start.toFixed(3));
  const separateAudio = mp4Input && probe.video.repairTimestamps && probe.audio;
  if (separateAudio) args.push("-an");
  args.push("-i", source);
  if (separateAudio) {
    // With broken DTS, the MP4 demuxer otherwise reads minutes of video before
    // the first audio packet. Separate, paced readers avoid that head-of-line
    // block without rewriting the source or decoding/re-encoding the video.
    args.push("-vn", "-threads", "2", "-readrate", String(rate));
    if (initialBurst) args.push("-readrate_initial_burst", "36");
    args.push("-analyzeduration", "1000000", "-probesize", "2097152");
    if (start > 0) args.push("-ss", start.toFixed(3));
    args.push("-i", source);
  }
  args.push("-map", subtitleIndex !== null ? "[subbed]" : `0:${probe.video.index}`);
  if (probe.audio) args.push("-map", `${separateAudio ? 1 : 0}:${probe.audio.index}`);
  args.push("-sn", "-dn", "-map_metadata", "-1");
  if (videoMode === "copy") {
    args.push("-c:v", "copy");
    if (probe.video.codec === "hevc") args.push("-tag:v", "hvc1");
  } else {
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      subtitleIndex !== null ? "ultrafast" : "veryfast",
      "-crf",
      String(QUALITY_PROFILES[quality]?.crf || 22),
      "-threads",
      "0",
      ...(subtitleIndex !== null ? ["-filter_complex_threads", "4", "-filter_complex", subtitleFilter] : ["-vf",
      quality !== "original" || isHDR(probe.video)
        ? transcodeFilter(probe, output)
        : "scale=w=min(1920\\,iw):h=min(1080\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p"]),
      "-maxrate",
      quality === "original" ? "10M" : String(output.maxVideoBitrate),
      "-bufsize",
      quality === "original" ? "20M" : String(output.maxVideoBitrate * 2),
      "-force_key_frames",
      "expr:gte(t,n_forced*2)",
      "-sc_threshold",
      "0",
    );
    if (isHDR(probe.video))
      args.push(
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-colorspace",
        "bt709",
        "-color_range",
        "tv",
      );
  }
  if (probe.audio)
    args.push(
      "-c:a",
      "aac",
      "-ac",
      "2",
      "-ar",
      "48000",
      "-b:a",
      quality === "original" ? "192k" : String(output.audioBitrate),
      "-af",
      "aresample=async=1",
    );
  args.push(
    "-max_muxing_queue_size",
    "2048",
    "-avoid_negative_ts",
    sourceTimeline ? "disabled" : "make_zero",
    "-f",
    "hls",
    "-hls_time",
    "2",
    "-hls_list_size",
    "90",
    "-hls_delete_threshold",
    "6",
    "-hls_segment_type",
    "fmp4",
    "-hls_fmp4_init_filename",
    "init.mp4",
    "-hls_flags",
    "delete_segments+temp_file+independent_segments",
    "-hls_segment_filename",
    path.join(outputDirectory, "seg_%06d.m4s"),
    path.join(outputDirectory, "index.m3u8"),
  );
  return args;
}

// The process wrapper never invokes a shell. Probe output and diagnostic output are bounded.
export function runProbe(
  binary,
  source,
  {
    spawnProcess = spawn,
    timeoutMs = 25000,
    maxOutput = 1024 * 1024,
    onProcess,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const args = [
      "-v",
      "error",
      "-analyzeduration",
      "10000000",
      "-probesize",
      "10000000",
      "-show_entries",
      "format=duration,format_name,bit_rate,size:stream=index,codec_type,codec_name,width,height,pix_fmt,profile,duration,channels,sample_rate,bit_rate,color_transfer,color_primaries,color_space:stream_disposition=default,attached_pic:stream_tags=language,title,BPS,BPS-eng:stream_side_data=rotation:packet=stream_index,pts_time,dts_time",
      "-read_intervals",
      "%+#32",
      "-of",
      "json",
      source,
    ];
    let child;
    try {
      child = spawnProcess(binary, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      reject(
        failure(503, `无法启动媒体探测程序（${error.code || error.message}）`),
      );
      return;
    }
    let stdout = "",
      stderr = "",
      length = 0,
      problem = null;
    const detach = onProcess?.(child);
    const timer = setTimeout(() => {
      problem = failure(504, "媒体探测超时，请稍后重试或检查视频文件");
      child.kill();
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      length += chunk.length;
      if (length > maxOutput) {
        problem = failure(502, "媒体探测输出超过上限");
        child.kill();
      } else stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-4096);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      detach?.();
      reject(
        failure(503, `无法启动媒体探测程序（${error.code || error.message}）`),
      );
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      detach?.();
      if (problem) reject(problem);
      else if (code !== 0)
        reject(
          failure(
            415,
            `无法读取媒体轨道：${stderr.trim().slice(-700) || "文件不完整或格式不支持"}`,
          ),
        );
      else {
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(failure(502, "媒体探测未返回有效数据"));
        }
      }
    });
  });
}

// Find the video keyframe at or before target so copy-mode HLS streams know
// the exact preroll start time even when timestamps are zeroed for Safari HLS.
export function findKeyframeBefore(
  binary,
  source,
  videoIndex,
  target,
  { spawnProcess = spawn, timeoutMs = 2500, maxOutput = 512 * 1024, onProcess } = {},
) {
  if (!binary || !Number.isFinite(target) || target <= 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    const from = Math.max(0, target - 20).toFixed(3);
    const to = (target + 0.25).toFixed(3);
    const args = [
      "-v",
      "error",
      "-analyzeduration",
      "1000000",
      "-probesize",
      "2097152",
      "-select_streams",
      String(videoIndex),
      "-skip_frame",
      "nokey",
      "-read_intervals",
      `${from}%${to}`,
      "-show_entries",
      "packet=pts_time,dts_time,flags",
      "-of",
      "json",
      source,
    ];
    let child;
    try {
      child = spawnProcess(binary, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      resolve(null);
      return;
    }
    let stdout = "",
      length = 0,
      done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      detach?.();
      resolve(value);
    };
    const detach = onProcess?.(child);
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(null);
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      length += chunk.length;
      if (length > maxOutput) {
        try { child.kill(); } catch {}
        finish(null);
      } else stdout += chunk;
    });
    child.stderr.on("data", () => {});
    child.once("error", () => finish(null));
    child.once("close", (code) => {
      if (code !== 0) return finish(null);
      try {
        const parsed = JSON.parse(stdout);
        const keyframes = (parsed.packets || []).filter((packet) => {
          if (!String(packet.flags || "").includes("K")) return false;
          const pts = Number(packet.pts_time);
          return Number.isFinite(pts) && pts <= target + 0.001;
        });
        const chosen = keyframes.at(-1);
        if (!chosen) return finish(null);
        const pts = Number(chosen.pts_time);
        const dts = Number(chosen.dts_time);
        finish(Number.isFinite(dts) && dts >= 0 ? dts : pts);
      } catch {
        finish(null);
      }
    });
  });
}

const TEXT_SUBTITLE_WINDOW_SECONDS = 90;

// Extract subtitles without reading media into memory or creating files.
// A movie can contain many hours of text; both output and process lifetime stay bounded.
export function runSubtitle(
  binary,
  source,
  index,
  {
    spawnProcess = spawn,
    timeoutMs = 15000,
    maxOutput = 8 * 1024 * 1024,
    onProcess,
    bitmapStart = null,
    textStart = null,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const windowStart = bitmapStart ?? textStart;
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      // A seek can retain subtitle packets from before the requested time.
      // Keep their source timestamps so the muxer cannot rebase the window.
      ...(textStart === null ? [] : ["-copyts", "-start_at_zero"]),
      ...(windowStart === null ? [] : ["-ss", String(windowStart)]),
      "-i",
      source,
      ...(bitmapStart === null ? [] : ["-t", "90"]),
      ...(textStart === null ? [] : ["-to", String(textStart + TEXT_SUBTITLE_WINDOW_SECONDS), "-avoid_negative_ts", "disabled"]),
      "-map",
      `0:${index}`,
      "-vn",
      "-an",
      "-c:s",
      bitmapStart === null ? "webvtt" : "copy",
      "-f",
      bitmapStart === null ? "webvtt" : "sup",
      "pipe:1",
    ];
    let child;
    try {
      child = spawnProcess(binary, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      reject(
        failure(503, `无法启动字幕提取程序（${error.code || error.message}）`),
      );
      return;
    }
    const chunks = [];
    let length = 0,
      stderr = "",
      problem = null;
    const detach = onProcess?.(child);
    const timer = setTimeout(() => {
      problem = failure(504, "字幕提取超时，请稍后重试");
      child.kill();
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      length += chunk.length;
      if (length > maxOutput) {
        problem = failure(413, "字幕文件超过大小上限");
        child.kill();
      } else chunks.push(Buffer.from(chunk));
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-4096);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      detach?.();
      reject(
        failure(503, `无法启动字幕提取程序（${error.code || error.message}）`),
      );
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      detach?.();
      if (problem) {
        reject(problem);
        return;
      }
      if (code !== 0) {
        reject(
          failure(
            415,
            `字幕提取失败：${stderr.trim().slice(-700) || "字幕格式不支持"}`,
          ),
        );
        return;
      }
      const output = Buffer.concat(chunks);
      if (bitmapStart !== null) resolve(output);
      else if (!/^\uFEFF?WEBVTT(?:\r?\n|$)/.test(output.toString("utf8", 0, 32)))
        reject(failure(502, "字幕提取未返回有效 WebVTT"));
      else resolve(output);
    });
  });
}

export function shiftWebVTT(buffer, start = 0) {
  if (start === 0) return buffer;
  const parse = (value) => {
    const parts = value.split(":").map(Number);
    return parts.length === 3
      ? parts[0] * 3600 + parts[1] * 60 + parts[2]
      : parts[0] * 60 + parts[1];
  };
  const format = (seconds) => {
    const milliseconds = Math.max(0, Math.round(seconds * 1000));
    return `${String(Math.floor(milliseconds / 3600000)).padStart(2, "0")}:${String(Math.floor(milliseconds / 60000) % 60).padStart(2, "0")}:${String(Math.floor(milliseconds / 1000) % 60).padStart(2, "0")}.${String(milliseconds % 1000).padStart(3, "0")}`;
  };
  const timing =
    /^((?:\d{2,}:)?\d{2}:\d{2}\.\d{3})[ \t]+-->[ \t]+((?:\d{2,}:)?\d{2}:\d{2}\.\d{3})(.*)$/;
  const blocks = buffer.toString("utf8").replace(/\r\n/g, "\n").split(/\n\n+/);
  const shifted = [];
  for (const block of blocks) {
    if (/^(?:NOTE(?:[ \t]|$)|STYLE(?:\n|$)|REGION(?:\n|$))/.test(block)) {
      shifted.push(block);
      continue;
    }
    const lines = block.split("\n"),
      index = lines.findIndex((line) => timing.test(line));
    if (index < 0) {
      shifted.push(block);
      continue;
    }
    const match = timing.exec(lines[index]),
      begin = parse(match[1]),
      end = parse(match[2]);
    if (end <= start) continue;
    lines[index] =
      `${format(Math.max(0, begin - start))} --> ${format(end - start)}${match[3]}`;
    shifted.push(lines.join("\n"));
  }
  return Buffer.from(shifted.join("\n\n").trimEnd() + "\n\n");
}

export class MediaPipeline {
  constructor({
    projectRoot,
    cacheEnabled = () => true,
    verifyMedia,
    spawnProcess = spawn,
    ffmpegPath,
    ffprobePath,
    maxSessions = 4,
    idleMs = 75000,
    readyTimeoutMs = 35000,
    initialBufferSeconds = 4,
    probeTimeoutMs = 25000,
    initialBurst = true,
    subtitleTimeoutMs = 15000,
    artworkThumbnailMinBytes = 120 * 1024,
    artworkMaxWidth = 480,
    artworkTimeoutMs = 10000,
  }) {
    this.projectRoot = projectRoot;
    this.streamRoot = path.resolve(projectRoot, "cache", "streams");
    this.artworkRoot = path.resolve(projectRoot, "cache", "artwork");
    this.tools = resolveMediaTools(projectRoot, { ffmpegPath, ffprobePath });
    this.spawnProcess = spawnProcess;
    this.cacheEnabled = cacheEnabled;
    this.verifyMedia = verifyMedia;
    this.maxSessions = maxSessions;
    this.idleMs = idleMs;
    this.readyTimeoutMs = readyTimeoutMs;
    this.initialBufferSeconds = initialBufferSeconds;
    this.probeTimeoutMs = probeTimeoutMs;
    this.initialBurst = initialBurst;
    this.subtitleTimeoutMs = subtitleTimeoutMs;
    this.artworkThumbnailMinBytes = artworkThumbnailMinBytes;
    this.artworkMaxWidth = artworkMaxWidth;
    this.artworkTimeoutMs = artworkTimeoutMs;
    this.sessions = new Map();
    this.retired = new Set();
    this.probes = new Map();
    this.pendingProbes = new Map();
    this.probeQueue = [];
    this.probeChildren = new Set();
    this.subtitleChildren = new Set();
    this.pendingSubtitles = new Map();
    this.subtitles = new Map();
    this.subtitleBytes = 0;
    this.subtitleGeneration = 0;
    this.probeActive = 0;
    this.artworkChildren = new Set();
    this.pendingArtwork = new Map();
    this.artworkQueue = [];
    this.artworkActive = 0;
    this.artworkGeneration = 0;
    this.closed = false;
    // Startup preserves reusable disk cache; orphaned stream files are removed
    // only when the user explicitly runs the cache cleanup action.
    this.cleanup = fsp.mkdir(this.streamRoot, { recursive: true });
    this.timer = setInterval(
      () => this.sweep().catch(console.error),
      Math.min(10000, idleMs),
    );
    this.timer.unref();
  }
  get capabilities() {
    return {
      transcoding: Boolean(this.tools.ffmpeg && this.tools.ffprobe),
      probing: Boolean(this.tools.ffprobe),
      thumbnails: false,
    };
  }
  async removeDirectory(directory) {
    // Only validated session directories directly below the intended streams root may be deleted.
    const target = path.resolve(directory);
    if (
      path.dirname(target) !== this.streamRoot ||
      !TOKEN.test(path.basename(target))
    )
      throw new Error("拒绝清理无效的流缓存路径");
    await fsp.rm(target, { recursive: true, force: true });
  }
  async removeOrphans() {
    await fsp.mkdir(this.streamRoot, { recursive: true });
    for (const entry of await fsp.readdir(this.streamRoot, {
      withFileTypes: true,
    }))
      if (
        entry.isDirectory() &&
        TOKEN.test(entry.name) &&
        !this.sessions.has(entry.name) &&
        !this.retired.has(entry.name)
      )
        await this.removeDirectory(
          path.join(this.streamRoot, entry.name),
        ).catch(console.error);
  }
  async probe(media) {
    if (this.closed) throw failure(503, "媒体服务正在关闭");
    const id = media.item.id;
    if (this.cacheEnabled() && this.probes.has(id)) return this.probes.get(id);
    if (this.pendingProbes.has(id)) return this.pendingProbes.get(id);
    if (!this.tools.ffprobe)
      throw failure(
        503,
        "缺少 FFprobe。请安装媒体运行依赖，或将 ffprobe 放入 runtime 目录",
      );
    if (this.probeQueue.length >= 12)
      throw failure(429, "等待媒体探测的任务过多，请稍后重试");
    const task = new Promise((resolve, reject) => {
      this.probeQueue.push({ media, resolve, reject });
      this.pumpProbes();
    });
    this.pendingProbes.set(id, task);
    try {
      const result = await task;
      if (this.cacheEnabled()) {
        this.probes.set(id, result);
        while (this.probes.size > 1000)
          this.probes.delete(this.probes.keys().next().value);
      }
      return result;
    } finally {
      this.pendingProbes.delete(id);
    }
  }
  pumpProbes() {
    while (!this.closed && this.probeActive < 2 && this.probeQueue.length) {
      const task = this.probeQueue.shift();
      this.probeActive++;
      runProbe(this.tools.ffprobe, task.media.actual, {
        spawnProcess: this.spawnProcess,
        timeoutMs: this.probeTimeoutMs,
        onProcess: (child) => {
          this.probeChildren.add(child);
          return () => this.probeChildren.delete(child);
        },
      })
        .then(
          (raw) => task.resolve(summarizeProbe(raw, task.media.item.extension)),
          task.reject,
        )
        .catch(task.reject)
        .finally(() => {
          this.probeActive--;
          this.pumpProbes();
        });
    }
  }
  async describe(media) {
    const probe = await this.probe(media);
    return {
      id: media.item.id,
      ...probe,
      qualityOptions: qualityOptions(probe),
      subtitles: probe.subtitles.map((track) => ({
        ...track,
        ...(track.supported ? { windowSeconds: TEXT_SUBTITLE_WINDOW_SECONDS } : {}),
        url: track.supported
          ? `/api/subtitles/${media.item.id}/${track.index}.vtt`
          : track.codec === "hdmv_pgs_subtitle" ? `/api/subtitles/${media.item.id}/${track.index}.sup` : null,
      })),
    };
  }
  async subtitle(media, index, start = 0, from = null) {
    if (this.closed) throw failure(503, "媒体服务正在关闭");
    if (!Number.isSafeInteger(index) || index < 0)
      throw failure(400, "字幕轨道索引无效");
    if (!this.tools.ffmpeg) throw failure(503, "缺少 FFmpeg，无法提取字幕");
    const probe = await this.probe(media);
    if (!Number.isFinite(start) || start < 0 || start > probe.duration)
      throw failure(400, "字幕起始时间无效");
    if (from !== null && (!Number.isFinite(from) || from < 0 || from > probe.duration))
      throw failure(400, "字幕分段起始时间无效");
    const track = probe.subtitles.find((entry) => entry.index === index);
    if (!track) throw failure(404, "字幕轨道不存在");
    if (!track.supported)
      throw failure(415, "该字幕为位图或不支持的格式，暂不能转换为文本字幕");
    await this.verifyMedia?.(media.item.id);
    if (this.closed) throw failure(503, "媒体服务正在关闭");
    const key = from === null ? `${media.item.id}:${index}` : `${media.item.id}:${index}:window:${from}`;
    if (this.cacheEnabled() && this.subtitles.has(key))
      return shiftWebVTT(this.subtitles.get(key), start);
    if (this.pendingSubtitles.has(key))
      return shiftWebVTT(await this.pendingSubtitles.get(key), start);
    if (this.pendingSubtitles.size >= 2)
      throw failure(429, "字幕提取任务过多，请稍后重试");
    const generation = this.subtitleGeneration;
    const task = runSubtitle(this.tools.ffmpeg, media.actual, index, {
      spawnProcess: this.spawnProcess,
      timeoutMs: this.subtitleTimeoutMs,
      textStart: from,
      onProcess: (child) => {
        this.subtitleChildren.add(child);
        return () => this.subtitleChildren.delete(child);
      },
    });
    this.pendingSubtitles.set(key, task);
    try {
      const result = await task;
      await this.verifyMedia?.(media.item.id);
      if (
        !this.closed &&
        this.cacheEnabled() &&
        generation === this.subtitleGeneration
      ) {
        this.subtitles.set(key, result);
        this.subtitleBytes += result.length;
        while (
          this.subtitles.size > 20 ||
          this.subtitleBytes > 16 * 1024 * 1024
        ) {
          const oldest = this.subtitles.keys().next().value;
          this.subtitleBytes -= this.subtitles.get(oldest).length;
          this.subtitles.delete(oldest);
        }
      }
      return shiftWebVTT(result, start);
    } finally {
      this.pendingSubtitles.delete(key);
    }
  }
  async bitmapSubtitle(media, index, start = 0) {
    if (this.closed) throw failure(503, "媒体服务正在关闭");
    if (!Number.isSafeInteger(index) || !Number.isFinite(start) || start < 0) throw failure(400, "字幕参数无效");
    const probe = await this.probe(media);
    if (!probe.subtitles.some(t => t.index === index && t.codec === "hdmv_pgs_subtitle")) throw failure(415, "该字幕不是 PGS 格式");
    if (start >= probe.duration) throw failure(400, "字幕时间超出影片长度");
    if (!this.tools.ffmpeg) throw failure(503, "缺少字幕提取程序");
    if (this.subtitleChildren.size >= 4) throw failure(429, "字幕提取任务过多");
    return runSubtitle(this.tools.ffmpeg, media.actual, index, {
      spawnProcess: this.spawnProcess, bitmapStart: start, timeoutMs: this.subtitleTimeoutMs,
      onProcess: child => { this.subtitleChildren.add(child); return () => this.subtitleChildren.delete(child); },
    });
  }
  async create(media, input = {}) {
    await this.cleanup;
    if (this.closed) throw failure(503, "媒体服务正在关闭");
    if (!this.tools.ffmpeg || !this.tools.ffprobe)
      throw failure(
        503,
        "缺少 FFmpeg/FFprobe，无法生成兼容播放流。请安装依赖或放入 runtime 目录",
      );
    const start = input.start ?? 0,
      rate = input.rate ?? 1;
    const quality = validateQuality(
      input.quality === undefined ? "original" : input.quality,
    );
    if (input.preserveVideo && (quality !== "original" || input.videoMode === "h264" || input.subtitleIndex != null)) throw failure(400, "原画播放禁止视频转码、降清晰度或烧录字幕");
    if (!Number.isFinite(start) || start < 0)
      throw failure(400, "跳转时间必须为非负秒数");
    if (!Number.isFinite(rate) || rate < 0.5 || rate > 5)
      throw failure(400, "播放速率必须在 0.5～5.0 之间");
    if (
      input.videoMode !== undefined &&
      !["copy", "h264"].includes(input.videoMode)
    )
      throw failure(400, "视频兼容模式无效");
    if (
      input.audioIndex !== undefined &&
      (!Number.isSafeInteger(input.audioIndex) || input.audioIndex < 0)
    )
      throw failure(400, "音轨索引无效");
    if (this.sessions.size >= this.maxSessions)
      throw failure(
        429,
        `最多同时生成 ${this.maxSessions} 路兼容流，请关闭其他播放页后重试`,
      );
    const token = crypto.randomBytes(16).toString("hex"),
      directory = path.join(this.streamRoot, token);
    const session = {
      token,
      id: media.item.id,
      directory,
      child: null,
      lastAccess: Date.now(),
      inflight: 0,
      ended: false,
      stopping: null,
      deferred: false,
      stderr: "",
      failure: null,
    };
    this.sessions.set(token, session);
    try {
      let probe = await this.probe(media);
      if (input.audioIndex !== undefined) {
        const audio = probe.audios.find(
          (track) => track.index === input.audioIndex,
        );
        if (!audio) throw failure(400, "所选音轨不存在");
        probe = { ...probe, audio };
      }
      if (start >= probe.duration)
        throw failure(400, "跳转时间超出了视频总时长");
      const subtitleIndex = input.subtitleIndex ?? null;
      if (subtitleIndex !== null && (!Number.isSafeInteger(subtitleIndex) || !probe.subtitles.some(t => t.index === subtitleIndex && t.bitmap))) throw failure(400, "所选图像字幕不存在或格式不支持");
      const videoMode = subtitleIndex !== null ? "h264" :
        input.preserveVideo ? "copy" : quality === "original"
          ? input.videoMode || probe.recommendedVideoMode
          : "h264";
      if (videoMode === "copy" && !["h264", "hevc"].includes(probe.video.codec))
        throw failure(415, "该视频编码需要 H.264 兼容转码");
      const sourceTimeline = input.sourceTimeline === true && start > 0 &&
        videoMode === "copy" && probe.format.split(",").includes("matroska");
      const keyframeOffset = !sourceTimeline && start > 0 && videoMode === "copy"
        ? await findKeyframeBefore(this.tools.ffprobe, media.actual, probe.video.index, start, {
            spawnProcess: this.spawnProcess,
            onProcess: (child) => {
              this.probeChildren.add(child);
              return () => this.probeChildren.delete(child);
            },
          })
        : null;
      const separateAudio = /(^|,)(mov|mp4|m4a|3gp|3g2|mj2)(,|$)/.test(probe.format || "") &&
        probe.video.repairTimestamps && probe.audio;
      const seekStart = separateAudio && keyframeOffset !== null ? keyframeOffset : start;
      await this.verifyMedia?.(media.item.id);
      if (this.closed || !this.sessions.has(token))
        throw failure(503, "播放任务已取消");
      await fsp.mkdir(directory, { recursive: true });
      const args = buildFFmpegArguments({
        source: media.actual,
        outputDirectory: directory,
        probe,
        start: seekStart,
        videoMode,
        rate,
        quality,
        initialBurst: this.initialBurst,
        subtitleIndex,
        sourceTimeline,
      });
      session.child = this.spawnProcess(this.tools.ffmpeg, args, {
        // FFmpeg resolves the fMP4 init filename against cwd, even when the
        // playlist and segment paths are absolute. Keep every session isolated.
        cwd: directory,
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe"],
      });
      session.closed = new Promise((resolve) => {
        session.child.once("error", (error) => {
          session.failure = failure(
            503,
            `无法启动兼容播放程序（${error.code || error.message}）`,
          );
        });
        session.child.once("close", (code) => {
          session.ended = true;
          if (code !== 0 && !session.stopping)
            session.failure ||= failure(
              502,
              `兼容流生成失败：${session.stderr.trim().slice(-900) || `FFmpeg 退出码 ${code}`}`,
            );
          resolve();
        });
      });
      session.child.stderr.on("data", (chunk) => {
        session.stderr = (session.stderr + chunk).slice(-8192);
      });
      const until = Date.now() + this.readyTimeoutMs;
      let ready = false;
      let offset = sourceTimeline ? null : (keyframeOffset !== null ? keyframeOffset : start);
      while (Date.now() < until) {
        if (session.failure) throw session.failure;
        try {
          const manifest = await fsp.readFile(
            path.join(directory, "index.m3u8"),
            "utf8",
          );
          const segment = manifest
            .split(/\r?\n/)
            .find((line) => /^seg_\d+\.m4s$/.test(line));
          const bufferedParts = [...manifest.matchAll(/#EXTINF:([\d.]+)/g)];
          const bufferedSeconds = bufferedParts.reduce((seconds, entry) => seconds + Number(entry[1]), 0);
          if (offset === null) {
            const init = await fsp.readFile(path.join(directory, "init.mp4"));
            offset = fragmentSourceOffset(init);
          }
          const preroll = Math.max(0, start - offset);
          const enoughBuffer = (bufferedParts.length >= 2 && bufferedSeconds >= Math.min(preroll + this.initialBufferSeconds, probe.duration - offset))
            || manifest.includes("#EXT-X-ENDLIST");
          if (segment && enoughBuffer) {
            await fsp.access(path.join(directory, segment));
            await fsp.access(path.join(directory, "init.mp4"));
            ready = true;
            break;
          }
        } catch {}
        if (session.ended) break;
        await delay(20);
      }
      if (!ready)
        throw (
          session.failure ||
          failure(
            504,
            "兼容流准备超时，视频可能需要 H.264 兼容模式或当前电脑转码速度不足",
          )
        );
      session.lastAccess = Date.now();
      return {
        sessionId: token,
        url: `/hls/${token}/index.m3u8`,
        offset,
        ...(sourceTimeline ? { sourceTimeline } : {}),
        duration: probe.duration,
        mode: "hls",
        videoMode,
        rate,
        quality,
        output: qualityOutput(probe, quality, videoMode),
        video: probe.video,
        audio: probe.audio,
        description: `${videoMode === "copy" ? "原画转封装" : "H.264 兼容画质"}${probe.audio ? " · AAC 双声道音频" : " · 无音轨"}`,
      };
    } catch (error) {
      await this.stop(token);
      throw error;
    }
  }
  async resource(token, name) {
    if (!TOKEN.test(token) || !PART.test(name))
      throw failure(404, "播放分片不存在");
    const session = this.sessions.get(token);
    if (!session || session.stopping)
      throw failure(410, "播放会话已结束，请重新播放");
    try {
      await this.verifyMedia?.(session.id);
    } catch (error) {
      await this.stop(token);
      throw error;
    }
    if (session.failure) throw session.failure;
    session.lastAccess = Date.now();
    let handle;
    try {
      handle = await fsp.open(path.join(session.directory, name), "r");
      const stat = await handle.stat();
      session.inflight++;
      return {
        handle,
        size: stat.size,
        type: name.endsWith(".m3u8")
          ? "application/vnd.apple.mpegurl"
          : "video/mp4",
        release: () => {
          if (handle) {
            handle.close().catch(() => {});
            handle = null;
            session.inflight--;
            if (session.stopping && !session.inflight)
              this.dispose(session).catch(console.error);
          }
        },
      };
    } catch {
      await handle?.close().catch(() => {});
      throw failure(404, "播放分片尚未就绪或已过期，请重新跳转");
    }
  }
  async dispose(session) {
    if (session.inflight || (!session.ended && session.child)) {
      session.deferred = true;
      return;
    }
    await this.removeDirectory(session.directory).catch((error) =>
      console.warn("临时播放缓存暂未释放", error.message),
    );
    this.retired.delete(session.token);
  }
  async stop(token) {
    if (!TOKEN.test(token || "")) throw failure(400, "播放会话标识无效");
    const session = this.sessions.get(token);
    if (!session) return { closed: true };
    if (session.stopping) {
      await session.stopping;
      return { closed: true };
    }
    session.stopping = (async () => {
      if (session.child && !session.ended) {
        session.child.kill("SIGTERM");
        const force = setTimeout(() => {
          if (!session.ended) session.child.kill("SIGKILL");
        }, 2500);
        force.unref();
        await session.closed;
        clearTimeout(force);
      }
      session.ended = true;
      if (session.inflight) this.retired.add(token);
      await this.dispose(session);
      this.sessions.delete(token);
    })();
    await session.stopping;
    return { closed: true };
  }
  async sweep() {
    const now = Date.now();
    await Promise.all(
      [...this.sessions.values()]
        .filter(
          (session) =>
            !session.inflight && now - session.lastAccess > this.idleMs,
        )
        .map((session) => this.stop(session.token)),
    );
  }
  artworkKey(sourcePath, stat, maxWidth = this.artworkMaxWidth) {
    return crypto
      .createHash("sha256")
      .update(
        `${sourcePath}|${stat.size}|${Math.trunc(stat.mtimeMs)}|w${maxWidth}`,
      )
      .digest("hex")
      .slice(0, 24);
  }
  async artworkThumbnail(sourcePath, stat, { maxWidth = this.artworkMaxWidth } = {}) {
    if (
      this.closed ||
      !this.tools.ffmpeg ||
      !stat ||
      stat.size <= this.artworkThumbnailMinBytes
    ) {
      return null;
    }
    const key = this.artworkKey(sourcePath, stat, maxWidth);
    const target = path.join(this.artworkRoot, `${key}.jpg`);
    try {
      const cached = await fsp.stat(target);
      if (cached.isFile() && cached.size > 0 && cached.size < stat.size) {
        return {
          file: target,
          size: cached.size,
          contentType: "image/jpeg",
          etag: `"${key}-t"`,
        };
      }
    } catch {}
    if (this.pendingArtwork.has(key)) return this.pendingArtwork.get(key);
    const generation = this.artworkGeneration;
    const task = new Promise((resolve) => {
      this.artworkQueue.push({
        key,
        target,
        sourcePath,
        sourceSize: stat.size,
        maxWidth,
        generation,
        resolve,
      });
      this.pumpArtwork();
    });
    this.pendingArtwork.set(key, task);
    try {
      return await task;
    } finally {
      this.pendingArtwork.delete(key);
    }
  }
  pumpArtwork() {
    while (!this.closed && this.artworkActive < 3 && this.artworkQueue.length) {
      const task = this.artworkQueue.shift();
      this.artworkActive++;
      this.buildArtworkThumbnail(task)
        .then(task.resolve, () => task.resolve(null))
        .finally(() => {
          this.artworkActive--;
          this.pumpArtwork();
        });
    }
  }
  async buildArtworkThumbnail({ key, target, sourcePath, sourceSize, maxWidth = this.artworkMaxWidth, generation }) {
    if (this.closed || generation !== this.artworkGeneration) {
      return null;
    }
    await fsp.mkdir(this.artworkRoot, { recursive: true });
    const temp = `${target}.${crypto.randomUUID()}.tmp.jpg`;
    const args = [
      "-hide_banner",
      "-nostdin",
      "-loglevel",
      "error",
      "-y",
      "-i",
      sourcePath,
      "-frames:v",
      "1",
      "-vf",
      `scale='min(${maxWidth},iw)':-2:flags=lanczos`,
      "-q:v",
      "4",
      temp,
    ];
    try {
      await new Promise((resolve, reject) => {
        const child = this.spawnProcess(this.tools.ffmpeg, args, {
          windowsHide: true,
          stdio: ["ignore", "ignore", "pipe"],
        });
        this.artworkChildren.add(child);
        let settled = false;
        const finish = (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.artworkChildren.delete(child);
          err ? reject(err) : resolve();
        };
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          finish(new Error("缩略图生成超时"));
        }, this.artworkTimeoutMs);
        timer.unref();
        child.once("error", finish);
        child.once("close", (code) => {
          code === 0 ? finish(null) : finish(new Error(`ffmpeg exit ${code}`));
        });
      });
      if (this.closed || generation !== this.artworkGeneration) {
        await fsp.rm(temp, { force: true }).catch(() => {});
        return null;
      }
      const generated = await fsp.stat(temp);
      if (!generated.isFile() || generated.size <= 0 || generated.size >= sourceSize) {
        await fsp.rm(temp, { force: true }).catch(() => {});
        return null;
      }
      await fsp.rename(temp, target);
      return {
        file: target,
        size: generated.size,
        contentType: "image/jpeg",
        etag: `"${key}-t"`,
      };
    } catch {
      await fsp.rm(temp, { force: true }).catch(() => {});
      return null;
    }
  }
  async pruneArtworkCache(validKeys) {
    if (!(validKeys instanceof Set)) return 0;
    let entries;
    try {
      entries = await fsp.readdir(this.artworkRoot, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return 0;
      throw error;
    }
    let removed = 0;
    let remaining = 0;
    for (const entry of entries) {
      const fullPath = path.join(this.artworkRoot, entry.name);
      const match = /^([a-f0-9]{24})\.jpg$/.exec(entry.name);
      if (entry.isFile() && match && validKeys.has(match[1])) {
        remaining++;
        continue;
      }
      await fsp.rm(fullPath, { recursive: true, force: true }).catch(() => {});
      removed++;
    }
    if (remaining === 0) {
      await fsp.rmdir(this.artworkRoot).catch(() => {});
    }
    return removed;
  }
  async clearCache({ validArtworkKeys = null } = {}) {
    this.probes.clear();
    this.subtitles.clear();
    this.subtitleBytes = 0;
    this.subtitleGeneration++;
    let deferred = 0;
    for (const session of this.sessions.values()) {
      session.deferred = true;
      deferred++;
    }
    await this.cleanup;
    let artworkRemoved = 0;
    if (validArtworkKeys instanceof Set) {
      await Promise.allSettled([...this.pendingArtwork.values()]);
      artworkRemoved = await this.pruneArtworkCache(validArtworkKeys);
    }
    await this.removeOrphans();
    return { deferred, artworkRemoved };
  }
  async close() {
    this.closed = true;
    clearInterval(this.timer);
    for (const task of this.probeQueue.splice(0))
      task.reject(failure(503, "媒体服务正在关闭"));
    for (const task of this.artworkQueue.splice(0)) task.resolve(null);
    for (const child of this.probeChildren) child.kill();
    for (const child of this.subtitleChildren) child.kill();
    for (const child of this.artworkChildren) child.kill();
    await Promise.all(
      [...this.sessions.keys()].map((token) => this.stop(token)),
    );
    await Promise.allSettled([...this.pendingProbes.values()]);
    await Promise.allSettled([...this.pendingSubtitles.values()]);
    await Promise.allSettled([...this.pendingArtwork.values()]);
    this.subtitles.clear();
    this.subtitleBytes = 0;
    await this.cleanup;
  }
}
