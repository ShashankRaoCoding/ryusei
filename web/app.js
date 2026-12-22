// ryusei — Morph-style keyframe animation in a canvas.
// A scene is a list of slides; each slide is a list of objects with ids.
// Between two slides, objects with the same id interpolate; the rest fade.
// Each object has a rotation anchor (ax, ay as fractions of w, h; 0,0 = centre).
// Morphs move the anchor in a straight line, so rotation swings around it.

const W = 1280, H = 720, MIN = 10;
const ACCENT = "#7aa2ff";
const NUM_PROPS = ["x", "y", "w", "h", "rot", "round", "opacity", "size", "ax", "ay", "inner", "sweep"];
const PALETTE = ["#7aa2ff", "#ff9e64", "#7ee0a0", "#e6b450", "#f7768e", "#bb9af7", "#2ac3de", "#c0caf5"];
const isChart = o => o.type === "pie" || o.type === "bar";
const colorAt = (o, i) => o.colors?.[i] ?? PALETTE[i % PALETTE.length];

const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
canvas.width = W; canvas.height = H;

let scene = null;
let cur = 0;            // current slide index
let sel = new Set();    // selected object ids
let playing = false;
let clipboard = [];
let drag = null;

// ---------- scene helpers ----------

function newScene() {
  return {
    background: "#0f1115",
    slides: [{ hold: 0.6, transition: 1, objects: [
      { id: "title", type: "text", x: 640, y: 300, w: 0, h: 0, rot: 0, round: 0, ax: 0, ay: 0, fill: "#ffffff", opacity: 1, text: "Hello, 流星", size: 72 },
      { id: "dot", type: "box", x: 640, y: 440, w: 80, h: 80, rot: 0, round: 1, ax: 0, ay: 0, fill: "#7aa2ff", opacity: 1 },
    ] }],
  };
}

const slide = () => scene.slides[cur];
const selObjs = () => slide().objects.filter(o => sel.has(o.id));
const single = () => { const s = selObjs(); return s.length === 1 ? s[0] : null; };

function setSel(ids) {
  sel = new Set(ids);
  renderProps();
  render();
}

function nextId(prefix) {
  const used = new Set(scene.slides.flatMap(s => s.objects.map(o => o.id)));
  let n = 1;
  while (used.has(prefix + n)) n++;
  return prefix + n;
}
const idPrefix = id => id.replace(/\d+$/, "") || "obj";

function addObject(kind) {
  const base = { x: W / 2, y: H / 2, rot: 0, fill: "#e6b450", opacity: 1, round: 0, ax: 0, ay: 0 };
  let o;
  if (kind === "rect") o = { ...base, id: nextId("rect"), type: "box", w: 240, h: 140 };
  if (kind === "circle") o = { ...base, id: nextId("circle"), type: "box", w: 140, h: 140, round: 1, fill: "#7ee0a0" };
  if (kind === "text") o = { ...base, id: nextId("text"), type: "text", w: 0, h: 0, text: "Text", size: 56, fill: "#ffffff" };
  if (kind === "pie") o = { ...base, id: nextId("pie"), type: "pie", w: 300, h: 300, values: [45, 30, 25], colors: PALETTE.slice(0, 3), inner: 0, sweep: 1 };
  if (kind === "bar") o = { ...base, id: nextId("bars"), type: "bar", w: 420, h: 260, values: [3, 5, 2, 4], colors: PALETTE.slice(0, 4), sweep: 1 };
  slide().objects.push(o);
  sel = new Set([o.id]);
  changed();
}

// ---------- geometry ----------

const rad = o => (o.rot * Math.PI) / 180;
function toWorld(o, lx, ly) {
  const r = rad(o), c = Math.cos(r), s = Math.sin(r);
  return { x: o.x + lx * c - ly * s, y: o.y + lx * s + ly * c };
}
function toLocal(o, p) {
  const r = -rad(o), c = Math.cos(r), s = Math.sin(r), dx = p.x - o.x, dy = p.y - o.y;
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}
const anchorOf = o => toWorld(o, (o.ax || 0) * o.w, (o.ay || 0) * o.h);
function rotateAround(p, c, a) {
  const cs = Math.cos(a), sn = Math.sin(a), dx = p.x - c.x, dy = p.y - c.y;
  return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
}
function bounds(objs) {
  const pts = objs.flatMap(o => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => toWorld(o, (sx * o.w) / 2, (sy * o.h) / 2)));
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const b = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  return { ...b, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2 };
}
const near = (a, b, r) => Math.hypot(a.x - b.x, a.y - b.y) <= r;
// Scene units per CSS pixel, so handles stay the same size on screen.
const px = () => W / canvas.getBoundingClientRect().width;

