import { shapes, groups, variants, conflicts } from './catalog.js';

function photoUrl(folder, id, extension) {
  const file = String(id).padStart(2, '0');
  return new URL('./media/' + folder + '/' + file + '.' + extension, document.baseURI).href;
}

const $ = (id) => document.getElementById(id),
  stage = $('stage'),
  view = $('view'),
  body = document.body,
  scaleForMobile = matchMedia('(max-aspect-ratio: 5/4)'),
  reduce = matchMedia('(prefers-reduced-motion:reduce)');
const root = $('layers'),
  layers = {},
  picks = [],
  current = groups.map((g) => g.ids[0]);
let worn = new Set([3, 14, 16, 10, 11]),
  detail = null,
  hover = null,
  panX = 0,
  panY = 0,
  drag = null,
  inDetail = false,
  toastTimer,
  frame = 0,
  lastActive,
  anchor = null;
const pad = (n) => String(n).padStart(2, '0'),
  groupOf = (id) => groups.find((g) => g.ids.includes(id));
function canvas(w, h) {
  let c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
function load(id) {
  const img = new Image();
  img.src = photoUrl('thumbs', id, 'jpg');
  return img.decode().then(() => img);
}
// Model each exposure as a change relative to the unadorned hand. Separate
// the contact lighting from the foreground so an adjacent cast shadow can
// never erase another setting. The hard path is only for UI and highlights.
const stack = (() => {
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const ease = (x) => {
    const a = clamp(x);
    return a * a * (3 - 2 * a);
  };
  const regions = new Map();
  function sample(x, y, w, h) {
    const key = [x, y, w, h].join();
    if (regions.has(key)) return regions.get(key);
    const c = canvas(w, h).getContext('2d');
    c.drawImage($('base'), -x, -y);
    const data = c.getImageData(0, 0, w, h).data;
    regions.set(key, data);
    return data;
  }
  function field(path, w, h, blur, width, left) {
    const q = canvas(w, h).getContext('2d');
    q.filter = 'blur(' + blur + 'px)';
    q.lineJoin = 'round';
    q.lineCap = 'round';
    q.translate(-left, 0);
    q.lineWidth = width;
    q.stroke(path);
    q.fill(path);
    return q.getImageData(0, 0, w, h).data;
  }
  function blend(id, img, metal, w, h, ox, oy, x, y, shadow, wrist, art) {
    const raw = canvas(w, h),
      g = raw.getContext('2d');
    g.drawImage(img, wrist ? -16 : -8, wrist ? -8 : -14);
    const cut = canvas(w, h),
      cc = cut.getContext('2d');
    cc.clip(metal);
    cc.drawImage(raw, 0, 0);
    const source = g.getImageData(0, 0, w, h),
      s = source.data,
      base = sample(ox, oy, w, h);
    const face = canvas(w, h),
      fg = face.getContext('2d'),
      front = fg.createImageData(w, h),
      f = front.data;
    const bg = art.getContext('2d'),
      shade = bg.createImageData(w, h),
      a = shade.data;
    const fine = field(metal, w, h, wrist ? 2.8 : 1.9, wrist ? 13 : 9, 0);
    const broad = field(metal, w, h, shadow * 0.53, shadow * 2.6, shadow * 0.7);
    const moved = x !== ox || y !== oy;
    // The wrist tapers. At the wide cuff's new slot the top contact is 12px
    // higher, the underside 6px lower. Fit both ends, not just the midpoint.
    const ry = id === 3 ? 1.052 : id === 4 ? 0.984 : 1,
      ty = id === 3 ? -17 : id === 4 ? 6 : 0;
    const target = moved ? sample(x, y, w, h) : base;
    for (let row = 0; row < h; row++) {
      const destY = Math.max(0, Math.min(h - 1, Math.round(row * ry + ty + oy - y)));
      for (let col = 0; col < w; col++) {
        const i = (row * w + col) * 4,
          j = (destY * w + col) * 4;
        const center = fine[i + 3] / 255,
          reach = broad[i + 3] / 255;
        if (center + reach < 0.004) continue;
        const dr = s[i] - base[i],
          dg = s[i + 1] - base[i + 1],
          db = s[i + 2] - base[i + 2];
        const delta = 0.22 * dr + 0.7 * dg + 0.08 * db;
        const contrast = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
        const boundary = ease(Math.min(row, h - 1 - row) / 7);
        // Keep tiny chain holes, prongs and rim highlights from the exposure.
        // Unchanged skin receives no plate opacity, even inside the guide path.
        const likely = ease((contrast - 2) / 13);
        const amount = boundary * center * (0.12 + 0.88 * likely);
        const shadowAlpha = boundary * ease(reach * 1.65) * ease((-delta - 2) / 11);
        if (amount < 0.002 && shadowAlpha < 0.002) continue;
        for (let k = 0; k < 3; k++) {
          const orig = base[i + k],
            dst = target[j + k],
            v = s[i + k];
          // Carry relative shading across the skin tones of the destination.
          const relative =
            dst + (v - orig) * Math.min(1.27, Math.max(0.72, (dst + 24) / (orig + 24)));
          a[i + k] = Math.min(dst, relative);
          f[i + k] = moved ? v + (relative - v) * (1 - ease((contrast - 9) / 35)) * 0.86 : v;
        }
        f[i + 3] = 255 * amount;
        a[i + 3] = 255 * shadowAlpha;
      }
    }
    bg.putImageData(shade, 0, 0);
    fg.putImageData(front, 0, 0);
    const offset = ty + oy - y;
    return { face, cut, ry, offset };
  }
  return {
    blend,
    ready() {
      regions.clear();
    },
  };
})();

function makeLayer(id, img) {
  const [d, sx, sy, shadow] = shapes[id],
    wrist = groupOf(id).type === '腕饰',
    ox = wrist ? 240 : 1400,
    oy = wrist ? 440 : 590,
    x = ox + (id === 4 ? 21 : id === 3 ? -67 : 0),
    y = oy + (id === 4 ? 3 : id === 3 ? -7 : 0),
    w = wrist ? 760 : 360,
    h = wrist ? 540 : 450;
  const art = canvas(w, h),
    ctx = art.getContext('2d'),
    metal = new Path2D(d),
    mask = canvas(w, h),
    m = mask.getContext('2d');
  m.fill(metal);
  m.lineWidth = 2;
  m.stroke(metal);
  const bits = m.getImageData(0, 0, w, h).data;
  let a = w,
    b = h,
    right = 0,
    bottom = 0;
  for (let k = 3; k < bits.length; k += 4) {
    if (bits[k] > 96) {
      const n = k >> 2,
        px = n % w,
        py = Math.floor(n / w);
      a = Math.min(a, px);
      b = Math.min(b, py);
      right = Math.max(right, px);
      bottom = Math.max(bottom, py);
    }
  }
  const bw = right - a,
    bh = bottom - b,
    cx = (a + right) / 2,
    cy = (b + bottom) / 2;

  const { face, cut, ry, offset } = stack.blend(
    id,
    img,
    metal,
    w,
    h,
    ox,
    oy,
    x,
    y,
    shadow,
    wrist,
    art,
  );
  const el = document.createElement('div'),
    fx = canvas(w, h);
  el.className = 'piece';
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  el.style.width = w + 'px';
  el.style.height = h + 'px';
  fx.className = 'shine';
  el.append(art);
  root.append(el);
  const top = el.cloneNode(false);
  top.style.zIndex = id === 10 ? '4' : id === 3 ? '3' : '2';
  top.style.setProperty('--px', ox + 'px');
  top.style.setProperty('--py', oy + 'px');
  face.className = 'metal';
  top.append(face, fx);
  for (const node of [el, top]) {
    node.style.setProperty('--rise', offset + 'px');
    node.style.setProperty('--stretch', ry);
  }
  root.append(top);
  layers[id] = {
    ox,
    oy,
    ry,
    offset,
    el,
    top,
    fx,
    cut,
    metal,
    w,
    h,
    sx,
    sy,
    x,
    y,
    a,
    b,
    bw,
    bh,
    cx,
    cy,
    wrist,
    shineAt: -1,
  };
}
// V2 metal contact. Each impact excites a small set of damped, inharmonic
// resonances. A short filtered transient adds the scrape of the two surfaces.
function contactSamples(rate, kind, seed = 811, silver = false) {
  const chain = kind === 'chain',
    ring = kind === 'ring';
  const out = new Float32Array(Math.ceil(rate * (chain ? 0.294 : ring ? 0.205 : 0.26)));
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  const modes = ring
    ? [
        [1513, 0.29, 0.017],
        [2741, 0.53, 0.029],
        [4328, 0.39, 0.021],
        [6302, 0.155, 0.011],
        [9733, 0.035, 0.006],
      ]
    : chain
      ? [
          [1257, 0.23, 0.012],
          [2629, 0.39, 0.019],
          [3803, 0.36, 0.023],
          [5743, 0.27, 0.011],
          [7281, 0.11, 0.012],
          [9612, 0.03, 0.005],
        ]
      : [
          [848, 0.2, 0.015],
          [1561, 0.42, 0.031],
          [3158, 0.46, 0.035],
          [4721, 0.26, 0.017],
          [6613, 0.115, 0.011],
          [8933, 0.05, 0.007],
        ];
  const impacts = chain
    ? [
        [0, 0.83],
        [0.011, 0.38],
        [0.029, 0.57],
        [0.058, 0.22],
        [0.086, 0.1],
      ]
    : ring
      ? [
          [0, 0.94],
          [0.012, 0.19],
        ]
      : [
          [0, 0.89],
          [0.013, 0.39],
          [0.038, 0.105],
        ];
  const finish = (silver ? 1.038 : 0.985) * (1 + rnd() * 0.012);
  for (const [start, level] of impacts) {
    const offset = Math.round(start * rate * (1 + rnd() * 0.12)),
      detune = finish * (1 + rnd() * (chain ? 0.038 : 0.009));
    for (const [f, a, fall] of modes) {
      if (f * detune >= rate * 0.47) continue;
      const w = (2 * Math.PI * f * detune) / rate,
        phase = rnd() * 1.7;
      const decay = fall * (1 + rnd() * 0.075) * (silver ? 1.06 : 0.96);
      const gain = level * a * (1 + rnd() * 0.08);
      for (let i = 0; i < out.length - offset; i++) {
        const t = i / rate;
        out[offset + i] +=
          gain * Math.sin(w * i + phase) * Math.exp(-t / decay) * Math.min(1, t / 0.00038);
      }
    }
    let prev = 0,
      soft = 0;
    for (let i = 0; i < Math.min(0.034 * rate, out.length - offset); i++) {
      const v = rnd(),
        t = i / rate;
      soft += 0.66 * (v - 0.51 * prev - soft);
      prev = v;
      out[offset + i] += level * 0.47 * soft * Math.exp(-t / 0.0028) * Math.min(1, t / 0.00023);
    }
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const gain = (chain ? 0.17 : ring ? 0.143 : 0.16) / Math.max(peak, 0.001);
  for (let i = 0; i < out.length; i++)
    out[i] *= gain * Math.min(1, (out.length - 1 - i) / (0.012 * rate));
  return out;
}
const contactAudio = (() => {
  let ctx,
    serial = 0;
  const voices = new Set();
  // This runs synchronously inside the wear button's activation, before
  // requestAnimationFrame. Cancelled flights never reach the audio output.
  function prepare(id, silver) {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return null;
      if (!ctx || ctx.state === 'closed') ctx = new Audio({ latencyHint: 'interactive' });
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      const kind = [14, 15, 16].includes(id) ? 'chain' : layers[id].wrist ? 'bangle' : 'ring';
      const data = contactSamples(ctx.sampleRate, kind, (++serial * 3823 + id * 11) >>> 0, silver);
      const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buffer.copyToChannel(data, 0);
      return buffer;
    } catch {
      return null;
    }
  }
  function land(buffer) {
    if (!buffer || document.hidden || ctx?.state !== 'running') return;
    try {
      const voice = ctx.createBufferSource(),
        level = ctx.createGain();
      voice.buffer = buffer;
      level.gain.value = 1 / Math.sqrt(1 + voices.size * 0.65);
      voice.connect(level);
      level.connect(ctx.destination);
      voices.add(voice);
      voice.onended = () => {
        voices.delete(voice);
        voice.disconnect();
        level.disconnect();
      };
      voice.start();
    } catch {
      /* Audio may be unavailable while changing output devices. */
    }
  }
  return { prepare, land };
})();

// Donning is an explicit action. Neither redraw nor hover can start this timeline.
const dressing = (() => {
  const active = new Map();
  function clear(id) {
    const run = active.get(id);
    if (!run) return;
    active.delete(id);
    cancelAnimationFrame(run.frame);
    run.ghost?.remove();
    run.reflection?.remove();
    run.L.el.classList.remove('in-flight');
    run.L.top.classList.remove('in-flight');
  }
  function clearAll() {
    for (const id of [...active.keys()]) clear(id);
  }

  // One local reflection. Bright facets receive light while the skin and contact shadows stay intact.
  function silverFinish(id) {
    const finish = variants[id]?.[1] || groupOf(id).finish;
    return finish.startsWith('银白色');
  }
  // Radius, travel along the setting, peak opacity, duration and facet accent.
  // Directions and sizes are in the native coordinates of the photographed piece.
  const profiles = {
    1: [38, -18, 43, 0.55, 525, 0.18],
    9: [34, -17, 40, 0.56, 505, 0.16], // pavé bands
    3: [70, -14, 48, 0.53, 555, 0.18],
    12: [72, -16, 52, 0.52, 570, 0.18], // wide cuffs
    4: [66, -20, 68, 0.55, 545, 0.12],
    5: [61, -22, 60, 0.55, 520, 0.12],
    6: [41, -21, 56, 0.56, 550, 0],
    7: [39, -19, 44, 0.55, 510, 0.14], // mirror / half pavé
    13: [65, -20, 68, 0.55, 540, 0.12],
    14: [67, -24, 77, 0.55, 555, 0.18],
    15: [46, -4, 19, 0.58, 495, 0.21],
    16: [49, -5, 20, 0.58, 505, 0.21], // bezel stones
    2: [22, -4, 9, 0.58, 465, 0.22],
    8: [31, -6, 13, 0.57, 480, 0.2],
    10: [43, 19, 10, 0.54, 525, 0.21],
    11: [40, 13, 12, 0.54, 515, 0.21], // solitaire facets
  };
  function reflection(run) {
    const { L, id } = run;
    if (active.get(id) !== run || !worn.has(id) || detail) {
      clear(id);
      return;
    }
    if (performance.now() - run.started < 1400) contactAudio.land(run.sound);
    run.sound = null;
    const silver = silverFinish(id),
      [radius, dx, dy, strength, ms, accent] = profiles[id];
    const r = radius * 1.15,
      peak = strength * 1.44,
      duration = ms + 105;
    const pad = Math.ceil(r + 0.55 * Math.max(Math.abs(dx), Math.abs(dy))) + 2,
      x0 = L.sx - pad,
      y0 = L.sy - pad;
    const g = canvas(2 * pad, 2 * pad),
      c = g.getContext('2d');
    g.className = 'arrival-light';
    g.style.left = x0 + 'px';
    g.style.top = y0 + 'px';
    L.top.append(g);
    run.reflection = g;
    // Derive coverage from the cutout so the indirect light follows the photographed metal.
    c.drawImage(L.cut, -x0, -y0);
    const patch = c.getImageData(0, 0, g.width, g.height),
      d = patch.data;
    let best = -Infinity,
      px = pad,
      py = pad;
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3]) continue;
      const l = (0.22 * d[i] + 0.7 * d[i + 1] + 0.08 * d[i + 2]) / 255;
      const u = (i >> 2) % g.width,
        v = Math.floor((i >> 2) / g.width);
      const score = l - ((u - pad) ** 2 + (v - pad) ** 2) / (0.31 * r * r);
      if (d[i + 3] > 225 && score > best) {
        best = score;
        px = u;
        py = v;
      }
      // Let clear stones stay near white even in a warm gold mounting.
      const gold = silver ? 0 : Math.min(1, Math.max(0, (d[i] - d[i + 2] - 9) / 52));
      const facet = Math.min(1, Math.max(0, (l - 0.58) / 0.3));
      d[i] = silver ? 218 : 255;
      d[i + 1] = silver ? 238 : 251 - 23 * gold;
      d[i + 2] = silver ? 255 : 244 - 75 * gold;
      d[i + 3] *= Math.min(1, Math.max(0, (l - 0.14) / 0.75) * (1 + accent * facet));
    }
    const matte = canvas(g.width, g.height);
    matte.getContext('2d').putImageData(patch, 0, 0);
    c.clearRect(0, 0, g.width, g.height);
    const start = performance.now();
    const tick = (now) => {
      if (active.get(id) !== run) return;
      const t = Math.max(0, (now - start) / duration);
      if (t >= 1 || !worn.has(id) || detail) {
        clear(id);
        return;
      }
      const pulse = Math.sin(Math.PI * Math.pow(t, 0.72)) ** 2;
      c.clearRect(0, 0, g.width, g.height);
      c.globalCompositeOperation = 'source-over';
      c.drawImage(matte, 0, 0);
      c.globalCompositeOperation = 'destination-in';
      const x = pad + (t - 0.45) * dx,
        y = pad + (t - 0.45) * dy;
      const light = c.createRadialGradient(x, y, 0, x, y, r);
      light.addColorStop(0, 'rgba(255,255,255,' + peak * pulse + ')');
      light.addColorStop(0.28, 'rgba(255,255,255,' + 0.7 * peak * pulse + ')');
      light.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = light;
      c.fillRect(0, 0, g.width, g.height);
      // A single specular point on an actual highlight. Polished bands get
      // a slender reflection along the band instead of a faceted glint.
      const flash = pulse ** 2.4;
      if (flash > 0.003 && best > -Infinity) {
        const size = Math.min(r * 0.64, L.wrist ? 31 : 21) * (0.74 + 0.26 * flash);
        const tint = silver ? '214,235,255' : '255,219,142';
        c.save();
        c.globalCompositeOperation = 'source-over';
        c.globalAlpha = flash;
        c.translate(px, py);
        c.rotate(id === 6 ? 0.36 : -0.2 + 0.24 * t);
        if (!accent) c.scale(0.38, 1.55);
        const halo = c.createRadialGradient(0, 0, 0, 0, 0, size);
        halo.addColorStop(0, 'rgba(255,255,255,.99)');
        halo.addColorStop(0.16, 'rgba(255,254,245,.85)');
        halo.addColorStop(0.4, 'rgba(' + tint + ',.35)');
        halo.addColorStop(1, 'rgba(' + tint + ',0)');
        c.fillStyle = halo;
        c.fillRect(-size, -size, size * 2, size * 2);
        if (accent) {
          c.fillStyle = 'rgba(255,255,255,.88)';
          for (let k = 0; k < 4; k++) {
            const length = size * (k % 2 ? 0.7 : 1.03);
            c.beginPath();
            c.moveTo(-size * 0.103, 0);
            c.quadraticCurveTo(0, -size * 0.13, 0, -length);
            c.quadraticCurveTo(0, -size * 0.13, size * 0.103, 0);
            c.fill();
            c.rotate(Math.PI / 2);
          }
        }
        c.restore();
      }
      run.frame = requestAnimationFrame(tick);
    };
    run.frame = requestAnimationFrame(tick);
  }
  function wear(id, source) {
    if (!worn.has(id)) return;
    clear(id);
    const sound = contactAudio.prepare(id, silverFinish(id));
    const L = layers[id],
      run = { L, id, sound, started: performance.now() };
    active.set(id, run);
    if (reduce.matches) {
      run.frame = requestAnimationFrame(() => {
        if (active.get(id) !== run) return;
        if (worn.has(id) && !detail) contactAudio.land(run.sound);
        clear(id);
      });
      return;
    }
    // The detail view is already zooming the piece back onto the model.
    if (!source) {
      const start = performance.now();
      const wait = (t) => {
        if (active.get(id) !== run) return;
        if (t - start < 730) run.frame = requestAnimationFrame(wait);
        else reflection(run);
      };
      run.frame = requestAnimationFrame(wait);
      return;
    }
    const origin = source.getBoundingClientRect(),
      ghost = canvas(L.bw + 6, L.bh + 6);
    ghost.getContext('2d').drawImage(L.cut, 3 - L.a, 3 - L.b);
    ghost.className = 'flying-jewel';
    ghost.setAttribute('aria-hidden', 'true');
    body.append(ghost);
    run.ghost = ghost;
    L.top.classList.add('in-flight');
    L.el.classList.add('in-flight');
    const x0 = origin.left + origin.width / 2,
      y0 = origin.top + origin.height / 2 - 5;
    const s0 =
      Math.min(origin.width / 200, origin.height / 250) *
      (id === 2 ? 2.75 : Math.min(172 / L.bw, (L.wrist ? 222 : 171) / L.bh));
    const sign = L.wrist ? -1 : 1,
      t0 = performance.now();
    const step = (t) => {
      if (active.get(id) !== run) return;
      if (!worn.has(id) || detail) {
        clear(id);
        return;
      }
      const u = Math.max(0, Math.min(1, (t - t0) / 495));
      if (u >= 1) {
        ghost.remove();
        L.top.classList.remove('in-flight');
        L.el.classList.remove('in-flight');
        reflection(run);
        return;
      }
      const box = view.getBoundingClientRect(),
        s1 = box.width / 2720;
      const x1 = box.left + (L.x + L.cx) * s1,
        y1 = box.top + (L.y + L.offset + L.cy * L.ry) * s1;
      const p = 1 - Math.pow(1 - u, 2.42),
        lift = Math.sin(p * Math.PI);
      const x = x0 + (x1 - x0) * p + sign * lift * Math.min(34, innerWidth * 0.033);
      const y = y0 + (y1 - y0) * p - lift * Math.min(73, Math.abs(y1 - y0) * 0.22);
      const s = s0 + (s1 - s0) * p + lift * Math.max(s0, s1) * 0.23;
      ghost.style.transform =
        'translate3d(' +
        x +
        'px,' +
        y +
        'px,0) translate(-50%,-50%) rotate(' +
        sign * (4 * (1 - p) + 11 * lift) +
        'deg) scale(' +
        s +
        ')';
      ghost.style.filter =
        'drop-shadow(0 ' +
        (1 + lift * 11) +
        'px ' +
        (1 + lift * 8) +
        'px #41230f59) brightness(' +
        (1 + 0.12 * lift) +
        ')';
      run.frame = requestAnimationFrame(step);
    };
    step(t0);
  }
  return {
    wear,
    silverFinish,
    clearAll,
    stopIfHidden() {
      for (const id of active.keys()) if (!worn.has(id)) clear(id);
    },
  };
})();

