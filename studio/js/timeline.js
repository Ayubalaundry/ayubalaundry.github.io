// Motion 3D Studio — timeline: slide up/down, resize by dragging, compact/expanded, frame transport.
export function init(ctx) {
  const { $, S } = ctx, tl = $('tl');
  const fr = () => Math.round(S.time * S.fps) + 1;
  const goFrame = f => { ctx.setPlaying(false); S.time = Math.max(0, Math.min(ctx.clip().dur, (f - 1) / S.fps)); ctx.evalClip(); ctx.updateTimeUI(); };

  function toggleTimeline(force) {
    const open = force ?? tl.classList.contains('collapsed');
    tl.classList.toggle('collapsed', !open); $('tlToggle').setAttribute('aria-expanded', open);
    try { localStorage.setItem('m3d.tl', open ? '1' : '0'); } catch (e) {}
    setTimeout(() => { ctx.resize(); ctx.renderTimeline(); }, 320);
  }
  ctx.toggleTimeline = toggleTimeline;
  $('tlToggle').onclick = () => toggleTimeline();
  try { if (localStorage.getItem('m3d.tl') === '1') tl.classList.remove('collapsed'); } catch (e) {}

  // drag the grip to resize; the viewport above shrinks with it
  let drag = null;
  $('tlGrip').addEventListener('pointerdown', e => { $('tlGrip').setPointerCapture(e.pointerId); drag = { y: e.clientY, h: tl.getBoundingClientRect().height }; tl.classList.add('dragging'); });
  $('tlGrip').addEventListener('pointermove', e => {
    if (!drag) return; const max = innerHeight * 0.6, h = Math.max(90, Math.min(max, drag.h + (drag.y - e.clientY)));
    tl.style.setProperty('--tl-h', h + 'px'); ctx.resize();
  });
  const end = () => { if (!drag) return; drag = null; tl.classList.remove('dragging'); ctx.renderTimeline(); };
  $('tlGrip').addEventListener('pointerup', end); $('tlGrip').addEventListener('pointercancel', end);
  $('tlSize').onclick = () => { const big = parseFloat(getComputedStyle(tl).getPropertyValue('--tl-h')) < 240; tl.style.setProperty('--tl-h', big ? Math.min(innerHeight * 0.55, 320) + 'px' : ''); toggleTimeline(true); };

  // transport
  $('bFirst').onclick = () => goFrame(Math.round(S.playStart * S.fps) + 1);
  $('bLast').onclick = () => goFrame(Math.round(ctx.clip().dur * S.fps) + 1);
  $('bPrevF').onclick = () => goFrame(fr() - 1);
  $('bNextF').onclick = () => goFrame(fr() + 1);
  $('bStop').onclick = () => { ctx.setPlaying(false); S.time = S.playStart; ctx.evalClip(); ctx.updateTimeUI(); };
  $('bReplay').onclick = () => { ctx.setPlaying(false); S.time = S.playStart; ctx.evalClip(); ctx.setPlaying(true); };
  $('frameIn').onchange = e => goFrame(+e.target.value || 1);
  $('fpsSel').onchange = e => { const t = S.time; S.fps = +e.target.value; S.time = t; sync(); ctx.renderTimeline(); ctx.dirty(); };
  $('startF').onchange = e => { S.playStart = Math.max(0, Math.min(ctx.clip().dur - 1 / S.fps, ((+e.target.value || 1) - 1) / S.fps)); sync(); ctx.dirty(); };
  $('endF').onchange = e => { ctx.clip().dur = Math.max(2, +e.target.value || 2) / S.fps; ctx.renderTimeline(); sync(); ctx.dirty(); };
  $('tlImport').onclick = () => $('fImport').click();

  function sync() {
    $('fpsSel').value = String(S.fps);
    if (document.activeElement !== $('startF')) $('startF').value = Math.round(S.playStart * S.fps) + 1;
    if (document.activeElement !== $('endF')) $('endF').value = Math.round(ctx.clip().dur * S.fps);
  }
  ctx.onRefresh.push(sync);
  const prevTime = ctx.onTime; ctx.onTime = () => { prevTime?.(); if (document.activeElement !== $('endF')) $('endF').value = Math.round(ctx.clip().dur * S.fps); };
  sync();
}
