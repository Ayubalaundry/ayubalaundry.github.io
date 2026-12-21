// Motion 3D — character sheet / image to 3D (own code).
// 1) finds every view on the sheet, 2) uses the FRONT view for shape + face texture,
// the SIDE view for body thickness per height, the BACK view for the back texture.

function getPixels(img, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}
const W_ = img => img.naturalWidth || img.width, H_ = img => img.naturalHeight || img.height;

function borderPalette(px, w, h) {
  const idx = [];
  for (let x = 0; x < w; x++) idx.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) idx.push(y * w, y * w + w - 1);
  const pal = [];
  for (let k = 0; k < 48; k++) { const i = idx[Math.floor(k / 48 * idx.length)]; pal.push([px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]); }
  return pal;
}

// foreground mask (1 = character) by flooding background inwards from the borders
export function foreground(px, w, h, pal, cut = 0.16) {
  const n = w * h, mask = new Uint8Array(n).fill(1);
  let transparent = 0; for (let i = 0; i < n; i++) if (px[i * 4 + 3] < 200) transparent++;
  if (transparent > n * 0.01) { for (let i = 0; i < n; i++) mask[i] = px[i * 4 + 3] >= 128 ? 1 : 0; return mask; }
  const T = (cut * 441) ** 2;
  const near = i => { const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2]; for (const p of pal) if ((r - p[0]) ** 2 + (g - p[1]) ** 2 + (b - p[2]) ** 2 < T) return true; return false; };
  const bg = new Uint8Array(n), q = [];
  const seed = i => { if (!bg[i] && near(i)) { bg[i] = 1; q.push(i); } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (q.length) {
    const i = q.pop(), x = i % w, y = (i - x) / w;
    if (x > 0) seed(i - 1); if (x < w - 1) seed(i + 1); if (y > 0) seed(i - w); if (y < h - 1) seed(i + w);
  }
  for (let i = 0; i < n; i++) mask[i] = bg[i] ? 0 : 1;
  // close tiny holes / specks
  const out = mask.slice();
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; let s = 0; for (const d of [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1]) s += mask[i + d];
    if (!mask[i] && s >= 6) out[i] = 1; if (mask[i] && s <= 1) out[i] = 0;
  }
  return out;
}

// find the separate views on a sheet; returns boxes in source-image pixels
export function detectViews(img, cut = 0.16) {
  const sw = W_(img), sh = H_(img), k = Math.min(1, 520 / Math.max(sw, sh));
  const w = Math.round(sw * k), h = Math.round(sh * k), px = getPixels(img, w, h);
  const pal = borderPalette(px, w, h), mask = foreground(px, w, h, pal, cut);
  const lab = new Int32Array(w * h).fill(-1), comps = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || lab[i] >= 0) continue;
    const c = { x0: 1e9, y0: 1e9, x1: -1, y1: -1, area: 0 }, st = [i]; lab[i] = comps.length;
    while (st.length) {
      const j = st.pop(), x = j % w, y = (j - x) / w; c.area++;
      c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x); c.y0 = Math.min(c.y0, y); c.y1 = Math.max(c.y1, y);
      for (const d of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1])
        if (d >= 0 && mask[d] && lab[d] < 0) { lab[d] = comps.length; st.push(d); }
    }
    comps.push(c);
  }
  const big = Math.max(1, ...comps.map(c => c.area));
  let boxes = comps.filter(c => c.area > big * 0.004);
  // merge pieces that share a column (same figure)
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
      const A = boxes[a], B = boxes[b], ov = Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0);
      if (ov > 0.3 * Math.min(A.x1 - A.x0, B.x1 - B.x0)) {
        boxes[a] = { x0: Math.min(A.x0, B.x0), y0: Math.min(A.y0, B.y0), x1: Math.max(A.x1, B.x1), y1: Math.max(A.y1, B.y1), area: A.area + B.area };
        boxes.splice(b, 1); merged = true; break outer;
      }
    }
  }
  const tallest = Math.max(1, ...boxes.map(b => b.y1 - b.y0));
  // attach separate pieces (arms, hands, hair, props held away from the body) to the nearest full figure
  const figs = boxes.filter(b => b.y1 - b.y0 > tallest * 0.45), bits = boxes.filter(b => b.y1 - b.y0 <= tallest * 0.45);
  for (const p of bits) {
    let best = null, bd = 1e9;
    for (const f of figs) {
      const gap = Math.max(0, f.x0 - p.x1, p.x0 - f.x1), vov = Math.min(f.y1, p.y1) - Math.max(f.y0, p.y0);
      if (vov > 0.5 * (p.y1 - p.y0) && gap < tallest * 0.1 && gap < bd) { bd = gap; best = f; }
    }
    if (best) { best.x0 = Math.min(best.x0, p.x0); best.x1 = Math.max(best.x1, p.x1); best.y0 = Math.min(best.y0, p.y0); best.y1 = Math.max(best.y1, p.y1); }
  }
  boxes = figs.sort((a, b) => a.x0 - b.x0);
  return { boxes: boxes.map(b => ({ x: b.x0 / k, y: b.y0 / k, w: (b.x1 - b.x0 + 1) / k, h: (b.y1 - b.y0 + 1) / k })), palette: pal };
}

