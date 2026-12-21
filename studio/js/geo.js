// Motion 3D — geometry builders and the built-in asset library (own code).
import * as M from './math.js';

// ---------- raw primitives: return {p:[], n:[], uv:[], i:[]} ----------
export function box(w = 1, h = 1, d = 1) {
  const p = [], n = [], uv = [], i = [];
  const faces = [[[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]];
  for (const [N, U, V] of faces) {
    const b = p.length / 3;
    for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      p.push((N[0] + U[0] * a + V[0] * c) * w / 2, (N[1] + U[1] * a + V[1] * c) * h / 2, (N[2] + U[2] * a + V[2] * c) * d / 2);
      n.push(...N); uv.push((a + 1) / 2, (1 - c) / 2);
    }
    i.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return { p, n, uv, i };
}
export function sphere(r = 0.5, ws = 32, hs = 18) {
  const p = [], n = [], uv = [], i = [];
  for (let y = 0; y <= hs; y++) {
    const v = y / hs, th = v * Math.PI;
    for (let x = 0; x <= ws; x++) {
      const u = x / ws, ph = u * Math.PI * 2;
      const nx = -Math.cos(ph) * Math.sin(th), ny = Math.cos(th), nz = Math.sin(ph) * Math.sin(th);
      p.push(nx * r, ny * r, nz * r); n.push(nx, ny, nz); uv.push(u, v);
    }
  }
  for (let y = 0; y < hs; y++) for (let x = 0; x < ws; x++) {
    const a = y * (ws + 1) + x, b = a + ws + 1;
    if (y) i.push(a, b, a + 1); if (y < hs - 1) i.push(a + 1, b, b + 1);
  }
  return { p, n, uv, i };
}
export function cylinder(rt = 0.5, rb = 0.5, h = 1, seg = 32, caps = true) {
  const p = [], n = [], uv = [], i = [], slope = (rb - rt) / h;
  for (let y = 0; y <= 1; y++) for (let x = 0; x <= seg; x++) {
    const a = x / seg * Math.PI * 2, r = y ? rt : rb, s = Math.sin(a), c = Math.cos(a);
    p.push(s * r, (y - 0.5) * h, c * r); const l = Math.hypot(1, slope); n.push(s / l, slope / l, c / l); uv.push(x / seg, 1 - y);
  }
  for (let x = 0; x < seg; x++) { const a = x, b = x + seg + 1; i.push(a, a + 1, b, a + 1, b + 1, b); }
  if (caps) for (const top of [0, 1]) {
    const r = top ? rt : rb; if (r <= 0) continue;
    const y = (top - 0.5) * h, c0 = p.length / 3; p.push(0, y, 0); n.push(0, top ? 1 : -1, 0); uv.push(0.5, 0.5);
    for (let x = 0; x <= seg; x++) { const a = x / seg * Math.PI * 2; p.push(Math.sin(a) * r, y, Math.cos(a) * r); n.push(0, top ? 1 : -1, 0); uv.push(0.5 + Math.sin(a) / 2, 0.5 + Math.cos(a) / 2); }
    for (let x = 0; x < seg; x++) top ? i.push(c0, c0 + 1 + x, c0 + 2 + x) : i.push(c0, c0 + 2 + x, c0 + 1 + x);
  }
  return { p, n, uv, i };
}
export const cone = (r = 0.5, h = 1, seg = 32) => cylinder(0, r, h, seg);
export function torus(R = 0.4, r = 0.15, rs = 48, ts = 20) {
  const p = [], n = [], uv = [], i = [];
  for (let a = 0; a <= rs; a++) for (let b = 0; b <= ts; b++) {
    const u = a / rs * Math.PI * 2, v = b / ts * Math.PI * 2, cx = Math.cos(u), sx = Math.sin(u);
    p.push((R + r * Math.cos(v)) * cx, r * Math.sin(v), (R + r * Math.cos(v)) * sx);
    n.push(Math.cos(v) * cx, Math.sin(v), Math.cos(v) * sx); uv.push(a / rs, b / ts);
  }
  for (let a = 0; a < rs; a++) for (let b = 0; b < ts; b++) {
    const x = a * (ts + 1) + b, y = x + ts + 1; i.push(x, y, x + 1, y, y + 1, x + 1);
  }
  return { p, n, uv, i };
}
export function plane(w = 1, d = 1, sx = 1, sz = 1) {
  const p = [], n = [], uv = [], i = [];
  for (let z = 0; z <= sz; z++) for (let x = 0; x <= sx; x++) { p.push((x / sx - 0.5) * w, 0, (z / sz - 0.5) * d); n.push(0, 1, 0); uv.push(x / sx * w / 2, z / sz * d / 2); }
  for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) { const a = z * (sx + 1) + x, b = a + sx + 1; i.push(a, b, a + 1, a + 1, b, b + 1); }
  return { p, n, uv, i };
}
// triangular roof prism along X: width w (x), depth d (z), height h
export function prism(w, h, d) {
  const g = { p: [], n: [], uv: [], i: [] };
  const tri = (a, b, c) => {
    const nn = M.norm(M.cross(M.sub(b, a), M.sub(c, a))), k = g.p.length / 3;
    for (const v of [a, b, c]) { g.p.push(...v); g.n.push(...nn); g.uv.push(v[0], v[1] + v[2]); }
    g.i.push(k, k + 1, k + 2);
  };
  const x = w / 2, z = d / 2;
  const A = [-x, 0, z], B = [x, 0, z], C = [x, 0, -z], D = [-x, 0, -z], E = [-x, h, 0], F = [x, h, 0];
  tri(A, B, F); tri(A, F, E); tri(C, D, E); tri(C, E, F); tri(B, C, F); tri(D, A, E); tri(A, C, B); tri(A, D, C);
  return g;
}

