// Motion 3D Studio v2 — application (own code, no outside libraries).
import * as M from './engine/math.js';
import { Renderer } from './engine/gl.js';
import * as G from './engine/geo.js';
import { loadGLTF, loadOBJ } from './engine/loaders.js';
import * as I3 from './engine/img3d.js';
import { autoRig } from './engine/rig.js';
import * as A from './engine/anim.js';
import * as Z from './engine/gizmo.js';
import * as Timeline from './timeline.js';
import * as Viewport from './viewport.js';
import * as Camera from './camera.js';
import * as Sculpt from './sculpt.js';
import * as Modeling from './modeling.js';
import * as Animation from './animation.js';
import * as Sheet from './character-sheet.js';
import * as AI from './ai-assistant.js';
import * as Script from './script-editor.js';
import * as Project from './project-manager.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const canvas = $('c');
let R;
try { R = new Renderer(canvas); } catch (e) { document.body.innerHTML = '<p style="padding:24px;font:16px system-ui;color:#fff">Motion 3D needs WebGL2. Please open it in an up-to-date Chrome, Safari or Edge.</p>'; throw e; }

// ================= state =================
const DEFAULT_ENV = { background: '#16171c', sky: '#c9d6ea', ground: '#5a5650', sunColor: '#fff4e0', sunPower: 2.6, sunAngle: 35, sunHeight: 50, ambient: 0.55, shadows: true, grid: true, fov: 40 };
const S = {
  nodes: new Map(), geos: new Map(), texs: new Map(), nextId: 1, nextGeo: 1, nextTex: 1,
  clips: [], clip: 0, time: 0, playing: false, sel: null, tool: 'move', pose: false, camView: false, autoKey: true,
  env: { ...DEFAULT_ENV }, audio: null, cam: { target: [0, 1, 0], dist: 7, yaw: 0.5, pitch: 0.22 }, camNode: null, selKey: null,
  opts: { speed: 1, steps: 4, seconds: 4 }, fps: 24, playStart: 0, mode: 'object', shading: 'lit', projName: 'My Project', ws: 'layout',
};
const ctx = { S }; // shared access for every module (and for Claude's tools)
const newClip = (name = 'Main animation', dur = 6) => ({ name, tracks: [], dur });
S.clips.push(newClip());
const defMat = () => ({ color: '#d9d9de', alpha: 1, rough: 0.6, metal: 0, tex: null });
const node = id => S.nodes.get(id);
const roots = () => [...S.nodes.values()].filter(n => n.parent == null);
function descendants(n, out = []) { for (const c of n.children) { const k = node(c); if (k) { out.push(k); descendants(k, out); } } return out; }
function charRoot(n) { let k = n; while (k) { if (k.rig) return k; k = k.parent != null ? node(k.parent) : null; } return null; }
function topOf(n) { let k = n; while (k.parent != null && node(k.parent)) k = node(k.parent); return k; }
function regGeo(g) { const id = 'g' + S.nextGeo++; S.geos.set(id, g); return id; }
function regTex(img) {
  const lim = Math.min(2048, R.maxTex), k = Math.min(1, lim / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const id = 't' + S.nextTex++; S.texs.set(id, { src: c.toDataURL('image/png'), img: c, gl: R.makeTexture(c) }); return id;
}
function addNode(o) {
  const n = { id: o.id ?? S.nextId++, name: o.name || 'Object', kind: o.kind || 'mesh', parent: o.parent ?? null, children: [],
    t: o.t ? [...o.t] : [0, 0, 0], q: o.q ? [...o.q] : [0, 0, 0, 1], s: o.s ? [...o.s] : [1, 1, 1],
    geo: o.geo ?? null, mat: o.mat ? { ...defMat(), ...o.mat } : defMat(), skin: o.skin || null, visible: o.visible ?? true, rig: o.rig || null, rest: o.rest || null };
  S.nextId = Math.max(S.nextId, n.id + 1); S.nodes.set(n.id, n);
  if (n.parent != null) node(n.parent)?.children.push(n.id);
  return n;
}
function uniqueName(base) { const names = new Set([...S.nodes.values()].map(n => n.name)); if (!names.has(base)) return base; let i = 2; while (names.has(base + ' ' + i)) i++; return base + ' ' + i; }
const isBone = n => n && n.kind === 'bone';
const camNode = () => node(S.camNode);

// ================= undo =================
const undoStack = [], redoStack = [], BIG = [];
const ref = o => { let i = BIG.indexOf(o); if (i < 0) { BIG.push(o); i = BIG.length - 1; } return { $ref: i }; };
const deref = o => o && o.$ref !== undefined ? BIG[o.$ref] : o;
function snapshot(full = false) {
  return JSON.stringify({ nodes: [...S.nodes.values()].map(n => ({ ...n, world: undefined, extra: undefined, skin: n.skin ? { joints: n.skin.joints, ibm: full ? Array.from(n.skin.ibm) : ref(n.skin.ibm) } : null })),
    clips: S.clips.map(c => ({ ...c, tracks: c.tracks.map(t => t.imported && !full ? ref(t) : t) })), sel: S.sel, nextId: S.nextId, camNode: S.camNode });
}
function restore(js) {
  const o = JSON.parse(js); S.nodes.clear();
  for (const n of o.nodes) { const ib = deref(n.skin?.ibm); S.nodes.set(n.id, { ...n, skin: n.skin ? { joints: n.skin.joints, ibm: ib instanceof Float32Array ? ib : Float32Array.from(ib) } : null }); }
  S.clips = o.clips.map(c => ({ ...c, tracks: c.tracks.map(deref) })); S.clip = Math.min(S.clip, S.clips.length - 1);
  S.sel = S.nodes.has(o.sel) ? o.sel : null; S.nextId = o.nextId; S.camNode = o.camNode; S.selKey = null; ensureCamera(); evalClip(); refreshAll();
}
function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 60) undoStack.shift(); redoStack.length = 0; dirty(); }
$('bUndo').onclick = () => { if (S.mode === 'sculpt' && ctx.sculptUndo?.()) return; if (!undoStack.length) return toast('Nothing to undo'); redoStack.push(snapshot()); restore(undoStack.pop()); toast('Undone'); };
$('bRedo').onclick = () => { if (S.mode === 'sculpt' && ctx.sculptRedo?.()) return; if (!redoStack.length) return toast('Nothing to redo'); undoStack.push(snapshot()); restore(redoStack.pop()); toast('Redone'); };

// ================= world =================
function updateWorld() {
  const rec = (n, pm) => { n.world = M.mul(pm, M.compose(n.t, n.extra ? M.qmul(n.q, n.extra) : n.q, n.s)); for (const c of n.children) { const k = node(c); if (k) rec(k, n.world); } };
  for (const r of roots()) rec(r, M.ident());
}
const wpos = n => [n.world[12], n.world[13], n.world[14]];
const wquat = n => n ? M.decompose(n.world).q : [0, 0, 0, 1];
const qinv = q => [-q[0], -q[1], -q[2], q[3]];
function visibleChain(n) { let k = n; while (k) { if (!k.visible) return false; k = k.parent != null ? node(k.parent) : null; } return true; }
// rotate a node about a WORLD axis, keeping its parent
function rotateWorld(n, axis, ang) {
  const pq = n.parent != null ? wquat(node(n.parent)) : [0, 0, 0, 1];
  n.q = M.qnorm(M.qmul(M.qmul(qinv(pq), M.qaxis(M.norm(axis), ang)), M.qmul(pq, n.q)));
}

// ================= camera =================
function ensureCamera() {
  if (S.camNode != null && node(S.camNode)) return;
  const c = addNode({ name: 'Camera', kind: 'camera' }); S.camNode = c.id; camFromFree();
}
function freeEye() { const c = S.cam, cp = Math.cos(c.pitch); return [c.target[0] + c.dist * cp * Math.sin(c.yaw), c.target[1] + c.dist * Math.sin(c.pitch), c.target[2] + c.dist * cp * Math.cos(c.yaw)]; }
function camFromFree() { const c = camNode(); if (!c) return; const e = freeEye(); c.t = e; c.q = M.decompose(M.invert(M.lookAt(e, S.cam.target))).q; }
function freeFromCam() {
  const c = camNode(); if (!c) return; updateWorld(); const e = wpos(c), q = wquat(c), f = M.xformDir(M.compose([0, 0, 0], q, [1, 1, 1]), [0, 0, -1]);
  const d = Math.max(2, S.cam.dist); S.cam.target = M.add(e, M.scl(f, d)); S.cam.dist = d;
  S.cam.yaw = Math.atan2(-f[0], -f[2]); S.cam.pitch = Math.asin(Math.max(-1, Math.min(1, -f[1])));
}
let aspectOverride = null;
const lensFov = c => 2 * Math.atan(12 / (c.lens || 35));  // 35mm full-frame sensor (24 mm tall)
function viewingCamera() { return (S.camView || recording) && camNode(); }
function matrices() {
  const w = canvas.width, h = canvas.height, proj = M.perspective(S.env.fov * M.DEG, aspectOverride || w / h, 0.05, 2000);
  if (viewingCamera()) { const c = camNode(); if (!c.world) updateWorld(); const m = M.compose(wpos(c), wquat(c), [1, 1, 1]); let fv = lensFov(c); if (!recording && ctx.camFrame) { const r = rect(), k = ctx.camFrame(r.width, r.height).k; fv = 2 * Math.atan(Math.tan(fv / 2) / k); } return { view: M.invert(m), proj: M.perspective(fv, aspectOverride || w / h, 0.05, 2000), cam: wpos(c) }; }
  const eye = freeEye(); return { view: M.lookAt(eye, S.cam.target), proj, cam: eye };
}

// ================= draw list =================
const markerGeo = G.single(G.sphere(1, 16, 10), 'marker', '#ffffff');
const camGeo = new G.Builder().add(G.box(0.36, 0.26, 0.42), { t: [0, 0, 0.12], color: '#2b2b33' }).add(G.cylinder(0.12, 0.08, 0.22, 20), { t: [0, 0, -0.18], r: [90, 0, 0], color: '#ff3a2b' }).add(G.cylinder(0.11, 0.11, 0.05, 20), { t: [0, 0.2, 0.05], r: [0, 0, 90], color: '#3a3a44' }).build('camera');
let pulse = 0, activeHandle = 0;
const isEffector = b => /hand|foot|wrist|ankle|toe/i.test(b.name) && b.parent != null && node(b.parent)?.kind === 'bone' && node(node(b.parent).parent)?.kind === 'bone';
function gizmoMode(n) { if (!n || S.mode === 'sculpt') return null; if (isBone(n)) return 'rotate'; if (S.tool === 'select') return null; if (n.kind === 'camera' && S.tool === 'scale') return 'move'; return S.tool; }
function buildDraw(forRender = false) {
  updateWorld();
  const items = [], overlay = [], sel = node(S.sel), selSet = new Set();
  if (sel) { selSet.add(sel.id); for (const d of descendants(sel)) selSet.add(d.id); }
  const glow = 0.16 + 0.07 * Math.sin(pulse);
  for (const n of S.nodes.values()) {
    if (n.kind === 'camera') {
      if (!forRender && !viewingCamera() && M.len(M.sub(freeEye(), wpos(n))) > 0.8) items.push({ id: n.id, geo: camGeo, model: M.compose(wpos(n), wquat(n), [1, 1, 1]), color: [1, 1, 1, 1], rough: 0.5, metal: 0.2, cast: false, emit: selSet.has(n.id) ? [glow, glow * 0.3, 0] : null });
      continue;
    }
    if (!n.geo || !visibleChain(n)) continue;
    const g = S.geos.get(n.geo); if (!g) continue;
    const c = M.hexToRgb(n.mat.color); let bones = null, model = n.world;
    if (n.skin && g.joints) {
      bones = new Float32Array(n.skin.joints.length * 16);
      n.skin.joints.forEach((j, k) => { const jn = node(j); bones.set(jn ? M.mul(jn.world, n.skin.ibm.subarray(k * 16, k * 16 + 16)) : M.ident(), k * 16); });
      model = M.ident();
    }
    const t = n.mat.tex ? S.texs.get(n.mat.tex) : null;
    const clay = S.shading === 'clay' && !forRender;
    items.push({ id: n.id, geo: g, model, bones, color: clay ? [0.78, 0.76, 0.74, 1] : [c[0], c[1], c[2], n.mat.alpha ?? 1], rough: clay ? 0.55 : n.mat.rough, metal: clay ? 0 : n.mat.metal, tex: t && !clay ? t.gl : null, noVC: clay && !g.sculptMask,
      blend: !clay && (!!n.mat.blend || (n.mat.alpha ?? 1) < 0.99), emit: !forRender && selSet.has(n.id) && !S.pose && S.mode !== 'sculpt' ? [glow, glow * 0.3, 0] : null });
  }
  if (forRender) return { items, overlay };
  if (S.pose) {
    const cr = sel ? charRoot(sel) : null, chars = cr ? [cr] : roots().filter(r => r.rig);
    for (const ch of chars) for (const bid of ch.rig.bones) {
      const b = node(bid); if (!b) continue;
      const eff = isEffector(b), r = ch.rig.size * (b.id === S.sel ? 0.026 : eff ? 0.022 : 0.015);
      overlay.push({ id: b.id, geo: markerGeo, model: M.compose(wpos(b), [0, 0, 0, 1], [r, r, r]), color: b.id === S.sel ? [1, 1, 1, 1] : eff ? [0.2, 0.85, 1, 1] : [1, 0.72, 0.1, 1], rough: 1, metal: 0, flat: true, cast: false });
    }
  }
  const gm = gizmoMode(sel);
  if (gm && sel && !S.playing && !(sel.kind === 'camera' && viewingCamera())) {
    const P = wpos(sel), m = matrices(), s = M.len(M.sub(m.cam, P)) * Math.tan(S.env.fov * M.DEG / 2) * 0.3;
    overlay.push(...Z.gizmoItems(gm, P, s, activeHandle, wquat(sel)));
  }
  return { items, overlay };
}