function crop(img, b, outH) {
  const pad = 0.015 * b.h, x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad);
  const w = Math.min(W_(img) - x, b.w + 2 * pad), h = Math.min(H_(img) - y, b.h + 2 * pad);
  const oh = outH, ow = Math.max(4, Math.round(oh * w / h));
  const c = document.createElement('canvas'); c.width = ow; c.height = oh;
  c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, ow, oh);
  return c;
}
function maskOf(canvas, pal, cut) {
  const px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
  return { px, m: foreground(px, canvas.width, canvas.height, pal, cut) };
}
function rowsOf(m, w, h) {
  const rows = [];
  for (let y = 0; y < h; y++) {
    const segs = []; let a = -1;
    for (let x = 0; x <= w; x++) { const on = x < w && m[y * w + x]; if (on && a < 0) a = x; if (!on && a >= 0) { segs.push([a, x - 1]); a = -1; } }
    rows.push(segs);
  }
  return rows;
}
function smooth1(a, r) { const o = a.slice(); for (let i = 0; i < a.length; i++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const v = a[i + k]; if (v !== undefined && !isNaN(v)) { s += v; n++; } } o[i] = n ? s / n : a[i]; } return o; }

// roles: {front: box, side?: box, back?: box}; opts: {height (m), sideFacesRight, cut, rows}
export function buildCharacter(img, roles, palette, opts = {}) {
  const R = opts.rows || 200, cut = opts.cut ?? 0.16, Hm = opts.height || 1.75, dir = opts.sideFacesRight === false ? -1 : 1;
  const fc = crop(img, roles.front, R), W = fc.width, F = maskOf(fc, palette, cut), fm = F.m;
  // trim empty rows so feet sit on 0 and head at top
  let top = 0, bot = R - 1;
  while (top < R && !fm.subarray(top * W, top * W + W).some(v => v)) top++;
  while (bot > top && !fm.subarray(bot * W, bot * W + W).some(v => v)) bot--;
  const rowsF = rowsOf(fm, W, R), charRows = Math.max(1, bot - top + 1), unit = Hm / charRows;

  // thickness + centre offset per row from the side view
  const T = new Array(R).fill(NaN), ZC = new Array(R).fill(0);
  if (roles.side) {
    const sc = crop(img, roles.side, R), Sm = maskOf(sc, palette, cut).m, sw = sc.width;
    let st = 0, sb = R - 1;
    while (st < R && !Sm.subarray(st * sw, st * sw + sw).some(v => v)) st++;
    while (sb > st && !Sm.subarray(sb * sw, sb * sw + sw).some(v => v)) sb--;
    const sRows = rowsOf(Sm, sw, R); let mids = 0, cnt = 0;
    const ext = [];
    for (let y = 0; y < R; y++) {
      // map front row y onto the side view's own top/bottom so both line up
      const sy = Math.round(st + (y - top) / charRows * (sb - st + 1));
      const segs = sRows[Math.min(R - 1, Math.max(0, sy))] || [];
      if (y < top || y > bot || !segs.length) { ext.push(null); continue; }
      const a = segs[0][0], b = segs[segs.length - 1][1]; ext.push([a, b]); mids += (a + b) / 2; cnt++;
    }
    const mid = cnt ? mids / cnt : sw / 2, scaleS = charRows / (sb - st + 1);
    for (let y = 0; y < R; y++) if (ext[y]) { T[y] = (ext[y][1] - ext[y][0] + 1) * scaleS; ZC[y] = ((ext[y][0] + ext[y][1]) / 2 - mid) * scaleS * dir; }
  }
  for (let y = 0; y < R; y++) if (isNaN(T[y])) { const s = rowsF[y]; T[y] = s.length ? (s[s.length - 1][1] - s[0][0] + 1) * 0.55 : 0; }
  const Ts = smooth1(T, 2), Zs = smooth1(ZC, 3);

  // per-pixel front and back depth
  const zf = new Float32Array(W * R), zb = new Float32Array(W * R);
  for (let y = 0; y < R; y++) for (const [a, b] of rowsF[y]) {
    const half = (b - a + 1) / 2, c = (a + b) / 2, th = Math.min(Ts[y], (b - a + 1) * 1.05);
    for (let x = a; x <= b; x++) {
      const u = (x - c) / half, prof = Math.sqrt(Math.max(0, 1 - u * u));
      zf[y * W + x] = Zs[y] + th / 2 * Math.pow(prof, 0.85); zb[y * W + x] = Zs[y] - th / 2 * Math.pow(prof, 0.85);
    }
  }
  // vertical smoothing inside the silhouette, edges pinned to the centre line (closed shell)
  for (let pass = 0; pass < 2; pass++) for (const z of [zf, zb]) {
    const o = z.slice();
    for (let y = 1; y < R - 1; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (!fm[i]) continue; let s = z[i] * 2, n = 2;
      for (const d of [-W, W]) if (fm[i + d]) { s += z[i + d]; n++; }
      o[i] = s / n;
    }
    z.set(o);
  }
  for (let y = 0; y < R; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!fm[i]) continue;
    const edge = x === 0 || x === W - 1 || y === 0 || y === R - 1 || !fm[i - 1] || !fm[i + 1] || !fm[i - W] || !fm[i + W];
    if (edge) zf[i] = zb[i] = Zs[y];
  }

  // back texture or blurred colour
  let bc = null;
  if (roles.back) {
    const raw = crop(img, roles.back, Math.min(1024, Math.round(roles.back.h)));
    bc = document.createElement('canvas'); bc.width = raw.width; bc.height = raw.height;
    const g = bc.getContext('2d'); g.translate(raw.width, 0); g.scale(-1, 1); g.drawImage(raw, 0, 0);
  }
  const hiFront = crop(img, roles.front, Math.min(1024, Math.max(R, Math.round(roles.front.h))));
  const blurC = document.createElement('canvas'); blurC.width = W; blurC.height = R;
  { const tiny = document.createElement('canvas'); tiny.width = Math.max(2, Math.round(W / 10)); tiny.height = Math.max(2, Math.round(R / 10));
    const tg = tiny.getContext('2d'); tg.imageSmoothingQuality = 'high'; tg.drawImage(fc, 0, 0, tiny.width, tiny.height);
    const g = blurC.getContext('2d'); g.imageSmoothingEnabled = true; g.drawImage(tiny, 0, 0, W, R); }
  const blurPx = blurC.getContext('2d').getImageData(0, 0, W, R).data;

  const mk = (back) => {
    const pos = [], uv = [], col = [], idx = [], vid = new Int32Array(W * R).fill(-1);
    for (let y = 0; y < R; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (!fm[i]) continue;
      vid[i] = pos.length / 3;
      pos.push((x - W / 2) * unit, (bot - y + 0.5) * unit, (back ? zb[i] : zf[i]) * unit);
      uv.push((x + 0.5) / W, (y + 0.5) / R);
      if (back && !bc) col.push(blurPx[i * 4] / 255 * 0.92, blurPx[i * 4 + 1] / 255 * 0.92, blurPx[i * 4 + 2] / 255 * 0.92, 1); else col.push(1, 1, 1, 1);
    }
    for (let y = 0; y < R - 1; y++) for (let x = 0; x < W - 1; x++) {
      const a = vid[y * W + x], b = vid[(y + 1) * W + x], c = vid[(y + 1) * W + x + 1], d = vid[y * W + x + 1];
      if (a >= 0 && b >= 0 && c >= 0) back ? idx.push(a, c, b) : idx.push(a, b, c);
      if (a >= 0 && c >= 0 && d >= 0) back ? idx.push(a, d, c) : idx.push(a, c, d);
    }
    return { name: back ? 'Back' : 'Front', positions: new Float32Array(pos), uvs: new Float32Array(uv), colors: new Float32Array(col), indices: new Uint32Array(idx) };
  };
  return { front: mk(false), back: mk(true), frontTex: hiFront, backTex: bc };
}

// quick preview canvas with numbered boxes
export function previewSheet(img, boxes, maxW = 640) {
  const k = Math.min(1, maxW / W_(img)), c = document.createElement('canvas');
  c.width = Math.round(W_(img) * k); c.height = Math.round(H_(img) * k);
  const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
  g.lineWidth = 3; g.font = `bold ${Math.max(14, c.width / 30)}px sans-serif`;
  boxes.forEach((b, i) => {
    g.strokeStyle = '#ff2a1f'; g.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k);
    g.fillStyle = '#ff2a1f'; g.fillRect(b.x * k, b.y * k, 30, 30); g.fillStyle = '#fff'; g.fillText(String(i + 1), b.x * k + 8, b.y * k + 23);
  });
  return c;
}
