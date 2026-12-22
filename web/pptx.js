// PPTX export: the whole deck becomes one PowerPoint slide.
// The animation is rendered frame by frame to an H.264 MP4 that fills the
// slide and starts by itself. Browsers that can't encode H.264 embed a GIF.
// Uses the scene, drawing and GIF code in app.js; no libraries.

const PPTX_FPS = 60, PPTX_SCALE = 1.5;          // 1280×720 scene → 1920×1080 video
const PPTX_SETTLE = 10;                          // frames encoded per hold, so the still sharpens up

async function exportPptx() {
  if (playing) return;
  playing = true;
  try {
    scene.slides.forEach(s => s.objects.forEach(o => o.type === "text" && measureText(o)));
    const config = await h264Config();
    const file = config
      ? await pptxWithVideo(await renderMp4(config))
      : pptxWithGif(await renderGif({ w: W, h: H, loop: false }));
    download(new Blob([file], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }), "pptx");
    setStatus(config ? "Exported" : "Exported as GIF (no H.264 in this browser)");
  } catch (err) {
    console.error(err);
    setStatus("PPTX export failed");
  } finally {
    playing = false;
    render();
  }
}

// ---------- video ----------

async function h264Config() {
  if (typeof VideoEncoder === "undefined") return null;
  for (const codec of ["avc1.64002a", "avc1.4d402a", "avc1.42002a", "avc1.42e02a"]) {   // high, main, baseline
    const config = { codec, width: W * PPTX_SCALE, height: H * PPTX_SCALE, framerate: PPTX_FPS, bitrate: 12e6, avc: { format: "avc" } };
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    } catch { /* try the next profile */ }
  }
  return null;
}

