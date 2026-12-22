// Motion 3D — automatic humanoid rigging (own code).
// Fits the 18-bone skeleton (incl. jaw) to any standing character mesh and paints skin weights.
import * as M from './math.js';
import { humanoidBones } from './geo.js';

// geos: [{positions (world space)}]. returns {bones:[name,parent,worldPos], weights per geo}
export function autoRig(geos, opts = {}) {
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const g of geos) for (let k = 0; k < g.positions.length; k += 3) for (let c = 0; c < 3; c++) {
    mn[c] = Math.min(mn[c], g.positions[k + c]); mx[c] = Math.max(mx[c], g.positions[k + c]);
  }
  const H = mx[1] - mn[1], cx = (mn[0] + mx[0]) / 2, cz = (mn[2] + mx[2]) / 2;
  const bones = humanoidBones(H).map(([n, p, w]) => [n, p, [w[0] + cx, w[1] + mn[1], w[2] + cz]]);
  const B = n => bones.find(b => b[0] === n);

  // find where the hands are: farthest point on each side between 40% and 88% of height
  for (const [side, sg] of [['L', 1], ['R', -1]]) {
    let best = null;
    for (const g of geos) for (let k = 0; k < g.positions.length; k += 3) {
      const x = g.positions[k] - cx, y = g.positions[k + 1] - mn[1];
      if (y < 0.4 * H || y > 0.88 * H || x * sg <= 0) continue;
      if (!best || x * sg > best[0] * sg) best = [x, y, g.positions[k + 2] - cz];
    }
    if (!best) continue;
    const sh = B('upperarm.' + side)[2], armX = Math.abs(best[0]) - 0.03 * H;
    const shoulder = [cx + sg * Math.max(0.06 * H, Math.min(0.13 * H, armX * 0.85)), mn[1] + 0.81 * H, cz];
    const handTip = [cx + sg * Math.max(armX, 0.05 * H), mn[1] + best[1], cz + best[2] * 0.3];
    const armDir = M.norm(M.sub(handTip, shoulder)), armLen = M.len(M.sub(handTip, shoulder));
    sh.splice(0, 3, ...shoulder);
    B('forearm.' + side)[2] = M.add(shoulder, M.scl(armDir, armLen * 0.47));
    B('hand.' + side)[2] = M.add(shoulder, M.scl(armDir, armLen * 0.86));
  }

  // segments: each bone runs to its main child (or a short tip)
  const head = B('head')[2];
  const tip = {
    hips: B('spine')[2], spine: B('chest')[2], chest: B('neck')[2], neck: head, head: [head[0], head[1] + 0.13 * H, head[2]],
    jaw: [head[0], head[1] - 0.01 * H, head[2] + 0.06 * H],
  };
  for (const s of ['L', 'R']) {
    tip['upperarm.' + s] = B('forearm.' + s)[2]; tip['forearm.' + s] = B('hand.' + s)[2];
    const h = B('hand.' + s)[2], f = B('forearm.' + s)[2]; tip['hand.' + s] = M.add(h, M.scl(M.norm(M.sub(h, f)), 0.07 * H));
    tip['thigh.' + s] = B('shin.' + s)[2]; tip['shin.' + s] = B('foot.' + s)[2];
    const ft = B('foot.' + s)[2]; tip['foot.' + s] = [ft[0], ft[1] - 0.04 * H, ft[2] + 0.08 * H];
  }
  const segs = bones.map(([n, , w]) => [w, tip[n] || w]);
  const jawI = bones.findIndex(b => b[0] === 'jaw'), headI = bones.findIndex(b => b[0] === 'head');
  const useJaw = opts.jaw !== false;
  const armSet = new Set(bones.map((b, i) => /arm|hand/.test(b[0]) ? i : -1).filter(i => i >= 0));
  const shX = Math.abs(B('upperarm.L')[2][0] - cx), shY = B('upperarm.L')[2][1];

  const distSeg = (p, a, b) => {
    const ab = M.sub(b, a), t = Math.max(0, Math.min(1, M.dot(M.sub(p, a), ab) / (M.dot(ab, ab) || 1)));
    return M.len(M.sub(p, M.add(a, M.scl(ab, t))));
  };
  const weights = geos.map(g => {
    const n = g.positions.length / 3, J = new Float32Array(n * 4), W = new Float32Array(n * 4);
    for (let v = 0; v < n; v++) {
      const p = [g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2]];
      const inner = Math.abs(p[0] - cx) < shX - 0.015 * H && p[1] < shY;
      const d = segs.map(([a, b], i) => i === jawI ? 1e9 : (inner && armSet.has(i)) ? 1e9 : distSeg(p, a, b));
      // jaw: lower front of the head
      if (useJaw) {
        const rel = M.sub(p, head);
        if (rel[1] > -0.02 * H && rel[1] < 0.025 * H && rel[2] > 0.01 * H && Math.abs(rel[0]) < 0.06 * H) { J[v * 4] = jawI; W[v * 4] = 1; continue; }
      }
      let i1 = 0, i2 = 1; if (d[i2] < d[i1]) [i1, i2] = [i2, i1];
      for (let i = 2; i < d.length; i++) { if (d[i] < d[i1]) { i2 = i1; i1 = i; } else if (d[i] < d[i2]) i2 = i; }
      const w1 = 1 / Math.pow(d[i1] + 1e-4, 4), w2 = 1 / Math.pow(d[i2] + 1e-4, 4);
      // keep the head rigid against the shoulders and arms off the body sides
      const s = w1 + (d[i2] < d[i1] * 1.6 ? w2 : 0);
      J[v * 4] = i1; W[v * 4] = w1 / s; J[v * 4 + 1] = i2; W[v * 4 + 1] = d[i2] < d[i1] * 1.6 ? w2 / s : 0;
      if (i1 === headI) { W[v * 4] = 1; W[v * 4 + 1] = 0; }
    }
    return { joints: J, weights: W };
  });
  return { bones, weights, height: H };
}
