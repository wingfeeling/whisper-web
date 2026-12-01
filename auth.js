// 帳號登入（Firebase Authentication）＋ 付費方案查詢（wingfeeling 數位商店：POST /api/me/entitlements）
// 只有 Email 和方案狀態會經過 Firebase／總店；音檔與文字一律不上傳。
import { firebaseConfig, SHOP_URL, SHOP_SERVICE } from './config.js';

const V = '10.12.2';
let auth = null, F = null;

export const configured = !!(firebaseConfig.apiKey && firebaseConfig.projectId);
export const shopReady = !!SHOP_URL;

export async function init(onChange) {
  if (!configured) { onChange(null, 'free'); return; }
  const [app, a] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
  ]);
  F = { ...a };
  const fb = app.initializeApp(firebaseConfig);
  auth = a.getAuth(fb);
  auth.languageCode = 'zh-TW';
  a.onAuthStateChanged(auth, async (user) => {
    if (!user) return onChange(null, 'free');
    onChange(user, await getPlan(user));
  });
}

// 問總店這個帳號有沒有付費版（總店後台「付費權限」也可以手動開通）
let planInfo = null;
export const planDetail = () => planInfo;
async function getPlan(user) {
  if (!SHOP_URL) return 'free';
  try {
    const r = await fetch(SHOP_URL + '/api/me/entitlements', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + await user.getIdToken(), 'content-type': 'application/json' },
      body: JSON.stringify({ service: SHOP_SERVICE }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { console.warn('entitlements', r.status, d); return 'free'; }
    planInfo = d;
    return d.plan === 'pro' ? 'pro' : 'free';
  } catch (e) { console.warn('entitlements', e); return 'free'; }
}

export async function refreshPlan() {
  return auth && auth.currentUser ? getPlan(auth.currentUser) : 'free';
}

// 到總店結帳：拿到結帳頁網址（不指定商品，總店的結帳頁會列出 1 個月／1 年讓使用者選）
export async function checkoutUrl() {
  if (!auth || !auth.currentUser) throw new Error('請先登入');
  let r;
  try {
    r = await fetch(SHOP_URL + '/api/checkout/start', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + await auth.currentUser.getIdToken(), 'content-type': 'application/json' },
      body: JSON.stringify({ service: SHOP_SERVICE }),
    });
  } catch { throw new Error('連不上 wingfeeling 數位商店，請檢查網路後再試'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.url) throw new Error(d.message || d.error || ('無法建立結帳連結（錯誤 ' + r.status + '）'));
  return d.url;
}

export async function google() {
  const p = new F.GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  try { await F.signInWithPopup(auth, p); }
  catch (e) {
    // 有些手機瀏覽器擋彈出視窗，改用整頁跳轉
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      await F.signInWithRedirect(auth, p);
    } else throw e;
  }
}
export async function register(email, pw) {
  const c = await F.createUserWithEmailAndPassword(auth, email, pw);
  try { await F.sendEmailVerification(c.user); } catch {}
}
export const login = (email, pw) => F.signInWithEmailAndPassword(auth, email, pw);
export const resetPw = (email) => F.sendPasswordResetEmail(auth, email);
export const logout = () => F.signOut(auth);

export function errText(e) {
  const m = {
    'auth/invalid-email': 'Email 格式不對',
    'auth/missing-password': '請輸入密碼',
    'auth/weak-password': '密碼至少要 6 個字元',
    'auth/email-already-in-use': '這個 Email 已經註冊過了，請直接登入',
    'auth/invalid-credential': 'Email 或密碼錯誤',
    'auth/wrong-password': 'Email 或密碼錯誤',
    'auth/user-not-found': '找不到這個帳號，請先註冊',
    'auth/too-many-requests': '嘗試太多次了，請稍後再試',
    'auth/popup-closed-by-user': '登入視窗被關掉了',
    'auth/unauthorized-domain': '這個網址還沒加到 Firebase 的授權網域',
    'auth/network-request-failed': '網路連線失敗',
  };
  return m[e && e.code] || ((e && e.message) || '發生錯誤');
}
