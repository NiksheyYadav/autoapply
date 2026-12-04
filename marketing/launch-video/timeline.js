/*
 * Atlas beta launch video: scenes and timing.
 *
 * Deterministic by construction: every animation is a paused Web Animation that renderAt(t) seeks,
 * and the few JS-driven bits (counters, typing, drifting backdrop) are pure functions of t. The
 * renderer (render.cjs) steps t frame by frame and screenshots, so a re-render is identical.
 *
 * Honesty rules for the copy in here are in README.md. Short version: assisted apply only, Atlas
 * sends nothing, no AI-written-content claims, sample data labelled as such, no invented numbers.
 */
(() => {
  const FPS = 60;
  const DURATION = 52.4;
  const VERT = document.documentElement.classList.contains('v'); // 9:16 layout (index.html?v=1)
  const SW = VERT ? 1080 : 1920; const SH = VERT ? 1920 : 1080;   // stage size
  const $ = (id) => document.getElementById(id);
  const anims = [];
  const hooks = [];

  const EASE = {
    out: 'cubic-bezier(.16,1,.3,1)',
    io: 'cubic-bezier(.65,0,.35,1)',
    back: 'cubic-bezier(.34,1.56,.64,1)',
    lin: 'linear',
  };
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, x) => a + (b - a) * x;
  const eo = (x) => 1 - Math.pow(1 - clamp(x), 3);

  // Later animations on a property must use fill "forwards" so they cannot override earlier ones before they start.
  function anim(el, t, d, kf, easing = 'out', fill = 'both') {
    const a = el.animate(kf, { delay: Math.round(t * 1000), duration: Math.max(1, Math.round(d * 1000)), easing: EASE[easing] || easing, fill });
    a.pause();
    anims.push(a);
    return a;
  }
  const IN = (el, t, o = {}) => {
    const { d = 0.8, dy = 44, dx = 0, s = 1, blur = 10, e = 'out' } = o;
    return anim(el, t, d, [
      { opacity: 0, transform: `translate(${dx}px,${dy}px) scale(${s})`, filter: `blur(${blur}px)` },
      { opacity: 1, transform: 'translate(0px,0px) scale(1)', filter: 'blur(0px)' },
    ], e);
  };
  const FADE = (el, t, d, from, to, e = 'io', fill = 'forwards') => anim(el, t, d, [{ opacity: from }, { opacity: to }], e, fill);

  // A scene: fades in, drifts slowly (camera), then blurs and scales out.
  function scene(el, tin, tout) {
    anim(el, tin, 0.55, [{ opacity: 0 }, { opacity: 1 }], 'lin', 'both');
    anim(el, tin, tout - tin, [{ transform: 'scale(1)' }, { transform: 'scale(1.03)' }], 'lin', 'both');
    anim(el, tout, 0.5, [
      { opacity: 1, filter: 'blur(0px)', transform: 'scale(1.03)' },
      { opacity: 0, filter: 'blur(12px)', transform: 'scale(1.07)' },
    ], 'io', 'forwards');
  }

  function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  async function init() {
    await document.fonts.ready;

    /* ---------------- backdrop ---------------- */
    hooks.push((t) => {
      $('grid').style.backgroundPosition = `${t * 12}px ${t * 12}px`;
      $('o1').style.transform = `translate(${Math.sin(t * 0.31) * 70}px, ${Math.cos(t * 0.23) * 50}px)`;
      $('o2').style.transform = `translate(${Math.cos(t * 0.27) * 80}px, ${Math.sin(t * 0.35) * 60}px)`;
      $('o3').style.transform = `translate(${Math.sin(t * 0.21) * 90}px, ${Math.cos(t * 0.29) * 40}px)`;
    });

    /* ---------------- S1: the problem (0 to 4.9) ---------------- */
    const titles = ['Backend Engineer – Remote', 'Application status??', 'jobs_tracker_FINAL_v3.xlsx', 'Careers | Northwind Labs', 'Did I already apply here?', 'Resume_v14_REAL.pdf',
      'Platform Engineer | Apply', 'Untitled spreadsheet', 'Who do I know there?', 'Cover letter (copy)', 'Job alert: 47 new', 'Login | Careers Portal', 'Referral?? ask Sam', 'Data Engineer – Hybrid',
      'Follow up?', 'Salary notes', 'Apply by Friday', 'Interview prep', 'Which resume did I send?', 'Tracker (old)', 'Full-Stack Developer', 'Application received', 'Reapply?', 'Job board #9'];
    const r = rng(7);
    const tabsEl = $('tabs');
    const tabWraps = [];
    titles.forEach((title, i) => {
      const w = document.createElement('div');
      const x = 40 + r() * (SW - 420); const y = 40 + r() * (SH - 140);
      w.style.cssText = `position:absolute;left:${x}px;top:${y}px;`;
      const tab = document.createElement('div');
      tab.className = 'tab'; tab.innerHTML = `<i></i>${title}`;
      w.appendChild(tab); tabsEl.appendChild(w);
      tabWraps.push({ w, ph: r() * 6.28, sp: 0.4 + r() * 0.5, ax: 14 + r() * 26, ay: 10 + r() * 22, rot: (r() - 0.5) * 8 });
      IN(tab, 0.15 + i * 0.075, { d: 0.55, dy: 24, blur: 6 });
    });
    hooks.push((t) => tabWraps.forEach((o) => { o.w.style.transform = `translate(${Math.sin(t * o.sp + o.ph) * o.ax}px, ${Math.cos(t * o.sp + o.ph) * o.ay}px) rotate(${o.rot}deg)`; }));
    IN($('s1l1'), 0.45, { d: 0.9, dy: 50 });
    IN($('s1l2'), 1.45, { d: 0.9, dy: 50 });
    FADE($('s1l1'), 2.75, 0.6, 1, 0.22);
    FADE($('s1l2'), 2.75, 0.6, 1, 0.22);
    FADE(tabsEl, 2.75, 0.8, 1, 0.3);
    IN($('s1l3'), 2.85, { d: 1.1, dy: 40, s: 0.92 });
    scene($('s1'), 0, 4.45);

    /* ---------------- S2: meet Atlas (4.2 to 9.0) ---------------- */
    const peak = $('s2peak');
    peak.style.strokeDasharray = '1';
    anim(peak, 4.6, 1.2, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], 'io');
    anim($('s2fill'), 5.5, 0.7, [{ opacity: 0 }, { opacity: 1 }], 'out');
    anim($('s2dot'), 5.8, 0.6, [{ opacity: 0, transform: 'scale(0)' }, { opacity: 1, transform: 'scale(1)' }], 'back');
    $('s2dot').style.transformOrigin = '16px 18px';
    IN($('s2title'), 5.35, { d: 1.0, dy: 36, s: 0.94 });
    IN($('s2tag'), 6.3, { d: 0.9, dy: 28 });
    scene($('s2'), 4.2, 8.6);

    // the persistent route (HUD) draws in during S2 and then tracks the story
    anim($('rTrack'), 6.2, 1.0, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 'io');
    [0, 1, 2, 3].forEach((i) => {
      IN($('d' + i), 6.6 + i * 0.18, { d: 0.5, dy: 0, s: 0.2, blur: 0, e: 'back' });
      IN($('l' + i), 7.0 + i * 0.18, { d: 0.6, dy: 10, blur: 4 });
    });
    const lit = (i, t) => {
      anim($('d' + i), t, 0.5, [
        { background: '#0a0a0c', borderColor: 'rgba(255,255,255,.28)', boxShadow: '0 0 0 rgba(229,160,13,0)' },
        { background: '#e5a00d', borderColor: '#fde68a', boxShadow: '0 0 26px rgba(229,160,13,.85)' },
      ], 'out', 'forwards');
      anim($('l' + i), t, 0.5, [{ color: '#71717a' }, { color: '#e4e4e7' }], 'out', 'forwards');
    };
    const seg = (a, b, t0, t1) => anim($('rFill'), t0, t1 - t0, [{ transform: `scaleX(${a})` }, { transform: `scaleX(${b})` }], 'io', a === 0 ? 'both' : 'forwards');
    lit(0, 9.2);
    seg(0, 0.3333, 15.2, 16.9); lit(1, 16.7);
    seg(0.3333, 0.6667, 24.8, 26.4); lit(2, 26.2);
    seg(0.6667, 1, 32.8, 34.4); lit(3, 34.2);
    const routeEl = $('route');
    FADE(routeEl, 40.0, 0.5, 1, 0);
    // top-left brand chip + sample-data tag
    anim($('hudTop'), 8.9, 0.7, [{ opacity: 0, transform: 'translateY(-14px)' }, { opacity: 1, transform: 'translateY(0)' }], 'out');
    FADE($('hudTop'), 45.0, 0.5, 1, 0);
    anim($('sample'), 9.4, 0.6, [{ opacity: 0 }, { opacity: 1 }], 'out');
    FADE($('sample'), 40.0, 0.5, 1, 0);

    /* ---------------- S3: resume (8.8 to 16.6) ---------------- */
    scene($('s3'), 8.8, 16.15);
    IN($('s3step'), 9.2, { d: 0.7, dy: 18, blur: 4 });
    IN($('s3h'), 9.35, { d: 1.0, dy: 40 });
    IN($('s3sub'), 10.0, { d: 0.9, dy: 28 });
    IN($('paper'), 9.6, { d: 1.0, dx: -50, dy: 30, s: 0.96 });
    anim($('scan'), 10.6, 1.9, [{ top: '-90px' }, { top: '470px' }], 'lin');
    FADE($('scan'), 12.3, 0.4, 1, 0, 'out');
    const hit = (id, t) => anim($(id), t, 0.35, [{ background: '#d4d4d8', boxShadow: '0 0 0 rgba(229,160,13,0)' }, { background: '#e5a00d', boxShadow: '0 0 18px rgba(229,160,13,.7)' }], 'out', 'forwards');
    hit('h1', 11.4); hit('h2', 11.6); hit('h3', 11.95);
    IN($('parsed'), 11.1, { d: 0.9, dx: 60, dy: 0, s: 0.97 });
    ['TypeScript', 'PostgreSQL', 'React', 'Node.js', 'REST APIs', 'System design'].forEach((s, i) => {
      const c = document.createElement('span'); c.className = 'skill'; c.textContent = s; $('skills').appendChild(c);
      IN(c, 11.7 + i * 0.2, { d: 0.55, dy: 14, s: 0.6, blur: 4, e: 'back' });
    });
    anim($('atsC'), 13.5, 1.3, [{ strokeDashoffset: 402.12 }, { strokeDashoffset: 402.12 * (1 - 0.82) }], 'out');
    hooks.push((t) => { $('atsN').textContent = String(Math.round(82 * eo((t - 13.5) / 1.3))); });

    /* ---------------- S4: matches (16.0 to 26.2) ---------------- */
    scene($('s4'), 16.0, 25.75);
    IN($('s4step'), 16.4, { d: 0.7, dy: 18, blur: 4 });
    IN($('s4h'), 16.55, { d: 1.0, dy: 40 });
    IN($('s4sub'), 17.2, { d: 0.9, dy: 28 });
    const JOBS = [
      { role: 'Backend Engineer', co: 'Northwind Labs · Remote', score: 92, why: [['ok', '8 of 9 skills'], ['gap', 'Gap: Kubernetes']], top: true },
      { role: 'Platform Engineer', co: 'Lumen Systems · Bengaluru', score: 84, why: [['ok', '6 of 8 skills'], ['gap', 'Gap: Terraform']] },
      { role: 'Full-Stack Developer', co: 'Helio · Hybrid', score: 77, why: [['ok', 'React + TypeScript'], ['gap', 'Gap: GraphQL']] },
      { role: 'Data Engineer', co: 'Orbit Analytics · Remote', score: 61, why: [['ok', 'SQL + Python'], ['gap', 'Gap: Spark']] },
    ];
    const jobsEl = $('jobs'); const C = 2 * Math.PI * 44;
    JOBS.forEach((j, i) => {
      const color = j.score >= 90 ? '#e5a00d' : j.score >= 75 ? '#34d399' : '#fb923c';
      const el = document.createElement('div');
      el.className = 'card job' + (j.top ? ' top' : '');
      el.innerHTML = `<div class="sc"><svg viewBox="0 0 104 104"><circle cx="52" cy="52" r="44" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="9"/><circle class="arc" cx="52" cy="52" r="44" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg><div class="n serif">0</div></div>
        <div class="meta"><div class="role">${j.role}</div><div class="co">${j.co}</div><div class="why">${j.why.map(([k, txt]) => `<span class="pill ${k}">${k === 'ok' ? '✓' : '!'} ${txt}</span>`).join('')}</div></div>`;
      jobsEl.appendChild(el);
      const t0 = 17.0 + i * 0.42;
      IN(el, t0, { d: 0.85, dx: 110, dy: 0, s: 0.97 });
      anim(el.querySelector('.arc'), t0 + 0.35, 1.3, [{ strokeDashoffset: C }, { strokeDashoffset: C * (1 - j.score / 100) }], 'out');
      const num = el.querySelector('.n');
      hooks.push((t) => { num.textContent = String(Math.round(j.score * eo((t - t0 - 0.35) / 1.3))); });
      Array.from(el.querySelectorAll('.pill')).forEach((p, k) => IN(p, t0 + 0.9 + k * 0.18, { d: 0.5, dy: 10, blur: 3 }));
      if (!j.top) FADE(el, 22.0, 0.7, 1, 0.42);
    });

    /* ---------------- S5: apply (25.4 to 34.4) ---------------- */
    scene($('s5'), 25.4, 33.95);
    IN($('s5step'), 25.8, { d: 0.7, dy: 18, blur: 4 });
    IN($('s5h'), 25.95, { d: 1.0, dy: 40 });
    IN($('s5sub'), 26.6, { d: 0.9, dy: 28 });
    IN($('apply'), 26.2, { d: 1.0, dy: 40, s: 0.97 });
    IN($('ck1'), 27.1, { d: 0.6, dy: 14, blur: 4 }); IN($('ck2'), 27.5, { d: 0.6, dy: 14, blur: 4 }); IN($('ck3'), 27.9, { d: 0.6, dy: 14, blur: 4 });
    IN($('applyBtn'), 28.4, { d: 0.7, dy: 20, blur: 4 });
    // cursor glides to the button and clicks (measure the settled layout, not the t=0 entrance pose)
    anims.forEach((a) => { a.currentTime = 31000; });
    const vis = $('apply').parentElement.getBoundingClientRect();
    const b = $('applyBtn').getBoundingClientRect();
    const Z = VERT ? 1.07 : 1; // the vertical layout scales .vis with CSS, and measured rects are in screen pixels
    const tx = (b.left - vis.left + b.width * 0.62) / Z; const ty = (b.top - vis.top + b.height * 0.55) / Z;
    const cur = $('cursor');
    anim(cur, 29.0, 0.4, [{ opacity: 0 }, { opacity: 1 }], 'out');
    anim(cur, 29.0, 1.5, [{ transform: `translate(${tx + 190}px,${ty + 210}px)` }, { transform: `translate(${tx}px,${ty}px)` }], 'io');
    anim($('cursorSvg'), 30.55, 0.22, [{ transform: 'scale(1)' }, { transform: 'scale(.82)' }, { transform: 'scale(1)' }], 'io', 'forwards');
    anim($('applyBtn'), 30.6, 0.3, [{ transform: 'scale(1)' }, { transform: 'scale(.965)' }, { transform: 'scale(1)' }], 'io', 'forwards');
    const rip = $('rip'); rip.style.left = `${(b.width / Z) * 0.62 - 13}px`; rip.style.top = `${(b.height / Z) * 0.55 - 13}px`;
    anim(rip, 30.6, 0.7, [{ opacity: 0.8, transform: 'scale(.5)' }, { opacity: 0, transform: 'scale(5)' }], 'out');
    FADE(cur, 31.6, 0.5, 1, 0);
    // status timeline lights up, step by step
    ['st1', 'st2', 'st3'].forEach((id, i) => {
      const t = 30.9 + i * 0.95;
      anim($(id), 0, 0.001, [{ opacity: 0.32 }, { opacity: 0.32 }], 'lin', 'both');
      FADE($(id), t, 0.5, 0.32, 1, 'out');
      anim($('sd' + (i + 1)), t, 0.5, [{ background: 'transparent', borderColor: 'rgba(255,255,255,.25)', boxShadow: '0 0 0 rgba(229,160,13,0)' }, { background: '#e5a00d', borderColor: '#e5a00d', boxShadow: '0 0 16px rgba(229,160,13,.8)' }], 'out', 'forwards');
    });

    /* ---------------- S6: reach out (33.6 to 40.6) ---------------- */
    scene($('s6'), 33.6, 40.15);
    IN($('s6step'), 34.0, { d: 0.7, dy: 18, blur: 4 });
    IN($('s6h'), 34.15, { d: 1.0, dy: 40 });
    IN($('s6sub'), 34.8, { d: 0.9, dy: 28 });
    IN($('contact'), 34.4, { d: 0.9, dy: 30, s: 0.97 });
    IN($('draft'), 34.9, { d: 0.9, dy: 40, s: 0.97 });
    const DRAFT = "Hi Priya, I saw the Backend Engineer role at Northwind. I've built TypeScript and Postgres services for two years. Could I send you a short note about my background?";
    const body = $('draftBody');
    hooks.push((t) => {
      const n = Math.floor(clamp((t - 35.5) / 3.3) * DRAFT.length);
      const done = t >= 35.5 + 3.3;
      body.innerHTML = DRAFT.slice(0, n).replace(/&/g, '&amp;').replace(/</g, '&lt;') + (done && Math.floor(t * 2) % 2 ? '' : '<span class="caret"></span>');
    });
    Array.from($('btns').children).forEach((c, i) => IN(c, 39.0 + i * 0.12, { d: 0.5, dy: 12, blur: 3 }));

    /* ---------------- S7: the rules (40.0 to 45.8) ---------------- */
    scene($('s7'), 40.0, 45.35);
    IN($('s7tag'), 40.4, { d: 0.7, dy: 16, blur: 4 });
    IN($('r1'), 40.8, { d: 0.9, dx: -60, dy: 0 }); IN($('r2'), 41.9, { d: 0.9, dx: -60, dy: 0 }); IN($('r3'), 43.0, { d: 0.9, dx: -60, dy: 0 });

    /* ---------------- S8: call to action (45.0 to end) ---------------- */
    scene($('s8'), 45.0, 99);
    IN($('s8brand'), 45.5, { d: 0.9, dy: 24 });
    IN($('s8big'), 46.1, { d: 1.2, dy: 40, s: 0.9 });
    IN($('s8sub'), 47.0, { d: 0.9, dy: 26 });
    IN($('s8cta'), 47.7, { d: 0.9, dy: 30, s: 0.94, e: 'back' });
    anim($('s8cta'), 49.0, 1.4, [{ transform: 'scale(1)' }, { transform: 'scale(1.045)' }, { transform: 'scale(1)' }], 'io', 'forwards');
    IN($('s8link'), 48.5, { d: 0.8, dy: 12, blur: 4 });
    const q = $('queue');
    for (let i = 0; i < 13; i++) {
      const d = document.createElement('i'); if (i === 8) d.className = 'me'; q.appendChild(d);
      IN(d, 48.7 + i * 0.07, { d: 0.5, dy: 0, dx: -30, blur: 2, s: 0.4, e: 'back' });
      if (i === 8) anim(d, 50.0, 1.2, [{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], 'io', 'forwards');
    }

    window.renderAt = (t) => { anims.forEach((a) => { a.currentTime = t * 1000; }); hooks.forEach((h) => h(t)); };
    window.renderAt(0);
    window.FPS = FPS; window.DURATION = DURATION;
  }

  window.READY = init();
})();