// ================= render loop =================
function resize() {
  if (recording) return;
  const dpr = Math.min(devicePixelRatio || 1, 2), r = $('view').getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}
new ResizeObserver(resize).observe($('view'));
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); try { idb('readwrite', st => st.put(serialize(), 'autosave')); } catch (x) {} });
canvas.addEventListener('webglcontextrestored', () => setTimeout(() => location.reload(), 300));
function envForRender() {
  const e = S.env, a = e.sunAngle * M.DEG, h = e.sunHeight * M.DEG, sc = M.hexToRgb(e.sunColor).map(v => Math.pow(v, 2.2) * e.sunPower);
  const lin = hx => M.hexToRgb(hx).map(v => Math.pow(v, 2.2) * e.ambient);
  return { sunDir: [Math.cos(h) * Math.sin(a), Math.sin(h), Math.cos(h) * Math.cos(a)], sunCol: sc, sky: lin(e.sky), ground: lin(e.ground),
    background: M.hexToRgb(e.background), shadows: e.shadows, grid: e.grid && !recording && !S.camView, focus: S.cam.target, shadowRadius: Math.max(12, S.cam.dist * 1.6) };
}
let last = performance.now(), clock = 0, fpsCount = 0, fpsT = performance.now();
ctx.afterRender = [];
function applyLife() {
  for (const r of roots()) {
    if (!r.rig) continue;
    for (const bid of r.rig.bones) { const b = node(bid); if (b) b.extra = null; }
    if (r.rig.life === false) continue;
    const off = A.lifeOffsets(clock, r.id * 1.7);
    for (const bid of r.rig.bones) { const b = node(bid); if (b && off[b.name]) b.extra = M.qfromEuler(off[b.name]); }
  }
}
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now; pulse += dt * 4; clock += dt;
  if (S.playing) {
    S.time += dt; const c = clip();
    if (S.time >= c.dur) { if (recording) { S.time = c.dur; evalClip(); setPlaying(false); } else { S.time = S.playStart || 0; if (audioEl) { audioEl.currentTime = Math.max(0, S.time - (S.audio?.start || 0)); audioEl.play().catch(() => {}); } } }
    if (S.playing) { evalClip(); updateTimeUI(false); }
    if (!recording && playStopAt != null && S.time >= playStopAt) { setPlaying(false); updateTimeUI(); }
  }
  applyLife();
  const d = buildDraw(!!recording), m = matrices();
  R.render({ ...m, items: d.items, overlay: d.overlay, env: envForRender() });
  if (!recording) for (const f of ctx.afterRender) try { f(d); } catch (e) { console.error(e); }
  fpsCount++; if (now - fpsT > 1000) { ctx.onStats?.(fpsCount * 1000 / (now - fpsT), d.items); fpsCount = 0; fpsT = now; }
  requestAnimationFrame(frame);
}

// ================= animation core =================
const clip = () => S.clips[S.clip];
function sample(tr, t) {
  const T = tr.times, n = tr.path === 'q' ? 4 : 3, V = tr.values, at = k => V.slice(k * n, k * n + n);
  if (t <= T[0]) return at(0); if (t >= T[T.length - 1]) return at(T.length - 1);
  let lo = 0, hi = T.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
  if (tr.step) return at(lo);
  let f = (t - T[lo]) / (T[hi] - T[lo] || 1);
  if (!tr.imported) f = (A.EASES[(tr.eases && tr.eases[hi]) || 'smooth'] || A.EASES.smooth)(f);
  const a = at(lo), b = at(hi);
  if (tr.path === 'q') return qlerpAny(a, b, f);
  return a.map((v, i) => v + (b[i] - v) * f);
}
// slerp that also allows overshoot (for the Overshoot easing)
function qlerpAny(a, b, f) {
  if (f >= 0 && f <= 1) return M.qslerp(a, b, f);
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; const bb = d < 0 ? b.map(v => -v) : b;
  return M.qnorm(a.map((v, i) => v + (bb[i] - v) * f));
}
function evalClip() { for (const tr of clip().tracks) { const n = node(tr.node); if (n && tr.times.length) n[tr.path] = sample(tr, S.time); } }
function setKey(n, path, t = S.time, ease = 'smooth') {
  if (!n) return; const c = clip(); let tr = c.tracks.find(k => k.node === n.id && k.path === path);
  if (!tr) { tr = { node: n.id, path, times: [], values: [], eases: [] }; c.tracks.push(tr); }
  if (!tr.eases) tr.eases = tr.times.map(() => 'smooth');
  const size = path === 'q' ? 4 : 3, v = n[path];
  let i = tr.times.findIndex(x => Math.abs(x - t) < 1 / 48);
  if (i >= 0) { tr.values.splice(i * size, size, ...v); tr.eases[i] = ease; return; }
  i = tr.times.findIndex(x => x > t); if (i < 0) i = tr.times.length;
  tr.times.splice(i, 0, t); tr.values.splice(i * size, 0, ...v); tr.eases.splice(i, 0, ease);
}
function rowNodes(rowId) {
  const r = node(rowId); if (!r) return [];
  if (r.rig) return [r, ...r.rig.bones.map(node).filter(Boolean)];
  return [r, ...descendants(r)];
}
function keyTarget(n) { const cr = charRoot(n); return cr ? cr : topOf(n); }
function keyNow(n, quiet) {
  const tgt = keyTarget(n);
  if (tgt.rig) { for (const b of tgt.rig.bones) setKey(node(b), 'q'); setKey(tgt, 't'); setKey(tgt, 'q'); }
  else if (tgt.kind === 'camera') { setKey(tgt, 't'); setKey(tgt, 'q'); }
  else { for (const k of [tgt, ...descendants(tgt)].filter(k => k === tgt || clip().tracks.some(t => t.node === k.id))) { setKey(k, 't'); setKey(k, 'q'); setKey(k, 's'); } }
  if (clip().dur < S.time + 0.2) clip().dur = Math.ceil(S.time + 1);
  S.selKey = { row: tgt.id, t: S.time };
  if (!quiet) toast(`Saved ${tgt.name} at ${S.time.toFixed(2)} s`);
  renderTimeline();
}
$('bKey').onclick = () => { const n = node(S.sel); if (!n) return toast('Select a character or object first'); pushUndo(); keyNow(n); };
function rowKeyTimes(rowId) { const ids = new Set(rowNodes(rowId).map(n => n.id)), set = new Map(); for (const tr of clip().tracks) if (ids.has(tr.node)) tr.times.forEach(t => set.set(Math.round(t * 1000), t)); return [...set.values()].sort((a, b) => a - b); }
function forRowKey(rowId, t, fn) { const ids = new Set(rowNodes(rowId).map(n => n.id)); for (const tr of clip().tracks) if (ids.has(tr.node)) { const i = tr.times.findIndex(x => Math.abs(x - t) < 1 / 96); if (i >= 0) fn(tr, i); } }
function moveRowKey(rowId, t0, t1) {
  forRowKey(rowId, t0, (tr, i) => {
    const n = tr.path === 'q' ? 4 : 3, v = tr.values.splice(i * n, n), e = tr.eases ? tr.eases.splice(i, 1)[0] : 'smooth'; tr.times.splice(i, 1);
    const old = tr.times.findIndex(x => Math.abs(x - t1) < 1 / 96); if (old >= 0) { tr.times.splice(old, 1); tr.values.splice(old * n, n); tr.eases?.splice(old, 1); }
    let j = tr.times.findIndex(x => x > t1); if (j < 0) j = tr.times.length;
    tr.times.splice(j, 0, t1); tr.values.splice(j * n, 0, ...v); (tr.eases ||= tr.times.map(() => 'smooth')).splice(j, 0, e);
  });
}
function deleteRowKey(rowId, t) {
  forRowKey(rowId, t, (tr, i) => { const n = tr.path === 'q' ? 4 : 3; tr.times.splice(i, 1); tr.values.splice(i * n, n); tr.eases?.splice(i, 1); });
  clip().tracks = clip().tracks.filter(tr => tr.times.length);
}

// ---- one-tap animations ----
function boneMap(cr) { const m = {}; for (const b of cr.rig.bones) { const n = node(b); if (n) m[n.name] = n; } return m; }
let playStopAt = null;
function applyCharPreset(cr, name) {
  const P = A.CHAR_PRESETS[name], bm = boneMap(cr);
  if (!bm.hips || !bm['upperarm.L']) return toast('One-tap moves work on Motion 3D characters and auto-rigged ones. Pose imported rigs by hand, or use their own animations.');
  pushUndo(); setPlaying(false); updateWorld();
  const R0 = A.makeRng(Math.floor(Math.random() * 1e6)), { dur, keys } = P.make(R0, S.opts), sp = S.opts.speed || 1, t0 = S.time;
  const baseT = [...cr.t], baseQ = [...cr.q], face = M.compose([0, 0, 0], baseQ, [1, 1, 1]), down = cr.rig.armDown || { L: 0, R: 0 };
  for (const k of keys) {
    const tt = t0 + k.t / sp;
    for (const [bn, e0] of Object.entries(k.pose || {})) {
      const b = bm[bn]; if (!b) continue; let e = e0;
      if (bn === 'upperarm.L') e = [e[0], e[1], e[2] + down.L]; if (bn === 'upperarm.R') e = [e[0], e[1], e[2] - down.R];
      b.q = M.qmul(b.rest?.q || [0, 0, 0, 1], M.qfromEuler(e)); setKey(b, 'q', tt, k.ease || 'smooth');
    }
    if (k.root) { cr.t = M.add(baseT, M.xformDir(face, k.root)); cr.q = [...baseQ]; setKey(cr, 't', tt, k.ease || 'smooth'); setKey(cr, 'q', tt, k.ease || 'smooth'); }
  }
  const end = t0 + dur / sp; if (clip().dur < end + 0.3) clip().dur = Math.ceil((end + 0.3) * 2) / 2;
  S.time = t0; evalClip(); S.selKey = null; renderTimeline();
  toast(`${name}: ${t0.toFixed(1)} s → ${end.toFixed(1)} s. Playing it now`);
  setPlaying(true); playStopAt = end + 0.15;
}
function applyObjPreset(n, name) {
  const P = A.OBJ_PRESETS[name]; pushUndo(); setPlaying(false);
  const R0 = A.makeRng(Math.floor(Math.random() * 1e6)), { dur, keys } = P.make(R0, S.opts), sp = S.opts.speed || 1, t0 = S.time;
  const bT = [...n.t], bQ = [...n.q], bS = [...n.s], face = M.compose([0, 0, 0], bQ, [1, 1, 1]);
  for (const k of keys) {
    const tt = t0 + k.t / sp, e = k.ease || 'smooth';
    if (k.p) { n.t = M.add(bT, M.xformDir(face, k.p)); setKey(n, 't', tt, e); }
    if (k.r) { n.q = M.qmul(bQ, M.qfromEuler(k.r)); setKey(n, 'q', tt, e); }
    if (k.s) { n.s = bS.map((v, i) => v * k.s[i]); setKey(n, 's', tt, e); }
  }
  const end = t0 + dur / sp; if (clip().dur < end + 0.3) clip().dur = Math.ceil((end + 0.3) * 2) / 2;
  S.time = t0; evalClip(); renderTimeline(); toast(`${name} added. Playing it now`); setPlaying(true); playStopAt = end + 0.1;
}

