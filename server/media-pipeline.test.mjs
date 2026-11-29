import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  MediaPipeline,
  summarizeProbe,
  buildFFmpegArguments,
  runProbe,
  findKeyframeBefore,
  runSubtitle,
  shiftWebVTT,
  QUALITY_PROFILES,
  qualityOptions,
  qualityOutput,
} from "./media-pipeline.mjs";

test("bitmap subtitles scale and tone-map video before compositing at output resolution", () => {
  const probe = summarizeProbe({format: {duration: "120", format_name: "matroska"}, streams: [
    {index: 0, codec_type: "video", codec_name: "hevc", width: 3840, height: 2160, color_transfer: "smpte2084", color_primaries: "bt2020", color_space: "bt2020nc"},
    {index: 5, codec_type: "subtitle", codec_name: "hdmv_pgs_subtitle", tags: {language: "chi"}},
  ]}, "mkv");
  assert.equal(probe.subtitles[0].bitmap, true);
  const args = buildFFmpegArguments({source: "movie.mkv", outputDirectory: "out", probe, start: 0, rate: 1, videoMode: "copy", subtitleIndex: 5, quality: "720p"});
  const graph = args[args.indexOf("-filter_complex") + 1];
  assert.ok(graph.indexOf("tonemap=") < graph.indexOf("overlay="));
  assert.match(graph, /\[0:5\]scale=1280:720/);
  assert.equal(args[args.indexOf("-c:v") + 1], "libx264");
  assert.equal(args[args.indexOf("-preset") + 1], "ultrafast");
  assert.equal(args.includes("-vf"), false);
});

test("source-quality policy rejects lossy requests and keeps original HDR video untouched", async t => {
  const {pipeline,media,calls} = await fixture(t);
  for (const input of [{quality:"720p"},{videoMode:"h264"},{subtitleIndex:5}]) {
    await assert.rejects(pipeline.create(media, {...input,preserveVideo:true}), /禁止视频转码/);
  }
  const session = await pipeline.create(media,{preserveVideo:true,quality:"original",videoMode:"copy"});
  const args = calls.find(c => c.args.includes("-hls_time")).args;
  assert.equal(args[args.indexOf("-c:v") + 1], "copy");
  assert.equal(args.includes("-vf"), false);
  assert.equal(args.includes("-filter_complex"), false);
  assert.equal(session.output.width, 3840);
  assert.equal(session.output.height, 2160);
  await pipeline.stop(session.sessionId);
});

test("HLS startup waits for a playable buffer instead of releasing the first fragment", async t => {
  const {pipeline,media} = await fixture(t,{initialBufferSeconds:12});
  let ready = false;
  const pending = pipeline.create(media,{preserveVideo:true}).then(value=>{ready=true;return value;});
  await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(ready,false);
  const session = [...pipeline.sessions.values()][0];
  await fs.writeFile(path.join(session.directory,"seg_000001.m4s"),"fragment2");
  await fs.writeFile(path.join(session.directory,"index.m3u8"),'#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:8.0,\nseg_000000.m4s\n#EXTINF:8.0,\nseg_000001.m4s\n');
  const stream=await pending;
  assert.equal(stream.videoMode,"copy");
  await pipeline.stop(stream.sessionId);
});

