const STEP_SECONDS = 60;
const OVERLAP_SECONDS = 10;
const PREFETCH_SECONDS = 15;
const MEDIA_EVENTS = ["loadedmetadata", "seeking", "timeupdate"];

export class TextSubtitleWindows {
  constructor(video, subtitle, { offset, position, duration, report }) {
    this.video = video;
    this.subtitle = subtitle;
    this.offset = offset;
    this.position = position;
    this.duration = duration;
    this.report = report;
    this.windows = new Map();
    this.active = null;
    this.update = this.update.bind(this);
    for (const event of MEDIA_EVENTS) video.addEventListener(event, this.update);
    this.update();
  }

  load(from, retry = false) {
    const element = document.createElement("track");
    element.kind = "subtitles";
    element.label = this.subtitle.title || "字幕";
    const language = this.subtitle.language;
    element.srclang = language === "chi" || language === "zho" ? "zh" : language || "und";
    element.src = `${this.subtitle.url}?${new URLSearchParams({ start: this.offset, from })}`;
    const entry = { element, from, loaded: false, retryTimer: null };
    this.windows.set(from, entry);
    element.addEventListener("load", () => {
      if (this.windows.get(from) !== entry) return;
      entry.loaded = true;
      this.update();
    }, { once: true });
    element.addEventListener("error", () => {
      if (this.windows.get(from) !== entry) return;
      if (retry) {
        if (this.position() >= from && this.position() < from + this.subtitle.windowSeconds)
          this.report("字幕加载失败，请重新选择字幕重试");
        return;
      }
      entry.retryTimer = setTimeout(() => {
        this.remove(from);
        this.load(from, true);
      }, 750);
    }, { once: true });
    this.video.append(element);
    // Hidden tracks load and parse cues without showing overlapping windows.
    element.track.mode = "hidden";
  }

  update() {
    const now = this.position();
    const bucket = Math.floor(now / STEP_SECONDS) * STEP_SECONDS;
    const from = Math.max(0, bucket - OVERLAP_SECONDS);
    const wanted = new Set([from]);
    const next = bucket + STEP_SECONDS;
    if (next < this.duration && next - now <= PREFETCH_SECONDS)
      wanted.add(next - OVERLAP_SECONDS);
    for (const start of wanted) if (!this.windows.has(start)) this.load(start);

    let active = this.windows.get(from);
    if (!active?.loaded) {
      active = this.active && now >= this.active.from && now < this.active.from + this.subtitle.windowSeconds
        ? this.active : null;
    }
    for (const [start, entry] of this.windows) {
      if (entry !== active && !wanted.has(start)) {
        this.remove(start);
        continue;
      }
      const mode = entry === active ? "showing" : "hidden";
      if (entry.element.track.mode !== mode) entry.element.track.mode = mode;
    }
    this.active = active;
  }

  remove(from) {
    const entry = this.windows.get(from);
    if (!entry) return;
    this.windows.delete(from);
    clearTimeout(entry.retryTimer);
    if (entry === this.active) this.active = null;
    entry.element.track.mode = "disabled";
    entry.element.remove();
  }

  destroy() {
    for (const event of MEDIA_EVENTS) this.video.removeEventListener(event, this.update);
    for (const from of this.windows.keys()) this.remove(from);
  }
}
