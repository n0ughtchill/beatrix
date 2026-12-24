# Beatrix

A tiny browser drum machine with a 909-inspired faceplate. Pure HTML, CSS and JavaScript — no dependencies, no build step, no samples.

![Beatrix drum machine](screenshot.png)

## Features

- **16-step sequencer** with a lookahead scheduler for tight timing
- **10 synthesized voices** via the Web Audio API: bass drum, snare, toms, rimshot, clap, crash, ride, cowbell, hi-hat open and closed
- **Paint steps** by clicking and dragging; click a step again to turn it into a louder teal **accent**
- **Per-track controls**: mute, solo, volume, and Tune/Decay knobs (the kick also has Attack)
- **Master effects**: compression and distortion knobs
- **Tempo slider**, and a **dice** button that rolls a fresh beat
- **Reorder tracks** by dragging their headers
- Responsive layout, worn spray-painted faceplate and all

## Run it

Just open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server
```

then visit <http://localhost:8000>.

## Controls

| Action | What it does |
| --- | --- |
| Click a step | off → on → accent → off |
| Hold and drag steps | paint every step you sweep over |
| Space | play / stop |
| Dice button | randomize the beat |
| M / S | mute / solo a track |
| Drag a track header | reorder tracks |
| Knob drag / arrow keys | adjust values; double-click resets |

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Layout and the decorative faceplate SVG |
| `style.css` | 909-style theme, knobs and responsive layout |
| `app.js` | Web Audio voice synthesis, sequencer and UI logic |