// ---- playback ----
let audioEl = null;
function setPlaying(p) {
  if (!p && recording) { const r = recording; recording = null; S.playing = false; finishRecording(r); }
  S.playing = p; const ico = p ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/>' : '<path d="M8 5l11 7-11 7z" fill="currentColor"/>';
  $('playIco').innerHTML = ico; for (const id of ['bPlayTop', 'cwPlay']) { const b = $(id); if (b) b.querySelector('svg').innerHTML = ico; }
  $('play').setAttribute('aria-label', p ? 'Pause' : 'Play');
  if (!p) playStopAt = null;
  if (audioEl) { if (p) { audioEl.currentTime = Math.max(0, S.time - (S.audio?.start || 0)); audioEl.play().catch(() => {}); } else audioEl.pause(); }
  hint();
}
function togglePlay() { if (!S.playing && S.time >= clip().dur - 0.01) S.time = S.playStart || 0; setPlaying(!S.playing); }
$('play').onclick = togglePlay; $('bPlayTop').onclick = togglePlay;
$('dur').onchange = e => { clip().dur = Math.max(0.5, +e.target.value || 6); renderTimeline(); dirty(); };
$('clipSel').onchange = e => { setPlaying(false); S.clip = +e.target.value; S.time = 0; S.selKey = null; evalClip(); renderTimeline(); };
function refreshClips() { $('clipSel').innerHTML = S.clips.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join(''); $('clipSel').value = S.clip; }

// ================= timeline UI =================
$('keyEase').innerHTML = Object.entries(A.EASE_NAMES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
const rowIcon = n => n.kind === 'camera' ? '<svg viewBox="0 0 24 24"><path d="M3 8h12v10H3zM15 11l6-3v10l-6-3"/></svg>' : n.rig ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="4.5" r="2"/><path d="M12 7v7M12 14l-4 6M12 14l4 6M6 10l6-1 6 1"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/></svg>';
function timelineRows() { const r = roots().filter(n => n.kind !== 'camera'); const c = camNode(); return c ? [...r, c] : r; }
function tx(t) { const w = Math.max(40, $('lanes').clientWidth - 20); return 10 + t / clip().dur * w; }
function tFromX(x) { const w = Math.max(40, $('lanes').clientWidth - 20); return Math.max(0, Math.min(clip().dur, (x - 10) / w * clip().dur)); }
function renderTimeline() {
  const rows = timelineRows(), d = clip().dur, selTop = S.sel != null && node(S.sel) ? keyTarget(node(S.sel)).id : null;
  $('names').innerHTML = '<div class="rulerpad">Objects</div>' + rows.map(n => `<div data-row="${n.id}" class="${n.id === selTop ? 'sel' : ''}">${rowIcon(n)}<span>${esc(n.name)}</span></div>`).join('');
  const fps = S.fps, total = d * fps, px = Math.max(40, $('lanes').clientWidth - 20) / Math.max(1, total);
  const step = [1, 2, 5, 10, 12, 24, 48, 60, 120, 240, 600].find(k => k * px >= 44) || 1200; let ru = '';
  for (let f = 0; f <= total + 1e-6; f += step) ru += `<i style="left:${tx(f / fps)}px">${f + 1}</i>`;
  $('ruler').innerHTML = ru;
  $('laneRows').innerHTML = rows.map(n => `<div class="lane ${n.id === selTop ? 'sel' : ''}" data-row="${n.id}">${rowKeyTimes(n.id).map(t => `<i class="dia ${S.selKey && S.selKey.row === n.id && Math.abs(S.selKey.t - t) < 1 / 96 ? 'sel' : ''}" data-t="${t}" style="left:${tx(t)}px"></i>`).join('')}</div>`).join('')
    || '<div class="empty">Add something, then press Key or pick a move in Animate.</div>';
  if (document.activeElement !== $('dur')) $('dur').value = d;
  updateKeybar(); updateTimeUI();
}
function updateTimeUI(full = true) {
  $('time').textContent = S.time.toFixed(2) + ' s';
  const fr = Math.round(S.time * S.fps) + 1; $('head').style.left = tx(S.time) + 'px'; $('head').dataset.f = fr;
  if (document.activeElement !== $('frameIn')) $('frameIn').value = fr;
  ctx.onTime?.();
  if (full) hint();
}
function updateKeybar() {
  const k = S.selKey, n = k && node(k.row);
  if (!n || !rowKeyTimes(k.row).some(t => Math.abs(t - k.t) < 1 / 96)) { $('keybar').classList.remove('on'); return; }
  $('keybar').classList.add('on'); $('keyLbl').textContent = `${n.name} · ${k.t.toFixed(2)} s`;
  let ease = 'smooth'; forRowKey(k.row, k.t, (tr, i) => { ease = (tr.eases && tr.eases[i]) || 'smooth'; }); $('keyEase').value = ease;
}
$('keyEase').onchange = e => { const k = S.selKey; if (!k) return; pushUndo(); forRowKey(k.row, k.t, (tr, i) => { (tr.eases ||= tr.times.map(() => 'smooth'))[i] = e.target.value; }); toast('Movement into this key: ' + A.EASE_NAMES[e.target.value]); evalClip(); };
$('keyDel').onclick = () => { const k = S.selKey; if (!k) return; pushUndo(); deleteRowKey(k.row, k.t); S.selKey = null; evalClip(); renderTimeline(); toast('Key deleted'); };
$('names').onclick = e => { const r = e.target.closest('[data-row]'); if (r) select(+r.dataset.row); };
let tlDrag = null;
$('lanes').addEventListener('pointerdown', e => {
  $('lanes').setPointerCapture(e.pointerId);
  const r = $('lanes').getBoundingClientRect(), dia = e.target.closest('.dia');
  if (dia) {
    const row = +dia.parentElement.dataset.row, t = +dia.dataset.t;
    setPlaying(false); S.selKey = { row, t }; S.time = t; evalClip();
    const cur = node(S.sel); if (!cur || keyTarget(cur).id !== row) select(row, true);
    tlDrag = { type: 'key', row, t, x0: e.clientX, moved: false }; renderTimeline();
  } else { setPlaying(false); tlDrag = { type: 'scrub' }; S.time = tFromX(e.clientX - r.left); evalClip(); updateTimeUI(false); }
});
$('lanes').addEventListener('pointermove', e => {
  if (!tlDrag) return; const r = $('lanes').getBoundingClientRect();
  if (tlDrag.type === 'scrub') { S.time = tFromX(e.clientX - r.left); evalClip(); updateTimeUI(false); return; }
  if (!tlDrag.moved && Math.abs(e.clientX - tlDrag.x0) < 6) return;
  if (!tlDrag.moved) { pushUndo(); tlDrag.moved = true; }
  const nt = Math.round(tFromX(e.clientX - r.left) * 24) / 24;
  if (Math.abs(nt - tlDrag.t) > 1e-6) { moveRowKey(tlDrag.row, tlDrag.t, nt); tlDrag.t = nt; S.selKey = { row: tlDrag.row, t: nt }; S.time = nt; evalClip(); renderTimeline(); }
});
const tlEnd = () => { if (tlDrag) { tlDrag = null; hint(); dirty(); } };
$('lanes').addEventListener('pointerup', tlEnd); $('lanes').addEventListener('pointercancel', tlEnd);
new ResizeObserver(() => renderTimeline()).observe($('lanes'));

// ================= viewport input =================
const ptrs = new Map(); let gesture = null; const view = $('view');
const rect = () => canvas.getBoundingClientRect();
function rayFrom(px, py) {
  const r = rect(), x = (px - r.left) / r.width * 2 - 1, y = -((py - r.top) / r.height * 2 - 1);
  const m = matrices(), inv = M.invert(M.mul(m.proj, m.view));
  const p = z => { const v = [x, y, z, 1], o = [0, 0, 0, 0]; for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) o[i] += inv[k * 4 + i] * v[k]; return [o[0] / o[3], o[1] / o[3], o[2] / o[3]]; };
  const a = p(-1), b = p(1); return { o: a, d: M.norm(M.sub(b, a)) };
}
function project(p) {
  const m = matrices(), vp = M.mul(m.proj, m.view), v = [p[0], p[1], p[2], 1], o = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) o[i] += vp[k * 4 + i] * v[k];
  const r = rect(); return [r.left + (o[0] / o[3] + 1) / 2 * r.width, r.top + (1 - o[1] / o[3]) / 2 * r.height];
}
function rayPlane(ray, p0, nrm) { const d = M.dot(ray.d, nrm); if (Math.abs(d) < 1e-5) return null; const t = M.dot(M.sub(p0, ray.o), nrm) / d; return t > 0 ? M.add(ray.o, M.scl(ray.d, t)) : null; }
function pickAt(x, y) { const r = rect(), dpr = canvas.width / r.width, d = buildDraw(), m = matrices(); return R.pick({ ...m, items: d.items, overlay: d.overlay }, (x - r.left) * dpr, (y - r.top) * dpr); }
view.addEventListener('pointerdown', e => {
  if (e.target !== canvas) return;
  view.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); closeMenus();
  if (innerWidth < 900) $('side').classList.remove('open');
  if (ptrs.size === 1) {
    gesture = { type: 'orbit', sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, t0: performance.now(), button: e.button, moved: false };
    if (e.button !== 0) return;
    if (S.mode === 'sculpt' && ctx.sculptHook && ctx.sculptHook.down(e)) { gesture = { type: 'hook', moved: true, lx: e.clientX, ly: e.clientY }; return; }
    const id = pickAt(e.clientX, e.clientY); gesture.pick = id;
    const sel = node(S.sel);
    if (id >= Z.GBASE && sel) { startHandle(id - Z.GBASE, sel, e); return; }
    const hit = node(id);
    if (S.pose && hit && isBone(hit) && isEffector(hit)) { if (S.playing) setPlaying(false); select(hit.id, true); gesture = { ...gesture, type: 'ik', bone: hit, undone: false }; }
  } else if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()]; gesture = { type: 'two', d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
});
function startHandle(h, n, e) {
  if (S.playing) setPlaying(false);
  updateWorld(); pushUndo(); activeHandle = h === Z.H.SALL + 100 ? Z.H.RY : h;
  const P = wpos(n), ax = Z.handleAxis(activeHandle);
  const g = { ...gesture, type: 'handle', h: activeHandle, node: n, P, axis: ax ? Z.axisVec(ax) : null, moved: false };
  if (activeHandle >= Z.H.SX && activeHandle <= Z.H.SZ) g.axis = M.xformDir(M.compose([0, 0, 0], wquat(n), [1, 1, 1]), Z.axisVec(ax));
  const s0 = project(P); g.c = s0;
  if (g.axis) { const s1 = project(M.add(P, g.axis)); g.sdir = [s1[0] - s0[0], s1[1] - s0[1]]; g.slen = Math.hypot(...g.sdir) || 1; }
  g.ang = Math.atan2(e.clientY - s0[1], e.clientX - s0[0]);
  if (activeHandle === Z.H.MPLANE) g.hit0 = rayPlane(rayFrom(e.clientX, e.clientY), P, [0, 1, 0]);
  gesture = g;
}
view.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId) || !gesture) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (gesture.type === 'two') {
    if (ptrs.size < 2) return;
    const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    zoom(gesture.d / Math.max(1, d)); pan(mx - gesture.mx, my - gesture.my); gesture.d = d; gesture.mx = mx; gesture.my = my; return;
  }
  const dx = e.clientX - gesture.lx, dy = e.clientY - gesture.ly; gesture.lx = e.clientX; gesture.ly = e.clientY;
  if (!gesture.moved && Math.hypot(e.clientX - gesture.sx, e.clientY - gesture.sy) > 5) gesture.moved = true;
  if (!gesture.moved) return;
  if (gesture.type === 'hook') return ctx.sculptHook.move(e);
  if (gesture.type === 'handle') return dragHandle(e, dx, dy);
  if (gesture.type === 'ik') return dragIK(e);
  if (gesture.type === 'orbit') { if (gesture.button === 2 || gesture.button === 1 || e.shiftKey) pan(dx, dy); else { S.cam.yaw -= dx * 0.008; S.cam.pitch = Math.max(-1.45, Math.min(1.45, S.cam.pitch + dy * 0.008)); } if (S.camView) camFromFree(); }
});
function dragHandle(e, dx, dy) {
  const g = gesture, n = g.node, h = g.h;
  const parentInv = n.parent != null ? M.invert(node(n.parent).world) : M.ident();
  if (h === Z.H.MX || h === Z.H.MY || h === Z.H.MZ) {
    const amt = (dx * g.sdir[0] + dy * g.sdir[1]) / (g.slen * g.slen);
    n.t = M.add(n.t, M.xformDir(parentInv, M.scl(g.axis, amt)));
  } else if (h === Z.H.MPLANE) {
    const hit = rayPlane(rayFrom(e.clientX, e.clientY), g.P, [0, 1, 0]); if (!hit || !g.hit0) return;
    n.t = M.add(n.t, M.xformDir(parentInv, M.sub(hit, g.hit0))); g.hit0 = hit;
  } else if (h === Z.H.RX || h === Z.H.RY || h === Z.H.RZ) {
    const a = Math.atan2(e.clientY - g.c[1], e.clientX - g.c[0]); let da = a - g.ang; g.ang = a;
    if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    const facing = M.dot(g.axis, M.sub(matrices().cam, g.P)) > 0 ? -1 : 1;
    rotateWorld(n, g.axis, da * facing); updateWorld();
  } else if (h >= Z.H.SX && h <= Z.H.SZ) {
    const amt = (dx * g.sdir[0] + dy * g.sdir[1]) / (g.slen * g.slen), i = h - Z.H.SX;
    n.s[i] = Math.max(0.01, n.s[i] * (1 + amt));
  } else if (h === Z.H.SALL) { const f = Math.exp(-dy * 0.006); n.s = n.s.map(v => Math.max(0.01, v * f)); }
  if (n.kind === 'camera' && S.camView) freeFromCam();
  refreshPropsLive();
}
function dragIK(e) {
  const g = gesture, end = g.bone, lower = node(end.parent), upper = lower ? node(lower.parent) : null; if (!upper) return;
  if (!g.undone) { pushUndo(); g.undone = true; updateWorld(); g.plane = wpos(end); g.nrm = M.norm(M.sub(matrices().cam, g.plane)); }
  const T = rayPlane(rayFrom(e.clientX, e.clientY), g.plane, g.nrm); if (!T) return;
  for (let it = 0; it < 14; it++) for (const b of [lower, upper]) {
    updateWorld(); const P = wpos(b), E = wpos(end), v1 = M.sub(E, P), v2 = M.sub(T, P);
    if (M.len(v1) < 1e-5 || M.len(v2) < 1e-5) continue;
    const c = M.cross(M.norm(v1), M.norm(v2)), s = M.len(c); if (s < 1e-5) continue;
    rotateWorld(b, c, Math.min(0.5, Math.atan2(s, M.dot(M.norm(v1), M.norm(v2)))));
  }
  updateWorld(); refreshPropsLive();
}
const endPtr = e => {
  if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId);
  const g = gesture;
  if (g && g.type === 'hook') ctx.sculptHook.up(e);
  if (g && g.type === 'orbit' && !g.moved && performance.now() - g.t0 < 500 && e.type === 'pointerup' && g.button === 0) tapSelect(g.pick);
  if (g && (g.type === 'handle' || g.type === 'ik') && g.moved) afterEdit(g.node || g.bone);
  activeHandle = 0;
  if (ptrs.size === 0) gesture = null; else if (ptrs.size === 1) { const p = [...ptrs.values()][0]; gesture = { type: 'orbit', moved: true, lx: p.x, ly: p.y, sx: 0, sy: 0, t0: 0, button: 0 }; }
};
view.addEventListener('pointerup', endPtr); view.addEventListener('pointercancel', endPtr);
view.addEventListener('contextmenu', e => e.preventDefault());
view.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
function zoom(f) { S.cam.dist = Math.max(0.3, Math.min(400, S.cam.dist * f)); if (S.camView) camFromFree(); }
function pan(dx, dy) {
  const k = S.cam.dist * 0.0018, y = S.cam.yaw, right = [Math.cos(y), 0, -Math.sin(y)];
  const up = [-Math.sin(y) * Math.sin(S.cam.pitch), Math.cos(S.cam.pitch), -Math.cos(y) * Math.sin(S.cam.pitch)];
  S.cam.target = M.add(S.cam.target, M.add(M.scl(right, -dx * k), M.scl(up, dy * k))); if (S.camView) camFromFree();
}
function afterEdit(n) {
  if (S.autoKey && n) { const tgt = keyTarget(n); const ids = new Set(rowNodes(tgt.id).map(k => k.id)); const has = clip().tracks.some(t => ids.has(t.node)); if (has || S.time > 0) keyNow(n, true); }
  refreshProps(); dirty(); hint();
}
function tapSelect(id) {
  let n = id && id < Z.GBASE ? node(id) : null;
  if (n && !isBone(n) && n.kind !== 'camera') { const top = topOf(n); if (S.sel !== top.id && !descendants(top).some(k => k.id === S.sel)) n = top; }
  select(n ? n.id : null);
}
function select(id, keepTab) {
  S.sel = id; refreshTree(); refreshProps(); buildAnimate(); renderTimeline();
  const n = node(id);
  if (n && !keepTab && ['layout', 'modeling', 'animation', 'rigging'].includes(S.ws)) showTab(n.rig || charRoot(n) ? 'animate' : 'object');
  ctx.onSelect?.(n);
  hint();
}
document.querySelectorAll('#rail [data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
function setTool(t) { S.tool = t; document.querySelectorAll('#rail [data-tool]').forEach(x => x.classList.toggle('on', x.dataset.tool === t)); hint(); }
$('bPose').onclick = () => setPose(!S.pose);
function setPose(on) {
  if (on && S.mode === 'sculpt') ctx.exitSculpt?.();
  S.pose = on; $('bPose').classList.toggle('on', on); S.mode = on ? 'pose' : (S.mode === 'pose' ? 'object' : S.mode); $('modeSel').value = S.mode;
  if (on && !roots().some(r => r.rig)) toast('Add a character first (Add → Characters)');
  refreshTree(); buildAnimate(); hint();
}
$('bCam').onclick = () => setCamView(!S.camView);
function setCamView(on) {
  ensureCamera(); S.camView = on; $('bCam').classList.toggle('on', on); $('vbCam')?.classList.toggle('on', on); $('camBadge').style.display = on ? 'block' : 'none'; ctx.onCamView?.(on);
  if (on) { freeFromCam(); toast('Looking through the camera. Frame your shot, then press Key to save it'); } else toast('Free view');
  refreshProps(); hint();
}
$('bFocus').onclick = () => focusSel();
function bounds(n) {
  updateWorld(); let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], any = false;
  for (const k of [n, ...descendants(n)]) {
    if (!k.geo) continue; const g = S.geos.get(k.geo); if (!g) continue;
    const step = Math.max(1, Math.floor(g.positions.length / 3 / 3000));
    for (let v = 0; v < g.positions.length / 3; v += step) {
      let m = k.world;
      if (k.skin && g.joints) { m = new Float32Array(16); for (let q = 0; q < 4; q++) { const w = g.weights[v * 4 + q]; if (!w) continue; const j = g.joints[v * 4 + q], jn = node(k.skin.joints[j]); const bm = jn ? M.mul(jn.world, k.skin.ibm.subarray(j * 16, j * 16 + 16)) : M.ident(); for (let e = 0; e < 16; e++) m[e] += bm[e] * w; } }
      const p = M.xform(m, [g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2]]);
      for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], p[c]); mx[c] = Math.max(mx[c], p[c]); } any = true;
    }
  }
  if (!any) { const p = wpos(n); return { mn: M.sub(p, [0.5, 0.5, 0.5]), mx: M.add(p, [0.5, 0.5, 0.5]) }; }
  return { mn, mx };
}
function focusSel() {
  const n = node(S.sel);
  if (!n) { S.cam.target = [0, 1, 0]; S.cam.dist = 8; }
  else { const b = bounds(isBone(n) ? charRoot(n) || n : n); S.cam.target = M.scl(M.add(b.mn, b.mx), 0.5); S.cam.dist = Math.max(1.5, M.len(M.sub(b.mx, b.mn)) * 1.4); }
  if (S.camView) camFromFree();
}