const rawProbe = ({
  video = "hevc",
  audio = "truehd",
  duration = "10949.462",
} = {}) => ({
  format: { duration, format_name: "matroska,webm" },
  streams: [
    {
      index: 0,
      codec_type: "video",
      codec_name: video,
      width: 3840,
      height: 2160,
      pix_fmt: "yuv420p",
    },
    {
      index: 1,
      codec_type: "audio",
      codec_name: audio,
      channels: 8,
      sample_rate: "48000",
      disposition: { default: 1 },
      tags: { language: "eng" },
    },
  ],
});
function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stopped = false;
  child.kill = () => {
    if (!child.stopped) {
      child.stopped = true;
      setTimeout(() => child.emit("close", null), 5);
    }
    return true;
  };
  return child;
}
async function fixture(t, options = {}) {
  const { probeRaw = rawProbe(), ...pipelineOptions } = options;
  const projectRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "media-pipeline-test-"),
  );
  const source = path.join(projectRoot, "电影.mkv");
  await fs.writeFile(source, "original video");
  const media = { item: { id: "media-id", extension: "mkv" }, actual: source };
  const children = [],
    calls = [];
  let activeProbes = 0,
    maximumProbes = 0,
    verified = true;
  const spawnProcess = (binary, args, config) => {
    const child = fakeChild();
    children.push(child);
    calls.push({ binary, args, config, child });
    if (args.includes("-show_entries")) {
      activeProbes++;
      maximumProbes = Math.max(maximumProbes, activeProbes);
      setTimeout(() => {
        if (!child.stopped) {
          child.stdout.emit("data", Buffer.from(JSON.stringify(probeRaw)));
          activeProbes--;
          child.emit("close", 0);
        }
      }, 20);
    } else if (args.includes("pipe:1")) {
      setTimeout(() => {
        if (!child.stopped) {
          child.stdout.emit(
            "data",
            Buffer.from(
              "WEBVTT\n\nfirst\n00:00:01.000 --> 00:00:04.000\n你好世界\n\n00:00:10.000 --> 00:00:15.000\n第二句\n",
            ),
          );
          child.emit("close", 0);
        }
      }, 15);
    } else {
      const output = path.dirname(args.at(-1));
      setTimeout(async () => {
        if (!child.stopped) {
          await fs.writeFile(path.join(output, "init.mp4"), "init");
          await fs.writeFile(path.join(output, "seg_000000.m4s"), "fragment");
          await fs.writeFile(path.join(output, "seg_000001.m4s"), "fragment2");
          await fs.writeFile(
            path.join(output, "index.m3u8"),
            '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4.0,\nseg_000000.m4s\n#EXTINF:4.0,\nseg_000001.m4s\n',
          );
        }
      }, 5);
    }
    return child;
  };
  const pipeline = new MediaPipeline({
    projectRoot,
    ffmpegPath: process.execPath,
    ffprobePath: process.execPath,
    spawnProcess,
    verifyMedia: async () => {
      if (!verified)
        throw Object.assign(new Error("stale media"), { status: 409 });
    },
    readyTimeoutMs: 1000,
    ...pipelineOptions,
  });
  t.after(async () => {
    await pipeline.close();
    await fs.rm(projectRoot, { recursive: true, force: true });
  });
  return {
    pipeline,
    media,
    calls,
    children,
    get maximumProbes() {
      return maximumProbes;
    },
    invalidate: () => {
      verified = false;
    },
  };
}

test("probe chooses safe direct codecs and converts MKV/TS audio through HLS", () => {
  const mkv = summarizeProbe(rawProbe(), "mkv");
  assert.equal(mkv.mode, "hls");
  assert.equal(mkv.duration, 10949.462);
  assert.equal(mkv.recommendedVideoMode, "copy");
  assert.equal(mkv.audio.codec, "truehd");
  assert.equal(
    summarizeProbe(rawProbe({ video: "h264", audio: "aac" }), "mp4").mode,
    "direct",
  );
  assert.equal(
    summarizeProbe(rawProbe({ video: "h264", audio: "ac3" }), "ts").mode,
    "hls",
  );
  assert.equal(
    summarizeProbe(rawProbe({ video: "h264", audio: "dts" }), "mp4").mode,
    "hls",
  );
  assert.equal(
    summarizeProbe(rawProbe({ video: "vp9", audio: "opus" }), "webm").mode,
    "direct",
  );
  assert.equal(
    summarizeProbe(rawProbe({ video: "mpeg2video" }), "mpeg")
      .recommendedVideoMode,
    "h264",
  );
  assert.throws(() => summarizeProbe({ streams: [] }, "mkv"), { status: 415 });
});

test("HEVC Main10 MP4 with AAC bypasses remux even when source decode timestamps are abnormal", () => {
  const raw=rawProbe({video:"hevc",audio:"aac"});
  raw.streams[0].pix_fmt="yuv420p10le";
  raw.packets=[{stream_index:0,pts_time:"0",dts_time:"-340.4595"}];
  const info=summarizeProbe(raw,"mp4");
  assert.equal(info.mode,"direct");
  assert.equal(info.video.repairTimestamps,true);
  assert.equal(info.video.width,3840);
  assert.equal(summarizeProbe(raw,"mkv").mode,"hls");
  raw.streams[0].codec_name="h264";
  assert.equal(summarizeProbe(raw,"mp4").mode,"hls");
});

