# Box and module data

The v3 box is described entirely as data (v1 and v2 are frozen; the editors work on v3 only): the template, the screws, the modules and the box layouts. The 3D viewer, the [box editor](https://flipe-rodrigues.github.io/modular-behavioral-box/editor.html), the [module editor](https://flipe-rodrigues.github.io/modular-behavioral-box/module.html), the cut files and the planned configurator all build from these files with one shared library in [`docs/lib/`](../lib/): `geometry.js` (pieces, walls, checks), `assembly.js` (the box as placed pieces) and `extrude.js` (pieces to 3D). The box therefore looks the same in the editor and viewer as it does on the laser.

```
data/v3/
  template.json            what every wall and module shares; core, changed only by the maintainer
  fasteners.json           what each sheet thickness means: its screw (every hole and nut-slot size), animal and scale
  modules/index.json       every module file by id, so the editor can find them (the build checks it)
  modules/core/*.json      the lab's modules; each file is named after its id
  modules/community/       other people's modules (planned)
  boxes/*.json             boxes: sheet, size and layout
```

## The sheet decides everything else

A box names the acrylic it is cut from. The thickness picks the animal, the scale and the screw in [`fasteners.json`](v3/fasteners.json):

| Sheet | Animal | Scale | Screw | Status |
|---|---|---|---|---|
| 5 mm | rat | 1 (as drawn) | M3, nylon hex nuts | measured from the v2 drawings, built and used |
| 3 mm | mouse | 0.6 (3/5) | M2, nylon hex nuts | screw sizes scaled from M3 with the same play; not cut or tested yet |

**Scale:** the template and every module file are drawn for the rat box (5 mm). The mouse box is the same box at 3/5 the size: slot pitch 45 mm instead of 75, and every slot hole, module piece, module hole, lid corner and peek hole is scaled, positions and sizes. The screw interfaces are not scaled, because they come from the screw: screw holes (their positions are scaled, their sizes are the M2 sizes), nut slots and joint cross slots. Neither are the edge radii (`edges` in the template), which are for fingers. **Spring arms** don't get thinner either: scaled, they would be 1.14 mm wide in 3 mm sheet, so the slot beside each arm moves toward the plate's centre until the arm is as wide as on the rat box, 1.9 mm (`springArm` in the template, `minWidth`), and keeps its own scaled width (1.17 mm). The arm's outer edge and hook, which do the locking, stay where scaling puts them, so the lock geometry is still 3/5. A wider arm on a shorter spring is stiffer: in plain bending the click takes about 1.7 times the rat box's force and strains the acrylic about 1.7 times as much (scaled, it was about a third of the force and the same strain). If the 3 mm coupon is too stiff or an arm cracks, lower `minWidth` toward 1.14. `sizedTemplate` and `scaleModule` in `geometry.js` do the scaling; everything that builds pieces calls them, so module files never change with the sheet.

The sheet and screw together size everything that depends on them:
- **Margins:** the inside of the box is the slot grid plus 2 thicknesses on each side. Each wall layer reaches one thickness further than the one inside it.
- **Edge joints:** each edge is half tab, half recessed by one thickness.
- **Joint screws:** in v3, four along each edge where two walls meet (`joint.perEdge`; v2 has two, v1 had more), spread evenly, one in each of the edge's four teeth: each wall's edge alternates two teeth (reaching out one thickness, each with a cross slot) and two recesses (each with a screw hole), and the wall alongside has its teeth in those recesses. The teeth's ends are midway between the screws, the same in every layer. Each goes through one wall's outer layer into a cross-shaped slot with a nylon hex nut in the next wall's middle layer. The slot is 2 thicknesses deep. In v3 that wall's outer layer has a slit over the nut's pocket, the pocket's own shape (`joint.slitLayer`), so the nuts drop in from outside once the walls stand together, instead of being put in first and kept from falling out while the box goes together. The screw is the shortest stock length (`lengths` in `fasteners.json`) that passes the nut by a millimetre and stays in the slot: M3 × 12 on 5 mm, M2 × 8 on 3 mm (`jointHardware` in `geometry.js`, which also places them in the 3D model, in nylon, coloured as the printed parts; they explode with the wall whose slit the nut drops in through, the screw in one piece). The screws are nylon pan heads (Würth Elektronik 97791003211 for M3 × 10, RS 185-4200: the same series is listed in 4 to 10 mm, so check that a 12 mm one exists for the joints); the nuts are nylon 6.6 hex nuts, RS PRO 232-6936 for M3 (5.38 mm across flats, 6.22 across corners, 2.29 mm thick) and 232-6911 for M2 (4, 4.3, 1.6), with their links in `fasteners.json`. A nut lies in its pocket with a flat on the middle layer of the wall the screw passes and its corners along the edge: the pocket is its width across corners plus 0.25 mm (6.47 mm for M3) and its thickness plus 0.3 mm (2.59 mm); the v2 drawings had 6.17 × 2.15, for a thinner nut. It is taller across its flats than the middle layer is thick (5.38 mm in 5 mm), so it stands up into the slit.
- **Hole fits:** every screw hole by its role. `tap` means the screw cuts its own thread, `snug` holds it straight, `clearance` lets it pass freely, plus `joint` and `lid` holes.
- **Module stacks:** one sheet thickness per piece.

For 5 mm sheet, the generated 5 × 5 wall and lid match the wall drawing to 0.08 mm in every layer.

**To check with 3 mm sheet:** screw holes keep their M2 size while the pieces shrink to 3/5, so the acrylic around some of them gets thin, and fit gaps shrink while the laser's kerf does not:

| | 5 mm, rat | 3 mm, mouse |
|---|---|---|
| Joint screw hole to the outer layer's edge (set in thicknesses, not scaled) | 1.00 mm | 0.50 mm |
| Back plate 1, clearance holes to the edge (modules with back plates) | 0.93 mm | 0.37 mm |
| Outer plate, snug holes to the edge (modules with back plates) | 1.19 mm | 0.61 mm |
| Spring plate cut in place: smallest gap to the cavity | 0.17 mm | 0.08 mm |
| Outer plate cut in place: smallest gap to the opening | 0.14 mm | 0.06 mm |
| Spring arm flex when locked | 0.06 mm | 0.03 mm |

## Conventions

- Millimetres, y up.
- Every shape is seen **from outside the box**, with the module **locked**. Cut files are mirrored from this view, because sheets are cut matte side up and the matte side faces into the box.
- A module's pieces stack from the inside of the box out, one sheet thickness each, in the template's order.
- Sheets are cut with no kerf compensation. A wall's three layers, and a lid's, are bonded with acrylic solvent glue in a gluing jig. Module pieces are glued like the walls; modules with back plates also screw them on.
- **Two corner radii, and no sharp corners,** so nobody cuts a finger while assembling and the pieces look of a kind. Every corner that points into the material is rounded to `edges.minRadius` in the template (1 mm), or as much as a narrow feature allows, printed parts and vents included. The big corners get `edges.largeRadius` (3 mm): the walls' corners and teeth, and the lids and their openings in every layer, the lid's corners and the opening's alike. Neither changes with the sheet. A tooth's inside corners stay square, as the wall alongside fills them with its square-cut edge. The two corners of each wall joint slot that the nut bears on get only `edges.nutBearingRadius` (0.3 mm), so the nut keeps its grip. The rounding (`soften` in `geometry.js`) only removes material, so fits can only get looser. So it leaves a hole's **inside** corners as drawn: round those in the module file wherever nothing square has to fit in them, as a square inside corner is where acrylic starts to crack (the Temp + humidity module does). The data keeps the corners as drawn; the rounding happens when pieces are generated. The model build and the coupon script both refuse any piece with a corner that a Ø0.6 mm disc can't reach (`sharpCorners`).

## Template (`template.json`)

**Module pieces.** These make a module fit and lock, and a module can't change them:

| Piece | Layer | Material | Outline | Module screws (only with back plates) |
|---|---|---|---|---|
| `face` face disc | inner | white | the inner slot hole's slug (cut in place) | none |
| `spring` spring plate | middle | black | 67.6 mm plate with spring arms | 4 × `tap` |
| `outer` outer plate | outer | clear | Ø55.8 circle | 4 × `snug` |
| `back1` back plate 1 | behind the wall | any | 47 mm plate | 4 × `clearance` |
| `back2` back plate 2 | behind the wall | any | 45 mm plate | 4 × `clearance` |

Only the first three are required. The v3 cover (`blank`) has no back plates and no screws: three glued layers, nothing behind the wall to grab. It is turned by hand instead: its clear outer plate is a cross, four 10 mm arms on the diagonals when locked (an X) with finger notches between them down to a 16 mm hub, every corner rounded. The arm tips reach into the ears of the wall's outer opening, as far as they can while staying in it through the whole turn, so they stop the cross at the lock and at the insertion angle, which also sets its angle when it is glued on ([`blank-v3.mjs`](../tools/from-drawings/blank-v3.mjs) generates it; a module can replace a piece's outline like this, as long as it keeps the template's holes). A **key socket** through the spring and outer plates (a `key` feature: a hexagon for the sheet's hex key, 5 mm across flats on 5 mm sheet and 3 mm on 3 mm) turns a stiff lock. The spring plate has no central hole, only four Ø5 glue holes (Ø3 on 3 mm), wide enough for a small brush, with their inner edges flush with the cross's notches so that, seen from outside, the cross hides none of them, so the face disc is glued to it over most of its area, about 1,860 mm², against 370 mm² for the v2 blank's Ø45 hole. The outer plate keeps 1,344 of the disc's 2,445 mm², so the box is lighter too. The v3 **vent** module (the cover with a 3 × 3 grid of holes) is retired: the ceiling has its vents built in (below). Boxes saved with `vent`, or with `perforated`, open with the cover in those slots.