// ---------- Builder: merges parts with colour + bone per vertex ----------
export class Builder {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.j = []; this.i = []; this.skinned = false; }
  add(g, { t = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1], color = '#cccccc', bone = -1, m = null } = {}) {
    const mat = m || M.compose(t, M.qfromEuler(r), s), nm = M.normalMat(mat), base = this.p.length / 3;
    const col = typeof color === 'string' ? M.hexToRgb(color) : color;
    for (let k = 0; k < g.p.length / 3; k++) {
      const v = M.xform(mat, [g.p[k * 3], g.p[k * 3 + 1], g.p[k * 3 + 2]]); this.p.push(...v);
      const nx = g.n[k * 3], ny = g.n[k * 3 + 1], nz = g.n[k * 3 + 2];
      this.n.push(...M.norm([nm[0] * nx + nm[3] * ny + nm[6] * nz, nm[1] * nx + nm[4] * ny + nm[7] * nz, nm[2] * nx + nm[5] * ny + nm[8] * nz]));
      this.uv.push(g.uv[k * 2] || 0, g.uv[k * 2 + 1] || 0); this.c.push(col[0], col[1], col[2], 1);
      this.j.push(Math.max(0, bone));
    }
    if (bone >= 0) this.skinned = true;
    for (const x of g.i) this.i.push(x + base);
    return this;
  }
  // capsule-like limb between points a and b
  limb(a, b, r0, r1, opts) {
    const d = M.sub(b, a), L = M.len(d), mid = M.scl(M.add(a, b), 0.5);
    const y = M.norm(d), ref = Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const x = M.norm(M.cross(ref, y)), z = M.cross(x, y);
    const m = new Float32Array([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, mid[0], mid[1], mid[2], 1]);
    this.add(cylinder(r1, r0, L, 20, false), { ...opts, m });
    this.add(sphere(r0, 20, 12), { ...opts, t: a, r: [0, 0, 0], s: [1, 1, 1], m: null });
    this.add(sphere(r1, 20, 12), { ...opts, t: b, r: [0, 0, 0], s: [1, 1, 1], m: null });
    return this;
  }
  build(name = 'Mesh') {
    const g = { name, positions: new Float32Array(this.p), normals: new Float32Array(this.n), uvs: new Float32Array(this.uv), colors: new Float32Array(this.c), indices: new Uint32Array(this.i) };
    if (this.skinned) {
      const n = this.j.length; g.joints = new Float32Array(n * 4); g.weights = new Float32Array(n * 4);
      for (let k = 0; k < n; k++) { g.joints[k * 4] = this.j[k]; g.weights[k * 4] = 1; }
    }
    return g;
  }
}
export const single = (g, name, color = '#d9d9de') => new Builder().add(g, { color }).build(name);

