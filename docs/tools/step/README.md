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

## The nose poke with its boards

[`poke-boards.html`](poke-boards.html) builds `docs/models/v2/poke-boards.glb`: the v2 nose poke from `docs/models/v2/box.glb` with both boards in place (open it with `?save` on the same local server). The boards decide how the pieces fit:

- The **LED ring** (45.00 mm across) sits in the spring plate's Ø44.9 hole, its LEDs against the face disc so they shine through the white acrylic. Its three two-pin socket headers stand out through the outer plate's three slots, which turns it.
- The **sensor board** plugs into the ring: its pins stand where the ring's sockets are (the tool lines the boards up by their pins, 0.73 mm off their outlines' centres). It takes the place of the second back plate, which has the board's outline in the drawing and no slots for the pins.
- The **first back plate** has the header slots too, but drawn 90° from the outer plate's; turned 90° clockwise, its slots and the cut-outs it shares with the outer plate line up. The drawings don't fix how the pieces turn, so this follows the boards. (The v2 box model keeps the drawing's turn.)
- Each board is merged into one mesh per colour, so that it explodes whole; the boards' own entries in the viewer keep every component's name.
- What it can't fix: the sensor board's connector legs (the RJ45 jack and the top header) reach 1.6 mm under the board, into the first back plate, which has no holes for them.

The v3 nose poke and light hold the same two boards in the same places, from the `components` of their module files (see [`docs/data/README.md`](../../data/README.md)); the box editor, the module editor and the v3 model place them from there.