The **Landmark** (`landmark`) is a black bar with round ends on the v3 cover's white face, lying across when locked. It is as long as the v1 landmark (37.5 mm) and as wide as the hex key is across its flats (5 mm, or 3 mm on 3 mm sheet). The face disc and the spring plate have the same slot, one over the other, and the clear cross has the cover's key socket. To build one: put the hex key through all three layers, so that its flats line them up, and glue them; the key leaves the slots free to slide along their length, so centre the discs too, in the jig or in a slot. Then take the key out and put in the two pieces the slots left (the **slugs**: extra pieces with `"slug": true`, whose outline is the hole as cut), swapped, both from the inner side: the white one first, into the spring plate and against the clear cross, then the black one into the face disc, flush and matte side in. From then on the key turns the module by the clear cross's socket alone. From outside the bar shows white on black through the clear cross, so you can tell the module from a cover and see which way it lies. The slot takes the place of the cover's two glue holes at the sides; the ones above and below stay.

The **Camera** (`camera`) holds a Blackfly S camera. It is the only module that is printed, not cut: its pieces have `"material": "printed"`, and are the cover's three plates with a Ø44 opening, printed as one piece, plus a cradle tilted to where its camera points. Where the camera's lens fits, the opening becomes a bore along the camera's axis, so the lens reaches into the box. The box file's `cameras` entry sets all of that. Put it only where the animal can't reach it; the Cameras panel warns otherwise (see [Cameras](#cameras-camerasjson)).

