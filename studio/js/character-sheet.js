// Motion 3D Studio — Image → 3D workspace. One character sheet (or separate front / side / back pictures)
// becomes ONE 3D model: views are detected, labelled, lined up, then combined (front = shape & face,
// side = body depth at every height, back = back texture). Every automatic guess can be corrected by hand.
import * as I3 from './engine/img3d.js';

export function init(ctx) {
  const { $, S, esc } = ctx;
  const st = { img: null, boxes: [], pal: null, roles: [], trim: [], last: null, name: '' };

  // ---- loading ----
  async function loadFiles(files) {
    files = files.filter(f => f.type.startsWith('image/')); if (!files.length) return;
    const imgs = []; for (const f of files) imgs.push(await ctx.fileImage(f));
    st.name = files[0].name.replace(/\.[^.]+$/, '');
    if (imgs.length === 1) st.img = imgs[0];
    else { // separate pictures: line them up on one white sheet at the same height
      const H = 700, gap = 60, ws = imgs.map(i => Math.round(i.width * H / i.height)), c = document.createElement('canvas');
      c.width = ws.reduce((a, b) => a + b + gap, gap); c.height = H + gap * 2; const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
      let x = gap; imgs.forEach((im, i) => { g.drawImage(im, x, gap, ws[i], H); x += ws[i] + gap; }); st.img = c;
    }
    detect(); build();
  }
  ctx.loadSheet = f => loadFiles([f]);
  function detect() {
    const r = I3.detectViews(st.img, +($('i3Cut')?.value || 0.16)); st.boxes = r.boxes; st.pal = r.palette;
    st.trim = st.boxes.map(() => [0, 0, 0, 0]); st.roles = guessRoles(st.boxes);
  }
  // front and back are the widest views, the side is the narrowest; left-most wide one is the front
  function guessRoles(b) {
    const n = b.length, roles = b.map(() => 'skip'); if (!n) return roles;
    if (n === 1) return ['front'];
    const byW = b.map((x, i) => [x.w, i]).sort((p, q) => p[0] - q[0]);
    roles[byW[0][1]] = 'side';
    const wide = b.map((x, i) => i).filter(i => i !== byW[0][1]).sort((p, q) => b[q].w - b[p].w).slice(0, 2).sort((p, q) => b[p].x - b[q].x);
    if (wide[0] !== undefined) roles[wide[0]] = 'front'; if (wide[1] !== undefined && n >= 3) roles[wide[1]] = 'back';
    if (n === 2) { roles.fill('skip'); const [a, c] = b[0].w >= b[1].w ? [0, 1] : [1, 0]; roles[a] = 'front'; roles[c] = 'side'; }
    return roles;
  }
  const trimmed = i => { const b = st.boxes[i], [t, bo, l, r] = st.trim[i]; return { x: b.x + b.w * l / 100, y: b.y + b.h * t / 100, w: b.w * (1 - (l + r) / 100), h: b.h * (1 - (t + bo) / 100) }; };

  // ---- build ONE model from all views ----
  async function generate(replace) {
    const roles = {}; st.roles.forEach((r, i) => { if (r !== 'skip' && !roles[r]) roles[r] = trimmed(i); });
    if (!roles.front) return ctx.toast('Mark one view as Front');
    const go = $('i3Go'); if (go) { go.disabled = true; go.textContent = 'Building…'; } await new Promise(r => setTimeout(r, 30));
    try {
      const out = I3.buildCharacter(st.img, roles, st.pal, { height: +$('i3H').value || 1.75, sideFacesRight: $('i3Face').value === '1', cut: +$('i3Cut').value, rows: +$('i3Res').value });
      out.front.normals = ctx.computeNormals(out.front.positions, out.front.indices); out.back.normals = ctx.computeNormals(out.back.positions, out.back.indices);
      ctx.pushUndo();
      let at = ctx.spawnPoint(); const old = replace && st.last != null ? ctx.node(st.last) : null;
      if (old) { at = [...old.t]; ctx.deleteNode(old); }
      const grp = ctx.addNode({ name: ctx.uniqueName(st.name || 'Character from image'), kind: 'group', t: at });
      ctx.addNode({ name: 'Front', parent: grp.id, geo: ctx.regGeo(out.front), mat: { color: '#ffffff', rough: 0.7, tex: ctx.regTex(out.frontTex) } });
      ctx.addNode({ name: 'Back', parent: grp.id, geo: ctx.regGeo(out.back), mat: { color: '#ffffff', rough: 0.7, tex: out.backTex ? ctx.regTex(out.backTex) : null } });
      st.last = grp.id; ctx.select(grp.id, true); ctx.focusSel(); ctx.refreshAll(); build();
      ctx.toast('One model built from ' + Object.keys(roles).join(' + ') + ' view' + (Object.keys(roles).length > 1 ? 's' : ''));
    } catch (e) { console.error(e); ctx.toast('Could not build: ' + e.message); }
    if (go) { go.disabled = false; go.textContent = 'Generate 3D model'; }
  }

  // ---- panel ----
  function build() {
    const P = $('p-img3d'), hasImg = !!st.img, res = st.last != null && ctx.node(st.last);
    P.innerHTML = `<div class="steps3d">
      <div class="step ${hasImg ? 'done' : ''}"><b>Upload</b><p class="note">One picture, a full character sheet (front, side, back anywhere on it), or separate front / side / back pictures together.</p>
        <div class="btns"><button class="pri" id="i3Pick">Choose picture(s)…</button></div></div>
      ${hasImg ? `<div class="step done"><b>Check the views</b><canvas id="sheetPrev"></canvas>
        <p class="note">${st.boxes.length} view${st.boxes.length === 1 ? '' : 's'} found. These all belong to <b>one</b> character. Fix any label that is wrong; trim a view if extra things were caught.</p>
        <div class="views">${st.boxes.map((b, i) => `<div class="vcard"><canvas data-thumb="${i}" width="120" height="84"></canvas>
          <select data-role="${i}">${['front', 'side', 'back', 'skip'].map(r => `<option value="${r}" ${st.roles[i] === r ? 'selected' : ''}>${{ front: 'Front', side: 'Side', back: 'Back', skip: 'Not used' }[r]}</option>`).join('')}</select>
          <label class="adv">Trim top <input type="range" min="0" max="30" step="1" data-trim="${i},0" value="${st.trim[i][0]}"></label><label class="adv">Trim bottom <input type="range" min="0" max="30" step="1" data-trim="${i},1" value="${st.trim[i][1]}"></label></div>`).join('')}</div></div>
      <div class="step"><b>Settings</b>
        <div class="row"><label>Height (m)</label><input type="number" id="i3H" value="1.75" step="0.05" min="0.2" max="20"></div>
        <div class="row"><label>Side view</label><select id="i3Face"><option value="1">Faces right</option><option value="0">Faces left</option></select></div>
        <div class="row"><label>Cut-out</label><input type="range" id="i3Cut" min="0.04" max="0.4" step="0.01" value="0.16"></div>
        <div class="row"><label>Detail</label><select id="i3Res"><option value="160">Fast</option><option value="220" selected>Good</option><option value="300">High</option></select></div>
        <div class="btns"><button class="pri" id="i3Go">Generate 3D model</button>${res ? '<button id="i3Re">Regenerate (replace)</button>' : ''}</div></div>` : ''}
      ${res ? `<div class="step"><b>Refine and finish</b><p class="note">${esc(res.name)} is one editable model. Shape it first, then give it a skeleton.</p>
        <div class="btns"><button id="i3Sculpt">Sculpt it</button><button id="i3Smooth">Smooth surface</button><button id="i3Mat">Colours &amp; shine</button></div>
        <div class="btns"><button class="pri" id="i3Rig">Add skeleton (rig)</button><button id="i3Save">Save to my assets</button></div></div>` : ''}
      </div>`;
    if (hasImg) { const prev = I3.previewSheet(st.img, st.boxes.map((b, i) => trimmed(i))), c = $('sheetPrev'); c.width = prev.width; c.height = prev.height; c.getContext('2d').drawImage(prev, 0, 0); drawThumbs(); }
  }
  function drawThumbs() { document.querySelectorAll('[data-thumb]').forEach(c => { const b = trimmed(+c.dataset.thumb), g = c.getContext('2d'), k = Math.min(c.width / b.w, c.height / b.h); g.clearRect(0, 0, c.width, c.height); g.drawImage(st.img, b.x, b.y, b.w, b.h, (c.width - b.w * k) / 2, (c.height - b.h * k) / 2, b.w * k, b.h * k); }); }
  $('p-img3d').onclick = e => {
    const id = e.target.closest('button')?.id;
    if (id === 'i3Pick') { const f = $('fImage'); f.multiple = true; f.onchange = () => { const fs = [...f.files]; f.value = ''; f.multiple = false; loadFiles(fs); }; f.click(); }
    if (id === 'i3Go') generate(false);
    if (id === 'i3Re') generate(true);
    const res = st.last != null && ctx.node(st.last);
    if (!res) return;
    if (id === 'i3Sculpt') { ctx.select(res.id, true); ctx.setWorkspace('sculpt'); }
    if (id === 'i3Smooth') { const front = ctx.descendants(res).find(k => k.geo); if (front && ctx.sculpt) { ctx.sculpt.target(front.id); ctx.sculpt.smooth(2, 0.4); ctx.setMode('object'); ctx.toast('Surface smoothed'); } }
    if (id === 'i3Mat') { ctx.select(res.id, true); ctx.showTab('object'); }
    if (id === 'i3Rig') { ctx.select(res.id, true); ctx.rigExisting(res); st.last = ctx.S.sel; ctx.setWorkspace('animation'); }
    if (id === 'i3Save') { ctx.select(res.id, true); ctx.saveAsset?.(); }
  };
  $('p-img3d').oninput = e => {
    const t = e.target;
    if (t.dataset.role) { st.roles[+t.dataset.role] = t.value; }
    if (t.dataset.trim) { const [i, k] = t.dataset.trim.split(',').map(Number); st.trim[i][k] = +t.value; const prev = I3.previewSheet(st.img, st.boxes.map((b, j) => trimmed(j))), c = $('sheetPrev'); c.getContext('2d').drawImage(prev, 0, 0); drawThumbs(); }
  };
  $('p-img3d').onchange = e => { if (e.target.id === 'i3Cut' && st.img) { const keep = { h: $('i3H').value, f: $('i3Face').value, c: e.target.value, r: $('i3Res').value }; detect(); build(); $('i3H').value = keep.h; $('i3Face').value = keep.f; $('i3Cut').value = keep.c; $('i3Res').value = keep.r; } };
  build();
}
