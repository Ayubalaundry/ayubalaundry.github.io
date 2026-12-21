// Motion 3D Studio — application (own code, no outside libraries).
import * as M from './math.js';
import { Renderer } from './gl.js';
import * as G from './geo.js';
import { loadGLTF, loadOBJ } from './loaders.js';
import * as I3 from './img3d.js';
import { autoRig } from './rig.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const canvas = $('c');
let R;
try { R = new Renderer(canvas); } catch (e) { document.body.innerHTML = '<p style="padding:20px">Motion 3D needs WebGL2. Please open it in an up-to-date Chrome, Safari or Edge. (' + esc(e.message) + ')</p>'; throw e; }

// ---------------- state ----------------
const DEFAULT_ENV = { background: '#1b1c21', sky: '#c9d6ea', ground: '#5a5650', sunColor: '#fff4e0', sunPower: 2.6, sunAngle: 35, sunHeight: 50, ambient: 0.55, shadows: true, grid: true, fov: 40 };
const S = {
  nodes: new Map(), geos: new Map(), texs: new Map(), nextId: 1, nextGeo: 1, nextTex: 1,
  clips: [], clip: 0, time: 0, playing: false, sel: null, tool: 'view', axis: 'free', pose: false,
  env: { ...DEFAULT_ENV }, audio: null,
  cam: { target: [0, 1, 0], dist: 9, yaw: 0.6, pitch: 0.3 },
};
const newClip = (name = 'Main animation', dur = 5) => ({ name, tracks: [], dur });
S.clips.push(newClip());

const defMat = () => ({ color: '#d9d9de', alpha: 1, rough: 0.6, metal: 0, tex: null });
function regGeo(g) { const id = 'g' + S.nextGeo++; S.geos.set(id, g); return id; }
function regTex(img) {
  const lim = Math.min(2048, R.maxTex), k = Math.min(1, lim / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k)); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const id = 't' + S.nextTex++; S.texs.set(id, { src: c.toDataURL('image/png'), img: c, gl: R.makeTexture(c) }); return id;
}
function addNode(o) {
  const n = { id: o.id ?? S.nextId++, name: o.name || 'Object', kind: o.kind || 'mesh', parent: o.parent ?? null, children: [],
    t: o.t ? [...o.t] : [0, 0, 0], q: o.q ? [...o.q] : [0, 0, 0, 1], s: o.s ? [...o.s] : [1, 1, 1],
    geo: o.geo ?? null, mat: o.mat ? { ...defMat(), ...o.mat } : defMat(), skin: o.skin || null, visible: o.visible ?? true, rig: o.rig || null };
  S.nextId = Math.max(S.nextId, n.id + 1);
  S.nodes.set(n.id, n);
  if (n.parent != null) S.nodes.get(n.parent)?.children.push(n.id);
  return n;
}
const roots = () => [...S.nodes.values()].filter(n => n.parent == null);
const node = id => S.nodes.get(id);
function descendants(n, out = []) { for (const c of n.children) { const k = node(c); if (k) { out.push(k); descendants(k, out); } } return out; }
function charRoot(n) { // the group that owns a skeleton
  let k = n; while (k) { if (k.rig) return k; k = k.parent != null ? node(k.parent) : null; } return null;
}

// ---------------- undo ----------------
const undoStack = [], redoStack = [];
const BIG = []; // imported animation tracks and skin matrices are kept by reference, not copied into every undo step
const ref = o => { let i = BIG.indexOf(o); if (i < 0) { BIG.push(o); i = BIG.length - 1; } return { $ref: i }; };
const deref = o => o && o.$ref !== undefined ? BIG[o.$ref] : o;
function snapshot(full = false) {
  return JSON.stringify({ nodes: [...S.nodes.values()].map(n => ({ ...n, world: undefined, skin: n.skin ? { joints: n.skin.joints, ibm: full ? Array.from(n.skin.ibm) : ref(n.skin.ibm) } : null })),
    clips: S.clips.map(c => ({ ...c, tracks: c.tracks.map(t => t.imported && !full ? ref(t) : t) })), sel: S.sel, nextId: S.nextId });
}
function restore(js) {
  const o = JSON.parse(js); S.nodes.clear();
  for (const n of o.nodes) { const ib = deref(n.skin?.ibm); const k = { ...n, skin: n.skin ? { joints: n.skin.joints, ibm: ib instanceof Float32Array ? ib : Float32Array.from(ib) } : null }; S.nodes.set(k.id, k); }
  S.clips = o.clips.map(c => ({ ...c, tracks: c.tracks.map(deref) })); S.clip = Math.min(S.clip, S.clips.length - 1); S.sel = S.nodes.has(o.sel) ? o.sel : null; S.nextId = o.nextId;
  refreshAll();
}
function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 60) undoStack.shift(); redoStack.length = 0; dirty(); }
$('bUndo').onclick = () => { if (!undoStack.length) return toast('Nothing to undo'); redoStack.push(snapshot()); restore(undoStack.pop()); };
$('bRedo').onclick = () => { if (!redoStack.length) return toast('Nothing to redo'); undoStack.push(snapshot()); restore(redoStack.pop()); };

// ---------------- world matrices ----------------
function updateWorld() {
  const rec = (n, pm) => { n.world = M.mul(pm, M.compose(n.t, n.q, n.s)); for (const c of n.children) { const k = node(c); if (k) rec(k, n.world); } };
  for (const r of roots()) rec(r, M.ident());
}
function visibleChain(n) { let k = n; while (k) { if (!k.visible) return false; k = k.parent != null ? node(k.parent) : null; } return true; }

// ---------------- camera ----------------
function camEye() {
  const c = S.cam, cp = Math.cos(c.pitch);
  return [c.target[0] + c.dist * cp * Math.sin(c.yaw), c.target[1] + c.dist * Math.sin(c.pitch), c.target[2] + c.dist * cp * Math.cos(c.yaw)];
}
let aspectOverride = null;
function matrices() {
  const w = canvas.width, h = canvas.height, eye = camEye();
  return { view: M.lookAt(eye, S.cam.target), proj: M.perspective(S.env.fov * M.DEG, aspectOverride || w / h, 0.05, 2000), cam: eye };
}

// ---------------- scene → draw list ----------------
const markerGeo = G.single(G.sphere(1, 16, 10), 'marker', '#ffffff');
let pulse = 0;
function buildDraw() {
  updateWorld();
  const items = [], overlay = [], selSet = new Set();
  if (S.sel != null && node(S.sel)) { selSet.add(S.sel); for (const d of descendants(node(S.sel))) selSet.add(d.id); }
  const glow = 0.12 + 0.08 * Math.sin(pulse);
  for (const n of S.nodes.values()) {
    if (!n.geo || !visibleChain(n)) continue;
    const g = S.geos.get(n.geo); if (!g) continue;
    const c = M.hexToRgb(n.mat.color);
    let bones = null, model = n.world;
    if (n.skin && g.joints) {
      bones = new Float32Array(n.skin.joints.length * 16);
      n.skin.joints.forEach((j, k) => { const jn = node(j); bones.set(jn ? M.mul(jn.world, n.skin.ibm.subarray(k * 16, k * 16 + 16)) : M.ident(), k * 16); });
      model = M.ident();
    }
    const t = n.mat.tex ? S.texs.get(n.mat.tex) : null;
    items.push({ id: n.id, geo: g, model, bones, color: [c[0], c[1], c[2], n.mat.alpha ?? 1], rough: n.mat.rough, metal: n.mat.metal, tex: t ? t.gl : null, blend: !!n.mat.blend || (n.mat.alpha ?? 1) < 0.99,
      emit: selSet.has(n.id) && !S.pose ? [glow, glow * 0.35, 0] : null });
  }
  // joint markers in pose mode
  if (S.pose) {
    const ch = S.sel != null ? charRoot(node(S.sel)) : null;
    const chars = ch ? [ch] : roots().filter(r => r.rig);
    for (const cr of chars) for (const bid of cr.rig.bones) {
      const b = node(bid); if (!b) continue;
      const p = [b.world[12], b.world[13], b.world[14]], r = cr.rig.size * (b.id === S.sel ? 0.022 : 0.014);
      overlay.push({ id: b.id, geo: markerGeo, model: M.compose(p, [0, 0, 0, 1], [r, r, r]), color: b.id === S.sel ? [1, 0.2, 0.1, 1] : [1, 0.75, 0.1, 1], rough: 1, metal: 0, emit: [0.6, 0.3, 0] });
    }
  }
  return { items, overlay };
}

