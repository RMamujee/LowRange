// In-page helper for the paint tests (installed with page.addInitScript): window.__paintShare(root, color)
// is the share of the visible paint-material surface under `root` (a truck's body group) whose texel is a
// shade of `color` (0xRRGGBB): its chromaticity (rgb / luminance) within 0.1 and 0.3 - 2.2 x as bright.
// Area-weighted over the faces, one texel per face (at its UV centroid). A truck painted `color` reads
// well above 0.3; a truck that is not reads near 0 (whatever bits of that colour its texture has).
export function installPaintShare() {
  window.__paintShare = (root, color) => {
    const T = [(color >> 16) & 255, (color >> 8) & 255, color & 255];
    const lum = (r, g, b) => 0.3 * r + 0.59 * g + 0.11 * b, tl = Math.max(1, lum(T[0], T[1], T[2]));
    const cvs = new Map();
    let tot = 0, hit = 0;
    root.updateMatrixWorld?.(true);
    root.traverse((o) => {
      if (!o.isMesh) return;
      for (let p = o; p && p !== root.parent; p = p.parent) if (!p.visible) return;
      const mats = [].concat(o.material), g = o.geometry, pos = g.attributes.position, uv = g.attributes.uv, idx = g.index;
      if (!uv) return;
      const groups = Array.isArray(o.material) && g.groups.length ? g.groups : [{ start: 0, count: idx ? idx.count : pos.count, materialIndex: 0 }];
      for (const gr of groups) {
        const m = mats[gr.materialIndex ?? 0];
        if (!m || !/paint/i.test(m.name || '') || !m.map?.image) continue;
        let d = cvs.get(m.map);
        if (!d) {
          const img = m.map.image, cv = document.createElement('canvas');
          cv.width = img.width; cv.height = img.height;
          const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0);
          d = { w: cv.width, h: cv.height, px: cx.getImageData(0, 0, cv.width, cv.height).data, flip: m.map.flipY };
          cvs.set(m.map, d);
        }
        for (let t = gr.start; t + 2 < gr.start + gr.count; t += 3) {
          const I = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
          const P = I.map((i) => [pos.getX(i), pos.getY(i), pos.getZ(i)]);
          const a = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], b = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
          const ar = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
          const u = I.reduce((s, i) => s + uv.getX(i), 0) / 3, v = I.reduce((s, i) => s + uv.getY(i), 0) / 3;
          const tx = Math.min(d.w - 1, Math.max(0, Math.floor((u - Math.floor(u)) * d.w)));
          const vv = v - Math.floor(v), ty = Math.min(d.h - 1, Math.max(0, Math.floor((d.flip ? 1 - vv : vv) * d.h)));
          const o4 = (ty * d.w + tx) * 4, r = d.px[o4], gg = d.px[o4 + 1], bb = d.px[o4 + 2], l = Math.max(1, lum(r, gg, bb));
          tot += ar;
          const k = l / tl;
          if (k >= 0.3 && k <= 2.2 && Math.abs(r / l - T[0] / tl) <= 0.1 && Math.abs(gg / l - T[1] / tl) <= 0.1 && Math.abs(bb / l - T[2] / tl) <= 0.1) hit += ar;
        }
      }
    });
    return tot ? hit / tot : 0;
  };
}