test("FFmpeg arguments preserve source video, convert selected audio, bound output, and pace requested rate", () => {
  const probe = summarizeProbe(rawProbe(), "mkv");
  const args = buildFFmpegArguments({
    source: "D:\\电影.mkv",
    outputDirectory: "cache/streams/token",
    probe,
    start: 5538,
    videoMode: "copy",
    rate: 5,
    initialBurst: true,
  });
  assert.equal(args[args.indexOf("-c:v") + 1], "copy");
  assert.equal(args[args.indexOf("-tag:v") + 1], "hvc1");
  assert.equal(args[args.indexOf("-c:a") + 1], "aac");
  assert.equal(args[args.indexOf("-ac") + 1], "2");
  assert.equal(args[args.indexOf("-readrate") + 1], "5");
  assert.equal(args[args.indexOf("-ss") + 1], "5538.000");
  assert.equal(args[args.indexOf("-hls_list_size") + 1], "90");
  assert.equal(args[args.indexOf("-hls_time") + 1], "2");
  assert.equal(args[args.indexOf("-analyzeduration") + 1], "1000000");
  assert.equal(args[args.indexOf("-probesize") + 1], "2097152");
  assert.match(args[args.indexOf("-hls_flags") + 1], /delete_segments/);
  assert.equal(args[args.indexOf("-hls_segment_type") + 1], "fmp4");
  assert.equal(args[args.indexOf("-readrate_initial_burst") + 1], "36");
  const transcode = buildFFmpegArguments({
    source: "x",
    outputDirectory: "tmp",
    probe,
    start: 0,
    videoMode: "h264",
    rate: 1,
  });
  assert.equal(transcode[transcode.indexOf("-c:v") + 1], "libx264");
  assert.match(transcode[transcode.indexOf("-vf") + 1], /1920/);
  assert.match(transcode[transcode.indexOf("-vf") + 1], /1080/);
});

test("MP4 decode timestamp offsets use separately paced readers and preserve original video", () => {
  for (const offset of [340.4595, 2.1215, 0.953667]) {
    const raw = rawProbe({ audio: "aac" });
    raw.format.format_name = "mov,mp4,m4a,3gp,3g2,mj2";
    raw.packets = [{stream_index: 0, pts_time: "0", dts_time: String(-offset)}];
    const probe = summarizeProbe(raw, "mp4");
    assert.equal(probe.video.repairTimestamps, true);
    const args = buildFFmpegArguments({source: "movie.mp4", outputDirectory: "tmp", probe, start: 120, videoMode: "copy", rate: 1.5});
    assert.equal(args[args.indexOf("-fflags") + 1], "+igndts");
    assert.equal(args.filter(value => value === "-i").length, 2);
    assert.equal(args.filter(value => value === "1.5").length, 2);
    assert.equal(args.filter(value => value === "120.000").length, 2);
    assert.deepEqual(args.flatMap((value, index) => value === "-map" ? [args[index + 1]] : []), ["0:0", "1:1"]);
    assert.equal(args[args.indexOf("-c:v") + 1], "copy");
  }
  const raw = rawProbe({ video: "h264", audio: "aac" });
  raw.format.format_name = "mov,mp4,m4a,3gp,3g2,mj2";
  raw.packets = [{stream_index: 0, pts_time: "0", dts_time: "-0.083"}];
  const probe = summarizeProbe(raw, "mp4");
  assert.equal(probe.video.repairTimestamps, false);
  const args = buildFFmpegArguments({source: "movie.mp4", outputDirectory: "tmp", probe, start: 0, videoMode: "h264", rate: 1});
  assert.equal(args.filter(value => value === "-i").length, 1);
  assert.equal(args[args.indexOf("-c:v") + 1], "libx264");
});

test("probe output and elapsed time are bounded, and failures stop subprocesses", async () => {
  let child;
  const spawnProcess = () => {
    child = fakeChild();
    setTimeout(() => child.stdout.emit("data", Buffer.alloc(100)), 2);
    return child;
  };
  await assert.rejects(
    runProbe("fake", "source", { spawnProcess, maxOutput: 10 }),
    { status: 502 },
  );
  assert.equal(child.stopped, true);
  const timeoutSpawn = () => {
    child = fakeChild();
    return child;
  };
  await assert.rejects(
    runProbe("fake", "source", { spawnProcess: timeoutSpawn, timeoutMs: 10 }),
    { status: 504 },
  );
  assert.equal(child.stopped, true);
});