// ---------------- render loop ----------------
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
    background: M.hexToRgb(e.background), shadows: e.shadows, grid: e.grid && !recording, focus: S.cam.target, shadowRadius: Math.max(12, S.cam.dist * 1.6) };
}
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now; pulse += dt * 4;
  if (S.playing) {
    S.time += dt; const c = S.clips[S.clip];
    if (S.time >= c.dur) { if (recording) { S.time = c.dur; stopRecording(); } else { S.time = 0; if (audioEl) { audioEl.currentTime = 0; audioEl.play().catch(() => {}); } } }
    evalClip(); updateTimeUI(true, false);
  }
  const d = buildDraw(), m = matrices();
  R.render({ ...m, items: d.items, overlay: d.overlay, env: envForRender() });
  requestAnimationFrame(frame);
}

// ---------------- animation ----------------
const clip = () => S.clips[S.clip];
function sample(tr, t) {
  const T = tr.times, n = tr.path === 'q' ? 4 : 3, V = tr.values;
  const at = k => V.slice(k * n, k * n + n);
  if (t <= T[0]) return at(0); if (t >= T[T.length - 1]) return at(T.length - 1);
  let lo = 0, hi = T.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
  if (tr.step) return at(lo);
  const f = (t - T[lo]) / (T[hi] - T[lo] || 1), a = at(lo), b = at(hi);
  if (tr.path === 'q') return M.qslerp(a, b, f);
  const e = f * f * (3 - 2 * f), k = tr.imported ? f : e;
  return a.map((v, i) => v + (b[i] - v) * k);
}
function evalClip() { for (const tr of clip().tracks) { const n = node(tr.node); if (n && tr.times.length) n[tr.path] = sample(tr, S.time); } }
function setKey(n, path, t = S.time) {
  const c = clip(); let tr = c.tracks.find(k => k.node === n.id && k.path === path);
  if (!tr) { tr = { node: n.id, path, times: [], values: [] }; c.tracks.push(tr); }
  const size = path === 'q' ? 4 : 3, v = n[path];
  let i = tr.times.findIndex(x => Math.abs(x - t) < 1 / 48);
  if (i >= 0) { tr.values.splice(i * size, size, ...v); return; }
  i = tr.times.findIndex(x => x > t); if (i < 0) i = tr.times.length;
  tr.times.splice(i, 0, t); tr.values.splice(i * size, 0, ...v);
}
function delKey(n, t = S.time) {
  for (const tr of clip().tracks) if (tr.node === n.id) {
    const size = tr.path === 'q' ? 4 : 3, i = tr.times.findIndex(x => Math.abs(x - t) < 1 / 48);
    if (i >= 0) { tr.times.splice(i, 1); tr.values.splice(i * size, size); }
  }
  clip().tracks = clip().tracks.filter(tr => tr.times.length);
}
function keySelected() {
  const n = node(S.sel); if (!n) return toast('Select an object or joint first');
  pushUndo();
  const cr = charRoot(n);
  if (cr && (n === cr || !n.rig && n.kind !== 'bone')) { for (const b of cr.rig.bones) if (node(b)) setKey(node(b), 'q'); setKey(cr, 't'); setKey(cr, 'q'); toast('Whole pose keyed at ' + S.time.toFixed(2) + ' s'); }
  else { setKey(n, 't'); setKey(n, 'q'); setKey(n, 's'); toast('Key added at ' + S.time.toFixed(2) + ' s'); }
  updateTimeUI();
}
$('bKey').onclick = keySelected;
$('bDelKey').onclick = () => { const n = node(S.sel); if (!n) return; pushUndo(); const cr = charRoot(n); for (const k of cr && n === cr ? [cr, ...cr.rig.bones.map(node).filter(Boolean)] : [n]) delKey(k); updateTimeUI(); };
let audioEl = null;
function setPlaying(p) {
  if (!p && recording) { const r = recording; recording = null; S.playing = false; finishRecording(r); }
  S.playing = p; $('bPlay').textContent = p ? '❚❚' : '▶'; $('bPlay').setAttribute('aria-label', p ? 'Pause' : 'Play');
  if (audioEl) { if (p) { audioEl.currentTime = S.time; audioEl.play().catch(() => {}); } else audioEl.pause(); }
}
$('bPlay').onclick = () => setPlaying(!S.playing);
$('scrub').oninput = e => { setPlaying(false); S.time = e.target.value / 1000 * clip().dur; evalClip(); updateTimeUI(false); };
$('dur').onchange = e => { clip().dur = Math.max(0.5, +e.target.value || 5); updateTimeUI(); dirty(); };
$('clipSel').onchange = e => { stopRecording(); S.clip = +e.target.value; S.time = 0; evalClip(); updateTimeUI(); };
function updateTimeUI(moveSlider = true, ticks = true) {
  const c = clip(); $('time').textContent = S.time.toFixed(2) + ' s';
  if (moveSlider) $('scrub').value = Math.round(S.time / c.dur * 1000);
  if (document.activeElement !== $('dur')) $('dur').value = c.dur;
  if (!ticks) return;
  const n = node(S.sel), times = new Set();
  if (n) { const cr = charRoot(n), ids = new Set(cr && n === cr ? [cr.id, ...cr.rig.bones] : [n.id]); for (const tr of c.tracks) if (ids.has(tr.node)) tr.times.forEach(t => times.add(t.toFixed(3))); }
  $('ticks').innerHTML = [...times].map(t => `<i style="left:${Math.min(100, t / c.dur * 100)}%"></i>`).join('');
}
function refreshClips() { $('clipSel').innerHTML = S.clips.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join(''); $('clipSel').value = S.clip; }