// ================= hints (beginner guide in the viewport) =================
function hint() {
  const n = node(S.sel), h = $('hint'); let t;
  if (S.playing) { h.style.opacity = 0; return; }
  if (S.mode === 'sculpt') t = ctx.sculptHint?.() || 'Sculpt: drag on the model to shape it · two fingers to turn the view';
  else if (S.camView) t = 'Camera view: <b>drag</b> to aim, <b>pinch</b> to zoom, then press <b>Key</b> to save this shot';
  else if (!n) t = roots().some(r => r.rig) ? 'Tap a character or object to select it · drag empty space to look around' : 'Start with <b>Add</b> → Characters · drag empty space to look around';
  else if (isBone(n)) t = `Joint <b>${esc(n.name)}</b>: drag a <b>coloured ring</b> to turn it${isEffector(n) ? ' · or drag the blue dot to pull the limb' : ''}`;
  else if (S.pose && charRoot(n)) t = 'Pose: drag a <b>blue dot</b> (hand/foot) to pull the limb · tap a <b>yellow dot</b> to turn that joint';
  else if (charRoot(n)) t = `<b>${esc(charRoot(n).name)}</b>: open <b>Animate</b> for one-tap moves · tap <b>Pose</b> to bend the body`;
  else if (n.kind === 'camera') t = 'Camera: move it with the arrows, or tap <b>Camera</b> to look through it';
  else t = { move: 'Drag an <b>arrow</b> to move · the white square slides it on the ground', rotate: 'Drag a <b>ring</b> to turn it', scale: 'Drag a <b>cube</b> to stretch · the white cube resizes evenly' }[S.tool];
  h.innerHTML = t; h.style.opacity = 1;
}