The template's pieces have no holes of their own. The four module screws (`screws.pattern`, a 35.64 mm square) are only for modules with back plates, which they clamp on along with whatever the back plates hold: Poke, Light and Speaker list them as the fixed `holes` of their spring, outer and back plates. The cover and the vent are glued and have none. The module goes in at 26° and locks by turning clockwise, seen from outside, to 0°.

**Wall.** The template also holds:
- the slot hole of each layer;
- the corners of each lid and of the hole it sits in;
- the rules above for edges, joints and lid screws, and how round every corner must be (`edges`);
- the peek holes: holes cut through the outer layer over each spring arm when the module is locked (`wall.peek`). You see the black arm when it is locked, and the white inner layer when it is not. They sit over the arm **tips**: the arm runs along the twist, so the tip leaves the hole soonest when the module turns back. The arms flex most 2.5° from lock (2° on 3 mm) and push a module that hasn't passed that point back out, so an unlocked module shows at least a third of each hole white; it goes grey 1° off lock and white all over from 4.5°. A hole further along the arm, where it is wider, stayed fully black 2.5° off lock: a module stuck on the spring would look locked. The tips are narrow, so the holes are Ø2 (the M2 screw hole) on the rat box and scale with the box like every other non-screw feature (Ø1.2 on mouse), leaving at least 0.25 mm of arm round the hole on every core spring plate (0.14 mm on 3 mm). No screw hole size fits the tips on both sheets.

A lid covers the inner (rows − 2) × (cols − 2) slots. In v2 its outer layer had ears at the corners, screwed into the middle frame (the template still holds them, for the check against the v2 drawing). The v3 lid is **hinged** (`wall.lid.hinged`), so it opens with one hand, the other holding the animal, about twice a day:
- Each layer of the lid is a plain rectangle, 0.75 mm smaller all round than its hole (`gap`). The lid's inner layer is 3 mm smaller again (`ledge`), so the wall's inner layer forms a ledge under the lid's middle layer: pushed from inside, the lid rests on the wall, not on its hinges or latches.
- The lid is **symmetric**: every edge has the same screw holes, two at each of its two spots between four slots (next to its corners; one spot in the middle of an edge two slots long), each with its nut channel. The hinges take the hinge edge's spots and the latches the opposite edge's; the side edges' holes stay empty, so one lid fits whichever edge it is hinged on. The wall has holes only for the hardware on it.
- Two **printed friction hinges** on one edge, screwed to the outer layers of the wall and lid with M3 × 10 screws into nylon hex nuts in the middle layer: each nut slides in, with the lid open, through a channel from the edge of the lid opening, its flats against the channel’s sides so it cannot turn, to the channel’s hexagonal end (the latch housings and keepers are screwed the same way, all with the same screw). On 3 mm sheet there is no room for the M2 nuts’ channels between the spring plates’ cavities, so there the screws (M2 × 4) are tapped into the outer layer. Each has three Ø8 knuckles on an M3 × 16 steel screw as its pin, with a conical spring washer and a nylon-insert nut: tightening the nut sets how stiffly the lid stays open. To lift the lid off (once a year, say), take out the two pins.
- Two **printed latches** on the opposite edge, on its two spots (one latch on an edge two slots long, which has one spot), each screwed through the lid's two holes there (as a hinge leaf would be): a housing screwed to the lid holds a spring-loaded bolt that slides out under a keeper screwed to the wall. Pull both bolts' pegs toward the middle of the lid and lift (on a small lid, thumb and finger of one hand; on a large one, the pegs are farther apart than a hand spans). Closing, the bolt's chamfer pushes it back and it snaps under the keeper: no need to touch it.
- Everything sits on the outer face, in the solid patches between four slots (where the slot openings and peek holes leave room), so the hinges and latches stand at the slot junctions next to the ends of their edges, or at the middle of an edge two slots long. An edge one slot long has no junction, so no holes (on 5 mm sheet), so a wall three slots across has no lid on that side: hinge it on a longer edge or leave its lid out (`noLid`). `checkLid` in `geometry.js` checks every printed part and screw hole against the openings.
- The parts are the same on every lid; [`lid-print.mjs`](../tools/from-drawings/lid-print.mjs) writes them as STL files for each sheet, in [`docs/models/v3/print/`](../models/v3/print/), lying the way they print (no supports). Print them in PETG. With pokes next to the hinge on both the wall and the lid, the lid opens to about 98° before the pokes touch; with covers, further.