export function computeNormals(positions, indices) {
  const n = new Float32Array(positions.length);
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k] * 3, b = indices[k + 1] * 3, c = indices[k + 2] * 3;
    const e1 = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
    const e2 = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
    const f = M.cross(e1, e2);
    for (const v of [a, b, c]) { n[v] += f[0]; n[v + 1] += f[1]; n[v + 2] += f[2]; }
  }
  for (let k = 0; k < n.length; k += 3) { const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1; n[k] /= l; n[k + 1] /= l; n[k + 2] /= l; }
  return n;
}

// small deterministic noise for natural variation
function rnd(seed) { let s = seed >>> 0; return () => ((s = Math.imul(s ^ s >>> 15, 2246822507) ^ Math.imul(s ^ s >>> 13, 3266489909), (s ^= s >>> 16) >>> 0) / 4294967296); }
function lumpy(r, seed, amt = 0.18) {
  const g = sphere(r, 28, 16), R = rnd(seed), k = [R() * 9, R() * 9, R() * 9];
  for (let v = 0; v < g.p.length; v += 3) {
    const [x, y, z] = [g.p[v], g.p[v + 1], g.p[v + 2]];
    const f = 1 + amt * (Math.sin(x * 7 + k[0]) * Math.sin(y * 6 + k[1]) * Math.sin(z * 8 + k[2]));
    g.p[v] *= f; g.p[v + 1] *= f; g.p[v + 2] *= f;
  }
  return g;
}

