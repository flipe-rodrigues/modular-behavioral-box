# Preparing the to-scale animals

`prepare.html` builds the viewer's animal models ([`docs/models/animals/`](../../models/animals/), where their sources and licences are listed) from the originals downloaded from Sketchfab as GLB (1024 px textures). The originals are not in the repository.

For each animal, `prepare.js`:

1. bakes every material's texture and colour into vertex colours;
2. drops what the viewer doesn't need (the rat's whiskers, a stray cube in the mouse scan);
3. turns it nose to +x, stands it on y = 0 and scales it: the rat to a 220 mm head and body, the mouse kept at its scanned size;
4. paints the strain's coat where the original lacks it: the rat is an albino in the original, and gets a Long-Evans hood over the head and shoulders, a stripe down the back and dark eyes;
5. reduces it by vertex clustering: one vertex per 1.5 mm cube for the rat (0.5 mm for its eyes) and 0.7 mm for the mouse, placed where it best fits its triangles' planes.

To run it, serve `docs/` from a local web server that also serves the originals, open

    tools/animals/prepare.html?rat=<rat.glb URL>&mouse=<mouse.glb URL>

and check the preview (`&view=side`, `top` or `front`, `&zoom=2&at=0.6,0.5` to look closer). With `&save`, it sends each finished file to `PUT /out/<name>` on the same server. Then write each file's credit into its glTF `asset` block (`copyright` and `extras`), as in the files in `docs/models/animals/`.