const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
function handlesFor(o) {
  return HANDLES
    .filter(([sx, sy]) => o.type !== "text" || (sx && sy))      // text: corners only
    .map(([sx, sy]) => ({ sx, sy, ...toWorld(o, (sx * o.w) / 2, (sy * o.h) / 2) }));
}
function rotHandle() {
  const objs = selObjs();
  if (!objs.length) return null;
  if (objs.length === 1) return toWorld(objs[0], 0, -objs[0].h / 2 - 28 * px());
  const b = bounds(objs);
  return { x: b.cx, y: b.minY - 28 * px() };
}
function pivot() {
  const objs = selObjs();
  if (objs.length === 1) return anchorOf(objs[0]);
  const b = bounds(objs);
  return { x: b.cx, y: b.cy };
}

// ---------- drawing ----------

function measureText(o) {
  ctx.save();
  ctx.font = `600 ${o.size}px system-ui, sans-serif`;
  o.w = Math.ceil(ctx.measureText(o.text).width);
  o.h = Math.ceil(o.size * 1.2);
  ctx.restore();
}

function drawObject(c, o) {
  const a = (o.opacity ?? 1) * (o.alpha ?? 1);
  if (a <= 0.001) return;
  c.save();
  c.translate(o.x, o.y);
  c.rotate(rad(o));
  c.globalAlpha = Math.max(0, Math.min(1, a));
  c.fillStyle = o.fill;
  if (o.type === "box") {
    const r = Math.max(0, Math.min(1, o.round)) * Math.min(Math.abs(o.w), Math.abs(o.h)) / 2;
    c.beginPath();
    c.roundRect(-o.w / 2, -o.h / 2, o.w, o.h, r);
    c.fill();
  } else if (o.type === "pie") {
    drawPie(c, o);
  } else if (o.type === "bar") {
    drawBars(c, o);
  } else if (o.type === "text") {
    c.font = `600 ${o.size}px system-ui, sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(o.text, 0, 0);
  }
  c.restore();
}

// Pie/donut: slices drawn clockwise from 12 o'clock (rot turns the whole pie).
// sweep (0..1) reveals the pie like a clock hand; inner (0..1) makes a donut.
function drawPie(c, o) {
  const vals = o.values.map(v => Math.max(0, v));
  const total = vals.reduce((a, b) => a + b, 0);
  if (!total) return;
  const rx = Math.abs(o.w) / 2, ry = Math.abs(o.h) / 2;
  const inner = Math.max(0, Math.min(0.95, o.inner || 0));
  const end = Math.max(0, Math.min(1, o.sweep ?? 1)) * Math.PI * 2;
  c.save();
  c.scale(1, ry / rx);                          // ellipse if w ≠ h
  let a = 0;
  vals.forEach((v, i) => {
    const a1 = Math.min(a + (v / total) * Math.PI * 2, end);
    if (a1 > a) {
      c.beginPath();
      c.arc(0, 0, rx, a - Math.PI / 2, a1 - Math.PI / 2);
      if (inner) c.arc(0, 0, rx * inner, a1 - Math.PI / 2, a - Math.PI / 2, true);
      else c.lineTo(0, 0);
      c.closePath();
      c.fillStyle = colorAt(o, i);
      c.fill();
    }
    a += (v / total) * Math.PI * 2;
  });
  c.restore();
}

// Bars: evenly spaced in the w×h box, growing up from its bottom edge.
// Heights are relative to the largest value; sweep (0..1) grows them in.
function drawBars(c, o) {
  const vals = o.values;
  const max = Math.max(...vals.map(Math.abs), 1e-9);
  const n = vals.length, slot = o.w / n, bw = slot * 0.7;
  const grow = Math.max(0, Math.min(1, o.sweep ?? 1));
  vals.forEach((v, i) => {
    const bh = (Math.max(0, v) / max) * o.h * grow;
    c.fillStyle = colorAt(o, i);
    c.beginPath();
    c.roundRect(-o.w / 2 + i * slot + (slot - bw) / 2, o.h / 2 - bh, bw, bh, Math.min(6, bw / 4, bh / 2));
    c.fill();
  });
}

function drawFrame(c, objects, scale = 1) {
  c.save();
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.fillStyle = scene.background;
  c.fillRect(0, 0, W, H);
  objects.forEach(o => drawObject(c, o));
  c.restore();
}

function crosshair(p, k) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, 6 * k, 0, Math.PI * 2);
  ctx.moveTo(p.x - 10 * k, p.y); ctx.lineTo(p.x + 10 * k, p.y);
  ctx.moveTo(p.x, p.y - 10 * k); ctx.lineTo(p.x, p.y + 10 * k);
  ctx.stroke();
}

function drawOverlay() {
  const objs = selObjs(), k = px();
  ctx.save();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1.5 * k;

  // dashed outline around every selected object
  ctx.setLineDash([6 * k, 4 * k]);
  for (const o of objs) {
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.rotate(rad(o));
    ctx.strokeRect(-o.w / 2, -o.h / 2, o.w, o.h);
    ctx.restore();
  }
  if (objs.length > 1) {
    const b = bounds(objs);
    ctx.strokeRect(b.minX - 6 * k, b.minY - 6 * k, b.maxX - b.minX + 12 * k, b.maxY - b.minY + 12 * k);
  }
  ctx.setLineDash([]);

  if (objs.length) {
    // rotation handle
    const rh = rotHandle();
    const from = objs.length === 1 ? toWorld(objs[0], 0, -objs[0].h / 2) : { x: rh.x, y: rh.y + 22 * k };
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(rh.x, rh.y); ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.arc(rh.x, rh.y, 6 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    // resize handles (single object)
    if (objs.length === 1) {
      for (const h of handlesFor(objs[0])) {
        ctx.save();
        ctx.translate(h.x, h.y);
        ctx.rotate(rad(objs[0]));
        ctx.fillRect(-4.5 * k, -4.5 * k, 9 * k, 9 * k);
        ctx.strokeRect(-4.5 * k, -4.5 * k, 9 * k, 9 * k);
        ctx.restore();
      }
    }

    // rotation anchor (single) or group pivot
    ctx.strokeStyle = "#ff9e64";
    crosshair(pivot(), k);
  }

  if (drag?.mode === "marquee") {
    const { p0, p1 } = drag;
    ctx.strokeStyle = ACCENT;
    ctx.fillStyle = "rgba(122,162,255,0.12)";
    ctx.fillRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
    ctx.strokeRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
  }
  ctx.restore();
}

function render() {
  if (playing) return;
  slide().objects.forEach(o => o.type === "text" && measureText(o));
  drawFrame(ctx, slide().objects);
  drawOverlay();
}

// ---------- morphing ----------

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function lerpColor(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

function lerpObj(a, b, t) {
  const o = { ...b };
  for (const k of NUM_PROPS) {
    if (typeof a[k] === "number" && typeof b[k] === "number") o[k] = a[k] + (b[k] - a[k]) * t;
  }
  if (a.fill && b.fill) o.fill = lerpColor(a.fill, b.fill, t);
  // Charts: values and colours morph slice by slice / bar by bar. Missing
  // entries count as 0, so added slices grow in and removed ones shrink away.
  if (Array.isArray(a.values) && Array.isArray(b.values)) {
    const n = Math.max(a.values.length, b.values.length);
    o.values = Array.from({ length: n }, (_, i) => (a.values[i] ?? 0) + ((b.values[i] ?? 0) - (a.values[i] ?? 0)) * t);
    o.colors = Array.from({ length: n }, (_, i) => lerpColor(colorAt(a, i), colorAt(b, i), t));
  }
  // Move the anchor in a straight line and rebuild the centre from it, so
  // an object rotating about an off-centre anchor swings in an arc.
  const A = anchorOf(a), B = anchorOf(b);
  const P = { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t };
  const r = rad(o), lx = (o.ax || 0) * o.w, ly = (o.ay || 0) * o.h;
  o.x = P.x - (lx * Math.cos(r) - ly * Math.sin(r));
  o.y = P.y - (lx * Math.sin(r) + ly * Math.cos(r));
  return o;
}

// Objects to draw partway (t in 0..1) from slide A to slide B.
function between(A, B, t) {
  const inA = new Map(A.map(o => [o.id, o]));
  const inB = new Set(B.map(o => o.id));
  const out = [];
  for (const a of A) if (!inB.has(a.id)) out.push({ ...a, alpha: 1 - t });     // leaving
  for (const b of B) {
    const a = inA.get(b.id);
    if (!a) { out.push({ ...b, alpha: t }); continue; }                         // arriving
    const mid = lerpObj(a, b, t);
    if (a.type === b.type && (a.type !== "text" || a.text === b.text)) {
      out.push(mid);                                                            // pure morph
    } else {                                                                    // different content: crossfade along the same path
      out.push({ ...mid, type: a.type, text: a.text, alpha: 1 - t });
      out.push({ ...mid, alpha: t });
    }
  }
  return out;
}

// Timeline: hold slide 0, morph 0→1, hold slide 1, ...
// Each slide has its own hold, and its own morph duration into the next slide.
function timeline() {
  return scene.slides.reduce((t, s, i, all) => t + s.hold + (i < all.length - 1 ? s.transition : 0), 0);
}
function frameAt(time) {
  const slides = scene.slides;
  for (let i = 0; i < slides.length; i++) {
    const { hold, transition } = slides[i];
    if (time < hold || i === slides.length - 1) return slides[i].objects;
    time -= hold;
    if (time < transition) return between(slides[i].objects, slides[i + 1].objects, ease(time / transition));
    time -= transition;
  }
  return slides[slides.length - 1].objects;
}

// Recording formats the browser can encode itself while playing.
const VIDEO = {
  webm: ["video/webm;codecs=vp9", "video/webm"],
  mp4: ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1", "video/mp4"],
};

function download(blob, ext) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `ryusei.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function exportAs(fmt) {
  if (fmt === "gif") return exportGif();
  if (fmt === "pptx") return exportPptx();       // pptx.js
  const type = VIDEO[fmt].find(t => MediaRecorder.isTypeSupported(t));
  if (!type) return setStatus(`${fmt.toUpperCase()} not supported in this browser`);
  play({ record: { type, ext: fmt } });
}

function play({ record = null } = {}) {
  if (playing || scene.slides.length === 0) return;
  playing = true;
  scene.slides.forEach(s => s.objects.forEach(o => o.type === "text" && measureText(o)));

  let recorder = null, chunks = [];
  if (record) {
    recorder = new MediaRecorder(canvas.captureStream(60), { mimeType: record.type, videoBitsPerSecond: 8e6 });
    recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      download(new Blob(chunks, { type: record.type.split(";")[0] }), record.ext);
      setStatus("Exported");
    };
    recorder.start();
    setStatus("Recording…");
  }

  const total = timeline();
  const start = performance.now();
  const tick = now => {
    const t = (now - start) / 1000;
    drawFrame(ctx, frameAt(Math.min(t, total)));
    if (t < total) return requestAnimationFrame(tick);
    playing = false;
    if (recorder) recorder.stop();
    setTimeout(render, record ? 0 : 400);
  };
  requestAnimationFrame(tick);
}

// ---------- GIF export ----------
// Frames are rendered one by one (not recorded live), so none are dropped.
// Each frame gets its own 256-colour palette; frames during a hold are
// identical, so they're merged into one frame with a longer delay.

const GIF_W = 640, GIF_H = 360, GIF_FPS = 20;

async function exportGif() {
  if (playing) return;
  playing = true;
  try {
    scene.slides.forEach(s => s.objects.forEach(o => o.type === "text" && measureText(o)));
    download(new Blob([await renderGif()], { type: "image/gif" }), "gif");
    setStatus("Exported");
  } finally {
    playing = false;
    render();
  }
}

async function renderGif({ w = GIF_W, h = GIF_H, loop = true } = {}) {
  const off = document.createElement("canvas");
  off.width = w; off.height = h;
  const octx = off.getContext("2d", { willReadFrequently: true });
  const gif = new GifWriter(w, h, loop);
  const total = timeline(), n = Math.max(1, Math.round(total * GIF_FPS));
  let pending = null, last = null;            // frame waiting for its delay
  for (let i = 0; i <= n; i++) {
    const objs = frameAt(Math.min(i / GIF_FPS, total));
    if (objs === last && pending) { pending.delay += 100 / GIF_FPS; continue; }   // same slide still holding
    if (pending) gif.frame(pending.pixels, Math.round(pending.delay));
    drawFrame(octx, objs, w / W);
    pending = { pixels: octx.getImageData(0, 0, w, h).data, delay: 100 / GIF_FPS };
    last = objs;
    if (i % 5 === 0) { setStatus(`GIF ${Math.round((i / n) * 100)}%`); await new Promise(r => setTimeout(r)); }
  }
  gif.frame(pending.pixels, Math.round(pending.delay));
  return gif.finish();
}

class GifWriter {
  constructor(w, h, loop = true) {
    this.w = w; this.h = h;
    this.bytes = [];
    this.put("GIF89a");
    this.u16(w); this.u16(h);
    this.bytes.push(0, 0, 0);                                     // no global palette
    if (loop) {
      this.bytes.push(0x21, 0xff, 11); this.put("NETSCAPE2.0");   // loop forever
      this.bytes.push(3, 1, 0, 0, 0);
    }
  }
  put(str) { for (const ch of str) this.bytes.push(ch.charCodeAt(0)); }
  u16(v) { this.bytes.push(v & 255, (v >> 8) & 255); }

  frame(rgba, delayCs) {
    const { palette, indices } = quantize(rgba);
    this.bytes.push(0x21, 0xf9, 4, 0x04);                        // graphic control: keep frame
    this.u16(Math.max(2, delayCs));
    this.bytes.push(0, 0);
    this.bytes.push(0x2c); this.u16(0); this.u16(0); this.u16(this.w); this.u16(this.h);
    this.bytes.push(0x87);                                       // local palette, 256 colours
    for (let i = 0; i < 256; i++) this.bytes.push(...(palette[i] || [0, 0, 0]));
    this.bytes.push(8);                                          // LZW minimum code size
    const data = lzw(indices);
    for (let i = 0; i < data.length; i += 255) {
      const block = data.subarray(i, i + 255);
      this.bytes.push(block.length);
      for (const b of block) this.bytes.push(b);
    }
    this.bytes.push(0);
  }
  finish() { this.bytes.push(0x3b); return new Uint8Array(this.bytes); }
}

// Popularity quantizer: bucket colours to 5 bits per channel, keep the 256
// most common buckets, map every bucket to its nearest kept colour.
function quantize(rgba) {
  const counts = new Uint32Array(32768), sums = new Float64Array(32768 * 3);
  const n = rgba.length / 4, keys = new Uint16Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const k = ((rgba[p] >> 3) << 10) | ((rgba[p + 1] >> 3) << 5) | (rgba[p + 2] >> 3);
    keys[i] = k; counts[k]++;
    sums[k * 3] += rgba[p]; sums[k * 3 + 1] += rgba[p + 1]; sums[k * 3 + 2] += rgba[p + 2];
  }
  const used = [];
  for (let k = 0; k < 32768; k++) if (counts[k]) used.push(k);
  used.sort((a, b) => counts[b] - counts[a]);
  const palette = used.slice(0, 256).map(k => [0, 1, 2].map(c => Math.round(sums[k * 3 + c] / counts[k])));
  const map = new Int16Array(32768).fill(-1);
  const indices = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const k = keys[i];
    if (map[k] < 0) {
      const r = ((k >> 10) << 3) + 4, g = (((k >> 5) & 31) << 3) + 4, b = ((k & 31) << 3) + 4;
      let best = 0, bd = Infinity;
      palette.forEach(([pr, pg, pb], j) => {
        const d = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
        if (d < bd) { bd = d; best = j; }
      });
      map[k] = best;
    }
    indices[i] = map[k];
  }
  return { palette, indices };
}