// ================= panels =================
document.querySelectorAll('.ptabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
function showTab(t) { document.querySelectorAll('.ptabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === t)); document.querySelectorAll('.props .pane').forEach(p => p.classList.toggle('on', p.id === 'p-' + t)); showRight('scene'); }
document.querySelectorAll('.rtabs button').forEach(b => b.onclick = () => showRight(b.dataset.rtab));
function showRight(t) { document.querySelectorAll('.rtabs button').forEach(x => x.classList.toggle('on', x.dataset.rtab === t)); document.querySelectorAll('.rpane').forEach(p => p.classList.toggle('on', p.id === 'r-' + t)); }
function closeSheetOnPhone() {}
function buildAnimate() { ctx.buildAnimate?.(); }
function spawnPoint() {
  const t = S.cam.target, p = [Math.round(t[0] * 2) / 2, 0, Math.round(t[2] * 2) / 2];
  const taken = q => roots().some(r => r.kind !== 'camera' && !/ground/i.test(r.name) && Math.hypot(r.t[0] - q[0], r.t[2] - q[2]) < 1.2);
  for (let k = 0; k < 12 && taken(p); k++) p[0] += 1.5;
  return p;
}
function addAsset(cat, name, at = [0, 0, 0]) {
  const g = G.ASSETS[cat][name](); const n = addNode({ name: uniqueName(name), geo: regGeo(g), t: at });
  if (/Grass/.test(name)) n.mat.rough = 0.95;
  refreshTree(); renderTimeline(); dirty(); return n;
}
function makeRig(group, boneDefs) {
  const ids = [], world = [];
  boneDefs.forEach(([name, parent, w]) => {
    const local = parent >= 0 ? M.sub(w, boneDefs[parent][2]) : w;
    const b = addNode({ name, kind: 'bone', parent: parent >= 0 ? ids[parent] : group.id, t: local }); b.rest = { t: [...b.t], q: [...b.q], s: [...b.s] };
    ids.push(b.id); world.push(w);
  });
  const ibm = new Float32Array(ids.length * 16); world.forEach((w, k) => ibm.set(M.translation(M.scl(w, -1)), k * 16));
  const B = n => boneDefs.find(b => b[0] === n)?.[2];
  const ang = (a, b) => { const A0 = B(a), B0 = B(b); if (!A0 || !B0) return 0; const d = M.sub(B0, A0); return Math.atan2(-d[1], Math.abs(d[0])) / M.DEG; };
  group.rig = { bones: ids, size: Math.max(...boneDefs.map(b => b[2][1])) || 1.75, life: true, armDown: { L: ang('upperarm.L', 'forearm.L'), R: ang('upperarm.R', 'forearm.R') } };
  return { joints: ids, ibm };
}
function relax(cr) {
  const bm = boneMap(cr), d = cr.rig.armDown || { L: 0, R: 0 };
  if (bm['upperarm.L'] && d.L < 30) { bm['upperarm.L'].q = M.qfromEuler([0, 0, -74 + d.L]); bm['upperarm.R'].q = M.qfromEuler([0, 0, 74 - d.R]); bm['forearm.L'].q = M.qfromEuler([0, -10, 0]); bm['forearm.R'].q = M.qfromEuler([0, 10, 0]); }
}
function addCharacter(o = {}) {
  const k = o.scale || 1, grp = addNode({ name: uniqueName(o.name || 'Man'), kind: 'group', t: o.at || [0, 0, 0], s: [k, k, k] });
  const { geo, bones } = G.humanoidMesh(o), skin = makeRig(grp, bones);
  addNode({ name: 'Body', parent: grp.id, geo: regGeo(geo), skin, mat: { color: '#ffffff', rough: 0.55 } });
  relax(grp); refreshTree(); renderTimeline(); dirty(); return grp;
}

// ---- Edit tab ----
const num = v => Math.round(v * 1000) / 1000;
function refreshProps() {
  const n = node(S.sel), P = $('p-object');
  if (!n) { P.innerHTML = '<div class="card"><b>Nothing selected</b><p class="note">Tap an object in the scene, or pick one from the Scene tab.</p></div>'; P.oninput = P.onclick = P.onchange = P.onfocusin = null; return; }
  const e = M.qtoEuler(n.q), cr = charRoot(n), meshes = [n, ...descendants(n)].filter(k => k.geo);
  let h = `<div class="sec">${isBone(n) ? 'Joint' : n.kind === 'camera' ? 'Camera' : n.rig ? 'Character' : 'Object'}</div>
  <div class="card"><div class="row"><label>Name</label><input type="text" id="pName" value="${esc(n.name)}"></div>
  ${isBone(n) ? '' : `<div class="row"><label>Position</label><div class="v3">${n.t.map((v, i) => `<input type="number" inputmode="decimal" step="0.1" data-p="t${i}" value="${num(v)}" aria-label="Position ${'XYZ'[i]}">`).join('')}</div></div>`}
  <div class="row"><label>Turn (°)</label><div class="v3">${e.map((v, i) => `<input type="number" inputmode="decimal" step="5" data-p="r${i}" value="${num(v)}" aria-label="Rotation ${'XYZ'[i]}">`).join('')}</div></div>
  ${isBone(n) || n.kind === 'camera' ? '' : `<div class="row"><label>Size</label><div class="v3">${n.s.map((v, i) => `<input type="number" inputmode="decimal" step="0.1" data-p="s${i}" value="${num(v)}" aria-label="Scale ${'XYZ'[i]}">`).join('')}</div></div>`}</div>`;
  if (meshes.length && !isBone(n) && !n.rig) {
    const m = meshes[0].mat;
    h += `<div class="sec">Look</div><div class="card"><div class="row"><label>Colour</label><input type="color" id="mCol" value="${m.color}"></div>
    <div class="row"><label>Shine</label><input type="range" id="mRough" min="0" max="1" step="0.01" value="${1 - m.rough}"></div>
    <div class="row"><label>Metal</label><input type="range" id="mMetal" min="0" max="1" step="0.01" value="${m.metal}"></div>
    <div class="btns"><button id="mTex">Use a picture as texture…</button>${m.tex ? '<button id="mTexOff">Remove picture</button>' : ''}</div></div>`;
  }
  if (n.kind === 'camera') h += `<div class="btns"><button class="pri" id="cHere">Put camera at my view</button><button id="cLook">${S.camView ? 'Leave camera view' : 'Look through camera'}</button></div><p class="note">To move the camera during the video: move the red line, frame a new shot, press Key.</p>`;
  if (!cr && meshes.length && !isBone(n) && n.kind !== 'camera') h += `<div class="sec">Make it a character</div><div class="card"><p class="note">Give a standing person model an 18-joint skeleton (with jaw) so you can pose it, use one-tap moves and lip sync.</p><div class="btns"><button id="cAutoRig">Add skeleton</button></div></div>`;
  h += `<div class="sec">Actions</div><div class="btns"><button id="aDup">Duplicate</button><button id="aFocus">Focus</button><button id="aDel" style="color:#ff7a6e">Delete</button></div>`;
  P.innerHTML = h;
  P.oninput = ev => {
    const t = ev.target;
    if (t.id === 'pName') { n.name = t.value; refreshTree(); renderTimeline(); dirty(); return; }
    if (t.dataset.p) { const k = t.dataset.p[0], i = +t.dataset.p[1], v = parseFloat(t.value); if (isNaN(v)) return; if (k === 'r') { const eu = M.qtoEuler(n.q); eu[i] = v; n.q = M.qfromEuler(eu); } else n[k][i] = v; if (n.kind === 'camera' && S.camView) freeFromCam(); dirty(); return; }
    if (t.id === 'mCol' || t.id === 'mRough' || t.id === 'mMetal') { for (const k of meshes) { if (t.id === 'mCol') k.mat.color = t.value; if (t.id === 'mRough') k.mat.rough = 1 - +t.value; if (t.id === 'mMetal') k.mat.metal = +t.value; } dirty(); }
  };
  P.onchange = ev => { if (ev.target.dataset.p) afterEdit(n); };
  P.onfocusin = ev => { if (ev.target.matches('input')) { if (S.playing) setPlaying(false); pushUndo(); } };
  P.onclick = ev => {
    const id = ev.target.closest('button')?.id;
    if (id === 'mTex') { $('fTex').onchange = async () => { const f = $('fTex').files[0]; $('fTex').value = ''; if (!f) return; pushUndo(); const img = await fileImage(f); const tid = regTex(img); for (const k of meshes) k.mat.tex = tid; refreshProps(); }; $('fTex').click(); }
    if (id === 'mTexOff') { pushUndo(); for (const k of meshes) k.mat.tex = null; refreshProps(); }
    if (id === 'aDel') { pushUndo(); if (deleteNode(n) !== false) select(null); }
    if (id === 'aDup') { pushUndo(); const c = duplicate(n, n.parent); if (c) { c.t[0] += 1.2; select(c.id, true); } }
    if (id === 'aFocus') focusSel();
    if (id === 'cAutoRig') rigExisting(n);
    if (id === 'cHere') { pushUndo(); camFromFree(); afterEdit(n); toast('Camera placed at your view'); }
    if (id === 'cLook') setCamView(!S.camView);
  };
}
function refreshPropsLive() {
  const n = node(S.sel); if (!n) return; const e = M.qtoEuler(n.q);
  for (const inp of $('p-object').querySelectorAll('[data-p]')) { if (inp === document.activeElement) continue; const k = inp.dataset.p[0], i = +inp.dataset.p[1]; inp.value = num(k === 'r' ? e[i] : n[k][i]); }
}
function deleteNode(n) {
  if (n.kind === 'camera') { toast('Every scene keeps its camera. Move it where you need it instead.'); return false; }
  const cr = charRoot(n); if (cr && cr !== n) { toast('Parts of a character cannot be deleted on their own. Select the whole character to delete it.'); return false; }
  for (const d of [n, ...descendants(n)]) S.nodes.delete(d.id);
  if (n.parent != null) { const p = node(n.parent); if (p) p.children = p.children.filter(c => c !== n.id); }
  for (const c of S.clips) c.tracks = c.tracks.filter(t => S.nodes.has(t.node));
  S.selKey = null; refreshTree(); renderTimeline(); dirty(); return true;
}
function duplicate(n, parent, map = new Map(), top = true) {
  if (top && (n.kind === 'camera' || (charRoot(n) && charRoot(n) !== n))) { toast('Select the whole character to duplicate it'); return null; }
  const c = addNode({ ...n, id: undefined, name: top ? uniqueName(n.name) : n.name, parent, mat: { ...n.mat }, skin: null, rig: null, rest: n.rest ? JSON.parse(JSON.stringify(n.rest)) : null });
  map.set(n.id, c.id);
  for (const k of n.children) duplicate(node(k), c.id, map, false);
  if (top) {
    for (const [src, dst] of map) { const o = node(src), d = node(dst); if (o.skin) d.skin = { joints: o.skin.joints.map(j => map.get(j) ?? j), ibm: o.skin.ibm }; if (o.rig) d.rig = { ...o.rig, bones: o.rig.bones.map(b => map.get(b)) }; }
    refreshTree(); renderTimeline(); dirty();
  }
  return c;
}

// ---- Scene tab ----
const EYE_ON = '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10 10 0 0112 5c6 0 10 7 10 7a17 17 0 01-3 3.8M6.6 6.6C3.8 8.4 2 12 2 12s4 7 10 7a9.7 9.7 0 005.4-1.6"/></svg>';
function refreshTree() {
  const rows = [];
  const rec = (n, d) => {
    if (isBone(n) && !S.pose && S.sel !== n.id) return;
    rows.push(`<li data-id="${n.id}" class="${n.id === S.sel ? 'sel' : ''}" style="padding-left:${8 + d * 14}px">${isBone(n) ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/></svg>' : rowIcon(n)}<span>${esc(n.name)}</span>${!isBone(n) && n.kind !== 'camera' ? `<button class="eye" data-eye="${n.id}" aria-label="Show or hide ${esc(n.name)}">${n.visible ? EYE_ON : EYE_OFF}</button>` : ''}</li>`);
    for (const c of n.children) { const k = node(c); if (k) rec(k, d + 1); }
  };
  for (const r of roots()) rec(r, 0);
  $('tree').innerHTML = rows.join('') || '<li><span class="note">Empty scene. Add something from the Add tab.</span></li>';
}
$('tree').onclick = e => {
  const eye = e.target.closest('[data-eye]');
  if (eye) { const n = node(+eye.dataset.eye); pushUndo(); n.visible = !n.visible; refreshTree(); return; }
  const li = e.target.closest('li[data-id]'); if (li) select(+li.dataset.id, true);
};

// ---- Light tab ----
function buildWorld() {
  const e = S.env;
  $('p-world').innerHTML = `<div class="sec">Quick looks</div><div class="grid"><button class="tile" data-preset="day">Daylight</button><button class="tile" data-preset="sunset">Sunset</button><button class="tile" data-preset="night">Night</button><button class="tile" data-preset="studio">Studio</button></div>
  <div class="sec">Sun</div><div class="card">
  <div class="row"><label>Direction</label><input type="range" min="-180" max="180" data-env="sunAngle" value="${e.sunAngle}"></div>
  <div class="row"><label>Height</label><input type="range" min="2" max="90" data-env="sunHeight" value="${e.sunHeight}"></div>
  <div class="row"><label>Strength</label><input type="range" min="0" max="6" step="0.05" data-env="sunPower" value="${e.sunPower}"></div>
  <div class="row"><label>Colour</label><input type="color" data-env="sunColor" value="${e.sunColor}"></div></div>
  <div class="sec">Sky light</div><div class="card">
  <div class="row"><label>Sky</label><input type="color" data-env="sky" value="${e.sky}"></div>
  <div class="row"><label>Ground</label><input type="color" data-env="ground" value="${e.ground}"></div>
  <div class="row"><label>Amount</label><input type="range" min="0" max="2" step="0.01" data-env="ambient" value="${e.ambient}"></div>
  <div class="row"><label>Background</label><input type="color" data-env="background" value="${e.background}"></div></div>
  <div class="sec">View</div><div class="card"><div class="row"><label>Lens</label><input type="range" min="15" max="90" data-env="fov" value="${e.fov}"></div></div>
  <label class="toggle"><span>Shadows</span><input type="checkbox" data-env="shadows" ${e.shadows ? 'checked' : ''}></label>
  <label class="toggle"><span>Floor grid (never shown in videos)</span><input type="checkbox" data-env="grid" ${e.grid ? 'checked' : ''}></label>
  <label class="toggle"><span>Auto key: save changes at the red line automatically</span><input type="checkbox" id="autoKey" ${S.autoKey ? 'checked' : ''}></label>`;
  $('p-world').oninput = ev => { if (ev.target.id === 'autoKey') { S.autoKey = ev.target.checked; dirty(); return; } const k = ev.target.dataset.env; if (!k) return; S.env[k] = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.type === 'color' ? ev.target.value : +ev.target.value; dirty(); };
  $('p-world').onclick = ev => {
    const p = ev.target.closest('[data-preset]')?.dataset.preset; if (!p) return;
    Object.assign(S.env, { day: { background: '#a9c8ea', sky: '#cfe0f5', ground: '#6b5a48', sunColor: '#fff4e0', sunPower: 2.8, sunHeight: 55, ambient: 0.6 },
      sunset: { background: '#f0956a', sky: '#f6b48a', ground: '#4a2c2a', sunColor: '#ffb070', sunPower: 2.4, sunHeight: 12, ambient: 0.5 },
      night: { background: '#070b16', sky: '#2a3a66', ground: '#0d0d12', sunColor: '#9fb6ff', sunPower: 0.8, sunHeight: 40, ambient: 0.35 },
      studio: { ...DEFAULT_ENV } }[p]);
    buildWorld(); dirty();
  };
}

// ================= importing / rigging =================
async function fileImage(f) { const url = URL.createObjectURL(f); const im = new Image(); im.src = url; await im.decode(); return im; }
async function importFiles(files) {
  const main = files.find(f => /\.(glb|gltf|obj)$/i.test(f.name));
  if (!main) return toast('Choose a .glb, .gltf or .obj file (FBX must be converted to GLB first)');
  toast('Importing ' + main.name + '…');
  try {
    const data = /\.obj$/i.test(main.name) ? await loadOBJ(main) : await loadGLTF(main, files.filter(f => f !== main));
    pushUndo(); const grp = addImported(data, main.name.replace(/\.(glb|gltf|obj)$/i, ''));
    select(grp.id); focusSel(); toast(main.name + ' imported' + (data.clips.length ? ' with ' + data.clips.length + ' animation(s)' : ''));
  } catch (err) { console.error(err); toast('Could not import: ' + err.message); }
}
function addImported(data, name) {
  const grp = addNode({ name: uniqueName(name), kind: 'group', t: spawnPoint() });
  const texIds = data.images.map(im => im ? regTex(im) : null), idMap = new Map(), meshNodes = [];
  const rec = (i, parent) => {
    const d = data.nodes[i], n = addNode({ name: d.name, kind: 'group', parent, t: d.t, q: d.q, s: d.s }); idMap.set(i, n.id);
    d.meshes.forEach((m, k) => {
      const mn = addNode({ name: d.meshes.length > 1 ? d.name + ' ' + (k + 1) : d.name + ' mesh', parent: n.id, geo: regGeo(m.geo),
        mat: { color: M.rgbToHex(m.mat.color.slice(0, 3)), alpha: m.mat.color[3], blend: !!m.mat.blend, rough: m.mat.rough, metal: m.mat.metal, tex: m.mat.tex != null ? texIds[m.mat.tex] : null } });
      if (d.skin !== undefined) meshNodes.push([mn, d.skin]);
    });
    for (const c of d.children) rec(c, n.id);
  };
  for (const r of data.roots) rec(r, grp.id);
  const boneIds = new Set();
  for (const [mn, si] of meshNodes) { const s = data.skins[si]; mn.skin = { joints: s.joints.map(j => idMap.get(j)), ibm: s.ibm }; s.joints.forEach(j => boneIds.add(idMap.get(j))); }
  for (const b of boneIds) { const n = node(b); if (n) { n.kind = 'bone'; n.rest = { t: [...n.t], q: [...n.q], s: [...n.s] }; } }
  if (boneIds.size) grp.rig = { bones: [...boneIds], size: 1.75, life: false };
  updateWorld(); const b = bounds(grp), size = Math.max(...M.sub(b.mx, b.mn));
  if (size > 60 || size < 0.05) { const k = 1.8 / size; grp.s = [k, k, k]; }
  updateWorld(); const b2 = bounds(grp); grp.t[1] -= b2.mn[1];
  if (grp.rig) grp.rig.size = Math.max(0.5, b2.mx[1] - b2.mn[1]);
  for (const c of data.clips) S.clips.push({ name: c.name, dur: c.dur, tracks: c.tracks.filter(t => idMap.has(t.node)).map(t => ({ ...t, node: idMap.get(t.node), imported: true })) });
  if (data.clips.length) { S.clip = S.clips.length - data.clips.length; S.time = 0; refreshClips(); evalClip(); }
  refreshTree(); renderTimeline(); dirty(); return grp;
}
$('fImport').onchange = () => { const files = [...$('fImport').files]; $('fImport').value = ''; importFiles(files); };
view.addEventListener('dragover', e => e.preventDefault());
view.addEventListener('drop', e => { e.preventDefault(); const files = [...e.dataTransfer.files]; if (files.some(f => /\.(glb|gltf|obj)$/i.test(f.name))) importFiles(files); else if (/\.stl$/i.test(files[0]?.name || '')) ctx.importSTL(files[0]); else if (files[0] && files[0].type.startsWith('image/')) { setWorkspace('img3d'); ctx.loadSheet?.(files[0]); } });
function rigExisting(n) {
  const meshes = [n, ...descendants(n)].filter(k => k.geo && !k.skin);
  if (!meshes.length) return toast('Nothing to rig here');
  pushUndo(); updateWorld();
  const worldGeos = meshes.map(k => { const g = S.geos.get(k.geo), p = new Float32Array(g.positions.length); for (let v = 0; v < p.length; v += 3) p.set(M.xform(k.world, [g.positions[v], g.positions[v + 1], g.positions[v + 2]]), v); return { positions: p, src: g, node: k }; });
  const rig = autoRig(worldGeos, { jaw: true });
  const grp = addNode({ name: uniqueName(n.name), kind: 'group' });
  const skin = makeRig(grp, rig.bones);
  worldGeos.forEach((w, i) => { const g = w.src; addNode({ name: w.node.name, parent: grp.id, geo: regGeo({ ...g, gpu: null, _enc: undefined, positions: w.positions, normals: transformNormals(g.normals, w.node.world), joints: rig.weights[i].joints, weights: rig.weights[i].weights }), skin, mat: { ...w.node.mat } }); });
  grp.rig.size = rig.height;
  for (const d of [n, ...descendants(n)]) S.nodes.delete(d.id);
  if (n.parent != null) { const p = node(n.parent); if (p) p.children = p.children.filter(c => c !== n.id); }
  for (const c of S.clips) c.tracks = c.tracks.filter(t => S.nodes.has(t.node));
  relax(grp); select(grp.id); toast('Skeleton added. Try a move in Animate, or tap Pose');
}
function transformNormals(nrm, m) {
  if (!nrm) return null; const nm = M.normalMat(m), o = new Float32Array(nrm.length);
  for (let v = 0; v < nrm.length; v += 3) { const x = nrm[v], y = nrm[v + 1], z = nrm[v + 2]; o.set(M.norm([nm[0] * x + nm[3] * y + nm[6] * z, nm[1] * x + nm[4] * y + nm[7] * z, nm[2] * x + nm[5] * y + nm[8] * z]), v); }
  return o;
}

// ================= lip sync =================
async function lipSync(file, cr) {
  const jawId = cr.rig.bones.find(b => /jaw/i.test(node(b)?.name || ''));
  if (!jawId) return toast('This character has no jaw joint. Use a Motion 3D character, an auto-rigged one, or a model with a bone named "jaw"');
  toast('Listening to the voice…');
  try {
    const ab = await file.arrayBuffer(), Ctx = window.AudioContext || window.webkitAudioContext, ctx = new Ctx();
    const buf = await new Promise((res, rej) => { const p = ctx.decodeAudioData(ab.slice(0), res, rej); if (p && p.then) p.then(res, rej); }); ctx.close?.();
    const data = buf.getChannelData(0), fps = 30, win = Math.floor(buf.sampleRate / fps), frames = Math.floor(data.length / win), env = [];
    for (let f = 0; f < frames; f++) { let s = 0; for (let i = f * win; i < (f + 1) * win; i++) s += data[i] * data[i]; env.push(Math.sqrt(s / win)); }
    const sorted = [...env].sort((a, b) => a - b), hi = sorted[Math.floor(sorted.length * 0.95)] || 1, floor = sorted[Math.floor(sorted.length * 0.25)] || 0;
    pushUndo();
    const jaw = node(jawId), rest = jaw.rest?.q || [0, 0, 0, 1], c = clip(), t0 = S.time;
    c.tracks = c.tracks.filter(t => !(t.node === jawId && t.path === 'q'));
    const tr = { node: jawId, path: 'q', times: [], values: [], eases: [] }; let v = 0;
    for (let f = 0; f < frames; f++) {
      const target = Math.max(0, Math.min(1, (env[f] - floor) / Math.max(1e-6, hi - floor)));
      v += (target - v) * (target > v ? 0.6 : 0.35);
      tr.times.push(t0 + f / fps); tr.values.push(...M.qmul(rest, M.qaxis([1, 0, 0], v * 20 * M.DEG))); tr.eases.push('linear');
    }
    c.tracks.push(tr); c.dur = Math.max(c.dur, t0 + buf.duration);
    const reader = new FileReader();
    reader.onload = () => { S.audio = { name: file.name, src: reader.result, start: t0 }; setAudio(); dirty(); buildAnimate(); };
    reader.readAsDataURL(file);
    renderTimeline(); toast('Lip sync ready: ' + buf.duration.toFixed(1) + ' s of voice. Press play');
  } catch (e) { console.error(e); toast('Could not read that audio file'); }
}
function setAudio() { if (audioEl) audioEl.pause(); audioEl = S.audio ? new Audio(S.audio.src) : null; }

// ================= save / open / autosave =================
function b64(arr) { const u = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(s, T) { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new T(u.buffer); }
const ENC = new WeakMap();
function serialize() {
  const used = new Set([...S.nodes.values()].map(n => n.geo).filter(Boolean)), usedT = new Set([...S.nodes.values()].map(n => n.mat.tex).filter(Boolean));
  const geos = [...S.geos].filter(([id]) => used.has(id)).map(([id, g]) => {
    if (ENC.has(g)) return { id, ...ENC.get(g) };
    const o = { name: g.name }; for (const k of ['positions', 'normals', 'uvs', 'colors', 'joints', 'weights']) if (g[k]) o[k] = b64(g[k]); o.indices = b64(g.indices);
    ENC.set(g, o); return { id, ...o };
  });
  return { app: 'Motion 3D', version: 2, nodes: JSON.parse(snapshot(true)).nodes, geos, texs: [...S.texs].filter(([id]) => usedT.has(id)).map(([id, t]) => ({ id, src: t.src })),
    clips: S.clips, clip: S.clip, env: S.env, cam: S.cam, camNode: S.camNode, audio: S.audio, autoKey: S.autoKey, fps: S.fps, playStart: S.playStart, projName: S.projName };
}
async function deserialize(o) {
  if (!o || !Array.isArray(o.nodes) || !Array.isArray(o.geos)) throw new Error('missing scene data');
  setPlaying(false); S.nodes.clear(); S.geos.clear(); S.texs.clear();
  for (const g of o.geos) { const k = { name: g.name, indices: unb64(g.indices, Uint32Array) }; for (const a of ['positions', 'normals', 'uvs', 'colors', 'joints', 'weights']) if (g[a]) k[a] = unb64(g[a], Float32Array); S.geos.set(g.id, k); S.nextGeo = Math.max(S.nextGeo, +g.id.slice(1) + 1); }
  for (const t of o.texs || []) { const im = new Image(); im.src = t.src; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); S.texs.set(t.id, { src: t.src, img: c, gl: R.makeTexture(c) }); S.nextTex = Math.max(S.nextTex, +t.id.slice(1) + 1); }
  for (const n of o.nodes) { S.nodes.set(n.id, { ...n, skin: n.skin ? { joints: n.skin.joints, ibm: Float32Array.from(n.skin.ibm) } : null }); S.nextId = Math.max(S.nextId, n.id + 1); }
  for (const n of S.nodes.values()) n.children = (n.children || []).filter(c => S.nodes.has(c));
  S.clips = o.clips?.length ? o.clips : [newClip()]; S.clip = Math.min(o.clip || 0, S.clips.length - 1);
  S.env = { ...DEFAULT_ENV, ...o.env }; S.cam = o.cam || S.cam; S.camNode = o.camNode ?? null; S.audio = o.audio || null; S.autoKey = o.autoKey ?? true; S.fps = o.fps || 24; S.playStart = o.playStart || 0; S.projName = o.projName || 'My Project'; $('projName').value = S.projName; setAudio();
  S.sel = null; S.time = 0; S.selKey = null; ensureCamera(); evalClip(); refreshAll(); undoStack.length = 0; redoStack.length = 0;
}
const idb = (mode, fn) => new Promise((res, rej) => {
  const r = indexedDB.open('motion3d', 1); r.onupgradeneeded = () => r.result.createObjectStore('p');
  r.onsuccess = () => { const tx = r.result.transaction('p', mode), st = tx.objectStore('p'), q = fn(st); tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error); };
  r.onerror = () => rej(r.error);
});
let saveTimer = 0;
function dirty() { $('saveDot')?.classList.add('dirty'); clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { idb('readwrite', st => st.put(serialize(), 'autosave')).then(() => $('saveDot')?.classList.remove('dirty')).catch(() => {}); } catch (e) {} }, 1500); }
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
$('fOpen').onchange = async () => { const f = $('fOpen').files[0]; $('fOpen').value = ''; if (!f) return; try { await deserialize(JSON.parse(await f.text())); toast(f.name + ' opened'); } catch (e) { toast('That is not a Motion 3D project'); } };