// ---------------- input: orbit / pan / zoom / transform / pick ----------------
const ptrs = new Map(); let gesture = null;
const view = $('view');
function rayFrom(px, py) {
  const r = canvas.getBoundingClientRect(), x = (px - r.left) / r.width * 2 - 1, y = -((py - r.top) / r.height * 2 - 1);
  const m = matrices(), inv = M.invert(M.mul(m.proj, m.view));
  const p = (z) => { const v = [x, y, z, 1], o = [0, 0, 0, 0]; for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) o[i] += inv[k * 4 + i] * v[k]; return [o[0] / o[3], o[1] / o[3], o[2] / o[3]]; };
  const a = p(-1), b = p(1); return { o: a, d: M.norm(M.sub(b, a)) };
}
function rayPlaneY(ray, y) { if (Math.abs(ray.d[1]) < 1e-5) return null; const t = (y - ray.o[1]) / ray.d[1]; return t > 0 ? M.add(ray.o, M.scl(ray.d, t)) : null; }
view.addEventListener('pointerdown', e => {
  view.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  $('menuFile').classList.remove('open');
  if (ptrs.size === 1) {
    gesture = { type: 'one', sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, t0: performance.now(), button: e.button, moved: false, undone: false };
    const n = node(S.sel);
    if (n && S.tool !== 'view' && e.button === 0) { if (S.playing) setPlaying(false); gesture.edit = true; gesture.start = { t: [...n.t], q: [...n.q], s: [...n.s] }; gesture.wy = n.world ? n.world[13] : 0; gesture.hit0 = rayPlaneY(rayFrom(e.clientX, e.clientY), gesture.wy); }
  } else if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()]; gesture = { type: 'two', d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
});
view.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId) || !gesture) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const sc = 1 / Math.max(300, view.clientHeight);
  if (gesture.type === 'one') {
    const dx = e.clientX - gesture.lx, dy = e.clientY - gesture.ly; gesture.lx = e.clientX; gesture.ly = e.clientY;
    if (Math.hypot(e.clientX - gesture.sx, e.clientY - gesture.sy) > 5) gesture.moved = true;
    if (!gesture.moved) return;
    if (gesture.edit) return editDrag(e, dx, dy);
    if (gesture.button === 2 || gesture.button === 1 || e.shiftKey) pan(dx, dy);
    else { S.cam.yaw -= dx * 0.008; S.cam.pitch = Math.max(-1.5, Math.min(1.5, S.cam.pitch + dy * 0.008)); }
  } else if (gesture.type === 'two' && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    zoom(gesture.d / Math.max(1, d)); pan(mx - gesture.mx, my - gesture.my);
    gesture.d = d; gesture.mx = mx; gesture.my = my;
  }
  void sc;
});
const endPtr = e => {
  if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId);
  if (gesture && gesture.type === 'one' && !gesture.moved && performance.now() - gesture.t0 < 500 && e.type === 'pointerup') pickAt(e.clientX, e.clientY);
  if (gesture && gesture.edit && gesture.moved) { refreshProps(); dirty(); }
  if (ptrs.size === 0) gesture = null; else if (ptrs.size === 1) gesture = { type: 'one', moved: true, lx: [...ptrs.values()][0].x, ly: [...ptrs.values()][0].y, sx: 0, sy: 0, t0: 0 };
};
view.addEventListener('pointerup', endPtr); view.addEventListener('pointercancel', endPtr);
view.addEventListener('contextmenu', e => e.preventDefault());
view.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
function zoom(f) { S.cam.dist = Math.max(0.3, Math.min(400, S.cam.dist * f)); }
function pan(dx, dy) {
  const k = S.cam.dist * 0.0018, y = S.cam.yaw, right = [Math.cos(y), 0, -Math.sin(y)];
  const fwd = [-Math.sin(y) * Math.sin(S.cam.pitch), Math.cos(S.cam.pitch), -Math.cos(y) * Math.sin(S.cam.pitch)];
  S.cam.target = M.add(S.cam.target, M.add(M.scl(right, -dx * k), M.scl(fwd, dy * k)));
}
function editDrag(e, dx, dy) {
  const n = node(S.sel); if (!n) return;
  if (!gesture.undone) { pushUndo(); gesture.undone = true; }
  const ax = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[S.axis];
  const parentInv = n.parent != null ? M.invert(node(n.parent).world) : M.ident();
  if (S.tool === 'move') {
    let delta;
    if (S.axis === 'y') delta = [0, -dy * S.cam.dist * 0.0022, 0];
    else {
      const hit = rayPlaneY(rayFrom(e.clientX, e.clientY), gesture.wy);
      if (!hit || !gesture.hit0) return;
      delta = M.sub(hit, gesture.hit0); gesture.hit0 = hit;
      if (ax) delta = M.scl(ax, M.dot(delta, ax));
    }
    n.t = M.add(n.t, M.xformDir(parentInv, delta));
  } else if (S.tool === 'rotate') {
    const a = ax || [0, 1, 0], ang = (ax && S.axis !== 'y' ? dy : dx) * 0.012;
    n.q = M.qnorm(M.qmul(n.q, M.qaxis(a, ang)));
  } else if (S.tool === 'scale') {
    const f = Math.exp(-dy * 0.006);
    n.s = ax ? n.s.map((v, i) => ax[i] ? v * f : v) : n.s.map(v => v * f);
  }
  refreshPropsLive();
}
function pickAt(x, y) {
  const r = canvas.getBoundingClientRect(), dpr = canvas.width / r.width;
  const d = buildDraw(), m = matrices();
  const id = R.pick({ ...m, items: d.items, overlay: d.overlay }, (x - r.left) * dpr, (y - r.top) * dpr);
  let n = id ? node(id) : null;
  // tapping a mesh selects its top object (character / imported model) unless that is already selected
  if (n && n.kind !== 'bone') {
    let top = n; while (top.parent != null && node(top.parent).kind !== 'scene') top = node(top.parent);
    if (S.sel !== top.id && !descendants(top).some(k => k.id === S.sel)) n = top;
  }
  select(n ? n.id : null);
}
function select(id) {
  S.sel = id; refreshTree(); refreshProps(); updateTimeUI();
  const n = node(id); $('hudSel').textContent = n ? n.name + (n.kind === 'bone' ? ' (joint)' : '') : 'Nothing selected';
}
document.querySelectorAll('#tools button').forEach(b => b.onclick = () => {
  S.tool = b.dataset.tool; document.querySelectorAll('#tools button').forEach(x => x.classList.toggle('on', x === b));
  $('hudTool').textContent = { view: 'View: drag to orbit, pinch to zoom', move: 'Move: drag the selected object', rotate: 'Rotate: drag left/right', scale: 'Scale: drag up/down' }[S.tool];
});
$('axis').onchange = e => S.axis = e.target.value;
$('bPose').onclick = () => { S.pose = !S.pose; $('bPose').classList.toggle('on', S.pose); if (S.pose && S.tool === 'view') document.querySelector('#tools [data-tool=rotate]').click(); refreshTree(); toast(S.pose ? 'Pose mode: tap a joint dot, then drag to rotate it' : 'Pose mode off'); };
$('bFocus').onclick = () => focusSel();
function bounds(n) {
  updateWorld(); let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], any = false;
  for (const k of [n, ...descendants(n)]) {
    if (!k.geo) continue; const g = S.geos.get(k.geo); if (!g) continue;
    const step = Math.max(1, Math.floor(g.positions.length / 3 / 4000));
    for (let v = 0; v < g.positions.length / 3; v += step) {
      let m = k.world;
      if (k.skin && g.joints) { m = new Float32Array(16); for (let q = 0; q < 4; q++) { const w = g.weights[v * 4 + q]; if (!w) continue; const j = g.joints[v * 4 + q], jn = node(k.skin.joints[j]); const bm = jn ? M.mul(jn.world, k.skin.ibm.subarray(j * 16, j * 16 + 16)) : M.ident(); for (let e = 0; e < 16; e++) m[e] += bm[e] * w; } }
      const p = M.xform(m, [g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2]]); for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], p[c]); mx[c] = Math.max(mx[c], p[c]); } any = true; }
  }
  if (!any) { const p = [n.world[12], n.world[13], n.world[14]]; return { mn: M.sub(p, [0.5, 0.5, 0.5]), mx: M.add(p, [0.5, 0.5, 0.5]) }; }
  return { mn, mx };
}
function focusSel() {
  const n = node(S.sel); if (!n) { S.cam.target = [0, 1, 0]; S.cam.dist = 9; return; }
  const b = bounds(n); S.cam.target = M.scl(M.add(b.mn, b.mx), 0.5); S.cam.dist = Math.max(1.2, M.len(M.sub(b.mx, b.mn)) * 1.3);
}

// ---------------- panels ----------------
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
function showTab(t) { document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === t)); document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', p.id === 'p-' + t)); }
$('bPanel').onclick = () => $('side').classList.toggle('open');