// GIF-flavoured LZW (8-bit symbols, variable code size up to 12 bits).
function lzw(indices) {
  const CLEAR = 256, EOI = 257;
  const out = [];
  let acc = 0, bits = 0, size = 9, next = EOI + 1;
  const emit = code => {
    acc |= code << bits; bits += size;
    while (bits >= 8) { out.push(acc & 255); acc >>>= 8; bits -= 8; }
  };
  let dict = new Map();
  emit(CLEAR);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next === 4096) {
      emit(CLEAR);
      dict = new Map(); size = 9; next = EOI + 1;
    } else {
      if (next >= 1 << size) size++;
      dict.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  emit(EOI);
  if (bits > 0) out.push(acc & 255);
  return new Uint8Array(out);
}

// ---------- editing on the canvas ----------

function toScene(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
function hit(p) {
  const objs = slide().objects;
  for (let i = objs.length - 1; i >= 0; i--) {
    const l = toLocal(objs[i], p);
    if (Math.abs(l.x) <= objs[i].w / 2 + 4 && Math.abs(l.y) <= objs[i].h / 2 + 4) return objs[i];
  }
  return null;
}

// Resize from handle (sx, sy). The opposite edge/corner stays put; with
// `sym` (Alt) the centre stays put instead. `keep` (Shift) keeps the ratio.
function resize(o, s, p, sx, sy, sym, keep) {
  const L = toLocal(s, p);
  const text = o.type === "text";
  keep = keep || text;
  const extent = (sv, lv, size) => Math.max(MIN, sym ? 2 * Math.abs(lv) : sv * lv + size / 2);
  let w = s.w, h = s.h;
  if (sx) w = extent(sx, L.x, s.w);
  if (sy) h = extent(sy, L.y, s.h);
  if (keep && sx && sy) {
    const k = Math.max(w / s.w, h / s.h);
    w = s.w * k; h = s.h * k;
  }
  const cx = sym || !sx ? 0 : (sx * (w - s.w)) / 2;
  const cy = sym || !sy ? 0 : (sy * (h - s.h)) / 2;
  const c = toWorld(s, cx, cy);
  o.x = Math.round(c.x * 10) / 10;
  o.y = Math.round(c.y * 10) / 10;
  if (text) {
    o.size = Math.max(6, Math.round((s.size * h) / s.h));
  } else {
    o.w = Math.round(w);
    o.h = Math.round(h);
  }
}

canvas.addEventListener("pointerdown", e => {
  if (playing) return;
  const p = toScene(e), r = 9 * px(), objs = selObjs(), one = single();
  const begin = (mode, extra = {}) => {
    drag = { mode, p0: p, snap: new Map(selObjs().map(o => [o.id, { ...o }])), ...extra };
    canvas.setPointerCapture(e.pointerId);
  };

  if (objs.length) {
    // The anchor starts at the centre, where people also grab to move, so a
    // centred anchor is only picked up with Alt; once moved off-centre it's free.
    if (one && near(p, pivot(), r) && (e.altKey || one.ax || one.ay)) return begin("anchor");
    if (near(p, rotHandle(), r)) {
      const c = pivot();
      return begin("rotate", { c, a0: Math.atan2(p.y - c.y, p.x - c.x) });
    }
    if (one) {
      const h = handlesFor(one).find(h => near(p, h, r));
      if (h) return begin("resize", { sx: h.sx, sy: h.sy });
    }
  }

  const o = hit(p);
  const additive = e.shiftKey || e.ctrlKey || e.metaKey;
  if (o) {
    if (additive) {
      sel.has(o.id) ? sel.delete(o.id) : sel.add(o.id);
      setSel(sel);
      if (!sel.has(o.id)) return;
    } else if (!sel.has(o.id)) {
      setSel([o.id]);
    }
    return begin("move");
  }
  if (!additive) setSel([]);
  begin("marquee", { p1: p, base: new Set(sel) });
});

canvas.addEventListener("pointermove", e => {
  if (!drag) return;
  const p = toScene(e);
  const { mode, snap, p0 } = drag;

  if (mode === "move") {
    const dx = p.x - p0.x, dy = p.y - p0.y;
    for (const o of selObjs()) {
      const s = snap.get(o.id);
      if (s) { o.x = Math.round(s.x + dx); o.y = Math.round(s.y + dy); }
    }
  } else if (mode === "rotate") {
    let d = Math.atan2(p.y - drag.c.y, p.x - drag.c.x) - drag.a0;
    const step = Math.PI / 12;                                              // 15°
    const one = single();
    if (e.shiftKey && one) {        // snap the object's own angle, not the delta
      const s0 = (snap.get(one.id).rot * Math.PI) / 180;
      d = Math.round((s0 + d) / step) * step - s0;
    } else if (e.shiftKey) d = Math.round(d / step) * step;
    for (const o of selObjs()) {
      const s = snap.get(o.id);
      if (!s) continue;
      const c = rotateAround(s, drag.c, d);
      o.x = Math.round(c.x * 10) / 10;
      o.y = Math.round(c.y * 10) / 10;
      o.rot = Math.round((s.rot + (d * 180) / Math.PI) * 10) / 10;
    }
  } else if (mode === "resize") {
    const o = single();
    if (o) resize(o, snap.get(o.id), p, drag.sx, drag.sy, e.altKey, e.shiftKey);
  } else if (mode === "anchor") {
    const o = single();
    if (o) {
      const L = toLocal(o, p);
      let ax = L.x / o.w, ay = L.y / o.h;
      if (!e.altKey) {   // snap to corners, edge midpoints and centre
        for (const cx of [-0.5, 0, 0.5]) for (const cy of [-0.5, 0, 0.5]) {
          if (near(p, toWorld(o, cx * o.w, cy * o.h), 10 * px())) { ax = cx; ay = cy; }
        }
      }
      o.ax = Math.round(ax * 1000) / 1000;
      o.ay = Math.round(ay * 1000) / 1000;
    }
  } else if (mode === "marquee") {
    drag.p1 = p;
    const x0 = Math.min(p0.x, p.x), x1 = Math.max(p0.x, p.x), y0 = Math.min(p0.y, p.y), y1 = Math.max(p0.y, p.y);
    sel = new Set(drag.base);
    for (const o of slide().objects) if (o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1) sel.add(o.id);
  }
  render();
  syncProps();
});

canvas.addEventListener("pointerup", () => {
  if (!drag) return;
  const mode = drag.mode;
  drag = null;
  if (mode === "marquee") { renderProps(); render(); }
  else changed();
});

// ---------- object commands ----------

function deleteSelected() {
  slide().objects = slide().objects.filter(o => !sel.has(o.id));
  sel = new Set();
  changed();
}

function duplicateObjects() {
  const clones = [];
  for (const o of selObjs()) {
    const c = { ...structuredClone(o), id: nextId(idPrefix(o.id)), x: o.x + 20, y: o.y + 20 };
    slide().objects.push(c);   // push first so the next nextId sees it
    clones.push(c.id);
  }
  if (!clones.length) return;
  sel = new Set(clones);
  changed();
}

function copySelected() {
  clipboard = selObjs().map(o => structuredClone(o));
  if (clipboard.length) setStatus(`Copied ${clipboard.length}`);
}

// Paste keeps the id when this slide doesn't have it yet, so a copied
// object morphs from its place on the other slide.
function paste() {
  if (!clipboard.length) return;
  const pasted = [];
  for (const src of clipboard) {
    const o = structuredClone(src);
    if (slide().objects.some(x => x.id === o.id)) {
      o.id = nextId(idPrefix(o.id));
      o.x += 20; o.y += 20;
    }
    slide().objects.push(o);
    pasted.push(o.id);
  }
  sel = new Set(pasted);
  changed();
}

function moveZ(dir) {
  if (!sel.size) return;
  const picked = slide().objects.filter(o => sel.has(o.id));
  const rest = slide().objects.filter(o => !sel.has(o.id));
  slide().objects = dir > 0 ? [...rest, ...picked] : [...picked, ...rest];
  changed();
}

function nudge(dx, dy) {
  for (const o of selObjs()) { o.x += dx; o.y += dy; }
  changed({ keepProps: true });
}

window.addEventListener("keydown", e => {
  if (e.target.tagName === "INPUT" || playing) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === "d") { e.preventDefault(); e.shiftKey ? duplicateSlide() : duplicateObjects(); return; }
  if (mod && k === "c") { copySelected(); return; }
  if (mod && k === "v") { e.preventDefault(); paste(); return; }
  if (mod && k === "a") { e.preventDefault(); setSel(slide().objects.map(o => o.id)); return; }
  if (k === "escape") return setSel([]);
  if ((k === "delete" || k === "backspace") && sel.size) { e.preventDefault(); return deleteSelected(); }
  if (k === " ") { e.preventDefault(); return play(); }
  const step = e.shiftKey ? 10 : 1;
  const arrows = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] };
  if (arrows[k] && sel.size) { e.preventDefault(); nudge(...arrows[k]); }
});

