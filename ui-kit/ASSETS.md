# Grand Exit UI kit

Open `index.html` in Chrome to run the prototype. No build step.

| File | What it is | In the extension |
|---|---|---|
| `panel.js`, `panel.css` | The full panel and floating button | Keep. Mount in a Shadow DOM |
| `powers.js` | Names, gestures, durations, 16 icons | Keep. Single source of truth |
| `effects.js` | 16 Canvas 2D exits | Keep. Feed it live tracking data |
| `demo-person.js` | Drawn room and stand-in person | Prototype only. Do not ship |
| `icons/app` | `icon.svg` and PNGs at 16, 32, 48, 128 | Manifest icons |
| `icons/powers` | 16 SVGs using `currentColor` | Same art as `powers.js` |
| `fonts` | Bowlby One, Familjen Grotesk (OFL) | Bundle locally with the licenses |
| `preview` | Reference screenshots | Match these |

## Effect contract

`GE.effects[id](c, t, s)`

- `c`: output 2D context, already painted with the saved empty room
- `t`: progress 0 to 1. The gesture and charge take about the first 0.3; at 1 the person is gone
- `s.W`, `s.H`: frame size. Effects were tuned at 960x540, so scale coordinates for other sizes
- `s.cut`: canvas with only the person on transparency (webcam x person mask)
- `s.hand`, `s.hand2`, `s.eyes`: `{x, y}` anchors in frame pixels
- `s.body`: `{x, y, w, h}` person bounds
- `s.stamp`: a number that changes on every firing. Ash snap uses it to resample the person
- `s.tmp()`: returns a cleared scratch 2D context of the same size

## Panel contract

`const panel = GE.panel(el, { fire(power), back(), capture(), close(), select(id, side), leave(on) })`

- `panel.mode('ready' | 'firing' | 'gone' | 'capture')`
- `panel.progress(0..1)` fills the main button

## Integration notes

- `@font-face` rules are ignored inside a Shadow DOM. Load the font files as ArrayBuffers and register them on `document.fonts` with the FontFace API.
- Run the panel in the isolated content-script world, not Meet's page world.
- Keep the panel out of the outgoing video: it is page UI, never drawn on the canvas.

## Colors

| | Heroes | Villains |
|---|---|---|
| Field | `#ffd400` | `#2c0f45` |
| Ink | `#14110f` | `#f3e9ff` |
| Tiles | `#f0302b` `#2447ff` `#ffffff` `#14110f` | `#7df03a` `#6a29a3` `#e0218a` `#14061f` |