function buildAssets() {
  let h = '<h3>Characters</h3><div class="lib"><button data-char="male">Man</button><button data-char="female">Woman</button><button data-char="elder">Elder</button></div>';
  h += '<div class="btns"><button class="red" data-act2="img3d">Image / sheet → 3D</button><button data-act2="import">Import model</button></div>';
  for (const [cat, items] of Object.entries(G.ASSETS)) h += `<h3>${esc(cat)}</h3><div class="lib">${Object.keys(items).map(k => `<button data-cat="${esc(cat)}" data-asset="${esc(k)}">${esc(k)}</button>`).join('')}</div>`;
  h += '<p class="note">Built-in pieces are simple blocks to lay out scenes fast. For realistic people, props and buildings, import free GLB models (rig and animations are kept).</p>';
  $('p-assets').innerHTML = h;
  $('p-assets').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.asset) { pushUndo(); const n = addAsset(b.dataset.cat, b.dataset.asset, spawnPoint()); select(n.id); toast(n.name + ' added'); closeSheetOnPhone(); }
    else if (b.dataset.char) { pushUndo(); const opts = { male: {}, female: { shirt: '#7a1d6b', trousers: '#2a2a4a', hair: '#1a0f0a', name: 'Woman' }, elder: { shirt: '#e8e2d0', trousers: '#e8e2d0', hair: '#bdbdbd', name: 'Elder' } }[b.dataset.char]; const n = addCharacter({ ...opts, at: spawnPoint() }); select(n.id); toast(n.name + ' added. Press Pose to move its joints'); closeSheetOnPhone(); }
    else if (b.dataset.act2) fileAction(b.dataset.act2);
  };
}
function closeSheetOnPhone() { if (innerWidth < 900) $('side').classList.remove('open'); }
function spawnPoint() {
  const t = S.cam.target, p = [Math.round(t[0] * 2) / 2, 0, Math.round(t[2] * 2) / 2];
  const taken = q => roots().some(r => r.name !== 'Grass ground' && Math.hypot(r.t[0] - q[0], r.t[2] - q[2]) < 1.2);
  for (let k = 0; k < 12 && taken(p); k++) p[0] += 1.5;
  return p;
}
function addAsset(cat, name, at = [0, 0, 0]) {
  const g = G.ASSETS[cat][name](); const n = addNode({ name: uniqueName(name), geo: regGeo(g), t: at });
  if (cat === 'Nature' && name === 'Grass ground') n.mat.rough = 0.95;
  dirty(); refreshTree(); return n;
}
function uniqueName(base) { const names = new Set([...S.nodes.values()].map(n => n.name)); if (!names.has(base)) return base; let i = 2; while (names.has(base + ' ' + i)) i++; return base + ' ' + i; }

// build a rig (bone nodes) under a group and return joints + ibm
function makeRig(group, boneDefs) {
  const ids = [], world = [];
  boneDefs.forEach(([name, parent, w], i) => {
    const pw = parent >= 0 ? boneDefs[parent][2] : [0, 0, 0];
    const local = parent >= 0 ? M.sub(w, pw) : w;
    const b = addNode({ name, kind: 'bone', parent: parent >= 0 ? ids[parent] : group.id, t: local }); b.rest = { t: [...b.t], q: [...b.q], s: [...b.s] };
    ids.push(b.id); world.push(w);
  });
  const ibm = new Float32Array(ids.length * 16);
  world.forEach((w, k) => ibm.set(M.translation(M.scl(w, -1)), k * 16));
  group.rig = { bones: ids, size: Math.max(...boneDefs.map(b => b[2][1])) || 1.75 };
  return { joints: ids, ibm };
}
function addCharacter(o = {}) {
  const grp = addNode({ name: uniqueName(o.name || 'Man'), kind: 'group', t: o.at || [0, 0, 0] });
  const { geo, bones } = G.humanoidMesh(o);
  const skin = makeRig(grp, bones);
  addNode({ name: 'Body', parent: grp.id, geo: regGeo(geo), skin, mat: { color: '#ffffff', rough: 0.55 } });
  dirty(); refreshTree(); return grp;
}

function refreshTree() {
  const rows = [];
  const rec = (n, d) => {
    if (n.kind === 'bone' && !S.pose && S.sel !== n.id && !descendants(n).some(k => k.id === S.sel)) return;
    const icon = n.kind === 'group' ? (n.rig ? '🧍' : '▣') : n.kind === 'bone' ? '•' : '◆';
    rows.push(`<li data-id="${n.id}" class="${n.id === S.sel ? 'sel' : ''}" style="padding-left:${6 + d * 14}px"><span>${icon}</span><span>${esc(n.name)}</span>${n.kind !== 'bone' ? `<button class="eye" data-eye="${n.id}" aria-label="Show or hide">${n.visible ? '👁' : '—'}</button>` : ''}</li>`);
    for (const c of n.children) { const k = node(c); if (k) rec(k, d + 1); }
  };
  for (const r of roots()) rec(r, 0);
  $('tree').innerHTML = rows.join('') || '<li><small>Empty scene. Add something from the Add tab.</small></li>';
}
$('tree').onclick = e => {
  const eye = e.target.closest('[data-eye]');
  if (eye) { const n = node(+eye.dataset.eye); pushUndo(); n.visible = !n.visible; refreshTree(); return; }
  const li = e.target.closest('li[data-id]'); if (li) select(+li.dataset.id);
};

