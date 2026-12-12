// 錄音前處理：全部在使用者的電腦裡做，不上傳、不另外下載模型
// 1. 濾掉 90 Hz 以下的低頻（冷氣、風扇、桌子震動、麥克風碰撞聲）
// 2. 音量平均：離麥克風遠、講話小聲的人自動放大，大聲的人稍微壓下來
// 3. 防爆音：放大後太大聲的地方柔和壓回去
// 刻意「不做」強力降噪：Whisper 本來就在大量有雜音的錄音上訓練過，
// 強力降噪留下的失真反而常讓它認錯字。
export function enhance(x, sr = 16000) {
  const n = x.length;
  const y = new Float32Array(n);

  // ---- 1. 高通濾波（2 階 Butterworth）----
  const fc = 90, w0 = 2 * Math.PI * fc / sr, cw = Math.cos(w0), al = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + al;
  const b0 = (1 + cw) / 2 / a0, b1 = -(1 + cw) / a0, b2 = b0, a1 = -2 * cw / a0, a2 = (1 - al) / a0;
  // 跑兩次（4 階），50/60 Hz 的電源嗡嗡聲也能壓掉大部分
  for (const src of [x, y]) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      const v = src[i];
      const o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o;
    }
  }

  // ---- 2. 每 20 毫秒算一次音量 ----
  const FL = Math.round(sr * 0.02), F = Math.ceil(n / FL);
  if (F < 10) return y;
  const rms = new Float32Array(F);
  for (let f = 0; f < F; f++) {
    let s = 0; const a = f * FL, b = Math.min(n, a + FL);
    for (let i = a; i < b; i++) s += y[i] * y[i];
    rms[f] = Math.sqrt(s / Math.max(1, b - a));
  }
  // 背景雜音的音量：最安靜的 10% 片段
  const sorted = Array.from(rms).filter((v) => v > 1e-6).sort((p, q) => p - q);
  if (!sorted.length) return y;
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const isSpeech = (v) => v > floor * 3.2 && v > 1e-4;   // 比背景大 10 dB 以上才算有人講話

  // 前後各 1.5 秒內「有人講話」的平均音量
  const W = Math.round(1.5 / 0.02);
  const pre = new Float64Array(F + 1), cnt = new Int32Array(F + 1);
  let gs = 0, gc = 0;
  for (let f = 0; f < F; f++) {
    const sp = isSpeech(rms[f]);
    pre[f + 1] = pre[f] + (sp ? rms[f] * rms[f] : 0);
    cnt[f + 1] = cnt[f] + (sp ? 1 : 0);
    if (sp) { gs += rms[f] * rms[f]; gc++; }
  }
  const globalLvl = gc ? Math.sqrt(gs / gc) : sorted[sorted.length - 1];

  const TARGET = 0.1;      // 講話音量調到約 -20 dBFS
  const MAXG = 10;         // 最多放大 20 dB
  const MING = 0.3;        // 最多壓小約 10 dB
  // 雜音本身最多放大到 -45 dBFS，避免安靜的時候把雜音也一起放大
  const noiseCap = Math.max(1, 0.0056 / Math.max(floor, 1e-6));
  // 字和字之間的短暫停頓（0.4 秒內）也算在講話裡，避免一句話裡音量忽大忽小
  const near = new Uint8Array(F), HOLD = 20;
  for (let f = 0, last = -1e9; f < F; f++) { if (isSpeech(rms[f])) last = f; if (f - last <= HOLD) near[f] = 1; }
  for (let f = F - 1, last = 1e9; f >= 0; f--) { if (isSpeech(rms[f])) last = f; if (last - f <= HOLD) near[f] = 1; }
  const gain = new Float32Array(F);
  let g = Math.min(MAXG, Math.max(MING, TARGET / globalLvl));
  for (let f = 0; f < F; f++) {
    const a = Math.max(0, f - W), b = Math.min(F, f + W + 1);
    const c = cnt[b] - cnt[a];
    const lvl = c >= 5 ? Math.sqrt((pre[b] - pre[a]) / c) : globalLvl;
    let want = Math.min(MAXG, Math.max(MING, TARGET / lvl));
    if (!near[f]) want = Math.min(want, Math.max(noiseCap, MING));
    // 慢慢變化，避免音量忽大忽小：變大每 20ms 最多 +0.5 dB，變小最多 -1 dB
    const up = 1.059, down = 0.891;
    g = want > g ? Math.min(want, g * up) : Math.max(want, g * down);
    gain[f] = g;
  }

  // ---- 套用音量（片段之間平滑過渡）＋ 3. 防爆音 ----
  for (let f = 0; f < F; f++) {
    const ga = gain[f], gb = f + 1 < F ? gain[f + 1] : ga;
    const a = f * FL, b = Math.min(n, a + FL);
    for (let i = a; i < b; i++) {
      let v = y[i] * (ga + (gb - ga) * (i - a) / FL);
      const av = Math.abs(v);
      if (av > 0.8) v = Math.sign(v) * (0.8 + 0.2 * Math.tanh((av - 0.8) / 0.2));
      y[i] = v;
    }
  }
  return y;
}

// Whisper 在安靜或只有雜音的地方常會「腦補」出影片字幕的句子，整句是這些就丟掉
const JUNK = [
  /^(請|请)?不吝(點|点)(贊|赞).*/,
  /字幕(由|提供|志愿者|志願者|製作|制作)/,
  /amara\.org/i,
  /^(謝謝|谢谢|感謝|感谢)(大家)?(的)?(收看|觀看|观看|收聽|收听)[。！!]*$/,
  /(訂閱|订阅).*(頻道|频道|按讚|点赞|點讚|轉發|转发|打賞|打赏)/,
  /優優獨播劇場|优优独播剧场|yoyo television/i,
  /明(鏡|镜)與(點點|点点)/,
];
export function isJunk(text) {
  const t = (text || '').replace(/\s+/g, '');
  return !t || JUNK.some((r) => r.test(t));
}