test("probe queue runs at most two processes, deduplicates active IDs and clears metadata cache", async (t) => {
  const context = await fixture(t),
    { pipeline, media, calls } = context;
  const tasks = [
    pipeline.describe(media),
    pipeline.describe(media),
    pipeline.describe({ ...media, item: { ...media.item, id: "two" } }),
    pipeline.describe({ ...media, item: { ...media.item, id: "three" } }),
  ];
  await Promise.all(tasks);
  assert.equal(calls.length, 3);
  assert.equal(context.maximumProbes, 2);
  await pipeline.describe(media);
  assert.equal(calls.length, 3);
  await pipeline.clearCache();
  await pipeline.describe(media);
  assert.equal(calls.length, 4);
});

test("independent HLS sessions protect live files during cache clear and await child close on stop", async (t) => {
  const { pipeline, media, calls } = await fixture(t, { maxSessions: 2 });
  const first = await pipeline.create(media, {
    start: 30,
    videoMode: "copy",
    rate: 1.5,
  });
  const second = await pipeline.create(media, { start: 80, rate: 1 });
  assert.notEqual(first.sessionId, second.sessionId);
  assert.equal(first.offset, 30);
  assert.equal(first.rate, 1.5);
  const firstProcess = calls.find((call) =>
    call.args.at(-1).includes(first.sessionId),
  );
  assert.equal(
    firstProcess.config.cwd,
    path.join(pipeline.streamRoot, first.sessionId),
  );
  assert.equal(
    firstProcess.args[firstProcess.args.indexOf("-readrate_initial_burst") + 1],
    "36",
  );
  await assert.rejects(pipeline.create(media), { status: 429 });
  const segment = await pipeline.resource(first.sessionId, "seg_000000.m4s");
  const clear = await pipeline.clearCache();
  assert.equal(clear.deferred, 2);
  assert.equal(
    calls
      .filter((call) => !call.args.includes("-show_entries"))
      .every((call) => !call.child.stopped),
    true,
  );
  await pipeline.stop(first.sessionId);
  const firstChild = calls.find((call) =>
    call.args.at(-1).includes(first.sessionId),
  ).child;
  assert.equal(firstChild.stopped, true);
  assert.equal(await segment.handle.readFile("utf8"), "fragment");
  segment.release();
  assert.equal(await fs.readFile(media.actual, "utf8"), "original video");
  await assert.rejects(pipeline.resource(first.sessionId, "index.m3u8"), {
    status: 410,
  });
  const third = await pipeline.create(media, { start: 90 });
  assert.ok(third.sessionId);
});

test("stale media, traversal, invalid rate/time and idle sessions are rejected or cleaned safely", async (t) => {
  const { pipeline, media, invalidate } = await fixture(t, { idleMs: 1000 });
  for (const input of [
    { start: -1 },
    { rate: 20 },
    { videoMode: "invalid" },
    { start: 20000 },
  ])
    await assert.rejects(pipeline.create(media, input), { status: 400 });
  const session = await pipeline.create(media);
  await assert.rejects(
    pipeline.resource(session.sessionId, "../settings.json"),
    { status: 404 },
  );
  invalidate();
  await assert.rejects(pipeline.resource(session.sessionId, "index.m3u8"), {
    status: 409,
  });
  assert.equal(pipeline.sessions.size, 0);
  const idle = await fixture(t, { idleMs: 1000 });
  const old = await idle.pipeline.create(idle.media);
  idle.pipeline.sessions.get(old.sessionId).lastAccess = 0;
  await idle.pipeline.sweep();
  assert.equal(idle.pipeline.sessions.size, 0);
});

test("cache disabled still supports active transient streams and does not retain reusable probes", async (t) => {
  const { pipeline, media, calls } = await fixture(t, {
    cacheEnabled: () => false,
  });
  await pipeline.describe(media);
  await pipeline.describe(media);
  assert.equal(calls.length, 2);
  assert.equal(pipeline.probes.size, 0);
  const session = await pipeline.create(media);
  const manifest = await pipeline.resource(session.sessionId, "index.m3u8");
  assert.equal(manifest.type, "application/vnd.apple.mpegurl");
  manifest.release();
  await pipeline.stop(session.sessionId);
  await assert.rejects(
    fs.access(path.join(pipeline.streamRoot, session.sessionId)),
  );
});