function num(v) { return Math.round(v * 1000) / 1000; }
function refreshProps() {
  const n = node(S.sel), P = $('p-props');
  if (!n) { P.innerHTML = '<p class="note">Tap an object in the viewport or the Scene list to edit it.</p>'; return; }
  const e = M.qtoEuler(n.q), cr = charRoot(n), isBone = n.kind === 'bone';
  let h = `<h3>${isBone ? 'Joint' : n.kind === 'group' ? 'Group' : 'Object'}</h3>
  <div class="row"><label>Name</label><input type="text" id="pName" value="${esc(n.name)}"></div>
  <div class="row"><label>Position</label><div class="v3">${n.t.map((v, i) => `<input type="number" step="0.1" data-p="t${i}" value="${num(v)}">`).join('')}</div></div>
  <div class="row"><label>Rotation°</label><div class="v3">${e.map((v, i) => `<input type="number" step="5" data-p="r${i}" value="${num(v)}">`).join('')}</div></div>
  <div class="row"><label>Scale</label><div class="v3">${n.s.map((v, i) => `<input type="number" step="0.1" data-p="s${i}" value="${num(v)}">`).join('')}</div></div>`;
  if (isBone) h += `<h3>Quick pose</h3>${['X', 'Y', 'Z'].map((a, i) => `<div class="row"><label>Bend ${a}</label><input type="range" min="-180" max="180" step="1" data-bend="${i}" value="${Math.round(e[i])}"></div>`).join('')}`;
  const meshes = [n, ...descendants(n)].filter(k => k.geo);
  if (meshes.length && !isBone) {
    const m = meshes[0].mat;
    h += `<h3>Material${meshes.length > 1 ? ' (all ' + meshes.length + ' parts)' : ''}</h3>
    <div class="row"><label>Colour</label><input type="color" id="mCol" value="${m.color}"><span class="note">multiplies texture</span></div>
    <div class="row"><label>Roughness</label><input type="range" id="mRough" min="0" max="1" step="0.01" value="${m.rough}"></div>
    <div class="row"><label>Metal</label><input type="range" id="mMetal" min="0" max="1" step="0.01" value="${m.metal}"></div>
    <div class="btns"><button id="mTex">Image texture…</button>${m.tex ? '<button id="mTexOff">Remove texture</button>' : ''}</div>`;
  }
  if (cr) {
    h += `<h3>Character: ${esc(cr.name)}</h3>
    <div class="btns"><button id="cPose" class="${S.pose ? 'on' : ''}">Pose joints</button><button id="cKeyPose">◆ Key whole pose</button><button id="cReset">Reset pose</button></div>
    <h3>Lip sync</h3><div class="btns"><button class="red" id="cLip">Voice recording → lip sync…</button></div>
    <p class="note">${S.audio ? 'Voice: ' + esc(S.audio.name) : 'Use a clean recording of the real voice. The jaw follows it frame by frame.'}</p>`;
  } else if (meshes.length && !isBone) {
    h += `<h3>Rigging</h3><div class="btns"><button id="cAutoRig">Auto-rig as character</button></div><p class="note">Adds an 18-joint skeleton (with jaw) to a standing person model so you can pose, animate and lip sync it.</p>`;
  }
  h += `<h3>Actions</h3><div class="btns"><button id="aDup">Duplicate</button><button id="aDel">Delete</button><button id="aFocus">Focus</button></div>`;
  P.innerHTML = h;
  P.oninput = ev => {
    const t = ev.target;
    if (t.id === 'pName') { n.name = t.value; refreshTree(); $('hudSel').textContent = n.name; dirty(); return; }
    if (t.dataset.p) {
      const k = t.dataset.p[0], i = +t.dataset.p[1], v = parseFloat(t.value); if (isNaN(v)) return;
      if (k === 'r') { const eu = M.qtoEuler(n.q); eu[i] = v; n.q = M.qfromEuler(eu); } else n[k][i] = v; dirty(); return;
    }
    if (t.dataset.bend) { const eu = M.qtoEuler(n.q); eu[+t.dataset.bend] = +t.value; n.q = M.qfromEuler(eu); refreshPropsLive(); dirty(); return; }
    if (t.id === 'mCol' || t.id === 'mRough' || t.id === 'mMetal') {
      for (const k of meshes) { if (t.id === 'mCol') k.mat.color = t.value; if (t.id === 'mRough') k.mat.rough = +t.value; if (t.id === 'mMetal') k.mat.metal = +t.value; } dirty();
    }
  };
  P.onfocusin = ev => { if (ev.target.matches('input')) { if (S.playing) setPlaying(false); pushUndo(); } };
  P.onclick = ev => {
    const id = ev.target.id;
    if (id === 'mTex') { $('fTex').onchange = async () => { const f = $('fTex').files[0]; if (!f) return; pushUndo(); const img = await fileImage(f); const tid = regTex(img); for (const k of meshes) k.mat.tex = tid; $('fTex').value = ''; refreshProps(); }; $('fTex').click(); }
    if (id === 'mTexOff') { pushUndo(); for (const k of meshes) k.mat.tex = null; refreshProps(); }
    if (id === 'aDel') { pushUndo(); if (deleteNode(n) !== false) select(null); }
    if (id === 'aDup') { pushUndo(); const c = duplicate(n, n.parent); c.t[0] += 1; select(c.id); }
    if (id === 'aFocus') focusSel();
    if (id === 'cPose') $('bPose').click();
    if (id === 'cKeyPose') { select(cr.id); keySelected(); }
    if (id === 'cReset') { pushUndo(); for (const b of cr.rig.bones) { const k = node(b); if (!k) continue; const r = k.rest || { t: k.t, q: [0, 0, 0, 1], s: k.s }; k.t = [...r.t]; k.q = [...r.q]; k.s = [...r.s]; } toast('Pose reset'); }
    if (id === 'cLip') { $('fAudio').onchange = () => { const f = $('fAudio').files[0]; $('fAudio').value = ''; if (f) lipSync(f, cr); }; $('fAudio').click(); }
    if (id === 'cAutoRig') rigExisting(n);
  };
}
function refreshPropsLive() {
  const n = node(S.sel); if (!n) return; const P = $('p-props'), e = M.qtoEuler(n.q);
  for (const inp of P.querySelectorAll('[data-p]')) { if (inp === document.activeElement) continue; const k = inp.dataset.p[0], i = +inp.dataset.p[1]; inp.value = num(k === 'r' ? e[i] : n[k][i]); }
}
function deleteNode(n) {
  const cr = charRoot(n); if (cr && cr !== n && [n, ...descendants(n)].some(k => k.kind === 'bone' || k.skin)) { toast('Joints and body parts of a character cannot be deleted on their own. Delete the whole character, or hide the part.'); return false; }
  for (const d of [n, ...descendants(n)]) S.nodes.delete(d.id);
  if (n.parent != null) { const p = node(n.parent); if (p) p.children = p.children.filter(c => c !== n.id); }
  for (const c of S.clips) c.tracks = c.tracks.filter(t => S.nodes.has(t.node));
  refreshTree(); dirty(); return true;
}
function duplicate(n, parent, map = new Map()) {
  const c = addNode({ ...n, id: undefined, name: parent === n.parent ? uniqueName(n.name) : n.name, parent, mat: { ...n.mat }, skin: null, rig: null });
  map.set(n.id, c.id);
  for (const k of n.children) duplicate(node(k), c.id, map);
  if (n.skin) c.skin = { joints: n.skin.joints.map(j => map.get(j) ?? j), ibm: n.skin.ibm };
  if (n.rig) c.rig = { ...n.rig, bones: n.rig.bones.map(b => map.get(b)) };
  // skins inside the copy must point at the copied bones
  for (const d of [c, ...descendants(c)]) if (d.skin) d.skin.joints = d.skin.joints.map(j => map.get(j) ?? j);
  refreshTree(); dirty(); return c;
}

// ---------------- world panel ----------------
function buildWorld() {
  const e = S.env;
  $('p-world').innerHTML = `<h3>Sun</h3>
  <div class="row"><label>Direction</label><input type="range" min="-180" max="180" data-env="sunAngle" value="${e.sunAngle}"></div>
  <div class="row"><label>Height</label><input type="range" min="2" max="90" data-env="sunHeight" value="${e.sunHeight}"></div>
  <div class="row"><label>Strength</label><input type="range" min="0" max="6" step="0.05" data-env="sunPower" value="${e.sunPower}"></div>
  <div class="row"><label>Colour</label><input type="color" data-env="sunColor" value="${e.sunColor}"></div>
  <h3>Sky and ground light</h3>
  <div class="row"><label>Sky</label><input type="color" data-env="sky" value="${e.sky}"></div>
  <div class="row"><label>Ground</label><input type="color" data-env="ground" value="${e.ground}"></div>
  <div class="row"><label>Amount</label><input type="range" min="0" max="2" step="0.01" data-env="ambient" value="${e.ambient}"></div>
  <div class="row"><label>Background</label><input type="color" data-env="background" value="${e.background}"></div>
  <h3>View</h3>
  <div class="row"><label>Lens (FOV)</label><input type="range" min="15" max="90" data-env="fov" value="${e.fov}"></div>
  <label class="row"><input type="checkbox" data-env="shadows" ${e.shadows ? 'checked' : ''}> Shadows</label>
  <label class="row"><input type="checkbox" data-env="grid" ${e.grid ? 'checked' : ''}> Grid (hidden in renders)</label>
  <h3>Presets</h3><div class="btns"><button data-preset="day">Daylight</button><button data-preset="sunset">Sunset</button><button data-preset="night">Night</button><button data-preset="studio">Studio</button></div>`;
  $('p-world').oninput = ev => { const k = ev.target.dataset.env; if (!k) return; S.env[k] = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.type === 'color' ? ev.target.value : +ev.target.value; dirty(); };
  $('p-world').onclick = ev => {
    const p = ev.target.dataset.preset; if (!p) return;
    Object.assign(S.env, { day: { background: '#a9c8ea', sky: '#cfe0f5', ground: '#6b5a48', sunColor: '#fff4e0', sunPower: 2.8, sunHeight: 55, ambient: 0.6 },
      sunset: { background: '#f0956a', sky: '#f6b48a', ground: '#4a2c2a', sunColor: '#ffb070', sunPower: 2.4, sunHeight: 12, ambient: 0.5 },
      night: { background: '#070b16', sky: '#2a3a66', ground: '#0d0d12', sunColor: '#9fb6ff', sunPower: 0.8, sunHeight: 40, ambient: 0.35 },
      studio: { ...DEFAULT_ENV } }[p]);
    buildWorld(); dirty();
  };
}

