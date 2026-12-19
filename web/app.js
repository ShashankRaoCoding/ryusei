// ryusei — Morph-style keyframe animation in a canvas.
// A scene is a list of slides; each slide is a list of objects with ids.
// Between two slides, objects with the same id interpolate; the rest fade.

const W = 1280, H = 720;
const NUM_PROPS = ["x", "y", "w", "h", "rot", "round", "opacity", "size"];

const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
canvas.width = W; canvas.height = H;

let scene = null;
let cur = 0;          // current slide index
let selId = null;     // selected object id
let playing = false;

// ---------- scene helpers ----------

function newScene() {
  return {
    background: "#0f1115", transition: 1, hold: 0.6,
    slides: [{ objects: [
      { id: "title", type: "text", x: 640, y: 300, w: 0, h: 0, rot: 0, round: 0, fill: "#ffffff", opacity: 1, text: "Hello, 流星", size: 72 },
      { id: "dot", type: "box", x: 640, y: 440, w: 80, h: 80, rot: 0, round: 1, fill: "#7aa2ff", opacity: 1 },
    ] }],
  };
}

const slide = () => scene.slides[cur];
const selected = () => slide().objects.find(o => o.id === selId) || null;

function nextId(prefix) {
  const used = new Set(scene.slides.flatMap(s => s.objects.map(o => o.id)));
  let n = 1;
  while (used.has(prefix + n)) n++;
  return prefix + n;
}