const multiTrackProbe = () => {
  const raw = rawProbe();
  raw.streams.push(
    {
      index: 2,
      codec_type: "audio",
      codec_name: "ac3",
      channels: 6,
      sample_rate: "48000",
      tags: { language: "zho", title: "国语" },
    },
    {
      index: 3,
      codec_type: "subtitle",
      codec_name: "subrip",
      tags: { language: "zho", title: "中文" },
      disposition: { default: 1 },
    },
    {
      index: 4,
      codec_type: "subtitle",
      codec_name: "hdmv_pgs_subtitle",
      tags: { language: "eng" },
    },
  );
  return raw;
};

test("TV track metadata lists audio/text/bitmap tracks and selected audio never mutates cached defaults", async (t) => {
  const { pipeline, media, calls } = await fixture(t, {
    probeRaw: multiTrackProbe(),
  });
  const description = await pipeline.describe(media);
  assert.equal(description.audio.index, 1);
  assert.deepEqual(
    description.audios.map((track) => track.index),
    [1, 2],
  );
  assert.equal(description.audios[1].title, "国语");
  assert.equal(description.subtitles[0].supported, true);
  assert.equal(description.subtitles[0].url, "/api/subtitles/media-id/3.vtt");
  assert.equal(description.subtitles[1].supported, false);
  assert.equal(description.subtitles[1].url, "/api/subtitles/media-id/4.sup");
  const session = await pipeline.create(media, {
    audioIndex: 2,
    start: 50,
    rate: 2,
    videoMode: "copy",
  });
  assert.equal(session.audio.index, 2);
  assert.equal(session.rate, 2);
  assert.equal(session.offset, 50);
  const args = calls.find((call) =>
    call.args.at(-1).includes(session.sessionId),
  ).args;
  assert.ok(
    args.some((value, index) => value === "-map" && args[index + 1] === "0:2"),
  );
  assert.equal((await pipeline.describe(media)).audio.index, 1);
  await pipeline.stop(session.sessionId);
  for (const audioIndex of [0, 3, 99, -1, 1.5, "2", null])
    await assert.rejects(pipeline.create(media, { audioIndex }), {
      status: 400,
    });
  assert.equal(pipeline.sessions.size, 0);
});

test("text subtitles are extracted once, shifted from cached full timeline, bounded, and cleared with cache", async (t) => {
  const { pipeline, media, calls, invalidate } = await fixture(t, {
    probeRaw: multiTrackProbe(),
  });
  const [first, second] = await Promise.all([
    pipeline.subtitle(media, 3),
    pipeline.subtitle(media, 3, 2),
  ]);
  assert.match(first.toString(), /你好世界/);
  assert.match(second.toString(), /00:00:00\.000 --> 00:00:02\.000/);
  assert.match(second.toString(), /00:00:08\.000 --> 00:00:13\.000/);
  assert.equal(calls.filter((call) => call.args.includes("pipe:1")).length, 1);
  const args = calls.find((call) => call.args.includes("pipe:1")).args;
  assert.equal(args[args.indexOf("-map") + 1], "0:3");
  assert.match(
    (await pipeline.subtitle(media, 3, 5)).toString(),
    /00:00:05\.000 --> 00:00:10\.000/,
  );
  assert.doesNotMatch(
    (await pipeline.subtitle(media, 3, 5)).toString(),
    /你好世界/,
  );
  await assert.rejects(pipeline.subtitle(media, 4), { status: 415 });
  await assert.rejects(pipeline.subtitle(media, 1), { status: 404 });
  for (const start of [-1, NaN, Infinity, 20000])
    await assert.rejects(pipeline.subtitle(media, 3, start), { status: 400 });
  await pipeline.clearCache();
  assert.equal(pipeline.subtitleBytes, 0);
  assert.equal(pipeline.subtitles.size, 0);
  await pipeline.subtitle(media, 3);
  assert.equal(calls.filter((call) => call.args.includes("pipe:1")).length, 2);
  invalidate();
  await assert.rejects(pipeline.subtitle(media, 3), { status: 409 });
});

test("WebVTT seek offsets preserve cue IDs/settings/styles and filter cues before session start", () => {
  const source = Buffer.from(
    "WEBVTT\n\nSTYLE\n::cue { color: white; }\n\nNOTE time is kept\n00:00:01.000 --> 00:00:02.000\n\none\n00:00:01.000 --> 00:00:04.000 align:start\nHello\n\ntwo\n01:00:00.000 --> 01:00:05.000\nLater\n\n",
  );
  const output = shiftWebVTT(source, 3).toString();
  assert.match(output, /STYLE\n::cue \{ color: white; \}/);
  assert.match(output, /NOTE time is kept\n00:00:01\.000 --> 00:00:02\.000/);
  assert.match(
    output,
    /one\n00:00:00\.000 --> 00:00:01\.000 align:start\nHello/,
  );
  assert.match(output, /00:59:57\.000 --> 01:00:02\.000/);
  assert.equal(shiftWebVTT(source, 0), source);
});