// ---------------- importing ----------------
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
  const texIds = data.images.map(im => im ? regTex(im) : null);
  const idMap = new Map(), meshNodes = [];
  const rec = (i, parent) => {
    const d = data.nodes[i]; const n = addNode({ name: d.name, kind: 'group', parent, t: d.t, q: d.q, s: d.s });
    idMap.set(i, n.id);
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
  if (boneIds.size) grp.rig = { bones: [...boneIds], size: 1.75 };
  // auto-scale very large or tiny models to human scale
  updateWorld(); const b = bounds(grp), size = Math.max(...M.sub(b.mx, b.mn));
  if (size > 60 || size < 0.05) { const k = 1.8 / size; grp.s = [k, k, k]; }
  updateWorld(); const b2 = bounds(grp); grp.t[1] -= b2.mn[1];
  if (grp.rig) grp.rig.size = Math.max(0.5, b2.mx[1] - b2.mn[1]);
  for (const c of data.clips) S.clips.push({ name: c.name, dur: c.dur, tracks: c.tracks.filter(t => idMap.has(t.node)).map(t => ({ ...t, node: idMap.get(t.node), imported: true })) });
  if (data.clips.length) { S.clip = S.clips.length - data.clips.length; S.time = 0; refreshClips(); evalClip(); }
  refreshTree(); dirty(); return grp;
}
$('fImport').onchange = () => { const files = [...$('fImport').files]; $('fImport').value = ''; importFiles(files); };
view.addEventListener('dragover', e => e.preventDefault());
view.addEventListener('drop', e => { e.preventDefault(); const files = [...e.dataTransfer.files]; if (files.some(f => /\.(glb|gltf|obj)$/i.test(f.name))) importFiles(files); else if (files[0] && files[0].type.startsWith('image/')) openImg3d(files[0]); });

// ---------------- rigging an existing model ----------------
function rigExisting(n) {
  const meshes = [n, ...descendants(n)].filter(k => k.geo && !k.skin);
  if (!meshes.length) return toast('Nothing to rig here');
  pushUndo(); updateWorld();
  const worldGeos = meshes.map(k => { const g = S.geos.get(k.geo), p = new Float32Array(g.positions.length); for (let v = 0; v < p.length; v += 3) p.set(M.xform(k.world, [g.positions[v], g.positions[v + 1], g.positions[v + 2]]), v); return { positions: p, src: g, node: k }; });
  const rig = autoRig(worldGeos, { jaw: true });
  const minY = Math.min(...worldGeos.map(w => { let m = 1e9; for (let v = 1; v < w.positions.length; v += 3) m = Math.min(m, w.positions[v]); return m; }));
  const grp = addNode({ name: uniqueName(n.name + ' (rigged)'), kind: 'group', t: [0, 0, 0] });
  // bones are created in world space under the group at the origin
  const skin = makeRig(grp, rig.bones);
  worldGeos.forEach((w, i) => {
    const g = w.src, ng = { ...g, gpu: null, positions: w.positions, normals: transformNormals(g.normals, w.node.world), joints: rig.weights[i].joints, weights: rig.weights[i].weights };
    addNode({ name: w.node.name, parent: grp.id, geo: regGeo(ng), skin, mat: { ...w.node.mat } });
  });
  grp.rig.size = rig.height;
  deleteNode(n); select(grp.id); toast('Rigged. Press Pose to bend the joints');
}
function transformNormals(nrm, m) {
  if (!nrm) return null; const nm = M.normalMat(m), o = new Float32Array(nrm.length);
  for (let v = 0; v < nrm.length; v += 3) { const x = nrm[v], y = nrm[v + 1], z = nrm[v + 2]; o.set(M.norm([nm[0] * x + nm[3] * y + nm[6] * z, nm[1] * x + nm[4] * y + nm[7] * z, nm[2] * x + nm[5] * y + nm[8] * z]), v); }
  return o;
}

// ---------------- lip sync ----------------
async function lipSync(file, cr) {
  const jawId = cr.rig.bones.find(b => /jaw/i.test(node(b)?.name || ''));
  if (!jawId) return toast('This character has no jaw joint. Use a built-in or auto-rigged character, or a model with a bone named "jaw"');
  toast('Reading the voice…');
  try {
    const ab = await file.arrayBuffer(), Ctx = window.AudioContext || window.webkitAudioContext, ctx = new Ctx();
    const buf = await ctx.decodeAudioData(ab.slice(0)); ctx.close?.();
    const data = buf.getChannelData(0), fps = 30, win = Math.floor(buf.sampleRate / fps), frames = Math.floor(data.length / win);
    const env = [];
    for (let f = 0; f < frames; f++) { let s = 0; for (let i = f * win; i < (f + 1) * win; i++) s += data[i] * data[i]; env.push(Math.sqrt(s / win)); }
    const sorted = [...env].sort((a, b) => a - b), hi = sorted[Math.floor(sorted.length * 0.95)] || 1, floor = sorted[Math.floor(sorted.length * 0.25)] || 0;
    pushUndo();
    const jaw = node(jawId), rest = [...jaw.q], c = clip();
    c.tracks = c.tracks.filter(t => !(t.node === jawId && t.path === 'q'));
    const tr = { node: jawId, path: 'q', times: [], values: [] }; let v = 0;
    for (let f = 0; f < frames; f++) {
      const target = Math.max(0, Math.min(1, (env[f] - floor) / Math.max(1e-6, hi - floor)));
      v += (target - v) * (target > v ? 0.6 : 0.35);
      tr.times.push(f / fps); tr.values.push(...M.qmul(rest, M.qaxis([1, 0, 0], v * 20 * M.DEG)));
    }
    c.tracks.push(tr); c.dur = Math.max(c.dur, buf.duration);
    const reader = new FileReader();
    reader.onload = () => { S.audio = { name: file.name, src: reader.result }; setAudio(); dirty(); refreshProps(); };
    reader.readAsDataURL(file);
    updateTimeUI(); toast('Lip sync done: ' + buf.duration.toFixed(1) + ' s of voice. Press ▶ to watch');
  } catch (e) { console.error(e); toast('Could not read that audio file: ' + e.message); }
}
function setAudio() { if (audioEl) audioEl.pause(); audioEl = S.audio ? new Audio(S.audio.src) : null; }

