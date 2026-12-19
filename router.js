/* Офлайн маршрут тооцоологч (A*). Web Worker дотор ажиллана. */
'use strict';
const R = (() => {
  // Ангиллын хурд (км/ц): хурдны зам, үндсэн, хоёрдогч, гуравдагч, ангилалгүй, гудамж, шороон зам, үйлчилгээний
  const SPEED = [80, 70, 60, 50, 40, 25, 30, 15];
  const MAXSP = 80 / 3.6;
  let N, E, NX, NY, EA, EB, EL, GS, GEO, EC, ED, OFF, ADJ, grid;
  const CELL = 10000; // 0.01°

  function load(buf) {
    const h = new Uint32Array(buf, 0, 5);
    if (h[0] !== 0x4d4e5244) throw new Error('bad graph');
    N = h[2]; E = h[3]; const GP = h[4];
    let o = 20;
    const take = (T, n) => { const a = new T(buf, o, n); o += n * T.BYTES_PER_ELEMENT; return a; };
    NX = take(Int32Array, N); NY = take(Int32Array, N);
    EA = take(Uint32Array, E); EB = take(Uint32Array, E); EL = take(Float32Array, E);
    GS = take(Uint32Array, E + 1); GEO = take(Int32Array, GP * 2);
    EC = take(Uint8Array, E); ED = take(Uint8Array, E);
    // CSR adjacency: signed edge refs (+e+1 = A->B, -(e+1) = B->A)
    const deg = new Uint32Array(N + 1);
    for (let e = 0; e < E; e++) { if (ED[e] !== 2) deg[EA[e]]++; if (ED[e] !== 1) deg[EB[e]]++; }
    OFF = new Uint32Array(N + 1);
    for (let i = 0; i < N; i++) OFF[i + 1] = OFF[i] + deg[i];
    ADJ = new Int32Array(OFF[N]); const fill = OFF.slice(0, N);
    for (let e = 0; e < E; e++) { if (ED[e] !== 2) ADJ[fill[EA[e]]++] = e + 1; if (ED[e] !== 1) ADJ[fill[EB[e]]++] = -(e + 1); }
    // spatial grid of segments
    grid = new Map();
    for (let e = 0; e < E; e++) {
      const pts = edgePts(e);
      for (let s = 0; s < pts.length - 2; s += 2) {
        const x0 = Math.floor(Math.min(pts[s], pts[s + 2]) / CELL), x1 = Math.floor(Math.max(pts[s], pts[s + 2]) / CELL);
        const y0 = Math.floor(Math.min(pts[s + 1], pts[s + 3]) / CELL), y1 = Math.floor(Math.max(pts[s + 1], pts[s + 3]) / CELL);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
          const k = x * 100000 + y; let l = grid.get(k); if (!l) { l = []; grid.set(k, l); } l.push(e, s >> 1);
        }
      }
    }
    return { nodes: N, edges: E };
  }

  function edgePts(e) { // flat [x0,y0,x1,y1,...] in 1e-6 deg
    const a = EA[e], b = EB[e], g0 = GS[e], g1 = GS[e + 1];
    const out = new Array((g1 - g0 + 2) * 2);
    out[0] = NX[a]; out[1] = NY[a]; let k = 2;
    for (let i = g0; i < g1; i++) { out[k++] = GEO[i * 2]; out[k++] = GEO[i * 2 + 1]; }
    out[k++] = NX[b]; out[k++] = NY[b];
    return out;
  }
  function dist(x1, y1, x2, y2) { // meters, equirectangular (1e-6 deg units)
    const r = Math.PI / 180 * 1e-6, kx = Math.cos((y1 + y2) / 2 * r);
    const dx = (x2 - x1) * r * kx, dy = (y2 - y1) * r; return 6371008.8 * Math.sqrt(dx * dx + dy * dy);
  }

  function snap(x, y) {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), kx = Math.cos(y * 1e-6 * Math.PI / 180);
    let best = null, bd = Infinity;
    for (let r = 0; r <= 30; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const l = grid.get((cx + dx) * 100000 + (cy + dy)); if (!l) continue;
        for (let i = 0; i < l.length; i += 2) {
          const e = l[i], s = l[i + 1], pts = edgePts(e);
          const ax = pts[s * 2] * kx, ay = pts[s * 2 + 1], bx = pts[s * 2 + 2] * kx, by = pts[s * 2 + 3];
          const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy;
          let t = L ? ((x * kx - ax) * vx + (y - ay) * vy) / L : 0; t = Math.max(0, Math.min(1, t));
          const px = (ax + t * vx) / kx, py = ay + t * vy;
          const d = dist(x, y, px, py);
          if (d < bd) { bd = d; best = { e, s, t, x: px, y: py, d }; }
        }
      }
      // stop once the ring is farther than the best hit (~1.1 km per ring at these latitudes)
      if (best && (r - 1) * 700 > bd) break;
    }
    if (!best) return null;
    // distance along edge from A to snap point
    const pts = edgePts(best.e); let along = 0;
    for (let i = 0; i < best.s; i++) along += dist(pts[i * 2], pts[i * 2 + 1], pts[i * 2 + 2], pts[i * 2 + 3]);
    along += dist(pts[best.s * 2], pts[best.s * 2 + 1], best.x, best.y);
    const total = pts.reduce((acc, _, i) => i >= 2 && i % 2 === 0 ? acc + dist(pts[i - 2], pts[i - 1], pts[i], pts[i + 1]) : acc, 0);
    best.fa = total ? along / total : 0; // fraction from A
    return best;
  }

  const costOf = (e, meters) => meters / (SPEED[EC[e]] / 3.6);

  function route(fx, fy, tx, ty) {
    const s = snap(fx, fy), t = snap(tx, ty);
    if (!s || !t) return null;
    const g = new Float64Array(N).fill(Infinity), prev = new Int32Array(N), done = new Uint8Array(N);
    // binary heap
    const hk = [], hv = [];
    const push = (k, v) => { hk.push(k); hv.push(v); let i = hk.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= hk[i]) break; [hk[p], hk[i]] = [hk[i], hk[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p; } };
    const pop = () => { const v = hv[0], lk = hk.pop(), lv = hv.pop(); if (hk.length) { hk[0] = lk; hv[0] = lv; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < hk.length && hk[l] < hk[m]) m = l; if (r < hk.length && hk[r] < hk[m]) m = r; if (m === i) break; [hk[m], hk[i]] = [hk[i], hk[m]]; [hv[m], hv[i]] = [hv[i], hv[m]]; i = m; } } return v; };
    const h = (n) => dist(NX[n], NY[n], tx, ty) / MAXSP;
    const se = s.e, sLen = EL[se];
    // start: from snap point to A (moving B->A) or to B (moving A->B)
    if (ED[se] !== 1) { const c = costOf(se, sLen * s.fa); if (c < g[EA[se]]) { g[EA[se]] = c; prev[EA[se]] = 0; push(c + h(EA[se]), EA[se]); } }
    if (ED[se] !== 2) { const c = costOf(se, sLen * (1 - s.fa)); if (c < g[EB[se]]) { g[EB[se]] = c; prev[EB[se]] = 0; push(c + h(EB[se]), EB[se]); } }
    const te = t.e, tLen = EL[te];
    const tA = EA[te], tB = EB[te];
    const finA = ED[te] !== 2 ? costOf(te, tLen * t.fa) : Infinity;        // from A along A->B to target
    const finB = ED[te] !== 1 ? costOf(te, tLen * (1 - t.fa)) : Infinity;  // from B along B->A to target
    let bestCost = Infinity, bestEnd = -1;
    // same edge, direct
    if (se === te) {
      if (t.fa >= s.fa && ED[se] !== 2) { bestCost = costOf(se, sLen * (t.fa - s.fa)); bestEnd = -2; }
      if (t.fa < s.fa && ED[se] !== 1) { bestCost = costOf(se, sLen * (s.fa - t.fa)); bestEnd = -2; }
    }
    let it = 0;
    while (hk.length) {
      const u = pop(); if (done[u]) continue; done[u] = 1;
      if (g[u] >= bestCost) break;
      if (u === tA && g[u] + finA < bestCost) { bestCost = g[u] + finA; bestEnd = u; }
      if (u === tB && g[u] + finB < bestCost) { bestCost = g[u] + finB; bestEnd = u; }
      for (let i = OFF[u]; i < OFF[u + 1]; i++) {
        const r = ADJ[i], e = Math.abs(r) - 1, v = r > 0 ? EB[e] : EA[e];
        const c = g[u] + costOf(e, EL[e]);
        if (c < g[v]) { g[v] = c; prev[v] = r; push(c + h(v), v); }
      }
      if (++it > 3e6) break;
    }
    if (bestEnd === -1) return null;

    // build geometry
    const xs = [], ys = [];
    const addPts = (pts, from, to) => { // pts flat, from/to fractional positions along polyline (by vertex index with t)
      for (let i = 0; i < pts.length; i += 2) { xs.push(pts[i]); ys.push(pts[i + 1]); }
    };
    const partial = (e, f0, f1) => { // sub-polyline of edge e between fractions f0->f1 (can be reversed)
      const pts = edgePts(e), n = pts.length / 2, cum = [0];
      for (let i = 1; i < n; i++) cum.push(cum[i - 1] + dist(pts[i * 2 - 2], pts[i * 2 - 1], pts[i * 2], pts[i * 2 + 1]));
      const L = cum[n - 1] || 1, at = (f) => { const d = f * L; let i = 1; while (i < n - 1 && cum[i] < d) i++; const tt = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); return [pts[i * 2 - 2] + (pts[i * 2] - pts[i * 2 - 2]) * tt, pts[i * 2 - 1] + (pts[i * 2 + 1] - pts[i * 2 - 1]) * tt, i]; };
      const out = []; const p0 = at(f0), p1 = at(f1);
      out.push(p0[0], p0[1]);
      if (f1 >= f0) { for (let i = p0[2]; i < p1[2]; i++) out.push(pts[i * 2], pts[i * 2 + 1]); }
      else { for (let i = p0[2] - 1; i >= p1[2]; i--) out.push(pts[i * 2], pts[i * 2 + 1]); }
      out.push(p1[0], p1[1]); return out;
    };
    let segs = [];
    if (bestEnd === -2) segs.push(partial(se, s.fa, t.fa));
    else {
      segs.push(bestEnd === tA ? partial(te, 0, t.fa) : partial(te, 1, t.fa));
      let u = bestEnd;
      while (prev[u] !== 0) { const r = prev[u], e = Math.abs(r) - 1; segs.push(r > 0 ? partial(e, 0, 1) : partial(e, 1, 0)); u = r > 0 ? EA[e] : EB[e]; }
      segs.push(u === EA[se] ? partial(se, s.fa, 0) : partial(se, s.fa, 1));
      segs.reverse();
    }
    const coords = []; let len = 0;
    for (const sg of segs) for (let i = 0; i < sg.length; i += 2) {
      const p = [sg[i] / 1e6, sg[i + 1] / 1e6];
      const q = coords[coords.length - 1];
      if (q) { const d = dist(q[0] * 1e6, q[1] * 1e6, sg[i], sg[i + 1]); if (d < 0.5) continue; len += d; }
      coords.push(p);
    }
    return { coords, dist: len, time: bestCost, snapStart: s.d, snapEnd: t.d, explored: it };
  }
  return { load, route };
})();

if (typeof module !== 'undefined') module.exports = R;
else if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (ev) => {
    const m = ev.data;
    try {
      if (m.type === 'load') self.postMessage({ type: 'loaded', id: m.id, info: R.load(m.buffer) });
      else if (m.type === 'route') self.postMessage({ type: 'route', id: m.id, tx: m.tx, ty: m.ty, result: R.route(m.fx, m.fy, m.tx, m.ty) });
    } catch (e) { self.postMessage({ type: 'error', id: m.id, error: String(e && e.message || e) }); }
  };
}