function addObject(kind) {
  const base = { x: W / 2, y: H / 2, rot: 0, fill: "#e6b450", opacity: 1, round: 0 };
  let o;
  if (kind === "rect") o = { ...base, id: nextId("rect"), type: "box", w: 240, h: 140 };
  if (kind === "circle") o = { ...base, id: nextId("circle"), type: "box", w: 140, h: 140, round: 1, fill: "#7ee0a0" };
  if (kind === "text") o = { ...base, id: nextId("text"), type: "text", w: 0, h: 0, text: "Text", size: 56, fill: "#ffffff" };
  slide().objects.push(o);
  selId = o.id;
  changed();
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
  c.rotate((o.rot * Math.PI) / 180);
  c.globalAlpha = Math.max(0, Math.min(1, a));
  c.fillStyle = o.fill;
  if (o.type === "box") {
    const r = Math.max(0, Math.min(1, o.round)) * Math.min(Math.abs(o.w), Math.abs(o.h)) / 2;
    c.beginPath();
    c.roundRect(-o.w / 2, -o.h / 2, o.w, o.h, r);
    c.fill();
  } else if (o.type === "text") {
    c.font = `600 ${o.size}px system-ui, sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(o.text, 0, 0);
  }
  c.restore();
}

function drawFrame(c, objects, scale = 1) {
  c.save();
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.fillStyle = scene.background;
  c.fillRect(0, 0, W, H);
  objects.forEach(o => drawObject(c, o));
  c.restore();
}

function drawSelection(o) {
  ctx.save();
  ctx.translate(o.x, o.y);
  ctx.rotate((o.rot * Math.PI) / 180);
  ctx.strokeStyle = "#7aa2ff";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(-o.w / 2 - 4, -o.h / 2 - 4, o.w + 8, o.h + 8);
  ctx.setLineDash([]);
  if (o.type === "box") {
    ctx.fillStyle = "#7aa2ff";
    ctx.fillRect(o.w / 2 - 6, o.h / 2 - 6, 12, 12);
  }
  ctx.restore();
}

function render() {
  if (playing) return;
  slide().objects.forEach(o => o.type === "text" && measureText(o));
  drawFrame(ctx, slide().objects);
  const s = selected();
  if (s) drawSelection(s);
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
  o.fill = lerpColor(a.fill, b.fill, t);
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
function timeline() {
  const n = scene.slides.length;
  return n * scene.hold + (n - 1) * scene.transition;
}
function frameAt(time) {
  const { hold, transition } = scene;
  const slides = scene.slides;
  for (let i = 0; i < slides.length; i++) {
    if (time < hold || i === slides.length - 1) return slides[i].objects;
    time -= hold;
    if (time < transition) return between(slides[i].objects, slides[i + 1].objects, ease(time / transition));
    time -= transition;
  }
  return slides[slides.length - 1].objects;
}

function play({ record = false } = {}) {
  if (playing || scene.slides.length === 0) return;
  playing = true;
  scene.slides.forEach(s => s.objects.forEach(o => o.type === "text" && measureText(o)));

  let recorder = null, chunks = [];
  if (record) {
    const type = ["video/webm;codecs=vp9", "video/webm"].find(t => MediaRecorder.isTypeSupported(t));
    recorder = new MediaRecorder(canvas.captureStream(60), { mimeType: type, videoBitsPerSecond: 8e6 });
    recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
      a.download = "ryusei.webm";
      a.click();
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

// ---------- editing on the canvas ----------

function toScene(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
function toLocal(o, p) {
  const a = (-o.rot * Math.PI) / 180, dx = p.x - o.x, dy = p.y - o.y;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}
function hit(p) {
  const objs = slide().objects;
  for (let i = objs.length - 1; i >= 0; i--) {
    const l = toLocal(objs[i], p);
    if (Math.abs(l.x) <= objs[i].w / 2 + 4 && Math.abs(l.y) <= objs[i].h / 2 + 4) return objs[i];
  }
  return null;
}

let drag = null;
canvas.addEventListener("pointerdown", e => {
  if (playing) return;
  const p = toScene(e);
  const s = selected();
  if (s && s.type === "box") {
    const l = toLocal(s, p);
    if (Math.abs(l.x - s.w / 2) < 12 && Math.abs(l.y - s.h / 2) < 12) {
      drag = { mode: "resize", o: s };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
  }
  const o = hit(p);
  selId = o ? o.id : null;
  if (o) {
    drag = { mode: "move", o, dx: p.x - o.x, dy: p.y - o.y };
    canvas.setPointerCapture(e.pointerId);
  }
  renderProps();
  render();
});
canvas.addEventListener("pointermove", e => {
  if (!drag) return;
  const p = toScene(e), o = drag.o;
  if (drag.mode === "move") {
    o.x = Math.round(p.x - drag.dx);
    o.y = Math.round(p.y - drag.dy);
  } else {
    const l = toLocal(o, p);
    o.w = Math.max(10, Math.round(Math.abs(l.x) * 2));
    o.h = Math.max(10, Math.round(Math.abs(l.y) * 2));
    if (e.shiftKey) o.w = o.h = Math.max(o.w, o.h);
  }
  render();
  syncProps();
});
canvas.addEventListener("pointerup", () => { if (drag) { drag = null; changed(); } });

window.addEventListener("keydown", e => {
  if (e.target.tagName === "INPUT") return;
  if ((e.key === "Delete" || e.key === "Backspace") && selected()) { deleteSelected(); e.preventDefault(); }
  if (e.key === " ") { play(); e.preventDefault(); }
});

function deleteSelected() {
  slide().objects = slide().objects.filter(o => o.id !== selId);
  selId = null;
  changed();
}

// ---------- properties panel ----------

const props = document.getElementById("props");
const FIELDS = {
  box: [["id", "text"], ["x", "number"], ["y", "number"], ["w", "number"], ["h", "number"], ["rot", "number"], ["round", "number", 0.05], ["fill", "color"], ["opacity", "number", 0.05]],
  text: [["id", "text"], ["text", "text"], ["x", "number"], ["y", "number"], ["size", "number"], ["rot", "number"], ["fill", "color"], ["opacity", "number", 0.05]],
};

function renderProps() {
  const o = selected();
  if (!o) { props.innerHTML = '<p class="empty">Select an object</p>'; return; }
  props.innerHTML = `<h3>${o.type === "box" ? "Shape" : "Text"}</h3>`;
  for (const [key, type, step] of FIELDS[o.type]) {
    const label = document.createElement("label");
    label.textContent = key;
    const input = document.createElement("input");
    input.type = type;
    input.dataset.key = key;
    if (step) input.step = step;
    input.value = o[key];
    input.addEventListener("input", () => setProp(o, key, input));
    label.append(input);
    props.append(label);
    if (key === "id") {
      const hint = document.createElement("small");
      hint.textContent = "Same id on the next slide = morph.";
      props.append(hint);
    }
    if (key === "round") {
      const hint = document.createElement("small");
      hint.textContent = "0 = square corners, 1 = circle/pill.";
      props.append(hint);
    }
  }
}

function syncProps() {
  const o = selected();
  if (!o) return;
  props.querySelectorAll("input").forEach(i => {
    if (document.activeElement !== i) i.value = o[i.dataset.key];
  });
}

function setProp(o, key, input) {
  if (key === "id") {
    const v = input.value.trim();
    const clash = slide().objects.some(x => x !== o && x.id === v);
    input.classList.toggle("bad", !v || clash);
    if (!v || clash) return;
    o.id = selId = v;
  } else if (input.type === "number") {
    const v = parseFloat(input.value);
    if (Number.isNaN(v)) return;
    o[key] = v;
  } else {
    o[key] = input.value;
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
    const tctx = c.getContext("2d");
    s.objects.forEach(o => o.type === "text" && measureText(o));
    drawFrame(tctx, s.objects, 0.25);
    const n = document.createElement("span");
    n.textContent = i + 1;
    div.append(c, n);
    div.onclick = () => { cur = i; selId = null; changed({ save: false }); };
    slideList.append(div);
  });
}

document.getElementById("dupSlide").onclick = () => {
  scene.slides.splice(cur + 1, 0, structuredClone(slide()));
  cur++;
  changed();
};
document.getElementById("newSlide").onclick = () => {
  scene.slides.splice(cur + 1, 0, { objects: [] });
  cur++; selId = null;
  changed();
};
document.getElementById("delSlide").onclick = () => {
  if (scene.slides.length === 1) return;
  scene.slides.splice(cur, 1);
  cur = Math.max(0, cur - 1); selId = null;
  changed();
};

// ---------- toolbar ----------

document.querySelectorAll("[data-add]").forEach(b => (b.onclick = () => addObject(b.dataset.add)));
document.getElementById("del").onclick = () => selected() && deleteSelected();
document.getElementById("front").onclick = () => moveZ(+1);
document.getElementById("back").onclick = () => moveZ(-1);
document.getElementById("play").onclick = () => play();
document.getElementById("export").onclick = () => play({ record: true });

function moveZ(dir) {
  const o = selected();
  if (!o) return;
  const objs = slide().objects.filter(x => x !== o);
  slide().objects = dir > 0 ? [...objs, o] : [o, ...objs];
  changed();
}

const trans = document.getElementById("trans"), hold = document.getElementById("hold"), bg = document.getElementById("bg");
trans.oninput = () => { const v = parseFloat(trans.value); if (v > 0) { scene.transition = v; changed({ keepProps: true }); } };
hold.oninput = () => { const v = parseFloat(hold.value); if (v >= 0) { scene.hold = v; changed({ keepProps: true }); } };
bg.oninput = () => { scene.background = bg.value; changed({ keepProps: true }); };

// ---------- saving ----------

const status = document.getElementById("status");
const setStatus = s => (status.textContent = s);
let saveTimer = null;

function changed({ save = true, keepProps = false } = {}) {
  render();
  renderSlides();
  if (!keepProps) renderProps();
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
  trans.value = scene.transition;
  hold.value = scene.hold;
  bg.value = scene.background;
  changed({ save: false });
}

load();
