// The outline round the wall and the module selected in the box editor.
//
// Their silhouettes are drawn flat into a small picture of their own (the module in green, the
// wall in red), and a second pass draws a contour wherever that picture has an edge. So the
// contour follows the pieces however they are exploded, unlocked, opened or cut by the section,
// and shows through whatever is in front of them. A wall seen from behind gets a fainter one.
import * as THREE from 'three';

// (as they should show: the pass writes them as they are)
const WALL = new THREE.Color('#58c4cf').convertLinearToSRGB(), MODULE = new THREE.Color('#ffe14a').convertLinearToSRGB();

export class SelectionOutline {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.pairs = []; // [stand-in, the mesh it stands for]
    this.wall = null;
    this.target = new THREE.WebGLRenderTarget(1, 1, { samples: 4, depthBuffer: false });
    const flat = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending });
    this.materials = { wall: flat(0xff0000), module: flat(0x00ff00) };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { mask: { value: this.target.texture }, px: { value: new THREE.Vector2() }, wallColor: { value: WALL }, moduleColor: { value: MODULE }, wallAlpha: { value: 0.9 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D mask; uniform vec2 px; uniform vec3 wallColor, moduleColor; uniform float wallAlpha; varying vec2 vUv;
        void main() {
          vec2 self = texture2D(mask, vUv).rg, thin = vec2(0.0), wide = vec2(0.0);
          for (int i = 0; i < 12; i++) {
            float a = 6.2831853 * float(i) / 12.0; vec2 d = vec2(cos(a), sin(a)) * px;
            thin = max(thin, texture2D(mask, vUv + d).rg);
            wide = max(wide, texture2D(mask, vUv + 1.7 * d).rg);
          }
          float w = thin.r * (1.0 - self.r) * wallAlpha, m = max(thin.g, wide.g) * (1.0 - self.g);
          float a = max(w, m);
          if (a < 0.01) discard;
          gl_FragColor = vec4(mix(wallColor, moduleColor, step(0.01, m) * m), a);
        }`,
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCamera = new THREE.Camera();
  }

  // sel: { face, key } (key null: the wall alone) or null. size: a slot's pitch, mm: the wall's
  // smaller pieces (screws, hinges) are left out of its outline.
  set(root, sel, pitch) {
    for (const [m] of this.pairs) if (m.userData.own) m.geometry.dispose();
    this.scene.clear();
    this.pairs = [];
    this.wall = null;
    if (!root || !sel) return;
    const add = (geometry, material, source, own = false) => {
      const m = new THREE.Mesh(geometry, material);
      m.matrixAutoUpdate = false;
      m.frustumCulled = false;
      m.userData.own = own;
      this.scene.add(m);
      this.pairs.push([m, source]);
    };
    const visit = (o, inModule) => {
      if (o.userData.slot) { if (o.userData.slot.key !== sel.key) return; inModule = true; }
      if (o.isMesh && !o.userData.capHelper && !o.userData.glow) {
        if (inModule) add(o.geometry, this.materials.module, o);
        else {
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          const { min, max } = o.geometry.boundingBox;
          if (Math.min(max.x - min.x, max.y - min.y) > 0.9 * pitch) {
            add(o.geometry, this.materials.wall, o);
            // the piece's holes filled, so that only its edge is drawn
            const inset = 0.2 * pitch, g = new THREE.PlaneGeometry(max.x - min.x - 2 * inset, max.y - min.y - 2 * inset);
            g.translate((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
            add(g, this.materials.wall, o, true);
          }
        }
      }
      for (const c of o.children) visit(c, inModule);
    };
    root.traverse((o) => { if (!this.wall && o.userData.face === sel.face) this.wall = o; });
    if (this.wall) visit(this.wall, false);
  }

  // After the scene is drawn.
  render(camera) {
    if (!this.pairs.length) return;
    const r = this.renderer, size = r.getDrawingBufferSize(new THREE.Vector2());
    if (this.target.width !== size.x || this.target.height !== size.y) this.target.setSize(size.x, size.y);
    for (const [m, source] of this.pairs) {
      let on = true;
      for (let o = source; o; o = o.parent) if (!o.visible) { on = false; break; }
      m.visible = on;
      m.matrix.copy(source.matrixWorld);
    }
    const n = new THREE.Vector3().setFromMatrixColumn(this.wall.matrixWorld, 2), u = this.quad.material.uniforms;
    u.wallAlpha.value = n.dot(camera.position) > 0 ? 0.9 : 0.35;
    u.px.value.set(1 / size.x, 1 / size.y).multiplyScalar(1.6 * r.getPixelRatio());
    const auto = r.autoClear;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(this.scene, camera);
    r.setRenderTarget(null);
    r.autoClear = false;
    r.render(this.quadScene, this.quadCamera);
    r.autoClear = auto;
  }
}
