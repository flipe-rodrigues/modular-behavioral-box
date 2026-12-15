# Exporting the SolidWorks models for the 3D viewer

The [3D viewer](https://flipe-rodrigues.github.io/modular-behavioral-box/) runs in the browser. Browsers can't read SolidWorks `.SLDPRT` or `.SLDASM` files, so each model is exported once to a web format (`.glb`) and committed under [`docs/models/`](models/).

Export **whole assemblies** where you can. The viewer reads component names from the file and uses the `filter` patterns in [`models/manifest.json`](models/manifest.json) to pull out single walls and modules. One export per version covers the box, its walls and its modules.

## You may not need SolidWorks

Both models in the viewer are rebuilt from the laser-cut drawings, with no CAD needed:

| Model | Built from | Script | Writes |
|---|---|---|---|
| v1 | `v1-original/print/` and `v1-original/drawings/modules/` | `build-v1.mjs` | `docs/models/v1/box.glb` |
| v2 | the v2 PDFs, by the `build-v2.mjs` of commit `6a8a9a9` (frozen; no longer rebuilt) | none | `docs/models/v2/box.glb` |
| v3 | [`docs/data/v3/`](data/v3/): template, fasteners, modules and box layout (imported from the v2 PDFs, then developed) | `build-v3.mjs` | `docs/models/v3/box.glb` |

To regenerate one after changing a drawing:

```bash
cd docs/tools/from-drawings
npm install
node build-v1.mjs   # or: node build-v3.mjs
```

Each script extrudes every piece to 5 mm, assembles the box and its modules, and checks the fit: that the walls' stepped edges interlock at every corner, and (v3) that every module piece clears its slot in every wall and lid.

v3 modules are data, not drawings: a template plus each module's features, imported once from the module drawing (see [`data/README.md`](data/README.md)). Edit those files, not the PDF, to change a module. The drawings don't show how a module's pieces stack, so they stack in drawing order (face disc, spring plate, outer plate, then any back plates). The walls are generated too, for the sheet thickness and box size in the box file; for 5 mm sheet and 5 × 5 slots they match the wall drawing (sheets 1–3) to 0.08 mm. The rectangular 7 × 5 wall on sheets 4–6 isn't used. To show the real assembly instead (for example `v2/Full_boxes_setup_FR.SLDASM`), export it as below to `docs/models/v2/box.glb` and update the v2 `filter` patterns in the manifest to match its component names.

## Route A: glTF Binary (`.glb`), if your SolidWorks has it

Newer SolidWorks releases list **glTF Binary (\*.glb)** under *File → Save As*. If yours does:

1. Open the assembly or part and set the display state you want people to see. Hidden components stay hidden in the export.
2. *File → Save As*, then choose **glTF Binary (\*.glb)** and save to the path in the table above.
3. Check the size. Aim for under ~50 MB per file, since GitHub warns at 50 MB and refuses files over 100 MB. If it's bigger, see [Making files smaller](#making-files-smaller).

## Route B: STL, then pack into `.glb` (any SolidWorks version)

1. Open the assembly. *File → Save As*, then set *Save as type* to **STL (\*.stl)** and click **Options…**
2. In the options:
   - **Output as:** Binary
   - **Unit:** Millimeters
   - **Resolution:** Custom, with deviation ≈ 0.05 mm and angle ≈ 10°. *Coarse* also works well for flat acrylic parts.
   - ✅ **Do not translate STL output data to positive space.** This keeps every part in its assembled position.
   - ⬜ **Save all components of an assembly in a single file.** Leave this unchecked so each component gets its own STL, named after it.
3. Save into an **empty folder**, for example `C:\exports\v2\`. SolidWorks writes one `.STL` per component.
4. Pack the folder into one `.glb` from the repository root. This needs [Node.js](https://nodejs.org) 18+ and nothing else:

   ```bash
   node docs/tools/pack-stl.mjs C:\exports\v2 docs/models/v2/box.glb
   ```

   The script merges duplicate vertices and drops normals. Its output is usually 3–5× smaller than the STLs.

For the **v2 multibody parts** (the wall sets and the spring module), a single STL works, but the viewer will treat it as one piece. To let visitors click individual bodies, first run *Insert → Features → Save Bodies…* to turn the bodies into an assembly, then export that assembly as above.

## Checking the result

Preview the page locally from the repository root:

```bash
npx http-server docs -p 8080
```

Then open <http://localhost:8080>. In the viewer:

- Open the full assembly. The parts list shows the component names the filters match against.
- If an entry says **No parts matched**, edit its `filter` in [`models/manifest.json`](models/manifest.json). Filters are case-insensitive regular expressions tested against each part's name path, for example `v1 box / wall-2 / poke module-1 / poke module inner layer`. `firstInstance: true` keeps only the first copy of each part, which is useful when an assembly repeats a part many times.
- The **Acrylic** colours come from the `materials` rules in the manifest. Each rule is matched against part names in order, and the first match wins.

## Making files smaller

- Re-export with a coarser STL resolution. Laser-cut acrylic is mostly flat, so a coarse mesh loses almost nothing.
- Hide fasteners (screws, nuts, spacers) before exporting if you don't need them in the viewer.
- Compress the GLB. The viewer can decode Meshopt and Draco, and `meshopt` compression keeps each part and its name:

  ```bash
  npx @gltf-transform/cli meshopt docs/models/v2/box.glb docs/models/v2/box.glb
  ```

  Avoid `gltf-transform optimize` with default settings. It joins meshes that share a material, which removes the per-part names the viewer relies on.

## Turning on GitHub Pages (one time)

In the repository on GitHub, go to *Settings → Pages*, choose **Deploy from a branch** with branch `main` and folder `/docs`, and save. The viewer goes live at <https://flipe-rodrigues.github.io/modular-behavioral-box/>.
