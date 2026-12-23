# Modular behavioral box
Drawings for cutting all the necessary pieces for assembling a modular behavioral box for rats and mice from acrylic sheet (5 mm as built; v3 is generated for 5 mm sheet for rats or 3 mm for mice).

<p align="center">
  <a href="https://flipe-rodrigues.github.io/modular-behavioral-box/">
    <img src="https://github.com/user-attachments/assets/772f6224-1d22-4d6e-9ab9-e0341415e778" width="520" alt="A populated modular behavioral box. Click to open the interactive 3D viewer.">
  </a>
  <br>
  <a href="https://flipe-rodrigues.github.io/modular-behavioral-box/"><b>▶ Open the interactive 3D viewer</b></a>
  &nbsp;·&nbsp;
  <a href="https://flipe-rodrigues.github.io/modular-behavioral-box/editor.html"><b>Design a v3 box in the editor</b></a>
  &nbsp;·&nbsp;
  <a href="https://flipe-rodrigues.github.io/modular-behavioral-box/module.html"><b>Design a module</b></a>
</p>

Most behavioral boxes are built around one task: the ports, lights and speakers are fixed where the first experiment needed them. This box makes the **wall itself modular**. Each of its six walls is a grid of identical slots, and any sensor or actuator (poke, light, speaker, microphone, camera, vent, landmark, …) is built into a module the size of one slot. A module twist-locks into any slot on any wall, so you can rearrange a task's layout without cutting new parts. Everything is laser-cut from 5 mm acrylic and bonded in three layers (inner, middle, outer), with M3 hardware.

## Explore in 3D