Walls can have **built-in vents** (`wall.vents` in the template; the box file's `vents` lists the walls that get them, the ceiling by default), so air gets in whatever modules the box has. Each vent is four slots in the inner layer, each two joined Ø2 circles (the peek holes' size) pointing out from the vent's centre. The middle layer has a plug cut out over them, a Ø16 circle with four rounded legs between the slots, with the same four slots cut in it. The outer layer has the plug's shape turned 45°, with a Ø5 glue hole at each leg's tip (Ø3 on 3 mm, as the cover's spring plate has, wide enough for a small brush), and the black plug is glued into it, turned 45°. So the plug's slots fall between the inner ones (1.06 mm apart at their closest), its legs keep it from turning, and its hole in the middle layer is the pocket the air crosses: air passes, but no straight line runs through, and the clear outer layer is black over the vent. Light can still reach the pocket through the clear acrylic over the middle layer's four leg holes, which the plug's legs (turned 45°) don't cover, and from there has to bounce to reach an inner slot. Glue the plug through the glue holes, which open onto the middle layer under its legs. Vents go at every slot junction and along the wall's edges and corners (edge and corner vents move inward by up to 8 mm, `reach`, until they fit), wherever every layer's cut, with 1.5 mm of acrylic round it (`web`), clears every hole and edge in its layer, lies in the frame or in the lid in all of them, and clears the lid's printed hinges and latch (`placeVents` in `geometry.js`). So they go round the edge of the ceiling and between the lid's slots, never on the lid's edges: 24 on a 5 × 5 ceiling with a lid (4 of them in the lid: a lid gets vents whenever its wall does), 36 without one. Each vent is tried as drawn, then turned 45°. They scale with the box (slots 1.2 mm wide on 3 mm).

## Module (`modules/*/*.json`)

A module lists the template pieces it uses and adds **features** (holes) to each:

```json
{
  "schema": "mbb-module/1",
  "id": "poke",
  "name": "Poke",
  "template": "v3",
  "pieces": {
    "face":   { "features": [{ "type": "circle", "d": 18, "at": [0, 0] }] },
    "spring": { "features": [{ "type": "circle", "d": 45, "at": [0, 0] }] },
    "outer":  { "features": [{ "type": "rect", "w": 5.01, "h": 4.3, "at": [0, 12.66] }] }
  }
}
```

| Feature `type` | Fields |
|---|---|
| `circle` | `d`, `at` |
| `rect` | `w`, `h`, `at`, optional `angle` (degrees) |
| `slot` (rounded ends) | `length`, `width`, `at`, optional `angle` |
| `polygon` | `points`, optional `at` and `angle` |
| `screw` | `fit` (`tap`, `snug`, `clearance`, `joint` or `lid`), `at`: sized by the sheet's screw |

A piece may also replace its template `outline` or `holes`. The core modules do this only where the drawings themselves differ from the template, and say so in a `note`. `extraPieces` holds pieces that belong to one module only, such as the poke's opal lens and its two black crescents. An extra piece's `material` may name a sheet of its own (`opal`), which the 3D views show in its own colour. A piece either lies flat, `stack` sheets from the inside, or stands **upright**, edge-on to the wall, as the lever does: then it has `stand` instead of `stack`. An upright piece is drawn as `[out of the box, along the module's x]`, and `stand` is the y in mm where its lower side is; it fills one sheet thickness from there.

A piece may also have **`scores`**: features, as the holes are, whose outline the laser scores (marks without cutting through) instead of cutting. On clear acrylic a score shows as a frosted line; the model draws it as a thin white band on the piece's outer face. `checkModule` checks that a score lies on the piece, at least `MIN_WEB` from every cut edge. The module editor keeps a module's scores but does not edit them.

**Components** are what a module holds that isn't cut: circuit boards, a speaker. Each is a 3D model placed in the module, which the box editor, the module editor and the published model show in place:

```json
"components": [
  { "name": "LED ring circuit board", "model": "models/v2/pcb/poke-led-ring.glb", "leds": { "count": 16, "radius": 19.2 }, "z": 5, "angle": -90 },
  { "name": "sensor circuit board", "model": "models/v2/pcb/poke-sensor-board.glb", "z": 11, "angle": -90, "at": [-0.73, 0] }
]
```

- `model` is a GLB file under `docs/`, in metres as glTF is (the boards come from STEP files through [`tools/step/convert.html`](../tools/step/)). Its y axis goes along the module's axis, out of the box; its x along the module's x.
- `z` is how far its origin is from the face disc's inner side, in mm (the face disc is 0 to 5 on the rat box, the spring plate 5 to 10, and so on); `at` moves it across, and `angle` turns it, in degrees anticlockwise seen from outside.
- `leds` (optional) says the board carries a ring of LEDs: how many, the ring's radius in mm and, if it is lit unless a box says otherwise, its `color`. The box editor can then light it (`lights` in a box file).
- Components are bought, not cut, so they don't scale: on 3 mm sheet the module is 3/5 the size and they would not fit, so they are left out of the 3D (the mouse box's electronics are still to be designed).
- `checkModule` checks that each has a name, a `.glb` model and a `z`.

