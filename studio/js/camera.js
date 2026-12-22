// Motion 3D Studio — cameras: floating live preview (move, resize, minimise), frame guide, lens, switching, keyframes.
export function init(ctx) {
  const { $, S, M, esc } = ctx, win = $('camWin');
  S.outAspect = S.outAspect || 16 / 9;

  // ---- floating preview window ----
  function togglePreview(force) {
    const on = force ?? !win.classList.contains('on');
    win.classList.toggle('on', on); win.classList.remove('min'); $('vbPrev').classList.toggle('on', on);
    if (on) { ctx.ensureCamera(); fillCams(); }
  }
  ctx.togglePreview = togglePreview;
  $('vbPrev').onclick = () => togglePreview();
  $('cwClose').onclick = () => togglePreview(false);
  $('cwMin').onclick = () => win.classList.toggle('min');
  $('cwPlay').onclick = () => ctx.togglePlay();
  const dragger = (el, fn) => {
    let st = null;
    el.addEventListener('pointerdown', e => { if (e.target.closest('button,select')) return; el.setPointerCapture(e.pointerId); st = { x: e.clientX, y: e.clientY, r: win.getBoundingClientRect(), p: $('view').getBoundingClientRect() }; e.stopPropagation(); });
    el.addEventListener('pointermove', e => { if (st) fn(e.clientX - st.x, e.clientY - st.y, st); });
    const up = () => st = null; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  dragger(win.querySelector('.fw-head'), (dx, dy, st) => {
    win.style.left = Math.max(0, Math.min(st.p.width - 80, st.r.left - st.p.left + dx)) + 'px';
    win.style.top = Math.max(0, Math.min(st.p.height - 40, st.r.top - st.p.top + dy)) + 'px';
  });
  dragger($('cwResize'), (dx, dy, st) => { win.style.width = Math.max(160, st.r.width + dx) + 'px'; win.style.height = Math.max(120, st.r.height + dy) + 'px'; });
  win.addEventListener('pointerdown', e => e.stopPropagation());

  function fillCams() {
    const cams = [...S.nodes.values()].filter(n => n.kind === 'camera');
    $('cwCam').innerHTML = cams.map(c => `<option value="${c.id}" ${c.id === S.camNode ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  }
  $('cwCam').onchange = e => { S.camNode = +e.target.value; buildPane(); ctx.dirty(); };

  // draw what the camera sees into the preview window (same canvas, its own little viewport)
  ctx.afterRender.push(d => {
    if (!win.classList.contains('on') || win.classList.contains('min') || S.camView) return;
    const c = ctx.camNode(); if (!c) return;
    const body = $('cwBody').getBoundingClientRect(), cv = ctx.canvas.getBoundingClientRect(), k = ctx.canvas.width / cv.width;
    const w = Math.round(body.width * k), h = Math.round(body.height * k); if (w < 8 || h < 8) return;
    const rect = { x: Math.round((body.left - cv.left) * k), y: Math.round((cv.bottom - body.bottom) * k), w, h };
    ctx.updateWorld(); const m = M.compose(ctx.wpos(c), ctx.wquat(c), [1, 1, 1]);
    const env = { ...ctx.envForRender(), grid: false };
    ctx.R.render({ view: M.invert(m), proj: M.perspective(ctx.lensFov(c), w / h, 0.05, 2000), cam: ctx.wpos(c), items: d.items.filter(i => i.id !== c.id).map(i => ({ ...i, emit: null })), overlay: [], env, rect, skipShadow: true });
    const fmt = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
    $('cwTime').textContent = fmt(S.time) + ' / ' + fmt(ctx.clip().dur);
  });

  // dashed frame showing exactly what the video will contain
  function frameRect(vw, vh) {
    const ar = S.outAspect, m = 0.92; let fw = vw * m, fh = fw / ar;
    if (fh > vh * m) { fh = vh * m; fw = fh * ar; }
    return { x: (vw - fw) / 2, y: (vh - fh) / 2, w: fw, h: fh, k: fh / vh };
  }
  ctx.camFrame = frameRect;
  const drawFrame = () => {
    const on = S.camView && !ctx.recording; $('camFrame').style.display = on ? 'block' : 'none'; if (!on) return;
    const r = $('view').getBoundingClientRect(), f = frameRect(r.width, r.height), i = $('camFrame').firstElementChild;
    Object.assign(i.style, { left: f.x + 'px', top: f.y + 'px', width: f.w + 'px', height: f.h + 'px' });
  };
  ctx.afterRender.push(drawFrame);
  const prev = ctx.onCamView; ctx.onCamView = on => { prev?.(on); drawFrame(); buildPane(); };

  // ---- camera properties panel ----
  function buildPane() {
    const P = $('p-camera'), cams = [...S.nodes.values()].filter(n => n.kind === 'camera'), c = ctx.camNode();
    if (!c) { P.innerHTML = ''; return; }
    const lens = c.lens || 35, fov = (ctx.lensFov(c) / M.DEG).toFixed(1);
    P.innerHTML = `<div class="sec">Cameras</div>
      <ul class="tree">${cams.map(k => `<li data-cam="${k.id}" class="${k.id === S.camNode ? 'sel' : ''}"><svg viewBox="0 0 24 24"><path d="M3 8h12v10H3zM15 11l6-3v10l-6-3"/></svg><span>${esc(k.name)}</span>${k.id === S.camNode ? '<small style="margin-left:auto;color:var(--red3)">active</small>' : ''}</li>`).join('')}</ul>
      <div class="btns"><button id="camAdd">Add camera</button><button id="camSel">Select active camera</button></div>
      <div class="sec">Shot</div><div class="card">
        <div class="btns"><button class="pri" id="camHere">Put camera at my view</button><button id="camLook" class="${S.camView ? 'on' : ''}">${S.camView ? 'Leave camera view' : 'Look through camera'}</button></div>
        <div class="row"><label>Lens</label><input type="range" min="12" max="200" step="1" id="camLens" value="${lens}"><span class="sval" id="camLensV">${lens}mm</span></div>
        <p class="note" id="camFovV">Field of view ${fov}° · 18–24mm wide, 35–50mm natural, 85mm+ close-up</p>
        <div class="row"><label>Video shape</label><select id="camAr"><option value="1.7778">16:9 landscape</option><option value="0.5625">9:16 Reels / TikTok</option><option value="1">1:1 square</option></select></div>
        <div class="btns"><button id="camKey">Key camera at this frame</button></div>
        <p class="note">To move the camera during the video: go to a frame, frame the shot, press Key camera. Repeat at another frame.</p>
      </div>
      <label class="toggle"><span>Live camera preview window</span><input type="checkbox" id="camPrev" ${win.classList.contains('on') ? 'checked' : ''}></label>`;
    $('camAr').value = String(Math.round(S.outAspect * 10000) / 10000);
    P.onclick = e => {
      const li = e.target.closest('[data-cam]'); if (li) { S.camNode = +li.dataset.cam; buildPane(); fillCams(); if (S.camView) ctx.freeFromCam(); ctx.dirty(); return; }
      const id = e.target.closest('button')?.id;
      if (id === 'camAdd') { ctx.pushUndo(); const n = ctx.addNode({ name: ctx.uniqueName('Camera'), kind: 'camera' }); const keep = S.camNode; S.camNode = n.id; ctx.camFromFree(); if (keep == null) S.camNode = n.id; ctx.refreshTree(); ctx.renderTimeline(); buildPane(); fillCams(); ctx.toast(n.name + ' added at your view'); }
      if (id === 'camSel') ctx.select(S.camNode, true);
      if (id === 'camHere') { ctx.pushUndo(); ctx.camFromFree(); ctx.toast('Camera placed at your view'); }
      if (id === 'camLook') ctx.setCamView(!S.camView);
      if (id === 'camKey') { ctx.pushUndo(); ctx.keyNow(ctx.camNode()); }
    };
    P.oninput = e => {
      if (e.target.id === 'camLens') { c.lens = +e.target.value; $('camLensV').textContent = c.lens + 'mm'; $('camFovV').firstChild.textContent = `Field of view ${(ctx.lensFov(c) / M.DEG).toFixed(1)}° · 18–24mm wide, 35–50mm natural, 85mm+ close-up`; ctx.dirty(); }
      if (e.target.id === 'camAr') { S.outAspect = +e.target.value; const v = { '1.7778': '1024x576', '0.5625': '576x1024', '1': '1024x1024' }[e.target.value]; if (v) $('vidSize').value = v; ctx.dirty(); }
      if (e.target.id === 'camPrev') togglePreview(e.target.checked);
    };
  }
  ctx.onRefresh.push(() => { buildPane(); fillCams(); });
  $('vidSize').addEventListener('change', e => { const [w, h] = e.target.value.split('x').map(Number); S.outAspect = w / h; });
}
