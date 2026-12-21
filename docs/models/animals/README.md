# To-scale animals

The viewer's **To scale** buttons show these two models, in millimetres, standing on the ground, nose toward +x. They are other people's work under their own licences, which differ from each other and from this project's. Each file also carries its credit and licence in its glTF `asset` block.

| File | What | Source and author | Licence | Changes |
|---|---|---|---|---|
| `rat-long-evans.glb` | Adult Long-Evans rat, 220 mm head and body | [Lab Rat](https://sketchfab.com/3d-models/lab-rat-9f1e720a87ac40e7bda7096d760cced7) by victorberdugo1 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | An albino rat in the original: given a Long-Evans coat (dark hood and back stripe) and dark eyes; whiskers removed; textures baked into vertex colours; reduced from 126,000 to 31,000 triangles; scaled to a 220 mm head and body. Its tail runs straight out behind; the viewer and the box editor curl it round the rump and along the left side as they load it (`curlTail` in `docs/lib/rodent.js`), so the rat takes 273 × 91 mm of floor and fits a 5-slot box. |
| `mouse-c57bl6.glb` | C57BL/6 mouse, female, 146 days, 22 g, at its scanned size | [Mouse (C57BL/6) - 146 Day 22 Gram Female](https://sketchfab.com/3d-models/7d952a75faf74cbfa3a82e7406b3dc50), © 2026 Washington University in St. Louis; scanned by Matt Gaidica at the Neurotech Hub, in collaboration with the Papouin Lab | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) | A stray cube removed; texture baked into vertex colours; reduced from 233,000 to 32,000 triangles; turned nose to +x. |

**The mouse scan is non-commercial and share-alike.** Its Sketchfab page lists CC BY, but its description, written by its owner, gives CC BY-NC-SA 4.0, so it is treated as CC BY-NC-SA 4.0: this reduced copy may not be used commercially, and anything made from it must carry the same licence. The rest of this project is not affected.

Both files are made from the downloaded originals by [`docs/tools/animals/`](../../tools/animals/).
