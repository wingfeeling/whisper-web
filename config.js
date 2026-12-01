// ===== 網站設定（部署前只需要改這個檔案）=====

// 1) Firebase 設定（登入用）：跟 wingfeeling 數位商店（總店）、凌的萬用pdf編輯器共用同一個 Firebase 專案 pdf-editor-54ab7，
//    同一個帳號在這三個地方是同一個人，總店才查得到你買的付費版。這些是公開資訊，可以放在網頁上。
//    ★ Firebase 主控台 → pdf-editor-54ab7 → Authentication → 設定 → 授權網域，要有 wingfeeling.github.io
//    ★ 要用 Email／密碼註冊登入的話：Authentication → 登入方式（Sign-in method）→ 啟用「電子郵件/密碼」
export const firebaseConfig = {
  apiKey: 'AIzaSyAnsN72g5l4VlensGpgwY9R3FFRKKoV1PE',
  authDomain: 'pdf-editor-54ab7.firebaseapp.com',
  projectId: 'pdf-editor-54ab7',
  appId: '1:661653578609:web:a20b46249eae6ab7888cd0',
};

// 2) 免費版／付費版限制
export const LIMITS = {
  free: { maxMinutes: 60, maxTermsPerList: 10, keepTranscripts: 3 },
  pro:  { maxMinutes: Infinity, maxTermsPerList: Infinity, keepTranscripts: Infinity },
};

// 3) 付費版：到 wingfeeling 數位商店（總店）購買，付費版也記在總店（總店後台「付費權限」）。
//    按「升級付費版」→ 總店結帳頁 → 綠界付款 → 回到這裡自動變成付費版。SHOP_URL 留空會顯示「即將推出」。
export const SHOP_URL = 'https://wingfeeling-shop.wingfeeling.workers.dev';
export const SHOP_SERVICE = 'whisper';   // 總店後台這個服務的代號
// （舊的）沒有用總店時，「升級」按鈕要開的付款頁網址
export const UPGRADE_URL = '';