The [viewer](https://flipe-rodrigues.github.io/modular-behavioral-box/) runs in the browser with nothing to install. Drag to orbit, scroll to zoom and click any part to see its name and size. Use the controls to:

- **Explode** the assembly, so you can see how walls, layers, modules and twist-locks fit together;
- **Section** it along X, Y or Z, to look inside the box and through the three acrylic layers (the cut faces are filled in each layer's colour);
- **Open the lids** on their hinges and **turn the modules** between locked and the angle they go in at (v3, in the viewer and the box editor);
- switch between **Acrylic** (inner white, middle black, outer crystal), **CAD** and **Clay** colours, plus wireframe and **Flat** (the lighting off: no reflections, edges drawn);
- **isolate**, hide or filter individual parts, and show overall **dimensions**;
- put an adult Long-Evans **rat** (22 cm head and body, its tail curled round it) and/or a C57BL/6 **mouse** (a 3D scan of a 22 g female, at its own size) to scale inside the box or beside it ([sources and licences](docs/models/animals/README.md));
- look at the poke's **circuit boards** (v2: the sensor board and the LED ring), on their own or in place in the poke, converted from their STEP files in [`v2/`](v2/);
- save a **PNG** of the current view.

The [box editor](https://flipe-rodrigues.github.io/modular-behavioral-box/editor.html) can also plan **cameras** for markerless 3D pose estimation (v3). Put a Camera module wherever you want a camera (on the ceiling, or high on a side wall out of the animal's reach). Its planner then picks a Teledyne FLIR Blackfly S camera (all at least 120 fps), a C-mount lens for each slot and where each one points. Cameras placed symmetrically (in the four corners of the ceiling, say) are mounted the same way, so as not to bring asymmetries into the pose estimates. Where it can, a lens reaches into the box through a bore printed along its axis, so its view is not cropped. It plans again whenever the cameras move. A panel on the right shows what each camera sees, rendered from its lens, and the 3D error over the floor. Each setup it recommends opens to a shopping list, with links to sellers in the EU, and to how well it sees at each height, up to a rearing animal's. It also gives each camera's mount as an STL to print. The editor can also put a rat or a mouse to scale on the floor, and light the LED rings of the pokes and lights in any colour, and the cameras' views show both ([how it works](docs/data/README.md#cameras-camerasjson)).

Jump straight to a model:

| | Full assembly | Walls | Modules |
|---|---|---|---|
| **v1**, original | [With modules](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/box) · [Layers only](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/box-layers) | [With modules](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/wall) · [Layers only](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/wall-frame) | [Blank](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/blank) · [Poke](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/poke) · [Light](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/light) · [Speaker](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/speaker) · [Microphone](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/microphone) · [Camera](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/camera) · [DHT11](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/dht11) · [Vent](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/vent) · [Landmark](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/landmark) · [Twist-lock](https://flipe-rodrigues.github.io/modular-behavioral-box/#v1/lock) |
| **v2**, redesign (frozen) | [With modules](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/box) · [Layers only](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/box-layers) | [With modules](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/wall) · [Layers only](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/wall-layers) · [Lid](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/lid) | [Poke](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/poke) · [Blank](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/blank) · [Light](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/light) · [Perforated](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/perforated) · [Speaker](https://flipe-rodrigues.github.io/modular-behavioral-box/#v2/speaker) |
| **v3**, in development | [With modules](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/box) · [Layers only](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/box-layers) | [With modules](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/wall) · [Layers only](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/wall-layers) · [Lid](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/lid) | [Poke](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/poke) · [Cover](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/blank) · [Light](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/light) · [Speaker](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/speaker) · [Temp + humidity](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/temp-humidity) · [Lever](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/lever) · [Visaton K 36 WP speaker](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/speaker-k36wp) · [Adafruit AHT20 sensor](https://flipe-rodrigues.github.io/modular-behavioral-box/#v3/aht20-4566) |

> [!NOTE]
> The viewer loads `.glb` models from [`docs/models/`](docs/models/). v1 and v2 are rebuilt from their laser-cut drawings (`v1-original/`, `v2/`) and are frozen. v3 is generated from data ([`docs/data/`](docs/data/README.md)) for either sheet and any box size; its walls still match the v2 wall drawing. Every acrylic piece is extruded to the sheet thickness. The scripts are in [`docs/tools/from-drawings/`](docs/tools/from-drawings/). For v2 and v3, the drawings don't show how a module's pieces stack, so the model stacks them in drawing order. A SolidWorks export can replace it (see [docs/EXPORTING.md](docs/EXPORTING.md)). The list of models, the filters that pick out single walls and modules, and the colours all live in [`docs/models/manifest.json`](docs/models/manifest.json).

## Versions

- **v1** is the original box: six walls, each a 5 × 5 grid of module slots, joined with M3 screws and nuts. The modules are held by twist-locks. The laser-cut drawings and print-ready PDFs are what the assembly steps below use, and the 3D viewer's model is built directly from them.
- **v2** is a redesign, modelled in SolidWorks. It is still a cube of six 5 × 5 walls, but every wall has a removable lid over its middle 3 × 3 slots, and replaces the four twist-locks per module with round modules that lock with a spring plate and a twist. Frozen as uploaded (the drawings and SolidWorks files in [`v2/`](v2/)).
- **v3** is v2 turned into data and developed from there; the box and module editors work on v3 only. It comes in two sizes from the same files: for rats, from 5 mm acrylic with M3 screws; for mice, from 3 mm acrylic with M2 screws, at 3/5 the size. Every corner is rounded, peek holes show whether a module is locked, and modules have three layers: the cover is turned by hand, its clear outer plate an X-shaped cross with finger notches whose tips stop it at the lock, with a hex key socket for a stiff lock; The ceiling has its vents built in, not as modules: at the slot junctions and along its edges, holes in the inner layer and holes in the outer layer, off each other, joined by a pocket in the black middle layer, so air passes but not in a straight line (light still reaches the pocket through the clear outer layer). The light is lit as in v1, through a solid white face, as a ring round a black disc. The poke has its opal lens, which its IR beam crosses, with black crescents that keep the LED ring's light from the IR receiver. Modules show what they hold: the poke and the light the poke's two circuit boards, the speaker module its Visaton K 36 WP, the temperature and humidity module its Adafruit AHT20 sensor board. Lids are hinged: two 3D-printed friction hinges on one edge, two printed spring latches on the other, pulled toward the lid's middle to open and snapping shut by themselves, all held by nylon screws into nuts; the lid has the same screw holes on every edge, so one lid fits whichever edge it is hinged on; the box editor sets each wall's hinge edge (or leaves a wall's lid out: the floor has none unless you ask) and lists the screws, pins and springs to buy. The walls' joint nuts drop in from outside, through a slit in the outer layer, once the walls stand together; the model shows the joint screws and nuts in place. One test coupon tests the twist-lock, the vents and the joints at once: a one-slot wall, six of which close into a box ([`v3/test-coupon/`](v3/test-coupon/)). The printed parts are STL files in [`docs/models/v3/print/`](docs/models/v3/print/).

<!--
## Project structure
- **drawings/**: Contains vector graphics files for all components of the box (i.e., walls & modules).
- **media/**: Contains photos, videos & sketches illustrating some of the mechanisms and assembly steps.
- **print/**: Contains all laser-cutter-ready .pdf files.
-->

## Parts list

- General across all walls & modules:
  - 5-mm-thick acrylic;
  - 20-mm M3 spacers;
  - 10-mm M3 screws;
  - M3 nuts;
  - acrylic glue + brush;

- Specific to poke & light modules:
  - NeoPixel 16-LED RGB rings;

> [!CAUTION]
> Be sure to always wear a mask and gloves whenever handling acrylic glue, and to do it in a well-ventilated place.

## Assembly

<!--### I. One box, one wall at a time-->

**1.** Print/cut the three files under [print/wall](print/wall/), each in a 450x450 mm sheet of 5-mm-thick acrylic of your chosen color for the _inner_, _middle_ and _outer_ layers of the wall (respectively _white_, _black_ and _crystal_ in all examples below);

> missing media

**2.** Screw the outermost pieces of the three layers together to create a jig for gluing walls;
> [!TIP]
> Glue the three layers of the jig itself after aligning them with the screws.

<img src="https://github.com/user-attachments/assets/5c28d7e2-2dcf-4efd-8b90-d1e9c8571efd" width="400">

**3.** Place the three main layers of the wall in the jig and glue them together;

<img src="https://github.com/user-attachments/assets/703faaff-8ef2-4cdd-a877-18dca83c7b4f" width="400">

**4.** Repeat steps 1-3 for a total of 6 walls;

> missing media

**5.** Place M3 nuts in all nut sockets of all walls;

> missing media

**6.** Screw walls together with 10-mm M3 screws at all wall joints;

<img src = "https://github.com/user-attachments/assets/37f7c9cb-f71d-437d-adc9-434d30e29ade" width="400">

**7.** Using a wall as a jig, glue the three layers of all your modules (cutouts from step 1) together using acrylic glue;

> missing a step by step guide on assembling a poke module;

<img src = "https://github.com/user-attachments/assets/a88496cf-0ec7-4dcf-afcb-167fad5ca199" width="400">

**8.** Print/cut the two files under [print/locks](print/locks/);

> missing media

**9.** Assemble each module's four locks by putting together two _handle_ pieces (from the previous step) and a 20-mm M3 spacer;

> missing media

**10.** Place all lock _feet_ inside their corresponding slots in all walls, and then insert all lock _handles_ such that they point inwards when locked;

![locks](https://github.com/user-attachments/assets/bb2df25e-8a3e-4305-8b54-04f5ab7d51aa)

**11.** Populate the box with modules (i.e., place & lock them);

<img src = "https://github.com/user-attachments/assets/772f6224-1d22-4d6e-9ab9-e0341415e778" width="400">

**12.** Plug in your preferred system for interfacing with sensors and actuators. Below I'm showcasing a hybrid approach using a custom PCB (thanks to the [Hardware & Software Platform at Champalimaud Research](https://www.cf-hw.org/)) and an Arduino Mega;

<img src = "https://github.com/user-attachments/assets/901709b5-a7c0-4837-b496-896086428e98" width="400">

**13.** Put a rat inside:)

<img src = "https://github.com/user-attachments/assets/8f1606f9-b176-494c-8f52-d81dfaa19538" width="400">

**14. (optional)** Build a support rig using custom-cut aluminum profiles.

<img src = "https://github.com/user-attachments/assets/ac34d82c-6810-4175-870f-e7a0f0f9fd26" width="400">