// ================= exporting =================
function exportGLB(asBlob) {
  updateWorld();
  const J = { asset: { version: '2.0', generator: 'Motion 3D' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [], materials: [], images: [], textures: [], samplers: [{}] };
  const chunks = []; let off = 0;
  const push = (arr, target) => { const pad = (4 - (arr.byteLength % 4)) % 4, u = new Uint8Array(arr.byteLength + pad); u.set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)); chunks.push(u); J.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: arr.byteLength, ...(target ? { target } : {}) }); off += u.length; return J.bufferViews.length - 1; };
  const accessor = (arr, type, ct, count, mm) => { J.accessors.push({ bufferView: push(arr, ct === 5125 ? 34963 : 34962), componentType: ct, count, type, ...(mm || {}) }); return J.accessors.length - 1; };
  const texMap = new Map();
  for (const n of S.nodes.values()) {
    if (!n.geo || !visibleChain(n)) continue; const g = S.geos.get(n.geo); if (!g) continue;
    const vc = g.positions.length / 3, P = new Float32Array(g.positions.length), N = new Float32Array(g.positions.length);
    for (let v = 0; v < vc; v++) {
      let m = n.world;
      if (n.skin && g.joints) { m = new Float32Array(16); for (let k = 0; k < 4; k++) { const w = g.weights[v * 4 + k]; if (!w) continue; const j = g.joints[v * 4 + k], jn = node(n.skin.joints[j]); const bm = jn ? M.mul(jn.world, n.skin.ibm.subarray(j * 16, j * 16 + 16)) : M.ident(); for (let e = 0; e < 16; e++) m[e] += bm[e] * w; } }
      P.set(M.xform(m, [g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2]]), v * 3);
      if (g.normals) N.set(M.norm(M.xformDir(m, [g.normals[v * 3], g.normals[v * 3 + 1], g.normals[v * 3 + 2]])), v * 3);
    }
    let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let v = 0; v < P.length; v += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], P[v + c]); mx[c] = Math.max(mx[c], P[v + c]); }
    const attrs = { POSITION: accessor(P, 'VEC3', 5126, vc, { min: mn, max: mx }), NORMAL: accessor(N, 'VEC3', 5126, vc) };
    if (g.uvs) attrs.TEXCOORD_0 = accessor(g.uvs, 'VEC2', 5126, vc);
    if (g.colors) attrs.COLOR_0 = accessor(g.colors.map(x => Math.pow(x, 2.2)), 'VEC4', 5126, vc);
    const c = M.hexToRgb(n.mat.color).map(v => Math.pow(v, 2.2)), mat = { name: n.name, pbrMetallicRoughness: { baseColorFactor: [...c, n.mat.alpha ?? 1], metallicFactor: n.mat.metal, roughnessFactor: n.mat.rough }, doubleSided: true };
    if (n.mat.tex && g.uvs) {
      if (!texMap.has(n.mat.tex)) { const src = S.texs.get(n.mat.tex).src, bin = atob(src.split(',')[1]), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); J.images.push({ bufferView: push(u), mimeType: 'image/png' }); J.textures.push({ source: J.images.length - 1, sampler: 0 }); texMap.set(n.mat.tex, J.textures.length - 1); }
      mat.pbrMetallicRoughness.baseColorTexture = { index: texMap.get(n.mat.tex) }; mat.alphaMode = 'MASK';
    }
    J.materials.push(mat);
    J.meshes.push({ name: n.name, primitives: [{ attributes: attrs, indices: accessor(g.indices, 'SCALAR', 5125, g.indices.length), material: J.materials.length - 1 }] });
    J.nodes.push({ name: n.name, mesh: J.meshes.length - 1 }); J.scenes[0].nodes.push(J.nodes.length - 1);
  }
  if (!J.meshes.length) { toast('Nothing to export'); return null; }
  for (const k of ['images', 'textures']) if (!J[k].length) delete J[k];
  if (!J.textures) delete J.samplers;
  const binLen = chunks.reduce((s, c) => s + c.length, 0); J.buffers.push({ byteLength: binLen });
  const js = new TextEncoder().encode(JSON.stringify(J)), jp = (4 - js.length % 4) % 4, jsonU = new Uint8Array(js.length + jp).fill(32); jsonU.set(js);
  const total = 12 + 8 + jsonU.length + 8 + binLen, out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true); dv.setUint32(12, jsonU.length, true); dv.setUint32(16, 0x4E4F534A, true); out.set(jsonU, 20);
  let p = 20 + jsonU.length; dv.setUint32(p, binLen, true); dv.setUint32(p + 4, 0x004E4942, true); p += 8; for (const c of chunks) { out.set(c, p); p += c.length; }
  if (asBlob) return new Blob([out], { type: 'model/gltf-binary' });
  download(new Blob([out], { type: 'model/gltf-binary' }), (S.projName || 'motion3d-scene') + '.glb'); toast('Scene saved as GLB (in its current pose)');
}
function renderPNG() {
  const d = buildDraw(true), m = matrices(), env = envForRender(); env.grid = false;
  R.render({ ...m, items: d.items, overlay: [], env }); canvas.toBlob(b => b && download(b, 'motion3d-picture.png'), 'image/png');
}
let recording = null;
function startRecording() {
  const [w, h] = $('vidSize').value.split('x').map(Number), fps = +$('vidFps').value;
  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) return toast('This browser cannot record video. Try Chrome or the latest Safari.');
  $('dVideo').close(); ensureCamera(); setPlaying(false);
  if (!clip().tracks.some(t => t.node === S.camNode) && !S.camView) camFromFree();
  const types = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'], type = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
  const stream = canvas.captureStream(fps);
  if (audioEl && audioEl.captureStream) { try { audioEl.captureStream().getAudioTracks().forEach(t => stream.addTrack(t)); } catch (e) {} }
  const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: Math.round(w * h * fps * 0.25) });
  const chunks = []; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.onerror = () => { toast('Recording failed on this browser'); setPlaying(false); };
  rec.onstop = () => {
    if (rec._done) return; rec._done = true; recording = null; aspectOverride = null; resize();
    const mt = rec.mimeType || type || 'video/webm', ext = mt.includes('mp4') ? 'mp4' : 'webm';
    download(new Blob(chunks, { type: mt }), `motion3d-${w}x${h}.${ext}`); toast('Video saved (' + ext.toUpperCase() + ')');
  };
  recording = rec; canvas.width = w; canvas.height = h; aspectOverride = w / h;
  S.time = 0; evalClip(); setPlaying(true); rec.start(250); toast('Recording… press pause to stop early');
}
function finishRecording(r) { try { r.state !== 'inactive' ? r.stop() : r.onstop(); } catch (e) { r.onstop(); } }
$('vidGo').onclick = startRecording; $('vidCancel').onclick = () => $('dVideo').close();