test("subtitle extractor enforces output/time limits, validates WebVTT and closes child processes", async () => {
  let child;
  const noisy = () => {
    child = fakeChild();
    setImmediate(() => child.stdout.emit("data", Buffer.alloc(100)));
    return child;
  };
  await assert.rejects(
    runSubtitle("fake", "source", 3, { spawnProcess: noisy, maxOutput: 10 }),
    { status: 413 },
  );
  assert.equal(child.stopped, true);
  await assert.rejects(
    runSubtitle("fake", "source", 3, {
      spawnProcess: () => {
        child = fakeChild();
        return child;
      },
      timeoutMs: 10,
    }),
    { status: 504 },
  );
  assert.equal(child.stopped, true);
  await assert.rejects(
    runSubtitle("fake", "source", 3, {
      spawnProcess: () => {
        child = fakeChild();
        setImmediate(() => {
          child.stdout.emit("data", Buffer.from("not subtitle"));
          child.emit("close", 0);
        });
        return child;
      },
    }),
    { status: 502 },
  );
});

test("disabled cache does not retain extracted subtitles and shutdown ends active extraction", async (t) => {
  const { pipeline, media, calls } = await fixture(t, {
    probeRaw: multiTrackProbe(),
    cacheEnabled: () => false,
  });
  await pipeline.subtitle(media, 3);
  await pipeline.subtitle(media, 3);
  assert.equal(calls.filter((call) => call.args.includes("pipe:1")).length, 2);
  assert.equal(pipeline.subtitles.size, 0);
  const active = pipeline.subtitle(media, 3);
  const finished = assert.rejects(active);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await pipeline.close();
  await finished;
  assert.equal(pipeline.subtitleChildren.size, 0);
});

test("subtitle work is limited to two distinct tracks and an in-flight clear cannot refill the cache", async (t) => {
  const raw = multiTrackProbe();
  raw.streams.push(
    { index: 5, codec_type: "subtitle", codec_name: "subrip" },
    { index: 6, codec_type: "subtitle", codec_name: "subrip" },
  );
  const { pipeline, media, calls } = await fixture(t, { probeRaw: raw });
  await pipeline.describe(media);
  const first = pipeline.subtitle(media, 3),
    second = pipeline.subtitle(media, 5);
  await assert.rejects(pipeline.subtitle(media, 6), { status: 429 });
  assert.equal(pipeline.subtitleChildren.size, 2);
  const shared = pipeline.subtitle(media, 3, 2);
  await pipeline.clearCache();
  await Promise.all([first, second, shared]);
  assert.equal(calls.filter((call) => call.args.includes("pipe:1")).length, 2);
  assert.equal(pipeline.subtitles.size, 0);
  assert.equal(pipeline.subtitleBytes, 0);
});