// Returns { mp4, poster, ms }. The poster is the first frame, so the slide
// doesn't jump when the video starts.
async function renderMp4(config) {
  const off = document.createElement("canvas");
  off.width = config.width; off.height = config.height;
  const octx = off.getContext("2d", { willReadFrequently: true });
  const samples = [];
  const colorSpace = { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false };
  let pixels = null, last = null, still = 0, lastKey = -Infinity;
  let decoder = null, failure = null, poster = null, frames = 0;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      if (meta?.decoderConfig) decoder = meta.decoderConfig;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === "key", frame: Math.round((chunk.timestamp * PPTX_FPS) / 1e6) });
    },
    error(err) { failure = err; },
  });
  try {
    encoder.configure(config);
    const total = timeline(), n = Math.max(1, Math.round(total * PPTX_FPS));
    frames = n + 1;
    for (let i = 0; i <= n; i++) {
      const objs = frameAt(Math.min(i / PPTX_FPS, total));
      // Frames in a hold are identical: after a few, let the last one stay up.
      still = objs === last ? still + 1 : 0;
      if (still >= PPTX_SETTLE && i < n) continue;
      if (!still) {
        drawFrame(octx, objs, PPTX_SCALE);
        pixels = toI420(octx.getImageData(0, 0, off.width, off.height));
        last = objs;
      }
      if (i === 0) poster = await new Promise(r => off.toBlob(r, "image/png"));
      const frame = new VideoFrame(pixels, { format: "I420", codedWidth: off.width, codedHeight: off.height, colorSpace, timestamp: Math.round((i * 1e6) / PPTX_FPS), duration: Math.round(1e6 / PPTX_FPS) });
      encoder.encode(frame, { keyFrame: i - lastKey >= PPTX_FPS * 2 });
      if (i - lastKey >= PPTX_FPS * 2) lastKey = i;
      frame.close();
      if (i % 15 === 0) { setStatus(`PPTX ${Math.round((i / n) * 100)}%`); await new Promise(r => setTimeout(r)); }
      while (encoder.encodeQueueSize > 8 && !failure) await new Promise(r => setTimeout(r, 2));
      if (failure) throw failure;
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  return {
    mp4: writeMp4(samples, decoder, config.width, config.height, PPTX_FPS, frames),
    poster: new Uint8Array(await poster.arrayBuffer()),
    ms: Math.round((frames * 1000) / PPTX_FPS),
  };
}

// RGBA → planar YUV 4:2:0, BT.709 limited range: what video players expect.
// Left to itself, Chrome encodes a canvas as full range, which players that
// ignore the flag show with crushed blacks.
// Slides are mostly flat colour, so a 2×2 block that repeats the previous
// one reuses its result.
function toI420({ data, width: w, height: h }) {
  const px = new Uint32Array(data.buffer);                        // one RGBA pixel per entry
  const out = new Uint8Array(w * h * 1.5);
  const luma = c => (16.5 + 0.18259 * (c & 255) + 0.61423 * ((c >> 8) & 255) + 0.06201 * ((c >> 16) & 255)) | 0;
  let u = w * h, v = u + (w * h) / 4;
  let flat = -1, Y = 0, U = 0, V = 0;                             // the last single-colour block
  for (let j = 0; j < h; j += 2) {
    for (let p = j * w, end = p + w; p < end; p += 2, u++, v++) {
      const q = p + w, a = px[p], b = px[p + 1], c = px[q], d = px[q + 1];
      const same = a === b && a === c && a === d;
      if (!same || a !== flat) {
        const r = ((a & 255) + (b & 255) + (c & 255) + (d & 255)) / 4;
        const g = (((a >> 8) & 255) + ((b >> 8) & 255) + ((c >> 8) & 255) + ((d >> 8) & 255)) / 4;
        const l = (((a >> 16) & 255) + ((b >> 16) & 255) + ((c >> 16) & 255) + ((d >> 16) & 255)) / 4;
        const cb = 128.5 - 0.10064 * r - 0.33857 * g + 0.43922 * l;
        const cr = 128.5 + 0.43922 * r - 0.39894 * g - 0.04027 * l;
        if (!same) {
          out[p] = luma(a); out[p + 1] = luma(b); out[q] = luma(c); out[q + 1] = luma(d);
          out[u] = cb; out[v] = cr;
          continue;
        }
        flat = a; Y = luma(a); U = cb; V = cr;
      }
      out[p] = out[p + 1] = out[q] = out[q + 1] = Y;
      out[u] = U; out[v] = V;
    }
  }
  return out;
}

// ---------- MP4 container ----------
// MediaRecorder writes fragmented MP4s, which PowerPoint may not accept, so
// this writes a plain one: a single video track with its index up front.

function joinBytes(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const utf8 = s => new TextEncoder().encode(s);
const be16 = (...v) => Uint8Array.from(v.flatMap(x => [(x >> 8) & 255, x & 255]));
const be32 = (...v) => Uint8Array.from(v.flatMap(x => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]));
const box = (type, ...parts) => {
  const body = joinBytes(parts);
  return joinBytes([be32(body.length + 8), utf8(type), body]);
};

// samples are in decode order: { data, key, frame }, frame = when it shows.
// Each one stays up until the next; the video is `frames` long in total.
function writeMp4(samples, decoder, w, h, fps, frames) {
  const n = samples.length, TICK = 1000, scale = fps * TICK, duration = frames * TICK;
  const ms = Math.round((frames * 1000) / fps);
  const times = samples.map(s => s.frame).sort((a, b) => a - b);
  const matrix = be32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

  // Encoders may reorder frames (B-frames): store the offset from decode to
  // display time, and an edit list that skips the resulting initial delay.
  const delay = Math.max(...samples.map((s, i) => times[i] - s.frame));
  const ctts = delay ? [box("ctts", be32(0, n, ...samples.flatMap((s, i) => [1, (s.frame - times[i] + delay) * TICK])))] : [];

  const avcC = decoder.description;
  const config = ArrayBuffer.isView(avcC) ? new Uint8Array(avcC.buffer, avcC.byteOffset, avcC.byteLength) : new Uint8Array(avcC);
  const avc1 = box("avc1",
    be16(0, 0, 0, 1), be32(0, 0, 0, 0), be16(w, h), be32(0x480000, 0x480000, 0), be16(1),
    new Uint8Array(32), be16(24, 0xffff), box("avcC", config), box("colr", utf8("nclx"), be16(1, 1, 1), Uint8Array.of(0)));   // BT.709, limited range
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));

  const moov = dataStart => box("moov",
    box("mvhd", be32(0, 0, 0, 1000, ms, 0x10000), be16(0x100, 0), be32(0, 0), matrix, new Uint8Array(24), be32(2)),
    box("trak",
      box("tkhd", be32(3, 0, 0, 1, 0, ms, 0, 0, 0, 0), matrix, be32(w * 0x10000, h * 0x10000)),
      box("edts", box("elst", be32(0, 1, ms, delay * TICK, 0x10000))),
      box("mdia",
        box("mdhd", be32(0, 0, 0, scale, duration), be16(0x55c4, 0)),          // language "und"
        box("hdlr", be32(0, 0), utf8("vide"), be32(0, 0, 0), utf8("ryusei\0")),
        box("minf",
          box("vmhd", be32(1, 0, 0)),
          box("dinf", box("dref", be32(0, 1), box("url ", be32(1)))),
          box("stbl",
            box("stsd", be32(0, 1), avc1),
            box("stts", be32(0, n, ...times.flatMap((t, i) => [1, ((times[i + 1] ?? frames) - t) * TICK]))),
            ...ctts,
            box("stss", be32(0, keys.length, ...keys)),
            box("stsc", be32(0, 1, 1, n, 1)),
            box("stsz", be32(0, 0, n, ...samples.map(s => s.data.length))),
            box("stco", be32(0, 1, dataStart)))))));

  const ftyp = box("ftyp", utf8("isom"), be32(0x200), utf8("isomiso2avc1mp41"));
  const head = ftyp.length + moov(0).length + 8;
  return joinBytes([ftyp, moov(head), box("mdat", ...samples.map(s => s.data))]);
}

