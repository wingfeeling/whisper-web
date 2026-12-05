// 分辨說話的人（在使用者的電腦裡執行，不上傳）
// 1. 分段模型（pyannote segmentation 3.0）：每 10 秒找出「有人在說話的時間」，以及這 10 秒裡有幾個不同的聲音
// 2. 聲紋模型（WeSpeaker ResNet34）：把每個聲音轉成一組聲紋數字
// 3. 把整段錄音裡聲紋相近的歸成同一個人 → A、B、C…
// 這個檔案不直接載入模型，模型由 worker.js 傳進來（方便在別的地方測試）。

const SR = 16000;
const WIN = 10 * SR;          // 每次分析 10 秒（模型訓練時就是用 10 秒）
const MIN_EMB = 0.5 * SR;     // 少於 0.5 秒的聲音，聲紋不可靠，最後再歸到最像的人
// 分段模型的 7 種輸出：沒人說話、1、2、3 號、兩人同時說話
const POWERSET = [[], [0], [1], [2], [0, 1], [0, 2], [1, 2]];

function l2norm(v) {
  let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  s = Math.sqrt(s) || 1;
  const o = new Float32Array(v.length); for (let i = 0; i < v.length; i++) o[i] = v[i] / s;
  return o;
}
const cosDist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return 1 - s; };

/**
 * 把多組聲紋分群。
 * numSpeakers > 0：分成剛好這麼多人；否則用 threshold 自動判斷人數。
 * 用加權平均距離（average linkage），聲音越長的權重越大。
 */
function cluster(embs, weights, threshold, numSpeakers) {
  const n = embs.length;
  if (!n) return [];
  let groups = embs.map((e, i) => ({ ids: [i], w: weights[i] }));
  const D = [];
  for (let i = 0; i < n; i++) { D[i] = new Float64Array(n); for (let j = 0; j < i; j++) D[i][j] = D[j][i] = cosDist(embs[i], embs[j]); }
  // dist 存群與群之間的距離
  let dist = D.map((r) => Array.from(r));
  while (groups.length > 1) {
    let bi = -1, bj = -1, best = Infinity;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) if (dist[i][j] < best) { best = dist[i][j]; bi = i; bj = j; }
    if (numSpeakers > 0) { if (groups.length <= numSpeakers) break; }
    else if (best > threshold) break;
    const gi = groups[bi], gj = groups[bj], w = gi.w + gj.w;
    // Lance–Williams：合併後的新距離 = 依權重平均
    for (let k = 0; k < groups.length; k++) {
      if (k === bi || k === bj) continue;
      const d = (dist[bi][k] * gi.w + dist[bj][k] * gj.w) / w;
      dist[bi][k] = dist[k][bi] = d;
    }
    groups[bi] = { ids: gi.ids.concat(gj.ids), w };
    groups.splice(bj, 1); dist.splice(bj, 1); for (const r of dist) r.splice(bj, 1);
  }
  const label = new Array(n);
  groups.forEach((g, c) => g.ids.forEach((i) => (label[i] = c)));
  return label;
}

/**
 * @param {Float32Array} audio 16 kHz 單聲道
 * @param {object} m { segProcessor, segModel, embProcessor, embModel }
 * @param {object} opt { numSpeakers: 0=自動, threshold, onProgress(0~1) }
 * @returns {Promise<{ turns: {start:number,end:number,spk:number}[], speakers:number }>}
 *   spk 從 0 開始，依第一次開口的先後排序（0 = A、1 = B…）
 */