// ---------- properties panel ----------

const props = document.getElementById("props");
const FIELDS = {
  pie: [["id", "text"], ["values", "list"], ["colors", "colors"], ["sweep", "number", 0.05], ["inner", "number", 0.05], ["x", "number"], ["y", "number"], ["w", "number"], ["h", "number"], ["rot", "number"], ["opacity", "number", 0.05], ["ax", "number", 0.05], ["ay", "number", 0.05]],
  bar: [["id", "text"], ["values", "list"], ["colors", "colors"], ["sweep", "number", 0.05], ["x", "number"], ["y", "number"], ["w", "number"], ["h", "number"], ["rot", "number"], ["opacity", "number", 0.05], ["ax", "number", 0.05], ["ay", "number", 0.05]],
  box: [["id", "text"], ["x", "number"], ["y", "number"], ["w", "number"], ["h", "number"], ["rot", "number"], ["round", "number", 0.05], ["fill", "color"], ["opacity", "number", 0.05], ["ax", "number", 0.05], ["ay", "number", 0.05]],
  text: [["id", "text"], ["text", "text"], ["x", "number"], ["y", "number"], ["size", "number"], ["rot", "number"], ["fill", "color"], ["opacity", "number", 0.05], ["ax", "number", 0.05], ["ay", "number", 0.05]],
};
const HINTS = {
  id: "Same id on the next slide = morph.",
  round: "0 = square corners, 1 = circle/pill.",
  values: "Comma-separated numbers. Change them on the next slide and the chart morphs.",
  colors: "Comma-separated hex colours, one per value (blank = default palette).",
  sweep: "How much is drawn: 0 → 1 between slides = draw-in animation.",
  inner: "Donut hole size: 0 = pie, 0.6 = donut.",
  ay: "Rotation anchor, as a fraction of w/h (0 = centre, ±0.5 = edge). Drag the orange marker (Alt-drag while it's at the centre). It snaps to corners and edges; hold Alt for free placement.",
};

