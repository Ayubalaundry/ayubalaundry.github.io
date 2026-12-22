// Motion 3D Studio — animation board: one-tap character and object moves, life, lip sync, posing, importing.
export function init(ctx) {
  const { S, $, esc, A, node, charRoot, pushUndo, addCharacter, spawnPoint, select, applyCharPreset, applyObjPreset, closeSheetOnPhone, lipSync, setPose, keyNow, relax, afterEdit, toast, dirty } = ctx;
  const FIG = {
    stand: '<svg viewBox="0 0 40 40"><circle cx="20" cy="7" r="3.5"/><path d="M20 11v13M20 24l-4 11M20 24l4 11M20 14l-6 9M20 14l6 9"/></svg>',
    walk: '<svg viewBox="0 0 40 40"><circle cx="21" cy="7" r="3.5"/><path d="M20 11l-1 13M19 24l-6 10M19 24l5 6 1 5M20 14l-6 7M20 14l6 6"/></svg>',
    run: '<svg viewBox="0 0 40 40"><circle cx="24" cy="7" r="3.5"/><path d="M22 11l-4 12M18 23l-8 5M18 23l6 5-2 7M21 14l-8 2M21 14l7 5 4-3"/></svg>',
    wave: '<svg viewBox="0 0 40 40"><circle cx="18" cy="7" r="3.5"/><path d="M18 11v13M18 24l-4 11M18 24l4 11M18 14l-6 9M18 14l7-3 3-8M30 4l2 2M31 9h3"/></svg>',
    talk: '<svg viewBox="0 0 40 40"><circle cx="16" cy="8" r="3.5"/><path d="M16 12v12M16 24l-4 11M16 24l4 11M16 15l-5 6 3 2M16 15l6 5 4-3"/><path d="M24 5h10v6h-6l-3 3v-3h-1z"/></svg>',
    sit: '<svg viewBox="0 0 40 40"><circle cx="17" cy="7" r="3.5"/><path d="M17 11v12h10v12M17 14l7 5M6 23h22"/></svg>',
    kneel: '<svg viewBox="0 0 40 40"><circle cx="21" cy="9" r="3.5"/><path d="M20 13v11l-8 1v9M20 24v10h8M20 16l5 3-2 4"/></svg>',
    jump: '<svg viewBox="0 0 40 40"><circle cx="20" cy="6" r="3.5"/><path d="M20 10v11M20 21l-6 5 2 5M20 21l6 5-2 5M20 13l-7-6M20 13l7-6M8 37h24"/></svg>',
    clap: '<svg viewBox="0 0 40 40"><circle cx="20" cy="7" r="3.5"/><path d="M20 11v13M20 24l-4 11M20 24l4 11M20 14l-5 5 5 2M20 14l5 5-5 2M27 17l3-2M27 21h4"/></svg>',
    dance: '<svg viewBox="0 0 40 40"><circle cx="19" cy="6" r="3.5"/><path d="M19 10l1 13M20 23l-7 6 1 6M20 23l6 4 2 8M19 13h-8l-3-5M19 13l7 4 4-4"/></svg>',
    head: '<svg viewBox="0 0 40 40"><circle cx="20" cy="15" r="7"/><path d="M20 22v6M12 36c1-5 4-8 8-8s7 3 8 8M8 15H5M35 15h-3"/></svg>',
    point: '<svg viewBox="0 0 40 40"><circle cx="15" cy="7" r="3.5"/><path d="M15 11v13M15 24l-4 11M15 24l4 11M15 14l-5 8M15 14h16M28 11l3 3-3 3"/></svg>',
    spin: '<svg viewBox="0 0 40 40"><path d="M30 20a10 10 0 11-4-8"/><path d="M27 6v7h-7"/></svg>',
    bounce: '<svg viewBox="0 0 40 40"><circle cx="20" cy="9" r="5"/><path d="M8 34c6 0 6-12 12-12s6 12 12 12M6 36h28"/></svg>',
    pop: '<svg viewBox="0 0 40 40"><rect x="13" y="13" width="14" height="14" rx="2"/><path d="M8 8l3 3M32 8l-3 3M8 32l3-3M32 32l-3-3"/></svg>',
    float: '<svg viewBox="0 0 40 40"><rect x="13" y="8" width="14" height="12" rx="2"/><path d="M10 28c3-2 5 2 8 0s5 2 8 0 5 2 8 0M10 34c3-2 5 2 8 0s5 2 8 0"/></svg>',
    drive: '<svg viewBox="0 0 40 40"><path d="M5 24h30v-5l-5-6H13l-6 6H5z"/><circle cx="12" cy="27" r="3"/><circle cx="28" cy="27" r="3"/></svg>',
  };
  const PRE_ICON = { 'Stand relaxed': 'stand', 'Idle breathing': 'stand', Walk: 'walk', Run: 'run', Wave: 'wave', Talk: 'talk', Clap: 'clap', Jump: 'jump', 'Sit down': 'sit', 'Kneel and pray': 'kneel', Point: 'point', 'Nod yes': 'head', 'Shake no': 'head', 'Look around': 'head', 'Afro dance': 'dance', 'T-pose': 'stand', Spin: 'spin', Bounce: 'bounce', 'Pop in': 'pop', Float: 'float', 'Drive forward': 'drive' };
  function buildAnimate() {
    const n = node(S.sel), P = $('p-animate'), cr = n ? charRoot(n) : null;
    if (!n || n.kind === 'camera') {
      P.innerHTML = `<div class="card"><b>Pick who to animate</b><p class="note">Tap a character or object in the scene first. New here? Add a character and try <b>Walk</b>.</p><div class="btns"><button class="pri" id="anAddChar">Add a character</button></div></div>
      <div class="card"><b>How animation works</b><p class="note">1. Move the red line on the timeline to a time.<br>2. Pick a move below, or pose the body yourself and press <b>Key</b>.<br>3. Do it again later on the timeline. Motion 3D fills in the movement between.</p></div>`;
      P.onclick = e => { if (e.target.closest('#anAddChar')) { pushUndo(); const c = addCharacter({ at: spawnPoint() }); select(c.id, true); } };
      P.oninput = null; return;
    }
    const o = S.opts;
    const opts = `<div class="card"><div class="row"><label>Speed</label><input type="range" min="0.4" max="2" step="0.05" id="oSpeed" value="${o.speed}"><b id="oSpeedV" style="width:44px;text-align:right">${o.speed.toFixed(2)}×</b></div>
      ${cr ? `<div class="row"><label>Steps</label><input type="range" min="2" max="16" step="1" id="oSteps" value="${o.steps}"><b id="oStepsV" style="width:44px;text-align:right">${o.steps}</b></div>
      <div class="row"><label>Talk/dance</label><input type="range" min="1" max="20" step="0.5" id="oSecs" value="${o.seconds}"><b id="oSecsV" style="width:44px;text-align:right">${o.seconds}s</b></div>` : ''}
      <p class="note">Moves start at the red line (now ${S.time.toFixed(1)} s). Add one after another to tell a story.</p></div>`;
    if (cr) {
      P.innerHTML = `<div class="sec">${esc(cr.name)} · one-tap moves</div>${opts}<div class="presets">${Object.entries(A.CHAR_PRESETS).map(([k, v]) => `<button class="pre" data-pre="${esc(k)}">${FIG[PRE_ICON[k]] || FIG.stand}<b>${esc(k)}</b><span>${esc(v.desc)}</span></button>`).join('')}</div>
        <div class="sec">Life</div><label class="toggle"><span>Always alive: breathing and small natural moves</span><input type="checkbox" id="aLife" ${cr.rig.life !== false ? 'checked' : ''}></label>
        <div class="sec">Voice</div><div class="card"><b>Lip sync</b><p class="note">${S.audio ? 'Voice: ' + esc(S.audio.name) : 'Choose a real voice recording. The mouth moves with the words and the sound goes into your video.'}</p><div class="btns"><button class="pri" id="aLip">Choose voice recording…</button></div></div>
        <div class="sec">Bring in more</div><div class="btns"><button id="aImport">Import model or animation…</button><button id="aAddChar">Add another character</button></div>
        <div class="sec">Pose by hand</div><div class="btns"><button id="aPose" class="${S.pose ? 'pri' : ''}">${S.pose ? 'Pose mode is on' : 'Start posing'}</button><button id="aKey">Key this pose</button><button id="aReset">Reset pose</button></div>`;
    } else {
      P.innerHTML = `<div class="sec">${esc(n.name)} · object moves</div>${opts}<div class="presets">${Object.entries(A.OBJ_PRESETS).map(([k, v]) => `<button class="pre" data-obj="${esc(k)}">${FIG[PRE_ICON[k]]}<b>${esc(k)}</b><span>${esc(v.desc)}</span></button>`).join('')}</div>
        <div class="card" style="margin-top:10px"><b>Your own movement</b><p class="note">Move the red line, drag the object with the handles, and it is saved there automatically (Auto key). Or press <b>Key</b>.</p></div>`;
    }
    P.oninput = e => {
      if (e.target.id === 'oSpeed') { o.speed = +e.target.value; $('oSpeedV').textContent = o.speed.toFixed(2) + '×'; }
      if (e.target.id === 'oSteps') { o.steps = +e.target.value; $('oStepsV').textContent = o.steps; }
      if (e.target.id === 'oSecs') { o.seconds = +e.target.value; $('oSecsV').textContent = o.seconds + 's'; }
      if (e.target.id === 'aLife') { cr.rig.life = e.target.checked; dirty(); }
    };
    P.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.pre) { applyCharPreset(cr, b.dataset.pre); closeSheetOnPhone(); }
      else if (b.dataset.obj) { applyObjPreset(n, b.dataset.obj); closeSheetOnPhone(); }
      else if (b.id === 'aLip') { $('fAudio').onchange = () => { const f = $('fAudio').files[0]; $('fAudio').value = ''; if (f) lipSync(f, cr); }; $('fAudio').click(); }
      else if (b.id === 'aImport') $('fImport').click();
      else if (b.id === 'aAddChar') { pushUndo(); const c = addCharacter({ at: spawnPoint() }); select(c.id, true); }
      else if (b.id === 'aPose') { setPose(!S.pose); closeSheetOnPhone(); }
      else if (b.id === 'aKey') { pushUndo(); keyNow(cr); }
      else if (b.id === 'aReset') { pushUndo(); for (const id of cr.rig.bones) { const k = node(id); if (!k) continue; const r = k.rest || { t: k.t, q: [0, 0, 0, 1], s: k.s }; k.t = [...r.t]; k.q = [...r.q]; k.s = [...r.s]; } relax(cr); afterEdit(cr); toast('Pose reset'); }
    };
  }

  ctx.buildAnimate = buildAnimate;
  buildAnimate();
}