// ---------- built-in asset library ----------
export const ASSETS = {
  Shapes: {
    Cube: () => single(box(1, 1, 1), 'Cube'),
    Sphere: () => single(sphere(0.5), 'Sphere'),
    Cylinder: () => single(cylinder(0.5, 0.5, 1), 'Cylinder'),
    Cone: () => single(cone(0.5, 1), 'Cone'),
    Torus: () => single(torus(), 'Torus'),
    Plane: () => single(plane(2, 2), 'Plane'),
  },
  Buildings: {
    House() {
      const b = new Builder();
      b.add(box(6, 3, 5), { t: [0, 1.5, 0], color: '#e8dcc4' });
      b.add(prism(6.6, 1.8, 5.8), { t: [0, 3, 0], color: '#9c2f22' });
      b.add(box(1.1, 2.1, 0.08), { t: [0, 1.05, 2.52], color: '#5a3720' });
      for (const x of [-1.9, 1.9]) { b.add(box(1.2, 1, 0.06), { t: [x, 1.7, 2.52], color: '#7fb0d0' }); b.add(box(1.4, 0.12, 0.2), { t: [x, 1.15, 2.55], color: '#ffffff' }); }
      for (const z of [-1, 1]) b.add(box(0.06, 1, 1.2), { t: [3.02, 1.7, z], color: '#7fb0d0' });
      b.add(box(2, 0.2, 1), { t: [0, 0.1, 3], color: '#9a9a9a' });
      b.add(box(0.5, 1.2, 0.5), { t: [1.8, 4, -1], color: '#7a5a4a' });
      return b.build('House');
    },
    'Office tower'() {
      const b = new Builder(), W = 8, H = 24, floors = 8;
      b.add(box(W, H, W), { t: [0, H / 2, 0], color: '#c9ccd2' });
      for (let f = 0; f < floors; f++) {
        const y = 2 + f * (H - 2) / floors;
        for (const [r, t] of [[0, [0, y, W / 2 + 0.02]], [180, [0, y, -W / 2 - 0.02]], [90, [W / 2 + 0.02, y, 0]], [-90, [-W / 2 - 0.02, y, 0]]])
          b.add(box(W - 0.6, 1.6, 0.05), { t, r: [0, r, 0], color: '#2c4a63' });
      }
      b.add(box(3, 2.4, 0.06), { t: [0, 1.2, W / 2 + 0.03], color: '#1d2b36' });
      b.add(box(W + 0.4, 0.4, W + 0.4), { t: [0, H + 0.2, 0], color: '#8a8d93' });
      return b.build('Office tower');
    },
    'Bungalow block'() {
      const b = new Builder();
      b.add(box(10, 3.2, 7), { t: [0, 1.6, 0], color: '#f1e7d2' });
      b.add(box(10.6, 0.3, 7.6), { t: [0, 3.35, 0], color: '#6d6d6d' });
      b.add(box(10.2, 0.5, 7.2), { t: [0, 0.25, 0], color: '#bdb3a0' });
      for (const x of [-3.5, -1, 1.5, 4]) b.add(box(1.3, 1.3, 0.06), { t: [x, 1.9, 3.52], color: '#8fb8cf' });
      b.add(box(1.2, 2.2, 0.08), { t: [-2.2, 1.1, 3.52], color: '#3f2a1a' });
      for (const x of [-4.8, 4.8]) b.add(box(0.3, 3.2, 0.3), { t: [x, 1.6, 3.7], color: '#ffffff' });
      return b.build('Bungalow block');
    },
    Wall: () => single(box(4, 2.2, 0.25), 'Wall', '#d8d2c6'),
    Fence() {
      const b = new Builder();
      for (let k = 0; k < 6; k++) b.add(box(0.1, 1.2, 0.1), { t: [-2.5 + k, 0.6, 0], color: '#7b5b3a' });
      for (const y of [0.35, 0.95]) b.add(box(5.2, 0.1, 0.06), { t: [0, y, 0.06], color: '#8d6a45' });
      return b.build('Fence');
    },
    Gate() {
      const b = new Builder();
      for (const x of [-2.4, 2.4]) b.add(box(0.6, 2.8, 0.6), { t: [x, 1.4, 0], color: '#cfc7b8' });
      for (let k = 0; k < 15; k++) b.add(box(0.05, 2.2, 0.05), { t: [-2 + k * 0.285, 1.2, 0], color: '#1b1b1b' });
      for (const y of [0.3, 2.2]) b.add(box(4.2, 0.08, 0.08), { t: [0, y, 0], color: '#1b1b1b' });
      return b.build('Gate');
    },
  },
  Street: {
    Road() {
      const b = new Builder();
      b.add(plane(6, 20), { t: [0, 0.01, 0], color: '#2f2f33' });
      for (let k = 0; k < 7; k++) b.add(box(0.15, 0.01, 1.4), { t: [0, 0.02, -8.5 + k * 2.8], color: '#f2f2f2' });
      for (const x of [-3.3, 3.3]) b.add(box(0.6, 0.18, 20), { t: [x, 0.09, 0], color: '#a8a8a8' });
      return b.build('Road');
    },
    'Street lamp'() {
      const b = new Builder();
      b.add(cylinder(0.07, 0.1, 5), { t: [0, 2.5, 0], color: '#3a3d42' });
      b.add(box(1.2, 0.08, 0.08), { t: [0.55, 5, 0], color: '#3a3d42' });
      b.add(box(0.5, 0.12, 0.3), { t: [1.1, 4.92, 0], color: '#fff3c4' });
      return b.build('Street lamp');
    },
    Car() {
      const b = new Builder(), red = '#b3141a';
      b.add(box(4.2, 0.7, 1.8), { t: [0, 0.65, 0], color: red });
      b.add(box(2.3, 0.6, 1.6), { t: [-0.2, 1.3, 0], color: red });
      b.add(box(2.1, 0.5, 1.62), { t: [-0.2, 1.3, 0], color: '#1f2a33' });
      for (const x of [-1.35, 1.35]) for (const z of [-0.85, 0.85]) b.add(cylinder(0.36, 0.36, 0.28), { t: [x, 0.36, z], r: [90, 0, 0], color: '#151515' });
      for (const z of [-0.6, 0.6]) b.add(box(0.05, 0.15, 0.3), { t: [2.11, 0.75, z], color: '#fffbe0' });
      return b.build('Car');
    },
    Bench() {
      const b = new Builder();
      for (let k = 0; k < 3; k++) b.add(box(1.8, 0.06, 0.14), { t: [0, 0.45, -0.17 + k * 0.17], color: '#8a6040' });
      for (let k = 0; k < 2; k++) b.add(box(1.8, 0.14, 0.05), { t: [0, 0.7 + k * 0.18, -0.25], r: [-8, 0, 0], color: '#8a6040' });
      for (const x of [-0.8, 0.8]) b.add(box(0.06, 0.45, 0.45), { t: [x, 0.22, 0], color: '#2c2c2c' });
      return b.build('Bench');
    },
  },
  Nature: {
    Tree() {
      const b = new Builder();
      b.add(cylinder(0.14, 0.22, 2.6), { t: [0, 1.3, 0], color: '#5b3b24' });
      const R = rnd(7);
      for (let k = 0; k < 5; k++) b.add(lumpy(0.9 + R() * 0.4, k + 3), { t: [(R() - 0.5) * 1.2, 2.8 + R() * 1.1, (R() - 0.5) * 1.2], color: ['#2f6b2a', '#3b7d33', '#2a5f27'][k % 3] });
      return b.build('Tree');
    },
    'Palm tree'() {
      const b = new Builder();
      for (let k = 0; k < 8; k++) b.add(cylinder(0.14, 0.17, 0.6), { t: [k * 0.05, 0.3 + k * 0.58, 0], r: [0, 0, -k * 1.2], color: k % 2 ? '#7a5a3a' : '#6b4e33' });
      for (let k = 0; k < 7; k++) b.add(box(2.4, 0.04, 0.45), { t: [0.4 + Math.cos(k / 7 * 6.28) * 1.1, 4.7, Math.sin(k / 7 * 6.28) * 1.1], r: [0, -k / 7 * 360, -22], color: '#3f8a2f' });
      return b.build('Palm tree');
    },
    Rock: () => single(lumpy(0.8, 11, 0.25), 'Rock', '#7d7a74'),
    Bush() { const b = new Builder(); for (let k = 0; k < 4; k++) b.add(lumpy(0.45, k + 20), { t: [(k % 2 - 0.5) * 0.6, 0.4, (k > 1 ? 0.3 : -0.3)], color: '#356e2b' }); return b.build('Bush'); },
    'Grass ground': () => single(plane(40, 40), 'Grass ground', '#4f7d38'),
  },
  Furniture: {
    Table() {
      const b = new Builder();
      b.add(box(1.6, 0.06, 0.9), { t: [0, 0.75, 0], color: '#8b5a2b' });
      for (const x of [-0.72, 0.72]) for (const z of [-0.38, 0.38]) b.add(box(0.06, 0.72, 0.06), { t: [x, 0.36, z], color: '#6b4422' });
      return b.build('Table');
    },
    Chair() {
      const b = new Builder();
      b.add(box(0.48, 0.05, 0.48), { t: [0, 0.46, 0], color: '#8b5a2b' });
      b.add(box(0.48, 0.5, 0.04), { t: [0, 0.73, -0.22], color: '#8b5a2b' });
      for (const x of [-0.21, 0.21]) for (const z of [-0.21, 0.21]) b.add(box(0.04, 0.46, 0.04), { t: [x, 0.23, z], color: '#5e3c1d' });
      return b.build('Chair');
    },
    Bed() {
      const b = new Builder();
      b.add(box(1.6, 0.35, 2.1), { t: [0, 0.25, 0], color: '#5e3c1d' });
      b.add(box(1.5, 0.22, 2), { t: [0, 0.5, 0], color: '#f2f2f2' });
      b.add(box(1.6, 1, 0.08), { t: [0, 0.6, -1.05], color: '#5e3c1d' });
      b.add(box(0.6, 0.14, 0.38), { t: [-0.38, 0.68, -0.75], color: '#ffffff' });
      b.add(box(0.6, 0.14, 0.38), { t: [0.38, 0.68, -0.75], color: '#ffffff' });
      b.add(box(1.52, 0.06, 1.2), { t: [0, 0.63, 0.35], color: '#b3141a' });
      return b.build('Bed');
    },
    Sofa() {
      const b = new Builder(), c = '#3b3f47';
      b.add(box(2, 0.45, 0.9), { t: [0, 0.3, 0], color: c });
      b.add(box(2, 0.6, 0.2), { t: [0, 0.75, -0.35], color: c });
      for (const x of [-0.95, 0.95]) b.add(box(0.2, 0.6, 0.9), { t: [x, 0.5, 0], color: c });
      return b.build('Sofa');
    },
    Pulpit() {
      const b = new Builder();
      b.add(box(0.9, 1.1, 0.6), { t: [0, 0.55, 0], color: '#5b351c' });
      b.add(box(1, 0.06, 0.6), { t: [0, 1.15, 0.05], r: [-15, 0, 0], color: '#6d4224' });
      b.add(box(0.5, 0.4, 0.02), { t: [0, 0.6, 0.31], color: '#b3141a' });
      return b.build('Pulpit');
    },
  },
};