// ---------------- image / character sheet → 3D ----------------
let sheetImg = null, sheetBoxes = [], sheetPal = null;
function openImg3d(file) {
  $('dImg').showModal();
  if (file) loadSheet(file);
}
async function loadSheet(f) {
  sheetImg = await fileImage(f); detectSheet();
}
function detectSheet() {
  if (!sheetImg) return;
  const r = I3.detectViews(sheetImg, +$('imgCut').value); sheetBoxes = r.boxes; sheetPal = r.palette;
  const prev = I3.previewSheet(sheetImg, sheetBoxes), c = $('sheetPrev'); c.width = prev.width; c.height = prev.height; c.getContext('2d').drawImage(prev, 0, 0); c.hidden = false;
  const defaults = { 1: ['front'], 2: ['front', 'side'], 3: ['front', 'side', 'back'], 4: ['front', 'skip', 'side', 'back'] }[sheetBoxes.length] || sheetBoxes.map((_, i) => i === 0 ? 'front' : 'skip');
  $('viewRoles').innerHTML = sheetBoxes.map((b, i) => `<label>View ${i + 1}<select data-role="${i}">${['front', 'side', 'back', 'skip'].map(r => `<option value="${r}" ${defaults[i] === r ? 'selected' : ''}>${{ front: 'Front', side: 'Side', back: 'Back', skip: 'Ignore' }[r]}</option>`).join('')}</select></label>`).join('')
    || '<p class="note">No figure found. Try moving the Cut-out slider, or use a picture on a plain background.</p>';
  $('imgGo').disabled = !sheetBoxes.length;
}
$('imgPick').onclick = () => { $('fImage').onchange = () => { const f = $('fImage').files[0]; $('fImage').value = ''; if (f) loadSheet(f); }; $('fImage').click(); };
$('imgCut').onchange = detectSheet;
$('imgCancel').onclick = () => $('dImg').close();
$('imgGo').onclick = async () => {
  const roles = {}; document.querySelectorAll('[data-role]').forEach(s => { if (s.value !== 'skip' && !roles[s.value]) roles[s.value] = sheetBoxes[+s.dataset.role]; });
  if (!roles.front) return toast('Mark one view as Front');
  $('imgGo').disabled = true; $('imgGo').textContent = 'Building…';
  await new Promise(r => setTimeout(r, 30));
  try {
    const out = I3.buildCharacter(sheetImg, roles, sheetPal, { height: +$('imgH').value || 1.75, sideFacesRight: $('imgFace').value === '1', cut: +$('imgCut').value, rows: +$('imgRes').value });
    out.front.normals = G.computeNormals(out.front.positions, out.front.indices);
    out.back.normals = G.computeNormals(out.back.positions, out.back.indices);
    pushUndo();
    const grp = addNode({ name: uniqueName('Character from image'), kind: 'group', t: spawnPoint() });
    const ft = regTex(out.frontTex), bt = out.backTex ? regTex(out.backTex) : null;
    addNode({ name: 'Front', parent: grp.id, geo: regGeo(out.front), mat: { color: '#ffffff', rough: 0.7, tex: ft } });
    addNode({ name: 'Back', parent: grp.id, geo: regGeo(out.back), mat: { color: '#ffffff', rough: 0.7, tex: bt } });
    $('dImg').close(); select(grp.id);
    if ($('imgRig').checked) rigExisting(grp);
    focusSel(); toast(roles.side ? 'Built from front + side' + (roles.back ? ' + back' : '') + ' views' : 'Built from one view. Add a side view on the sheet for real body depth');
  } catch (e) { console.error(e); toast('Could not build: ' + e.message); }
  $('imgGo').disabled = false; $('imgGo').textContent = 'Generate 3D';
};

// ---------------- save / open / autosave ----------------
function b64(arr) {
  const u = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s, T) { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new T(u.buffer); }
function serialize() {
  const used = new Set([...S.nodes.values()].map(n => n.geo).filter(Boolean)), usedT = new Set([...S.nodes.values()].map(n => n.mat.tex).filter(Boolean));
  const geos = [...S.geos].filter(([id]) => used.has(id)).map(([id, g]) => {
    if (g._enc) return { id, ...g._enc };
    const o = { name: g.name }; for (const k of ['positions', 'normals', 'uvs', 'colors', 'joints', 'weights']) if (g[k]) o[k] = b64(g[k]); o.indices = b64(g.indices);
    Object.defineProperty(g, '_enc', { value: o, enumerable: false, writable: true }); return { id, ...o };
  });
  return { app: 'Motion 3D', version: 1, nodes: JSON.parse(snapshot(true)).nodes, geos, texs: [...S.texs].filter(([id]) => usedT.has(id)).map(([id, t]) => ({ id, src: t.src })),
    clips: S.clips, clip: S.clip, env: S.env, cam: S.cam, audio: S.audio };
}
async function deserialize(o) {
  S.nodes.clear(); S.geos.clear(); S.texs.clear();
  for (const g of o.geos) {
    const k = { name: g.name, indices: unb64(g.indices, Uint32Array) };
    for (const a of ['positions', 'normals', 'uvs', 'colors', 'joints', 'weights']) if (g[a]) k[a] = unb64(g[a], Float32Array);
    S.geos.set(g.id, k); S.nextGeo = Math.max(S.nextGeo, +g.id.slice(1) + 1);
  }
  for (const t of o.texs) { const im = new Image(); im.src = t.src; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); S.texs.set(t.id, { src: t.src, img: c, gl: R.makeTexture(c) }); S.nextTex = Math.max(S.nextTex, +t.id.slice(1) + 1); }
  for (const n of o.nodes) { S.nodes.set(n.id, { ...n, skin: n.skin ? { joints: n.skin.joints, ibm: Float32Array.from(n.skin.ibm) } : null }); S.nextId = Math.max(S.nextId, n.id + 1); }
  S.clips = o.clips?.length ? o.clips : [newClip()]; S.clip = Math.min(o.clip || 0, S.clips.length - 1);
  S.env = { ...DEFAULT_ENV, ...o.env }; S.cam = o.cam || S.cam; S.audio = o.audio || null; setAudio();
  S.sel = null; S.time = 0; evalClip(); refreshAll(); undoStack.length = 0; redoStack.length = 0;
}
// tiny IndexedDB wrapper for the autosave
const idb = (mode, fn) => new Promise((res, rej) => {
  const r = indexedDB.open('motion3d', 1); r.onupgradeneeded = () => r.result.createObjectStore('p');
  r.onsuccess = () => { const tx = r.result.transaction('p', mode), st = tx.objectStore('p'), q = fn(st); tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error); };
  r.onerror = () => rej(r.error);
});
let saveTimer = 0;
function dirty() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { idb('readwrite', st => st.put(serialize(), 'autosave')).catch(() => {}); } catch (e) {} }, 1500); }
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
$('fOpen').onchange = async () => { const f = $('fOpen').files[0]; $('fOpen').value = ''; if (!f) return; try { const o = JSON.parse(await f.text()); if (!o.nodes || !o.geos) throw new Error('missing scene data'); await deserialize(o); toast(f.name + ' opened'); } catch (e) { toast('Not a Motion 3D project: ' + e.message); } };

// ---------------- exporting ----------------
function exportGLB() {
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
      const p = M.xform(m, [g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2]]); P.set(p, v * 3);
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
  if (!J.meshes.length) return toast('Nothing to export');
  for (const k of ['images', 'textures']) if (!J[k].length) delete J[k];
  if (!J.textures) delete J.samplers;
  const binLen = chunks.reduce((s, c) => s + c.length, 0); J.buffers.push({ byteLength: binLen });
  let js = new TextEncoder().encode(JSON.stringify(J)); const jp = (4 - js.length % 4) % 4; const jsonU = new Uint8Array(js.length + jp).fill(32); jsonU.set(js);
  const total = 12 + 8 + jsonU.length + 8 + binLen, out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonU.length, true); dv.setUint32(16, 0x4E4F534A, true); out.set(jsonU, 20);
  let p = 20 + jsonU.length; dv.setUint32(p, binLen, true); dv.setUint32(p + 4, 0x004E4942, true); p += 8;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  download(new Blob([out], { type: 'model/gltf-binary' }), 'motion3d-scene.glb'); toast('Scene exported as GLB (posed as it is now)');
}
function renderPNG() {
  const d = buildDraw(), m = matrices(), env = envForRender(); env.grid = false;
  R.render({ ...m, items: d.items.map(i => ({ ...i, emit: null })), overlay: [], env });
  canvas.toBlob(b => b && download(b, 'motion3d-render.png'), 'image/png');
}
let recording = null;
function startRecording() {
  const [w, h] = $('vidSize').value.split('x').map(Number), fps = +$('vidFps').value;
  if (typeof MediaRecorder === 'undefined') return toast('This browser cannot record video');
  $('dVideo').close();
  const types = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const type = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
  const stream = canvas.captureStream(fps);
  if (audioEl && audioEl.captureStream) { try { const as = audioEl.captureStream(); as.getAudioTracks().forEach(t => stream.addTrack(t)); } catch (e) {} }
  const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: Math.round(w * h * fps * 0.25) });
  const chunks = []; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.onerror = () => { toast('Recording failed on this browser'); stopRecording(); };
  rec.onstop = () => {
    if (rec._done) return; rec._done = true; recording = null; resize(); aspectOverride = null; S.pose = $('bPose').classList.contains('on');
    const mt = rec.mimeType || type || 'video/webm', ext = mt.includes('mp4') ? 'mp4' : 'webm';
    download(new Blob(chunks, { type: mt }), `motion3d-${w}x${h}.${ext}`); toast('Video saved (' + ext.toUpperCase() + ')');
  };
  recording = rec; canvas.width = w; canvas.height = h; aspectOverride = w / h; S.pose = false;
  const sel = S.sel; S.sel = null; recording.restoreSel = sel;
  S.time = 0; evalClip(); setPlaying(true); $('bPlay').textContent = '■'; rec.start(250); toast('Recording… press ■ to stop early');
}
function stopRecording() { if (recording) setPlaying(false); }
function finishRecording(r) { S.sel = r.restoreSel; $('bPlay').textContent = '▶'; try { r.state !== 'inactive' ? r.stop() : r.onstop(); } catch (e) { r.onstop(); } }
$('vidGo').onclick = startRecording; $('vidCancel').onclick = () => $('dVideo').close();

