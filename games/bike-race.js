/* ══════════════════════════════════════
   BUMPY BIKE DASH — Kids Game Buzz, ages 5+
   Original game: all art is drawn in code, no images.
   Loaded on demand by openGame('bike') in index.html.
   ══════════════════════════════════════ */
(function () {
  'use strict';

  const VIEW_H = 400;   // world units visible top-to-bottom
  const BASE = 300;     // flat ground level (y grows downward)
  const G = 1500;       // gravity
  const ACC = 330;      // pedal power
  const MAXV = 400;     // top speed
  const STEP = 2;       // ground sample spacing
  const START_X = 120;
  const SAVE_KEY = 'kgb-bike-best';

  const CRASH_IMPACT = 330; // landing harder than this (speed into the ground) = fall off
  const FUEL_SECS = 14;      // a full tank lasts 14 seconds of pedalling
  const SPARE_SECS = 16;     // the one-time spare tank: enough to miss 2 fruits once at a normal pace
  const FRUIT_EVERY = 12;    // a fruit every 12 seconds (at Robo's pace)
  const FRUIT_REACH = [150, 80];   // F works from 150 before a fruit to 80 after it
  const NO_FUEL_SPEED = 180;
  const FRUITS = ['🍎', '🍌', '🍓', '🍇', '🍊', '🍉', '🍐'];

  // Each track is about one minute long at Robo's speed
  const LEVELS = [
    { name: 'Sunny Meadow', icon: '🌼', len: 15900, hillA: 16, bumpMin: 16, bumpMax: 42, gap: [280, 440], rival: 265,
      sky: ['#81D4FA', '#E1F5FE'], far: '#A5D6A7', top: '#7CB342', dirt: '#8D6E63', deco: 'tree' },
    { name: 'Desert Dunes', icon: '🌵', len: 16800, hillA: 24, bumpMin: 20, bumpMax: 46, gap: [260, 420], rival: 280,
      sky: ['#FFB74D', '#FFF3E0'], far: '#FFE0B2', top: '#FFCA28', dirt: '#D7A35A', deco: 'cactus' },
    { name: 'Snowy Hills', icon: '⛄', len: 15900, hillA: 30, bumpMin: 24, bumpMax: 54, gap: [240, 400], rival: 265,
      sky: ['#64B5F6', '#E3F2FD'], far: '#CFD8DC', top: '#FFFFFF', dirt: '#90A4AE', deco: 'pine' },
  ];

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function loadBest() {
    try {
      const a = JSON.parse(localStorage.getItem(SAVE_KEY));
      if (Array.isArray(a) && a.length === LEVELS.length) return a;
    } catch (e) { /* storage blocked */ }
    return LEVELS.map(() => 0);
  }
  function saveBest(b) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(b)); } catch (e) { /* ignore */ } }

  /* Small sound effects, using the page's shared sound switch and AudioContext */
  function sfx(freq, dur, type, vol, slideTo) {
    if (typeof soundOn !== 'undefined' && !soundOn) return;
    if (typeof getAC !== 'function') return;
    try {
      const ac = getAC();
      if (ac.state === 'suspended') ac.resume();
      const t = ac.currentTime;
      const g = ac.createGain();
      g.gain.setValueAtTime(vol || 0.2, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      g.connect(ac.destination);
      const o = ac.createOscillator();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      o.connect(g);
      o.start(t);
      o.stop(t + dur + 0.02);
    } catch (e) { /* audio unavailable */ }
  }

  /* ── Track: rolling hills + bumps, same layout every time for a given level ── */
  function buildTrack(lv, idx) {
    let seed = 7 + idx * 101;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

    const bumps = [];
    for (let x = 650; x < lv.len - 350; x += lv.gap[0] + rnd() * (lv.gap[1] - lv.gap[0])) {
      const h = lv.bumpMin + rnd() * (lv.bumpMax - lv.bumpMin);
      bumps.push({ x, h, w: 34 + rnd() * 24 + h * 0.4 });
    }
    const ph = rnd() * 6;
    const n = Math.ceil((lv.len + 2000) / STEP) + 1;
    const ys = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i * STEP;
      const env = clamp((x - 300) / 350, 0, 1) * clamp((lv.len + 250 - x) / 300, 0, 1);
      let h = lv.hillA * (Math.sin(x / 240 + ph) + 0.6 * Math.sin(x / 97 + ph * 2));
      for (const b of bumps) {
        const d = (x - b.x) / b.w;
        if (d > -3 && d < 3) h += b.h * Math.exp(-d * d);
      }
      ys[i] = BASE - env * h;
    }

    const groundAt = (x) => {
      const f = clamp(x, 0, (n - 1) * STEP) / STEP;
      const i = Math.min(n - 2, Math.floor(f));
      return ys[i] + (ys[i + 1] - ys[i]) * (f - i);
    };
    const slopeAt = (x) => (groundAt(x + 4) - groundAt(x - 4)) / 8;
    const angleAt = (x) => Math.atan2(groundAt(x + 22) - groundAt(x - 22), 44);
    const curvAt = (x) => (groundAt(x + 6) - 2 * groundAt(x) + groundAt(x - 6)) / 36;

    // Stars: one before each bump, plus one floating over the bigger bumps
    const stars = [];
    bumps.forEach((b) => {
      stars.push({ x: b.x - 120, lift: 42, got: false });
      if (b.h > 30) stars.push({ x: b.x, lift: 72, got: false });
    });

    // Fruits are fuel: one every 12 seconds at Robo's pace, on a flat bit away from the bumps
    const fruits = [];
    for (let x = lv.rival * FRUIT_EVERY; x < lv.len - 300; x += lv.rival * FRUIT_EVERY) {
      let fx = x;
      for (let i = 0; i < 60 && bumps.some((b) => Math.abs(b.x - fx) < b.w * 2.2); i++) fx -= 10;
      fruits.push({ x: fx, lift: 40, kind: FRUITS[Math.floor(rnd() * FRUITS.length)], got: false });
    }

    const decos = [];
    for (let x = 200; x < lv.len + 1200; x += 220 + rnd() * 260) decos.push({ x, s: 0.8 + rnd() * 0.5 });

    const tr = { len: lv.len, groundAt, slopeAt, angleAt, curvAt, stars, fruits, decos, bumps, signs: [] };
    // Find the bumps you can fall on, and put a "slow down" sign before each one.
    // Test riders try every bump at full speed, then ride the whole track flat out
    // and again slowing at the signs; any jump that ends in a fall flags its bump.
    const flag = (takeoffX) => {
      let best = null;
      for (const b of bumps) if (b.x - b.w * 1.5 <= takeoffX && (!best || b.x > best.x)) best = b;
      if (best) best.big = true;
    };
    bumps.forEach((b) => {
      const r = newRider(b.x - 260, tr, '', '', '');
      r.v = MAXV; r.canCrash = true;
      for (let i = 0; i < 400 && r.x < b.x + 300 && !r.crashed; i++) step(r, true, false, 1 / 120, tr, null);
      if (r.crashed) flag(r.takeoffX);
    });
    const signAt = (b) => b.x - 250;
    [false, true, true].forEach((careful) => {
      const r = newRider(START_X, tr, '', '', '');
      r.canCrash = true;
      for (let i = 0; i < 120 * 200 && r.x < lv.len; i++) {
        const slow = careful && r.v > 200 && bumps.some((b) => b.big && r.x > signAt(b) && r.x < b.x - 20);
        step(r, !slow, slow, 1 / 120, tr, null);
        if (r.crashed) { flag(r.takeoffX); Object.assign(r, { crashed: false, v: 0, air: false, y: tr.groundAt(r.x) }); }
      }
    });
    bumps.forEach((b) => { if (b.big) tr.signs.push(signAt(b)); });

    return tr;
  }

  function newRider(x, tr, bike, helmet, name) {
    return { x, y: tr.groundAt(x), v: 0, vx: 0, vy: 0, air: false, angle: tr.angleAt(x),
      wob: 0, spin: 0, bike, helmet, name, crashed: false, canCrash: false, fallT: 0 };
  }

  /* ── Physics for one rider. Land too hard after a jump and you fall off. ── */
  function step(r, go, brake, dt, tr, hooks) {
    r.wob = Math.max(0, r.wob - dt);
    if (r.crashed) { r.fallT += dt; return; }
    if (!r.air) {
      const ang = Math.atan(tr.slopeAt(r.x));
      const c = Math.cos(ang), sn = Math.sin(ang);
      const top = r.noFuel ? NO_FUEL_SPEED : r.wob > 0 ? MAXV * 0.5 : MAXV * 1.15;
      r.v += go ? ACC * dt : -40 * dt;
      if (brake) r.v -= 520 * dt;
      r.v -= 300 * sn * dt;                       // uphill slows, downhill speeds up
      r.v = clamp(r.v, 0, Math.max(top, r.v - 400 * dt));
      const vx = r.v * c;
      if (r.v > 140 && vx * vx * tr.curvAt(r.x) > G) {   // ground falls away faster than gravity: jump!
        r.air = true;
        r.takeoffX = r.x;
        r.vx = vx;
        r.vy = r.v * sn;
        r.x += r.vx * dt;
        r.y += r.vy * dt;
      } else {
        r.x += vx * dt;
        r.y = tr.groundAt(r.x);
        r.angle += (tr.angleAt(r.x) - r.angle) * Math.min(1, dt * 20);
      }
    } else {
      r.vy += G * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.angle += (Math.atan2(r.vy, r.vx) * 0.7 - r.angle) * Math.min(1, dt * 4);   // nose follows the flight
      const gy = tr.groundAt(r.x);
      if (r.y >= gy) {
        const ga = tr.angleAt(r.x);
        const impact = r.vy * Math.cos(ga) - r.vx * Math.sin(ga);   // speed into the ground
        r.y = gy;
        r.air = false;
        r.v = Math.max(0, r.vx * Math.cos(ga) + r.vy * Math.sin(ga));
        r.lastImpact = impact;
        if (r.canCrash && impact > CRASH_IMPACT) {
          r.crashed = true; r.fallT = 0; r.crashV = r.v; r.v = 0;
          if (hooks && hooks.crash) hooks.crash(r);
        } else if (impact > CRASH_IMPACT * 0.7) { r.wob = 0.7; if (hooks && hooks.wobble) hooks.wobble(r); }
        else if (hooks && hooks.land) hooks.land(r);
      }
    }
    r.spin += (r.air ? r.vx : r.v) * dt / 13;
  }

  /* ── Drawing helpers ── */
  function starPath(ctx, x, y, r, rot) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * 0.45 : r;
      const a = rot - Math.PI / 2 + (i * Math.PI) / 5;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
  }

  function drawDeco(ctx, kind, x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    if (kind === 'tree') {
      ctx.fillStyle = '#795548';
      ctx.fillRect(-5, -40, 10, 42);
      ctx.fillStyle = '#43A047';
      [[0, -62, 24], [-16, -46, 17], [16, -46, 17]].forEach(([cx, cy, r]) => {
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      });
    } else if (kind === 'cactus') {
      ctx.fillStyle = '#558B2F';
      const rr = (x0, y0, w, h) => { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x0, y0, w, h, w / 2) : ctx.rect(x0, y0, w, h); ctx.fill(); };
      rr(-7, -60, 14, 62);
      rr(-22, -42, 10, 22); rr(-22, -26, 18, 9);
      rr(12, -50, 10, 22); rr(4, -34, 18, 9);
    } else {
      ctx.fillStyle = '#2E7D32';
      [[-26, 0, 26, -34], [-20, -24, 20, -56], [-14, -46, 14, -76]].forEach(([l, b, r, t]) => {
        ctx.beginPath(); ctx.moveTo(l, b); ctx.lineTo(r, b); ctx.lineTo(0, t); ctx.closePath(); ctx.fill();
      });
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(-6, -66); ctx.lineTo(6, -66); ctx.lineTo(0, -76); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#6D4C41';
      ctx.fillRect(-4, 0, 8, 6);
    }
    ctx.restore();
  }

  function drawFallen(ctx, r, t) {
    const k = Math.min(1, r.fallT * 4);
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.angle);
    ctx.lineCap = 'round';
    // bike on its side
    ctx.save();
    ctx.translate(-6, 0);
    ctx.rotate(-0.25 * k);
    ctx.strokeStyle = '#263238'; ctx.lineWidth = 4.5;
    ctx.beginPath(); ctx.ellipse(-22, -8, 12, 5, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(22, -8, 12, 5, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = r.bike; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-22, -8); ctx.lineTo(-6, -16); ctx.lineTo(14, -16); ctx.lineTo(22, -8); ctx.stroke();
    ctx.restore();
    // rider sitting up, a bit dizzy
    const rx = 30 + 18 * k;
    ctx.strokeStyle = '#1565C0'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(rx, -6); ctx.lineTo(rx + 16, -3); ctx.stroke();
    ctx.strokeStyle = r.helmet; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(rx, -6); ctx.lineTo(rx - 4, -26); ctx.stroke();
    ctx.fillStyle = '#FFCC80';
    ctx.beginPath(); ctx.arc(rx - 5, -36, 8.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = r.helmet;
    ctx.beginPath(); ctx.arc(rx - 5, -37, 10, Math.PI * 1.02, Math.PI * 2.05); ctx.fill();
    ctx.restore();
    // dizzy stars circling the head
    ctx.save();
    ctx.font = '14px sans-serif'; ctx.textAlign = 'center';
    for (let i = 0; i < 3; i++) {
      const a = t * 4 + (i * Math.PI * 2) / 3;
      ctx.fillText('⭐', r.x + rx - 5 + Math.cos(a) * 16, r.y - 54 + Math.sin(a) * 5);
    }
    ctx.restore();
  }

  // A fruit that is easy to spot: glowing halo, spinning rays, white badge, twinkles
  function drawFruit(ctx, x, y, t, kind) {
    const pulse = 1 + Math.sin(t * 5) * 0.08;
    ctx.save();
    const glow = ctx.createRadialGradient(x, y, 4, x, y, 48 * pulse);
    glow.addColorStop(0, 'rgba(255,255,255,.95)');
    glow.addColorStop(0.45, 'rgba(255,64,129,.55)');
    glow.addColorStop(1, 'rgba(255,64,129,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(x, y, 48 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.translate(x, y);
    ctx.save();
    ctx.rotate(t * 1.5);
    ctx.strokeStyle = '#F50057'; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4, r2 = (i % 2 ? 33 : 40) * pulse;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * 26, Math.sin(a) * 26); ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2); ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(0, 0, 22, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = '#C51162'; ctx.stroke();
    ctx.font = '30px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(kind, 0, 2);
    // two little twinkles
    ctx.fillStyle = '#fff';
    [[-24, -20, 0], [22, 18, 2]].forEach(([dx, dy, ph]) => {
      const k = Math.max(0, Math.sin(t * 6 + ph)) * 7;
      if (k < 1) return;
      ctx.beginPath();
      ctx.moveTo(dx, dy - k); ctx.lineTo(dx + k * 0.3, dy); ctx.lineTo(dx, dy + k); ctx.lineTo(dx - k * 0.3, dy); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(dx - k, dy); ctx.lineTo(dx, dy + k * 0.3); ctx.lineTo(dx + k, dy); ctx.lineTo(dx, dy - k * 0.3); ctx.closePath(); ctx.fill();
    });
    ctx.restore();
  }

  function drawSign(ctx, x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#8D6E63'; ctx.fillRect(-2.5, -46, 5, 48);
    ctx.fillStyle = '#FFD600'; ctx.strokeStyle = '#212121'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, -78); ctx.lineTo(19, -56); ctx.lineTo(0, -34); ctx.lineTo(-19, -56); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#212121'; ctx.font = '20px "Fredoka One", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('!', 0, -48);
    ctx.font = '11px "Fredoka One", sans-serif'; ctx.fillStyle = '#B71C1C';
    ctx.fillText('SLOW', 0, -82);
    ctx.restore();
  }

  function drawBike(ctx, r, t) {
    if (r.crashed) { drawFallen(ctx, r, t); return; }
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.angle + (r.wob > 0 ? Math.sin(t * 32) * 0.18 * (r.wob / 0.7) : 0));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // wheels
    [-22, 22].forEach((wx) => {
      ctx.save();
      ctx.translate(wx, -13);
      ctx.lineWidth = 4.5; ctx.strokeStyle = '#263238';
      ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#90A4AE';
      for (let i = 0; i < 3; i++) {
        const a = r.spin + (i * Math.PI) / 3;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * 10, Math.sin(a) * 10); ctx.lineTo(-Math.cos(a) * 10, -Math.sin(a) * 10); ctx.stroke();
      }
      ctx.fillStyle = '#ECEFF1';
      ctx.beginPath(); ctx.arc(0, 0, 2.5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    });
    // frame
    ctx.strokeStyle = r.bike; ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-22, -13); ctx.lineTo(-6, -30); ctx.lineTo(14, -30); ctx.lineTo(22, -13);
    ctx.moveTo(-6, -30); ctx.lineTo(2, -14); ctx.lineTo(14, -30);
    ctx.moveTo(14, -30); ctx.lineTo(17, -40);
    ctx.stroke();
    ctx.strokeStyle = '#37474F'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(-11, -33); ctx.lineTo(-1, -33); ctx.moveTo(13, -41); ctx.lineTo(21, -41); ctx.stroke();
    // rider
    const pedal = r.spin * 1.4;
    ctx.strokeStyle = '#1565C0'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-5, -36); ctx.lineTo(2 + Math.cos(pedal) * 5, -18 + Math.sin(pedal) * 5); ctx.stroke();
    ctx.strokeStyle = r.helmet; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(-5, -36); ctx.lineTo(4, -55); ctx.stroke();
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(4, -52); ctx.lineTo(18, -42); ctx.stroke();
    ctx.fillStyle = '#FFCC80';
    ctx.beginPath(); ctx.arc(8, -65, 8.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = r.helmet;
    ctx.beginPath(); ctx.arc(8, -66, 10, Math.PI * 1.02, Math.PI * 2.05); ctx.fill();
    ctx.fillStyle = '#263238';
    ctx.beginPath(); ctx.arc(12, -65, 1.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // name tag (kept upright)
    ctx.save();
    ctx.font = '13px "Fredoka One", sans-serif';
    ctx.textAlign = 'center';
    const tw = ctx.measureText(r.name).width + 12;
    const ty = r.y - 96 - (r.tag || 0);
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(r.x - tw / 2, ty - 12, tw, 18, 9); else ctx.rect(r.x - tw / 2, ty - 12, tw, 18);
    ctx.fill();
    ctx.fillStyle = r.bike;
    ctx.fillText(r.name, r.x, ty + 2);
    ctx.restore();
  }

  /* ══════════════════════════════════════
     GAME SHELL (menu → rules → race → result)
     ══════════════════════════════════════ */
  const RIVALS = [
    { name: 'Robo', bike: '#5E35B1', helmet: '#29B6F6', start: 60, mul: 1, tag: 0 },
    { name: 'Pip', bike: '#00897B', helmet: '#F06292', start: 30, mul: 0.96, tag: 20 },
  ];
  const PLACES = ['1st', '2nd', '3rd'];
  const MEDALS = ['🥇', '🥈', '🥉'];

  window.renderBikeRace = function (el) {
    injectStyles();
    let raf = 0, last = 0, s = null, canvas = null, ctx = null, cssW = 0, cssH = 0, dpr = 1, rulesKey = null;
    const input = { go: new Set(), brake: new Set() };
    const isGo = () => input.go.size > 0;
    const isBrake = () => input.brake.size > 0;

    function stopLoop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('resize', resize);
      if (rulesKey) { window.removeEventListener('keydown', rulesKey); rulesKey = null; }
    }
    window._gameCleanup = stopLoop;

    /* ── Menu ── */
    function showMenu() {
      stopLoop();
      const best = loadBest();
      el.innerHTML = `<div class="br-wrap">
        <div class="br-menu-title">Pick a track! 🏁</div>
        <div class="br-tracks">
          ${LEVELS.map((lv, i) => {
            const open = i === 0 || best[i - 1] > 0;
            return `<button class="br-track" data-i="${i}" ${open ? '' : 'disabled'}>
              <span class="br-ti">${open ? lv.icon : '🔒'}</span>
              <b>${lv.name}</b>
              <span class="br-st">${open ? '★'.repeat(best[i]) + '☆'.repeat(3 - best[i]) : 'Finish ' + LEVELS[i - 1].name + ' first'}</span>
            </button>`;
          }).join('')}
        </div>
        <p class="br-help">Race <b>Robo</b> and <b>Pip</b> to the flag! You'll see the rules before the race starts.</p>
      </div>`;
      el.querySelectorAll('.br-track').forEach((b) =>
        b.addEventListener('click', () => showRules(+b.dataset.i)));
    }

    /* ── Rules, shown before every race picked from the menu ── */
    function showRules(idx) {
      stopLoop();
      const lv = LEVELS[idx];
      el.innerHTML = `<div class="br-wrap">
        <div class="br-menu-title">${lv.icon} ${lv.name}: how to play</div>
        <ul class="br-rules">
          <li><span>🏁</span><div>Race <b style="color:#5E35B1">Robo</b> and <b style="color:#00897B">Pip</b>. First to the flag wins!</div></li>
          <li><span>▶</span><div>Hold <b>GO</b> (or <kbd>→</kbd> / <kbd>Space</kbd>) to ride. <b>STOP</b> (or <kbd>←</kbd>) slows you down.</div></li>
          <li><span>⚠️</span><div>A yellow <b>SLOW</b> sign means a big bump. Go too fast and you <b>fall off</b>!
            Press <kbd>R</kbd> (or tap the blue <b>R</b>) to get back on.</div></li>
          <li><span>🍎</span><div>Fruit is your <b>fuel</b>. When you reach a fruit, press <kbd>F</kbd> (or tap <b>🍎 F</b>) to grab it.</div></li>
          <li><span>⛽</span><div>A full tank lasts <b>14 seconds</b> of riding, and each fruit fills it up again.
            <b>Once</b> per race a <b>spare tank</b> saves you, so you can miss 2 fruits one time.</div></li>
          <li><span>🚨</span><div>When you hear the alarm and see <b>"Out of fuel in 3…"</b>, grab a fruit fast!
            With no fuel your bike goes very slowly until you grab the next fruit.</div></li>
          <li><span>🤖</span><div>Robo and Pip eat the fruit too if they get there first, so <b>hurry</b>!</div></li>
          <li><span>⭐</span><div>Stars: 1 for finishing, 1 for winning, 1 for no falls.</div></li>
        </ul>
        <button class="br-start">Let's race! ▶</button>
        <p class="br-help">Tip: press <kbd>Enter</kbd> to start.</p>
      </div>`;
      const go = () => startRace(idx);
      el.querySelector('.br-start').addEventListener('click', go);
      rulesKey = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      window.addEventListener('keydown', rulesKey);
    }

    /* ── Race ── */
    function startRace(idx) {
      stopLoop();
      window._gameCleanup = stopLoop;
      const lv = LEVELS[idx];
      const tr = buildTrack(lv, idx);
      s = {
        idx, lv, tr, t: 0, count: 3.2, phase: 'count', raceT: 0, got: 0, parts: [],
        P: newRider(START_X, tr, '#E53935', '#FFB300', 'You'),
        rivals: RIVALS.map((d) => {
          const r = newRider(START_X + d.start, tr, d.bike, d.helmet, d.name);
          r.tag = d.tag;
          return { r, mul: d.mul, done: null, prevX: r.x };
        }),
        playerDone: null, doneT: 0, resultShown: false,
        fuel: FUEL_SECS, spare: true, onSpare: false, warning: false, alarmT: 0,
        falls: 0, fruitsGot: 0, toast: null, fruitNear: false,
      };
      s.P.canCrash = true;   // Robo and Pip are pros and never fall
      input.go.clear(); input.brake.clear();

      el.innerHTML = `<div class="br-wrap">
        <div class="br-stage">
          <canvas class="br-canvas" aria-label="Bike race track"></canvas>
          <button class="br-back" aria-label="Back to tracks">◀ Tracks</button>
          <button class="br-btn br-brake" aria-label="Slow down">STOP</button>
          <button class="br-btn br-fuel" aria-label="Grab fruit">🍎<small>F</small></button>
          <button class="br-btn br-go" aria-label="Go">GO ▶</button>
          <button class="br-resume" aria-label="Get back on the bike" hidden>R<small>Get back on!</small></button>
          <div class="br-result" hidden></div>
        </div>
        <p class="br-help br-help-race"><b>GO ▶</b> / <kbd>→</kbd> ride · <b>STOP</b> / <kbd>←</kbd> slow down · <kbd>F</kbd> grab fruit · <kbd>R</kbd> get back on</p>
        <p class="br-rotate">📱 Tip: turn your phone sideways for a bigger track!</p>
      </div>`;
      canvas = el.querySelector('.br-canvas');
      ctx = canvas.getContext('2d');

      const hold = (btn, set) => {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          set.add(e.pointerId);
          btn.classList.add('on');
          try { btn.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        });
        const up = (e) => { set.delete(e.pointerId); if (!set.size) btn.classList.remove('on'); };
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => btn.addEventListener(ev, up));
        btn.addEventListener('contextmenu', (e) => e.preventDefault());
      };
      hold(el.querySelector('.br-go'), input.go);
      hold(el.querySelector('.br-brake'), input.brake);
      const fuelBtn = el.querySelector('.br-fuel');
      fuelBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); grabFruit(); });
      fuelBtn.addEventListener('contextmenu', (e) => e.preventDefault());
      // touching the right half of the track also means GO
      canvas.addEventListener('pointerdown', (e) => {
        const r = canvas.getBoundingClientRect();
        if (e.clientX - r.left > r.width / 2) {
          input.go.add(e.pointerId);
          try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        }
      });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) =>
        canvas.addEventListener(ev, (e) => input.go.delete(e.pointerId)));
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      el.querySelector('.br-back').addEventListener('click', showMenu);
      el.querySelector('.br-resume').addEventListener('click', resumeRide);

      window.addEventListener('keydown', onKey);
      window.addEventListener('keyup', onKey);
      window.addEventListener('resize', resize);
      resize();
      sfx(520, 0.15, 'square', 0.1);
      last = 0;
      raf = requestAnimationFrame(frame);
    }

    // Put the bike back on a flat bit of track just behind where it fell
    function resumeRide() {
      const { P, tr } = s;
      if (!P.crashed || P.fallT < 0.5) return;
      let x = P.x - 40;
      for (let i = 0; i < 40 && Math.abs(tr.slopeAt(x)) > 0.08; i++) x -= 10;
      Object.assign(P, { x, y: tr.groundAt(x), v: 0, vx: 0, vy: 0, air: false, crashed: false, wob: 0, angle: tr.angleAt(x) });
      el.querySelector('.br-resume').hidden = true;
      sfx(523, 0.12, 'triangle', 0.15, 784);
    }

    // The fruit you can grab right now with F, if any
    function fruitInReach() {
      const { P, tr } = s;
      if (P.crashed || s.phase !== 'race') return null;
      for (const f of tr.fruits) {
        if (f.got || f.passed) continue;
        if (f.x - P.x < FRUIT_REACH[0] && P.x - f.x < FRUIT_REACH[1]) return f;
      }
      return null;
    }

    function grabFruit() {
      if (!s || !canvas) return;
      const f = fruitInReach();
      if (!f) { sfx(200, 0.08, 'square', 0.06); return; }
      f.got = true; f.mine = true;
      s.fruitsGot++;
      s.fuel = FUEL_SECS;
      s.onSpare = false;
      sfx(660, 0.2, 'triangle', 0.16, 1320);
      burst(f.x, s.tr.groundAt(f.x) - f.lift, '#81C784', 14, 170);
      toast('Yum! Fuel full! ⛽', '#2E7D32');
    }

    function toast(text, color) { s.toast = { text, color, t: 2.2 }; }

    // "fuel running out" alarm tune: a quick two-note siren, repeated every half second
    function alarmBeep() {
      sfx(988, 0.16, 'square', 0.07);
      setTimeout(() => { if (s && s.warning) sfx(740, 0.16, 'square', 0.07); }, 220);
    }

    function onKey(e) {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (key === 'r') { if (e.type === 'keydown' && s && s.P.crashed) { e.preventDefault(); resumeRide(); } return; }
      if (key === 'f') { if (e.type === 'keydown' && !e.repeat) { e.preventDefault(); grabFruit(); } return; }
      const goKeys = ['ArrowRight', 'ArrowUp', ' ', 'Spacebar', 'd', 'w'];
      const brakeKeys = ['ArrowLeft', 'ArrowDown', 'a', 's'];
      const set = goKeys.includes(key) ? input.go : brakeKeys.includes(key) ? input.brake : null;
      if (!set) return;
      e.preventDefault();
      if (e.type === 'keydown') set.add('k' + key); else set.delete('k' + key);
    }

    function resize() {
      if (!canvas) return;
      const stage = canvas.parentElement;
      cssW = stage.clientWidth;
      const ratio = cssW > 560 ? 0.56 : 0.85;
      const maxH = window.innerHeight - (window.innerHeight < 500 ? 70 : 170);
      cssH = Math.round(clamp(Math.min(cssW * ratio, maxH), 190, 520));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.style.height = cssH + 'px';
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const portraitPhone = cssW <= 560 && window.innerHeight > window.innerWidth;
      stage.style.setProperty('--btn', (portraitPhone ? Math.min(80, Math.floor(cssW * 0.26)) : Math.round(clamp(cssH * 0.22, 58, 96))) + 'px');
      el.querySelector('.br-back').style.top = Math.round(46 * cssH / VIEW_H) + 'px';   // just under the timer
      if (s) draw();
    }

    function frame(ts) {
      raf = requestAnimationFrame(frame);
      const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0;
      last = ts;
      let left = dt;
      while (left > 0) { const h = Math.min(left, 1 / 120); update(h); left -= h; }
      draw();
    }

    function burst(x, y, color, n, speed) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, sp = speed * (0.4 + Math.random() * 0.6);
        s.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: 0.6, color });
      }
    }

    const hooks = {
      wobble: (r) => { if (r === s.P) sfx(320, 0.35, 'triangle', 0.18, 140); burst(r.x, r.y, '#BCAAA4', 6, 90); },
      land: (r) => { if (r === s.P) sfx(180, 0.1, 'sine', 0.12); burst(r.x, r.y, 'rgba(188,170,164,.8)', 3, 60); },
      crash: (r) => {
        s.falls++;
        sfx(240, 0.5, 'sawtooth', 0.16, 60);
        burst(r.x, r.y, '#BCAAA4', 14, 160);
        if (navigator.vibrate) try { navigator.vibrate(120); } catch (_) { /* ignore */ }
      },
    };

    // Robo keeps a steady speed and waits a little when far ahead, so the race stays close
    function rivalTarget(rv, playerX) {
      const gap = rv.r.x - playerX;
      return s.lv.rival * rv.mul * (gap > 450 ? 0.75 : gap < -400 ? 1.15 : 1);
    }

    function update(dt) {
      const { P, tr, lv } = s;
      s.t += dt;
      if (s.toast) { s.toast.t -= dt; if (s.toast.t <= 0) s.toast = null; }
      if (s.phase === 'count') {
        const before = Math.ceil(s.count);
        s.count -= dt;
        const now = Math.ceil(s.count);
        if (s.count <= 0) { s.phase = 'race'; sfx(1040, 0.35, 'square', 0.12); }
        else if (now !== before) sfx(520, 0.15, 'square', 0.1);
        return;
      }
      s.raceT += dt;   // keeps running after you finish, so rivals' finish times stay right

      // fuel: burns while you pedal; one spare tank per race; alarm for the last 3 seconds
      const pedalling = s.phase === 'race' && isGo() && !P.crashed;
      if (pedalling && s.fuel > 0) {
        s.fuel = Math.max(0, s.fuel - dt);
        if (s.fuel === 0 && s.spare) {
          s.spare = false; s.onSpare = true; s.fuel = SPARE_SECS;
          toast('Spare tank! ⛽ You only get this once', '#1565C0');
          sfx(523, 0.15, 'triangle', 0.15, 1046);
        } else if (s.fuel === 0) {
          toast('Out of fuel! Press F at the next fruit 🍎', '#C62828');
          sfx(300, 0.6, 'sawtooth', 0.14, 80);
        }
      }
      s.fuelLeft = s.fuel + (s.spare ? SPARE_SECS : 0);
      s.warning = s.phase === 'race' && s.fuel > 0 && s.fuelLeft <= 3;
      if (s.warning) {
        s.alarmT -= dt;
        if (s.alarmT <= 0) { s.alarmT = 0.5; alarmBeep(); }
      } else s.alarmT = 0;
      P.noFuel = s.fuel <= 0 && s.phase === 'race';
      step(P, pedalling, isBrake() || s.phase === 'done', dt, tr, hooks);
      const resumeBtn = el.querySelector('.br-resume');
      if (resumeBtn && resumeBtn.hidden === (P.crashed && P.fallT > 0.5)) resumeBtn.hidden = !resumeBtn.hidden;

      for (const rv of s.rivals) {
        const R = rv.r;
        const past = R.x > lv.len + 150;
        rv.prevX = R.x;
        step(R, !past && R.v < rivalTarget(rv, P.x), past, dt, tr, hooks);
        if (R.x >= lv.len && rv.done === null) rv.done = s.raceT;
        // rivals eat fruit they reach first (but leave it alone while you are out of fuel)
        if (!P.noFuel) for (const f of tr.fruits) {
          if (f.got || rv.prevX >= f.x || R.x < f.x) continue;
          f.got = true; f.by = R.name;
          burst(f.x, tr.groundAt(f.x) - f.lift, '#E57373', 8, 120);
          if (R.x > P.x && s.phase === 'race') { toast(R.name + ' ate the fuel ' + f.kind + '! Hurry!', '#C62828'); sfx(330, 0.3, 'square', 0.1, 220); }
        }
      }

      // fruits you rode past without grabbing them
      for (const f of tr.fruits) {
        if (f.passed || P.x - f.x < FRUIT_REACH[1]) continue;
        f.passed = true;
        if (f.mine || s.phase !== 'race' || (s.toast && f.by)) continue;
        toast('Missed a fruit! Press F next time 🍎', '#E65100');
      }
      const near = !!fruitInReach();
      if (near !== s.fruitNear) { s.fruitNear = near; el.querySelector('.br-fuel').classList.toggle('ready', near); }

      if (P.x >= lv.len && s.playerDone === null) {
        s.playerDone = s.raceT;
        s.phase = 'done';
        const first = s.rivals.every((rv) => rv.done === null);
        if (first) { if (typeof playWin === 'function') playWin(); } else sfx(660, 0.4, 'triangle', 0.15);
        burst(lv.len, tr.groundAt(lv.len) - 60, '#FFD54F', 24, 220);
      }
      if (s.phase === 'done') {
        s.doneT += dt;
        if (!s.resultShown && s.doneT > 1.3) showResult();
      }

      // collect stars
      const bx = P.x, by = P.y - 32;
      for (const st of tr.stars) {
        if (st.got || Math.abs(st.x - bx) > 50) continue;
        const sy = tr.groundAt(st.x) - st.lift;
        if (Math.hypot(st.x - bx, sy - by) < 44) {
          st.got = true;
          s.got++;
          sfx(1320, 0.18, 'triangle', 0.14, 1760);
          burst(st.x, sy, '#FFD54F', 10, 150);
        }
      }
      for (const p of s.parts) { p.vy += 300 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
      s.parts = s.parts.filter((p) => p.life > 0);
    }

    // shrink text so it always fits across narrow phone screens
    function fitFont(txt, size, maxW) {
      ctx.font = size + 'px "Fredoka One", sans-serif';
      const w = ctx.measureText(txt).width;
      if (w > maxW) ctx.font = Math.floor(size * maxW / w) + 'px "Fredoka One", sans-serif';
    }

    function pill(x, y, w, h) {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, h / 2); else ctx.rect(x, y, w, h);
    }

    function draw() {
      const { P, tr, lv } = s;
      const k = cssH / VIEW_H;
      const viewW = cssW / k;
      const camX = P.x - viewW * 0.3;
      ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);

      // sky
      const sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
      sky.addColorStop(0, lv.sky[0]); sky.addColorStop(1, lv.sky[1]);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, viewW, VIEW_H);
      ctx.fillStyle = '#FFF59D';
      ctx.beginPath(); ctx.arc(viewW - 70, 90, 30, 0, Math.PI * 2); ctx.fill();
      // clouds (slow parallax)
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      for (let i = 0; i < 6; i++) {
        const span = viewW + 240;
        const cx = ((i * 260 - camX * 0.15) % span + span) % span - 120;
        const cy = 60 + (i % 3) * 32;
        [[0, 0, 22], [22, -8, 18], [-20, 4, 15], [40, 4, 14]].forEach(([dx, dy, r]) => {
          ctx.beginPath(); ctx.arc(cx + dx, cy + dy, r, 0, Math.PI * 2); ctx.fill();
        });
      }
      // far hills
      ctx.fillStyle = lv.far;
      ctx.beginPath(); ctx.moveTo(0, VIEW_H);
      for (let sx = 0; sx <= viewW + 10; sx += 10) {
        const wx = sx + camX * 0.35;
        ctx.lineTo(sx, 225 + 22 * Math.sin(wx / 170) + 12 * Math.sin(wx / 63));
      }
      ctx.lineTo(viewW, VIEW_H); ctx.fill();

      ctx.save();
      ctx.translate(-camX, 0);
      // decorations behind the track
      for (const d of tr.decos) {
        if (d.x < camX - 80 || d.x > camX + viewW + 80) continue;
        drawDeco(ctx, lv.deco, d.x, tr.groundAt(d.x) + 6, d.s);
      }
      // finish flag
      const fx = lv.len, fy = tr.groundAt(fx);
      if (fx > camX - 100 && fx < camX + viewW + 100) {
        ctx.fillStyle = '#ECEFF1'; ctx.fillRect(fx - 3, fy - 150, 6, 150);
        for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) {
          ctx.fillStyle = (r + c) % 2 ? '#212121' : '#FFFFFF';
          ctx.fillRect(fx + 3 + c * 10, fy - 148 + r * 10 + Math.sin(s.t * 6 + c) * 2, 10, 10);
        }
        ctx.font = '22px "Fredoka One", sans-serif'; ctx.textAlign = 'center';
        ctx.fillStyle = '#C62828'; ctx.fillText('FINISH', fx, fy - 160);
      }
      // ground
      const x0 = Math.floor(camX / 6) * 6 - 6;
      ctx.beginPath();
      ctx.moveTo(x0, VIEW_H + 20);
      for (let x = x0; x <= camX + viewW + 12; x += 6) ctx.lineTo(x, tr.groundAt(x));
      ctx.lineTo(camX + viewW + 12, VIEW_H + 20);
      ctx.closePath();
      ctx.fillStyle = lv.dirt; ctx.fill();
      ctx.beginPath();
      for (let x = x0; x <= camX + viewW + 12; x += 6) ctx.lineTo(x, tr.groundAt(x) + 5);
      ctx.lineWidth = 12; ctx.strokeStyle = lv.top; ctx.stroke();
      // start and finish stripes on the ground
      [START_X + 40, lv.len].forEach((lx) => {
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = i % 2 ? '#212121' : '#FFFFFF';
          ctx.fillRect(lx - 6 + (i % 2) * 6, tr.groundAt(lx) - 1 + i * 6, 6, 6);
          ctx.fillStyle = i % 2 ? '#FFFFFF' : '#212121';
          ctx.fillRect(lx + (i % 2 ? -6 : 0), tr.groundAt(lx) - 1 + i * 6, 6, 6);
        }
      });
      // slow-down signs before the dangerous bumps
      for (const sx of tr.signs) {
        if (sx < camX - 40 || sx > camX + viewW + 40) continue;
        drawSign(ctx, sx, tr.groundAt(sx) + 4);
      }
      // fruits (fuel), with an "F" bubble as you get close
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const f of tr.fruits) {
        if (f.got || f.x < camX - 40 || f.x > camX + viewW + 40) continue;
        const y = tr.groundAt(f.x) - f.lift - 6 + Math.sin(s.t * 4 + f.x) * 4;
        drawFruit(ctx, f.x, y, s.t + f.x, f.kind);
        const ahead = f.x - P.x;
        if (!f.passed && ahead < 320 && ahead > -FRUIT_REACH[1] && s.phase === 'race') {
          const ready = ahead < FRUIT_REACH[0];
          const pulse = ready ? 1 + Math.sin(s.t * 14) * 0.12 : 1;
          ctx.save();
          ctx.translate(f.x, y - 54);
          ctx.scale(pulse, pulse);
          ctx.fillStyle = ready ? '#43A047' : 'rgba(255,255,255,.9)';
          ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fill();
          ctx.lineWidth = 3; ctx.strokeStyle = ready ? '#fff' : '#43A047'; ctx.stroke();
          ctx.fillStyle = ready ? '#fff' : '#2E7D32';
          ctx.font = '18px "Fredoka One", sans-serif';
          ctx.fillText('F', 0, 1);
          ctx.restore();
        }
      }
      ctx.textBaseline = 'alphabetic';
      // stars
      for (const st of tr.stars) {
        if (st.got || st.x < camX - 40 || st.x > camX + viewW + 40) continue;
        const sy = tr.groundAt(st.x) - st.lift + Math.sin(s.t * 3 + st.x) * 4;
        starPath(ctx, st.x, sy, 15, Math.sin(s.t * 2 + st.x) * 0.3);
        ctx.fillStyle = '#FFD54F'; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = '#FF8F00'; ctx.stroke();
      }
      // riders (rivals behind you)
      for (const rv of s.rivals) drawBike(ctx, rv.r, s.t);
      drawBike(ctx, P, s.t);
      // sparkles and dust
      for (const p of s.parts) {
        ctx.globalAlpha = clamp(p.life / 0.6, 0, 1);
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // next fruit still off-screen to the right: show a glowing arrow at the edge
      const nextFruit = tr.fruits.find((f) => !f.got && !f.passed && f.x > P.x);
      if (nextFruit && nextFruit.x > camX + viewW + 20 && nextFruit.x - P.x < 2600 && s.phase === 'race') {
        const ax = viewW - 44, ay = 200 + Math.sin(s.t * 6) * 4;
        ctx.save();
        ctx.globalAlpha = 0.75 + Math.sin(s.t * 8) * 0.25;
        ctx.fillStyle = '#E91E63';
        pill(ax - 34, ay - 20, 74, 40); ctx.fill();
        ctx.beginPath(); ctx.moveTo(ax + 40, ay - 14); ctx.lineTo(ax + 54, ay); ctx.lineTo(ax + 40, ay + 14); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff';
        pill(ax - 30, ay - 16, 34, 32); ctx.fill();
        ctx.font = '22px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(nextFruit.kind, ax - 13, ay + 1);
        ctx.font = '18px "Fredoka One", sans-serif'; ctx.fillStyle = '#fff';
        ctx.fillText('▶', ax + 22, ay + 1);
        ctx.restore();
      }

      // HUD: progress bar with everyone on it
      const bx0 = viewW * 0.3, bx1 = viewW * 0.7, by = 26;
      ctx.lineCap = 'round';
      ctx.lineWidth = 10; ctx.strokeStyle = 'rgba(255,255,255,.75)';
      ctx.beginPath(); ctx.moveTo(bx0, by); ctx.lineTo(bx1, by); ctx.stroke();
      const prog = (x) => bx0 + (bx1 - bx0) * clamp((x - START_X) / (lv.len - START_X), 0, 1);
      ctx.font = '18px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('🏁', bx1 + 14, by);
      [...s.rivals.map((rv) => rv.r), P].forEach((r) => {
        ctx.fillStyle = r.bike; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(prog(r.x), by, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      });
      // stars + time
      ctx.font = '22px "Fredoka One", sans-serif';
      ctx.textAlign = 'left';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.fillStyle = '#1A237E';
      const stxt = '⭐ ' + s.got + ' / ' + tr.stars.length;
      ctx.strokeText(stxt, 14, by + 2); ctx.fillText(stxt, 14, by + 2);
      ctx.textAlign = 'right';
      const ttxt = '⏱ ' + (s.playerDone ?? s.raceT).toFixed(1) + 's';
      ctx.strokeText(ttxt, viewW - 14, by + 2); ctx.fillText(ttxt, viewW - 14, by + 2);
      // fuel gauge (seconds of riding left) + the one-time spare tank
      const gy = by + 32, gw = 124, frac = clamp(s.fuel / FUEL_SECS, 0, 1);
      ctx.font = '20px sans-serif'; ctx.textAlign = 'left';
      ctx.fillText('⛽', 12, gy);
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      pill(42, gy - 10, gw, 20); ctx.fill();
      if (frac > 0 && !(s.warning && Math.sin(s.t * 14) < 0)) {
        ctx.fillStyle = s.onSpare ? '#1E88E5' : s.fuelLeft <= 3 ? '#E53935' : frac > 0.5 ? '#43A047' : '#FB8C00';
        pill(45, gy - 7, Math.max(14, (gw - 6) * frac), 14); ctx.fill();
      }
      if (s.fuel <= 0 && Math.sin(s.t * 10) > 0) { ctx.lineWidth = 3; ctx.strokeStyle = '#E53935'; pill(42, gy - 10, gw, 20); ctx.stroke(); }
      ctx.font = '12px "Fredoka One", sans-serif';
      ctx.fillStyle = s.spare ? '#1565C0' : 'rgba(96,125,139,.6)';
      pill(172, gy - 9, 52, 18); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
      ctx.fillText(s.spare ? '+SPARE' : 'USED', 198, gy + 1);
      ctx.textBaseline = 'alphabetic';

      // big messages in the middle
      const msg = (txt, color, y, size) => {
        fitFont(txt, size || 30, viewW - 24); ctx.textAlign = 'center';
        ctx.lineWidth = 6; ctx.strokeStyle = '#fff'; ctx.fillStyle = color;
        ctx.strokeText(txt, viewW / 2, y); ctx.fillText(txt, viewW / 2, y);
      };
      if (P.crashed && s.phase === 'race') msg('Oops! You fell! Press R', '#E53935', 110);
      else if (P.noFuel) msg('Out of fuel! Press F at the next fruit 🍎', '#E65100', 110, 26);
      else if (s.warning) {
        const n = Math.max(1, Math.ceil(s.fuelLeft));
        msg('🚨 Out of fuel in ' + n + ' second' + (n > 1 ? 's' : '') + '! Grab a fruit!', Math.sin(s.t * 12) > 0 ? '#E53935' : '#B71C1C', 110, 26);
      }
      if (s.toast) {
        ctx.save();
        ctx.globalAlpha = clamp(s.toast.t / 0.3, 0, 1);
        fitFont(s.toast.text, 22, viewW - 60);
        const w = ctx.measureText(s.toast.text).width + 36;
        ctx.fillStyle = s.toast.color;
        pill(viewW / 2 - w / 2, 136, w, 38); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(s.toast.text, viewW / 2, 156);
        ctx.restore();
      }

      // countdown
      if (s.phase === 'count' || (s.phase === 'race' && s.raceT < 0.7)) {
        const txt = s.phase === 'count' ? String(Math.max(1, Math.ceil(s.count))) : 'GO!';
        ctx.font = '110px "Fredoka One", sans-serif'; ctx.textAlign = 'center';
        ctx.lineWidth = 10; ctx.strokeStyle = '#fff'; ctx.fillStyle = s.phase === 'count' ? '#FF7043' : '#43A047';
        ctx.strokeText(txt, viewW / 2, 210); ctx.fillText(txt, viewW / 2, 210);
      }
    }

    // A rival still on the track: ride it to the flag off-screen to get its finish time
    function finishTime(rv) {
      if (rv.done !== null) return rv.done;
      const R = Object.assign({}, rv.r);
      let t = s.raceT;
      while (R.x < s.lv.len && t < s.raceT + 120) {
        step(R, R.v < s.lv.rival * rv.mul, false, 1 / 60, s.tr, null);
        t += 1 / 60;
      }
      return t;
    }

    function showResult() {
      s.resultShown = true;
      const rows = [{ name: 'You', color: s.P.bike, t: s.playerDone }]
        .concat(s.rivals.map((rv) => ({ name: rv.r.name, color: rv.r.bike, t: finishTime(rv) })))
        .sort((a, b) => a.t - b.t);
      const place = rows.findIndex((r) => r.name === 'You');
      const won = place === 0;
      const by = won ? rows[1].t - rows[0].t : s.playerDone - rows[0].t;
      // 1 star for finishing, +1 for winning, +1 for riding without falling off
      const rating = 1 + (won ? 1 : 0) + (s.falls === 0 ? 1 : 0);
      const best = loadBest();
      if (rating > best[s.idx]) { best[s.idx] = rating; saveBest(best); }
      if (typeof gtag !== 'undefined') gtag('event', 'race_finish', { game_name: 'bike', track: s.idx + 1, place: place + 1, stars: rating });
      const next = s.idx + 1 < LEVELS.length ? s.idx + 1 : null;
      const box = el.querySelector('.br-result');
      box.innerHTML = `
        <div class="br-r-big">${won ? '🏆' : MEDALS[place]}</div>
        <div class="br-r-title">${won ? `You won by ${by.toFixed(1)}s!` : `${rows[0].name} won by ${by.toFixed(1)}s. You came ${PLACES[place]}!`}</div>
        <div class="br-r-stars">${'★'.repeat(rating)}${'☆'.repeat(3 - rating)}</div>
        <table class="br-r-table">${rows.map((r, i) => `<tr class="${r.name === 'You' ? 'me' : ''}">
          <td>${MEDALS[i]}</td><td style="color:${r.color}">${r.name}</td><td>${r.t.toFixed(1)}s</td>
          <td>${i === 0 ? '' : '+' + (r.t - rows[0].t).toFixed(1) + 's'}</td></tr>`).join('')}</table>
        <div class="br-r-info">⭐ ${s.got} / ${s.tr.stars.length} · 🍎 ${s.fruitsGot} · ${s.falls === 0 ? 'No falls! 🎉' : '💥 Falls: ' + s.falls}</div>
        <div class="br-r-btns">
          <button class="restart-btn" data-a="again">🔄 Race again</button>
          ${next !== null ? `<button class="restart-btn br-next" data-a="next">▶ ${LEVELS[next].name}</button>` : ''}
          <button class="restart-btn" data-a="menu">🏁 Tracks</button>
        </div>`;
      box.hidden = false;
      box.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
        const a = b.dataset.a;
        if (a === 'again') startRace(s.idx);
        else if (a === 'next') showRules(next);
        else showMenu();
      }));
    }

    showMenu();
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = { LEVELS, buildTrack, step, newRider, CRASH_IMPACT, MAXV, FUEL_SECS, SPARE_SECS, FRUIT_REACH };

  /* ── Styles (injected once, so index.html stays small) ── */
  function injectStyles() {
    if (document.getElementById('br-styles')) return;
    const css = `
.br-wrap { text-align:center; user-select:none; -webkit-user-select:none; }
.br-menu-title { font-family:'Fredoka One',cursive; font-size:1.6rem; margin:4px 0 14px; color:var(--navy); }
.br-tracks { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:14px; }
.br-track { border:none; border-radius:20px; padding:16px 10px; cursor:pointer; background:linear-gradient(135deg,#E1F5FE,#B3E5FC); color:var(--navy);
  font-family:'Nunito',sans-serif; display:flex; flex-direction:column; align-items:center; gap:4px; box-shadow:0 5px 14px rgba(0,0,0,.12); transition:transform .15s; }
.br-track:nth-child(2) { background:linear-gradient(135deg,#FFF3E0,#FFCC80); }
.br-track:nth-child(3) { background:linear-gradient(135deg,#F3E5F5,#E1F5FE); }
.br-track:hover:not(:disabled) { transform:translateY(-4px) scale(1.03); }
.br-track:disabled { opacity:.55; cursor:not-allowed; }
.br-track b { font-family:'Fredoka One',cursive; font-size:1.2rem; font-weight:400; }
.br-ti { font-size:2.6rem; }
.br-st { color:#FF8F00; font-size:1.3rem; letter-spacing:2px; min-height:1.5rem; }
.br-track:disabled .br-st { font-size:.8rem; color:#555; letter-spacing:0; }
.br-help { font-size:.9rem; color:#546E7A; margin-top:14px; line-height:1.5; }
.br-stage { position:relative; width:100%; border-radius:18px; overflow:hidden; touch-action:none; box-shadow:0 4px 14px rgba(0,0,0,.12); }
.br-canvas { display:block; width:100%; touch-action:none; }
.br-btn { position:absolute; bottom:10px; width:var(--btn,80px); height:var(--btn,80px); border-radius:50%; border:4px solid rgba(255,255,255,.9);
  font-family:'Fredoka One',cursive; font-size:calc(var(--btn,80px) * .26); color:#fff; cursor:pointer; touch-action:none;
  box-shadow:0 5px 0 rgba(0,0,0,.25); opacity:.88; transition:transform .06s; -webkit-tap-highlight-color:transparent; }
.br-btn.on { transform:translateY(4px) scale(.95); box-shadow:0 1px 0 rgba(0,0,0,.25); opacity:1; }
.br-go { right:12px; background:#43A047; }
.br-fuel { left:50%; transform:translateX(-50%); background:#FB8C00; font-size:calc(var(--btn,80px) * .34); line-height:1; display:flex; flex-direction:column; align-items:center; justify-content:center; }
.br-fuel small { font-size:.5em; }
.br-fuel.on, .br-fuel:active { transform:translateX(-50%) translateY(4px) scale(.95); }
.br-fuel.ready { background:#43A047; opacity:1; animation:brReady .5s ease-in-out infinite; }
@keyframes brReady { 0%,100% { box-shadow:0 5px 0 rgba(0,0,0,.25), 0 0 0 0 rgba(67,160,71,.7); } 50% { box-shadow:0 5px 0 rgba(0,0,0,.25), 0 0 0 12px rgba(67,160,71,0); } }
.br-rules { list-style:none; text-align:left; max-width:620px; margin:0 auto; display:grid; gap:8px; }
.br-rules li { display:flex; gap:10px; align-items:flex-start; background:#F5F9FF; border-radius:14px; padding:8px 12px; font-size:.95rem; line-height:1.4; color:#37474F; }
.br-rules li span { font-size:1.4rem; line-height:1.1; min-width:1.8rem; text-align:center; }
.br-wrap kbd { display:inline-block; background:#fff; border:2px solid #B0BEC5; border-bottom-width:3px; border-radius:6px; padding:0 6px; font-family:'Fredoka One',cursive; font-size:.85em; color:var(--navy); }
.br-start { margin-top:14px; background:var(--green); color:#fff; font-family:'Fredoka One',cursive; font-size:1.4rem; border:none; border-radius:16px; padding:10px 36px; cursor:pointer; box-shadow:0 5px 0 #2E7D32; }
.br-start:active { transform:translateY(3px); box-shadow:0 2px 0 #2E7D32; }
.br-r-table { border-collapse:collapse; font-weight:800; color:#37474F; margin:2px 0; }
.br-r-table td { padding:1px 8px; text-align:left; }
.br-r-table tr.me { background:#FFF8E1; }
.br-brake { left:12px; background:#E53935; }
.br-back { position:absolute; top:40px; right:10px; border:none; border-radius:99px; padding:4px 12px; background:rgba(255,255,255,.85);
  font-family:'Fredoka One',cursive; font-size:.85rem; color:var(--navy); cursor:pointer; }
.br-result { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px;
  background:rgba(255,255,255,.92); animation:popIn .25s ease; padding:8px; overflow:auto; justify-content:safe center; }
.br-result[hidden] { display:none; }
.br-resume { position:absolute; left:66%; top:55%; transform:translate(-50%,-50%); width:112px; height:112px; border-radius:50%;
  border:5px solid #fff; background:#1E88E5; color:#fff; font-family:'Fredoka One',cursive; font-size:3rem; line-height:1;
  display:flex; flex-direction:column; align-items:center; justify-content:center; cursor:pointer; box-shadow:0 6px 0 rgba(0,0,0,.25);
  animation:brPulse .9s ease-in-out infinite; -webkit-tap-highlight-color:transparent; }
.br-resume small { font-size:.72rem; margin-top:2px; }
.br-resume[hidden] { display:none; }
@keyframes brPulse { 0%,100% { transform:translate(-50%,-50%) scale(1); } 50% { transform:translate(-50%,-50%) scale(1.08); } }
.br-r-big { font-size:3.2rem; line-height:1; }
.br-r-title { font-family:'Fredoka One',cursive; font-size:1.5rem; color:var(--navy); }
.br-r-stars { font-size:2.2rem; color:#FFB300; letter-spacing:4px; line-height:1.1; }
.br-r-info { font-weight:800; color:#546E7A; }
.br-r-btns { display:flex; flex-wrap:wrap; gap:8px; justify-content:center; }
.br-r-btns .restart-btn { margin-top:6px; }
.br-r-btns .br-next { background:var(--green); color:#fff; }
.br-rotate { display:none; font-size:.85rem; color:#546E7A; margin-top:8px; font-weight:700; }
@media (max-width:560px) and (orientation:portrait) {
  .br-rotate { display:block; }
  /* tall phone screen: move the big buttons under the track so they don't hide it */
  .br-stage { overflow:visible; box-shadow:none; padding-bottom:calc(var(--btn,80px) + 14px); }
  .br-canvas { border-radius:18px; box-shadow:0 4px 14px rgba(0,0,0,.12); }
  .br-btn { bottom:0; }
  .br-go { right:6%; } .br-brake { left:6%; }
  .br-result { border-radius:18px; }
}
@media (max-height:500px) { .br-help-race { display:none; } .br-r-big { font-size:1.6rem; } .br-r-stars { font-size:1.3rem; } .br-r-title { font-size:1.15rem; } .br-r-table { font-size:.85rem; } }

/* the race opens the game window wider, and full screen on phones */
.modal.modal-race { max-width:960px; }
.modal.modal-race .modal-body { padding:10px 14px 16px; }
@media (max-width:700px), (max-height:500px) {
  .modal-overlay.race-open { padding:0; }
  .modal.modal-race { max-width:none; width:100%; height:100%; max-height:none; border-radius:0; }
  .modal.modal-race .modal-header { padding:8px 14px 0; }
  .modal.modal-race .modal-header h2 { font-size:1.25rem; }
  .modal.modal-race .close-btn { width:34px; height:34px; }
  .modal.modal-race .modal-body { padding:8px 10px 10px; }
}`;
    const tag = document.createElement('style');
    tag.id = 'br-styles';
    tag.textContent = css;
    document.head.appendChild(tag);
  }
})();