// The value all selected objects share, or null when they differ.
function shared(objs, key) {
  const key2 = v => (Array.isArray(v) ? JSON.stringify(v) : v);
  const v = objs[0][key];
  return objs.every(o => key2(o[key]) === key2(v)) ? v : null;
}

function renderProps() {
  const objs = selObjs();
  if (!objs.length) { props.innerHTML = '<p class="empty">Select an object<br><br>Shift-click or drag a box to select several.</p>'; return; }
  const many = objs.length > 1;
  const fields = FIELDS[objs[0].type].filter(([key]) =>
    !(many && key === "id") && objs.every(o => FIELDS[o.type].some(f => f[0] === key)));
  const NAMES = { box: "Shape", text: "Text", pie: "Pie chart", bar: "Bar chart" };
  const title = many ? `${objs.length} objects` : NAMES[objs[0].type];
  props.innerHTML = `<h3>${title}</h3>`;
  for (const [key, type, step] of fields) {
    const label = document.createElement("label");
    label.textContent = key;
    const input = document.createElement("input");
    input.type = type === "list" || type === "colors" ? "text" : type;
    input.dataset.kind = type;
    input.dataset.key = key;
    if (step) input.step = step;
    label.append(input);
    props.append(label);
    input.addEventListener("input", () => setProp(key, input));
    if (HINTS[key]) {
      const hint = document.createElement("small");
      hint.textContent = HINTS[key];
      props.append(hint);
    }
  }
  syncProps(true);
}

