# STEP to GLB

Turns STEP assemblies, such as the circuit boards exported from Fusion, into GLB files for the viewer. It runs in the browser: [`convert.html`](convert.html) reads each STEP file with [occt-import-js](https://github.com/kovacsv/occt-import-js) (OpenCascade compiled to WebAssembly, loaded from a CDN like three.js, so nothing to install), tessellates every solid, and writes GLB with three.js's GLTFExporter.

- Part names come from the STEP product tree, so the viewer's parts list shows them.
- A part whose faces have several colours is split into one mesh per colour; the viewer's **CAD** look shows them. Give a board's manifest entry `"look": "original"` to open it in that look.
- The board is laid flat: its thinnest direction becomes up (y), with the side carrying more parts on top, centred on the origin and standing on y = 0.
- The GLB is in metres, as glTF expects: the model sits under a node scaled by 1/1000.
- Tessellation: 0.02 mm chord deviation, 0.3 rad angle.

## Running it

It needs a local server that serves `docs/` and the STEP files, and accepts `PUT /out/<name>.glb` to save the result. Then open:

```
convert.html?src=<step url>&out=<name>.glb[&src=…&out=…][&save]
```

Without `save` it only shows the models and their sizes. The boards in the viewer came from [`v2/rat poke simple v2.0.step`](../../../v2/) (`poke-sensor-board.glb`) and [`v2/ring box v1.0.step`](../../../v2/) (`poke-led-ring.glb`), saved in `docs/models/v2/pcb/`.