function drawThumb(i) {
  let L = layers[current[i]],
    c = picks[i].firstChild,
    ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  let ratio = Math.min(172 / L.bw, (L.wrist ? 222 : 171) / L.bh);
  if (current[i] === 2) ratio = 2.75;
  ctx.save();
  ctx.translate(100, 125);
  ctx.rotate(L.wrist ? -0.065 : 0.09);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    L.cut,
    L.a - 1,
    L.b - 1,
    L.bw + 2,
    L.bh + 2,
    (-(L.bw + 2) * ratio) / 2,
    (-(L.bh + 2) * ratio) / 2,
    (L.bw + 2) * ratio,
    (L.bh + 2) * ratio,
  );
  ctx.restore();
  let shine = picks[i].querySelector('.gleam');
  shine.style.maskImage = 'url("' + c.toDataURL() + '")';
}
function spark(ctx, x, y, r, o) {
  ctx.save();
  ctx.globalAlpha = o;
  ctx.translate(x, y);
  let glow = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.8);
  glow.addColorStop(0, '#fff');
  glow.addColorStop(0.17, '#f7fbff94');
  glow.addColorStop(1, '#ffffff00');
  ctx.fillStyle = glow;
  ctx.fillRect(-r, -r, r * 2, r * 2);
  for (let j = 0; j < 2; j++) {
    ctx.fillStyle = j ? '#fff9' : '#fff';
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      ctx.moveTo(-0.055 * r, 0);
      ctx.lineTo(0, -r);
      ctx.lineTo(0.055 * r, 0);
      ctx.rotate(Math.PI / 2);
    }
    ctx.fill();
    ctx.rotate(0.78);
    ctx.scale(0.48, 0.48);
  }
  ctx.restore();
}
function paint(t) {
  frame = 0;
  for (let [id, L] of Object.entries(layers)) {
    if (L.shineAt < 0) continue;
    let u = (t - L.shineAt) / 985,
      ctx = L.fx.getContext('2d');
    ctx.clearRect(0, 0, L.w, L.h);
    if (u > 1 || !L.el.classList.contains('on')) {
      L.shineAt = -1;
      continue;
    }
    if (u < 0) {
      frame = 1;
      continue;
    }
    frame = 1;
    let v = L.b + L.bh * (-0.22 + 1.47 * u),
      r = L.bh * 0.21;
    ctx.save();
    ctx.clip(L.metal);
    let g = ctx.createLinearGradient(L.cx - r * 0.32, v - r, L.cx + r * 0.32, v + r);
    const beam = dressing.silverFinish(+id) ? '#eff7ff' : '#fff9ed';
    for (const [p, alpha] of [
      [0, '00'],
      [0.3, '1e'],
      [0.47, '86'],
      [0.51, 'ba'],
      [0.57, '8d'],
      [0.73, '32'],
      [1, '00'],
    ])
      g.addColorStop(p, beam + alpha);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, L.w, L.h);
    ctx.restore();
    const at = ((L.sy - L.b + 0.32 * (L.sx - L.cx)) / L.bh + 0.22) / 1.47;
    const pulse = Math.max(0, 1 - Math.abs(u - at) / 0.22);
    if (pulse > 0) spark(ctx, L.sx, L.sy, (L.wrist ? 33 : 18) * pulse, pulse * 0.68);
  }
  if (frame) frame = requestAnimationFrame(paint);
}
function clearSweeps() {
  for (const L of Object.values(layers)) {
    L.shineAt = -1;
    L.fx.getContext('2d').clearRect(0, 0, L.w, L.h);
  }
}
function lightUp(id) {
  if (!layers[id] || reduce.matches) return;
  layers[id].shineAt = performance.now();
  if (!frame) frame = requestAnimationFrame(paint);
}
function message(str) {
  clearTimeout(toastTimer);
  $('toast').textContent = str;
  $('toast').classList.add('show');
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 1750);
}