test("mobile profiles preserve aspect ratios, even pixels, portrait orientation and never upscale", () => {
  const source = (width, height, extra = {}) => ({
    ...summarizeProbe(rawProbe(), "mkv"),
    video: { width, height, ...extra },
    audio: null,
  });
  for (const [width, height] of [
    [3840, 2160],
    [1920, 800],
    [1080, 1920],
    [720, 1280],
    [640, 360],
    [321, 181],
    [853, 480],
    [1000, 1000],
  ]) {
    for (const [id, profile] of Object.entries(QUALITY_PROFILES)) {
      const result = qualityOutput(source(width, height), id);
      assert.ok(
        result.width <= width && result.height <= height,
        `${width}x${height} ${id} upscaled`,
      );
      assert.equal(result.width % 2, 0);
      assert.equal(result.height % 2, 0);
      assert.ok(Math.max(result.width, result.height) <= profile.longEdge);
      assert.ok(Math.min(result.width, result.height) <= profile.shortEdge);
      assert.ok(
        Math.abs(result.width / result.height - width / height) < 0.02,
        `${width}x${height} ${id} ratio`,
      );
    }
  }
  const cinema = qualityOutput(source(1920, 800), "720p");
  assert.equal(cinema.width, 1280);
  assert.equal(cinema.height, 532);
  const portrait = qualityOutput(source(1080, 1920), "720p");
  assert.equal(portrait.width, 720);
  assert.equal(portrait.height, 1280);
  const rotated = qualityOutput(source(1920, 1080, { rotation: 90 }), "720p");
  assert.equal(rotated.width, 720);
  assert.equal(rotated.height, 1280);
  const small = qualityOptions(source(320, 180));
  assert.equal(small[0].available, true);
  assert.ok(small.slice(1).every((option) => !option.available));
  const normal = qualityOptions(source(1920, 1080));
  assert.ok(normal.every((option) => option.available));
  for (const [width, height] of [
    [960, 720],
    [1280, 534],
  ]) {
    const profile = qualityOptions(source(width, height)).find(
      (option) => option.id === "720p",
    );
    assert.equal(profile.available, true);
    assert.ok(profile.width <= width && profile.height <= height);
  }
  const low = qualityOptions(source(640, 360));
  assert.equal(low.find((option) => option.id === "1080p").available, false);
  assert.equal(low.find((option) => option.id === "720p").available, false);
  assert.equal(low.find((option) => option.id === "480p").available, false);
  assert.equal(low.find((option) => option.id === "320p").available, true);
});

test("mobile bitrates are bounded by the profile and source, including low bitrate or silent sources", () => {
  const probe = summarizeProbe(rawProbe(), "mkv");
  probe.video.bitRate = 400000;
  probe.audio.bitRate = 64000;
  probe.bitRate = 500000;
  const low = qualityOutput(probe, "720p");
  assert.equal(low.maxVideoBitrate, 400000);
  assert.equal(low.audioBitrate, 64000);
  assert.equal(low.bitrateEstimated, false);
  probe.video.bitRate = null;
  probe.audio.bitRate = null;
  probe.bitRate = 700000;
  const estimated = qualityOutput(probe, "720p");
  assert.equal(estimated.bitrateEstimated, true);
  assert.ok(estimated.maxVideoBitrate + estimated.audioBitrate < probe.bitRate);
  probe.audio = null;
  const silent = qualityOutput(probe, "320p");
  assert.equal(silent.audioBitrate, 0);
  assert.ok(silent.maxVideoBitrate <= 650000);
});

test("PQ/HLG tone mapping uses explicit input colors and BT709 output; Main10 SDR is not mistaken for HDR", () => {
  const probe = summarizeProbe(rawProbe(), "mkv");
  probe.video.pixelFormat = "yuv420p10le";
  probe.video.profile = "Main 10";
  const build = (quality = "720p", videoMode = "copy") =>
    buildFFmpegArguments({
      source: "source",
      outputDirectory: "out",
      probe,
      start: 10,
      rate: 1,
      videoMode,
      quality,
    });
  let args = build();
  assert.equal(args[args.indexOf("-c:v") + 1], "libx264");
  assert.doesNotMatch(args[args.indexOf("-vf") + 1], /tonemap/);
  for (const transfer of ["smpte2084", "arib-std-b67"]) {
    probe.video.colorTransfer = transfer;
    probe.video.colorPrimaries = "bt2020";
    probe.video.colorSpace = null;
    args = build();
    const filter = args[args.indexOf("-vf") + 1];
    assert.match(
      filter,
      new RegExp(
        `^zscale=w=1280:h=720:.*tin=${transfer}:pin=bt2020:min=bt2020nc:t=linear`,
      ),
    );
    assert.match(filter, /tonemap=tonemap=hable/);
    assert.match(filter, /zscale=t=bt709:m=bt709:r=limited,format=yuv420p$/);
    assert.equal(args[args.indexOf("-color_trc") + 1], "bt709");
    assert.equal(qualityOutput(probe, "720p").hdrToneMapped, true);
  }
  const raw = rawProbe();
  raw.streams[0].color_transfer = "smpte2084";
  raw.streams[0].color_primaries = "bt2020";
  raw.streams[0].color_space = "bt2020nc";
  const metadata = summarizeProbe(raw, "mkv");
  assert.equal(metadata.video.colorTransfer, "smpte2084");
  assert.equal(metadata.video.colorSpace, "bt2020nc");
});

