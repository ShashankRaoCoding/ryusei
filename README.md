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
4. **Play** (or Space) to preview; **WebM** records the animation and downloads it.

Objects with the same `id` on consecutive slides morph; objects only on one side fade in or out. Rename an id to link two different objects. A rect and a circle are the same `box` type (`round` 0 → 1), so they morph into each other smoothly. Changed text crossfades along the morph path.

## Layout

- `main.go` serves the embedded `web/` folder and loads/saves `GET|PUT /api/scene`
- `web/app.js` holds the editor, the morph engine (`between`, `frameAt`) and export
