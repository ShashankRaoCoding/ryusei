# ryusei (流星)

A minimal PowerPoint-Morph-style animation editor: a [kumo](https://github.com/ShashankRaoCoding/kumo) server plus plain HTML/CSS/JS on a canvas.

## Run

```bash
go mod tidy        # fetches kumo (and its sqlite dependency)
go run . -addr 127.0.0.1:8407 -scene scene.json
```

Open http://127.0.0.1:8407. The scene autosaves to `scene.json`.

## Use

1. Add shapes/text on slide 1.
2. **Duplicate** the slide. The copy keeps the same ids.
3. Move, resize (corner handle, Shift = square), recolour, or change `round` / `rot` / `opacity`.
4. **Play** (or Space) to preview; pick **MP4**, **GIF**, **WebM** or **PPTX** and **Export** to download it.

Objects with the same `id` on consecutive slides morph; objects only on one side fade in or out. Rename an id to link two different objects. A rect and a circle are the same `box` type (`round` 0 → 1), so they morph into each other smoothly. Changed text crossfades along the morph path.

## Editing

| Action | How |
|---|---|
| Multi-select | Shift/Ctrl-click, or drag a box on empty canvas; Ctrl+A selects all, Esc clears |
| Edit several at once | The properties panel applies to every selected object ("mixed" = values differ) |
| Resize | Drag a handle: the opposite edge/corner stays put. Alt = from centre, Shift = keep ratio (text always keeps ratio) |
| Rotate | Drag the round handle above the selection; Shift snaps to 15°. Groups rotate around their centre |
| Rotation anchor | Drag the orange marker (Alt-drag while it's at the centre); it snaps to corners/edges, Alt for free placement. Morphs swing around the anchor |
| Duplicate | Ctrl+D objects (new ids, so they fade in), Ctrl+Shift+D slide (same ids, so they morph) |
| Copy to another slide | Ctrl+C, switch slide, Ctrl+V; the id is kept if free, so it morphs |
| Nudge | Arrow keys (Shift = 10 px) |
| Timing | Hold and Morph → in the toolbar belong to the current slide: how long it stays, then how long it takes to morph into the next. Shown on each thumbnail |

## Charts

**◔ Pie** and **▮ Bars** are objects like any other, so they morph by id. Edit them in the properties panel:

- `values`: comma-separated numbers. Change them on the next slide and slices resize / bars grow or shrink. Extra values grow in from 0; removed ones shrink away.
- `colors`: comma-separated hex colours, one per value (blank = default palette). Colours blend during the morph.
- `sweep`: 0–1, how much is drawn. 0 on one slide and 1 on the next = draw-in (pie sweeps round, bars grow up).
- `inner` (pie): donut hole, 0 = pie, ~0.6 = donut.


## Export

- **MP4 / WebM**: recorded by the browser while the animation plays (1280×720), so it takes as long as the animation. MP4 needs Chrome, Edge or Safari; Firefox can do WebM.
- **GIF**: rendered frame by frame by a small built-in encoder (640×360, 20 fps, no libraries), usually in about a second. Holds become one long frame, which keeps files small.
- **PPTX**: the whole deck becomes **one** PowerPoint slide. The animation is rendered frame by frame to a 1080p, 60 fps MP4 that fills the slide, starts by itself and stops on the last frame. It is a video, so shapes can't be edited in PowerPoint. Browsers that can't encode H.264 embed a 720p GIF instead.

## Layout

- `main.go` serves the embedded `web/` folder and loads/saves `GET|PUT /api/scene`
- `web/app.js` holds the editor, the morph engine (`between`, `frameAt`) and MP4/WebM/GIF export
- `web/pptx.js` holds PPTX export: H.264 encoding plus small MP4, ZIP and PPTX writers