export async function diarize(audio, m, opt = {}) {
  const threshold = opt.threshold ?? 0.5;   // 用公開的多人對話錄音測過，0.5 最準
  const numSpeakers = opt.numSpeakers | 0;
  const onProgress = opt.onProgress || (() => {});
  const total = audio.length;
  const nWin = Math.max(1, Math.ceil(total / WIN));

  const items = [];   // 每個視窗裡的每個聲音：{ frames:[[s,e]...]（樣本位置）, emb, len }
  const embSteps = [];

  // ---- 第 1 步：分段 ----
  for (let w = 0; w < nWin; w++) {
    const a = w * WIN, b = Math.min(total, a + WIN);
    if (b - a < 0.3 * SR) break;
    const chunk = audio.subarray(a, b);
    const inputs = await m.segProcessor(chunk);
    const { logits } = await m.segModel(inputs);
    const [, F, C] = logits.dims;
    const data = logits.data;
    const hop = (b - a) / F;
    const local = [[], [], []];      // 三個位置：只有他一個人在說話的片段
    const localAll = [[], [], []];   // 包含跟別人重疊的片段
    for (let f = 0; f < F; f++) {
      let best = 0, bv = -Infinity;
      for (let c = 0; c < C; c++) { const v = data[f * C + c]; if (v > bv) { bv = v; best = c; } }
      const act = POWERSET[best] || [];
      const s = a + Math.round(f * hop), e = a + Math.round((f + 1) * hop);
      for (const k of act) {
        const push = (arr) => { const L = arr[k]; if (L.length && L[L.length - 1][1] >= s) L[L.length - 1][1] = e; else L.push([s, e]); };
        push(localAll);
        if (act.length === 1) push(local);
      }
    }
    for (let k = 0; k < 3; k++) {
      if (!localAll[k].length) continue;
      const len = local[k].reduce((t, [s, e]) => t + e - s, 0);
      const item = { frames: localAll[k], clean: local[k], len, emb: null };
      items.push(item);
      if (len >= MIN_EMB) embSteps.push(item);
    }
    onProgress(0.4 * (w + 1) / nWin);
  }
  if (!items.length) return { turns: [], speakers: 0 };

  // ---- 第 2 步：聲紋 ----
  for (let i = 0; i < embSteps.length; i++) {
    const it = embSteps[i];
    const buf = new Float32Array(it.len);
    let p = 0;
    for (const [s, e] of it.clean) { buf.set(audio.subarray(s, e), p); p += e - s; }
    const inputs = await m.embProcessor(buf);
    const out = await m.embModel(inputs);
    const t = out.last_hidden_state || out.embeddings || Object.values(out)[0];
    it.emb = l2norm(t.data);
    onProgress(0.4 + 0.5 * (i + 1) / embSteps.length);
  }

  // ---- 第 3 步：分群 ----
  const withEmb = items.filter((x) => x.emb);
  let speakers = 0;
  if (withEmb.length) {
    // 很長的錄音：先用聲音最長的 600 段分群，其餘的歸到最像的人（避免太慢）
    const MAXC = opt.maxCluster || 600;
    const core = withEmb.length > MAXC ? [...withEmb].sort((x, y) => y.len - x.len).slice(0, MAXC) : withEmb;
    const lab = cluster(core.map((x) => x.emb), core.map((x) => Math.min(x.len / SR, 10)), threshold, numSpeakers);
    core.forEach((x, i) => (x.spk = lab[i]));
    speakers = Math.max(...lab) + 1;
    if (core !== withEmb) {
      const dim = core[0].emb.length;
      const cent = Array.from({ length: speakers }, () => new Float32Array(dim));
      core.forEach((x) => { const c = cent[x.spk]; for (let i = 0; i < dim; i++) c[i] += x.emb[i] * x.len; });
      const cn = cent.map(l2norm);
      for (const x of withEmb) {
        if (x.spk !== undefined) continue;
        let bd = Infinity; cn.forEach((c, k) => { const d = cosDist(x.emb, c); if (d < bd) { bd = d; x.spk = k; } });
      }
    }
    // 只講了一點點（不到 3 秒、也不到全部的 3%）的「人」，多半是同一個人聲音變了，併到聲音最像的人
    if (!numSpeakers && speakers > 1) {
      const dur = new Array(speakers).fill(0);
      withEmb.forEach((x) => (dur[x.spk] += x.len / SR));
      const all = dur.reduce((a, b) => a + b, 0);
      const big = dur.map((d) => d >= 3 || d >= all * 0.03);
      if (big.some((b) => !b) && big.some((b) => b)) {
        const dim = withEmb[0].emb.length;
        const cent = Array.from({ length: speakers }, () => new Float32Array(dim));
        withEmb.forEach((x) => { const c = cent[x.spk]; for (let i = 0; i < dim; i++) c[i] += x.emb[i] * x.len; });
        const cn = cent.map(l2norm);
        for (const x of withEmb) {
          if (big[x.spk]) continue;
          let bd = Infinity, bk = x.spk;
          cn.forEach((c, k) => { if (!big[k]) return; const d = cosDist(x.emb, c); if (d < bd) { bd = d; bk = k; } });
          x.spk = bk;
        }
        const re = new Map();
        withEmb.forEach((x) => { if (!re.has(x.spk)) re.set(x.spk, re.size); x.spk = re.get(x.spk); });
        speakers = re.size;
      }
    }
    // 太短的聲音：歸到時間上最近、且聲音最像的人（沒有聲紋就看時間）
    for (const it of items) {
      if (it.emb) continue;
      let near = null, nd = Infinity;
      for (const x of withEmb) {
        const d = Math.abs(x.frames[0][0] - it.frames[0][0]);
        if (d < nd) { nd = d; near = x; }
      }
      it.spk = near ? near.spk : 0;
    }
  } else {
    items.forEach((x) => (x.spk = 0)); speakers = 1;
  }

  // ---- 整理成「誰在什麼時間說話」 ----
  let turns = [];
  for (const it of items) for (const [s, e] of it.frames) turns.push({ start: s / SR, end: e / SR, spk: it.spk });
  turns.sort((x, y) => x.start - y.start);
  // 依第一次開口的順序重新編號：第一個說話的人 = A
  const order = new Map();
  for (const t of turns) if (!order.has(t.spk)) order.set(t.spk, order.size);
  turns = turns.map((t) => ({ ...t, spk: order.get(t.spk) }));
  // 同一個人相隔很近（0.3 秒內）的片段合併
  const merged = [];
  const lastOf = new Map();
  for (const t of turns) {
    const last = lastOf.get(t.spk);
    if (last && t.start - last.end < 0.3) last.end = Math.max(last.end, t.end);
    else { const x = { ...t }; merged.push(x); lastOf.set(t.spk, x); }
  }
  onProgress(1);
  return { turns: merged, speakers: order.size };
}

/**
 * 把說話者標到 Whisper 的每一句上：看這句的時間裡誰說得最久。
 * 這句時間裡沒偵測到人聲，就跟最近的那個人。
 */
export function assignSpeakers(segs, turns) {
  if (!turns.length) return segs.map((s) => ({ ...s, spk: 0 }));
  return segs.map((s) => {
    const tot = new Map();
    for (const t of turns) {
      if (t.end <= s.start) continue;
      if (t.start >= s.end) break;
      const o = Math.min(s.end, t.end) - Math.max(s.start, t.start);
      if (o > 0) tot.set(t.spk, (tot.get(t.spk) || 0) + o);
    }
    let spk = -1, bv = 0;
    for (const [k, v] of tot) if (v > bv) { bv = v; spk = k; }
    if (spk < 0) {
      let nd = Infinity;
      const mid = (s.start + s.end) / 2;
      for (const t of turns) { const d = Math.min(Math.abs(t.start - mid), Math.abs(t.end - mid)); if (d < nd) { nd = d; spk = t.spk; } }
    }
    return { ...s, spk };
  });
}