function setHover(id, fromDock = false) {
  if (id === hover) return;
  hover = id;
  picks.forEach((b, i) => b.classList.toggle('active', id === current[i]));
  if (id && worn.has(id) && !layers[id].top.classList.contains('in-flight')) lightUp(id);
  if (!detail) stage.style.cursor = id && !fromDock ? 'pointer' : '';
}
function redraw() {
  for (let [id, L] of Object.entries(layers)) {
    const show = detail ? +id === detail : worn.has(+id);
    if (!show && L.shineAt >= 0) {
      L.shineAt = -1;
      L.fx.getContext('2d').clearRect(0, 0, L.w, L.h);
    }
    L.el.classList.toggle('on', show);
    L.top.classList.toggle('on', show);
  }
  picks.forEach((el, i) => {
    const id = current[i];
    el.setAttribute('aria-pressed', worn.has(id));
    el.setAttribute('aria-label', groups[i].name + '，' + (worn.has(id) ? '摘下' : '佩戴'));
    if (el.dataset.item !== String(id)) {
      drawThumb(i);
      el.dataset.item = id;
    }
  });
  $('clear').disabled = !worn.size;
  if (detail) fillInfo();
}
function change(id, source = null) {
  const g = groupOf(id),
    adding = !worn.has(id);
  if (worn.has(id)) {
    worn.delete(id);
  } else {
    for (const old of worn) {
      if (g.ids.includes(old) || conflicts.some((c) => c.includes(id) && c.includes(old))) {
        worn.delete(old);
      }
    }
    current[g.i] = id;
    worn.add(id);
  }
  dressing.stopIfHidden();
  redraw();
  if (adding) dressing.wear(id, source);
}
function fillInfo() {
  const g = groupOf(detail),
    v = variants[detail];
  $('index').textContent = pad(g.i + 1) + '　/　' + pad(groups.length);
  $('en').textContent = g.en;
  $('cname').textContent = g.name;
  $('type').textContent = g.type;
  $('desc').textContent = v?.[2] || g.desc;
  $('finish').textContent = v?.[1] || g.finish;
  $('wear').textContent = worn.has(detail) ? '摘下这件首饰' : '佩戴到手上';

  const list = $('variants');
  if (list.dataset.group !== String(g.i)) {
    list.dataset.group = g.i;
    list.replaceChildren();
    if (g.ids.length > 1)
      g.ids.forEach((n, i) => {
        const btn = document.createElement('button');
        btn.textContent = i ? variants[n][0] : '经典款';
        btn.onclick = () => switchVariant(n);
        list.append(btn);
      });
  }
  [...list.children].forEach((btn, i) => btn.setAttribute('aria-pressed', g.ids[i] === detail));
}
function layout(snap = false) {
  const W = innerWidth,
    H = innerHeight,
    mobile = scaleForMobile.matches;
  body.classList.toggle('letterbox', W / H < 1.58);
  let s, tx, ty;
  if (detail) {
    const stacked = mobile && W < 760,
      L = layers[anchor],
      avail = stacked ? W : W - $('panel').getBoundingClientRect().width,
      height = stacked ? H * 0.46 : H;

    // Balance facet visibility with the native pixel count. Use a single frame across variants.

    const items = groupOf(anchor).ids.map((n) => layers[n]);
    const left = Math.min(...items.map((I) => I.ox + I.a)),
      right = Math.max(...items.map((I) => I.ox + I.a + I.bw));
    const top = Math.min(...items.map((I) => I.oy + I.b)),
      bottom = Math.max(...items.map((I) => I.oy + I.b + I.bh));
    const fit = Math.min(
      (height * (L.wrist ? 0.68 : 0.49)) / (bottom - top),
      (avail * (items.length > 1 ? 0.66 : 0.53)) / (right - left),
    );
    const cap = L.wrist ? 1.58 : bottom - top < 115 ? 2.95 : 2.22;
    s = Math.min(fit, cap);
    s = Math.max(s, W / 2720, H / 1530);
    const ax = avail * (stacked ? 0.5 : 0.475),
      ay = height * (stacked ? 0.505 : 0.51);
    panX = Math.max(-avail * 0.25, Math.min(avail * 0.25, panX));
    panY = Math.max(-height * 0.25, Math.min(height * 0.25, panY));
    tx = Math.min(0, Math.max(W - 2720 * s, ax - (left + right) * 0.5 * s + panX));
    ty = Math.min(0, Math.max(height - 1530 * s, ay - (top + bottom) * 0.5 * s + panY));
  } else {
    s = mobile ? W / 2380 : Math.max(W / 2720, Math.min(H / 1530, W / 2410));
    tx = Math.min(0, W * 0.498 - 1215 * s);
    tx = Math.max(W - 2720 * s, tx);
    ty = (mobile ? (W <= 640 ? 0.464 : 0.485) : 0.505) * H - 809 * s;
    if (s * 1530 >= H) ty = Math.min(0, Math.max(H - 1530 * s, ty));
  }
  view.classList.toggle('snap', snap);
  view.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + s + ')';
  if (snap) {
    view.getBoundingClientRect();
    view.classList.remove('snap');
  }
}
// A single full photograph supplies the metal, skin, occlusion and the entire shadow.
// Only small rings need interpolation, using the same decoded frame and no jewelry outline.
const optics = (() => {
  const host = $('single');
  let generation = 0;
  function weights(n, scale) {
    const offsets = new Int32Array(n * scale),
      coeff = new Float32Array(n * scale * 4);
    for (let i = 0; i < offsets.length; i++) {
      const pos = (i + 0.5) / scale - 0.5,
        k = Math.floor(pos),
        t = pos - k,
        t2 = t * t,
        t3 = t2 * t;
      offsets[i] = k + 1; // two pixels of source border, minus one filter tap
      coeff.set(
        [
          -0.5 * t + t2 - 0.5 * t3,
          1 - 2.5 * t2 + 1.5 * t3,
          0.5 * t + 2 * t2 - 1.5 * t3,
          -0.5 * t2 + 0.5 * t3,
        ],
        4 * i,
      );
    }
    return { offsets, coeff };
  }
  function render(L, photo) {
    const scale = 4,
      margin = 33;
    const x = L.a - margin,
      y = L.b - margin,
      w = L.bw + 2 * margin,
      h = L.bh + 2 * margin;
    const W = w * scale,
      H = h * scale,
      sw = w + 4,
      sh = h + 4;
    const src = canvas(sw, sh),
      sc = src.getContext('2d');
    sc.drawImage(photo, L.ox + x - 2, L.oy + y - 2, sw, sh, 0, 0, sw, sh);
    const pixels = sc.getImageData(0, 0, sw, sh).data,
      lum = new Float32Array(sw * sh);
    for (let i = 0; i < lum.length; i++)
      lum[i] = 0.213 * pixels[i * 4] + 0.715 * pixels[i * 4 + 1] + 0.072 * pixels[i * 4 + 2];
    // Bounded luminance correction, reducing amplification in smooth skin and at high contrast edges.
    for (let j = 1; j < sh - 1; j++)
      for (let i = j * sw + 1; i < (j + 1) * sw - 1; i++) {
        const center = lum[i],
          a = lum[i - 1],
          b = lum[i + 1],
          c = lum[i - sw],
          d = lum[i + sw];
        const surround =
          (2 * (a + b + c + d) +
            lum[i - sw - 1] +
            lum[i - sw + 1] +
            lum[i + sw - 1] +
            lum[i + sw + 1]) /
          12;
        const edge = center - surround,
          range = Math.max(a, b, c, d, center) - Math.min(a, b, c, d, center);
        let delta = 16 * Math.tanh(edge * 0.052) * Math.min(1, range / 24);
        delta = Math.max(-center, Math.min(255 - center, delta));
        for (let k = i * 4; k < i * 4 + 3; k++) pixels[k] += delta;
      }
    // Separable cubic resampling, with bounded overshoot to avoid pale outlines.
    const horizontal = weights(w, scale),
      vertical = weights(h, scale),
      tmp = new Float32Array(W * sh * 3);
    for (let j = 0; j < sh; j++)
      for (let i = 0; i < W; i++) {
        const p = 4 * (j * sw + horizontal.offsets[i]),
          q = 3 * (j * W + i),
          m = 4 * i,
          k = horizontal.coeff;
        for (let ch = 0; ch < 3; ch++) {
          const n = p + ch,
            a = pixels[n + 4],
            b = pixels[n + 8],
            v = k[m] * pixels[n] + k[m + 1] * a + k[m + 2] * b + k[m + 3] * pixels[n + 12];
          tmp[q + ch] = Math.min(Math.max(a, b) + 4, Math.max(Math.min(a, b) - 4, v));
        }
      }
    const result = canvas(W, H),
      rc = result.getContext('2d'),
      out = rc.createImageData(W, H),
      data = out.data,
      stride = W * 3;
    for (let j = 0; j < H; j++) {
      const r = vertical.offsets[j] * stride,
        m = j * 4,
        k = vertical.coeff;
      for (let i = 0; i < W; i++) {
        const q = 4 * (j * W + i);
        for (let ch = 0; ch < 3; ch++) {
          const n = r + i * 3 + ch,
            a = tmp[n + stride],
            b = tmp[n + 2 * stride],
            v = k[m] * tmp[n] + k[m + 1] * a + k[m + 2] * b + k[m + 3] * tmp[n + 3 * stride];
          data[q + ch] = Math.min(Math.max(a, b) + 4, Math.max(Math.min(a, b) - 4, v));
        }
        data[q + 3] = 255;
      }
    }

    // Feather only the outer margin of the resampled area, away from the ring.
    const edge = (i) => {
      const p = Math.min(1, i / (scale * 28));
      return p * p * (3 - 2 * p);
    };
    for (let j = 0; j < H; j++) {
      const ay = edge(Math.min(j, H - 1 - j));
      for (let i = 0; i < W; i++)
        data[(j * W + i) * 4 + 3] = 255 * ay * edge(Math.min(i, W - 1 - i));
    }
    rc.putImageData(out, 0, 0);
    Object.assign(result.style, {
      left: L.ox + x + 'px',
      top: L.oy + y + 'px',
      width: w + 'px',
      height: h + 'px',
    });
    return result;
  }
  function hide() {
    generation++;
    host.replaceChildren();
  }
  async function show(id) {
    const request = ++generation,
      L = layers[id],
      photo = new Image();
    photo.alt = '';
    photo.draggable = false;
    photo.src = photoUrl('details', id, 'webp');
    try {
      await photo.decode();
    } catch (err) {
      if (request === generation) {
        host.replaceChildren();
        message('这张佩戴照片未能载入');
      }
      return;
    }
    if (request !== generation || id !== detail) return;
    const frame = document.createElement('div');
    frame.className = 'frame';
    frame.append(photo);
    if (!L.wrist) frame.append(render(L, photo));
    const previous = host.lastElementChild;
    if (previous) host.replaceChildren(previous);
    host.append(frame);
    if (!previous || reduce.matches) {
      previous?.remove();
      return;
    }
    const fade = frame.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 165,
      easing: 'ease-out',
    });
    fade.onfinish = () => previous.remove();
  }
  return { show, hide };
})();