// ================= command console =================
const findNode = name => [...S.nodes.values()].find(n => n.name === name) || null;
function findAsset(name) { for (const [cat, items] of Object.entries(G.ASSETS)) for (const k of Object.keys(items)) if (k.toLowerCase() === String(name).toLowerCase()) return [cat, k]; return null; }
function run(cmds) {
  const log = []; if (!Array.isArray(cmds)) cmds = [cmds]; pushUndo(); setPlaying(false);
  for (const c of cmds) {
    try {
      if (c.clear) { S.nodes.clear(); S.clips = [newClip()]; S.clip = 0; S.camNode = null; S.sel = null; ensureCamera(); log.push('cleared'); }
      if (c.add) { const a = findAsset(c.add); if (!a) throw new Error('No asset "' + c.add + '"'); const n = addAsset(a[0], a[1], c.at || [0, 0, 0]); applyProps(n, c); log.push('added ' + n.name); }
      if (c.character) { const n = addCharacter({ ...c.character, at: c.at }); applyProps(n, c); log.push('added character ' + n.name); }
      if (c.set) { const n = findNode(c.set.name); if (!n) throw new Error('No object "' + c.set.name + '"'); applyProps(n, c.set); if (c.set.time !== undefined) { S.time = c.set.time; keyNow(n, true); } log.push('set ' + n.name); }
      if (c.pose) { const ch = findNode(c.pose.character); if (!ch || !ch.rig) throw new Error('No character "' + c.pose.character + '"'); const b = boneMap(ch)[c.pose.bone]; if (!b) throw new Error('No joint "' + c.pose.bone + '"'); if (c.pose.r) b.q = M.qmul(b.rest?.q || [0, 0, 0, 1], M.qfromEuler(c.pose.r)); if (c.pose.time !== undefined) { S.time = c.pose.time; setKey(b, 'q', S.time, c.pose.ease || 'smooth'); } log.push('posed ' + b.name); }
      if (c.animate) { const nm = c.animate.character || c.animate.object, ch = findNode(nm); if (!ch) throw new Error('No "' + nm + '"'); Object.assign(S.opts, { speed: c.animate.speed || 1, steps: c.animate.steps || 4, seconds: c.animate.seconds || 4 }); if (c.animate.time !== undefined) S.time = c.animate.time; if (ch.rig && A.CHAR_PRESETS[c.animate.move]) applyCharPreset(ch, c.animate.move); else if (A.OBJ_PRESETS[c.animate.move]) applyObjPreset(ch, c.animate.move); else throw new Error('No move "' + c.animate.move + '"'); setPlaying(false); log.push('animated ' + ch.name + ': ' + c.animate.move); }
      if (c.select) select(findNode(c.select)?.id ?? null);
      if (c.env) { Object.assign(S.env, c.env); buildWorld(); }
      if (c.camera) { const k = c.camera; if (k.target) S.cam.target = k.target; if (k.dist) S.cam.dist = k.dist; if (k.yaw !== undefined) S.cam.yaw = k.yaw * M.DEG; if (k.pitch !== undefined) S.cam.pitch = k.pitch * M.DEG; ensureCamera(); camFromFree(); if (k.key !== undefined) { S.time = k.key; keyNow(camNode(), true); } log.push('camera set'); }
      if (c.duration) clip().dur = c.duration;
      if (c.time !== undefined && !c.set && !c.pose && !c.animate && !c.camera) S.time = c.time;
    } catch (e) { log.push('error: ' + e.message); }
  }
  S.time = 0; evalClip(); refreshAll(); return log;
}
function applyProps(n, c) {
  if (c.at && n.parent == null) n.t = [...c.at]; if (c.t) n.t = [...c.t];
  if (c.r || c.rot) n.q = M.qfromEuler(c.r || c.rot);
  if (c.s !== undefined || c.scale !== undefined) { const s = c.s ?? c.scale; n.s = Array.isArray(s) ? [...s] : [s, s, s]; }
  if (c.rename) n.name = c.rename; if (c.name && c.add) n.name = c.name;
  if (c.color) for (const k of [n, ...descendants(n)]) if (k.geo) k.mat.color = c.color;
}
window.studio = { run, state: S, select, serialize, load: deserialize, exportGLB, renderPNG, screenOf: id => { updateWorld(); return project(wpos(node(id))); }, pick: (x, y) => pickAt(x, y), canvasInfo: () => [canvas.width, canvas.height, rect().width, rect().height, rect().left, rect().top] };
let toastT = 0;
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 3400); }
function refreshAll() { refreshTree(); refreshProps(); buildAnimate(); refreshClips(); buildWorld(); renderTimeline(); ctx.onRefresh?.forEach(f => f()); hint(); dirty(); }
addEventListener('keydown', e => {
  if (e.target.matches('input,textarea,select') || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); (e.shiftKey ? $('bRedo') : $('bUndo')).click(); }
  else if (k === 'g') setTool('move'); else if (k === 'r') setTool('rotate'); else if (k === 's' && !e.ctrlKey && !e.metaKey) setTool('scale');
  else if (k === 'delete' || k === 'backspace') { if (S.selKey && $('keybar').classList.contains('on')) $('keyDel').click(); else { const n = node(S.sel); if (n) { pushUndo(); if (deleteNode(n) !== false) select(null); } } }
  else if (k === ' ') { e.preventDefault(); $('play').click(); } else if (k === 'k' || k === 'i') $('bKey').click(); else if (k === 'f') focusSel(); else if (k === 'p') setPose(!S.pose);
});
function starterScene() {
  addAsset('Nature', 'Grass ground', [0, 0, 0]);
  addCharacter({ name: 'Tunde', at: [0, 0, 0] });
  addAsset('Buildings', 'House', [-5, 0, -7]); addAsset('Nature', 'Tree', [5, 0, -5]);
  S.cam = { target: [0, 1.1, 0], dist: 7, yaw: 0.5, pitch: 0.2 }; ensureCamera(); camFromFree();
}


