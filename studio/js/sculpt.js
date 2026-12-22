// Motion 3D Studio — sculpting (own code). Real mesh deformation with brushes, symmetry, mask, subdivision, undo.
// One engine, one API: the same functions run for finger / stylus / mouse strokes, for scripts and for Claude.
import * as M from './engine/math.js';

const BRUSHES = {
  draw: ['Draw', 'Raise or dig the surface', 'M4 18c4-1 6-12 16-12'],
  clay: ['Clay', 'Build up layers like adding clay', 'M4 16h16M6 16c0-3 3-5 6-5s6 2 6 5'],
  strips: ['Clay Strips', 'Flat, firm strips for planes and muscles', 'M4 15h16M4 11h16M6 15V11M18 15V11'],
  smooth: ['Smooth', 'Soften bumps (hold Shift)', 'M3 14c3-3 5 3 9 0s6 3 9 0'],
  grab: ['Grab', 'Pull a whole area', 'M9 11V5a1.5 1.5 0 013 0v6M12 10V4a1.5 1.5 0 013 0v7M15 10.5V6a1.5 1.5 0 013 0v8c0 4-3 7-7 7s-6-3-7-6l-1.5-3a1.5 1.5 0 012.5-1.5L9 13'],
  inflate: ['Inflate', 'Puff the surface outwards', 'M12 4a8 8 0 100 16 8 8 0 000-16M12 9v6M9 12h6'],
  crease: ['Crease', 'Sharp lines: wrinkles, lips, folds', 'M4 8l8 8 8-8'],
  pinch: ['Pinch', 'Tighten edges together', 'M5 5l6 6M19 5l-6 6M5 19l6-6M19 19l-6-6'],
  flatten: ['Flatten', 'Press the area flat', 'M3 13h18M6 9l6 3 6-3'],
  scrape: ['Scrape', 'Shave off high spots', 'M4 16l12-12 4 4-12 12zM4 20h8'],
  mask: ['Mask', 'Protect parts from change (Subtract to erase)', 'M12 3a9 9 0 100 18 9 9 0 000-18M12 3v18'],
};