// ---------- ZIP container (stored, not compressed: the media already is) ----------

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function writeZip(files) {
  const le = (size, ...v) => Uint8Array.from(v.flatMap(x => Array.from({ length: size }, (_, i) => (x >>> (8 * i)) & 255)));
  const local = [], central = [];
  let at = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = utf8(path), data = typeof content === "string" ? utf8(content) : content;
    // version 2.0, no flags, stored, dated 1980-01-01, crc, sizes, name length, no extra field
    const info = joinBytes([le(2, 20, 0, 0, 0, 0x21), le(4, crc32(data), data.length, data.length), le(2, name.length, 0)]);
    local.push(le(4, 0x04034b50), info, name, data);
    central.push(le(4, 0x02014b50), le(2, 20), info, le(2, 0, 0, 0), le(4, 0, at), name);
    at += 30 + name.length + data.length;
  }
  const dir = joinBytes(central), n = Object.keys(files).length;
  return joinBytes([...local, dir, le(4, 0x06054b50), le(2, 0, 0, n, n), le(4, dir.length, at), le(2, 0)]);
}

// ---------- PPTX ----------

const SLIDE_W = 12192000, SLIDE_H = 6858000;    // 16:9 widescreen, in EMU
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const MEDIA = "http://schemas.microsoft.com/office/2007/relationships/media";
const FULL_SLIDE = `<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${SLIDE_W}" cy="${SLIDE_H}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>`;
const LOCK = '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>';
const EMPTY_TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';

function relsXml(targets) {   // [[type, target], …] → rId1, rId2, …
  return `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets
    .map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type.includes(":") ? type : OFFICE + type}" Target="${target}"/>`).join("")}</Relationships>`;
}

function pptxWithVideo({ mp4, poster, ms }) {
  const pic = `<p:pic><p:nvPicPr><p:cNvPr id="2" name="ryusei animation"><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr>${LOCK}<p:nvPr><a:videoFile r:link="rId2"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="rId3"/></p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rId4"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>${FULL_SLIDE}</p:pic>`;
  return writePptx(pic, autoplayXml(2, ms),
    [["video", "../media/media1.mp4"], [MEDIA, "../media/media1.mp4"], ["image", "../media/image1.png"]],
    { "ppt/media/media1.mp4": mp4, "ppt/media/image1.png": poster });
}

function pptxWithGif(gif) {
  const pic = `<p:pic><p:nvPicPr><p:cNvPr id="2" name="ryusei animation"/>${LOCK}<p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>${FULL_SLIDE}</p:pic>`;
  return writePptx(pic, "", [["image", "../media/image1.gif"]], { "ppt/media/image1.gif": gif });
}