// ================= menus (top bar + viewport header) =================
function closeMenus() { document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open')); }
document.querySelectorAll('.menu').forEach(m => {
  const b = m.querySelector('.mbtn'), d = m.querySelector('.drop');
  b.addEventListener('click', e => {
    e.stopPropagation(); const was = m.classList.contains('open'); closeMenus(); if (was) return;
    m.classList.add('open'); const r = b.getBoundingClientRect();
    d.style.left = Math.min(r.left, innerWidth - 240) + 'px'; d.style.top = r.bottom + 4 + 'px'; d.style.maxHeight = (innerHeight - r.bottom - 12) + 'px'; d.style.overflowY = 'auto';
  });
  d.addEventListener('click', e => { const x = e.target.closest('button'); if (!x) return; closeMenus(); if (x.dataset.act) fileAction(x.dataset.act); });
});
document.addEventListener('pointerdown', e => { if (!e.target.closest('.menu')) closeMenus(); });
function confirmBox(title, text) {
  return new Promise(res => {
    $('cfTitle').textContent = title; $('cfText').textContent = text; const d = $('dConfirm');
    const done = v => { d.close(); res(v); }; $('cfYes').onclick = () => done(true); $('cfNo').onclick = () => done(false); d.oncancel = () => res(false); d.showModal();
  });
}
function info(title, html) { $('infoTitle').textContent = title; $('infoBody').innerHTML = html; $('infoOk').onclick = () => $('dInfo').close(); $('dInfo').showModal(); }
async function fileAction(a) {
  if (a === 'new') { if (!(await confirmBox('Start a new scene?', 'Your current scene stays in Undo until you leave the page. Save it first if you want to keep it.'))) return; pushUndo(); setPlaying(false); S.nodes.clear(); S.clips = [newClip()]; S.clip = 0; S.time = 0; S.audio = null; setAudio(); S.sel = null; S.camNode = null; starterScene(); refreshAll(); hideHome(); toast('New scene'); }
  if (a === 'open') $('fOpen').click();
  if (a === 'save') ctx.saveProject();
  if (a === 'asset') ctx.saveAsset?.();
  if (a === 'import') $('fImport').click();
  if (a === 'exportglb') exportGLB();
  if (a === 'exportstl') ctx.exportSTL?.();
  if (a === 'blendopen' || a === 'blendsave' || a === 'fbx') ctx.blender?.(a);
  if (a === 'undo') $('bUndo').click(); if (a === 'redo') $('bRedo').click();
  if (a === 'dup') { const n = node(S.sel); if (n) { pushUndo(); const c = duplicate(n, n.parent); if (c) { c.t[0] += 1.2; select(c.id, true); } } }
  if (a === 'del') { const n = node(S.sel); if (n && await confirmBox('Delete ' + n.name + '?', 'You can bring it back with Undo.')) { pushUndo(); if (deleteNode(n) !== false) select(null); } }
  if (a === 'deselect') select(null);
  if (a === 'png') renderPNG();
  if (a === 'video') $('dVideo').showModal();
  if (a === 'render') setWorkspace('render');
  if (a === 'preview') ctx.togglePreview?.(true);
  if (a === 'timeline') ctx.toggleTimeline?.();
  if (a === 'full') document.body.classList.toggle('full');
  if (a === 'mode') setUIMode(!document.body.classList.contains('simple'));
  if (a === 'home') showHome();
  if (a === 'keys') info('Keyboard shortcuts', '<p>Space: play / pause · K: key · G / R / S: move / rotate / scale · F: focus · P: pose mode · Delete: delete · Ctrl+Z / Ctrl+Shift+Z: undo / redo · [ and ]: brush size (sculpt)</p>');
  if (a === 'about') info('Motion 3D Studio', '<p>Your own 3D animation studio. Everything runs in your browser on code written for Motion 3D: renderer, sculpting, rigging, lip sync and image-to-3D. Opening and saving real .blend files uses the Motion 3D Blender bridge on your computer.</p>');
}
$('fOpen').onchange = async () => { const f = $('fOpen').files[0]; $('fOpen').value = ''; if (!f) return; try { await deserialize(JSON.parse(await f.text())); hideHome(); toast(f.name + ' opened'); } catch (e) { toast('That is not a Motion 3D project'); } };
$('fImport').onchange = () => { const files = [...$('fImport').files]; $('fImport').value = ''; hideHome(); if (files.some(f => /\.stl$/i.test(f.name)) && !files.some(f => /\.(glb|gltf|obj)$/i.test(f.name))) ctx.importSTL(files.find(f => /\.stl$/i.test(f.name))); else importFiles(files); };
$('projName').oninput = e => { S.projName = e.target.value || 'My Project'; dirty(); };

// ================= Simple / Advanced =================
function setUIMode(simple) {
  document.body.classList.toggle('simple', simple); $('bMode').textContent = simple ? 'Simple' : 'Advanced';
  try { localStorage.setItem('m3d.simple', simple ? '1' : '0'); } catch (e) {}
  renderTimeline();
}
$('bMode').onclick = () => setUIMode(!document.body.classList.contains('simple'));

// ================= workspaces =================
function setMode(m) {
  if (m === S.mode) return;
  if (S.mode === 'sculpt' && m !== 'sculpt') ctx.exitSculpt?.();
  if (m === 'pose') { setPose(true); }
  else { if (S.pose) setPose(false); S.mode = m; if (m === 'sculpt' && !ctx.enterSculpt?.()) { S.mode = 'object'; } }
  $('modeSel').value = S.mode; document.body.dataset.mode = S.mode; hint();
}
$('modeSel').onchange = e => setMode(e.target.value);
function setWorkspace(ws) {
  S.ws = ws; document.body.dataset.ws = ws; hideHome();
  const want = { sculpt: 'sculpt', rigging: 'pose' }[ws] || (S.mode === 'sculpt' || S.mode === 'pose' ? 'object' : S.mode);
  setMode(want);
  const tab = { layout: 'object', modeling: 'object', sculpt: 'sculpt', img3d: 'img3d', rigging: 'animate', animation: 'animate', camera: 'camera', render: 'render' }[ws];
  if (tab) showTab(tab);
  if (ws === 'script') showRight('script'); else if (ws === 'ai') showRight('ai');
  $('addDrawer').classList.toggle('open', ws === 'modeling');
  if (ws === 'animation' || ws === 'rigging') ctx.toggleTimeline?.(true);
  if (ws === 'camera') ctx.togglePreview?.(true);
  if (ws === 'animation') { const n = node(S.sel); if (!n || !charRoot(n)) { const c = roots().find(r => r.rig); if (c) select(c.id, true); } }
  requestAnimationFrame(() => { resize(); renderTimeline(); });
  hint();
}
document.querySelectorAll('#wstabs [data-ws]').forEach(b => b.onclick = () => setWorkspace(b.dataset.ws));
document.querySelectorAll('#tools [data-goto]').forEach(b => b.onclick = () => setWorkspace(b.dataset.goto));
document.querySelectorAll('#tools [data-panel]').forEach(b => b.onclick = () => showTab(b.dataset.panel));
$('tAdd').onclick = () => $('addDrawer').classList.toggle('open');
$('olAdd').onclick = () => $('addDrawer').classList.add('open');
$('vhAdd').onclick = () => $('addDrawer').classList.toggle('open');
$('drClose').onclick = () => $('addDrawer').classList.remove('open');

// ================= start screen =================
function hideHome() { $('home').classList.add('gone'); requestAnimationFrame(() => { resize(); renderTimeline(); }); }
function showHome() { $('home').classList.remove('gone'); }
$('bHome').onclick = showHome;
$('home').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'hContinue') { hideHome(); return; }
  if (b.dataset.ws) { setWorkspace(b.dataset.ws); if (b.dataset.ws === 'animation') toast('Tap a move in the Animate panel, e.g. Walk'); }
  if (b.dataset.act) fileAction(b.dataset.act);
});

// ================= shared context for modules (and Claude's tools) =================
Object.assign(ctx, {
  $, esc, R, M, G, A, canvas, node, roots, descendants, charRoot, topOf, isBone, addNode, regGeo, regTex, uniqueName, boneMap,
  select, refreshAll, refreshTree, refreshProps, renderTimeline, updateTimeUI, toast, info, confirmBox, pushUndo, dirty, hint,
  matrices, updateWorld, wpos, wquat, project, rayFrom, rayPlane, buildDraw, envForRender, bounds, focusSel, resize,
  setPlaying, togglePlay, evalClip, keyNow, setKey, clip, camNode, ensureCamera, camFromFree, freeFromCam, setCamView, lensFov, freeEye,
  applyCharPreset, applyObjPreset, addAsset, addCharacter, addImported, importFiles, rigExisting, lipSync, setPose, setTool, setMode, setWorkspace,
  showTab, showRight, spawnPoint, fileImage, deleteNode, duplicate, serialize, deserialize, exportGLB, renderPNG, run, download, idb, starterScene, hideHome, showHome,
  computeNormals: G.computeNormals, afterEdit, relax, closeSheetOnPhone, get recording() { return recording; }, playStop: () => playStopAt,
});
ctx.onRefresh = [];
window.studio = Object.assign(window.studio || {}, { ctx });

// ================= start =================
async function start() {
  try { setUIMode(localStorage.getItem('m3d.simple') !== '0'); } catch (e) { setUIMode(true); }
  for (const mod of [Timeline, Viewport, Camera, Sculpt, Modeling, Animation, Sheet, AI, Script, Project]) { try { mod.init(ctx); } catch (e) { console.error('module failed', e); } }
  buildWorld();
  const url = new URLSearchParams(location.search).get('project'); let loaded = false;
  if (url && /^[\w\-./]+$/.test(url) && !url.includes('..')) { try { await deserialize(await (await fetch(url)).json()); loaded = true; hideHome(); toast('Opened ' + url); } catch (e) { toast('Could not open ' + url); } }
  if (!loaded) { try { const saved = await idb('readonly', st => st.get('autosave')); if (saved && saved.version === 2 && saved.nodes?.length) { await deserialize(saved); loaded = true; } } catch (e) {} }
  if (!loaded) { starterScene(); $('hContinue').textContent = 'Open the sample scene'; }
  ensureCamera(); updateWorld(); refreshAll(); resize(); requestAnimationFrame(frame);
}
start();
