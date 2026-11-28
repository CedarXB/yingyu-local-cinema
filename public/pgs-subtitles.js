// PGS display sets: palette, fragmented RLE objects, composition, end marker.
// Decode only subtitles; the original video bitstream is never modified.
export function decodePGS(buffer) {
  const data = new Uint8Array(buffer), view = new DataView(buffer);
  const palettes = new Map(), objects = new Map(), cues = [];
  let composition = null;
  for (let pos = 0; pos + 13 <= data.length;) {
    if (data[pos] !== 0x50 || data[pos + 1] !== 0x47) throw new Error("PGS 数据头无效");
    const time = view.getUint32(pos + 2) / 90000;
    const type = data[pos + 10], length = view.getUint16(pos + 11), p = pos + 13;
    if (p + length > data.length) break;
    if (type === 0x14 && length >= 2) {
      const palette = palettes.get(data[p])?.slice() || new Uint8ClampedArray(1024);
      for (let q = p + 2; q + 4 < p + length; q += 5) {
        const i = data[q] * 4, y = (data[q + 1] - 16) * 1.1644;
        const cr = data[q + 2] - 128, cb = data[q + 3] - 128;
        palette.set([y + 1.7927 * cr, y - .2132 * cb - .5329 * cr, y + 2.1124 * cb, data[q + 4]], i);
      }
      palettes.set(data[p], palette);
    } else if (type === 0x15 && length >= 4) {
      const id = view.getUint16(p), first = data[p + 3] & 0x80;
      let object = objects.get(id), q = p + 4;
      if (first && length >= 11) {
        const width = view.getUint16(p + 7), height = view.getUint16(p + 9);
        if (!width || !height || width * height > 4096 * 2160) throw new Error("PGS 图片尺寸无效");
        object = { width, height, parts: [] };
        objects.set(id, object); q = p + 11;
      }
      if (object) object.parts.push(data.slice(q, p + length));
    } else if (type === 0x16 && length >= 11) {
      if (data[p + 7] & 0x80) { objects.clear(); palettes.clear(); }
      composition = { time, width: view.getUint16(p), height: view.getUint16(p + 2), palette: data[p + 9], objects: [] };
      for (let n = 0, q = p + 11; n < data[p + 10] && q + 8 <= p + length; n++) {
        const object = { id: view.getUint16(q), x: view.getUint16(q + 4), y: view.getUint16(q + 6) };
        const cropped = data[q + 3] & 0x80; q += 8;
        if (cropped && q + 8 <= p + length) {
          object.crop = { x: view.getUint16(q), y: view.getUint16(q + 2), width: view.getUint16(q + 4), height: view.getUint16(q + 6) }; q += 8;
        }
        composition.objects.push(object);
      }
    } else if (type === 0x80 && composition) {
      const palette = palettes.get(composition.palette);
      const images = [];
      for (const placement of composition.objects) {
        const object = objects.get(placement.id);
        if (!object || !palette) continue;
        const rle = new Uint8Array(object.parts.reduce((n, part) => n + part.length, 0));
        let offset = 0;
        for (const part of object.parts) { rle.set(part, offset); offset += part.length; }
        const pixels = new Uint8ClampedArray(object.width * object.height * 4);
        let x = 0, y = 0;
        for (let i = 0; i < rle.length && y < object.height;) {
          let color = rle[i++], count = 1;
          if (color === 0) {
            const flag = rle[i++];
            if (flag === 0) { x = 0; y++; continue; }
            count = flag & 0x3f;
            if (flag & 0x40) count = (count << 8) | rle[i++];
            color = flag & 0x80 ? rle[i++] : 0;
          }
          count = Math.min(count, object.width - x);
          for (let n = 0; n < count; n++, x++) pixels.set(palette.subarray(color * 4, color * 4 + 4), (y * object.width + x) * 4);
        }
        images.push({ ...placement, width: object.width, height: object.height, pixels });
      }
      cues.push({ ...composition, images }); composition = null;
    }
    pos = p + length;
  }
  return cues;
}

export class PGSOverlay {
  constructor(video, url, position, report) {
    this.video = video; this.url = url; this.position = position; this.report = report;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "pgs-overlay";
    video.after(this.canvas);
    this.events = []; this.windows = new Set(); this.pending = new Set(); this.controllers = new Set();
    this.tick = () => this.update();
    this.timer = setInterval(this.tick, 100);
    this.update();
  }
  async load(start) {
    if (this.windows.has(start) || this.pending.has(start) || this.closed) return;
    this.pending.add(start);
    const controller = new AbortController(); this.controllers.add(controller);
    try {
      const response = await fetch(`${this.url}?start=${start}`, {signal: controller.signal});
      if (!response.ok) throw new Error("图像字幕加载失败，请重新选择字幕重试");
      const cues = decodePGS(await response.arrayBuffer());
      if (this.closed) return;
      this.events.push(...cues.map(c => ({ ...c, time: c.time + start })));
      this.events.sort((a,b) => a.time - b.time);
      this.windows.add(start);
      // Keep at most a few minutes of decoded images, including seek windows.
      const now = this.position();
      this.events = this.events.filter(c => c.time >= now - 100 && c.time <= now + 190);
      for (const w of this.windows) if (w < now - 180 || w > now + 180) this.windows.delete(w);
      this.update();
    } catch (error) {
      if (!this.closed && error.name !== "AbortError") { this.windows.add(start); this.report(error.message); }
    } finally { this.pending.delete(start); this.controllers.delete(controller); }
  }
  update() {
    if (this.closed) return;
    const now = this.position(), start = Math.max(0, Math.floor(now / 60) * 60 - 5);
    this.load(start);
    if (now - start > 40) this.load(start + 60);
    let cue = null;
    for (const event of this.events) { if (event.time > now) break; cue = event; }
    if (cue && now - cue.time > 90) cue = null;
    if (cue === this.last) return;
    this.last = cue;
    const canvas = this.canvas;
    if (!cue) { canvas.width = 1; canvas.height = 1; return; }
    canvas.width = cue.width; canvas.height = cue.height;
    const context = canvas.getContext("2d");
    for (const image of cue.images) {
      const temp = document.createElement("canvas"); temp.width = image.width; temp.height = image.height;
      temp.getContext("2d").putImageData(new ImageData(image.pixels, image.width, image.height), 0, 0);
      if (image.crop) {
        const c = image.crop;
        context.drawImage(temp, c.x, c.y, c.width, c.height, image.x, image.y, c.width, c.height);
      } else context.drawImage(temp, image.x, image.y);
    }
  }
  destroy() {
    this.closed = true; clearInterval(this.timer);
    for (const controller of this.controllers) controller.abort();
    this.canvas.remove(); this.events = [];
  }
}