// The "Start: Automatically" setting: play shape `id` as soon as the slide shows.
function autoplayXml(id, ms) {
  const target = `<p:tgtEl><p:spTgt spid="${id}"/></p:tgtEl>`;
  const par = (cTn, start, inner) => `<p:par><p:cTn ${cTn}><p:stCondLst>${start}</p:stCondLst><p:childTnLst>${inner}</p:childTnLst></p:cTn></p:par>`;
  const now = '<p:cond delay="0"/>';
  const play = `<p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="6" dur="${ms}" fill="hold"/>${target}</p:cBhvr></p:cmd>`;
  const main = par('id="3" fill="hold"', '<p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>',
    par('id="4" fill="hold"', now,
      par('id="5" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="afterEffect"', now, play)));
  const step = (list, evt) => `<p:${list}><p:cond evt="${evt}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:${list}>`;
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>`
    + `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${main}</p:childTnLst></p:cTn>${step("prevCondLst", "onPrev")}${step("nextCondLst", "onNext")}</p:seq>`
    + `<p:video><p:cMediaNode vol="80000"><p:cTn id="7" fill="hold" display="0"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst></p:cTn>${target}</p:cMediaNode></p:video>`
    + `</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
}

// The smallest set of parts PowerPoint needs around one slide.
function writePptx(pic, timing, slideRels, media) {
  const type = kind => `application/vnd.openxmlformats-officedocument.${kind}+xml`;
  const part = (path, kind) => `<Override PartName="/ppt/${path}" ContentType="${type(kind)}"/>`;
  const background = `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${scene.background.slice(1).toUpperCase()}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
  return writeZip({
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="gif" ContentType="image/gif"/><Default Extension="mp4" ContentType="video/mp4"/>`
      + part("presentation.xml", "presentationml.presentation.main") + part("slideMasters/slideMaster1.xml", "presentationml.slideMaster")
      + part("slideLayouts/slideLayout1.xml", "presentationml.slideLayout") + part("slides/slide1.xml", "presentationml.slide")
      + part("theme/theme1.xml", "theme") + "</Types>",
    "_rels/.rels": relsXml([["officeDocument", "ppt/presentation.xml"]]),
    "ppt/presentation.xml": `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="${SLIDE_H}" cy="9144000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": relsXml([["slideMaster", "slideMasters/slideMaster1.xml"], ["slide", "slides/slide1.xml"], ["theme", "theme/theme1.xml"]]),
    "ppt/slideMasters/slideMaster1.xml": `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": relsXml([["slideLayout", "../slideLayouts/slideLayout1.xml"], ["theme", "../theme/theme1.xml"]]),
    "ppt/slideLayouts/slideLayout1.xml": `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": relsXml([["slideMaster", "../slideMasters/slideMaster1.xml"]]),
    "ppt/theme/theme1.xml": themeXml(),
    "ppt/slides/slide1.xml": `${XML}<p:sld ${NS}><p:cSld>${background}<p:spTree>${EMPTY_TREE}${pic}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${timing}</p:sld>`,
    "ppt/slides/_rels/slide1.xml.rels": relsXml([["slideLayout", "../slideLayouts/slideLayout1.xml"], ...slideRels]),
    ...media,
  });
}

function themeXml() {
  const colours = { dk1: "000000", lt1: "FFFFFF", dk2: "15171C", lt2: "D8DBE2", accent1: "7AA2FF", accent2: "FF9E64", accent3: "7EE0A0", accent4: "E6B450", accent5: "F7768E", accent6: "BB9AF7", hlink: "2AC3DE", folHlink: "C0CAF5" };
  const font = tag => `<a:${tag}><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${tag}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="ryusei"><a:themeElements><a:clrScheme name="ryusei">${Object.entries(colours)
    .map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join("")}</a:clrScheme><a:fontScheme name="ryusei">${font("majorFont")}${font("minorFont")}</a:fontScheme><a:fmtScheme name="ryusei"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050]
    .map(w => `<a:ln w="${w}">${fill}</a:ln>`).join("")}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}