// ---------------- command console (scripting API) ----------------
function findNode(name) { return [...S.nodes.values()].find(n => n.name === name) || null; }
function findAsset(name) { for (const [cat, items] of Object.entries(G.ASSETS)) for (const k of Object.keys(items)) if (k.toLowerCase() === String(name).toLowerCase()) return [cat, k]; return null; }
function run(cmds) {
  const log = []; if (!Array.isArray(cmds)) cmds = [cmds]; pushUndo();
  for (const c of cmds) {
    try {
      if (c.clear) { S.nodes.clear(); S.clips = [newClip()]; S.clip = 0; log.push('cleared'); }
      if (c.add) { const a = findAsset(c.add); if (!a) throw new Error('No asset "' + c.add + '"'); const n = addAsset(a[0], a[1], c.at || [0, 0, 0]); applyProps(n, c); log.push('added ' + n.name); }
      if (c.character) { const n = addCharacter({ ...c.character, at: c.at }); applyProps(n, c); log.push('added character ' + n.name); }
      if (c.set) { const n = findNode(c.set.name); if (!n) throw new Error('No object "' + c.set.name + '"'); applyProps(n, c.set); if (c.set.time !== undefined) { S.time = c.set.time; setKey(n, 't'); setKey(n, 'q'); setKey(n, 's'); } log.push('set ' + n.name); }
      if (c.pose) {
        const ch = findNode(c.pose.character); if (!ch || !ch.rig) throw new Error('No character "' + c.pose.character + '"');
        const b = ch.rig.bones.map(node).find(k => k.name === c.pose.bone); if (!b) throw new Error('No joint "' + c.pose.bone + '"');
        if (c.pose.r) b.q = M.qfromEuler(c.pose.r); if (c.pose.time !== undefined) { S.time = c.pose.time; setKey(b, 'q'); } log.push('posed ' + b.name);
      }
      if (c.select) select(findNode(c.select)?.id ?? null);
      if (c.env) { Object.assign(S.env, c.env); buildWorld(); }
      if (c.camera) { const k = c.camera; if (k.target) S.cam.target = k.target; if (k.dist) S.cam.dist = k.dist; if (k.yaw !== undefined) S.cam.yaw = k.yaw * M.DEG; if (k.pitch !== undefined) S.cam.pitch = k.pitch * M.DEG; }
      if (c.duration) clip().dur = c.duration;
      if (c.time !== undefined && !c.set && !c.pose) S.time = c.time;
    } catch (e) { log.push('error: ' + e.message); }
  }
  evalClip(); refreshAll(); return log;
}
function applyProps(n, c) {
  if (c.at && n.parent == null) n.t = [...c.at]; if (c.t) n.t = [...c.t];
  if (c.r || c.rot) n.q = M.qfromEuler(c.r || c.rot);
  if (c.s !== undefined || c.scale !== undefined) { const s = c.s ?? c.scale; n.s = Array.isArray(s) ? [...s] : [s, s, s]; }
  if (c.rename) n.name = c.rename;
  if (c.name && !c.set && c.add) n.name = c.name;
  if (c.color) for (const k of [n, ...descendants(n)]) if (k.geo) k.mat.color = c.color;
}
window.studio = { run, state: S, select, serialize, load: deserialize, exportGLB, renderPNG };
$('cmdRun').onclick = () => { try { $('cmdOut').textContent = run(JSON.parse($('cmd').value)).join('\n'); } catch (e) { $('cmdOut').textContent = 'Not valid JSON: ' + e.message; } };
$('cmdClose').onclick = () => $('dConsole').close();
$('helpClose').onclick = () => $('dHelp').close();

// ---------------- file menu ----------------
$('bFile').onclick = e => { e.stopPropagation(); $('menuFile').classList.toggle('open'); };
document.addEventListener('click', e => { if (!e.target.closest('#menuFile') && e.target !== $('bFile')) $('menuFile').classList.remove('open'); });
$('menuFile').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('menuFile').classList.remove('open'); fileAction(b.dataset.act); };
function fileAction(a) {
  if (a === 'new') { pushUndo(); S.nodes.clear(); S.clips = [newClip()]; S.clip = 0; S.time = 0; S.audio = null; setAudio(); S.sel = null; starterScene(); refreshAll(); toast('New scene. Undo brings the old one back'); }
  if (a === 'open') $('fOpen').click();
  if (a === 'save') { download(new Blob([JSON.stringify(serialize())], { type: 'application/json' }), 'my-scene.m3d'); toast('Project saved'); }
  if (a === 'import') $('fImport').click();
  if (a === 'img3d') openImg3d();
  if (a === 'png') renderPNG();
  if (a === 'video') $('dVideo').showModal();
  if (a === 'glb') exportGLB();
  if (a === 'console') $('dConsole').showModal();
  if (a === 'help') $('dHelp').showModal();
}

// ---------------- misc ----------------
let toastT = 0;
function toast(t) { const el = $('toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => el.style.display = 'none', 3200); }
function refreshAll() { refreshTree(); refreshProps(); refreshClips(); updateTimeUI(); buildWorld(); $('hudSel').textContent = node(S.sel)?.name || 'Nothing selected'; dirty(); }
addEventListener('keydown', e => {
  if (e.target.matches('input,textarea,select')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); (e.shiftKey ? $('bRedo') : $('bUndo')).click(); }
  else if (k === 'g') document.querySelector('[data-tool=move]').click(); else if (k === 'r') document.querySelector('[data-tool=rotate]').click();
  else if (k === 's' && !e.ctrlKey) document.querySelector('[data-tool=scale]').click(); else if (k === 'v') document.querySelector('[data-tool=view]').click();
  else if (k === 'delete' || k === 'backspace') { const n = node(S.sel); if (n) { pushUndo(); if (deleteNode(n) !== false) select(null); } }
  else if (k === ' ') { e.preventDefault(); setPlaying(!S.playing); } else if (k === 'i') keySelected(); else if (k === 'f') focusSel();
});
function starterScene() {
  addAsset('Nature', 'Grass ground', [0, 0, 0]);
  const c = addCharacter({ name: 'Man', at: [0, 0, 0] });
  addAsset('Buildings', 'House', [-5, 0, -7]); addAsset('Nature', 'Tree', [5, 0, -5]);
  S.cam = { target: [0, 1.1, 0], dist: 7, yaw: 0.5, pitch: 0.22 }; return c;
}

// ---------------- start ----------------
async function start() {
  buildAssets(); buildWorld();
  const url = new URLSearchParams(location.search).get('project');
  let loaded = false;
  if (url && /^[\w\-./]+$/.test(url) && !url.includes('..')) { try { await deserialize(await (await fetch(url)).json()); loaded = true; toast('Opened ' + url); } catch (e) { toast('Could not open ' + url); } }
  if (!loaded) { try { const saved = await idb('readonly', st => st.get('autosave')); if (saved && saved.nodes?.length) { await deserialize(saved); loaded = true; } } catch (e) {} }
  if (!loaded) starterScene();
  refreshAll(); resize(); requestAnimationFrame(frame);
  if (innerWidth >= 900) showTab('assets');
}
start();
