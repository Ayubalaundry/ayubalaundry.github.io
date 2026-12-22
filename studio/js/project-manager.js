// Motion 3D Studio — projects: save/open, My assets library, STL import/export, render panel,
// and the Blender bridge (real .blend / FBX through a Blender installation on your computer).
import * as M from './engine/math.js';

export function init(ctx) {
  const { $, S, esc } = ctx;
  const BRIDGE = 'http://127.0.0.1:8787';
  ctx.saveProject = () => { ctx.download(new Blob([JSON.stringify(ctx.serialize())], { type: 'application/json' }), (S.projName || 'my-scene').replace(/[^\w\- ]+/g, '') + '.m3d'); ctx.toast('Project saved to your downloads'); };

  // ---------------- My assets (saved in this browser) ----------------
  const adb = (mode, fn) => new Promise((res, rej) => {
    const r = indexedDB.open('motion3d-assets', 1); r.onupgradeneeded = () => r.result.createObjectStore('a', { keyPath: 'id' });
    r.onsuccess = () => { const tx = r.result.transaction('a', mode), q = fn(tx.objectStore('a')); tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error); }; r.onerror = () => rej(r.error);
  });
  ctx.listAssets = async () => ((await adb('readonly', s => s.getAll())) || []).map(a => ({ id: a.id, name: a.name })).sort((a, b) => a.name.localeCompare(b.name));
  ctx.saveAsset = async () => {
    const sel = ctx.node(S.sel); if (!sel) return ctx.toast('Select what you want to keep first');
    const top = ctx.charRoot(sel) || ctx.topOf(sel); if (top.kind === 'camera') return ctx.toast('Cameras are not saved as assets');
    const all = ctx.serialize(), ids = new Set([top.id, ...ctx.descendants(top).map(n => n.id)]);
    const nodes = all.nodes.filter(n => ids.has(n.id)), geoIds = new Set(nodes.map(n => n.geo).filter(Boolean)), texIds = new Set(nodes.map(n => n.mat?.tex).filter(Boolean));
    const data = { root: top.id, nodes, geos: all.geos.filter(g => geoIds.has(g.id)), texs: all.texs.filter(t => texIds.has(t.id)) };
    await adb('readwrite', s => s.put({ id: 'a' + Date.now(), name: top.name, data }));
    ctx.toast(top.name + ' saved to My assets'); ctx.refreshAdd?.();
  };
  ctx.loadAsset = async id => {
    const a = await adb('readonly', s => s.get(id)); if (!a) return null; ctx.pushUndo();
    const d = a.data, gmap = {}, tmap = {}, nmap = {};
    const unb = (s, T) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new T(u.buffer); };
    for (const g of d.geos) { const k = { name: g.name, indices: unb(g.indices, Uint32Array) }; for (const x of ['positions', 'normals', 'uvs', 'colors', 'joints', 'weights']) if (g[x]) k[x] = unb(g[x], Float32Array); gmap[g.id] = ctx.regGeo(k); }
    for (const t of d.texs) { const im = new Image(); im.src = t.src; await im.decode(); tmap[t.id] = ctx.regTex(im); }
    const order = []; const byId = Object.fromEntries(d.nodes.map(n => [n.id, n])); const walk = id => { const n = byId[id]; if (!n) return; order.push(n); (n.children || []).forEach(walk); }; walk(d.root);
    for (const n of order) { const c = ctx.addNode({ ...n, id: undefined, parent: n.id === d.root ? null : nmap[n.parent], geo: n.geo ? gmap[n.geo] : null, mat: { ...n.mat, tex: n.mat?.tex ? tmap[n.mat.tex] : null }, skin: null, rig: null }); nmap[n.id] = c.id; }
    for (const n of order) { const c = ctx.node(nmap[n.id]); if (n.skin) c.skin = { joints: n.skin.joints.map(j => nmap[j]), ibm: Float32Array.from(n.skin.ibm) }; if (n.rig) c.rig = { ...n.rig, bones: n.rig.bones.map(b => nmap[b]) }; }
    const root = ctx.node(nmap[d.root]); const p = ctx.spawnPoint(); root.t = [p[0], root.t[1], p[2]]; root.name = ctx.uniqueName(root.name);
    ctx.refreshAll(); return root;
  };

  // ---------------- STL (own reader and writer) ----------------
  ctx.importSTL = async file => {
    const buf = await file.arrayBuffer(), dv = new DataView(buf), n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0, pos = [];
    if (84 + n * 50 === buf.byteLength) { for (let i = 0; i < n; i++) { const o = 84 + i * 50 + 12; for (let k = 0; k < 9; k++) pos.push(dv.getFloat32(o + k * 4, true)); } }
    else { const t = new TextDecoder().decode(buf); for (const m of t.matchAll(/vertex\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/g)) pos.push(+m[1], +m[2], +m[3]); }
    if (!pos.length) return ctx.toast('No triangles found in that STL file');
    // STL is usually Z-up in millimetres: turn to Y-up and fit to a sensible size
    const P = new Float32Array(pos.length); for (let v = 0; v < pos.length; v += 3) { P[v] = pos[v]; P[v + 1] = pos[v + 2]; P[v + 2] = -pos[v + 1]; }
    const idx = Uint32Array.from({ length: P.length / 3 }, (_, i) => i), g = { name: file.name, positions: P, indices: idx, normals: ctx.computeNormals(P, idx) };
    ctx.pushUndo(); const node = ctx.addNode({ name: ctx.uniqueName(file.name.replace(/\.stl$/i, '')), geo: ctx.regGeo(g), t: ctx.spawnPoint() });
    const b = ctx.bounds(node), size = Math.max(...M.sub(b.mx, b.mn)); if (size > 20 || size < 0.05) { const k = 1.5 / size; node.s = [k, k, k]; }
    const b2 = ctx.bounds(node); node.t[1] -= b2.mn[1]; ctx.select(node.id, true); ctx.focusSel(); ctx.refreshAll(); ctx.toast(file.name + ' imported');
  };
  ctx.exportSTL = () => {
    const sel = ctx.node(S.sel); const list = sel ? [sel, ...ctx.descendants(sel)] : [...S.nodes.values()]; ctx.updateWorld();
    const tris = [];
    for (const n of list) {
      if (!n.geo || !n.visible) continue; const g = S.geos.get(n.geo); if (!g) continue;
      const P = g.positions, I = g.indices, world = v => {
        let m = n.world; if (n.skin && g.joints) { m = new Float32Array(16); for (let k = 0; k < 4; k++) { const w = g.weights[v * 4 + k]; if (!w) continue; const j = g.joints[v * 4 + k], jn = ctx.node(n.skin.joints[j]); const bm = jn ? M.mul(jn.world, n.skin.ibm.subarray(j * 16, j * 16 + 16)) : M.ident(); for (let e = 0; e < 16; e++) m[e] += bm[e] * w; } }
        const p = M.xform(m, [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]); return [p[0], -p[2], p[1]]; // back to Z-up for printers/CAD
      };
      for (let k = 0; k < I.length; k += 3) tris.push([world(I[k]), world(I[k + 1]), world(I[k + 2])]);
    }
    if (!tris.length) return ctx.toast('Nothing to export');
    const buf = new ArrayBuffer(84 + tris.length * 50), dv = new DataView(buf); dv.setUint32(80, tris.length, true);
    tris.forEach((t, i) => { const o = 84 + i * 50, nrm = M.norm(M.cross(M.sub(t[1], t[0]), M.sub(t[2], t[0]))); [nrm, ...t].forEach((v, j) => v.forEach((x, c) => dv.setFloat32(o + j * 12 + c * 4, x, true))); });
    ctx.download(new Blob([buf], { type: 'model/stl' }), (sel ? sel.name : S.projName || 'scene') + '.stl'); ctx.toast('STL saved (' + tris.length.toLocaleString() + ' triangles)');
  };

  // ---------------- Blender bridge ----------------
  let bridgeOk = false;
  async function ping() {
    if (document.hidden) return;
    try { const r = await fetch(BRIDGE + '/health', { cache: 'no-store' }); const j = await r.json(); bridgeOk = !!j.ok; $('stBridge').textContent = bridgeOk ? 'Blender: ' + (j.version || 'connected') : 'Blender: off'; }
    catch (e) { bridgeOk = false; $('stBridge').textContent = 'Blender: off'; }
    $('stBridge').classList.toggle('on', bridgeOk);
  }
  ping(); setInterval(ping, 10000);
  const howTo = () => ctx.info('Connect real Blender', `<p>Opening and saving genuine <b>.blend</b> files, FBX import and Blender Python need Blender itself. Motion 3D talks to it through a small helper on your computer:</p>
    <ol><li>Install Blender (free) on your laptop.</li><li>Download the <b>backend</b> folder from your GitHub repo (studio/backend).</li><li>Run <code>python motion3d_bridge.py</code> in that folder.</li><li>Open Motion 3D in Chrome or Edge on the same laptop. The status bar shows “Blender: connected”.</li></ol>
    <p>Phones cannot run Blender, so these three menu items work on the laptop only. Everything else works everywhere.</p>`);
  async function post(path, body, type) {
    const r = await fetch(BRIDGE + path, { method: 'POST', body, headers: { 'content-type': type } });
    if (!r.ok) throw new Error((await r.text()).slice(0, 300) || 'Blender bridge error ' + r.status); return r.blob();
  }
  async function bringBack(blob, name) { await ctx.importFiles([new File([blob], name.replace(/\.[^.]+$/, '') + '.glb')]); }
  ctx.bridgeRun = async code => { if (!bridgeOk) { howTo(); throw new Error('Blender bridge is not running'); } const blob = await post('/run', code, 'text/x-python'); await bringBack(blob, 'Blender result'); };
  ctx.blender = async a => {
    if (!bridgeOk) { await ping(); if (!bridgeOk) return howTo(); }
    try {
      if (a === 'blendsave') {
        const glb = ctx.exportGLB(true); if (!glb) return; ctx.toast('Blender is building your .blend…');
        const blob = await post('/convert?to=blend&name=scene.glb', glb, 'application/octet-stream');
        ctx.download(blob, (S.projName || 'scene') + '.blend'); ctx.toast('.blend saved (made by Blender)');
      } else {
        const f = $('fBlend'); f.onchange = async () => { const file = f.files[0]; f.value = ''; if (!file) return; ctx.toast('Blender is opening ' + file.name + '…');
          try { const blob = await post('/convert?to=glb&name=' + encodeURIComponent(file.name), file, 'application/octet-stream'); await bringBack(blob, file.name); } catch (e) { ctx.toast(e.message); } };
        f.click();
      }
    } catch (e) { ctx.toast(e.message); }
  };

  // ---------------- render panel ----------------
  function buildRender() {
    $('p-render').innerHTML = `<div class="sec">Video</div><div class="card">
      <div class="row"><label>Size</label><select id="rdSize">${[...$('vidSize').options].map(o => `<option value="${o.value}">${esc(o.textContent)}</option>`).join('')}</select></div>
      <div class="row"><label>Frames/sec</label><select id="rdFps"><option>24</option><option>30</option></select></div>
      <p class="note">Records from the Start to the End frame through the active camera, with the voice track if there is one. MP4 where the browser supports it.</p>
      <div class="btns"><button class="pri" id="rdVideo">Record video</button></div></div>
      <div class="sec">Picture and files</div><div class="btns"><button id="rdPng">Save picture (PNG)</button><button id="rdGlb">Scene as GLB</button><button id="rdStl">Selection as STL</button><button id="rdBlend">Save .blend (Blender)</button><button id="rdSave">Save project (.m3d)</button></div>`;
    $('rdSize').value = $('vidSize').value; $('rdFps').value = $('vidFps').value;
  }
  $('p-render').onchange = e => { if (e.target.id === 'rdSize') { $('vidSize').value = e.target.value; $('vidSize').dispatchEvent(new Event('change')); } if (e.target.id === 'rdFps') $('vidFps').value = e.target.value; };
  $('p-render').onclick = e => {
    const id = e.target.closest('button')?.id;
    if (id === 'rdVideo') { $('vidGo').click(); }
    if (id === 'rdPng') ctx.renderPNG(); if (id === 'rdGlb') ctx.exportGLB(); if (id === 'rdStl') ctx.exportSTL(); if (id === 'rdBlend') ctx.blender('blendsave'); if (id === 'rdSave') ctx.saveProject();
  };
  ctx.onRefresh.push(buildRender); buildRender();
}