The core modules hold these:

| Module | Components | How they sit |
|---|---|---|
| Poke | LED ring and sensor board (the v2 poke's, from `v2/ring box v1.0.step` and `v2/rat poke simple v2.0.step`) | The ring in the spring plate's Ø45 hole, LEDs against the face disc; its three socket headers out through the outer plate's and first back plate's slots; the sensor board plugged into them behind the first back plate, which is turned 90° from the drawing to meet them (as in the v2 poke with its boards). The sensor board takes the place of the drawing's second back plate, which has the board's outline and is not cut. |
| Light | the same two boards | As in the poke, but behind a solid face disc, as in the v1 light: the LED ring sits in the spring plate's Ø45 hole round a loose black Ø30 disc (an extra piece, glued to the face disc and centred by the board's Ø31 opening), so the light shows as a ring through the white face. Every other piece is the poke's, cut the same: spring plate, outer plate and first back plate. Only the face disc and the middle piece (the poke's lens and crescents, the light's black disc) differ. |
| Speaker | Visaton K 36 WP, 8 Ω (art. no. 2912) | Its Ø33.8 basket in the first back plate's Ø33.6 hole and its Ø36 front rim against that plate, its front toward the grille (assumed: the drawing doesn't say). Visaton publishes no 3D model; [`speaker-k36wp.mjs`](../tools/from-drawings/speaker-k36wp.mjs) draws one from the data sheet's dimension drawing. |
| Temp + humidity | [Adafruit 4566](https://www.adafruit.com/product/4566), an AHT20 breakout with STEMMA QT connectors (I2C, address 0x38, 2.7 to 5.5 V; [DigiKey Portugal](https://www.digikey.pt/pt/products/detail/adafruit-industries-llc/4566/12396895)) | On the back of the clear X, sensor toward the box, 9 mm behind the face disc. [`aht20-4566.mjs`](../tools/from-drawings/aht20-4566.mjs) draws it from [Adafruit's board file](https://github.com/adafruit/Adafruit-AHT20-PCB) (CC BY-SA 3.0); its thickness and the connectors' height are usual sizes, not measured. |
| Lever | the poke's boards and IR parts, and the lever's bought parts | The boards as in the poke. [`lever-hardware.mjs`](../tools/from-drawings/lever-hardware.mjs) draws the rest at usual sizes: a 40 × 17.5 × 1.5 mm stainless steel paddle, two M2 × 5 screws and nuts, a Ø3 × 24 mm steel pin, and two Ø4 mm magnets (N42), 3 and 5 mm long. |

The **Temp + humidity** module (`temp-humidity`) is the v3 cover with the sensor board on its back, for 5 mm sheet only (on 3 mm the board doesn't fit). Not cut or tested yet. The board lies flat on the clear X, and the parts on its sensor side sit in openings in the X. The sensor has a chamber of its own, joined to the face disc's three Ø3 holes by a slot in the spring plate; the other parts are in a pocket and in a channel for the cable, open to the X's lower finger notch. That keeps the room's air in the channel, and most of the board's green LED light, out of the chamber. A 5 mm **black cap** as large as the board covers its back, as the board has slots round the sensor that would let in the room's air and light.

Three M2 × 16 nylon screws go through cap, board and X into M2 nylon nuts **caged in the middle layer**: hexagonal pockets through the spring plate, closed by the face disc on one side and the X on the other. The pockets are drawn at the nut's 4 mm across flats. To build one: glue the spring plate to the face disc, drop the nuts into their pockets, and glue on the X, lining up its Ø2 holes with the nuts and keeping glue off the nuts and out of the openings. Let the glue dry fully, as solvent vapour can upset a humidity sensor. Then plug in the cable, lay the board on with its cable in the channel, and screw on the cap. The screws are M2 on this module whatever the sheet, as the board's holes are Ø2.5. The board's fourth hole stays empty, as its LED leaves too little room there. The board covers the middle, so there is no key socket: turn the module by hand. The sensor follows the box's air with some delay; how much is not measured.

The **Lever** module (`lever`) is a lever the animal presses down, read by the poke's sensor board, for 5 mm sheet only so far. Not cut or tested yet. At rest the IR beam passes under the lever; pressed, the lever's lower edge blocks it, as a nose does in the poke. The lever is three black pieces glued side by side (15 mm wide), standing upright. It turns on a pin behind the wall, in two upright brackets that sit in the outer plate and the first back plate; the magnet holder and the sensor board keep them from sliding out. By itself the lever would fall, so a magnet in it hangs from a second one in the black **magnet holder**, glued to the face disc. The holder is also the upper stop, and the lower edge of the face disc's slot is the lower stop.

By calculation, not measured: the beam is half blocked after about 4.5 mm at the tip, and the lever stops at about 6.6 mm. The press starts at about 48 g at the tip, takes about 17 g where the beam is half blocked, and about 10 g still lifts the lever at the lower stop. A 0.5 mm shim between the fixed magnet and the lever brings these to about 31, 10 and 6 g. Friction is not counted. The trigger point depends on where the IR window is, which is estimated from photographs.

To build one: put the two M2 nuts and the 3 mm magnet in the middle piece before gluing on the second side piece, lining the three up on the pin. Glue the fixed magnet in its holder so that the two attract. Slide the lever, with its pin and brackets, in from behind, then screw on the paddle from inside the box. Check first that your black acrylic blocks IR, as some does not: hold an offcut in a working poke's beam. If it lets the beam through, cover the lever's lower edge with metal foil tape.

The poke's 30 mm piece is its lens, cut from opal (white, semi-transparent) acrylic: it sits in the LED ring board's middle, in the spring plate's layer, behind the face disc's Ø18 hole. The poke's IR emitter and receiver come through the outer plate's two 5 × 4.3 holes into its side notches and see each other through it, across the hole. Its two arc slots hold black crescents, cut to the slots' shape and glued in, which keep the LED ring's light from the IR receiver. The lens is turned 90° from the drawing, as the first back plate is, so its notches meet the IR parts. The IR parts are the two arms of a GP1A57HR slotted photointerrupter, cut apart and soldered 25.3 mm apart (the board's footprint is GP1A57HR_CUT5). The board's STEP file has no bodies for them, so `tools/from-drawings/poke-ir-gp1a57hr.mjs` draws them (`models/parts/poke-ir-gp1a57hr.glb`, a component of the poke), sized from photographs of a soldered board: each arm 4.2 × 4.9 mm, standing 14.7 mm off the board, its end 0.3 mm short of the face disc, its window 2.5 mm from its end (where the windows are, and their size, is not measured).

The [module editor](https://flipe-rodrigues.github.io/modular-behavioral-box/module.html) writes and opens these files. You pick a piece, add holes, and drag or type them into place, with the other pieces' holes shown so holes line up through the stack. A 3D preview of the module updates as you go. The drawing is always in the module file's units (the rat box); on 3 mm the 3D preview and the checks are at mouse scale.

Each module that passes its checks is kept in your browser, under its id, and shows in the box editor marked ✎. Changes reach an open box editor right away, and the box editor checks these modules again for the box's sheet. They stay in that browser only: to build a box that uses one, or to share it, add its file to the repo (below).

`checkModule` in [`geometry.js`](../lib/geometry.js) checks a module, in the editor and in the model build, which refuses a module that fails:
- it has the face disc, spring plate and outer plate (these make it fit and lock);
- every hole is a known type with sizes;
- every hole stays inside its piece, with at least `MIN_WEB` (1 mm on the rat box, scaled with the box: 0.6 mm on the mouse box) of acrylic to the edge, to the screw holes and to other holes. The thinnest web in the core modules, all cut and tested on 5 mm, is 1.25 mm. Modules are checked as cut, on the sheet in use.

Overlapping holes only get a warning: they cut as one hole.

## Box (`boxes/*.json`)

The [box editor](https://flipe-rodrigues.github.io/modular-behavioral-box/editor.html) writes and opens these files: pick the sheet and size, then click slots to place modules or set them to None (no module). Its 3D preview is built by the same code as the published model; `BOX=path/to/box.json node build-v3.mjs` builds the same box as a model file.

```json
{
  "schema": "mbb-box/1",
  "sheet": { "thickness": 5, "width": 600, "height": 450 },
  "size": { "wide": 5, "deep": 5, "tall": 5 },
  "fill": "blank",
  "noLid": ["bottom"],
  "vents": ["top"],
  "hinges": { "front": "bottom" },
  "walls": { "front": { "2,2": "poke", "0,0": "plain", "1,2": "landmark" } },
  "turns": { "front": { "1,2": 90 } }
}
```

- `sheet` is the acrylic: its thickness (which must be listed in `fasteners.json`) and its size, for laying out cut files.
- `size` gives the number of slots across (`wide`), front to back (`deep`) and up (`tall`): whole numbers from 3 to 7, all 5 by default. Any combination works, not only cubes.
  - Front and back walls are `wide` × `tall` slots, left and right `deep` × `tall`, top and bottom `wide` × `deep`.
- Each wall maps `"row,col"`, counted from its top-left slot as seen from outside, to a module `id`. Slots not listed get `fill`.
- **`"plain"`** instead of a module (**None** in the box editor) leaves the wall solid there: no hole in any layer and no module to cut or assemble. `"fill": "plain"` makes every slot not listed plain. In the box editor, choosing a fill also fills every slot set to None.
- **`noLid`** lists walls made without a lid. Each layer of such a wall is cut in one piece, with every slot in it; the lid cut-out, its hinges and latches, and their screw holes go away. The modules stay where they were. Leave `noLid` out and the floor (`bottom`) has no lid, as nobody opens it (`DEFAULT_NO_LID` in `geometry.js`); `"noLid": []` gives every wall its lid, the floor included. The box editor always writes `noLid`.
- **`vents`** lists walls with built-in vents (described under the template, above). Leave it out and only the ceiling (`top`) has them (`DEFAULT_VENTS` in `geometry.js`); `"vents": []` gives no wall vents. The box editor sets it with each wall's Vents switch and always writes it.
- **`hinges`** gives the edge each wall's lid is hinged on, seen from outside: `left`, `right`, `top` or `bottom`; the latches go on the opposite edge. Walls not listed hinge on the top edge if they are the top or bottom wall and on the left edge otherwise, or on the other pair of edges if that edge is only one slot long.
- **`turns`** turns a slot's module 90, 180 or 270° in its slot, anticlockwise seen from outside, wall by wall and `"row,col"` as in `walls`; slots not listed are not turned. It adds to the turn a module with a `cable` gets anyway, to point its cable down (`moduleTurn`). The twist-lock and the peek holes look the same after a quarter turn, so a turned module locks as any other. It is for modules that look different turned: a Landmark lies across (–) as the animal sees it, and stands up (|) turned 90°. In the box editor, select a slot and turn its module with the two arrows (↺ ↻), 90° a click, or right-click the slot. With no slot selected, the arrows turn the next module placed (Default and None take no turn). The example box has a row of pokes along the bottom of the left and right walls, with a row of landmarks above them: across on the left wall, standing up on the right.
- **`lights`** gives the colour of the LED ring in a slot, wall by wall and `"row,col"` as in `walls`: `{ "front": { "2,1": "#27e04a" } }`; `"off"` turns one off. A ring not listed has its module's own colour (`color` in `leds`): red in a Light, off in a Poke. It is only for looks: the box editor shows the ring glowing through the face disc and lighting the box round it (`docs/ring-lights.js`), in the cameras' views too, and nothing cut or built depends on it. A module has a ring if one of its `components` has `leds` (the Poke and the Light, on the rat box; the boards are not made for the mouse box).
- **`cameras`** places cameras: `{ "model": "BFS-U3-28S5M", "mounts": [{ "wall": "top", "slot": "2,0", "lens": "HF6XA-5M", "aim": [0, -135, 0] }] }`, each mount in a slot holding the Camera module, aimed at a point in the box (mm from its centre, y up). The box editor's Cameras panel writes it for the slots you give the Camera module, and drops a mount whose slot no longer holds one (see [Cameras](#cameras-camerasjson)); the 3D model then shows each camera, its lens and its printed cradle.
- `checkBox` in [`geometry.js`](../lib/geometry.js) checks a box file: sheet, sizes, slot positions, module names, `noLid`, `vents`, `hinges`, `turns`, `lights` and `cameras`. It also refuses a lid whose hardware does not fit (`checkLid`). The build and the box editor refuse a box that fails it, or that uses a module failing `checkModule` on its sheet (a module whose holes come too close to an edge at 3/5 scale, for example).

## Cameras (`cameras.json`)

What the camera planner ([`lib/cameras.js`](../lib/cameras.js), the box editor's Cameras panel) chooses from: Teledyne FLIR Blackfly S USB3 cameras, mono (for IR light), that run at least `minFps` (120) at full resolution, and C-mount lenses (Kowa LM-NCL, for sensors up to 8 mm across the diagonal, and Fujinon HF-XA-5M, up to 11 mm), each with its maker's page in `source`. A lens is only offered on a camera whose sensor it covers. The camera case and its three bottom M3 holes are from FLIR's dimensional drawing. Where a number was not on the maker's page, the entry says so in a `note`. `order` is the maker's order code, and `buy` links the part at sellers in the EU (`sellers`), checked in December 2026; there are no prices.

You put the Camera module where you want each camera; the planner then chooses everything else for markerless 3D pose of one animal on the floor. It plans again (in about a second) whenever a camera is added, moved or taken away, or the sheet or the size changes. A box opened with its cameras planned keeps them until then, or until you press **Optimise again**:

- **Slots:** yours. Cameras on the ceiling and the side walls are planned. One on the floor can't see the floor and is left out. The panel warns about a side-wall camera less than the animal's reach above the floor (250 mm for a rat, 110 for a mouse), where its printed mount may be chewed, and about two cameras whose bodies would touch (less than 36 mm apart, axis to axis; each such pair costs as much as an unseen point). (`planModel` in `lib/cameras.js` can also choose the slots, among the free Covers out of reach, for a given number of cameras.)
- **What it scores:** the animal's space is the floor, inset 15 mm (8 for a mouse), up to its reach. Every camera is a pinhole at its lens's entrance pupil, taken 5 mm behind the lens front (the makers don't give it). It sees a point that lands on its sensor and in its lens's image circle, through the module's opening (a tilted camera sees less of the box through it). Each lens is focused once, no nearer than its minimum object distance, and closed down to f/8 at most; a point out of focus is still seen, but half its blur circle adds to the pixel (in quadrature), and one blurred over more than 10 pixels, or less than 30 mm from the lens, does not count. Diffraction is ignored. Each view gives the point's position to within the inverse of its projection's Jacobian, for one pixel of keypoint error (a pixel no finer than the lens is made for), and the views add up. The error is √trace((Σ JᵀJ)⁻¹) in mm per pixel: it counts pixel size, focal length, distance and the angles between the views. A point seen by fewer than two cameras costs 5 mm (2.5 for a mouse), ten times a good error, so the planner trades a little coverage for precision rather than the other way round. With three or more cameras, each point is also scored as if its worst camera did not see it (the animal's own body hides it from one); the score averages the two. **Height** counts: the points stand at five heights, 10, 40, 80, 150 and 250 mm for a rat (5, 18, 35, 70 and 110 for a mouse; none above the ceiling), the last a rearing animal's reach. The two highest count for less (0.6 and 0.4), since the animal is mostly low. Points high up are close under a ceiling camera, whose view is narrow there, so they are the hardest to see twice: cameras in the ceiling's corners or a taller box help most.
- **What it chooses:** one camera model for all, a lens for each camera and where each points (at most 60° from the wall's normal). Cameras that one of the box's symmetries maps onto each other are mounted the same way: the same lens and tilt, with their aims mirrored or turned. The symmetries are the mirrors across the box's middle, plus the quarter turns and diagonal mirrors when it is square, and only those that map the cameras you placed onto themselves count. So four cameras in the ceiling's corners share one plan, and a camera in its centre looks straight down. This keeps asymmetries out of the pose estimates. For every camera model, it picks each group's lens and aim in turn, from a grid of aims over the floor. Then it tries hundreds of small changes, from three starts, and keeps the best. Every camera sits on its bottom face, the only one with M3 holes, on its side away from the wall, so the sensor's long side lies across the tilt.
- **What it reports:** for each camera model, the mean and 95th percentile of the error and how much of the space two and three cameras see (click a row to take that model's plan). A row's arrow opens it: what to buy, with links to sellers, and the error and coverage at each height. For each camera: what it sees, rendered from its lens's pupil with its sensor's field of view, so the module's opening frames it (it crops the corners of a wide lens's view, as the planner counts). Also its lens and tilt, the distance to focus at, the f-number, and from where to where that is sharp (two pixels of blur). In the 3D box, the floor is coloured by the error at one height, 40 mm for a rat unless you click another height in the setup in use (also seen in the rendered views). The panel warns when two cameras see less than 60% of the box at the highest level.
- **The mount** (`cradleParts`, `mountSolids`, `mountModule`): the cover's face, spring and outer plates, printed as one piece in PETG. The camera is out of the animal's reach, so its lens may reach into the box. Where the lens and 0.8 mm fit through each plate, leaving 1.2 mm of plastic, the mount is printed with a **bore** along the camera's axis, crossing the module's middle at its centre. The lens then goes in until its pupil is at the inner face, so nothing crops its view; on the rat box this works up to 31° of tilt for the Kowa lenses, 33° for the Ø29.5 Fujinons and 17° for the Ø39 HF6XA-5M, and never on the mouse box, whose plates are too small. Otherwise the mount keeps the straight Ø44 opening (Ø26.4 on 3 mm sheet), and the lens goes as far into it as its tilt allows. That opening crops a wide lens's view, which the planner counts. On the outside, a cradle: a plate the camera's bottom screws to (2 mm standoffs clear the lens, which is wider than the camera), an arm down to the module, and a foot on the outer plate's disc, beyond the opening. The planner checks that the cradle neither touches the lens nor blocks a view, and that the lens and the camera's body stay clear of the module. There is no key socket: lock it by turning the cradle. Each camera's STL is in its own module's frame, inner face down. Its solids overlap where they join, and slicers merge them.
- **Not modelled:** lens distortion, the lids' hinges and latches (a camera on a lid's edge may meet them), the other modules' parts outside the box, and the swing of a camera as its module turns to lock (26°). A CS-mount camera (the 04S2M and 16S2M) needs a 5 mm C-to-CS adapter ring for these lenses. Each camera needs its own USB 3 bandwidth: at full speed a Blackfly S USB3 fills a USB 3.1 Gen 1 port, so give each camera its own controller, or lower the frame rate. The lenses are made for visible light: under 850 nm IR, set the focus in the box.

## Where the files came from

The template and the five original core modules were imported once from the two v2 PDFs by [`extract-v2-data.mjs`](../tools/from-drawings/extract-v2-data.mjs). That script rebuilds everything from the data for 5 mm sheet and checks it against the drawings: every module piece, and every layer of the wall and lid, lands within 0.08 mm. It refuses to overwrite the files, because they are the source of truth now. The drawings have no peek holes, so the check leaves them out.

Where the drawings disagree, the core modules keep what was drawn, with one exception:
- **Spring plate:** blank uses a 68.05 mm version; the others use 67.63 mm (the light, drawn with the 68.05 mm one, now takes the poke's). They differ by up to 0.23 mm, mostly around the spring arms.
- **Face disc:** the drawings had Ø50.2, and Ø49.6 for perforated and speaker. After the first test coupon, every face disc is cut in place as the slug of the inner hole, so all of them follow the hole. The import check skips their outlines.

**Test coupon results** (`v3/test-coupon/README.md`) are recorded in the template's `assembly` notes:
- every module piece is cut in place;
- the outer layer's engraving covers the whole cavity outside the opening, engraved a little deeper than the first try.