function syncProps(force = false) {
  const objs = selObjs();
  if (!objs.length) return;
  props.querySelectorAll("input").forEach(i => {
    if (!force && document.activeElement === i) return;
    let v = shared(objs, i.dataset.key);
    if (i.dataset.kind === "colors" && v === undefined) v = [];
    if (Array.isArray(v)) v = v.join(", ");
    if (i.type === "color") i.value = v ?? objs[0][i.dataset.key];
    else { i.value = v ?? ""; i.placeholder = v === null ? "mixed" : ""; }
  });
}

function setProp(key, input) {
  const objs = selObjs();
  if (key === "id") {
    const o = objs[0], v = input.value.trim();
    const clash = slide().objects.some(x => x !== o && x.id === v);
    input.classList.toggle("bad", !v || clash);
    if (!v || clash) return;
    o.id = v;
    sel = new Set([v]);
  } else if (input.dataset.kind === "list") {
    const v = input.value.split(/[\s,]+/).filter(Boolean).map(Number);
    const bad = !v.length || v.some(n => Number.isNaN(n) || n < 0);
    input.classList.toggle("bad", bad);
    if (bad) return;
    objs.forEach(o => (o[key] = v));
  } else if (input.dataset.kind === "colors") {
    const v = input.value.split(/[\s,]+/).filter(Boolean);
    const bad = v.some(c => !/^#[0-9a-f]{6}$/i.test(c));
    input.classList.toggle("bad", bad);
    if (bad) return;
    objs.forEach(o => (v.length ? (o[key] = v) : delete o[key]));
  } else if (input.type === "number") {
    const v = parseFloat(input.value);
    if (Number.isNaN(v)) return;
    objs.forEach(o => (o[key] = v));
  } else {
    objs.forEach(o => (o[key] = input.value));
  }
  changed({ keepProps: true });
}

// ---------- slides panel ----------

const slideList = document.getElementById("slideList");

function renderSlides() {
  slideList.innerHTML = "";
  scene.slides.forEach((s, i) => {
    const div = document.createElement("div");
    div.className = "thumb" + (i === cur ? " active" : "");
    const c = document.createElement("canvas");
    c.width = 320; c.height = 180;
    s.objects.forEach(o => o.type === "text" && measureText(o));
    drawFrame(c.getContext("2d"), s.objects, 0.25);
    const n = document.createElement("span");
    n.textContent = i + 1;
    const t = document.createElement("em");
    t.textContent = `${s.hold}s` + (i < scene.slides.length - 1 ? ` → ${s.transition}s` : "");
    t.title = "Hold, then morph into the next slide";
    div.append(t);
    div.append(c, n);
    div.onclick = () => { cur = i; sel = new Set(); changed({ save: false }); };
    slideList.append(div);
  });
}

function duplicateSlide() {
  scene.slides.splice(cur + 1, 0, structuredClone(slide()));
  cur++;
  changed();
}

document.getElementById("dupSlide").onclick = duplicateSlide;
document.getElementById("newSlide").onclick = () => {
  scene.slides.splice(cur + 1, 0, { hold: slide().hold, transition: slide().transition, objects: [] });
  cur++; sel = new Set();
  changed();
};
document.getElementById("delSlide").onclick = () => {
  if (scene.slides.length === 1) return;
  scene.slides.splice(cur, 1);
  cur = Math.max(0, cur - 1); sel = new Set();
  changed();
};

// ---------- toolbar ----------

document.querySelectorAll("[data-add]").forEach(b => (b.onclick = () => addObject(b.dataset.add)));
document.getElementById("del").onclick = () => sel.size && deleteSelected();
document.getElementById("front").onclick = () => moveZ(+1);
document.getElementById("back").onclick = () => moveZ(-1);
document.getElementById("play").onclick = () => play();
document.getElementById("export").onclick = () => exportAs(document.getElementById("fmt").value);

const trans = document.getElementById("trans"), hold = document.getElementById("hold"), bg = document.getElementById("bg");
// Hold and Morph belong to the current slide (Morph = time to morph into the next slide).
trans.oninput = () => { const v = parseFloat(trans.value); if (v > 0) { slide().transition = v; changed({ keepProps: true }); } };
hold.oninput = () => { const v = parseFloat(hold.value); if (v >= 0) { slide().hold = v; changed({ keepProps: true }); } };
function syncTiming() {
  const last = cur === scene.slides.length - 1;
  if (document.activeElement !== hold) hold.value = slide().hold;
  if (document.activeElement !== trans) trans.value = slide().transition;
  trans.disabled = last;
  trans.title = last ? "Last slide: nothing to morph into" : "Morph from this slide into the next";
}
bg.oninput = () => { scene.background = bg.value; changed({ keepProps: true }); };

// ---------- saving ----------

const status = document.getElementById("status");
const setStatus = s => (status.textContent = s);
let saveTimer = null;

function changed({ save = true, keepProps = false } = {}) {
  render();
  renderSlides();
  syncTiming();
  if (keepProps) syncProps(); else renderProps();
  if (!save) return;
  setStatus("Unsaved");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const r = await fetch("/api/scene", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(scene, null, 2) });
      setStatus(r.ok ? "Saved" : "Save failed");
    } catch {
      setStatus("Save failed");
    }
  }, 400);
}

async function load() {
  try {
    const r = await fetch("/api/scene");
    scene = (r.ok && (await r.json())) || newScene();
  } catch {
    scene = newScene();
  }
  // Scenes saved before anchors existed
  scene.slides.forEach(s => s.objects.forEach(o => { o.ax ??= 0; o.ay ??= 0; }));
  // Scenes saved when hold/morph were global: copy them onto every slide.
  for (const s of scene.slides) {
    s.hold ??= scene.hold ?? 0.6;
    s.transition ??= scene.transition ?? 1;
  }
  delete scene.hold;
  delete scene.transition;
  bg.value = scene.background;
  changed({ save: false });
}

window.addEventListener("resize", render);
load();