// ---------- rigged humanoid (bones + skinned mesh, includes jaw for lip sync) ----------
// bones: [name, parentIndex, worldRestPosition]
export function humanoidBones(H = 1.75) {
  const k = H / 1.75;
  const B = [
    ['hips', -1, [0, 0.98, 0]], ['spine', 0, [0, 1.12, 0]], ['chest', 1, [0, 1.3, 0]], ['neck', 2, [0, 1.5, 0]],
    ['head', 3, [0, 1.6, 0]], ['jaw', 4, [0, 1.63, 0.02]],
    ['upperarm.L', 2, [0.19, 1.44, 0]], ['forearm.L', 6, [0.46, 1.44, 0]], ['hand.L', 7, [0.71, 1.44, 0]],
    ['upperarm.R', 2, [-0.19, 1.44, 0]], ['forearm.R', 9, [-0.46, 1.44, 0]], ['hand.R', 10, [-0.71, 1.44, 0]],
    ['thigh.L', 0, [0.1, 0.94, 0]], ['shin.L', 12, [0.1, 0.52, 0]], ['foot.L', 13, [0.1, 0.09, 0]],
    ['thigh.R', 0, [-0.1, 0.94, 0]], ['shin.R', 15, [-0.1, 0.52, 0]], ['foot.R', 16, [-0.1, 0.09, 0]],
  ];
  return B.map(([n, p, w]) => [n, p, M.scl(w, k)]);
}
export function humanoidMesh(opts = {}) {
  const skin = opts.skin || '#7a4b2e', shirt = opts.shirt || '#b3141a', trousers = opts.trousers || '#1d1d22', shoe = opts.shoe || '#111111', hair = opts.hair || '#121212';
  const bones = humanoidBones(), P = n => bones.find(b => b[0] === n)[2], I = n => bones.findIndex(b => b[0] === n);
  const b = new Builder();
  b.add(sphere(0.15, 28, 16), { t: [0, 1.0, 0], s: [1, 0.75, 0.75], color: trousers, bone: I('hips') });
  b.add(sphere(0.16, 28, 16), { t: [0, 1.16, 0], s: [1, 0.95, 0.72], color: shirt, bone: I('spine') });
  b.add(sphere(0.19, 28, 16), { t: [0, 1.34, 0], s: [1.05, 0.95, 0.68], color: shirt, bone: I('chest') });
  b.limb([0, 1.47, 0], [0, 1.58, 0], 0.055, 0.05, { color: skin, bone: I('neck') });
  b.add(sphere(0.105, 32, 20), { t: [0, 1.7, 0.0], s: [0.92, 1.12, 1.0], color: skin, bone: I('head') });
  b.add(sphere(0.108, 32, 20), { t: [0, 1.735, -0.008], s: [0.95, 0.8, 1.02], color: hair, bone: I('head') });
  for (const x of [-0.035, 0.035]) {
    b.add(sphere(0.017, 16, 10), { t: [x, 1.715, 0.088], color: '#f4f4f4', bone: I('head') });
    b.add(sphere(0.009, 12, 8), { t: [x, 1.715, 0.102], color: '#1a0f08', bone: I('head') });
    b.add(box(0.03, 0.006, 0.01), { t: [x, 1.742, 0.094], color: hair, bone: I('head') });
  }
  b.add(sphere(0.016, 14, 10), { t: [0, 1.69, 0.103], s: [1, 1, 1.3], color: skin, bone: I('head') });
  for (const x of [-0.1, 0.1]) b.add(sphere(0.022, 12, 8), { t: [x, 1.7, 0], s: [0.5, 1, 0.8], color: skin, bone: I('head') });
  // jaw + mouth (moves with the jaw bone for lip sync)
  b.add(sphere(0.07, 24, 14), { t: [0, 1.625, 0.035], s: [1.05, 0.6, 0.95], color: skin, bone: I('jaw') });
  b.add(box(0.045, 0.008, 0.012), { t: [0, 1.648, 0.098], color: '#5a2a22', bone: I('jaw') });
  b.add(box(0.04, 0.012, 0.01), { t: [0, 1.655, 0.094], color: '#2a0c0c', bone: I('head') });
  for (const s of ['L', 'R']) {
    const sg = s === 'L' ? 1 : -1;
    b.limb(P('upperarm.' + s), P('forearm.' + s), 0.055, 0.045, { color: shirt, bone: I('upperarm.' + s) });
    b.limb(P('forearm.' + s), P('hand.' + s), 0.043, 0.035, { color: skin, bone: I('forearm.' + s) });
    b.add(box(0.09, 0.025, 0.08), { t: M.add(P('hand.' + s), [sg * 0.055, 0, 0]), color: skin, bone: I('hand.' + s) });
    for (let f = 0; f < 4; f++) b.limb(M.add(P('hand.' + s), [sg * 0.1, 0, -0.03 + f * 0.02]), M.add(P('hand.' + s), [sg * 0.16, -0.005, -0.03 + f * 0.02]), 0.008, 0.007, { color: skin, bone: I('hand.' + s) });
    b.limb(M.add(P('hand.' + s), [sg * 0.04, 0, 0.04]), M.add(P('hand.' + s), [sg * 0.08, -0.01, 0.075]), 0.01, 0.009, { color: skin, bone: I('hand.' + s) });
    b.limb(P('thigh.' + s), P('shin.' + s), 0.075, 0.06, { color: trousers, bone: I('thigh.' + s) });
    b.limb(P('shin.' + s), P('foot.' + s), 0.058, 0.045, { color: trousers, bone: I('shin.' + s) });
    b.add(box(0.1, 0.08, 0.25), { t: M.add(P('foot.' + s), [0, -0.045, 0.06]), color: shoe, bone: I('foot.' + s) });
  }
  return { geo: b.build('Character body'), bones };
}