test("quality selection cannot bypass transcode, carries seek/audio/rate and leaves default TV streams intact", async (t) => {
  const { pipeline, media, calls } = await fixture(t);
  const description = await pipeline.describe(media);
  assert.deepEqual(
    description.qualityOptions.map((option) => option.id),
    ["original", "1080p", "720p", "480p", "320p"],
  );
  for (const invalid of ["2160p", "__proto__", null, 1, ["720p"], {}])
    await assert.rejects(pipeline.create(media, { quality: invalid }), {
      status: 400,
    });
  for (const [id, profile] of Object.entries(QUALITY_PROFILES)) {
    const session = await pipeline.create(media, {
      quality: id,
      videoMode: "copy",
      start: 123,
      rate: 2.5,
      audioIndex: 1,
    });
    assert.equal(session.videoMode, "h264");
    assert.equal(session.quality, id);
    assert.equal(session.offset, 123);
    assert.equal(session.rate, 2.5);
    assert.equal(session.audio.index, 1);
    assert.equal(session.output.maxVideoBitrate, profile.maxVideoBitrate);
    assert.equal(session.output.audioBitrate, profile.audioBitrate);
    const args = calls.find((call) =>
      call.args.at(-1).includes(session.sessionId),
    ).args;
    assert.equal(args[args.indexOf("-c:v") + 1], "libx264");
    assert.equal(
      args[args.indexOf("-maxrate") + 1],
      String(profile.maxVideoBitrate),
    );
    assert.equal(
      args[args.indexOf("-bufsize") + 1],
      String(profile.maxVideoBitrate * 2),
    );
    assert.equal(args[args.indexOf("-b:a") + 1], String(profile.audioBitrate));
    assert.equal(args[args.indexOf("-ss") + 1], "123.000");
    assert.equal(args[args.indexOf("-readrate") + 1], "2.5");
    await pipeline.stop(session.sessionId);
  }
  for (const input of [{}, { quality: "original" }]) {
    const session = await pipeline.create(media, input);
    assert.equal(session.quality, "original");
    assert.equal(session.videoMode, "copy");
    const args = calls.find((call) =>
      call.args.at(-1).includes(session.sessionId),
    ).args;
    assert.equal(args[args.indexOf("-c:v") + 1], "copy");
    assert.equal(args[args.indexOf("-b:a") + 1], "192k");
    assert.equal(args.includes("-vf"), false);
    await pipeline.stop(session.sessionId);
  }
  assert.equal(await fs.readFile(media.actual, "utf8"), "original video");
});

test("copy-mode seeks without sourceTimeline preserve A/V sync via noaccurate_seek and keyframe offset", async () => {
  const probe = summarizeProbe(rawProbe(), "mkv");
  const args = buildFFmpegArguments({
    source: "movie.mkv",
    outputDirectory: "out",
    probe,
    start: 987,
    videoMode: "copy",
    rate: 1,
    sourceTimeline: false,
  });
  assert.ok(args.includes("-noaccurate_seek"));
  assert.ok(args.indexOf("-noaccurate_seek") < args.indexOf("-ss"));
  assert.equal(args.includes("-copyts"), false);

  const transcodeArgs = buildFFmpegArguments({
    source: "movie.mkv",
    outputDirectory: "out",
    probe,
    start: 987,
    videoMode: "h264",
    rate: 1,
    sourceTimeline: false,
  });
  assert.equal(transcodeArgs.includes("-noaccurate_seek"), false);

  const keyframe = await findKeyframeBefore("ffprobe", "movie.mkv", 0, 987, {
    spawnProcess: () => {
      const child = fakeChild();
      setImmediate(() => {
        child.stdout.emit(
          "data",
          Buffer.from(
            JSON.stringify({
              packets: [
                { pts_time: "969.719000", flags: "K__" },
                { pts_time: "980.146000", dts_time: "980.104000", flags: "K__" },
                { pts_time: "990.573000", dts_time: "990.531000", flags: "K__" },
              ],
            }),
          ),
        );
        child.emit("close", 0);
      });
      return child;
    },
  });
  assert.equal(keyframe, 980.104);

  const empty = await findKeyframeBefore("ffprobe", "movie.mkv", 0, 987, {
    spawnProcess: () => {
      const child = fakeChild();
      setImmediate(() => {
        child.stdout.emit("data", Buffer.from(JSON.stringify({ format: {} })));
        child.emit("close", 0);
      });
      return child;
    },
  });
  assert.equal(empty, null);
});