export function init(ctx) {
  const { $, S } = ctx;
  const st = { brush: 'draw', radius: 55, strength: 0.5, falloff: 'smooth', symX: true, invert: false, target: null, undo: [], redo: [], stroke: null };
  const node = () => ctx.node(st.target);
  const geoOf = n => n && n.geo ? S.geos.get(n.geo) : null;
  const sculptable = n => !!(n && n.geo && !n.skin && geoOf(n));

  // ---------------- mesh helpers ----------------
  function weld(pos, idx) {
    const map = new Map(), remap = new Int32Array(pos.length / 3), out = [];
    for (let v = 0; v < pos.length / 3; v++) {
      const key = Math.round(pos[v * 3] * 1e5) + ',' + Math.round(pos[v * 3 + 1] * 1e5) + ',' + Math.round(pos[v * 3 + 2] * 1e5);
      let k = map.get(key); if (k === undefined) { k = out.length / 3; map.set(key, k); out.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); } remap[v] = k;
    }
    return { positions: new Float32Array(out), indices: Uint32Array.from(idx, i => remap[i]) };
  }
  function icosphere(sub) {
    const t = (1 + Math.sqrt(5)) / 2; let P = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(M.norm);
    let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (let s = 0; s < sub; s++) {
      const cache = new Map(), mid = (a, b) => { const k = a < b ? a * 1e6 + b : b * 1e6 + a; let m = cache.get(k); if (m === undefined) { m = P.length; P.push(M.norm(M.scl(M.add(P[a], P[b]), 0.5))); cache.set(k, m); } return m; };
      const nf = []; for (const [a, b, c] of F) { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); nf.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); } F = nf;
    }
    return { positions: new Float32Array(P.flat()), indices: new Uint32Array(F.flat()) };
  }
  function gridPlane(n, size) {
    const p = [], i = [];
    for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) p.push((x / n - 0.5) * size, 0, (z / n - 0.5) * size);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const a = z * (n + 1) + x, b = a + n + 1; i.push(a, b, a + 1, a + 1, b, b + 1); }
    return { positions: new Float32Array(p), indices: new Uint32Array(i) };
  }
  function cubeSphere(n) { // subdivided cube, welded
    const p = [], i = [];
    const faces = [[[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]];
    for (const [N, U, V] of faces) { const b = p.length / 3; for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) { const a = x / n * 2 - 1, c = y / n * 2 - 1; p.push((N[0] + U[0] * a + V[0] * c) * 0.5, (N[1] + U[1] * a + V[1] * c) * 0.5, (N[2] + U[2] * a + V[2] * c) * 0.5); }
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const q = b + y * (n + 1) + x, r = q + n + 1; i.push(q, q + 1, r + 1, q, r + 1, r); } }
    return weld(new Float32Array(p), i);
  }
  function normals(g) {
    const P = g.positions, I = g.indices, N = g.normals && g.normals.length === P.length ? g.normals : new Float32Array(P.length); N.fill(0);
    for (let k = 0; k < I.length; k += 3) {
      const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      N[a] += nx; N[a + 1] += ny; N[a + 2] += nz; N[b] += nx; N[b + 1] += ny; N[b + 2] += nz; N[c] += nx; N[c + 1] += ny; N[c + 2] += nz;
    }
    for (let v = 0; v < N.length; v += 3) { const l = Math.hypot(N[v], N[v + 1], N[v + 2]) || 1; N[v] /= l; N[v + 1] /= l; N[v + 2] /= l; }
    g.normals = N;
  }
  // build the per-vertex data the brushes need (neighbours, seam twins, mask)
  function prepare(n) {
    let g = geoOf(n);
    if ([...S.nodes.values()].some(k => k !== n && k.geo === n.geo)) { // shared mesh: give this object its own copy
      g = { name: g.name, positions: g.positions.slice(), normals: g.normals?.slice(), uvs: g.uvs?.slice(), colors: g.colors?.slice(), indices: g.indices.slice() }; n.geo = ctx.regGeo(g);
    }
    if (g.sc) return g;
    const nv = g.positions.length / 3, I = g.indices;
    if (!g.normals) normals(g);
    const base = g.colors ? g.colors.slice() : null;
    if (!g.colors) { g.colors = new Float32Array(nv * 4).fill(1); }
    const sets = Array.from({ length: nv }, () => new Set());
    for (let k = 0; k < I.length; k += 3) { const a = I[k], b = I[k + 1], c = I[k + 2]; sets[a].add(b).add(c); sets[b].add(a).add(c); sets[c].add(a).add(b); }
    const off = new Int32Array(nv + 1); for (let v = 0; v < nv; v++) off[v + 1] = off[v] + sets[v].size;
    const nb = new Int32Array(off[nv]); for (let v = 0; v < nv; v++) { let j = off[v]; for (const x of sets[v]) nb[j++] = x; }
    // vertices that share a position (texture seams) move together
    const map = new Map(), groups = []; const P = g.positions;
    for (let v = 0; v < nv; v++) { const key = Math.round(P[v * 3] * 1e5) + ',' + Math.round(P[v * 3 + 1] * 1e5) + ',' + Math.round(P[v * 3 + 2] * 1e5); const k = map.get(key); if (k === undefined) map.set(key, [v]); else k.push(v); }
    for (const arr of map.values()) if (arr.length > 1) groups.push(arr);
    g.sc = { off, nb, mask: new Float32Array(nv), base, twins: groups };
    g.dynamic = true; g.sculptMask = true; ctx.R.release(g);
    return g;
  }
  function pushGPU(g, colors) { ctx.R.updateGeo(g, colors ? ['positions', 'normals', 'colors'] : ['positions', 'normals']); }
  function syncTwins(g) { const P = g.positions; for (const grp of g.sc.twins) { let x = 0, y = 0, z = 0; for (const v of grp) { x += P[v * 3]; y += P[v * 3 + 1]; z += P[v * 3 + 2]; } x /= grp.length; y /= grp.length; z /= grp.length; for (const v of grp) { P[v * 3] = x; P[v * 3 + 1] = y; P[v * 3 + 2] = z; } } }
  function paintMask(g) { const C = g.colors, B = g.sc.base, m = g.sc.mask; for (let v = 0; v < m.length; v++) { const k = 1 - 0.62 * m[v]; for (let c = 0; c < 3; c++) C[v * 4 + c] = (B ? B[v * 4 + c] : 1) * k; C[v * 4 + 3] = B ? B[v * 4 + 3] : 1; } }

  // ---------------- ray casting (local space) ----------------
  function raycast(g, o, d) {
    const P = g.positions, I = g.indices; let best = Infinity, hit = -1;
    for (let k = 0; k < I.length; k += 3) {
      const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
      const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2], e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
      const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
      if (det > -1e-12 && det < 1e-12) continue; const inv = 1 / det;
      const tx = o[0] - P[a], ty = o[1] - P[a + 1], tz = o[2] - P[a + 2], u = (tx * px + ty * py + tz * pz) * inv; if (u < 0 || u > 1) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv; if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv; if (t > 1e-6 && t < best) { best = t; hit = k; }
    }
    return hit < 0 ? null : { t: best, p: [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best] };
  }
  function localRay(n, ray) { ctx.updateWorld(); const inv = M.invert(n.world); return { o: M.xform(inv, ray.o), d: M.norm(M.xformDir(inv, ray.d)), inv }; }
  const scaleOf = n => (M.len([n.world[0], n.world[1], n.world[2]]) + M.len([n.world[4], n.world[5], n.world[6]]) + M.len([n.world[8], n.world[9], n.world[10]])) / 3;

  // ---------------- the brushes ----------------
  const FALL = { smooth: x => { const k = 1 - x * x; return k * k; }, sharp: x => Math.pow(1 - x, 3), flat: x => (x < 0.8 ? 1 : (1 - x) * 5) };
  function dab(g, c, r, o) {
    const P = g.positions, N = g.normals, mask = g.sc.mask, r2 = r * r, fall = FALL[o.falloff] || FALL.smooth, brush = o.brush, isMask = brush === 'mask';
    const idx = [], w = []; let anx = 0, any = 0, anz = 0, acx = 0, acy = 0, acz = 0, ws = 0;
    for (let v = 0, n = P.length / 3; v < n; v++) {
      const dx = P[v * 3] - c[0], dy = P[v * 3 + 1] - c[1], dz = P[v * 3 + 2] - c[2], d2 = dx * dx + dy * dy + dz * dz; if (d2 >= r2) continue;
      let f = fall(Math.sqrt(d2) / r); if (brush === 'strips') f = f > 0.15 ? 1 : f * 6.6;
      if (!isMask) f *= 1 - mask[v]; if (f <= 0) continue;
      idx.push(v); w.push(f); anx += N[v * 3] * f; any += N[v * 3 + 1] * f; anz += N[v * 3 + 2] * f; acx += P[v * 3] * f; acy += P[v * 3 + 1] * f; acz += P[v * 3 + 2] * f; ws += f;
    }
    if (!idx.length) return false;
    let an = M.norm([anx, any, anz]); if (!anx && !any && !anz) an = o.normal || [0, 1, 0];
    const ac = [acx / ws, acy / ws, acz / ws], sg = o.invert ? -1 : 1, s = o.strength;
    if (brush === 'smooth') {
      const { off, nb } = g.sc, np = new Float32Array(idx.length * 3);
      idx.forEach((v, i) => { let x = 0, y = 0, z = 0, k = 0; for (let j = off[v]; j < off[v + 1]; j++) { const u = nb[j]; x += P[u * 3]; y += P[u * 3 + 1]; z += P[u * 3 + 2]; k++; } if (!k) { np.set(P.subarray(v * 3, v * 3 + 3), i * 3); return; } np[i * 3] = x / k; np[i * 3 + 1] = y / k; np[i * 3 + 2] = z / k; });
      idx.forEach((v, i) => { const t = Math.min(1, w[i] * s); for (let a = 0; a < 3; a++) P[v * 3 + a] += (np[i * 3 + a] - P[v * 3 + a]) * t; });
      return true;
    }
    idx.forEach((v, i) => {
      const f = w[i], p = v * 3;
      if (brush === 'draw') { const a = sg * s * r * 0.07 * f; P[p] += an[0] * a; P[p + 1] += an[1] * a; P[p + 2] += an[2] * a; }
      else if (brush === 'inflate') { const a = sg * s * r * 0.05 * f; P[p] += N[p] * a; P[p + 1] += N[p + 1] * a; P[p + 2] += N[p + 2] * a; }
      else if (brush === 'clay' || brush === 'strips') {
        const h = r * (brush === 'strips' ? 0.16 : 0.12) * sg, d = (ac[0] + an[0] * h - P[p]) * an[0] + (ac[1] + an[1] * h - P[p + 1]) * an[1] + (ac[2] + an[2] * h - P[p + 2]) * an[2];
        if (d * sg > 0) { const a = d * f * s * 0.55; P[p] += an[0] * a; P[p + 1] += an[1] * a; P[p + 2] += an[2] * a; }
      }
      else if (brush === 'flatten' || brush === 'scrape') {
        const d = (ac[0] - P[p]) * an[0] + (ac[1] - P[p + 1]) * an[1] + (ac[2] - P[p + 2]) * an[2];
        if (brush === 'flatten' || d < 0) { const a = d * f * s * 0.5; P[p] += an[0] * a; P[p + 1] += an[1] * a; P[p + 2] += an[2] * a; }
      }
      else if (brush === 'pinch' || brush === 'crease') {
        let dx = c[0] - P[p], dy = c[1] - P[p + 1], dz = c[2] - P[p + 2]; const dn = dx * an[0] + dy * an[1] + dz * an[2]; dx -= an[0] * dn; dy -= an[1] * dn; dz -= an[2] * dn;
        const k = f * s * (brush === 'crease' ? 0.12 : 0.2) * (brush === 'pinch' ? sg : 1); P[p] += dx * k; P[p + 1] += dy * k; P[p + 2] += dz * k;
        if (brush === 'crease') { const a = -sg * s * r * 0.045 * f; P[p] += an[0] * a; P[p + 1] += an[1] * a; P[p + 2] += an[2] * a; }
      }
      else if (isMask) mask[v] = Math.max(0, Math.min(1, mask[v] + sg * f * s * 0.6));
    });
    return true;
  }
  function applyDab(g, c, r, o) {
    let did = dab(g, c, r, o);
    if (o.symX && Math.abs(c[0]) > r * 0.05) did = dab(g, [-c[0], c[1], c[2]], r, { ...o, normal: o.normal ? [-o.normal[0], o.normal[1], o.normal[2]] : null }) || did;
    return did;
  }
  function finishChange(g, mask) { syncTwins(g); normals(g); if (mask) paintMask(g); pushGPU(g, mask); }
  const opts = (extra = {}) => ({ brush: st.brush, strength: st.strength, falloff: st.falloff, symX: st.symX, invert: st.invert, ...extra });

  // ---------------- history ----------------
  function snapshot(g, n) { st.undo.push({ id: n.id, g, pos: g.positions.slice(), mask: g.sc.mask.slice() }); if (st.undo.length > 40) st.undo.shift(); st.redo.length = 0; }
  function swap(from, to) {
    const h = from.pop(); if (!h) return false; const g = h.g;
    to.push({ ...h, pos: g.positions.slice(), mask: g.sc.mask.slice() });
    if (h.pos.length !== g.positions.length) { ctx.toast('That step changed the mesh resolution and cannot be undone here'); return true; }
    g.positions.set(h.pos); g.sc.mask.set(h.mask); finishChange(g, true); return true;
  }
  ctx.sculptUndo = () => { const ok = swap(st.undo, st.redo); if (ok) ctx.toast('Sculpt step undone'); return ok; };
  ctx.sculptRedo = () => { const ok = swap(st.redo, st.undo); if (ok) ctx.toast('Sculpt step redone'); return ok; };

  // ---------------- finger / mouse / stylus strokes ----------------
  function brushWorldRadius(hitWorld) {
    const m = ctx.matrices(), r = $('view').getBoundingClientRect(), tanHalf = 1 / m.proj[5];
    return st.radius * 2 * M.len(M.sub(m.cam, hitWorld)) * tanHalf / r.height;
  }
  const cursor = $('brushCursor');
  function showCursor(e, on = true) {
    if (!on || S.mode !== 'sculpt') { cursor.style.display = 'none'; return; }
    const r = $('view').getBoundingClientRect(); cursor.style.display = 'block';
    Object.assign(cursor.style, { left: e.clientX - r.left + 'px', top: e.clientY - r.top + 'px', width: st.radius * 2 + 'px', height: st.radius * 2 + 'px' });
    cursor.classList.toggle('sub', st.invert || e.ctrlKey || e.altKey);
  }
  $('view').addEventListener('pointermove', e => showCursor(e, e.pointerType !== 'touch' || !!st.stroke));
  $('view').addEventListener('pointerleave', () => showCursor(null, false));

  ctx.sculptHook = {
    down(e) {
      const n = node(); if (!n) return false; const g = prepare(n);
      const L = localRay(n, ctx.rayFrom(e.clientX, e.clientY)), hit = raycast(g, L.o, L.d); if (!hit) return false;
      if (S.playing) ctx.setPlaying(false);
      snapshot(g, n);
      const hw = M.xform(n.world, hit.p), r = brushWorldRadius(hw) / scaleOf(n);
      const o = opts({ invert: st.invert || e.ctrlKey || e.altKey, brush: e.shiftKey ? 'smooth' : st.brush });
      st.stroke = { g, n, last: hit.p, r, o, pressure: e.pressure || 0.5 };
      if (o.brush === 'grab') {
        // remember the area and its weights; dragging moves it on a plane facing the camera
        const P = g.positions, idxs = [], ws = [], mir = []; const fall = FALL[st.falloff];
        for (let v = 0; v < P.length / 3; v++) {
          const d = Math.hypot(P[v * 3] - hit.p[0], P[v * 3 + 1] - hit.p[1], P[v * 3 + 2] - hit.p[2]); if (d < r) { idxs.push(v); ws.push(fall(d / r) * (1 - g.sc.mask[v])); }
          if (st.symX && Math.abs(hit.p[0]) > r * 0.05) { const dm = Math.hypot(P[v * 3] + hit.p[0], P[v * 3 + 1] - hit.p[1], P[v * 3 + 2] - hit.p[2]); if (dm < r) mir.push([v, fall(dm / r) * (1 - g.sc.mask[v])]); }
        }
        st.stroke.grab = { idxs, ws, mir, orig: P.slice(), planeP: hw, planeN: M.norm(M.sub(ctx.matrices().cam, hw)), start: hw };
      } else { applyDab(g, hit.p, r * pressureK(e), o); finishChange(g, o.brush === 'mask'); }
      showCursor(e); return true;
    },
    move(e) {
      const s = st.stroke; if (!s) return; showCursor(e);
      const { g, n } = s;
      if (s.grab) {
        const G = s.grab, hit = ctx.rayPlane(ctx.rayFrom(e.clientX, e.clientY), G.planeP, G.planeN); if (!hit) return;
        const inv = M.invert(n.world), dl = M.xformDir(inv, M.sub(hit, G.start)), P = g.positions;
        G.idxs.forEach((v, i) => { for (let a = 0; a < 3; a++) P[v * 3 + a] = G.orig[v * 3 + a] + dl[a] * G.ws[i]; });
        for (const [v, wv] of G.mir) { P[v * 3] = G.orig[v * 3] - dl[0] * wv; P[v * 3 + 1] = G.orig[v * 3 + 1] + dl[1] * wv; P[v * 3 + 2] = G.orig[v * 3 + 2] + dl[2] * wv; }
        finishChange(g, false); return;
      }
      const L = localRay(n, ctx.rayFrom(e.clientX, e.clientY)), hit = raycast(g, L.o, L.d); if (!hit) return;
      const dist = M.len(M.sub(hit.p, s.last)), step = Math.max(s.r * 0.3, 1e-4), k = pressureK(e);
      const steps = Math.min(40, Math.max(1, Math.floor(dist / step)));
      let did = false;
      for (let i = 1; i <= steps; i++) { const c = M.add(s.last, M.scl(M.sub(hit.p, s.last), i / steps)); did = applyDab(g, c, s.r * k, s.o) || did; }
      if (did) { s.last = hit.p; finishChange(g, s.o.brush === 'mask'); }
    },
    up() { if (st.stroke) { st.stroke = null; ctx.dirty(); buildInfo(); } },
  };
  const pressureK = e => (e.pointerType === 'pen' && e.pressure > 0 ? 0.5 + e.pressure : 1);

  // ---------------- base meshes, subdivision ----------------
  function makeBase(type) {
    let m, name, t = ctx.spawnPoint(), s = [1, 1, 1];
    if (type === 'head') { m = icosphere(5); name = 'Head sculpt'; s = [0.42, 0.52, 0.46]; t[1] = 1.4; }
    else if (type === 'cube') { m = cubeSphere(48); name = 'Cube sculpt'; t[1] = 0.6; }
    else if (type === 'plane') { m = gridPlane(140, 8); name = 'Ground sculpt'; t[1] = 0.01; }
    else { m = icosphere(5); name = 'Sphere sculpt'; s = [0.5, 0.5, 0.5]; t[1] = 0.8; }
    const g = { name, positions: m.positions, indices: m.indices }; normals(g);
    const n = ctx.addNode({ name: ctx.uniqueName(name), geo: ctx.regGeo(g), t, s, mat: { color: '#c9c3bd', rough: 0.55 } });
    ctx.refreshTree(); ctx.renderTimeline(); return n;
  }
  function subdivide(n) {
    const g = prepare(n), P = g.positions, I = g.indices, nv = P.length / 3;
    if (I.length / 3 * 4 > 1_200_000) { ctx.toast('The mesh is already very detailed. Subdividing more would slow your device down.'); return false; }
    const edge = new Map(), pos = Array.from(P), uv = g.uvs ? Array.from(g.uvs) : null, col = g.sc.base ? Array.from(g.sc.base) : null, mask = Array.from(g.sc.mask), out = [];
    const mid = (a, b) => {
      const k = a < b ? a * 4294967296 + b : b * 4294967296 + a; let m = edge.get(k); if (m !== undefined) return m;
      m = pos.length / 3; for (let c = 0; c < 3; c++) pos.push((P[a * 3 + c] + P[b * 3 + c]) / 2);
      if (uv) uv.push((uv[a * 2] + uv[b * 2]) / 2, (uv[a * 2 + 1] + uv[b * 2 + 1]) / 2);
      if (col) for (let c = 0; c < 4; c++) col.push((col[a * 4 + c] + col[b * 4 + c]) / 2);
      mask.push((mask[a] + mask[b]) / 2); edge.set(k, m); return m;
    };
    for (let k = 0; k < I.length; k += 3) { const a = I[k], b = I[k + 1], c = I[k + 2], ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); out.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca); }
    const ng = { name: g.name, positions: new Float32Array(pos), indices: new Uint32Array(out) };
    if (uv) ng.uvs = new Float32Array(uv); if (col) ng.colors = new Float32Array(col);
    normals(ng); ctx.R.release(g); n.geo = ctx.regGeo(ng); prepare(n); ng.sc.mask.set(mask);
    // one gentle smoothing pass on the new in-between points rounds the surface
    const { off, nb } = ng.sc, Q = ng.positions; for (let v = nv; v < Q.length / 3; v++) { let x = 0, y = 0, z = 0, k = 0; for (let j = off[v]; j < off[v + 1]; j++) { const u = nb[j]; x += Q[u * 3]; y += Q[u * 3 + 1]; z += Q[u * 3 + 2]; k++; } if (k) { Q[v * 3] += (x / k - Q[v * 3]) * 0.25; Q[v * 3 + 1] += (y / k - Q[v * 3 + 1]) * 0.25; Q[v * 3 + 2] += (z / k - Q[v * 3 + 2]) * 0.25; } }
    paintMask(ng); normals(ng); st.undo.length = st.redo.length = 0; ctx.dirty(); return true;
  }
  function smoothAll(n, iters = 1, strength = 0.5) { const g = prepare(n); snapshot(g, n); const { off, nb } = g.sc, P = g.positions; for (let it = 0; it < iters; it++) { const np = P.slice(); for (let v = 0; v < P.length / 3; v++) { if (g.sc.mask[v] >= 1) continue; let x = 0, y = 0, z = 0, k = 0; for (let j = off[v]; j < off[v + 1]; j++) { const u = nb[j]; x += np[u * 3]; y += np[u * 3 + 1]; z += np[u * 3 + 2]; k++; } if (!k) continue; const t = strength * (1 - g.sc.mask[v]); P[v * 3] += (x / k - P[v * 3]) * t; P[v * 3 + 1] += (y / k - P[v * 3 + 1]) * t; P[v * 3 + 2] += (z / k - P[v * 3 + 2]) * t; } } finishChange(g, false); }

  // ---------------- enter / leave sculpt mode ----------------
  function enter() {
    let n = ctx.node(S.sel);
    if (n && !sculptable(n)) { const inner = [n, ...ctx.descendants(n)].find(sculptable); if (inner && !ctx.charRoot(n)) n = inner; }
    if (n && ctx.charRoot(n)) { ctx.toast('A rigged character cannot be sculpted. Sculpt the model first, then add the skeleton.'); n = null; }
    if (!sculptable(n)) n = makeBase('head');
    prepare(n); st.target = n.id; ctx.select(n.id, true); ctx.showTab('sculpt'); build(); return true;
  }
  ctx.enterSculpt = enter;
  ctx.exitSculpt = () => { st.stroke = null; showCursor(null, false); };
  ctx.onSelect = (prev => n => { prev?.(n); if (S.mode === 'sculpt' && n && sculptable(n) && !ctx.charRoot(n) && n.id !== st.target) { prepare(n); st.target = n.id; build(); } })(ctx.onSelect);
  ctx.sculptHint = () => `Sculpt · <b>${BRUSHES[st.brush][0]}</b>: drag on the model${st.symX ? ' (mirrored)' : ''} · drag empty space or two fingers to turn the view`;

  // ---------------- panel ----------------
  function buildInfo() { const n = node(), g = geoOf(n), el = $('scInfo'); if (el) el.textContent = n && g ? `${n.name} · ${(g.positions.length / 3).toLocaleString()} points · ${(g.indices.length / 3).toLocaleString()} faces` : 'Nothing to sculpt yet'; }
  function build() {
    const P = $('p-sculpt');
    P.innerHTML = `<div class="sec">Brush</div><div class="brushes">${Object.entries(BRUSHES).map(([k, [l, d, ic]]) => `<button class="brush ${k === st.brush ? 'on' : ''}" data-brush="${k}" title="${d}"><svg viewBox="0 0 24 24"><path d="${ic}"/></svg>${l}</button>`).join('')}</div>
      <p class="note" id="scDesc">${BRUSHES[st.brush][1]}</p>
      <div class="card"><div class="row"><label>Size</label><input type="range" id="scSize" min="8" max="260" value="${st.radius}"><span class="sval" id="scSizeV">${st.radius}</span></div>
      <div class="row"><label>Strength</label><input type="range" id="scStr" min="0.02" max="1" step="0.01" value="${st.strength}"><span class="sval" id="scStrV">${st.strength.toFixed(2)}</span></div>
      <div class="row adv"><label>Falloff</label><select id="scFall"><option value="smooth">Soft</option><option value="sharp">Sharp centre</option><option value="flat">Flat / constant</option></select></div></div>
      <label class="toggle"><span>Mirror left ↔ right (symmetry)</span><input type="checkbox" id="scSym" ${st.symX ? 'checked' : ''}></label>
      <label class="toggle"><span>Subtract (dig in instead of build up)</span><input type="checkbox" id="scInv" ${st.invert ? 'checked' : ''}></label>
      <div class="btns"><button id="scUndo">Undo stroke</button><button id="scRedo">Redo</button></div>
      <div class="sec">Model</div><p class="note" id="scInfo"></p>
      <div class="btns"><button id="scSub" title="Doubles the detail so you can sculpt finer shapes">More detail (subdivide)</button><button id="scSmooth">Smooth all</button></div>
      <div class="btns"><button id="scMaskClr">Clear mask</button><button id="scMaskInv">Invert mask</button></div>
      <div class="sec">Start from a shape</div><div class="grid"><button class="tile" data-base="head">Head</button><button class="tile" data-base="sphere">Sphere</button><button class="tile" data-base="cube">Cube</button><button class="tile" data-base="plane">Ground</button></div>
      <p class="note">Shift = smooth · Ctrl = subtract · [ and ] change size · stylus pressure changes size. Sculpt before adding a skeleton.</p>`;
    $('scFall').value = st.falloff; buildInfo();
    P.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.brush) { api.setBrush(b.dataset.brush); }
      if (b.dataset.base) { ctx.pushUndo(); const n = makeBase(b.dataset.base); prepare(n); st.target = n.id; ctx.select(n.id, true); ctx.focusSel(); buildInfo(); ctx.toast(n.name + ' ready. Drag on it to sculpt'); }
      if (b.id === 'scUndo') ctx.sculptUndo() || ctx.toast('Nothing to undo');
      if (b.id === 'scRedo') ctx.sculptRedo() || ctx.toast('Nothing to redo');
      if (b.id === 'scSub' && node()) { if (subdivide(node())) { buildInfo(); ctx.toast('Detail doubled'); } }
      if (b.id === 'scSmooth' && node()) smoothAll(node(), 2);
      if ((b.id === 'scMaskClr' || b.id === 'scMaskInv') && node()) { const g = prepare(node()); snapshot(g, node()); const m = g.sc.mask; for (let i = 0; i < m.length; i++) m[i] = b.id === 'scMaskClr' ? 0 : 1 - m[i]; finishChange(g, true); }
    };
    P.oninput = e => {
      const t = e.target;
      if (t.id === 'scSize') { st.radius = +t.value; $('scSizeV').textContent = st.radius; }
      if (t.id === 'scStr') { st.strength = +t.value; $('scStrV').textContent = st.strength.toFixed(2); }
      if (t.id === 'scFall') st.falloff = t.value;
      if (t.id === 'scSym') st.symX = t.checked;
      if (t.id === 'scInv') st.invert = t.checked;
      ctx.hint();
    };
  }
  addEventListener('keydown', e => {
    if (S.mode !== 'sculpt' || e.target.matches('input,textarea,select')) return;
    if (e.key === '[') { st.radius = Math.max(8, st.radius - 6); build(); } if (e.key === ']') { st.radius = Math.min(260, st.radius + 6); build(); }
  });

  // ---------------- shared API (fingers, scripts and Claude use the same engine) ----------------
  const api = {
    brushes: Object.keys(BRUSHES),
    setBrush(b) { if (!BRUSHES[b]) throw new Error('Unknown brush ' + b); st.brush = b; build(); ctx.hint(); return b; },
    setSize(px) { st.radius = Math.max(4, Math.min(400, +px)); build(); return st.radius; },
    setStrength(v) { st.strength = Math.max(0, Math.min(1, +v)); build(); return st.strength; },
    setSymmetry(on) { st.symX = !!on; build(); return st.symX; },
    setSubtract(on) { st.invert = !!on; build(); return st.invert; },
    setFalloff(f) { if (!FALL[f]) throw new Error('falloff: smooth, sharp or flat'); st.falloff = f; build(); return f; },
    target(nameOrId) {
      const n = typeof nameOrId === 'number' ? ctx.node(nameOrId) : [...S.nodes.values()].find(k => k.name === nameOrId);
      const m = n && (sculptable(n) ? n : [n, ...ctx.descendants(n)].find(sculptable)); if (!m || ctx.charRoot(m)) throw new Error('No sculptable mesh called ' + nameOrId);
      prepare(m); st.target = m.id; if (S.mode !== 'sculpt') ctx.setMode('sculpt'); ctx.select(m.id, true); build(); return m.name;
    },
    newBase(type = 'head') { ctx.pushUndo(); const n = makeBase(type); prepare(n); st.target = n.id; if (S.mode !== 'sculpt') ctx.setMode('sculpt'); ctx.select(n.id, true); build(); return n.name; },
    // points: world positions on or near the surface. radius in metres. Runs exactly like a finger stroke.
    strokeWorld(points, o = {}) {
      const n = node(); if (!n) throw new Error('No sculpt target. Call target(name) or newBase() first.');
      const g = prepare(n); ctx.updateWorld(); const inv = M.invert(n.world), sc = scaleOf(n), P = g.positions;
      const brush = o.brush || st.brush; if (!BRUSHES[brush]) throw new Error('Unknown brush ' + brush);
      const r = (o.radius || 0.05) / sc, oo = opts({ brush, strength: o.strength ?? st.strength, invert: o.subtract ?? st.invert, symX: o.symmetry ?? st.symX, falloff: o.falloff || st.falloff });
      snapshot(g, n);
      const near = p => { let best = 1e18, bi = 0; for (let v = 0; v < P.length / 3; v++) { const d = (P[v * 3] - p[0]) ** 2 + (P[v * 3 + 1] - p[1]) ** 2 + (P[v * 3 + 2] - p[2]) ** 2; if (d < best) { best = d; bi = v; } } return [P[bi * 3], P[bi * 3 + 1], P[bi * 3 + 2]]; };
      const pts = points.map(p => near(M.xform(inv, p)));
      let n2 = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[i + 1] || a, steps = Math.max(1, Math.ceil(M.len(M.sub(b, a)) / (r * 0.3)));
        for (let k = 0; k < (i + 1 < pts.length ? steps : 1); k++) { if (applyDab(g, M.add(a, M.scl(M.sub(b, a), k / steps)), r, oo)) n2++; }
      }
      finishChange(g, brush === 'mask'); ctx.dirty(); buildInfo(); return { dabs: n2, object: n.name };
    },
    // cast a ray in world space onto the sculpt target: returns the surface point and its normal (to find a nose tip, chin, etc.)
    probe(origin, dir) {
      const n = node(); if (!n) throw new Error('No sculpt target'); const g = prepare(n); ctx.updateWorld(); const inv = M.invert(n.world);
      const hit = raycast(g, M.xform(inv, origin), M.norm(M.xformDir(inv, dir))); if (!hit) return null;
      normals(g); let bi = 0, bd = 1e18; const P = g.positions; for (let v = 0; v < P.length / 3; v++) { const d = (P[v * 3] - hit.p[0]) ** 2 + (P[v * 3 + 1] - hit.p[1]) ** 2 + (P[v * 3 + 2] - hit.p[2]) ** 2; if (d < bd) { bd = d; bi = v; } }
      const nm = M.normalMat(n.world), N = g.normals, nl = [N[bi * 3], N[bi * 3 + 1], N[bi * 3 + 2]];
      return { point: M.xform(n.world, hit.p), normal: M.norm([nm[0] * nl[0] + nm[3] * nl[1] + nm[6] * nl[2], nm[1] * nl[0] + nm[4] * nl[1] + nm[7] * nl[2], nm[2] * nl[0] + nm[5] * nl[1] + nm[8] * nl[2]]) };
    },
    info() {
      const n = node(); if (!n) return { target: null }; const g = prepare(n); ctx.updateWorld(); let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
      const P = g.positions; for (let v = 0; v < P.length; v += 3) { const p = M.xform(n.world, [P[v], P[v + 1], P[v + 2]]); for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], p[c]); mx[c] = Math.max(mx[c], p[c]); } }
      return { target: n.name, points: P.length / 3, faces: g.indices.length / 3, boundsMin: mn.map(v => +v.toFixed(3)), boundsMax: mx.map(v => +v.toFixed(3)), brush: st.brush, sizePx: st.radius, strength: st.strength, symmetry: st.symX, subtract: st.invert };
    },
    subdivide() { const n = node(); if (!n) throw new Error('No sculpt target'); subdivide(n); buildInfo(); return api.info(); },
    smooth(iterations = 1, strength = 0.5) { const n = node(); if (!n) throw new Error('No sculpt target'); smoothAll(n, iterations, strength); return true; },
    undo: () => ctx.sculptUndo(), redo: () => ctx.sculptRedo(),
  };
  ctx.sculpt = api; window.studio.sculpt = api;
  build();
}
