# Box and module data

v2 modules and box layouts are described as data. The 3D viewer, the cut files and the planned editor and configurator all build from these files with one shared library, [`docs/lib/geometry.js`](../lib/geometry.js). A module therefore looks the same in the viewer as it does on the laser.

```
data/v2/
  variants.json              rat (default, current) and mouse (planned)
  rat/
    template.json            the parts every module shares; core, changed only by the maintainer
    modules/core/*.json      the lab's modules
    modules/community/       other people's modules (planned)
    boxes/*.json             box sizes and layouts
```

## Conventions

- Millimetres, y up.
- Every shape is seen **from outside the box**, with the module **locked**. Cut files are mirrored from this view, because sheets are cut matte side up and the matte side faces into the box.
- A module's pieces stack from the inside of the box out, one sheet thickness each, in the template's order.
- Sheets are cut matte side up with no kerf compensation. A wall's three layers, and a lid's, are bonded with acrylic solvent glue in a gluing jig; module pieces are screwed together.

## Template (`template.json`)

The parts that make a module fit and lock, which a module can't change:

| Piece | Layer | Material | Outline | Shared holes |
|---|---|---|---|---|
| `face` face disc | inner | white | Ø50.2 circle | none |
| `spring` spring plate | middle | black | 67.6 mm plate with spring arms | 4 × Ø2.3 (screws thread in) |
| `outer` outer plate | outer | clear | Ø55.8 circle | 4 × Ø3.0 |
| `back1` back plate 1 | behind the wall | any | 47 mm plate | 4 × Ø3.45 (clearance) |
| `back2` back plate 2 | behind the wall | any | 45 mm plate | 4 × Ø3.45 |

The four screws sit on a 35.64 mm square. The template also records the slot pitch (75 mm), the sheet thickness and the lock: the module goes in at 26° and turns clockwise, seen from outside, to 0°.

## Module (`modules/*/*.json`)

A module lists the template pieces it uses and adds **features** (holes) to each:

```json
{
  "schema": "mbb-module/1",
  "id": "poke",
  "name": "Nose poke",
  "template": "v2/rat",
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

A piece may also replace its template `outline` or `holes`. The core modules do this only where the drawings themselves differ from the template, and say so in a `note`. `extraPieces` holds pieces that belong to one module only, such as the poke's 30 mm piece.

## Box (`boxes/*.json`)

```json
{
  "schema": "mbb-box/1",
  "variant": "rat",
  "size": { "wide": 5, "deep": 5, "tall": 5 },
  "fill": "blank",
  "walls": { "front": { "2,2": "poke" } }
}
```

- `size` gives the number of slots across (`wide`), front to back (`deep`) and up (`tall`): whole numbers from 3 to 7, all 5 by default. Front and back walls are `wide` × `tall` slots, left and right `deep` × `tall`, top and bottom `wide` × `deep`.
- Each wall maps `"row,col"`, counted from its top-left slot as seen from outside, to a module `id`. Slots not listed get `fill`.
- **`"plain"`** instead of a module leaves the wall solid there: no hole in any layer and no module to cut or assemble. Use it when the setup is settled. `"fill": "plain"` makes every slot not listed plain.
- [`geometry.js`](../lib/geometry.js) `checkBox` checks a box file (sizes, slot positions, module names), and the build refuses a box that fails it.
- For now only 5 × 5 × 5 builds, because the walls still come from the drawing. Building walls from data comes next, and that is what makes `size` adjustable.

## Variants (`variants.json`)

| Variant | Sheet | Screws | Status |
|---|---|---|---|
| `rat` (default) | 5 mm | M3 | current: these files |
| `mouse` | 3 mm | M2 | planned |

A mouse variant gets its own template and modules (`data/v2/mouse/`). Before designing it, two questions need answers: does the slot pitch and module size shrink, or only the sheet? And does the twist-lock work in 3 mm sheet?

## Where the files came from

The template and the five core modules were imported once from `v2/Module_scale_test_V3_SPRING_MECH_FA_Complete_Set.pdf` by [`extract-v2-data.mjs`](../tools/from-drawings/extract-v2-data.mjs). That script checks that every piece rebuilt from data lands within 0.08 mm of the drawing (in practice 0.06 mm or better). It refuses to overwrite the files: they are the source of truth now.

Where the drawings disagree, the core modules keep what was drawn:
- **Spring plate:** blank and light use a 68.05 mm version; the others use 67.63 mm. They differ by up to 0.23 mm, mostly around the spring arms.
- **Face disc:** perforated and speaker use Ø49.6; the others use Ø50.2.