// Keep the hand, camera, and panel scroll still while comparing finishes.
function switchVariant(id) {
  if (id === detail || !detail || !groupOf(detail).ids.includes(id)) return;
  inDetail = false;
  clearSweeps();
  detail = id;
  optics.show(id);
  redraw();
}
function openInfo(id) {
  const switching = detail !== null;
  dressing.clearAll();
  inDetail = false;
  clearSweeps();
  clearTimeout(toastTimer);
  $('toast').classList.remove('show');
  if (!switching) lastActive = document.activeElement;
  setHover(null);
  detail = anchor = id;
  panX = panY = 0;
  optics.show(id);
  body.classList.add('info');
  stage.style.cursor = '';
  $('panel').inert = false;
  $('panel').setAttribute('aria-hidden', 'false');
  $('dock').inert = true;
  redraw();
  layout();
  $('panel').querySelector('.bodycopy').scrollTop = 0;
  if (!switching) $('close').focus({ preventScroll: true });
}
function closeInfo() {
  if (!detail) return;
  inDetail = false;
  clearSweeps();
  optics.hide();
  detail = anchor = null;
  panX = panY = 0;
  body.classList.remove('info');
  $('panel').inert = true;
  $('panel').setAttribute('aria-hidden', 'true');
  $('dock').inert = false;
  redraw();
  layout();
  lastActive?.focus?.({ preventScroll: true });
}
function hit(e) {
  const box = view.getBoundingClientRect(),
    s = box.width / 2720,
    x = (e.clientX - box.left) / s,
    y = (e.clientY - box.top) / s;
  let found = null,
    best = 1e6;
  for (const n of worn) {
    const L = layers[n];
    if (!L || L.top.classList.contains('in-flight')) continue;
    const px = x - L.x,
      py = (y - L.y - L.offset) / L.ry,
      tol = (e.pointerType === 'touch' ? 15 : 6) / s;
    if (px < L.a - tol || px > L.a + L.bw + tol || py < L.b - tol || py > L.b + L.bh + tol)
      continue;
    const ctx = L.fx.getContext('2d');
    if (ctx.isPointInPath(L.metal, px, py)) return n;
    ctx.lineWidth = tol * 2;
    if (ctx.isPointInStroke(L.metal, px, py)) {
      let d = Math.hypot(px - L.cx, py - L.cy);
      if (d < best) {
        found = n;
        best = d;
      }
    }
  }
  return found;
}
function shift(dir) {
  openInfo(current[(groupOf(detail).i + dir + groups.length) % groups.length]);
}
stage.onpointermove = (e) => {
  if (detail) {
    if (drag) {
      let dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) {
        view.classList.add('drag');
        stage.classList.add('drag');
        panX = drag.px + dx;
        panY = drag.py + dy;
        layout();
      }
    } else if (e.pointerType === 'mouse') {
      const L = layers[detail],
        box = L.top.getBoundingClientRect(),
        s = box.width / L.w,
        x = (e.clientX - box.left) / s,
        y = (e.clientY - box.top) / s;
      const inside = L.fx.getContext('2d').isPointInPath(L.metal, x, y);
      if (inside && !inDetail) lightUp(detail);
      inDetail = inside;
    }
    return;
  }
  if (e.pointerType !== 'touch') setHover(hit(e));
};
stage.onpointerleave = () => {
  inDetail = false;
  if (!detail) setHover(null);
};
stage.onpointerdown = (e) => {
  if (detail) {
    drag = { x: e.clientX, y: e.clientY, px: panX, py: panY, moved: false };
    stage.setPointerCapture(e.pointerId);
  }
};
stage.onpointerup = (e) => {
  if (detail) {
    if (drag && !drag.moved) closeInfo();
    drag = null;
    view.classList.remove('drag');
    stage.classList.remove('drag');
    return;
  }
  let n = hit(e);
  if (n) openInfo(n);
};
stage.onpointercancel = () => {
  drag = null;
  view.classList.remove('drag');
  stage.classList.remove('drag');
};
$('clear').onclick = () => {
  if (!worn.size) return;
  dressing.clearAll();
  clearSweeps();
  worn.clear();
  setHover(null);
  redraw();
};
$('wear').onclick = () => {
  change(detail);
  closeInfo();
};
$('close').onclick = $('return').onclick = closeInfo;
$('prev').onclick = () => shift(-1);
$('next').onclick = () => shift(1);
window.onkeydown = (e) => {
  if (!detail) return;
  if (e.key === 'Escape') closeInfo();
  if (e.key === 'ArrowRight') shift(1);
  if (e.key === 'ArrowLeft') shift(-1);
};
window.onresize = () => layout(true);
async function init() {
  $('base').src = photoUrl('thumbs', 0, 'jpg');
  let grain = canvas(184, 184),
    gc = grain.getContext('2d'),
    noise = gc.createImageData(184, 184);
  for (let i = 0; i < noise.data.length; i += 4) {
    let value = Math.random() * 255;
    noise.data.set([value, value, value, 7], i);
  }
  gc.putImageData(noise, 0, 0);
  $('haze').style.backgroundImage = 'url(' + grain.toDataURL() + ')';
  layout(true);
  const ids = Object.keys(shapes).map(Number),
    imgs = await Promise.all(ids.map(load));
  await $('base').decode();
  ids.forEach((id, i) => makeLayer(id, imgs[i]));
  stack.ready();
  groups.forEach((g, i) => {
    let b = document.createElement('button');
    b.className = 'pick';
    let gleam = document.createElement('span');
    gleam.className = 'gleam';
    b.append(canvas(200, 250), gleam);
    picks.push(b);
    $('dock').append(b);
    b.onclick = () => {
      change(current[i], b);
    };
    b.onpointerenter = (e) => {
      if (e.pointerType !== 'touch') setHover(current[i], true);
    };
    b.onpointerleave = () => setHover(null);
    b.onfocus = () => {
      if (b.matches(':focus-visible')) setHover(current[i], true);
    };
    b.onblur = () => setHover(null);
    b.onkeydown = (e) => {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        openInfo(current[i]);
      }
    };
  });
  redraw();
}
init().catch(() => message('佩戴素材未能载入，请刷新页面'));
