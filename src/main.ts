import './style.css';
import { supabase } from './supabase';

const app = document.querySelector<HTMLDivElement>('#app')!;
let uid = '', pair = '', members: any[] = [], expenses: any[] = [], balances: any[] = [], settlements: any[] = [];
let currentMonth = 'all'; 
let utilViewMode: 'trend' | 'average' = 'trend'; 
let currentTab = 'entry'; 

// スケジュール・レシート・AIスマート入力用の状態
let schedMode: 'multi' | 'span' = 'multi';
let schedCalYear = new Date().getFullYear();
let schedCalMonth = new Date().getMonth();
let schedSelectedDates: string[] = [];
let receiptState: { name: string, price: number, split: 'mine' | 'half' | 'partner' }[] = [];
let pendingReceiptItems: { name: string, price: number, split: 'mine' | 'half' | 'partner' }[] = [];
let smartInputState: { title: string, claimAmount: number, payer: 'me' | 'partner', category: string, note: string }[] = [];
// 音声入力（録音 → Gemini文字起こし）用の状態
let voiceRecorder: MediaRecorder | null = null;
let voiceStream: MediaStream | null = null;
let voiceChunks: Blob[] = [];
let voiceTimer: any = null;
let voiceCancelled = false;
let isListening = false;
let isTranscribing = false;
const VOICE_MAX_SEC = 60;

// 献立AI用の状態
let recipeImageBase64 = '';
let recipeMood = '時短・簡単';
let lastRecipeHtml = '';

// ミニゲーム用の状態（2台リアルタイム同期＆1台対戦両対応・7種ゲーム）
type MiniGameMode = 'sync' | 'timer' | 'balloon' | 'ttt' | 'react' | 'bomb' | 'quiz';
let miniGameMode: MiniGameMode = 'sync';
let liveDbAvailable = false;
let partnerOnline = false;
let lastGameVer = 0;
let lastTimerRoundId = 0;
let lastQuizId = 0;
let syncJudging = false;

// 💞 2. 以心伝心チャレンジ
let syncTopic = 'ふたりで次に行きたい旅行先は？';
let syncMyAns = '';
let syncPartnerAns = '';
let syncResultHtml = '';
let syncRevealed = false;
let syncScore = 0;

// 🎭 3. AI大喜利バトル（または⏱️10秒ピタリ止め）
// ⏱️ 10.00秒ピタリ止めバトル
let timerGameState: 'idle' | 'running' | 'done' = 'idle';
let timerStartAt = 0;
let timerAnimId: any = null;
let timerMyTime: number | null = null;
let timerPartnerTime: number | null = null;

// 🎈 風船チキンレース
let balloonCount = 0;
let balloonLimit = 22;
let balloonTurnUid = '';
let balloonBoom = false;
let balloonLoserUid = '';

// ⭕ 消えるマルバツゲーム（最大3個保持）
let tttMoves: { idx: number; uid: string }[] = [];
let tttTurnUid = '';
let tttWinnerUid = '';

let reactScoreP1 = 0, reactScoreP2 = 0;
let reactGameState: 'idle' | 'waiting' | 'ready' = 'idle';
let reactTimer: any = null;
let bombTiles: { hasBomb: boolean; opened: boolean }[] = [];

// クイズ（2人回答対応）用の状態
let quizScoreP1 = 0, quizScoreP2 = 0;
let currentQuiz: { question: string; options: string[]; answerIndex: number; explanation: string } | null = null;
let quizPickP1: number | null = null;
let quizPickP2: number | null = null;
let quizRevealed = false;
let isProcessingSubs = false;

// 🎙️ 音声で入力欄に自動反映した際の詳細データ保持用
let pendingVoiceDetail: { type: 'voice', rawText: string, note: string, totalAmount: number, splitText: string, category?: string } | null = null;
let isReanalyzingVoice = false;
// 🧾 レシート読込時のAI自動判別カテゴリ・店名
let pendingReceiptCategory = '';
let pendingReceiptTitle = '';
// 📊 履歴画面の表示モード（タイムライン / グラフ分析）
let historyViewMode: 'timeline' | 'chart' = 'timeline';
// 💧 水道・光熱費 AI画像読込用の状態
let isScanningUtil = false;
let pendingUtilScanItems: { type: 'water' | 'energy', month: string, amount: number, note?: string }[] = [];
// 🗂️ 暮らし情報メモ・✈️ 旅行・🛒 買い物リスト用の状態
let vaultFilter = 'すべて';
let isScanningVault = false;
let activeTripId = '';

// 🔐 管理者モード用の状態（パスワード013000認証つき）
let isAdminMode = false;
let adminFilter: 'all' | 'deleted' = 'all';
let adminSelectedExpIds: string[] = [];
let hideDeletedInTimeline = localStorage.getItem('pp_hide_deleted') === '1';

const getToday = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const fmtTime = (raw: string, memo?: string, expDate?: string) => {
  if (memo === '自動追加' && expDate) {
    return `${expDate.replace(/-/g, '/')} 00:00`;
  }
  if (!raw) return '';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// メモ欄からレシート内訳データを抽出するヘルパー
function parseReceiptMemo(memo: any): { name: string, price: number, split: 'mine' | 'half' | 'partner' }[] | null {
  if (!memo || typeof memo !== 'string' || !memo.startsWith('{')) return null;
  try {
    const obj = JSON.parse(memo);
    if (obj && obj.type === 'receipt' && Array.isArray(obj.items)) {
      return obj.items;
    }
  } catch {}
  return null;
}

// メモ欄から音声・AI文章入力の詳細データを抽出するヘルパー
function parseSmartMemo(memo: any): { type: 'voice' | 'smart', rawText: string, note: string, totalAmount?: number, splitText?: string } | null {
  if (!memo || typeof memo !== 'string' || !memo.startsWith('{')) return null;
  try {
    const obj = JSON.parse(memo);
    if (obj && (obj.type === 'voice' || obj.type === 'smart')) {
      return obj;
    }
  } catch {}
  return null;
}

// 洗練されたフローティング通知（iOS風トースト）
function showToast(msg: string, isError = false) {
  let t = q('#toastMsg');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toastMsg';
    t.style.cssText = `position:fixed; bottom:84px; left:50%; transform:translateX(-50%); color:#fff; padding:11px 18px; border-radius:999px; font-weight:700; z-index:999999; opacity:0; transition:all 0.28s cubic-bezier(0.2,0.8,0.2,1); pointer-events:none; font-size:13px; max-width:calc(100vw - 32px); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px);`;
    document.body.appendChild(t);
  }
  t.style.background = isError ? 'rgba(196, 62, 87, 0.94)' : 'rgba(33, 28, 31, 0.92)';
  t.style.boxShadow = isError ? '0 8px 24px rgba(196, 62, 87, 0.32)' : '0 8px 24px rgba(20, 14, 18, 0.24)';
  t.textContent = msg;
  t.style.bottom = '84px';
  t.style.opacity = '0';
  void t.offsetWidth;
  t.style.bottom = '96px';
  t.style.opacity = '1';
  setTimeout(() => {
    t.style.bottom = '84px';
    t.style.opacity = '0';
  }, 2400);
}

// 共通：画像ファイルを圧縮Base64に変換
function compressImageToBase64(file: File, maxWidth = 800): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round(height * maxWidth / width);
          width = maxWidth;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.6).split(',')[1]);
      };
      img.onerror = reject;
      img.src = ev.target?.result as string;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// 共通：Gemini API 呼び出し＆日本語エラーハンドリング
async function callGeminiAPI(parts: any[], jsonMode = true): Promise<string> {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY;
  if (!apiKey || apiKey === '') {
    throw new Error('APIキーが設定されていません');
  }
  const modelName = 'gemini-3.6-flash';
  const bodyObj: any = { contents: [{ parts }] };
  if (jsonMode) {
    bodyObj.generationConfig = { responseMimeType: "application/json" };
  }

  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj)
    });
  } catch {
    throw new Error('通信エラーが発生しました。電波状況を確認してください📡');
  }

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const errorString = JSON.stringify(errorData || {}).toLowerCase();
    if (res.status === 503 || errorString.includes("high demand") || errorString.includes("overloaded")) {
      throw new Error("現在AIのサーバーが大変混み合っています💥\n数分待ってからもう一度お試しください！🙏");
    } else if (res.status === 429 || errorString.includes("quota") || errorString.includes("exhausted")) {
      throw new Error("利用制限に達しました。しばらく時間をおいてください⏳");
    } else if (res.status === 400 && errorString.includes("token")) {
      throw new Error("データ量が多すぎるため処理できませんでした。短く分けてみてください🙇‍♂️");
    } else if (res.status === 413 || errorString.includes("payload") || errorString.includes("image")) {
      throw new Error("画像の情報量が多すぎます。少し離して撮影してください📷");
    } else if (res.status === 404 || errorString.includes("not found")) {
      throw new Error("AIモデルが見つかりません。設定を確認してください⚠️");
    } else if (errorData?.error?.message) {
      throw new Error(`エラー: ${errorData.error.message}`);
    }
    throw new Error(`AI通信エラー (${res.status})`);
  }

  const data = await res.json();
  let text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (jsonMode) {
    text = text.replace(/```json/gi, '').replace(/```/g, '').trim();
  }
  return text;
}

// ----------------------------------------
// 🎙️ 音声入力：ワンタップ録音 → Gemini で解析＆自動登録
// ----------------------------------------
let voiceDirectMode = true;

function setVoiceBtn(state: 'idle' | 'recording' | 'transcribing', sec = 0) {
  const modalBtn = q('#btnVoiceInput');
  const quickBtn = q('#btnQuickVoice');
  if (state === 'recording') {
    if (modalBtn) {
      modalBtn.textContent = `🛑 録音中 ${sec}秒 (タップで終了)`;
      modalBtn.style.background = '#e7617d';
      modalBtn.style.color = '#fff';
      modalBtn.disabled = false;
    }
    if (quickBtn) {
      quickBtn.textContent = `🛑 ${sec}s 完了`;
      quickBtn.style.background = '#E55B73';
      quickBtn.style.color = '#fff';
      quickBtn.style.boxShadow = '0 0 0 3px rgba(229,91,115,0.28)';
      quickBtn.disabled = false;
    }
  } else if (state === 'transcribing') {
    if (modalBtn) {
      modalBtn.textContent = '🤖 AI解析中...';
      modalBtn.style.background = '#f0f4ff';
      modalBtn.style.color = '#4361ee';
      modalBtn.disabled = true;
    }
    if (quickBtn) {
      quickBtn.textContent = '🤖 解析中…';
      quickBtn.style.background = '#EEF2FF';
      quickBtn.style.color = '#3B5BDB';
      quickBtn.style.boxShadow = 'none';
      quickBtn.disabled = true;
    }
  } else {
    if (modalBtn) {
      modalBtn.textContent = '🎙️ マイクで話す';
      modalBtn.style.background = '#ffe5e9';
      modalBtn.style.color = '#e7617d';
      modalBtn.disabled = false;
    }
    if (quickBtn) {
      quickBtn.textContent = '🎙️ 音声入力';
      quickBtn.style.background = '#FCEEF1';
      quickBtn.style.color = '#C9465E';
      quickBtn.style.boxShadow = 'none';
      quickBtn.disabled = false;
    }
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function pickRecorderMime(): string {
  const MR: any = (window as any).MediaRecorder;
  if (!MR || typeof MR.isTypeSupported !== 'function') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/aac'];
  return candidates.find(t => MR.isTypeSupported(t)) || '';
}

function releaseVoiceStream() {
  if (voiceTimer) { clearInterval(voiceTimer); voiceTimer = null; }
  voiceStream?.getTracks().forEach(t => t.stop());
  voiceStream = null;
}

async function startVoiceRecording(direct = true) {
  voiceDirectMode = direct;
  if (!navigator.mediaDevices?.getUserMedia || !(window as any).MediaRecorder) {
    alert('この端末・ブラウザは録音に対応していません🙇‍♂️');
    return;
  }

  try {
    voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err: any) {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      alert('マイクの使用が許可されていません🎙️\n\n【iPhone】設定アプリ → Safari → マイク → 「許可」\n【Android】Chromeのアドレスバー左の🔒 → 権限 → マイクを許可\n\n許可したあと、もう一度お試しください。');
    } else if (name === 'NotFoundError') {
      alert('マイクが見つかりませんでした。');
    } else {
      alert(`マイクを起動できませんでした (${name || 'unknown'})`);
    }
    releaseVoiceStream();
    return;
  }

  const mime = pickRecorderMime();
  try {
    voiceRecorder = mime ? new MediaRecorder(voiceStream, { mimeType: mime }) : new MediaRecorder(voiceStream);
  } catch {
    voiceRecorder = new MediaRecorder(voiceStream);
  }

  voiceChunks = [];
  voiceCancelled = false;
  voiceRecorder.ondataavailable = (e: BlobEvent) => { if (e.data && e.data.size > 0) voiceChunks.push(e.data); };
  voiceRecorder.onstop = () => { handleVoiceStop(); };
  voiceRecorder.start();
  isListening = true;

  let sec = 0;
  setVoiceBtn('recording', sec);
  showToast('🎙️ 話してください（もう一度タップで完了）');
  voiceTimer = setInterval(() => {
    sec++;
    setVoiceBtn('recording', sec);
    if (sec >= VOICE_MAX_SEC) stopVoiceRecording(false);
  }, 1000);
}

function stopVoiceRecording(cancel: boolean) {
  voiceCancelled = cancel;
  if (voiceTimer) { clearInterval(voiceTimer); voiceTimer = null; }
  if (voiceRecorder && voiceRecorder.state !== 'inactive') {
    try { voiceRecorder.stop(); } catch { handleVoiceStop(); }
  } else {
    handleVoiceStop();
  }
}

function applyParsedVoiceItems(parsed: any[], voiceTranscript: string, partnerUid: string): boolean {
  const validCats = ['食費', '外食', '生活', '家賃', '光熱費', '交通', '娯楽', '旅行', 'その他'];
  let totalClaim = 0;
  let totalRaw = 0;
  const titles: string[] = [];
  const notes: string[] = [];
  let chosenPayer = uid;
  let chosenCat = '';

  for (const item of parsed) {
    const amt = Math.round(Number(item.claimAmount) || 0);
    if (amt <= 0) continue;
    totalClaim += amt;
    totalRaw += Number(item.totalAmount) || amt;
    if (item.title) titles.push(item.title);
    if (item.note) notes.push(item.note);
    if (!chosenCat && item.category && validCats.includes(item.category)) chosenCat = item.category;
    if (item.payer === 'partner') chosenPayer = partnerUid;
  }

  if (totalClaim <= 0) return false;
  if (!chosenCat) chosenCat = 'その他';

  const finalTitle = titles.join('・') || chosenCat;
  const finalSplitText = parsed.length === 1 ? (parsed[0].splitText || '') : `${parsed.length}件合算`;
  const finalNote = notes.join(' / ');

  pendingReceiptItems = [];
  pendingVoiceDetail = {
    type: 'voice',
    rawText: voiceTranscript || finalNote || `${finalTitle} ${totalClaim}円`,
    note: finalNote,
    totalAmount: totalRaw || totalClaim,
    splitText: finalSplitText,
    category: chosenCat
  };

  if (q('#amount')) q('#amount').value = String(totalClaim);
  if (q('#title')) q('#title').value = finalTitle;
  if (q('#payer')) q('#payer').value = chosenPayer;
  document.querySelectorAll('.payer-btn').forEach((x: any) => {
    x.classList.toggle('selected', x.dataset.payer === chosenPayer);
  });
  if (q('#cat')) q('#cat').value = chosenCat;
  showCalc();
  render(false);
  showToast(`🎙️ 反映完了！「${finalTitle} (${chosenCat}・${yen(totalClaim)})」`);
  return true;
}

async function handleVoiceStop() {
  const recorderMime = voiceRecorder?.mimeType || pickRecorderMime() || 'audio/webm';
  releaseVoiceStream();
  isListening = false;
  voiceRecorder = null;

  if (voiceCancelled) { voiceChunks = []; setVoiceBtn('idle'); return; }

  const blob = new Blob(voiceChunks, { type: recorderMime });
  voiceChunks = [];
  if (blob.size < 1500) {
    setVoiceBtn('idle');
    showToast('⚠️ 録音が短すぎました。もう一度話してください', true);
    return;
  }

  isTranscribing = true;
  setVoiceBtn('transcribing');
  try {
    const data = await blobToBase64(blob);
    const mimeType = recorderMime.split(';')[0];
    const partnerMember = members.find(m => m.user_id !== uid);
    const partnerName = partnerMember?.profiles?.display_name || '相手';
    const partnerUid = partnerMember?.user_id || uid;

    const prompt = `この音声を正確に日本語で文字起こししつつ、ペアの支出情報を抽出しJSONオブジェクトのみ出力せよ。
ルール:
- transcriptは音声の正確な文字起こしテキスト（例：「私がカフェで1400円払って割り勘」）。
- itemsは抽出した支出配列:
  - title: 品目・内容（例：「カフェ」「スーパー」）
  - totalAmount: 支払った総額(整数、わかる場合。不明ならclaimAmountと同額)
  - claimAmount: 「立て替えた人が相手に請求する金額(整数)」。割り勘・折半や特に指定がない共有支出は支払総額の半分(50%)、相手の分を全額立て替えた場合は100%にする。
  - splitText: 「2人で割り勘 (50%)」「相手分を全額立替 (100%)」などの計算内訳説明
  - payer: 話し手(私)が払ったなら"me"、相手(${partnerName})が払ったなら"partner"。特に言及がなければ"me"。
  - category: 必ず ["食費","外食","生活","家賃","光熱費","交通","娯楽","旅行","その他"] の中から最も適切なものを自動判別して選ぶこと（例: スーパー・食材→食費、ランチ・カフェ・居酒屋→外食、日用品・ドラッグストア→生活、電車・タクシー・ガソリン→交通、映画・ゲーム・デート→娯楽）。
  - note: 補足メモ（例：「1,400円の割り勘」）
- 音声が聞き取れない・金額が含まれない場合は {"transcript":"","items":[]} を出力せよ。
出力例: {"transcript":"カフェで1400円払って割り勘","items":[{"title":"カフェ","totalAmount":1400,"claimAmount":700,"splitText":"2人で割り勘 (50%)","payer":"me","category":"外食","note":"1,400円の割り勘"}]}`;

    const resText = await callGeminiAPI([
      { text: prompt },
      { inlineData: { mimeType, data } }
    ], true);
    const parsedObj = JSON.parse(resText);
    const parsed = Array.isArray(parsedObj) ? parsedObj : (parsedObj?.items || []);
    const voiceTranscript = (typeof parsedObj?.transcript === 'string' && parsedObj.transcript) ? parsedObj.transcript : '';
    if (!Array.isArray(parsed) || parsed.length === 0) {
      if (voiceTranscript) {
        pendingVoiceDetail = {
          type: 'voice',
          rawText: voiceTranscript,
          note: '金額を読み取れませんでした。文章を修正して再計算してください',
          totalAmount: 0,
          splitText: ''
        };
        render(false);
        showToast('⚠️ 金額が聞き取れませんでした。下の文章を修正して再計算できます', true);
      } else {
        showToast('⚠️ 金額や内容が聞き取れませんでした。例：「カフェ1400円割り勘」のように話してください', true);
      }
      return;
    }

    const ok = applyParsedVoiceItems(parsed, voiceTranscript, partnerUid);
    if (!ok) {
      showToast('⚠️ 有効な金額が聞き取れませんでした', true);
    }
  } catch (err: any) {
    alert(err?.message || '音声解析に失敗しました');
  } finally {
    isTranscribing = false;
    setVoiceBtn('idle');
  }
}

// モーダル表示中・録音中・10秒タイマー中・画像解析中など、再描画すると操作が途切れる状態か
function isUiBusy() {
  if (isListening || isTranscribing || isReanalyzingVoice || isScanningUtil || isScanningVault || timerGameState === 'running') return true;
  return ['#editModal', '#receiptModal', '#receiptDetailModal', '#smartInputModal', '#aiReportModal']
    .some(id => q(id)?.style.display === 'flex');
}

// サブスク自動追加機能（月末対応 ＆ 0時判定対応）
async function processAutoSubs() {
  if (!pair || isProcessingSubs) return;
  isProcessingSubs = true;

  try {
    const subs = getSharedList('subs');
    let addedNames = [];
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    const todayStr = d.toISOString().slice(0, 10); 
    const currentYM = todayStr.slice(0, 7); 
    const currentDay = parseInt(todayStr.slice(8, 10), 10);
    const lastDayOfMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();

    for (let s of subs) {
      if (!s.date) continue;
      const targetDay = s.date === 'last' ? lastDayOfMonth : Math.min(parseInt(s.date, 10), lastDayOfMonth);

      if (currentDay >= targetDay && s.lastProcessedMonth !== currentYM) {
        const targetDateStr = `${currentYM}-${String(targetDay).padStart(2, '0')}`;
        const { error } = await supabase.rpc('add_shared_expense', {
          input_pair_id: pair, 
          input_title: `🔄 ${s.title}`, 
          input_amount: Number(s.amount), 
          input_payer_id: s.payer_id, 
          input_category: '生活',
          input_expense_date: targetDateStr,
          input_memo: '自動追加'
        });
        if (!error) {
          s.lastProcessedMonth = currentYM;
          addedNames.push(s.title);
        }
      }
    }
    
    if (addedNames.length > 0) {
      saveSharedList('subs', subs);
      await load();
      setTimeout(() => showToast(`🔄 自動追加: ${addedNames.join(', ')}`), 500);
      render(false);
    }
  } finally {
    isProcessingSubs = false;
  }
}

// データの状態変化検知用ハッシュ
function getDataSignature() {
  const expSig = expenses
    .filter(e => !String(e.id).startsWith('temp-'))
    .map(e => `${e.id}:${e.amount}:${e.title}:${e.payer_id}:${e.category}:${e.expense_date}:${e.updated_at || ''}`)
    .sort()
    .join('|');
  const setSig = settlements
    .filter(s => !String(s.id).startsWith('temp-'))
    .map(s => `${s.id}:${s.amount}:${s.settled_at}`)
    .sort()
    .join('|');
  const memSig = members
    .map(m => `${m.user_id}:${m.profiles?.display_name || ''}`)
    .sort()
    .join('|');
  return `${expSig}##${setSig}##${memSig}`;
}

let isManualSyncing = false;
let livePollTimer: any = null;
let isLivePolling = false;
let liveMissingLogged = false;

// オンライン状態バッジの更新（テーブル未作成時は自動非表示・接続中ループなし）
function updateOnlineBadges() {
  const partnerMember = members.find(m => m.user_id !== uid);
  const pName = partnerMember?.profiles?.display_name || '相手';
  document.querySelectorAll('.partner-online-badge').forEach((el: any) => {
    if (!liveDbAvailable) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'inline-flex';
    const isCompact = el.dataset.compact === '1';
    if (partnerOnline) {
      const label = isCompact ? 'オンライン' : `${esc(pName)}: オンライン`;
      el.innerHTML = `<span style="display:inline-block; width:7px; height:7px; border-radius:50%; background:#22c55e; box-shadow:0 0 6px #22c55e; margin-right:4px; flex-shrink:0;"></span>${label}`;
      el.style.background = '#ecfdf5';
      el.style.color = '#15803d';
      el.style.borderColor = '#bbf7d0';
    } else {
      const label = isCompact ? 'オフライン' : `${esc(pName)}: オフライン`;
      el.innerHTML = `<span style="display:inline-block; width:7px; height:7px; border-radius:50%; background:#b5a6ac; margin-right:4px; flex-shrink:0;"></span>${label}`;
      el.style.background = '#F7F4F6';
      el.style.color = '#988D93';
      el.style.borderColor = '#EDE8EB';
    }
  });
}

type SharedKey = 'subs' | 'utils' | 'tickets' | 'sched' | 'shop' | 'vault' | 'trips' | 'pending_exp';
const SHARED_KEYS: SharedKey[] = ['subs', 'utils', 'tickets', 'sched', 'shop', 'vault', 'trips', 'pending_exp'];
const SHARED_LABELS: Record<SharedKey, string> = {
  subs: 'サブスク',
  utils: '水道・光熱費',
  tickets: 'ご褒美チケット',
  sched: 'ふたりの予定',
  shop: '買い物リスト',
  vault: '暮らし情報メモ',
  trips: '旅行・イベント費',
  pending_exp: '支出の確認申請'
};

function getSharedList(key: SharedKey): any[] {
  if (!pair) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(`${key}_${pair}`) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveSharedList(key: SharedKey, items: any[], syncCloud = true) {
  if (!pair) return;
  localStorage.setItem(`${key}_${pair}`, JSON.stringify(items));
  if (syncCloud) {
    pushGamePatch({
      [`shared_${key}`]: items,
      shared_updated_key: key,
      shared_updated_at: Date.now()
    });
  }
}

async function saveSharedListAsync(key: SharedKey, items: any[]): Promise<{ ok: boolean; error?: string }> {
  if (!pair || !uid) return { ok: false, error: 'ペア情報が読み込まれていません' };
  const res = await pushGamePatch({
    [`shared_${key}`]: items,
    shared_updated_key: key,
    shared_updated_at: Date.now()
  }, undefined, undefined, true);
  if (!res.ok) return res;
  localStorage.setItem(`${key}_${pair}`, JSON.stringify(items));
  return { ok: true };
}

// サーバーから取得したオンライン・共有データ・最新ゲーム状態を反映
function applyLivePayload(data: any, isFromPoll = true) {
  if (!data || typeof data !== 'object') return;
  const serverNow = Number(data.server_now_ms) || Date.now();
  const pres = data.presence || {};
  let isPartnerHere = false;
  Object.entries(pres).forEach(([k, ts]: [string, any]) => {
    if (k !== uid && Number(ts) > 0 && serverNow - Number(ts) < 13000) {
      isPartnerHere = true;
    }
  });
  partnerOnline = isPartnerHere;
  updateOnlineBadges();

  const ver = Number(data.game_ver) || 0;
  const gs = data.game_state;
  const isFirstLoad = lastGameVer === 0;

  if (!gs || typeof gs !== 'object') return;

  // ① 初回ロード時の既存ローカルデータ自動クラウド移行 ＆ クラウド共有リスト同期
  let sharedChanged = false;
  const initialUploadPatch: Record<string, any> = {};
  if (ver > lastGameVer || isFirstLoad) {
    SHARED_KEYS.forEach(k => {
      const cloudVal = gs[`shared_${k}`];
      if (Array.isArray(cloudVal)) {
        const localStr = localStorage.getItem(`${k}_${pair}`) || '[]';
        const cloudStr = JSON.stringify(cloudVal);
        if (localStr !== cloudStr) {
          localStorage.setItem(`${k}_${pair}`, cloudStr);
          sharedChanged = true;
        }
      } else if (isFirstLoad) {
        const localArr = getSharedList(k);
        if (localArr.length > 0) {
          initialUploadPatch[`shared_${k}`] = localArr;
        }
      }
    });
  }

  if (Object.keys(initialUploadPatch).length > 0) {
    pushGamePatch(initialUploadPatch);
  }

  if (ver <= lastGameVer) {
    if (sharedChanged && !isUiBusy()) {
      const activeTags = ['INPUT', 'TEXTAREA', 'SELECT'];
      if (!activeTags.includes(document.activeElement?.tagName || '')) render(false);
    }
    return;
  }

  lastGameVer = ver;

  const fromPartner = gs.updated_by && gs.updated_by !== uid;
  const isSharedUpdateOnly = !!gs.shared_updated_key && (Number(gs.shared_updated_at) || 0) >= (Number(gs.updated_at) || 0) - 50;
  const myName = members.find(m => m.user_id === uid)?.profiles?.display_name || '自分';
  const partnerName = members.find(m => m.user_id !== uid)?.profiles?.display_name || '相手';
  const partnerUid = members.find(m => m.user_id !== uid)?.user_id || '';

  if (sharedChanged) {
    const activeTags = ['INPUT', 'TEXTAREA', 'SELECT'];
    const isTyping = activeTags.includes(document.activeElement?.tagName || '');
    if (!isTyping && !isUiBusy()) {
      render(false);
    } else {
      pendingSyncRender = true;
    }
    if (isFromPoll && !isFirstLoad && fromPartner && gs.shared_updated_key) {
      if (gs.shared_updated_key === 'pending_exp') {
        const incomingCount = getSharedList('pending_exp').filter((r: any) => r.requested_by !== uid).length;
        showToast(incomingCount > 0 ? `📩 ${partnerName}から支出の確認申請が届きました！` : `✅ ${partnerName}が確認申請を更新しました`);
      } else {
        const lbl = SHARED_LABELS[gs.shared_updated_key as SharedKey] || '共有データ';
        showToast(`☁️ ${partnerName}が「${lbl}」を更新しました`);
      }
    }
  }
  if (isSharedUpdateOnly && !isFirstLoad) return;

  if (gs.mode && ['sync', 'timer', 'balloon', 'ttt', 'quiz', 'bomb', 'react'].includes(gs.mode)) {
    miniGameMode = gs.mode;
  }

  // 💞 以心伝心
  if (typeof gs.sync_topic === 'string' && gs.sync_topic) {
    syncTopic = gs.sync_topic;
  }
  if (gs.sync_answers && typeof gs.sync_answers === 'object') {
    const myRemote = gs.sync_answers[uid];
    const pRemote = partnerUid ? gs.sync_answers[partnerUid] : Object.entries(gs.sync_answers).find(([k]) => k !== uid)?.[1];
    syncMyAns = typeof myRemote === 'string' ? myRemote : '';
    syncPartnerAns = typeof pRemote === 'string' ? pRemote : '';
  }
  if (typeof gs.sync_result_html === 'string') {
    syncResultHtml = gs.sync_result_html;
  }
  if (typeof gs.sync_revealed === 'boolean') {
    syncRevealed = gs.sync_revealed;
  }
  if (typeof gs.sync_score === 'number') {
    syncScore = gs.sync_score;
  }

  // ⏱️ 10.00秒ピタリ止め
  const remoteRoundId = Number(gs.timer_round_id) || 0;
  if (remoteRoundId > 0 && remoteRoundId !== lastTimerRoundId) {
    lastTimerRoundId = remoteRoundId;
    if (!isFirstLoad && fromPartner) {
      startTimerChallengeLocal(false);
      showToast('⏱️ 相手が10秒チャレンジをスタートしました！');
    }
  }
  if (gs.timer_stops && typeof gs.timer_stops === 'object') {
    const myStop = gs.timer_stops[uid];
    const pStop = partnerUid ? gs.timer_stops[partnerUid] : Object.entries(gs.timer_stops).find(([k]) => k !== uid)?.[1];
    if (typeof myStop === 'number') timerMyTime = myStop;
    if (typeof pStop === 'number') timerPartnerTime = pStop;
    if (Object.keys(gs.timer_stops).length === 0 && fromPartner) {
      timerMyTime = null;
      timerPartnerTime = null;
    }
  }

  // 🎈 風船チキンレース
  if (gs.balloon && typeof gs.balloon === 'object') {
    balloonCount = Number(gs.balloon.count) || 0;
    balloonLimit = Number(gs.balloon.limit) || 22;
    balloonTurnUid = gs.balloon.turnUid || uid;
    balloonBoom = !!gs.balloon.boom;
    balloonLoserUid = gs.balloon.loserUid || '';
  }

  // ⭕ 消えるマルバツ
  if (gs.ttt && typeof gs.ttt === 'object') {
    tttMoves = Array.isArray(gs.ttt.moves) ? gs.ttt.moves : [];
    tttTurnUid = gs.ttt.turnUid || uid;
    tttWinnerUid = gs.ttt.winnerUid || '';
  }

  // 💣 爆弾
  if (gs.bomb && Array.isArray(gs.bomb.tiles)) {
    bombTiles = gs.bomb.tiles;
    if (q('#bombMsg')) {
      if (gs.bomb.boom) {
        q('#bombMsg').innerHTML = gs.bomb.actorUid === uid
          ? '💥 <b style="color:#C43E57;">ドカン！あなたの負け！</b>'
          : `💥 <b style="color:#1F6E50;">${esc(partnerName)}が爆発！あなたの勝ち！🎉</b>`;
      } else if (gs.bomb.actorUid) {
        q('#bombMsg').textContent = gs.bomb.actorUid === uid ? 'セーフ！相手の番です' : `${partnerName}はセーフ！あなたの番です`;
      } else {
        q('#bombMsg').textContent = '交互にタップ！ハズレ(💣)で負け';
      }
    }
  }

  // 🤖 AIクイズ
  const remoteQuizId = Number(gs.quiz_id) || 0;
  if (remoteQuizId > 0 && gs.quiz) {
    const isNewQuiz = remoteQuizId !== lastQuizId;
    lastQuizId = remoteQuizId;
    currentQuiz = gs.quiz;
    const picks = gs.quiz_picks || {};
    const myPick = picks[uid];
    const pPick = partnerUid ? picks[partnerUid] : Object.entries(picks).find(([k]) => k !== uid)?.[1];
    quizPickP1 = typeof myPick === 'number' ? myPick : null;
    quizPickP2 = typeof pPick === 'number' ? pPick : null;
    if (isNewQuiz) {
      quizRevealed = false;
    }
    if (quizPickP1 !== null && quizPickP2 !== null && !quizRevealed) {
      if (currentTab === 'minigame') {
        renderQuizArea(myName, partnerName, true);
      }
    }
  }

  // 画面更新（入力フォーカス中はカーソル飛びを避ける）
  const activeId = document.activeElement?.id || '';
  const typingInGame = ['syncMyAnsInput', 'syncPartnerLocalInput', 'syncTopicInput', 'quizThemeInput'].includes(activeId);
  if (currentTab === 'minigame' && !typingInGame) {
    renderMiniGameTabs();
  }

  // 💞 両者の回答が揃った瞬間、自動でAI採点（重複実行防止つき）
  if (miniGameMode === 'sync' && syncMyAns && syncPartnerAns && !syncRevealed && !syncJudging && !isFirstLoad) {
    evaluateSyncGame(myName, partnerName, true);
  }

  if (isFromPoll && !isFirstLoad && fromPartner && !isSharedUpdateOnly && currentTab !== 'minigame') {
    showToast(`🎮 ${partnerName}がミニゲームを操作しました（☰メニュー→ミニゲーム）`);
  }
}

// DBベースの超安定リアルタイム通信（HTTPS RPCのみ使用・WebSocket切断バグゼロ）
async function pollLiveState(online = true) {
  if (!pair || !uid || isLivePolling) return;
  isLivePolling = true;
  try {
    const { data, error } = await supabase.rpc('ping_pair_live', {
      input_pair_id: pair,
      input_online: online
    });
    if (error) {
      liveDbAvailable = false;
      liveMissingLogged = true;
      updateOnlineBadges();
      return;
    }
    liveDbAvailable = true;
    liveMissingLogged = false;
    if (online) applyLivePayload(data, true);
  } catch {
  } finally {
    isLivePolling = false;
  }
}

async function pushGamePatch(patch: any, mapKey?: string, mapVal?: any, force = false): Promise<{ ok: boolean; error?: string }> {
  if (!pair || !uid || (!liveDbAvailable && !force)) return { ok: false, error: 'クラウド同期が未接続です' };
  try {
    const { data, error } = await supabase.rpc('update_pair_game', {
      input_pair_id: pair,
      input_patch: { ...patch, updated_by: uid, updated_at: Date.now() },
      input_map_key: mapKey ?? null,
      input_map_val: mapVal !== undefined ? mapVal : null
    });
    if (error) return { ok: false, error: error.message };
    liveDbAvailable = true;
    liveMissingLogged = false;
    if (data) applyLivePayload(data, false);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || '通信エラーが発生しました' };
  }
}

function scheduleLivePolling() {
  if (livePollTimer) {
    clearInterval(livePollTimer);
    livePollTimer = null;
  }
  const intervalMs = liveMissingLogged ? 30000 : (currentTab === 'minigame' ? 800 : (currentTab === 'shop' ? 1500 : 4000));
  livePollTimer = setInterval(() => {
    if (pair && uid && document.visibilityState === 'visible') {
      pollLiveState(true);
    }
  }, intervalMs);
}

// 通信・セッション状態の事前検証（オフライン・有効期限切れを正確に検知）
let isSavingExpense = false;
let isApprovingPending = false;
async function ensureActiveSession(): Promise<{ ok: boolean; expired?: boolean; offline?: boolean; error?: string; userId?: string }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, offline: true, error: 'オフラインのためサーバーに接続できません' };
  }
  try {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) return { ok: false, error: error.message };
    if (!session) {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.error || !refreshed.data?.session) {
        return { ok: false, expired: true, error: 'ログインの有効期限が切れました。再ログインしてください' };
      }
      return { ok: true, userId: refreshed.data.session.user.id };
    }
    const expMs = (session.expires_at || 0) * 1000;
    if (expMs > 0 && expMs < Date.now() + 60_000) {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.error || !refreshed.data?.session) {
        return { ok: false, expired: true, error: 'ログインの有効期限が切れました。再ログインしてください' };
      }
      return { ok: true, userId: refreshed.data.session.user.id };
    }
    return { ok: true, userId: session.user.id };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'サーバーに接続できませんでした' };
  }
}

// 手動更新ボタン処理
async function manualSync() {
  if (isManualSyncing) return;
  if (!pair) {
    await boot();
    return;
  }
  isManualSyncing = true;
  const btns = document.querySelectorAll('.manual-sync-btn');
  btns.forEach((b: any) => {
    b.classList.add('syncing');
    b.disabled = true;
  });

  try {
    const res = await load();
    if (!res.ok) {
      if (res.expired) {
        showToast('⚠️ ログインの有効期限が切れました。再ログインしてください', true);
        authView('ログインの有効期限が切れました。もう一度ログインしてください。');
      } else {
        showToast(`⚠️ 更新できませんでした（${res.error || '通信エラー'}）`, true);
      }
      return;
    }
    await processAutoSubs();
    await pollLiveState(true);
    render(false);
    showToast('✅ 最新データに更新しました');
  } catch (err: any) {
    showToast(`⚠️ 更新に失敗しました（${err?.message || '通信エラー'}）`, true);
  } finally {
    isManualSyncing = false;
    document.querySelectorAll('.manual-sync-btn').forEach((b: any) => {
      b.classList.remove('syncing');
      b.disabled = false;
    });
  }
}

let pendingSyncRender = false;
let hasBooted = false;
let isBooting = false;

// バックグラウンド同期機能（追加・編集・削除・名前変更を自動検知）
async function backgroundSync(forceCheck = false) {
  if (!pair || !hasBooted || (!forceCheck && document.visibilityState !== 'visible') || isManualSyncing || isSavingExpense) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  
  await processAutoSubs();

  const oldSig = getDataSignature();
  const res = await load();
  if (!res.ok) return;
  const newSig = getDataSignature();
  
  const activeTags = ['INPUT', 'TEXTAREA', 'SELECT'];
  const isTyping = activeTags.includes(document.activeElement?.tagName || '');
  const canRender = !isTyping && !isUiBusy();

  if (oldSig !== newSig) {
    if (canRender) {
      render(false);
      pendingSyncRender = false;
    } else {
      pendingSyncRender = true;
    }
    showToast('パートナーの更新を反映しました');
  } else if (pendingSyncRender && canRender) {
    render(false);
    pendingSyncRender = false;
  }
}

setInterval(() => backgroundSync(false), 5000);
document.addEventListener('visibilitychange', async () => {
  if (!pair) return;
  if (document.visibilityState === 'visible') {
    if (!hasBooted) {
      await boot();
      return;
    }
    pollLiveState(true);
    scheduleLivePolling();
    await backgroundSync(true);
  } else {
    pollLiveState(false);
  }
});
window.addEventListener('pagehide', () => {
  if (pair && liveDbAvailable) pollLiveState(false);
});

// 爆速起動コア
const initCache = () => {
  const cached = localStorage.getItem('pp_cache');
  if (cached) {
    try {
      const x = JSON.parse(cached);
      if (x.uid) {
        uid = x.uid; pair = x.pair; members = x.members || []; 
        expenses = x.expenses || []; settlements = x.settlements || []; balances = x.balances || [];
        render(true); 
      }
    } catch {}
  }
};
initCache();

async function boot() {
  if (isBooting) return;
  isBooting = true;
  try {
    const sess = await ensureActiveSession();
    if (!sess.ok) {
      if (sess.expired) {
        hasBooted = false;
        return authView();
      }
      if (pair && uid) {
        showToast(`⚠️ ${sess.error || 'サーバーに接続できません'}`, true);
        return;
      }
      return fail(sess.error || 'サーバーに接続できませんでした。通信環境を確認して再読み込みしてください。');
    }
    uid = sess.userId!;

    const { data, error } = await supabase.from('pair_members').select('pair_id').eq('user_id', uid).maybeSingle();
    if (error) {
      if (pair && uid) {
        showToast(`⚠️ 接続エラー: ${error.message}`, true);
        return;
      }
      return fail(error.message);
    }
    if (!data) return pairView();
    
    pair = data.pair_id;
    hasBooted = true;
    const loadRes = await load();
    if (!loadRes.ok) {
      if (loadRes.expired) return authView('ログインの有効期限が切れました。もう一度ログインしてください。');
      showToast(`⚠️ 最新データの取得に失敗しました（${loadRes.error || '通信エラー'}）`, true);
      return;
    }
    await processAutoSubs();
    render(false);
    await pollLiveState(true);
    scheduleLivePolling();
  } catch (err: any) {
    const msg = err?.message || '通信エラーが発生しました';
    if (pair && uid) {
      showToast(`⚠️ ${msg}`, true);
    } else {
      fail(msg);
    }
  } finally {
    isBooting = false;
  }
}

function authView(msg = '') {
  app.innerHTML = `
    <main class="app" style="padding-top: 48px !important;">
      <div style="text-align: center; margin-bottom: 28px;">
        <div class="brand-logo-icon" style="width: 56px; height: 56px; border-radius: 18px; margin: 0 auto 12px; font-size: 26px;">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
        </div>
        <div class="brand" style="font-size: 24px;">PairPocket</div>
        <div class="muted" style="margin-top: 4px;">ふたりの暮らしと家計をスマートに共有</div>
      </div>
      ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
      <div class="card" style="padding: 24px;">
        <h2 style="font-size: 18px; margin-bottom: 16px;">アカウントへログイン</h2>
        <label class="muted">メールアドレス</label>
        <input id="email" class="field" type="email" placeholder="name@example.com">
        <label class="muted">パスワード</label>
        <input id="pw" class="field" type="password" placeholder="••••••••">
        <div class="grid" style="margin-top: 8px;">
          <button id="up" class="ghost">新規登録</button>
          <button id="in" class="primary">ログイン</button>
        </div>
      </div>
    </main>
  `;
  q('#up').onclick = () => login(true);
  q('#in').onclick = () => login(false);
}

async function login(up: boolean) {
  const email = val('#email'), password = val('#pw');
  const r = up ? await supabase.auth.signUp({ email, password }) : await supabase.auth.signInWithPassword({ email, password });
  if (r.error) return authView(r.error.message);
  boot();
}

function pairView(msg = '') {
  app.innerHTML = `
    <main class="app" style="padding-top: 40px !important;">
      <div style="text-align: center; margin-bottom: 24px;">
        <div class="brand" style="font-size: 22px;">PairPocket</div>
        <div class="muted" style="margin-top: 4px;">ペアリング設定</div>
      </div>
      ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
      <div class="card">
        <h2>新しくふたりの部屋を作る</h2>
        <label class="muted">ルーム名</label>
        <input id="pn" class="field" value="ふたりの家計">
        <button id="make" class="primary full">部屋を作成する</button>
      </div>
      <div class="card">
        <h2>招待コードで参加する</h2>
        <label class="muted">パートナーから共有されたコード</label>
        <input id="code" class="field" placeholder="招待コードを入力">
        <button id="join" class="dark full">部屋に参加する</button>
      </div>
      <button id="out" class="ghost full" style="margin-top: 12px;">ログアウト</button>
    </main>
  `;
  q('#out').onclick = logout;
  q('#make').onclick = async () => {
    const { error } = await supabase.rpc('create_pair', { pair_name: val('#pn') });
    error ? pairView(error.message) : boot();
  };
  q('#join').onclick = async () => {
    const { error } = await supabase.rpc('join_pair', { input_invite_code: val('#code') });
    error ? pairView(error.message) : boot();
  };
}

async function load(): Promise<{ ok: boolean; expired?: boolean; error?: string }> {
  const sess = await ensureActiveSession();
  if (!sess.ok) return { ok: false, expired: sess.expired, error: sess.error };
  try {
    const [m, e, b, s] = await Promise.all([
      supabase.from('pair_members').select('user_id,role,profiles(display_name)').eq('pair_id', pair),
      supabase.from('expenses').select('*').eq('pair_id', pair), 
      supabase.from('pair_balances').select('*').eq('pair_id', pair),
      supabase.from('settlements').select('*').eq('pair_id', pair)
    ]);
    const er = m.error || e.error || b.error || s.error;
    if (er) return { ok: false, error: er.message };
    members = m.data || []; expenses = e.data || []; balances = b.data || []; settlements = s.data || [];
    localStorage.setItem('pp_cache', JSON.stringify({ uid, pair, members, expenses, balances, settlements }));
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || '通信エラーが発生しました' };
  }
}

function setTab(tab: string) {
  currentTab = tab;
  ['entry', 'home', 'history', 'settings', 'utilities', 'schedule', 'minigame', 'recipe', 'tickets', 'shop', 'vault', 'trips'].forEach(x => {
    const el = q('#sec-' + x);
    if (el) el.style.display = (x === tab) ? 'block' : 'none';
  });
  q('#menuDrawer')?.classList.add('hide');
  document.querySelectorAll('.tabs button').forEach((b: any) => {
    if (['entry', 'home', 'history', 'settings'].includes(b.dataset.tab)) {
      if (b.dataset.tab === tab) {
        b.classList.add('active-tab');
      } else {
        b.classList.remove('active-tab');
      }
    }
  });
  if (pair && uid) {
    scheduleLivePolling();
    if (['minigame', 'shop', 'vault', 'trips', 'schedule', 'utilities', 'tickets'].includes(tab)) pollLiveState(true);
  }
}

async function render(isInitial = false) {
  const currentAmt = val('#amount');
  const currentTitle = val('#title');
  const currentCat = val('#cat');
  const currentPayer = val('#payer') || uid;

  let pairName = 'ふたりの家計'; let inviteCode = '';
  if (!isInitial) {
    const { data: p } = await supabase.from('pairs').select('name,invite_code').eq('id', pair).single();
    if (p) { pairName = p.name; inviteCode = p.invite_code; }
  }

  const name = (id: string) => members.find(x => x.user_id === id)?.profiles?.display_name || balances.find(x => x.user_id === id)?.display_name || 'メンバー';
  
  let bals: Record<string, number> = {};
  members.forEach(m => bals[m.user_id] = 0);

  expenses.forEach(e => {
    if (typeof e.title === 'string' && e.title.startsWith('[削除済]')) return;
    const pId = e.payer_id;
    const oId = members.find(m => m.user_id !== pId)?.user_id;
    if (pId && bals[pId] !== undefined) bals[pId] += Number(e.amount);
    if (oId && bals[oId] !== undefined) bals[oId] -= Number(e.amount);
  });

  settlements.forEach(s => {
    const fId = s.from_user_id; const tId = s.to_user_id;
    if (fId && bals[fId] !== undefined) bals[fId] += Number(s.amount);
    if (tId && bals[tId] !== undefined) bals[tId] -= Number(s.amount);
  });

  let amount = 0; let receiver = members[0]?.user_id; let sender = members[1]?.user_id;
  if (members.length === 2) {
    const u1 = members[0].user_id; const u2 = members[1].user_id;
    if (bals[u1] > 0) { receiver = u1; sender = u2; amount = bals[u1]; } 
    else { receiver = u2; sender = u1; amount = Math.abs(bals[u2] || 0); }
  }

  const stateObj = { amount, sender, receiver };

  const months = Array.from(new Set([
    ...expenses.map(e => (e.expense_date || '').slice(0, 7)),
    ...settlements.map(s => new Date(s.settled_at).toISOString().slice(0, 7))
  ])).filter(Boolean).sort().reverse();

  const filteredExpenses = expenses.filter(e => currentMonth === 'all' || e.expense_date?.startsWith(currentMonth));
  const filteredSettlements = settlements.filter(s => currentMonth === 'all' || new Date(s.settled_at).toISOString().startsWith(currentMonth));
  const myName = members.find(m => m.user_id === uid)?.profiles?.display_name || '自分';
  const partnerMember = members.find(m => m.user_id !== uid);
  const partnerName = partnerMember?.profiles?.display_name || '相手';
  
  const subs = getSharedList('subs');
  const utils = getSharedList('utils');
  const tickets = getSharedList('tickets');
  const schedules = getSharedList('sched').map((s:any) => ({
    ...s, startDate: s.startDate || s.date, endDate: s.endDate || s.date,
    startTime: s.startTime || '', endTime: s.endTime || '', recurrence: s.recurrence || 'none'
  }));
  const shopItems = getSharedList('shop');
  const uncheckedShop = shopItems.filter((i: any) => !i.done);
  const checkedShop = shopItems.filter((i: any) => i.done);
  const orderedShopItems = [...uncheckedShop, ...checkedShop];

  const vaultItems = getSharedList('vault');
  const vaultCats = ['すべて', 'Wi-Fi・通信', 'ゴミ出し', '契約・賃貸', '家電・保証', 'カギ・暗証番号', 'その他'];
  const filteredVaultItems = vaultFilter === 'すべて'
    ? vaultItems
    : vaultItems.filter((v: any) => v.category === vaultFilter);

  const trips = getSharedList('trips');
  if (!activeTripId || !trips.some((t: any) => t.id === activeTripId)) {
    activeTripId = trips[0]?.id || '';
  }
  const activeTrip = trips.find((t: any) => t.id === activeTripId) || null;

  const pendingExpenses = getSharedList('pending_exp')
    .slice()
    .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
  const incomingPending = pendingExpenses.filter((r: any) => r.requested_by !== uid);
  const filteredPending = pendingExpenses.filter((r: any) => currentMonth === 'all' || (r.expense_date || '').startsWith(currentMonth));

  const utilsMap: Record<string, {water: number, energy: number}> = {};
  utils.forEach((u: any) => {
    if (!utilsMap[u.month]) utilsMap[u.month] = { water: 0, energy: 0 };
    if (u.type === 'water') utilsMap[u.month].water += Number(u.amount);
    if (u.type === 'energy') utilsMap[u.month].energy += Number(u.amount);
  });
  const sortedUtilMonths = Object.keys(utilsMap).sort();
  let maxUtilAmt = 1;
  sortedUtilMonths.forEach(m => {
    if (utilsMap[m].water > maxUtilAmt) maxUtilAmt = utilsMap[m].water;
    if (utilsMap[m].energy > maxUtilAmt) maxUtilAmt = utilsMap[m].energy;
  });

  let graphHtml = '';
  if (sortedUtilMonths.length === 0) {
    graphHtml = '<p class="muted" style="width:100%; text-align:center; padding: 20px 0;">データがありません</p>';
  } else if (utilViewMode === 'trend') {
    const width = 320; const height = 130; const padX = 30; const padY = 20;
    const usableW = width - padX * 2; const usableH = height - padY * 2;
    const step = sortedUtilMonths.length > 1 ? usableW / (sortedUtilMonths.length - 1) : usableW / 2;
    
    const waterPts = sortedUtilMonths.map((m, i) => `${sortedUtilMonths.length > 1 ? padX + i * step : padX + step},${height - padY - (utilsMap[m].water / maxUtilAmt) * usableH}`);
    const energyPts = sortedUtilMonths.map((m, i) => `${sortedUtilMonths.length > 1 ? padX + i * step : padX + step},${height - padY - (utilsMap[m].energy / maxUtilAmt) * usableH}`);

    const circlesHtml = sortedUtilMonths.map((m, i) => {
      const x = sortedUtilMonths.length > 1 ? padX + i * step : padX + step;
      const yw = height - padY - (utilsMap[m].water / maxUtilAmt) * usableH;
      const ye = height - padY - (utilsMap[m].energy / maxUtilAmt) * usableH;
      return `
        <circle cx="${x}" cy="${yw}" r="5" fill="#7ab8e6" stroke="#fff" stroke-width="2" />
        <circle cx="${x}" cy="${ye}" r="5" fill="#ffaa77" stroke="#fff" stroke-width="2" />
        <text x="${x}" y="${height - 2}" font-size="11" fill="#9b8d93" text-anchor="middle" font-weight="bold">${m.split('-')[1]}月</text>
      `;
    }).join('');

    graphHtml = `<div style="width: 100%; overflow-x: auto; padding-top: 5px;"><svg viewBox="0 0 ${width} ${height}" style="width: 100%; height: ${height}px; min-width: ${width}px; overflow: visible;"><polyline points="${waterPts.join(' ')}" fill="none" stroke="#7ab8e6" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" /><polyline points="${energyPts.join(' ')}" fill="none" stroke="#ffaa77" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />${circlesHtml}</svg></div>`;
  } else {
    let totalWater = 0; let totalEnergy = 0;
    sortedUtilMonths.forEach(m => { totalWater += utilsMap[m].water; totalEnergy += utilsMap[m].energy; });
    const avgWater = Math.round(totalWater / sortedUtilMonths.length);
    const avgEnergy = Math.round(totalEnergy / sortedUtilMonths.length);
    graphHtml = `<div style="padding: 15px 0; text-align: center;"><div class="muted" style="margin-bottom: 5px;">全期間の月平均</div><div style="font-size: 32px; font-weight: 850; color: #e7617d; margin-bottom: 20px;">${yen(avgWater + avgEnergy)}<span style="font-size:14px; font-weight:bold; color:#9b8d93;"> /月</span></div><div style="display: flex; justify-content: center; gap: 40px; margin-top: 15px;"><div><div style="color: #7ab8e6; font-size: 13px; font-weight: bold; margin-bottom: 4px;">水道代 平均</div><div style="font-size: 18px; font-weight: 800;">${yen(avgWater)}</div></div><div><div style="color: #ffaa77; font-size: 13px; font-weight: bold; margin-bottom: 4px;">光熱費 平均</div><div style="font-size: 18px; font-weight: 800;">${yen(avgEnergy)}</div></div></div></div>`;
  }

  const getCatIcon = (cat?: string) => {
    const map: Record<string, string> = {
      '食費': '🛒', '外食': '🍽️', '生活': '🧻', '家賃': '🏠',
      '光熱費': '💡', '交通': '🚃', '娯楽': '🎡', '旅行': '✈️', 'その他': '🛍️'
    };
    return map[cat || ''] || '💳';
  };

  const timeline: any[] = [];
  filteredExpenses.forEach(e => timeline.push({ type: 'expense', raw: e.created_at || (e.expense_date + 'T00:00:00Z'), data: e }));
  filteredSettlements.forEach(s => timeline.push({ type: 'settlement', raw: s.settled_at, data: s }));

  timeline.sort((a, b) => {
    const tA = new Date(a.raw).getTime(); const tB = new Date(b.raw).getTime();
    if (!isNaN(tA) && !isNaN(tB)) return tB - tA; return 0; 
  });

  const fmtSettleDate = (raw: string, includeYear = true) => {
    if (!raw) return '';
    const d = new Date(raw);
    if (isNaN(d.getTime())) return raw;
    const wdays = ['日', '月', '火', '水', '木', '金', '土'];
    const y = d.getFullYear();
    const mo = d.getMonth() + 1;
    const da = d.getDate();
    const wd = wdays[d.getDay()];
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return includeYear ? `${y}/${mo}/${da}(${wd}) ${hh}:${mm}` : `${mo}/${da}(${wd}) ${hh}:${mm}`;
  };

  const fmtRelativeDays = (raw: string) => {
    if (!raw) return '';
    const d = new Date(raw);
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((startOfToday - startOfTarget) / 86400000);
    if (diffDays <= 0) return '今日';
    if (diffDays === 1) return '昨日';
    return `${diffDays}日前`;
  };

  const sortedAllSettlements = settlements
    .slice()
    .sort((a, b) => new Date(b.settled_at).getTime() - new Date(a.settled_at).getTime());
  const latestSettlement = sortedAllSettlements[0] || null;
  const sortedFilteredSettlements = filteredSettlements
    .slice()
    .sort((a, b) => new Date(b.settled_at).getTime() - new Date(a.settled_at).getTime());
  const expensesSinceLastSettle = latestSettlement
    ? expenses.filter(e => {
        if (typeof e.title === 'string' && e.title.startsWith('[削除済]')) return false;
        const t = new Date(e.created_at || (e.expense_date + 'T00:00:00Z')).getTime();
        return !isNaN(t) && t > new Date(latestSettlement.settled_at).getTime();
      }).length
    : expenses.filter(e => !(typeof e.title === 'string' && e.title.startsWith('[削除済]'))).length;

  let timelineHtml = '';

  // 📩 承認待ちの支出申請をタイムライン最上部に表示（クリックでOK・追加）
  filteredPending.forEach((req: any) => {
    const isIncoming = req.requested_by !== uid;
    const tStr = fmtTime(req.created_at || (req.expense_date + 'T00:00:00Z'), req.memo, req.expense_date);
    const hasReceipt = !!parseReceiptMemo(req.memo);
    const hasSmart = !!parseSmartMemo(req.memo);
    const detailBadge = hasReceipt
      ? `<button type="button" class="view-pending-detail" data-id="${req.id}" style="background:#FCEEF1; border:1px solid #F3DCE2; color:#C9465E; padding:4px 9px; border-radius:9px; font-weight:800; font-size:13.5px; cursor:pointer; display:inline-flex; align-items:center; gap:3px; font-variant-numeric:tabular-nums;">🧾 ${yen(req.amount)} <span style="font-size:10px;">▾</span></button>`
      : (hasSmart
          ? `<button type="button" class="view-pending-detail" data-id="${req.id}" style="background:#FCEEF1; border:1px solid #F3DCE2; color:#C9465E; padding:4px 9px; border-radius:9px; font-weight:800; font-size:13.5px; cursor:pointer; display:inline-flex; align-items:center; gap:3px; font-variant-numeric:tabular-nums;">🎙️ ${yen(req.amount)} <span style="font-size:10px;">▾</span></button>`
          : `<b style="font-size:16px; color:#211C1F; font-variant-numeric:tabular-nums;">${yen(req.amount)}</b>`);

    if (isIncoming) {
      timelineHtml += `
        <div class="pending-card-tap" data-id="${req.id}" style="background:#FFF8FA; border:1.5px solid #F1C9D4; border-radius:14px; padding:12px; margin-bottom:10px; cursor:pointer;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:8px;">
            <span style="font-size:10.5px; font-weight:800; padding:2px 8px; border-radius:999px; background:#E2556F; color:#fff;">📩 ${esc(name(req.requested_by))}からの申請</span>
            <span style="font-size:10.5px; font-weight:700; color:#C43E57;">タップでOKして追加</span>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div class="expense-left" style="flex:1; min-width:0;">
              <div class="cat-avatar" style="background:#FCEEF1; border-color:#F1D9E0;">${getCatIcon(req.category)}</div>
              <div style="min-width:0; flex:1;">
                <b class="break-text" style="font-size:14px; color:#211C1F;">${esc(req.title)}</b>
                <div class="muted break-text" style="margin-top:2px; font-size:11px;">
                  <span style="font-weight:600; color:#6E6369;">${esc(name(req.payer_id))}</span> · ${tStr}
                  ${req.category ? `<span style="background:#fff; border:1px solid #F1D9E0; padding:1px 6px; border-radius:6px; font-size:10px; margin-left:4px;">${esc(req.category)}</span>` : ''}
                </div>
              </div>
            </div>
            <div style="text-align:right; flex-shrink:0;">
              ${detailBadge}
            </div>
          </div>
          <div style="display:flex; gap:8px; margin-top:10px;">
            <button type="button" class="approve-pending-exp primary" data-id="${req.id}" style="flex:1; padding:9px 10px; font-size:12.5px; border-radius:10px; font-weight:800;">✓ OKして追加</button>
            <button type="button" class="reject-pending-exp ghost" data-id="${req.id}" style="padding:9px 12px; font-size:12px; border-radius:10px; background:#fff; color:#C43E57; border-color:#F1D9E0;">却下</button>
          </div>
        </div>
      `;
    } else {
      timelineHtml += `
        <div style="background:#FFFBF2; border:1.5px dashed #E8CFA0; border-radius:14px; padding:11px 12px; margin-bottom:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:7px;">
            <span style="font-size:10.5px; font-weight:800; padding:2px 8px; border-radius:999px; background:#FEF1D6; color:#9C6514;">⏳ ${esc(partnerName)}の確認待ち</span>
            <button type="button" class="cancel-pending-exp ghost" data-id="${req.id}" style="padding:2px 9px; font-size:11px; border-radius:7px; background:#fff; color:#9C6514; border-color:#E8CFA0;">取り消す</button>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div class="expense-left" style="flex:1; min-width:0;">
              <div class="cat-avatar" style="background:#FEF6E4; border-color:#F1DFBA;">${getCatIcon(req.category)}</div>
              <div style="min-width:0; flex:1;">
                <b class="break-text" style="font-size:14px; color:#211C1F;">${esc(req.title)}</b>
                <div class="muted break-text" style="margin-top:2px; font-size:11px;">
                  <span style="font-weight:600; color:#6E6369;">${esc(name(req.payer_id))}</span> · ${tStr}
                  ${req.category ? `<span style="background:#fff; border:1px solid #EFE9EC; padding:1px 6px; border-radius:6px; font-size:10px; margin-left:4px;">${esc(req.category)}</span>` : ''}
                </div>
              </div>
            </div>
            <div style="text-align:right; flex-shrink:0;">
              ${detailBadge}
            </div>
          </div>
        </div>
      `;
    }
  });

  timeline.forEach(item => {
    if (item.type === 'settlement') {
      const s = item.data;
      const tStr = fmtSettleDate(item.raw, false);
      const rel = fmtRelativeDays(item.raw);
      timelineHtml += `<div style="border-top: 1.5px dashed #E55B73; margin: 28px 0 20px; position: relative;">
        <span style="position: absolute; top: -12px; left: 50%; transform: translateX(-50%); background: #FCEEF1; padding: 3px 12px; color: #C9465E; font-size: 11px; font-weight: 800; white-space: nowrap; border-radius: 999px; border: 1px solid #F3DCE2; max-width: 96%; overflow: hidden; text-overflow: ellipsis;">
          ✓ 精算 ${yen(s.amount)} · ${tStr}${rel ? ` (${rel})` : ''}
        </span>
      </div>`;
    } else {
      const e = item.data;
      const tStr = fmtTime(item.raw, e.memo, e.expense_date);
      const isDel = typeof e.title === 'string' && e.title.startsWith('[削除済]');
      if (isDel && hideDeletedInTimeline) return;
      const receiptItems = parseReceiptMemo(e.memo);
      const smartDetail = parseSmartMemo(e.memo);
      
      let editInfoHtml = '';
      if (!isDel && e.updated_at && e.created_at && new Date(e.updated_at).getTime() - new Date(e.created_at).getTime() > 1000) {
        const updatedDate = new Date(e.updated_at);
        const updStr = `${updatedDate.getFullYear()}/${String(updatedDate.getMonth() + 1).padStart(2, '0')}/${String(updatedDate.getDate()).padStart(2, '0')}`;
        editInfoHtml = `<div style="font-size: 10px; color: #9A8E94; margin-top: 2px;">✏️ 編集済 (${updStr})</div>`;
      }

      let displayTitle = e.title; let delName = '';
      if (isDel) {
        const parts = e.title.replace('[削除済] ', '').split('::');
        delName = name(parts[0]); displayTitle = parts.slice(1).join('::');
      }

      let amountDisplayHtml = '';
      if (isDel) {
        amountDisplayHtml = `<del style="color:#9A8E94;"><b style="font-size:15px;">${yen(e.amount)}</b></del>`;
      } else if (receiptItems) {
        amountDisplayHtml = `<button class="view-receipt-detail" data-id="${e.id}" title="タップしてレシート内訳を表示" style="background:#FCEEF1; border:1px solid #F3DCE2; color:#C9465E; padding:5px 10px; border-radius:10px; font-weight:800; font-size:14px; cursor:pointer; display:inline-flex; align-items:center; gap:4px; font-variant-numeric:tabular-nums;">🧾 ${yen(e.amount)} <span style="font-size:10px;">▾</span></button>`;
      } else if (smartDetail) {
        const icon = smartDetail.type === 'voice' ? '🎙️' : '🪄';
        const btnBg = smartDetail.type === 'voice' ? '#FCEEF1' : '#EEF2FF';
        const btnBorder = smartDetail.type === 'voice' ? '#F3DCE2' : '#D8E2FF';
        const btnCol = smartDetail.type === 'voice' ? '#C9465E' : '#3B5BDB';
        amountDisplayHtml = `<button class="view-smart-detail" data-id="${e.id}" title="タップして入力データ・計算詳細を表示" style="background:${btnBg}; border:1px solid ${btnBorder}; color:${btnCol}; padding:5px 10px; border-radius:10px; font-weight:800; font-size:14px; cursor:pointer; display:inline-flex; align-items:center; gap:4px; font-variant-numeric:tabular-nums;">${icon} ${yen(e.amount)} <span style="font-size:10px;">▾</span></button>`;
      } else {
        amountDisplayHtml = `<b style="font-size:16px; color:#231E21; font-variant-numeric:tabular-nums;">${yen(e.amount)}</b>`;
      }

      timelineHtml += `<div class="expense ${isDel ? 'deleted-log' : ''}">
        <div class="expense-left">
          <div class="cat-avatar">${getCatIcon(e.category)}</div>
          <div style="min-width: 0; flex: 1;">
            ${isDel ? `<del style="color:#9A8E94;"><b class="break-text" style="font-size:14px;">${esc(displayTitle)}</b></del>` : `<b class="break-text" style="font-size:14px; color:#231E21;">${esc(displayTitle)}</b>`}
            <div class="muted break-text" style="margin-top: 2px; font-size: 11px;">
              ${isDel ? `<span class="deleted-badge">削除: ${esc(delName)}</span>` : ''}
              <span style="font-weight:600; color:#6E6369;">${esc(name(e.payer_id))}</span> · ${tStr}
              ${e.category ? `<span style="background:#F7F4F6; border:1px solid #EFE9EC; padding:1px 6px; border-radius:6px; font-size:10px; margin-left:4px;">${esc(e.category)}</span>` : ''}
            </div>
            ${editInfoHtml}
          </div>
        </div>
        <div class="expense-right">
          ${amountDisplayHtml}
          <div style="margin-top: 6px; display: flex; gap: 5px; justify-content: flex-end;">
            ${!isDel ? `
              <button class="edit ghost" data-id="${e.id}" style="padding: 3px 9px; font-size: 11px; color: #4A6FA5; border-radius: 7px;">編集</button>
              <button class="del ghost" data-id="${e.id}" style="padding: 3px 9px; font-size: 11px; color: #C9465E; border-radius: 7px;">削除</button>
            ` : `<button class="restore ghost" data-id="${e.id}" style="padding: 3px 9px; font-size: 11px; color: #6E5687; border-radius: 7px;">戻す</button>`}
          </div>
        </div>
      </div>`;
    }
  });

  if (timeline.length === 0 && filteredPending.length === 0) timelineHtml = '<p class="muted" style="text-align: center; padding: 28px 0;">まだ履歴がありません</p>';

  const validFilteredExps = filteredExpenses.filter(e => !(typeof e.title === 'string' && e.title.startsWith('[削除済]')));
  const filteredTotalAmount = validFilteredExps.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const myPaidTotal = expenses.filter(e => !(typeof e.title === 'string' && e.title.startsWith('[削除済]')) && e.payer_id === uid).reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const partnerPaidTotal = expenses.filter(e => !(typeof e.title === 'string' && e.title.startsWith('[削除済]')) && e.payer_id !== uid).reduce((s, e) => s + (Number(e.amount) || 0), 0);

  // ② ビジュアル家計ダッシュボード（ドーナツグラフ＋直近6ヶ月推移＋負担比率）
  const catColors: Record<string, string> = {
    '食費': '#E2556F', '外食': '#F08C4B', '生活': '#2EB886', '家賃': '#4A8FE7',
    '光熱費': '#FAB005', '交通': '#5C7CFA', '娯楽': '#9775FA', '旅行': '#20C997', 'その他': '#988D93'
  };
  const catStatsMap: Record<string, { sum: number; count: number }> = {};
  validFilteredExps.forEach(e => {
    const c = (e.category && catColors[e.category]) ? e.category : 'その他';
    if (!catStatsMap[c]) catStatsMap[c] = { sum: 0, count: 0 };
    catStatsMap[c].sum += Number(e.amount) || 0;
    catStatsMap[c].count += 1;
  });
  const sortedCatStats = Object.entries(catStatsMap).sort((a, b) => b[1].sum - a[1].sum);

  const donutR = 54;
  const donutC = 2 * Math.PI * donutR;
  let donutOffset = 0;
  const donutSegments = sortedCatStats.map(([c, info]) => {
    const ratio = filteredTotalAmount > 0 ? info.sum / filteredTotalAmount : 0;
    const dashLen = ratio * donutC;
    const seg = `<circle cx="70" cy="70" r="${donutR}" fill="none" stroke="${catColors[c] || '#988D93'}" stroke-width="18" stroke-dasharray="${dashLen.toFixed(2)} ${donutC.toFixed(2)}" stroke-dashoffset="${(-donutOffset).toFixed(2)}" transform="rotate(-90 70 70)" />`;
    donutOffset += dashLen;
    return seg;
  }).join('');

  const filteredMyPaid = validFilteredExps.filter(e => e.payer_id === uid).reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const filteredPartnerPaid = validFilteredExps.filter(e => e.payer_id !== uid).reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const myPct = filteredTotalAmount > 0 ? Math.round((filteredMyPaid / filteredTotalAmount) * 100) : 50;
  const partnerPct = 100 - myPct;

  // 直近6ヶ月の月別集計
  const monthTotalsMap: Record<string, number> = {};
  expenses.forEach(e => {
    if (typeof e.title === 'string' && e.title.startsWith('[削除済]')) return;
    const ym = (e.expense_date || '').slice(0, 7);
    if (!ym) return;
    monthTotalsMap[ym] = (monthTotalsMap[ym] || 0) + (Number(e.amount) || 0);
  });
  const trendMonths = Object.keys(monthTotalsMap).sort().slice(-6);
  const maxTrendAmt = Math.max(1, ...trendMonths.map(m => monthTotalsMap[m] || 0));

  const trendBarsHtml = trendMonths.length === 0
    ? '<p class="muted" style="text-align:center; padding:16px 0;">まだ月別データがありません</p>'
    : `<div style="display:flex; align-items:flex-end; justify-content:space-around; gap:8px; height:146px; padding-top:22px;">
        ${trendMonths.map(m => {
          const amt = monthTotalsMap[m] || 0;
          const barH = Math.max(8, Math.round((amt / maxTrendAmt) * 96));
          const isSel = currentMonth === m;
          const shortAmt = amt >= 10000 ? `${(amt / 10000).toFixed(1)}万` : `${Math.round(amt / 1000)}千`;
          return `
            <div style="flex:1; display:flex; flex-direction:column; align-items:center; min-width:0;">
              <div style="font-size:10px; font-weight:700; color:${isSel ? '#C43E57' : '#665C62'}; margin-bottom:4px; font-variant-numeric:tabular-nums; white-space:nowrap;">${amt > 0 ? shortAmt : '0'}</div>
              <div style="width:100%; max-width:34px; height:${barH}px; border-radius:9px 9px 4px 4px; background:${isSel ? 'linear-gradient(180deg, #E2556F, #C9465E)' : '#EADFE4'}; transition:height 0.25s ease;"></div>
              <div style="font-size:11px; font-weight:700; color:${isSel ? '#211C1F' : '#988D93'}; margin-top:6px; white-space:nowrap;">${parseInt(m.split('-')[1], 10)}月</div>
            </div>
          `;
        }).join('')}
      </div>`;

  const historyChartHtml = `
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <h2 style="margin:0;">カテゴリ別内訳</h2>
        <span class="muted" style="font-size:11px;">${currentMonth === 'all' ? '全期間' : `${currentMonth.split('-')[0]}年${parseInt(currentMonth.split('-')[1], 10)}月`}</span>
      </div>
      ${validFilteredExps.length === 0 ? '<p class="muted" style="text-align:center; padding:24px 0;">まだデータがありません</p>' : `
        <div style="display:flex; align-items:center; justify-content:center; margin:4px 0 16px;">
          <div style="position:relative; width:140px; height:140px;">
            <svg viewBox="0 0 140 140" style="width:140px; height:140px;">
              <circle cx="70" cy="70" r="${donutR}" fill="none" stroke="#F3EEF0" stroke-width="18" />
              ${donutSegments}
            </svg>
            <div style="position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; pointer-events:none;">
              <span style="font-size:10px; font-weight:700; color:#988D93;">合計</span>
              <b style="font-size:15px; color:#211C1F; font-variant-numeric:tabular-nums; margin-top:1px;">${yen(filteredTotalAmount)}</b>
            </div>
          </div>
        </div>
        <div>
          ${sortedCatStats.map(([c, info]) => {
            const pct = filteredTotalAmount > 0 ? Math.round((info.sum / filteredTotalAmount) * 100) : 0;
            const col = catColors[c] || '#988D93';
            return `
              <div style="margin-bottom:10px;">
                <div style="display:flex; justify-content:space-between; align-items:center; font-size:12.5px; margin-bottom:4px;">
                  <span style="display:flex; align-items:center; gap:6px; font-weight:700; color:#211C1F;">
                    <span style="width:9px; height:9px; border-radius:50%; background:${col}; display:inline-block; flex-shrink:0;"></span>
                    ${getCatIcon(c)} ${esc(c)} <span class="muted" style="font-size:11px; font-weight:600;">(${info.count}件)</span>
                  </span>
                  <span style="font-weight:800; color:#211C1F; font-variant-numeric:tabular-nums;">${yen(info.sum)} <span class="muted" style="font-size:11px; font-weight:600;">${pct}%</span></span>
                </div>
                <div style="height:6px; border-radius:999px; background:#F3EEF0; overflow:hidden;">
                  <div style="height:100%; width:${pct}%; background:${col}; border-radius:999px;"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>

    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
        <h2 style="margin:0;">直近6ヶ月の推移</h2>
        <span class="muted" style="font-size:11px;">請求合計</span>
      </div>
      ${trendBarsHtml}
    </div>

    ${validFilteredExps.length > 0 ? `
      <div class="card">
        <h2 style="margin-bottom:10px;">ふたりの立替バランス</h2>
        <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:700; margin-bottom:6px;">
          <span style="color:#C43E57;">${esc(myName)} ${myPct}% (${yen(filteredMyPaid)})</span>
          <span style="color:#4A8FE7;">${esc(partnerName)} ${partnerPct}% (${yen(filteredPartnerPaid)})</span>
        </div>
        <div style="height:10px; border-radius:999px; background:#EBF3FE; overflow:hidden; display:flex;">
          <div style="width:${myPct}%; background:linear-gradient(90deg, #E2556F, #F07B90);"></div>
          <div style="width:${partnerPct}%; background:#4A8FE7;"></div>
        </div>
      </div>
    ` : ''}
  `;

  const fmtSubDate = (d: any) => {
    if (!d) return '-';
    if (d === 'last') return '月末';
    return `${d}日`;
  };

  const activeTickets = tickets.filter((t: any) => !t.used);
  const usedTickets = tickets.filter((t: any) => t.used);

  const isPreviewHost = typeof window !== 'undefined' && /^pairpocket-[a-z0-9]+-daichi13\.vercel\.app$/i.test(window.location.hostname);

  app.innerHTML = `
    <style>
      .sched-mode-btn { flex: 1; padding: 9px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; border: 1px solid transparent; cursor: pointer; transition: all 0.18s ease; white-space: nowrap; }
      .sched-mode-btn.active { background: #211C1F; color: #fff; box-shadow: 0 4px 10px rgba(33, 28, 31, 0.16); }
      .sched-mode-btn.inactive { background: #F7F4F6; color: #665C62; border-color: #EDE8EB; }
      .ticket-card { background: #FCF8F9; border: 1px solid #F1D9E0; border-left: 4px solid #E2556F; border-radius: 16px; padding: 14px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
      .chip-btn { display: inline-block; background: #F7F4F6; color: #665C62; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; margin: 0 6px 6px 0; border: 1px solid #EDE8EB; cursor: pointer; transition: all 0.15s ease; }
      .chip-btn.selected { background: #FCEEF1; color: #C43E57; border-color: #E2556F; font-weight: 700; }
      .ai-tool-tile { width: 100%; min-width: 0; display: flex; align-items: center; justify-content: center; gap: 4px; padding: 9px 4px; border-radius: 12px; font-size: 11.5px; font-weight: 700; background: #F7F4F6; color: #211C1F; border: 1px solid #EDE8EB; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .drawer-item { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 12px 14px; margin-bottom: 8px; border-radius: 14px; background: #F7F4F6; border: 1px solid #EDE8EB; color: #211C1F; font-size: 13.5px; font-weight: 700; text-align: left; }
      .settings-subpanel { background: #F7F4F6; border: 1px solid #EDE8EB; border-radius: 14px; padding: 13px; margin-bottom: 10px; }
      @keyframes pp-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      .manual-sync-btn.syncing .sync-icon { display: inline-flex; animation: pp-spin 0.7s linear infinite; }
    </style>
    <main class="app">
      ${isPreviewHost ? `
        <div style="background:#FFF4EB; border:1px solid #F8DFCA; color:#9C4212; border-radius:14px; padding:10px 12px; margin-bottom:10px; font-size:11.5px; line-height:1.5;">
          <b>⚠️ 一時URLで開いています</b><br>
          このまま使うとVercelのログイン画面が繰り返し出ます。本番URLを開き直してホーム画面に追加してください。
          <div style="margin-top:6px;">
            <a href="https://pairpocket-delta.vercel.app" style="display:inline-block; background:#E2556F; color:#fff; text-decoration:none; font-weight:800; padding:5px 11px; border-radius:8px; font-size:11.5px;">本番URLを開く →</a>
          </div>
        </div>
      ` : ''}
      <!-- 公式アプリ風ミニマル・ガラスヘッダー -->
      <header class="top">
        <div class="brand-wrap">
          <div class="brand-logo-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
          </div>
          <div style="min-width: 0; flex: 1; overflow: hidden;">
            <div style="display:flex; align-items:center; gap:6px;">
              <div class="brand">PairPocket</div>
              <span class="partner-online-badge" data-compact="1" style="display:none; font-size:10px; font-weight:700; padding:1px 6px; border-radius:999px; border:1px solid #EDE8EB; background:#F7F4F6; color:#988D93; align-items:center; white-space:nowrap; flex-shrink:0;"></span>
            </div>
            <div class="muted" style="font-size:11px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; line-height:1.2; margin-top:1px;">${esc(pairName)}</div>
          </div>
        </div>
        <div style="display: flex; gap: 6px; align-items: center; flex-shrink: 0; white-space: nowrap;">
          <button class="ghost manual-sync-btn" title="最新データに更新" style="padding: 7px 11px; font-size: 12px; border-radius: 11px; font-weight: 700; color: #211C1F; display: inline-flex; align-items: center; gap: 5px; background: #F7F4F6; white-space: nowrap; flex-shrink: 0;">
            <span class="sync-icon" style="display:inline-flex;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg></span>
            <span>更新</span>
          </button>
          <button id="menuBtn" class="ghost" aria-label="メニューを開く" style="width: 34px; height: 34px; padding: 0; border-radius: 11px; display: flex; align-items: center; justify-content: center; background: #F7F4F6; color: #211C1F; flex-shrink: 0;">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>
          </button>
        </div>
      </header>

      ${incomingPending.length > 0 ? `
        <div style="background:linear-gradient(135deg, #FFF3F6, #FCEEF1); border:1.5px solid #F1C9D4; border-radius:16px; padding:11px 14px; margin-bottom:12px; display:flex; justify-content:space-between; align-items:center; gap:10px; box-shadow:0 4px 12px rgba(226,85,111,0.08);">
          <div style="min-width:0; flex:1;">
            <div style="font-size:12.5px; font-weight:800; color:#C43E57;">📩 ${esc(partnerName)}から ${incomingPending.length}件の確認申請</div>
            <div class="muted" style="font-size:11px; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">「${esc(incomingPending[0].title)}」${yen(incomingPending[0].amount)}${incomingPending.length > 1 ? ` ほか${incomingPending.length - 1}件` : ''}</div>
          </div>
          <button id="btnJumpToPending" type="button" class="primary" style="padding:7px 12px; font-size:11.5px; border-radius:999px; font-weight:800; white-space:nowrap; flex-shrink:0;">確認する →</button>
        </div>
      ` : ''}
      
      <!-- ☰ サイドメニュー -->
      <div id="menuDrawer" class="hide" style="position: fixed; inset: 0; background: rgba(24, 19, 22, 0.44); z-index: 9999; backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);">
        <div id="menuContent" style="position: absolute; top: 0; right: 0; bottom: 0; width: 284px; background: #FFFFFF; padding: 20px 18px; box-shadow: -8px 0 32px rgba(24, 19, 22, 0.16); overflow-y: auto;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-top: max(8px, env(safe-area-inset-top)); margin-bottom: 20px; padding-bottom: 14px; border-bottom: 1px solid #EDE8EB;">
            <div>
              <div style="font-weight:800; font-size:16px; color:#211C1F;">メニュー</div>
              <div class="muted" style="font-size:11px; margin-top:2px;">${esc(myName)} ＆ ${esc(partnerName)}</div>
            </div>
            <button id="closeDrawerBtn" class="ghost" style="border-radius: 50%; width: 34px; height: 34px; padding: 0; display:flex; align-items:center; justify-content:center; font-size: 18px;">×</button>
          </div>

          <div class="muted" style="margin-bottom: 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em;">AI ＆ エンタメ</div>
          <button data-nav="recipe" class="drawer-item">
            <span style="display:flex; align-items:center; gap:10px;"><span style="width:32px; height:32px; border-radius:9px; background:#FFF4EB; display:inline-flex; align-items:center; justify-content:center; font-size:16px;">🍳</span> 今日のAI献立提案</span>
            <span style="color:#988D93;">›</span>
          </button>
          <button data-nav="tickets" class="drawer-item">
            <span style="display:flex; align-items:center; gap:10px;"><span style="width:32px; height:32px; border-radius:9px; background:#FCEEF1; display:inline-flex; align-items:center; justify-content:center; font-size:16px;">🎟️</span> ご褒美・おねだり券</span>
            <span style="color:#988D93;">›</span>
          </button>
          <button data-nav="minigame" class="drawer-item" style="margin-bottom: 20px;">
            <span style="display:flex; align-items:center; gap:10px;"><span style="width:32px; height:32px; border-radius:9px; background:#F2EEFF; display:inline-flex; align-items:center; justify-content:center; font-size:16px;">🎮</span> ふたりでミニゲーム</span>
            <span style="color:#988D93;">›</span>
          </button>

          <div class="muted" style="margin-bottom: 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em;">暮らしの管理 <span style="font-weight:600; color:#15803d;">☁️ 2台同期</span></div>
          <button data-nav="shop" class="drawer-item">
            <span style="display:flex; align-items:center; gap:10px;"><span style="width:32px; height:32px; border-radius:9px; background:#FCEEF1; display:inline-flex; align-items:center; justify-content:center; font-size:16px;">🛒</span> 買い物リスト${uncheckedShop.length > 0 ? ` <span style="background:#E2556F; color:#fff; font-size:10px; padding:1px 6px; border-radius:999px; font-weight:800;">${uncheckedShop.length}</span>` : ''}</span>
            <span style="color:#988D93;">›</span>
          </button>
          <button data-nav="trips" class="drawer-item">
            <span style="display:flex; align-items:center; gap:10px;"><span style="width:32px; height:32px; border-radius:9px; background:#FFF4EB; display:inline-flex; align-items:center; justify-content:center; font-size:16px;">✈️</span> 旅行・イベント費</span>
            <span style="color:#988D93;">›</span>
          </button>
          <button data-nav="vault" class="drawer-item">
            <span style="display:flex; align-items:center; gap:10px;"><span style="width:32px; height:32px; border-radius:9px; background:#F3F0FF; display:inline-flex; align-items:center; justify-content:center; font-size:16px;">🗂️</span> 暮らし情報メモ</span>
            <span style="color:#988D93;">›</span>
          </button>
          <button data-nav="schedule" class="drawer-item">
            <span style="display:flex; align-items:center; gap:10px;"><span style="width:32px; height:32px; border-radius:9px; background:#EEF6FF; display:inline-flex; align-items:center; justify-content:center; font-size:16px;">📅</span> ふたりの予定カレンダー</span>
            <span style="color:#988D93;">›</span>
          </button>
          <button data-nav="utilities" class="drawer-item">
            <span style="display:flex; align-items:center; gap:10px;"><span style="width:32px; height:32px; border-radius:9px; background:#EBF9F5; display:inline-flex; align-items:center; justify-content:center; font-size:16px;">💧</span> 水道・光熱費レポート</span>
            <span style="color:#988D93;">›</span>
          </button>
        </div>
      </div>

      <!-- メイン①：入力タブ -->
      <section id="sec-entry">
        <div class="section-head">
          <h2 class="section-title">支出を記録</h2>
          <button id="saveTop" class="primary" style="padding: 9px 19px; font-size: 13.5px; border-radius: 999px; font-weight: 800; white-space: nowrap; flex-shrink: 0;">${members.length >= 2 ? '📩 申請する' : '＋ 追加する'}</button>
        </div>

        <div class="card" style="margin-top: 0;">
          <!-- AI スマート入力ツールバー（音声＋複数レシート対応） -->
          <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 14px;">
            <button id="btnQuickVoice" type="button" class="ai-tool-tile" style="background:#FCEEF1; border-color:#F1D9E0; color:#C43E57; padding: 10px 6px; font-size: 12.5px;">🎙️ 音声入力</button>
            <button id="btnReceipt" type="button" class="ai-tool-tile" style="padding: 10px 6px; font-size: 12.5px;">📷 レシート (複数OK)</button>
          </div>
          <input type="file" id="receiptInput" accept="image/*" multiple style="display:none;">

          ${pendingVoiceDetail ? `
            <div id="voiceTranscriptBox" style="background:#FCF8F9; border:1px solid #F1D9E0; border-radius:14px; padding:11px 12px; margin-bottom:14px;">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:6px;">
                <span style="font-size:11.5px; font-weight:800; color:#C43E57;">🎙️ 聞き取った文章（確認・文章で修正OK）</span>
                <button id="btnDismissVoiceBox" type="button" class="ghost" style="padding:2px 7px; font-size:12px; border-radius:7px; color:#988D93;">×</button>
              </div>
              <textarea id="voiceEditTranscript" class="field" rows="2" style="margin:0 0 8px; background:#fff; font-size:13px; line-height:1.45; resize:vertical; min-height:54px;">${esc(pendingVoiceDetail.rawText)}</textarea>
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="muted" style="font-size:11px; flex:1; min-width:120px;">
                  ${pendingVoiceDetail.totalAmount > 0 ? `総額 ${yen(pendingVoiceDetail.totalAmount)}` : ''}${pendingVoiceDetail.splitText ? ` · ${esc(pendingVoiceDetail.splitText)}` : ''}${pendingVoiceDetail.category ? ` · ${esc(pendingVoiceDetail.category)}` : ''}
                </span>
                <button id="btnReanalyzeVoiceText" type="button" class="dark" style="padding:7px 12px; font-size:11.5px; border-radius:9px; white-space:nowrap;">🔄 文章で再計算・反映</button>
              </div>
            </div>
          ` : ''}

          <div style="display: flex; justify-content: space-between; align-items: center;">
            <label class="field-label">相手への請求額</label>
            <div id="result" class="result" style="margin: 0;">計算結果：¥0</div>
          </div>

          <div class="money">
            <span>¥</span>
            <input type="text" id="amount" inputmode="numeric" placeholder="0" value="${currentAmt}">
          </div>
          
          ${pendingReceiptItems.length > 0 ? `
            <div style="margin-top: 8px; text-align: right;">
              <button id="reopenReceiptBtn" type="button" class="ghost" style="padding: 6px 12px; font-size: 11px; background: #FCEEF1; color: #C43E57; border: 1px solid #F1D9E0; border-radius: 10px; font-weight: 700;">
                🧾 レシート内訳を確認・再編集 (${pendingReceiptItems.length}品)
              </button>
            </div>
          ` : ''}

          <div class="calc-buttons">
            <button type="button" data-op="+">＋</button><button type="button" data-op="-">－</button>
            <button type="button" data-op="*">×</button><button type="button" data-op="/">÷</button>
          </div>
          
          <div class="quick">
            <button data-plus="100">+100</button><button data-plus="500">+500</button>
            <button data-plus="1000">+1,000</button><button id="clear">クリア</button>
          </div>
          
          <button id="split" class="split">÷ 2人で割り勘（50%）にする</button>
          
          <label class="field-label" style="margin-top: 16px;">立て替えた人</label>
          <div class="payer-buttons">${members.map((m) => `<button type="button" class="payer-btn ${m.user_id === currentPayer ? 'selected' : ''}" data-payer="${m.user_id}">${esc(name(m.user_id))}</button>`).join('')}</div>
          <input id="payer" type="hidden" value="${currentPayer}">

          <!-- 案A：金額を入れて1タップで即保存（タイトル・カテゴリ自動入力） -->
          <div style="margin-top: 16px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:7px;">
              <label class="field-label" style="margin:0;">${members.length >= 2 ? '⚡ 1タップで申請' : '⚡ 1タップで即保存'}</label>
              <span class="muted" style="font-size:10.5px;">${members.length >= 2 ? '相手のOK後に精算へ反映' : '金額入力後そのまま保存'}</span>
            </div>
            <div style="display:grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px;">
              ${[
                { cat: '食費', icon: '🛒', bg: '#FCEEF1', bd: '#F1D9E0', col: '#C43E57' },
                { cat: '外食', icon: '🍽️', bg: '#FFF4EB', bd: '#F8DFCA', col: '#C75C1E' },
                { cat: '生活', icon: '🧻', bg: '#EBF9F5', bd: '#CBEAD9', col: '#1F6E50' },
                { cat: '交通', icon: '🚃', bg: '#EEF6FF', bd: '#D5E7FA', col: '#2E62B0' },
                { cat: '娯楽', icon: '🎡', bg: '#F3F0FF', bd: '#DFD7FB', col: '#5B46A6' },
                { cat: 'その他', icon: '🛍️', bg: '#F7F4F6', bd: '#EDE8EB', col: '#52494E' }
              ].map(b => `
                <button type="button" class="quick-cat-save" data-cat="${b.cat}" style="display:flex; align-items:center; justify-content:center; gap:5px; padding:11px 6px; border-radius:12px; border:1px solid ${b.bd}; background:${b.bg}; color:${b.col}; font-size:12.5px; font-weight:800; cursor:pointer; white-space:nowrap;">
                  <span>${b.icon}</span><span>${b.cat}</span>
                </button>
              `).join('')}
            </div>
          </div>
          
          <div style="border-top: 1px solid #EDE8EB; margin: 16px 0 14px;"></div>

          ${subs.length > 0 ? `
            <label class="field-label" style="margin-bottom:6px;">定額・サブスクから入力</label>
            <div style="overflow-x: auto; white-space: nowrap; padding-bottom: 6px; margin-bottom: 12px;">
              ${subs.map((s:any) => `<div class="sub-fill-btn sub-chip" data-id="${s.id}">${esc(s.title)}</div>`).join('')}
            </div>
          ` : ''}

          <label class="field-label">内容・メモ（任意）</label>
          <input id="title" class="field" placeholder="空欄なら選んだカテゴリ名が入ります" value="${currentTitle}">
          
          <label class="field-label">カテゴリー</label>
          <select id="cat" class="field" style="margin-bottom: 2px;">
            <option value="" ${!currentCat ? 'selected' : ''}>カテゴリーを選択（任意）</option>
            ${['食費', '外食', '生活', '家賃', '光熱費', '交通', '娯楽', '旅行', 'その他'].map(x => `<option value="${x}" ${currentCat === x ? 'selected' : ''}>${x}</option>`).join('')}
          </select>
        </div>
      </section>

      <!-- メイン②：精算タブ -->
      <section id="sec-home">
        <div class="section-head">
          <h2 class="section-title">精算サマリー</h2>
        </div>

        <div class="card hero" style="padding: 26px 20px; text-align: center; margin-top: 0;">
          <div class="muted" style="margin-bottom: 10px; font-size: 11px; letter-spacing: 0.08em; font-weight: 700;">CURRENT BALANCE</div>
          ${members.length < 2 ? '<h2 style="color:#fff; margin-bottom:0;">パートナーの参加待ち</h2>' : amount < 1 ? '<div class="big" style="font-size: 26px; margin: 16px 0; color:#fff;">精算完了・差額なし ✓</div>' : `
            <div style="display:inline-flex; align-items:center; gap:10px; background:rgba(255,255,255,0.13); padding:6px 16px; border-radius:999px; font-size:13.5px; font-weight:700; margin-bottom:8px;">
              <span>${esc(name(sender))}</span>
              <span style="opacity:0.65;">→</span>
              <span>${esc(name(receiver))}</span>
            </div>
            <div class="big" style="margin-bottom: 20px; font-size: 40px;">${yen(amount)}</div>
            <div style="background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.18); border-radius: 16px; padding: 14px; text-align: left; backdrop-filter: blur(8px);">
              <label style="font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.86);">今回精算する金額</label>
              <div style="display: flex; gap: 8px; margin-top: 6px;">
                <input type="number" id="settleAmount" class="field" style="margin: 0; flex: 1; font-size: 18px; font-weight: 800; color:#211C1F; background:#fff; border:none;" value="${amount}">
                <button id="settleFullBtn" style="background: rgba(255,255,255,0.22); color: #fff; border: 1px solid rgba(255,255,255,0.28); border-radius: 12px; padding: 0 15px; font-weight: 700; white-space: nowrap;">全額</button>
              </div>
              <button id="settleBtn" class="settle" style="margin-top: 12px;">この金額で精算を記録する</button>
            </div>
          `}
        </div>

        <div class="stat-grid">
          <div class="stat-card">
            <div class="stat-label">${esc(myName)}の累計請求額</div>
            <div class="stat-value">${yen(myPaidTotal)}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">${esc(partnerName)}の累計請求額</div>
            <div class="stat-value">${yen(partnerPaidTotal)}</div>
          </div>
        </div>

        <!-- 前回の精算・最近の精算履歴（すぐ確認できるカード） -->
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
            <h2 style="margin:0;">📅 前回の精算</h2>
            ${latestSettlement ? `<span style="font-size:11px; font-weight:800; padding:3px 10px; border-radius:999px; background:#EBF7F2; color:#1F6E50; border:1px solid #D2EFE3; white-space:nowrap;">${fmtRelativeDays(latestSettlement.settled_at)}</span>` : ''}
          </div>
          ${latestSettlement ? `
            <div style="background:#F7F4F6; border:1px solid #EDE8EB; border-radius:14px; padding:12px 14px;">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                <div style="min-width:0;">
                  <div style="font-size:14.5px; font-weight:800; color:#211C1F; font-variant-numeric:tabular-nums;">${fmtSettleDate(latestSettlement.settled_at, true)}</div>
                  <div class="muted" style="font-size:12px; margin-top:3px; font-weight:600;">${esc(name(latestSettlement.from_user_id))} → ${esc(name(latestSettlement.to_user_id))}</div>
                </div>
                <b style="font-size:18px; color:#1F6E50; font-variant-numeric:tabular-nums; white-space:nowrap;">${yen(latestSettlement.amount)}</b>
              </div>
              <div style="margin-top:9px; padding-top:9px; border-top:1px dashed #E2D9DE; font-size:11.5px; color:#665C62; display:flex; justify-content:space-between; align-items:center;">
                <span>前回の精算以降に追加された支出</span>
                <b style="color:#211C1F;">${expensesSinceLastSettle}件</b>
              </div>
            </div>
          ` : '<p class="muted" style="text-align:center; padding:12px 0; margin:0;">まだ精算の記録はありません</p>'}
        </div>

        ${sortedAllSettlements.length > 0 ? `
          <div class="card list-card">
            <div class="list-card-header">
              <h2>精算履歴</h2>
              <span class="muted" style="font-size:11px;">直近 ${Math.min(5, sortedAllSettlements.length)} / 全${sortedAllSettlements.length}件</span>
            </div>
            <div class="list-card-body" style="max-height: 32vh;">
              ${sortedAllSettlements.slice(0, 5).map(s => `
                <div class="expense">
                  <div class="expense-left">
                    <div class="cat-avatar" style="background:#EBF7F2; color:#1F6E50; border-color:#D2EFE3;">✓</div>
                    <div style="min-width:0;">
                      <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                        <b style="font-size:13.5px; color:#211C1F; font-variant-numeric:tabular-nums;">${fmtSettleDate(s.settled_at, true)}</b>
                        <span style="font-size:10px; font-weight:700; padding:1px 6px; border-radius:999px; background:#F7F4F6; color:#665C62; border:1px solid #EDE8EB;">${fmtRelativeDays(s.settled_at)}</span>
                      </div>
                      <div class="muted" style="font-size:11.5px; margin-top:2px;">${esc(name(s.from_user_id))} → ${esc(name(s.to_user_id))}</div>
                    </div>
                  </div>
                  <div class="expense-right">
                    <b style="font-size:15px; color:#1F6E50; font-variant-numeric:tabular-nums;">${yen(s.amount)}</b>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </section>

      <!-- メイン③：履歴タブ（スクロール枠バグを完全解消した固定ヘッダー＋独立スクロール構造） -->
      <section id="sec-history">
        <div class="section-head">
          <h2 class="section-title">履歴・分析</h2>
          <button id="btnAiAnalyst" class="ghost" style="padding: 8px 13px; font-size: 12px; font-weight: 700; background: #FCEEF1; color: #C43E57; border-color: #F1D9E0; border-radius: 999px; white-space: nowrap; flex-shrink: 0;">🤖 AI家計診断</button>
        </div>

        <div class="card" style="padding: 12px 14px; margin-top: 0;">
          <select id="monthSelect" class="field" style="margin:0; font-weight:700;">
            <option value="all" ${currentMonth === 'all' ? 'selected' : ''}>すべての期間を表示</option>
            ${months.map(m => `<option value="${m}" ${currentMonth === m ? 'selected' : ''}>${m.split('-')[0]}年${m.split('-')[1]}月</option>`).join('')}
          </select>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-top:10px; padding-top:10px; border-top:1px solid #EDE8EB; font-size:12px;">
            <span class="muted">選択期間の請求合計 (${validFilteredExps.length}件)</span>
            <b style="font-size:15px; color:#211C1F; font-variant-numeric:tabular-nums;">${yen(filteredTotalAmount)}</b>
          </div>
          <div style="display:flex; gap:6px; margin-top:10px;">
            <button type="button" class="sched-mode-btn history-mode-btn ${historyViewMode === 'timeline' ? 'active' : 'inactive'}" data-mode="timeline">📜 タイムライン</button>
            <button type="button" class="sched-mode-btn history-mode-btn ${historyViewMode === 'chart' ? 'active' : 'inactive'}" data-mode="chart">📊 グラフ分析</button>
          </div>
        </div>

        ${historyViewMode === 'chart' ? historyChartHtml : `
          <div class="card list-card">
            <div class="list-card-header">
              <h2>タイムライン</h2>
              <span class="muted" style="font-size:10.5px; white-space:nowrap;">🧾🎙️タップで詳細</span>
            </div>
            <div class="list-card-body">
              ${timelineHtml}
            </div>
          </div>

          <div class="card list-card">
            <div class="list-card-header">
              <h2>精算履歴</h2>
              <span class="muted" style="font-size:11px;">${sortedFilteredSettlements.length}件</span>
            </div>
            <div class="list-card-body" style="max-height: 36vh;">
              ${sortedFilteredSettlements.map(s => `<div class="expense"><div class="expense-left"><div class="cat-avatar" style="background:#EBF7F2; color:#1F6E50; border-color:#D2EFE3;">✓</div><div style="min-width:0;"><div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;"><b style="font-size:13.5px; color:#211C1F; font-variant-numeric:tabular-nums;">${fmtSettleDate(s.settled_at, true)}</b><span style="font-size:10px; font-weight:700; padding:1px 6px; border-radius:999px; background:#F7F4F6; color:#665C62; border:1px solid #EDE8EB;">${fmtRelativeDays(s.settled_at)}</span></div><div class="muted" style="font-size:11.5px; margin-top:2px;">${esc(name(s.from_user_id))} → ${esc(name(s.to_user_id))}</div></div></div><div class="expense-right"><b style="font-size: 15px; color:#1F6E50; font-variant-numeric:tabular-nums;">${yen(s.amount)}</b><br><button class="undo-settle ghost" data-id="${s.id}" style="color:#C43E57; padding:3px 9px; font-size:11px; margin-top:4px; border-radius:7px;">取り消す</button></div></div>`).join('') || '<p class="muted" style="text-align:center; padding:20px 0;">まだ精算履歴はありません</p>'}
            </div>
          </div>
        `}
      </section>

      <!-- サブ機能①：🍳 今日のAI献立提案 -->
      <section id="sec-recipe" style="display: none;">
        <div class="section-head">
          <h2 class="section-title">🍳 AI献立提案</h2>
        </div>
        <div class="card" style="margin-top: 0;">
          <label class="field-label">家にある食材・使いたいもの</label>
          <input id="recipeIngredients" class="field" placeholder="例：豚肉、キャベツ、卵、豆腐">

          <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 16px;">
            <button id="btnRecipePhoto" class="ghost" style="font-size: 12px; padding: 8px 13px; border-radius: 10px; white-space: nowrap;">📷 食材を撮影</button>
            <span id="recipePhotoStatus" class="muted" style="font-size: 11.5px;">${recipeImageBase64 ? '写真セット済み' : '写真なしでもOK'}</span>
            <input type="file" id="recipePhotoInput" accept="image/*" style="display:none;">
          </div>

          <label class="field-label" style="margin-bottom: 8px;">今日の気分</label>
          <div style="margin-bottom: 16px;">
            ${['時短・簡単', 'ガッツリ満腹', 'ヘルシー', 'おつまみ・晩酌', '節約レシピ'].map(m => `<span class="chip-btn recipe-mood-chip ${recipeMood === m ? 'selected' : ''}" data-mood="${m}">${m}</span>`).join('')}
          </div>

          <button id="btnGenerateRecipe" class="primary full" style="padding: 13px; font-size: 14px;">AIに3品提案してもらう</button>
        </div>

        <div id="recipeResultWrap" class="card" style="display: ${lastRecipeHtml ? 'block' : 'none'};">
          <h2>AIのおすすめ献立</h2>
          <div id="recipeResultContent">${lastRecipeHtml}</div>
        </div>
      </section>

      <!-- サブ機能②：🎟️ ご褒美・おねだりチケット -->
      <section id="sec-tickets" style="display: none;">
        <div class="section-head">
          <h2 class="section-title">🎟️ ご褒美チケット</h2>
        </div>

        <div class="card" style="margin-top: 0;">
          <h2>チケットを発行する</h2>
          <label class="field-label" style="margin-bottom: 8px;">定番から選ぶ</label>
          <div style="margin-bottom: 10px;">
            ${['☕ カフェ奢り券', '🚗 運転交代パス券', '🍳 料理リクエスト券', '🍦 アイス奢り券', '💆 肩もみ10分券'].map(t => `<span class="chip-btn ticket-preset-chip" data-title="${t}">${t}</span>`).join('')}
          </div>
          <input id="ticketTitle" class="field" placeholder="チケット名 (例: スタバ新作奢り券)">
          <div style="display: flex; gap: 8px; align-items: center; margin-bottom: 14px;">
            <span class="field-label" style="white-space: nowrap;">使える人</span>
            <select id="ticketHolder" class="field" style="margin: 0; flex: 1;">
              ${members.map(m => `<option value="${m.user_id}" ${m.user_id !== uid ? 'selected' : ''}>${esc(name(m.user_id))} が使える券</option>`).join('')}
            </select>
          </div>
          <button id="btnAddTicket" class="primary full" style="padding: 12px;">チケットを発行する</button>
        </div>

        <div class="card">
          <h2>使えるチケット (${activeTickets.length}枚)</h2>
          ${activeTickets.map((t: any) => `
            <div class="ticket-card">
              <div style="min-width: 0; flex: 1;">
                <div style="font-weight: 800; font-size: 14.5px; color: #211C1F;">${esc(t.title)}</div>
                <div class="muted" style="font-size: 11.5px; margin-top: 3px;">所有者: <b style="color:#E2556F;">${esc(name(t.holder))}</b> · ${esc(t.createdAt)}</div>
              </div>
              <div style="display: flex; gap: 6px; flex-shrink: 0;">
                <button class="use-ticket-btn primary" data-id="${t.id}" style="padding: 8px 13px; font-size: 12px; border-radius: 10px;">使う</button>
                <button class="del-ticket-btn ghost" data-id="${t.id}" style="padding: 8px 10px; font-size: 12px; color: #988D93;">×</button>
              </div>
            </div>
          `).join('') || '<p class="muted" style="text-align: center; padding: 16px 0;">未使用のチケットはありません</p>'}
        </div>

        ${usedTickets.length > 0 ? `
          <div class="card">
            <h2 style="color: #988D93;">使用済み履歴</h2>
            ${usedTickets.slice().reverse().slice(0, 10).map((t: any) => `
              <div style="display:flex; justify-content:space-between; align-items:center; padding: 9px 0; border-bottom: 1px solid #EDE8EB; font-size: 12.5px; color: #988D93;">
                <div><del>${esc(t.title)}</del> (${esc(name(t.holder))})</div>
                <div style="font-size: 11px;">${esc(t.usedAt || '')}</div>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </section>

      <!-- サブ機能③：🎮 ふたりでミニゲーム（2台リアルタイム同期＆1台対戦両対応） -->
      <section id="sec-minigame" style="display: none;">
        <div class="section-head">
          <h2 class="section-title">🎮 ふたりでミニゲーム</h2>
          <span class="partner-online-badge" style="display:none; font-size:11px; font-weight:700; padding:4px 10px; border-radius:999px; border:1px solid #EDE8EB; background:#F7F4F6; color:#988D93; align-items:center; white-space:nowrap; flex-shrink:0;"></span>
        </div>
        
        <div style="display: flex; gap: 6px; margin-bottom: 12px; overflow-x: auto; padding-bottom: 4px; -webkit-overflow-scrolling: touch;">
          <button id="btnGameSync" class="sched-mode-btn ${miniGameMode === 'sync' ? 'active' : 'inactive'}">💞 以心伝心</button>
          <button id="btnGameTimer" class="sched-mode-btn ${miniGameMode === 'timer' ? 'active' : 'inactive'}">⏱️ 10秒止め</button>
          <button id="btnGameBalloon" class="sched-mode-btn ${miniGameMode === 'balloon' ? 'active' : 'inactive'}">🎈 風船</button>
          <button id="btnGameTtt" class="sched-mode-btn ${miniGameMode === 'ttt' ? 'active' : 'inactive'}">⭕ 消える〇×</button>
          <button id="btnGameQuiz" class="sched-mode-btn ${miniGameMode === 'quiz' ? 'active' : 'inactive'}">🤖 AIクイズ</button>
          <button id="btnGameBomb" class="sched-mode-btn ${miniGameMode === 'bomb' ? 'active' : 'inactive'}">💣 爆弾</button>
          <button id="btnGameReact" class="sched-mode-btn ${miniGameMode === 'react' ? 'active' : 'inactive'}">⚡ 反射神経</button>
        </div>

        <div id="wrapGameSync" class="card" style="display: ${miniGameMode === 'sync' ? 'block' : 'none'};">
          <div id="syncGameArea"></div>
        </div>

        <div id="wrapGameTimer" class="card" style="text-align: center; display: ${miniGameMode === 'timer' ? 'block' : 'none'};">
          <div id="timerGameArea"></div>
        </div>

        <div id="wrapGameBalloon" class="card" style="text-align: center; display: ${miniGameMode === 'balloon' ? 'block' : 'none'};">
          <div id="balloonGameArea"></div>
        </div>

        <div id="wrapGameTtt" class="card" style="text-align: center; display: ${miniGameMode === 'ttt' ? 'block' : 'none'};">
          <div id="tttGameArea"></div>
        </div>

        <div id="wrapGameReact" class="card" style="padding: 14px; text-align: center; display: ${miniGameMode === 'react' ? 'block' : 'none'};">
          <div style="display:flex; justify-content:space-around; margin-bottom:12px; font-weight:800; font-size:14px;">
            <span style="color:#4A7FA7;">${esc(partnerName)}: <span id="reactScoreP2" style="font-size:19px;">${reactScoreP2}</span></span>
            <span style="color:#E2556F;">${esc(myName)}: <span id="reactScoreP1" style="font-size:19px;">${reactScoreP1}</span></span>
          </div>
          <div style="display:flex; flex-direction:column; height:300px; border-radius:16px; overflow:hidden; border:1px solid #EDE8EB; position:relative;">
            <button id="reactBtnP2" style="flex:1; border:none; border-radius:0; background:#F2F6FA; font-size:16px; font-weight:800; color:#4A7FA7; transform:rotate(180deg); display:flex; align-items:center; justify-content:center; cursor:pointer;">タップ (3点先取)</button>
            <div id="reactStatus" style="height:44px; background:#211C1F; color:#fff; display:flex; align-items:center; justify-content:center; font-size:13px; font-weight:800;">スタートを押してね</div>
            <button id="reactBtnP1" style="flex:1; border:none; border-radius:0; background:#FCF4F6; font-size:16px; font-weight:800; color:#E2556F; display:flex; align-items:center; justify-content:center; cursor:pointer;">タップ (3点先取)</button>
          </div>
          <button id="reactStartBtn" class="primary full" style="margin-top:12px; padding:12px;">対戦スタート</button>
        </div>

        <div id="wrapGameBomb" class="card" style="text-align:center; display: ${miniGameMode === 'bomb' ? 'block' : 'none'};">
          <div id="bombMsg" style="font-weight:800; color:#211C1F; margin-bottom:14px; font-size:15px;">交互にタップ！ハズレ(💣)で負け</div>
          <div id="bombGrid" style="display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; margin-bottom:16px;"></div>
          <button id="bombResetBtn" class="dark full" style="padding:12px;">新しく始める</button>
        </div>

        <div id="wrapGameQuiz" class="card" style="display: ${miniGameMode === 'quiz' ? 'block' : 'none'};">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px; background:#F7F4F6; padding:10px 14px; border-radius:14px; border:1px solid #EDE8EB;">
            <div style="text-align:center;">
              <div style="font-size:11px; color:#4A7FA7; font-weight:700;">${esc(partnerName)}</div>
              <b id="quizScoreP2Label" style="font-size:19px; color:#4A7FA7;">${quizScoreP2}点</b>
            </div>
            <div>
              <button id="btnQuizResetScore" class="ghost" style="padding:6px 12px; font-size:11px; border-radius:999px; background:#fff;">0点に戻す</button>
            </div>
            <div style="text-align:center;">
              <div style="font-size:11px; color:#E2556F; font-weight:700;">${esc(myName)}</div>
              <b id="quizScoreP1Label" style="font-size:19px; color:#E2556F;">${quizScoreP1}点</b>
            </div>
          </div>

          <label class="field-label" style="margin-bottom:6px;">テーマ</label>
          <div style="margin-bottom: 8px;">
            ${['テーマパーク雑学', 'K-POP', '平成レトロ', 'グルメ・料理', 'ドライブ・地理', '動物雑学'].map(t => `<span class="chip-btn quiz-theme-chip" data-theme="${t}">${t}</span>`).join('')}
          </div>
          <div style="display:flex; gap:6px; margin-bottom:12px;">
            <input id="quizThemeInput" class="field" placeholder="例: ディズニー、雑学" value="テーマパーク雑学" style="margin:0; flex:1; min-width:0;">
            <select id="quizDiffSelect" class="field" style="margin:0; width:104px; flex-shrink:0;">
              <option value="やさしい">やさしい</option>
              <option value="ふつう" selected>ふつう</option>
              <option value="マニアック">マニアック</option>
            </select>
          </div>
          <button id="btnGenerateQuiz" class="primary full" style="padding:12px;">AIでクイズを出題する</button>

          <div id="quizPlayArea" style="margin-top: 14px;"></div>
        </div>
      </section>

      <!-- サブ機能④：📅 ふたりの予定 -->
      <section id="sec-schedule">
        <div class="section-head">
          <h2 class="section-title">📅 ふたりの予定</h2>
        </div>
        
        <div class="card" style="margin-top: 0;">
          <h2>新しい予定を登録</h2>
          <input id="schedTitle" class="field" placeholder="予定 (例: ディズニー旅行)">
          
          <div style="display:flex; gap:6px; margin-bottom: 14px;">
             <button id="btnModeMulti" class="sched-mode-btn active">カレンダー選択</button>
             <button id="btnModeSpan" class="sched-mode-btn inactive">期間・繰り返し</button>
          </div>

          <div id="wrapMulti">
            <div style="display:flex; justify-content:space-between; align-items:center; background:#F7F4F6; padding:6px 10px; border-radius:12px; border:1px solid #EDE8EB;">
               <button id="calPrev" class="ghost" style="padding:4px 12px; font-size:14px; background:#fff;">◀</button>
               <span id="schedCalMonthLabel" style="font-weight:800; color:#211C1F; font-size:14px;"></span>
               <button id="calNext" class="ghost" style="padding:4px 12px; font-size:14px; background:#fff;">▶</button>
            </div>
            <div style="display:grid; grid-template-columns:repeat(7,1fr); text-align:center; font-size:11px; margin-top:10px; font-weight:700;" class="muted">
               <div style="color:#E2556F;">日</div><div>月</div><div>火</div><div>水</div><div>木</div><div>金</div><div style="color:#4A7FA7;">土</div>
            </div>
            <div id="schedCalGrid" style="display:grid; grid-template-columns:repeat(7,1fr); gap:5px; margin-top:6px; padding-bottom:10px;"></div>
          </div>

          <div id="wrapSpan" class="hide">
            <div style="display:flex; gap:8px; align-items: center; margin-bottom: 8px;">
              <span class="field-label" style="width: 34px;">開始</span>
              <input id="schedStartDate" type="date" class="field" style="margin:0; flex:1;" value="${getToday()}">
            </div>
            <div style="display:flex; gap:8px; align-items: center; margin-bottom: 8px;">
              <span class="field-label" style="width: 34px;">終了</span>
              <input id="schedEndDate" type="date" class="field" style="margin:0; flex:1;" value="${getToday()}">
            </div>
            <div style="display:flex; gap:8px; align-items: center; margin-bottom: 10px;">
              <span class="field-label" style="width: 34px;">繰返</span>
              <select id="schedRecurrence" class="field" style="margin:0; flex:1;">
                <option value="none">繰り返さない</option>
                <option value="daily">毎日</option>
                <option value="weekly">毎週</option>
                <option value="monthly">毎月</option>
                <option value="yearly">毎年</option>
              </select>
            </div>
          </div>

          <div style="border-top: 1px solid #EDE8EB; margin: 14px 0;"></div>
          
          <div style="display:flex; gap:8px; align-items: center; margin-bottom: 14px;">
            <span class="field-label" style="width: 34px;">時間</span>
            <input id="schedStartTime" type="time" class="field" style="margin:0; flex:1;">
            <span class="muted">〜</span>
            <input id="schedEndTime" type="time" style="margin:0; flex:1;" class="field">
          </div>

          <button id="addSchedBtn" class="primary full" style="padding: 13px;">予定を追加する</button>
        </div>

        <div class="card list-card">
          <div class="list-card-header">
            <h2>今後の予定</h2>
            <button id="exportAllSchedBtn" class="ghost" style="padding: 6px 11px; font-size: 11.5px; border-radius: 9px; white-space: nowrap;">📥 カレンダー書き出し</button>
          </div>
          <div class="list-card-body">
            ${schedules.slice().sort((a:any, b:any) => a.startDate.localeCompare(b.startDate)).map((s:any) => {
              let displayTime = s.startDate.replace(/-/g, '/');
              if (s.startTime) displayTime += ` ${s.startTime}`;
              if (s.endDate && s.endDate !== s.startDate) {
                displayTime += ` 〜 ${s.endDate.replace(/-/g, '/')}`;
                if (s.endTime) displayTime += ` ${s.endTime}`;
              } else if (s.endTime) {
                displayTime += ` 〜 ${s.endTime}`;
              }
              let recurText = '';
              if (s.recurrence === 'daily') recurText = ' <span style="background:#FCEEF1; color:#C43E57; padding:2px 7px; border-radius:6px; font-size:10px; font-weight:700;">毎日</span>';
              if (s.recurrence === 'weekly') recurText = ' <span style="background:#FCEEF1; color:#C43E57; padding:2px 7px; border-radius:6px; font-size:10px; font-weight:700;">毎週</span>';
              if (s.recurrence === 'monthly') recurText = ' <span style="background:#FCEEF1; color:#C43E57; padding:2px 7px; border-radius:6px; font-size:10px; font-weight:700;">毎月</span>';
              if (s.recurrence === 'yearly') recurText = ' <span style="background:#FCEEF1; color:#C43E57; padding:2px 7px; border-radius:6px; font-size:10px; font-weight:700;">毎年</span>';
              return `
              <div style="padding: 12px 0; border-bottom: 1px solid #EDE8EB; display:flex; justify-content:space-between; align-items:center; gap:8px;">
                <div style="min-width:0; flex:1;">
                  <b style="font-size: 14.5px; color:#211C1F;">${esc(s.title)}${recurText}</b>
                  <div class="muted" style="font-size:11.5px; margin-top:3px;">${displayTime}</div>
                </div>
                <button class="del-sched ghost" data-id="${s.id}" style="color:#C43E57; padding:5px 10px; font-size:11px; border-radius:8px; flex-shrink:0;">削除</button>
              </div>
            `}).join('') || '<p class="muted" style="text-align:center; padding:20px 0;">まだ予定はありません</p>'}
          </div>
        </div>
      </section>

      <!-- サブ機能⑤：💧 水道・光熱費 -->
      <section id="sec-utilities">
        <div class="section-head">
          <h2 class="section-title">💧 水道・光熱費</h2>
          <button id="utilModeToggle" class="ghost" style="padding: 7px 12px; font-size: 11.5px; border-radius: 999px; white-space: nowrap;">${utilViewMode === 'trend' ? '平均を見る ⇄' : 'グラフを見る ⇄'}</button>
        </div>
        <div class="card" style="margin-top: 0;">
          <div class="muted" style="margin-bottom: 10px; font-size: 11.5px; font-weight: 700;">月別推移・平均レポート</div>
          ${graphHtml}
        </div>
        <div class="card">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px;">
            <h2 style="margin: 0;">記録を追加</h2>
            <button id="btnUtilScan" type="button" class="ghost" style="padding: 7px 12px; font-size: 12px; background: #FCEEF1; color: #C43E57; border-color: #F1D9E0; border-radius: 999px; font-weight: 700; white-space: nowrap; flex-shrink: 0;">📷 画像読込 (複数OK)</button>
            <input type="file" id="utilPhotoInput" accept="image/*" multiple style="display:none;">
          </div>
          <div id="utilScanStatus" class="muted" style="font-size: 11.5px; margin-bottom: 8px;">検針票・請求書・アプリのスクショを複数枚まとめて選んでも月ごとに自動仕分けします</div>
          <div id="utilScanBatchWrap" style="display: none; background: #FCF8F9; border: 1px solid #F1D9E0; border-radius: 14px; padding: 12px; margin-bottom: 12px;"></div>
          <div style="display: flex; gap: 6px; margin-top: 6px;">
            <input type="month" id="utilMonth" class="field" style="margin:0; flex:1;" value="${new Date().toISOString().slice(0,7)}">
            <select id="utilType" class="field" style="margin:0; width: 108px;">
              <option value="water">水道代</option><option value="energy">光熱費</option>
            </select>
          </div>
          <input type="number" id="utilAmount" class="field" placeholder="金額を入力" style="margin-top: 10px; margin-bottom: 8px;">
          <input type="text" id="utilNote" class="field" placeholder="内訳メモ（任意・例：電気代、ガス代、上下水道）" style="margin-top: 0;">
          <button id="addUtilBtn" class="dark full">追加する</button>
        </div>
        <div class="card list-card">
          <div class="list-card-header">
            <h2>記録一覧</h2>
            <span class="muted" style="font-size:11px;">${utils.length}件</span>
          </div>
          <div class="list-card-body">
            ${utils.slice().reverse().map((u:any) => `<div class="expense"><div class="expense-left"><div class="cat-avatar" style="background:${u.type==='water'?'#EEF6FF':'#FFF4EB'}; border-color:${u.type==='water'?'#D5E7FA':'#F8DFCA'};">${u.type==='water'?'💧':'⚡'}</div><div style="min-width:0;"><b style="font-size:14px; color:#211C1F;">${u.type === 'water' ? '水道代' : '光熱費'}${u.note ? ` <span style="font-size:11px; font-weight:600; color:#665C62;">(${esc(u.note)})</span>` : ''}</b><div class="muted" style="font-size:11.5px; margin-top: 2px;">${u.month}</div></div></div><div class="expense-right"><b style="font-size: 15px; font-variant-numeric:tabular-nums;">${yen(u.amount)}</b><br><button class="del-util ghost" data-id="${u.id}" style="color:#C43E57; padding:3px 9px; font-size:11px; margin-top:4px; border-radius:7px;">削除</button></div></div>`).join('') || '<p class="muted" style="text-align:center; padding:20px 0;">まだ記録はありません</p>'}
          </div>
        </div>
      </section>

      <!-- サブ機能⑥：🛒 リアルタイム共有 買い物リスト -->
      <section id="sec-shop" style="display: none;">
        <div class="section-head">
          <h2 class="section-title">🛒 買い物リスト</h2>
          <span style="font-size:11.5px; font-weight:700; padding:5px 11px; border-radius:999px; background:${uncheckedShop.length > 0 ? '#FCEEF1' : '#EBF9F5'}; color:${uncheckedShop.length > 0 ? '#C43E57' : '#1F6E50'}; border:1px solid ${uncheckedShop.length > 0 ? '#F1D9E0' : '#CBEAD9'}; white-space:nowrap;">
            ${uncheckedShop.length > 0 ? `残り ${uncheckedShop.length}点` : '✨ すべて完了'}
          </span>
        </div>

        <div class="card" style="margin-top: 0;">
          <div style="font-size:11.5px; color:#665C62; margin-bottom:8px;">☁️ リアルタイム同期中・チェック状態がふたりのスマホに即反映されます</div>
          <input id="shopItemName" class="field" placeholder="買うものを入力（例：牛乳、卵、洗剤）" style="margin-top:0; margin-bottom:8px;">
          <div style="display:flex; gap:6px;">
            <select id="shopItemCat" class="field" style="margin:0; flex:1; min-width:0;">
              <option value="スーパー">🥬 スーパー</option>
              <option value="日用品">🧻 日用品</option>
              <option value="ドラッグ">💊 ドラッグストア</option>
              <option value="ネット">📦 ネット注文</option>
              <option value="その他">🛍️ その他</option>
            </select>
            <button id="btnAddShopItem" type="button" class="primary" style="padding:0 18px; border-radius:12px; font-weight:800; white-space:nowrap; flex-shrink:0;">＋ 追加</button>
          </div>
        </div>

        <div class="card list-card">
          <div class="list-card-header">
            <h2>買うもの一覧</h2>
            <span class="muted" style="font-size:11px;">未購入 ${uncheckedShop.length} / 全${shopItems.length}件</span>
          </div>
          <div class="list-card-body">
            ${orderedShopItems.map((item: any) => `
              <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:11px 0; border-bottom:1px solid #EDE8EB; opacity:${item.done ? '0.52' : '1'};">
                <button type="button" class="toggle-shop-item" data-id="${item.id}" style="display:flex; align-items:center; gap:10px; flex:1; min-width:0; background:none; border:none; padding:0; text-align:left; cursor:pointer;">
                  <span style="width:24px; height:24px; border-radius:8px; border:2px solid ${item.done ? '#E2556F' : '#D4C8CE'}; background:${item.done ? '#E2556F' : '#fff'}; color:#fff; display:inline-flex; align-items:center; justify-content:center; font-size:13px; font-weight:800; flex-shrink:0;">${item.done ? '✓' : ''}</span>
                  <div style="min-width:0; flex:1;">
                    <div style="font-size:14.5px; font-weight:700; color:#211C1F; ${item.done ? 'text-decoration:line-through;' : ''} word-break:break-word;">${esc(item.name)}</div>
                    <div class="muted" style="font-size:11px; margin-top:2px;">
                      <span style="background:#F7F4F6; border:1px solid #EDE8EB; padding:1px 6px; border-radius:6px;">${esc(item.cat || 'スーパー')}</span>
                      ${item.addedBy ? ` · ${esc(name(item.addedBy))}` : ''}
                    </div>
                  </div>
                </button>
                <button type="button" class="del-shop-item ghost" data-id="${item.id}" style="padding:5px 9px; font-size:12px; color:#C43E57; border-radius:8px; flex-shrink:0;">×</button>
              </div>
            `).join('') || '<p class="muted" style="text-align:center; padding:24px 0;">買い物リストは空です<br><span style="font-size:11px;">AI献立提案からも材料を追加できます</span></p>'}
          </div>
        </div>

        ${checkedShop.length > 0 ? `
          <div class="card" style="background:#FCF8F9; border-color:#F1D9E0;">
            <button id="btnShopToExpense" type="button" class="primary full" style="padding:12px; font-size:13.5px;">💰 買った${checkedShop.length}点を家計簿に記録する</button>
            <button id="btnClearCheckedShop" type="button" class="ghost full" style="margin-top:8px; background:#fff; color:#665C62; font-size:12.5px;">🧹 チェック済みをリストから消去</button>
          </div>
        ` : ''}
      </section>

      <!-- サブ機能⑦：🗂️ ふたりの暮らし情報メモ（AI写真読取対応） -->
      <section id="sec-vault" style="display: none;">
        <div class="section-head">
          <h2 class="section-title">🗂️ 暮らし情報メモ</h2>
          <button id="btnVaultScan" type="button" class="ghost" style="padding:7px 12px; font-size:12px; background:#FCEEF1; color:#C43E57; border-color:#F1D9E0; border-radius:999px; font-weight:700; white-space:nowrap; flex-shrink:0;">📷 写真からAI入力</button>
          <input type="file" id="vaultPhotoInput" accept="image/*" style="display:none;">
        </div>

        <div style="display:flex; flex-wrap:wrap; margin-bottom:10px;">
          ${vaultCats.map(c => `<button type="button" class="chip-btn vault-filter-chip ${vaultFilter === c ? 'selected' : ''}" data-cat="${c}">${c}</button>`).join('')}
        </div>

        <div class="card" style="margin-top: 0;">
          <h2 style="margin-bottom:6px;">新しい情報を保存</h2>
          <div id="vaultScanStatus" class="muted" style="font-size:11.5px; margin-bottom:10px;">Wi-Fiルーター裏面・ゴミ出し表・契約書・保証書の写真から自動入力できます</div>
          <div style="display:flex; gap:6px; margin-bottom:8px;">
            <select id="vaultCat" class="field" style="margin:0; width:136px; flex-shrink:0;">
              ${vaultCats.filter(c => c !== 'すべて').map(c => `<option value="${c}">${c}</option>`).join('')}
            </select>
            <input id="vaultTitle" class="field" placeholder="タイトル (例: 自宅Wi-Fi)" style="margin:0; flex:1; min-width:0;">
          </div>
          <textarea id="vaultContent" class="field" rows="3" placeholder="パスワード・ルール・連絡先・管理番号などを入力" style="resize:vertical; min-height:76px; margin-top:0; margin-bottom:8px;"></textarea>
          <div style="display:flex; align-items:center; gap:8px; margin-bottom:10px;">
            <label class="muted" style="font-size:11.5px; font-weight:700; white-space:nowrap;">期限・更新日(任意)</label>
            <input type="date" id="vaultExpire" class="field" style="margin:0; flex:1;">
          </div>
          <button id="btnAddVault" type="button" class="dark full">☁️ 保存してふたりで共有</button>
        </div>

        <div class="card list-card">
          <div class="list-card-header">
            <h2>保存済みメモ</h2>
            <span class="muted" style="font-size:11px;">${filteredVaultItems.length}件</span>
          </div>
          <div class="list-card-body">
            ${filteredVaultItems.slice().reverse().map((v: any) => {
              let expireHtml = '';
              if (v.expireDate) {
                const diffDays = Math.ceil((new Date(v.expireDate).getTime() - Date.now()) / 86400000);
                const urgent = diffDays <= 30;
                expireHtml = `<span style="font-size:10.5px; font-weight:700; padding:2px 7px; border-radius:6px; background:${urgent ? '#FCEEF1' : '#EEF6FF'}; color:${urgent ? '#C43E57' : '#3B5BDB'};">期限: ${esc(v.expireDate)}${diffDays < 0 ? ' (超過)' : (diffDays <= 30 ? ` (あと${diffDays}日)` : '')}</span>`;
              }
              return `
                <div style="padding:13px 0; border-bottom:1px solid #EDE8EB;">
                  <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px;">
                    <div style="min-width:0; flex:1;">
                      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:5px; margin-bottom:4px;">
                        <span style="font-size:10.5px; font-weight:700; padding:2px 7px; border-radius:6px; background:#F3F0FF; color:#5B46A6;">${esc(v.category || 'その他')}</span>
                        ${expireHtml}
                      </div>
                      <b style="font-size:14.5px; color:#211C1F; word-break:break-word;">${esc(v.title)}</b>
                    </div>
                    <div style="display:flex; gap:5px; flex-shrink:0;">
                      <button type="button" class="copy-vault-btn ghost" data-id="${v.id}" style="padding:4px 9px; font-size:11px; border-radius:8px; background:#fff; color:#211C1F;">📋 コピー</button>
                      <button type="button" class="del-vault-btn ghost" data-id="${v.id}" style="padding:4px 8px; font-size:11px; border-radius:8px; color:#C43E57;">削除</button>
                    </div>
                  </div>
                  <div style="background:#F7F4F6; border:1px solid #EDE8EB; border-radius:10px; padding:9px 11px; font-size:12.5px; color:#211C1F; white-space:pre-wrap; word-break:break-word; line-height:1.55;">${esc(v.content)}</div>
                </div>
              `;
            }).join('') || '<p class="muted" style="text-align:center; padding:24px 0;">まだ暮らし情報メモはありません</p>'}
          </div>
        </div>
      </section>

      <!-- サブ機能⑧：✈️ 旅行・イベント特別予算フォルダ -->
      <section id="sec-trips" style="display: none;">
        <div class="section-head">
          <h2 class="section-title">✈️ 旅行・イベント費</h2>
          <button id="btnToggleNewTrip" type="button" class="primary" style="padding:7px 14px; font-size:12px; border-radius:999px; font-weight:800; white-space:nowrap; flex-shrink:0;">＋ 新規作成</button>
        </div>

        <div id="newTripCard" class="card" style="margin-top:0; display:${trips.length === 0 ? 'block' : 'none'};">
          <h2>新しい旅行・イベントを作成</h2>
          <input id="tripName" class="field" placeholder="イベント名 (例: 沖縄旅行 2泊3日、誕生日デート)" style="margin-bottom:8px;">
          <div style="display:flex; gap:6px; margin-bottom:10px;">
            <input type="date" id="tripDate" class="field" style="margin:0; flex:1;" value="${getToday()}">
            <input type="number" id="tripBudget" class="field" placeholder="目標予算 ¥(任意)" style="margin:0; flex:1;">
          </div>
          <button id="btnCreateTrip" type="button" class="dark full">プロジェクトを作成</button>
        </div>

        ${trips.length > 0 ? `
          <div style="display:flex; flex-wrap:wrap; margin-bottom:10px;">
            ${trips.map((t: any) => `<button type="button" class="chip-btn trip-select-chip ${t.id === activeTrip?.id ? 'selected' : ''}" data-id="${t.id}">✈️ ${esc(t.name)}</button>`).join('')}
          </div>
        ` : ''}

        ${activeTrip ? (() => {
          const tripItems = Array.isArray(activeTrip.items) ? activeTrip.items : [];
          const tripTotal = tripItems.reduce((s: number, it: any) => s + (Number(it.amount) || 0), 0);
          const tripMyPaid = tripItems.filter((it: any) => it.payer_id === uid).reduce((s: number, it: any) => s + (Number(it.amount) || 0), 0);
          const tripPartnerPaid = tripItems.filter((it: any) => it.payer_id !== uid).reduce((s: number, it: any) => s + (Number(it.amount) || 0), 0);
          let myNet = 0;
          tripItems.forEach((it: any) => {
            const amt = Number(it.amount) || 0;
            const split = it.split || 'half';
            let claim = 0;
            if (split === 'half') claim = amt / 2;
            else if (split === 'partner') claim = amt;
            else claim = 0;
            if (it.payer_id === uid) myNet += claim;
            else myNet -= claim;
          });
          const settleAmt = Math.round(Math.abs(myNet));
          const settleLabel = settleAmt === 0
            ? '✨ この旅行の立替はぴったり精算済み！'
            : (myNet > 0
                ? `${esc(partnerName)} → ${esc(myName)} へ ${yen(settleAmt)}`
                : `${esc(myName)} → ${esc(partnerName)} へ ${yen(settleAmt)}`);

          const budget = Number(activeTrip.budget) || 0;
          const budgetPct = budget > 0 ? Math.min(100, Math.round((tripTotal / budget) * 100)) : 0;
          const tripCatMeta: Record<string, { icon: string; color: string }> = {
            '宿泊': { icon: '🏨', color: '#E2556F' },
            '交通': { icon: '🚃', color: '#4A8FE7' },
            '食事': { icon: '🍽️', color: '#F08C4B' },
            '観光・チケット': { icon: '🎡', color: '#845EF7' },
            'お土産': { icon: '🎁', color: '#2EB886' },
            'その他': { icon: '🛍️', color: '#868E96' }
          };
          const catTotals: Record<string, number> = {};
          tripItems.forEach((it: any) => {
            const c = it.category || 'その他';
            catTotals[c] = (catTotals[c] || 0) + (Number(it.amount) || 0);
          });
          const sortedTripCats = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);

          return `
            <div class="hero" style="margin-top:0;">
              <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                <div style="min-width:0;">
                  <div class="hero-label">✈️ ${esc(activeTrip.name)}</div>
                  <div style="font-size:11px; opacity:0.86; margin-top:2px;">${esc(activeTrip.date || '')} · ${tripItems.length}件の支出</div>
                </div>
                <button id="btnDeleteActiveTrip" type="button" style="background:rgba(255,255,255,0.18); border:1px solid rgba(255,255,255,0.28); color:#fff; font-size:11px; font-weight:700; padding:4px 9px; border-radius:8px; cursor:pointer; flex-shrink:0;">削除</button>
              </div>
              <div class="hero-amount" style="margin-top:10px;">${yen(tripTotal)}</div>
              <div class="hero-sub">1人あたり目安：${yen(Math.round(tripTotal / 2))}${budget > 0 ? ` ／ 予算 ${yen(budget)}` : ''}</div>
              ${budget > 0 ? `
                <div style="margin-top:10px;">
                  <div style="display:flex; justify-content:space-between; font-size:11px; font-weight:700; margin-bottom:4px;">
                    <span>予算消化率 ${budgetPct}%</span>
                    <span>${tripTotal <= budget ? `残り ${yen(budget - tripTotal)}` : `オーバー ${yen(tripTotal - budget)}`}</span>
                  </div>
                  <div style="height:7px; border-radius:999px; background:rgba(255,255,255,0.25); overflow:hidden;">
                    <div style="height:100%; width:${budgetPct}%; background:${tripTotal > budget ? '#FFE066' : '#FFFFFF'}; border-radius:999px;"></div>
                  </div>
                </div>
              ` : ''}
              <div class="stat-grid" style="margin-top:14px;">
                <div class="stat-box" style="background:rgba(255,255,255,0.15); border-color:rgba(255,255,255,0.2);">
                  <div class="stat-label" style="color:rgba(255,255,255,0.85);">${esc(myName)} 支払計</div>
                  <div class="stat-val" style="color:#fff;">${yen(tripMyPaid)}</div>
                </div>
                <div class="stat-box" style="background:rgba(255,255,255,0.15); border-color:rgba(255,255,255,0.2);">
                  <div class="stat-label" style="color:rgba(255,255,255,0.85);">${esc(partnerName)} 支払計</div>
                  <div class="stat-val" style="color:#fff;">${yen(tripPartnerPaid)}</div>
                </div>
              </div>
              <div style="margin-top:12px; background:rgba(255,255,255,0.18); border:1px solid rgba(255,255,255,0.26); border-radius:12px; padding:9px 12px; font-size:12.5px; font-weight:800; text-align:center;">
                💰 旅行内精算：${settleLabel}
              </div>
              <button id="btnCopyTripSummary" type="button" class="ghost full" style="margin-top:10px; background:#fff; color:#211C1F; border:none; font-size:12.5px; font-weight:800; padding:10px;">📋 旅行まとめをコピー（LINE用）</button>
            </div>

            ${sortedTripCats.length > 0 ? `
              <div class="card">
                <h2 style="margin-bottom:10px;">カテゴリ別内訳</h2>
                ${sortedTripCats.map(([c, sum]) => {
                  const pct = tripTotal > 0 ? Math.round((sum / tripTotal) * 100) : 0;
                  const meta = tripCatMeta[c] || { icon: '🛍️', color: '#E2556F' };
                  return `
                    <div style="margin-bottom:10px;">
                      <div style="display:flex; justify-content:space-between; font-size:12.5px; font-weight:700; margin-bottom:4px;">
                        <span>${meta.icon} ${esc(c)}</span>
                        <span style="font-variant-numeric:tabular-nums;">${yen(sum)} <span class="muted" style="font-size:11px;">(${pct}%)</span></span>
                      </div>
                      <div style="height:7px; border-radius:999px; background:#F3EEF0; overflow:hidden;">
                        <div style="height:100%; width:${pct}%; background:${meta.color}; border-radius:999px;"></div>
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            ` : ''}

            <div class="card">
              <h2>旅行の支出を追加</h2>
              <div style="display:flex; gap:6px; margin-bottom:8px;">
                <input id="tripExpTitle" class="field" placeholder="内容 (例: ホテル代、レンタカー)" style="margin:0; flex:1; min-width:0;">
                <input id="tripExpAmount" type="number" class="field" placeholder="総額 ¥" style="margin:0; width:108px; flex-shrink:0;">
              </div>
              <div style="display:flex; gap:6px; margin-bottom:8px;">
                <select id="tripExpCat" class="field" style="margin:0; flex:1; min-width:0;">
                  <option value="宿泊">🏨 宿泊</option>
                  <option value="交通">🚃 交通</option>
                  <option value="食事">🍽️ 食事</option>
                  <option value="観光・チケット">🎡 観光・チケット</option>
                  <option value="お土産">🎁 お土産</option>
                  <option value="その他">🛍️ その他</option>
                </select>
                <select id="tripExpPayer" class="field" style="margin:0; flex:1; min-width:0;">
                  ${members.map((m) => `<option value="${m.user_id}" ${m.user_id === uid ? 'selected' : ''}>${esc(name(m.user_id))}が支払う</option>`).join('')}
                </select>
              </div>
              <select id="tripExpSplit" class="field" style="margin-top:0; margin-bottom:10px;">
                <option value="half">折半（50%ずつ負担）</option>
                <option value="partner">相手の分を立て替え（相手100%）</option>
                <option value="mine">支払った人の全額負担（請求なし）</option>
              </select>
              <label style="display:flex; align-items:center; gap:8px; font-size:12px; color:#665C62; font-weight:600; margin-bottom:10px; cursor:pointer;">
                <input type="checkbox" id="tripExpSyncMain" style="width:16px; height:16px; accent-color:#E2556F;">
                <span>メインの家計簿（精算残高）にも自動追加する</span>
              </label>
              <button id="btnAddTripExp" type="button" class="primary full">旅行費を追加する</button>
            </div>

            <div class="card list-card">
              <div class="list-card-header">
                <h2>支出一覧</h2>
                <span class="muted" style="font-size:11px;">${tripItems.length}件</span>
              </div>
              <div class="list-card-body">
                ${tripItems.slice().reverse().map((it: any) => {
                  const meta = tripCatMeta[it.category] || { icon: '🛍️', color: '#E2556F' };
                  const splitText = it.split === 'partner' ? '相手100%' : (it.split === 'mine' ? '全額負担' : '折半');
                  return `
                    <div class="expense">
                      <div class="expense-left">
                        <div class="cat-avatar">${meta.icon}</div>
                        <div style="min-width:0;">
                          <b style="font-size:14px; color:#211C1F; word-break:break-word;">${esc(it.title)}</b>
                          <div class="muted" style="font-size:11px; margin-top:2px;">
                            ${esc(name(it.payer_id))} · ${esc(it.category || 'その他')} · ${splitText}
                          </div>
                        </div>
                      </div>
                      <div class="expense-right">
                        <b style="font-size:15px; font-variant-numeric:tabular-nums;">${yen(it.amount)}</b><br>
                        <button type="button" class="del-trip-exp ghost" data-id="${it.id}" style="color:#C43E57; padding:3px 9px; font-size:11px; margin-top:4px; border-radius:7px;">削除</button>
                      </div>
                    </div>
                  `;
                }).join('') || '<p class="muted" style="text-align:center; padding:20px 0;">まだこの旅行の支出はありません</p>'}
              </div>
            </div>
          `;
        })() : ''}
      </section>

      <!-- メイン④：設定タブ（iOS設定アプリ風の洗練されたグループ設計） -->
      <section id="sec-settings">
        <div class="section-head">
          <h2 class="section-title">設定</h2>
        </div>

        <div class="card" style="margin-top: 0;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
            <h2 style="margin:0;">ペア・招待コード</h2>
            <span style="font-size:11px; font-weight:700; padding:3px 9px; border-radius:999px; background:#F7F4F6; color:#665C62; border:1px solid #EDE8EB;">メンバー ${members.length}/2人</span>
          </div>
          <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; background:#F7F4F6; border:1px solid #EDE8EB; border-radius:14px; padding:12px 14px;">
            <div style="font-size:24px; font-weight:800; letter-spacing:0.12em; color:#211C1F; font-variant-numeric:tabular-nums;">${esc(inviteCode || '------')}</div>
            <button id="copyInviteBtn" type="button" class="ghost" style="background:#fff; color:#211C1F; padding:7px 13px; font-size:12px; border-radius:10px; white-space:nowrap; flex-shrink:0;">コピー</button>
          </div>
        </div>

        <div class="card">
          <h2>サブスク・定額の管理</h2>
          <p class="muted" style="font-size:11.5px; margin-top:-4px; margin-bottom:12px;">指定日の0時以降に自動追加されます。「月末」は30日・28日の月も自動調整します。</p>
          <div id="subsList" style="margin-bottom: 12px;">
            ${subs.map((s:any) => `<div style="display:flex; justify-content:space-between; align-items:center; padding: 10px 0; border-bottom:1px solid #EDE8EB; gap:8px;"><div style="min-width:0; flex:1;"><b style="font-size:14px; color:#211C1F;">${esc(s.title)}</b><div class="muted" style="font-size:11.5px; margin-top:2px;">${yen(s.amount)} · 毎月${fmtSubDate(s.date)} · ${esc(name(s.payer_id))}</div></div><button class="del-sub ghost" data-id="${s.id}" style="color:#C43E57; padding:5px 10px; font-size:11.5px; border-radius:8px; flex-shrink:0;">削除</button></div>`).join('') || '<p class="muted" style="text-align:center; padding: 10px 0;">登録されていません</p>'}
          </div>
          <div class="settings-subpanel" style="margin-bottom:0;">
            <label class="field-label" style="margin-bottom:6px;">新しいサブスクを登録</label>
            <div style="display:flex; gap:6px;">
              <input id="subTitle" class="field" placeholder="名前 (例: 家賃)" style="margin:0; flex:1; background:#fff; min-width:0;">
              <input id="subAmount" type="number" class="field" placeholder="金額" style="margin:0; width:96px; background:#fff; flex-shrink:0;">
            </div>
            <div style="display:flex; gap:6px; margin-top:8px;">
              <select id="subDate" class="field" style="margin:0; width:124px; background:#fff; flex-shrink:0;">
                <option value="last">毎月 月末</option>
                ${Array.from({length: 31}, (_, i) => i + 1).map(d => `<option value="${d}">毎月 ${d}日</option>`).join('')}
              </select>
              <select id="subPayer" class="field" style="margin:0; flex:1; background:#fff; min-width:0;">
                ${members.map((m) => `<option value="${m.user_id}" ${m.user_id === uid ? 'selected' : ''}>${esc(name(m.user_id))}が支払う</option>`).join('')}
              </select>
            </div>
            <button id="addSubBtn" class="dark full" style="margin-top:10px;">登録する</button>
          </div>
        </div>

        <div class="card">
          <h2>プロフィール設定</h2>
          <div style="display:flex; gap:8px; align-items:center;">
            <input id="myName" class="field" style="margin:0; flex:1; min-width:0;" value="${esc(myName)}" placeholder="あなたの名前">
            <button id="updateNameBtn" class="dark" style="padding:11px 16px; white-space:nowrap; flex-shrink:0;">更新</button>
          </div>
        </div>

        <!-- 🔐 管理者モード -->
        <div class="card" style="${isAdminMode ? 'border-color:#E2556F;' : ''}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <div style="min-width:0; flex:1;">
              <h2 style="margin:0; font-size:15px; color:#211C1F; white-space:nowrap;">🛠️ 管理者モード</h2>
              <div class="muted" style="font-size:11px; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">完全削除・部屋名変更・メンテナンス</div>
            </div>
            <button id="toggleAdminModeBtn" class="${isAdminMode ? 'primary' : 'ghost'}" style="padding:8px 14px; font-size:12px; border-radius:10px; white-space:nowrap; flex-shrink:0;">
              ${isAdminMode ? '閉じる' : '🔐 開く'}
            </button>
          </div>

          ${isAdminMode ? (() => {
            const deletedCount = expenses.filter(e => typeof e.title === 'string' && e.title.startsWith('[削除済]')).length;
            const adminTargetExps = expenses
              .slice()
              .sort((a, b) => new Date(b.created_at || b.expense_date).getTime() - new Date(a.created_at || a.expense_date).getTime())
              .filter(e => adminFilter === 'all' ? true : (typeof e.title === 'string' && e.title.startsWith('[削除済]')));

            return `
              <div style="border-top: 1px solid #EDE8EB; margin-top: 14px; padding-top: 14px;">

                <!-- 1. 履歴の完全削除 -->
                <div class="settings-subpanel">
                  <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                    <b style="font-size:13px; color:#211C1F;">🗑️ 支出データの完全削除</b>
                    <span class="muted" style="font-size:11px;">全${expenses.length}件 (削除済:${deletedCount})</span>
                  </div>
                  <p class="muted" style="font-size:11px; margin-top:0; margin-bottom:8px;">データベースから完全に消去します（元に戻せません）。</p>

                  <div style="display:flex; gap:6px; margin-bottom:8px;">
                    <button type="button" class="admin-filter-btn ghost" data-filter="all" style="flex:1; padding:7px 8px; font-size:11px; border-radius:9px; ${adminFilter === 'all' ? 'background:#211C1F; color:#fff; border-color:#211C1F;' : 'background:#fff;'}">すべて (${expenses.length})</button>
                    <button type="button" class="admin-filter-btn ghost" data-filter="deleted" style="flex:1; padding:7px 8px; font-size:11px; border-radius:9px; ${adminFilter === 'deleted' ? 'background:#211C1F; color:#fff; border-color:#211C1F;' : 'background:#fff;'}">[削除済] (${deletedCount})</button>
                  </div>

                  ${deletedCount > 0 ? `
                    <button id="btnPurgeAllDeleted" type="button" class="ghost full" style="background:#FCEEF1; color:#C43E57; border-color:#F1D9E0; font-size:12px; padding:9px; border-radius:10px; margin-bottom:8px;">
                      🧹 [削除済] (${deletedCount}件) をまとめて完全消去
                    </button>
                  ` : ''}

                  <div style="max-height:210px; overflow-y:auto; border:1px solid #EDE8EB; border-radius:10px; padding:4px 10px; margin-bottom:8px; background:#fff;">
                    ${adminTargetExps.map(e => {
                      const isDel = typeof e.title === 'string' && e.title.startsWith('[削除済]');
                      const cleanTitle = isDel ? e.title.replace('[削除済] ', '').split('::').slice(1).join('::') : e.title;
                      const checked = adminSelectedExpIds.includes(e.id) ? 'checked' : '';
                      return `
                        <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid #EDE8EB; font-size:12px; gap:6px;">
                          <label style="display:flex; align-items:center; gap:7px; flex:1; cursor:pointer; overflow:hidden;">
                            <input type="checkbox" class="admin-exp-check" data-id="${e.id}" ${checked} style="width:16px; height:16px; accent-color:#E2556F; flex-shrink:0;">
                            <div style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                              ${isDel ? '<span class="deleted-badge">削除済</span>' : ''}
                              <b>${esc(cleanTitle)}</b>
                              <span class="muted" style="font-size:10px;">(${esc(name(e.payer_id))})</span>
                            </div>
                          </label>
                          <div style="display:flex; align-items:center; gap:6px; white-space:nowrap; flex-shrink:0;">
                            <b style="color:${isDel ? '#988D93' : '#211C1F'}; font-variant-numeric:tabular-nums;">${yen(e.amount)}</b>
                            <button type="button" class="admin-hard-del-one ghost" data-id="${e.id}" style="padding:3px 8px; font-size:10.5px; background:#FCEEF1; color:#C43E57; border-color:#F1D9E0; border-radius:6px;">消去</button>
                          </div>
                        </div>
                      `;
                    }).join('') || '<div class="muted" style="text-align:center; padding:14px; font-size:12px;">対象の履歴がありません</div>'}
                  </div>

                  <div style="display:flex; gap:6px;">
                    <button id="btnAdminSelectAll" type="button" class="ghost" style="background:#fff; padding:8px 10px; font-size:11px; border-radius:9px; white-space:nowrap;">全選択</button>
                    <button id="btnAdminDeleteSelected" type="button" class="primary" style="flex:1; padding:8px 12px; font-size:12px; border-radius:9px;">選択項目 (${adminSelectedExpIds.length}件) を完全削除</button>
                  </div>
                </div>

                <!-- 2. 削除済みログ非表示 -->
                <div class="settings-subpanel">
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <div style="min-width:0; flex:1;">
                      <b style="font-size:13px; color:#211C1F;">👁️ [削除済]ログをタイムラインから隠す</b>
                      <div class="muted" style="font-size:11px; margin-top:2px;">通常削除した薄いログを非表示にします</div>
                    </div>
                    <button id="btnToggleHideDeleted" type="button" class="${hideDeletedInTimeline ? 'primary' : 'ghost'}" style="padding:7px 12px; font-size:11.5px; border-radius:9px; white-space:nowrap; flex-shrink:0; ${!hideDeletedInTimeline ? 'background:#fff;' : ''}">
                      ${hideDeletedInTimeline ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>

                <!-- 3. 部屋名変更 -->
                <div class="settings-subpanel">
                  <b style="font-size:13px; color:#211C1F; display:block; margin-bottom:6px;">🏠 部屋名の変更</b>
                  <div style="display:flex; gap:6px;">
                    <input id="adminPairName" class="field" style="margin:0; flex:1; background:#fff; min-width:0;" value="${esc(pairName)}" placeholder="ふたりの家計">
                    <button id="btnUpdatePairName" type="button" class="dark" style="padding:0 14px; font-size:12px; white-space:nowrap; flex-shrink:0;">変更</button>
                  </div>
                </div>

                <!-- 4. サブスク再判定 -->
                <div class="settings-subpanel">
                  <b style="font-size:13px; color:#211C1F; display:block; margin-bottom:4px;">🔄 サブスク自動追加の再実行</b>
                  <div class="muted" style="font-size:11px; margin-bottom:8px;">今月の自動追加フラグをリセットして再判定します。</div>
                  <button id="btnResetSubFlags" type="button" class="ghost full" style="background:#fff; font-size:12px; padding:9px; border-radius:9px;">フラグをリセットして再実行</button>
                </div>

                <!-- 5. CSV・キャッシュ -->
                <div class="settings-subpanel">
                  <b style="font-size:13px; color:#211C1F; display:block; margin-bottom:8px;">📦 データ書き出し・キャッシュ</b>
                  <div style="display:flex; gap:6px;">
                    <button id="btnExportCsv" type="button" class="ghost" style="flex:1; background:#fff; font-size:12px; padding:9px; border-radius:9px;">📥 CSV出力</button>
                    <button id="btnClearLocalCache" type="button" class="ghost" style="flex:1; background:#fff; font-size:12px; padding:9px; border-radius:9px;">🧹 キャッシュ再構築</button>
                  </div>
                </div>

                <!-- 6. 一括初期化 -->
                <div style="background:#FCF4F6; border:1px solid #F1D9E0; border-radius:14px; padding:13px;">
                  <b style="font-size:13px; color:#C43E57; display:block; margin-bottom:8px;">⚠️ 全データの一括初期化</b>
                  <button id="delAllBtn" class="ghost full" style="color:#C43E57; background:#fff; border-color:#F1D9E0; margin-bottom: 8px; font-size:12px; padding:10px;">すべての支出・精算履歴を完全に削除</button>
                  <button id="resetUtilsBtn" class="ghost full" style="color:#C43E57; background:#fff; border-color:#F1D9E0; font-size:12px; padding:10px;">水道代・光熱費の記録をすべて削除</button>
                </div>
              </div>
            `;
          })() : ''}
        </div>

        <button id="out" class="ghost full" style="background:#fff; color:#665C62; margin-top: 6px; padding: 13px;">ログアウト</button>

        <div style="text-align: center; margin-top: 24px; font-size: 11px; color: #988D93; font-weight: 600;">
          PairPocket v1.31.0
        </div>
      </section>

      <nav class="tabs">
        <button data-tab="entry">
          <span class="tab-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg></span>
          <span>入力</span>
        </button>
        <button data-tab="home">
          <span class="tab-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10h14l-4-4"/><path d="M17 14H3l4 4"/></svg></span>
          <span>精算</span>
        </button>
        <button data-tab="history">
          <span class="tab-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h8"/></svg></span>
          <span>履歴</span>
        </button>
        <button data-tab="settings">
          <span class="tab-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span>
          <span>設定</span>
        </button>
      </nav>

      <!-- モーダル1：支出の編集 -->
      <div id="editModal" class="modal-backdrop">
        <div class="modal-sheet">
          <h2 style="margin-top: 0; font-size: 18px;">支出を編集</h2>
          <input type="hidden" id="editId">
          <label class="field-label">金額</label>
          <div class="money" style="margin-bottom: 14px;">
            <span>¥</span>
            <input type="number" id="editAmount" style="margin:0;">
          </div>
          <label class="field-label">内容</label>
          <input id="editTitle" class="field">
          <label class="field-label">カテゴリー</label>
          <select id="editCat" class="field">
            <option value="">カテゴリーなし</option>
            ${['食費', '外食', '生活', '家賃', '光熱費', '交通', '娯楽', '旅行', 'その他'].map(x => `<option value="${x}">${x}</option>`).join('')}
          </select>
          <label class="field-label">日付</label>
          <input type="date" id="editDate" class="field">
          <label class="field-label">立て替えた人</label>
          <select id="editPayer" class="field" style="margin-bottom: 18px;">
            ${members.map((m) => `<option value="${m.user_id}">${esc(name(m.user_id))}</option>`).join('')}
          </select>
          <div style="display: flex; gap: 10px;">
            <button id="closeEditBtn" class="ghost full">キャンセル</button>
            <button id="saveEditBtn" class="primary full">保存する</button>
          </div>
        </div>
      </div>

      <!-- モーダル2：レシート仕分け -->
      <div id="receiptModal" class="modal-backdrop">
        <div class="modal-sheet" style="overflow: hidden;">
          <h2 style="margin-top: 0; font-size: 18px;">レシート仕分け</h2>
          <div id="receiptLoading" style="text-align: center; padding: 36px 0; color: #665C62; font-weight: 700; font-size: 15px;">
            <div style="font-size: 36px; margin-bottom: 12px;">📷</div>
            AIでレシートを読み取り中…
          </div>
          <div id="receiptItemsWrap" style="display: none; flex: 1; overflow-y: auto; margin-bottom: 14px;">
            <p class="muted" style="margin-top: 0; font-size: 11px;">品目ごとに負担割合をタップで切り替えできます。</p>
            <div id="receiptItemsList"></div>
          </div>
          <div id="receiptFooter" style="display: none; border-top: 1px solid #EDE8EB; padding-top: 12px;">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px;">
              <span style="font-size: 12px; font-weight: 700; color: #665C62; white-space: nowrap;">AI自動カテゴリ</span>
              <select id="receiptAutoCat" class="field" style="margin: 0; width: 146px; padding: 7px 10px; font-size: 12.5px; font-weight: 700;">
                ${['食費', '外食', '生活', '家賃', '光熱費', '交通', '娯楽', '旅行', 'その他'].map(x => `<option value="${x}" ${(pendingReceiptCategory || '食費') === x ? 'selected' : ''}>${x}</option>`).join('')}
              </select>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
              <span style="font-weight: 700; color: #665C62; font-size: 13px;">相手への請求額</span>
              <b id="receiptTotalAmount" style="color: #E2556F; font-size: 24px; font-variant-numeric:tabular-nums;">¥0</b>
            </div>
            <div style="display: flex; gap: 10px;">
              <button id="closeReceiptBtn" class="ghost full">キャンセル</button>
              <button id="applyReceiptBtn" class="primary full">決定して反映</button>
            </div>
          </div>
        </div>
      </div>

      <!-- モーダル2.5：履歴詳細 -->
      <div id="receiptDetailModal" class="modal-backdrop">
        <div class="modal-sheet" style="overflow: hidden;">
          <h2 id="receiptDetailTitle" style="margin-top: 0; margin-bottom: 4px; font-size: 17px;">内訳詳細</h2>
          <div id="receiptDetailMeta" class="muted" style="font-size: 11.5px; margin-bottom: 12px;"></div>
          <div id="receiptDetailList" style="flex: 1; overflow-y: auto; border-top: 1px solid #EDE8EB; padding-top: 8px; margin-bottom: 12px;"></div>
          <div id="receiptDetailSummary" style="background: #F7F4F6; border: 1px solid #EDE8EB; border-radius: 14px; padding: 12px; margin-bottom: 14px;"></div>
          <button id="closeReceiptDetailBtn" class="primary full">閉じる</button>
        </div>
      </div>

      <!-- モーダル3：🪄 AI文章・音声入力 -->
      <div id="smartInputModal" class="modal-backdrop">
        <div class="modal-sheet">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; gap: 8px;">
            <h2 style="margin: 0; font-size: 17px;">🪄 AI文章・音声入力</h2>
            <button id="btnVoiceInput" type="button" class="ghost" style="padding: 6px 12px; font-size: 12px; background: #FCEEF1; color: #C43E57; border-color: #F1D9E0; border-radius: 999px; white-space: nowrap;">🎙️ マイクで話す</button>
          </div>
          <p class="muted" style="margin-top: 0; font-size: 11.5px;">複数の支払いをまとめて文章や音声で入力できます。</p>
          <textarea id="smartInputText" class="field" rows="3" placeholder="例：私がランチ2400円払って割り勘。相手がガソリン代3600円出して割り勘。" style="resize: none;"></textarea>
          <button id="btnRunSmartParse" class="dark full" style="margin-bottom: 12px;">AIで解析する</button>
          
          <div id="smartInputPreview" style="display: none; border-top: 1px solid #EDE8EB; padding-top: 12px; margin-bottom: 12px;"></div>

          <div style="display: flex; gap: 10px;">
            <button id="closeSmartInputBtn" class="ghost full">閉じる</button>
            <button id="applySmartInputBtn" class="primary full" style="display: none;">一括で登録する</button>
          </div>
        </div>
      </div>

      <!-- モーダル4：📊 AI家計簿アナリスト -->
      <div id="aiReportModal" class="modal-backdrop">
        <div class="modal-sheet">
          <h2 style="margin-top: 0; font-size: 17px;">🤖 AI家計診断レポート</h2>
          <div id="aiReportContent" style="font-size: 13.5px; line-height: 1.75; color: #211C1F; margin-bottom: 16px;"></div>
          <button id="closeAiReportBtn" class="primary full">閉じる</button>
        </div>
      </div>
    </main>
  `;

  wire(stateObj, myName, partnerName, partnerMember?.user_id || uid, filteredExpenses, name);
  setTab(currentTab); 
  showCalc();
  updateOnlineBadges();
  renderMiniGameTabs();

  if (isInitial && currentTab === 'entry') {
    setTimeout(() => q('#amount')?.focus(), 100);
  }
}

function renderSchedCal() {
  const container = q('#schedCalGrid');
  if(!container) return;
  const firstDay = new Date(schedCalYear, schedCalMonth, 1).getDay();
  const lastDate = new Date(schedCalYear, schedCalMonth + 1, 0).getDate();

  let html = '';
  for(let i=0; i<firstDay; i++) html += `<div></div>`;
  for(let d=1; d<=lastDate; d++) {
    const dateStr = `${schedCalYear}-${String(schedCalMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const isSel = schedSelectedDates.includes(dateStr);
    const bg = isSel ? '#ff8fa3' : '#fff';
    const col = isSel ? '#fff' : '#3e3438';
    const border = isSel ? '#ff8fa3' : '#f0dfe4';
    const shadow = isSel ? '0 2px 6px rgba(255,143,163,0.4)' : 'none';
    html += `<div class="cal-day" data-date="${dateStr}" style="background:${bg}; color:${col}; border:1px solid ${border}; box-shadow:${shadow}; padding:10px 0; text-align:center; border-radius:10px; cursor:pointer; font-weight:bold; transition:0.2s;">${d}</div>`;
  }
  container.innerHTML = html;

  document.querySelectorAll('.cal-day').forEach((el: any) => {
    el.onclick = () => {
      const dt = el.dataset.date;
      if (schedSelectedDates.includes(dt)) {
        schedSelectedDates = schedSelectedDates.filter(x => x !== dt);
      } else {
        schedSelectedDates.push(dt);
      }
      renderSchedCal();
    };
  });
  if(q('#schedCalMonthLabel')) q('#schedCalMonthLabel').textContent = `${schedCalYear}年 ${schedCalMonth+1}月`;
}

function renderSchedUI() {
  if(q('#wrapMulti')) q('#wrapMulti').style.display = schedMode === 'multi' ? 'block' : 'none';
  if(q('#wrapSpan')) q('#wrapSpan').style.display = schedMode === 'span' ? 'block' : 'none';
  
  const btnMulti = q('#btnModeMulti');
  const btnSpan = q('#btnModeSpan');
  if(btnMulti && btnSpan) {
    if(schedMode === 'multi') {
      btnMulti.className = 'sched-mode-btn active';
      btnSpan.className = 'sched-mode-btn inactive';
    } else {
      btnMulti.className = 'sched-mode-btn inactive';
      btnSpan.className = 'sched-mode-btn active';
    }
  }
  if(schedMode === 'multi') renderSchedCal();
}

// ★ ミニゲームタブ切り替え＆描画統括
function renderMiniGameTabs() {
  const myName = members.find(m => m.user_id === uid)?.profiles?.display_name || '自分';
  const partnerName = members.find(m => m.user_id !== uid)?.profiles?.display_name || '相手';

  const modes: { key: typeof miniGameMode; wrap: string; btn: string }[] = [
    { key: 'sync', wrap: '#wrapGameSync', btn: '#btnGameSync' },
    { key: 'timer', wrap: '#wrapGameTimer', btn: '#btnGameTimer' },
    { key: 'balloon', wrap: '#wrapGameBalloon', btn: '#btnGameBalloon' },
    { key: 'ttt', wrap: '#wrapGameTtt', btn: '#btnGameTtt' },
    { key: 'quiz', wrap: '#wrapGameQuiz', btn: '#btnGameQuiz' },
    { key: 'bomb', wrap: '#wrapGameBomb', btn: '#btnGameBomb' },
    { key: 'react', wrap: '#wrapGameReact', btn: '#btnGameReact' },
  ];

  modes.forEach(m => {
    if (q(m.wrap)) q(m.wrap).style.display = miniGameMode === m.key ? 'block' : 'none';
    if (q(m.btn)) q(m.btn).className = `sched-mode-btn ${miniGameMode === m.key ? 'active' : 'inactive'}`;
  });

  if (miniGameMode === 'sync') renderSyncGame(myName, partnerName);
  else if (miniGameMode === 'timer') renderTimerChallenge(myName, partnerName);
  else if (miniGameMode === 'balloon') renderBalloonGame(myName, partnerName);
  else if (miniGameMode === 'ttt') renderTttGame(myName, partnerName);
  else if (miniGameMode === 'bomb') {
    if (bombTiles.length === 0) initBombGame(false);
    else renderBombGame();
  } else if (miniGameMode === 'quiz' && currentQuiz) {
    renderQuizArea(myName, partnerName);
  }
}

// ==========================================
// ゲーム①（新）：💞 以心伝心チャレンジ（AIシンクロ採点）
// ==========================================
// ゲーム①：💞 以心伝心チャレンジ（AIシンクロ採点）
// ==========================================
function renderSyncGame(myName: string, partnerName: string) {
  const area = q('#syncGameArea');
  if (!area) return;

  const presets = [
    '今一番食べたいものは？',
    '次の休みに行きたい場所は？',
    'ふたりの思い出の場所といえば？',
    '100万円当たったら何に使う？',
    '相手のチャームポイントは？',
    '最後の晩餐に何を食べる？'
  ];

  area.innerHTML = `
    <div style="margin-bottom:12px;">
      <div style="font-weight:800; font-size:15px; color:#211C1F; margin-bottom:3px;">💞 以心伝心チャレンジ</div>
      <div class="muted" style="font-size:11.5px;">同じお題にそれぞれ秘密で回答！AIがふたりのシンクロ率を採点します。</div>
    </div>

    <div style="margin-bottom:10px;">
      ${presets.map(t => `<span class="chip-btn sync-topic-chip" data-topic="${esc(t)}">${esc(t)}</span>`).join('')}
    </div>

    <div style="display:flex; gap:6px; margin-bottom:14px;">
      <input id="syncTopicInput" class="field" style="margin:0; flex:1; min-width:0;" value="${esc(syncTopic)}" placeholder="お題を入力">
      <button id="btnSetSyncTopic" class="dark" style="padding:0 13px; font-size:12px; white-space:nowrap; flex-shrink:0;">お題変更</button>
    </div>

    <div style="background:#FCF8F9; border:1px solid #F1D9E0; border-radius:14px; padding:13px; margin-bottom:14px; text-align:center;">
      <div class="muted" style="font-size:10.5px; font-weight:700;">現在のお題</div>
      <div style="font-size:15.5px; font-weight:800; color:#211C1F; margin-top:4px;">「${esc(syncTopic)}」</div>
    </div>

    <!-- 1人目の回答 -->
    <div style="background:#F7F4F6; border:1px solid #EDE8EB; border-radius:14px; padding:12px; margin-bottom:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <b style="font-size:13px; color:#E2556F;">${esc(myName)} の回答</b>
        <span style="font-size:11px; font-weight:700; color:${syncMyAns ? '#1F6E50' : '#988D93'};">${syncMyAns ? '🔒 入力済み' : '未入力'}</span>
      </div>
      <div style="display:flex; gap:6px;">
        <input id="syncMyAnsInput" class="field" style="margin:0; flex:1; background:#fff; min-width:0;" type="${syncMyAns && !syncRevealed ? 'password' : 'text'}" value="${esc(syncMyAns)}" placeholder="秘密で答えを入力...">
        <button id="btnLockSyncAns" class="primary" style="padding:0 14px; font-size:12px; white-space:nowrap; flex-shrink:0;">決定</button>
      </div>
    </div>

    <!-- 2人目の回答 -->
    <div style="background:#F7F4F6; border:1px solid #EDE8EB; border-radius:14px; padding:12px; margin-bottom:12px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <b style="font-size:13px; color:#4A7FA7;">${esc(partnerName)} の回答</b>
        <span style="font-size:11px; font-weight:700; color:${syncPartnerAns ? '#1F6E50' : '#988D93'};">${syncPartnerAns ? '🔒 入力済み' : '未入力'}</span>
      </div>
      <div style="display:flex; gap:6px;">
        <input id="syncPartnerLocalInput" class="field" style="margin:0; flex:1; background:#fff; min-width:0;" type="${syncPartnerAns && !syncRevealed ? 'password' : 'text'}" value="${esc(syncPartnerAns)}" placeholder="秘密で答えを入力...">
        <button id="btnLockPartnerLocalAns" class="dark" style="padding:0 14px; font-size:12px; white-space:nowrap; flex-shrink:0;">決定</button>
      </div>
    </div>

    ${syncMyAns && syncPartnerAns && !syncRevealed ? `
      <button id="btnRunSyncJudge" class="primary full" style="padding:13px; font-size:14px;">AIでシンクロ率を採点する</button>
    ` : ''}

    ${syncResultHtml ? `
      <div style="margin-top:12px; background:#FCF4F6; border:1.5px solid #F1D9E0; border-radius:16px; padding:16px; text-align:center;">
        ${syncResultHtml}
      </div>
    ` : ''}
  `;

  area.querySelectorAll('.sync-topic-chip').forEach((chip: any) => {
    chip.onclick = () => {
      syncTopic = chip.dataset.topic;
      syncMyAns = '';
      syncPartnerAns = '';
      syncResultHtml = '';
      syncRevealed = false;
      syncJudging = false;
      renderSyncGame(myName, partnerName);
      pushGamePatch({ mode: 'sync', sync_topic: syncTopic, sync_answers: {}, sync_result_html: '', sync_revealed: false, sync_score: 0 });
    };
  });

  q('#btnSetSyncTopic')?.addEventListener('click', () => {
    const t = val('#syncTopicInput').trim();
    if (!t) return;
    syncTopic = t;
    syncMyAns = '';
    syncPartnerAns = '';
    syncResultHtml = '';
    syncRevealed = false;
    syncJudging = false;
    renderSyncGame(myName, partnerName);
    pushGamePatch({ mode: 'sync', sync_topic: syncTopic, sync_answers: {}, sync_result_html: '', sync_revealed: false, sync_score: 0 });
  });

  q('#btnLockSyncAns')?.addEventListener('click', () => {
    const a = val('#syncMyAnsInput').trim();
    if (!a) return showToast('回答を入力してください', true);
    syncMyAns = a;
    renderSyncGame(myName, partnerName);
    pushGamePatch({ mode: 'sync', sync_topic: syncTopic }, 'sync_answers', a);
    if (syncMyAns && syncPartnerAns && !syncRevealed) {
      evaluateSyncGame(myName, partnerName, true);
    } else {
      showToast('回答をロックしました');
    }
  });

  q('#btnLockPartnerLocalAns')?.addEventListener('click', () => {
    const a = val('#syncPartnerLocalInput').trim();
    if (!a) return showToast('回答を入力してください', true);
    syncPartnerAns = a;
    renderSyncGame(myName, partnerName);
    if (syncMyAns && syncPartnerAns && !syncRevealed) {
      evaluateSyncGame(myName, partnerName, true);
    } else {
      showToast('回答をロックしました');
    }
  });

  q('#btnRunSyncJudge')?.addEventListener('click', () => {
    evaluateSyncGame(myName, partnerName, true);
  });
}

async function evaluateSyncGame(myName: string, partnerName: string, syncToRemote = true) {
  if (syncJudging) return;
  syncJudging = true;
  syncRevealed = true;
  syncResultHtml = `<div style="padding:12px; color:#665C62; font-weight:700;">AIがふたりのシンクロ率を判定中…</div>`;
  renderSyncGame(myName, partnerName);

  try {
    const prompt = `カップルの以心伝心ゲームの審判として、以下の2人の回答のシンクロ率(0〜100の整数)と面白い講評をJSONのみ出力せよ。
お題: 「${syncTopic}」
${myName}の回答: 「${syncMyAns}」
${partnerName}の回答: 「${syncPartnerAns}」
出力形式: {"score":85,"title":"ほぼ以心伝心！","comment":"2人とも麺類気分でバッチリ！"}`;

    const resText = await callGeminiAPI([{ text: prompt }], true);
    const data = JSON.parse(resText);
    syncScore = Number(data.score) || 0;
    syncResultHtml = `
      <div class="muted" style="font-size:11.5px; font-weight:700;">ふたりのシンクロ率</div>
      <div style="font-size:38px; font-weight:800; color:#E2556F; margin:4px 0; font-variant-numeric:tabular-nums;">${syncScore}%</div>
      <div style="font-size:15px; font-weight:800; color:#211C1F; margin-bottom:10px;">${esc(data.title || '')}</div>
      <div style="display:flex; gap:8px; margin-bottom:10px; text-align:left;">
        <div style="flex:1; background:#fff; padding:9px 10px; border-radius:10px; border:1px solid #EDE8EB;">
          <div style="font-size:10px; color:#E2556F; font-weight:700;">${esc(myName)}</div>
          <div style="font-size:13px; font-weight:700; color:#211C1F; margin-top:2px;">${esc(syncMyAns)}</div>
        </div>
        <div style="flex:1; background:#fff; padding:9px 10px; border-radius:10px; border:1px solid #EDE8EB;">
          <div style="font-size:10px; color:#4A7FA7; font-weight:700;">${esc(partnerName)}</div>
          <div style="font-size:13px; font-weight:700; color:#211C1F; margin-top:2px;">${esc(syncPartnerAns)}</div>
        </div>
      </div>
      <div style="font-size:13px; color:#665C62; line-height:1.55;">${esc(data.comment || '')}</div>
    `;
  } catch {
    const exact = syncMyAns.trim() === syncPartnerAns.trim();
    syncScore = exact ? 100 : 50;
    syncResultHtml = `
      <div style="font-size:30px; font-weight:800; color:#E2556F;">${syncScore}%</div>
      <div style="font-size:13px; margin-top:6px;">${esc(myName)}: 「${esc(syncMyAns)}」 / ${esc(partnerName)}: 「${esc(syncPartnerAns)}」</div>
    `;
  } finally {
    syncJudging = false;
  }

  renderSyncGame(myName, partnerName);
  if (syncToRemote) {
    pushGamePatch({ mode: 'sync', sync_result_html: syncResultHtml, sync_revealed: true, sync_score: syncScore });
  }
}

// ==========================================
// ゲーム②：⏱️ 体内時計 10.00秒ピタリ止めバトル
// ==========================================
function startTimerChallengeLocal(syncToRemote = true) {
  if (timerAnimId) cancelAnimationFrame(timerAnimId);
  timerGameState = 'running';
  timerStartAt = performance.now();
  timerMyTime = null;
  timerPartnerTime = null;

  if (syncToRemote) {
    lastTimerRoundId = Date.now();
    pushGamePatch({ mode: 'timer', timer_round_id: lastTimerRoundId, timer_stops: {} });
  }

  const myName = members.find(m => m.user_id === uid)?.profiles?.display_name || '自分';
  const partnerName = members.find(m => m.user_id !== uid)?.profiles?.display_name || '相手';
  renderTimerChallenge(myName, partnerName);

  const tick = () => {
    if (timerGameState !== 'running') return;
    const elapsed = (performance.now() - timerStartAt) / 1000;
    const disp = q('#timerClockDisplay');
    if (disp) {
      if (elapsed < 3.0) {
        disp.textContent = `${elapsed.toFixed(2)} 秒`;
        disp.style.color = '#211C1F';
      } else {
        disp.textContent = '??.?? 秒';
        disp.style.color = '#E2556F';
      }
    }
    if (elapsed < 25 && (timerMyTime === null || timerPartnerTime === null)) {
      timerAnimId = requestAnimationFrame(tick);
    } else if (timerMyTime !== null && timerPartnerTime !== null) {
      timerGameState = 'done';
      renderTimerChallenge(myName, partnerName);
    }
  };
  timerAnimId = requestAnimationFrame(tick);
}

function renderTimerChallenge(myName: string, partnerName: string) {
  const area = q('#timerGameArea');
  if (!area) return;

  const bothDone = timerMyTime !== null && timerPartnerTime !== null;
  if (bothDone) timerGameState = 'done';

  let resultHtml = '';
  if (timerMyTime !== null || timerPartnerTime !== null) {
    const myDiff = timerMyTime !== null ? Math.abs(timerMyTime - 10.0) : 999;
    const pDiff = timerPartnerTime !== null ? Math.abs(timerPartnerTime - 10.0) : 999;
    let winnerBanner = '';
    if (bothDone) {
      if (Math.abs(myDiff - pDiff) < 0.005) winnerBanner = '🎉 奇跡の同タイム引き分け！';
      else if (myDiff < pDiff) winnerBanner = `🏆 ${esc(myName)} の勝ち！（誤差 ${myDiff.toFixed(2)}秒）`;
      else winnerBanner = `🏆 ${esc(partnerName)} の勝ち！（誤差 ${pDiff.toFixed(2)}秒）`;
    }

    resultHtml = `
      <div style="display:flex; gap:8px; margin-top:14px;">
        <div style="flex:1; background:#FCF4F6; border:1px solid #F1D9E0; border-radius:12px; padding:10px;">
          <div style="font-size:11px; color:#E2556F; font-weight:700;">${esc(myName)}</div>
          <div style="font-size:17px; font-weight:800; color:#211C1F; margin-top:2px; font-variant-numeric:tabular-nums;">
            ${timerMyTime !== null ? (bothDone ? `${timerMyTime.toFixed(2)}秒` : '🔒 ストップ済') : '計測中…'}
          </div>
          ${bothDone && timerMyTime !== null ? `<div class="muted" style="font-size:11px;">誤差 ${myDiff.toFixed(2)}秒</div>` : ''}
        </div>
        <div style="flex:1; background:#F2F6FA; border:1px solid #D5E4F0; border-radius:12px; padding:10px;">
          <div style="font-size:11px; color:#4A7FA7; font-weight:700;">${esc(partnerName)}</div>
          <div style="font-size:17px; font-weight:800; color:#211C1F; margin-top:2px; font-variant-numeric:tabular-nums;">
            ${timerPartnerTime !== null ? (bothDone ? `${timerPartnerTime.toFixed(2)}秒` : '🔒 ストップ済') : '計測中…'}
          </div>
          ${bothDone && timerPartnerTime !== null ? `<div class="muted" style="font-size:11px;">誤差 ${pDiff.toFixed(2)}秒</div>` : ''}
        </div>
      </div>
      ${winnerBanner ? `<div style="margin-top:12px; padding:12px; background:#FCF4F6; border:1.5px solid #E2556F; border-radius:12px; font-weight:800; font-size:15px; color:#C43E57;">${winnerBanner}</div>` : ''}
    `;
  }

  area.innerHTML = `
    <div style="font-weight:800; font-size:15px; color:#211C1F; margin-bottom:4px;">⏱️ 10.00秒ピタリ止めバトル</div>
    <div class="muted" style="font-size:11.5px; margin-bottom:14px;">3秒経過で数字が隠れます。10.00秒に近い方が勝ち！</div>

    <div style="background:#F7F4F6; border:1px solid #EDE8EB; border-radius:16px; padding:24px 12px; margin-bottom:14px;">
      <div id="timerClockDisplay" style="font-size:36px; font-weight:800; color:#211C1F; font-variant-numeric:tabular-nums;">
        ${timerGameState === 'idle' ? '0.00 秒' : (bothDone ? '判定完了' : '??.?? 秒')}
      </div>
    </div>

    ${timerGameState === 'running' ? `
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
        <button id="btnStopMyTimer" class="primary" style="padding:18px 8px; font-size:15px;" ${timerMyTime !== null ? 'disabled' : ''}>
          ${timerMyTime !== null ? '🔒 確定済' : `🛑 ${esc(myName)}`}
        </button>
        <button id="btnStopPartnerLocalTimer" class="dark" style="padding:18px 8px; font-size:15px; background:#4A7FA7;" ${timerPartnerTime !== null ? 'disabled' : ''}>
          ${timerPartnerTime !== null ? '🔒 確定済' : `🛑 ${esc(partnerName)}`}
        </button>
      </div>
    ` : `
      <button id="btnStartTimerGame" class="primary full" style="padding:13px; font-size:15px;">スタート</button>
    `}

    ${resultHtml}
  `;

  q('#btnStartTimerGame')?.addEventListener('click', () => {
    startTimerChallengeLocal(true);
  });

  q('#btnStopMyTimer')?.addEventListener('click', () => {
    if (timerGameState !== 'running' || timerMyTime !== null) return;
    timerMyTime = Number(((performance.now() - timerStartAt) / 1000).toFixed(2));
    renderTimerChallenge(myName, partnerName);
    pushGamePatch({ mode: 'timer' }, 'timer_stops', timerMyTime);
  });

  q('#btnStopPartnerLocalTimer')?.addEventListener('click', () => {
    if (timerGameState !== 'running' || timerPartnerTime !== null) return;
    timerPartnerTime = Number(((performance.now() - timerStartAt) / 1000).toFixed(2));
    renderTimerChallenge(myName, partnerName);
  });
}

// ==========================================
// ゲーム③：🎈 風船チキンレース
// ==========================================
function renderBalloonGame(myName: string, partnerName: string) {
  const area = q('#balloonGameArea');
  if (!area) return;

  const partnerUid = members.find(m => m.user_id !== uid)?.user_id || 'partner';
  if (!balloonTurnUid) balloonTurnUid = uid;
  const isMyTurn = balloonTurnUid === uid;
  const currentTurnName = isMyTurn ? myName : partnerName;
  const loserName = balloonLoserUid === uid ? myName : partnerName;

  const scale = Math.min(2.5, 1 + balloonCount * 0.055);
  const dangerRatio = Math.min(1, balloonCount / 28);

  area.innerHTML = `
    <div style="font-weight:800; font-size:15px; color:#211C1F; margin-bottom:4px;">🎈 風船チキンレース</div>
    <div class="muted" style="font-size:11.5px; margin-bottom:12px;">交互に1〜3回空気を入れよう！割ってしまった人の負け💥</div>

    <div style="background:#F7F4F6; border:1px solid #EDE8EB; border-radius:16px; height:180px; display:flex; flex-direction:column; align-items:center; justify-content:center; margin-bottom:12px; overflow:hidden;">
      <div style="font-size:50px; transform:scale(${balloonBoom ? 2.1 : scale}); transition:transform 0.25s cubic-bezier(0.34,1.56,0.64,1); filter:drop-shadow(0 6px 12px rgba(226,85,111,${0.18 + dangerRatio * 0.45}));">
        ${balloonBoom ? '💥' : '🎈'}
      </div>
      <div style="margin-top:24px; font-weight:800; font-size:13.5px; color:#665C62; font-variant-numeric:tabular-nums;">
        現在 ${balloonCount} プッシュ
      </div>
    </div>

    ${balloonBoom ? `
      <div style="padding:12px; background:#FCEEF1; border:1.5px solid #E2556F; border-radius:12px; color:#C43E57; font-weight:800; font-size:14.5px; margin-bottom:12px;">
        💥 ドカン！ ${esc(loserName)} の負け！
      </div>
    ` : `
      <div style="margin-bottom:10px; font-weight:700; font-size:13.5px; color:${isMyTurn ? '#E2556F' : '#4A7FA7'};">
        現在の番：<b>${esc(currentTurnName)}</b>
      </div>
      <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; margin-bottom:12px;">
        <button class="balloon-push-btn primary" data-push="1" style="padding:13px 0; font-size:14px;">+1回</button>
        <button class="balloon-push-btn primary" data-push="2" style="padding:13px 0; font-size:14px;">+2回</button>
        <button class="balloon-push-btn primary" data-push="3" style="padding:13px 0; font-size:14px;">+3回</button>
      </div>
    `}

    <button id="btnResetBalloon" class="dark full" style="padding:12px;">新しい風船でスタート</button>
  `;

  area.querySelectorAll('.balloon-push-btn').forEach((btn: any) => {
    btn.onclick = () => {
      if (balloonBoom) return;
      const push = Number(btn.dataset.push) || 1;
      const actorUid = balloonTurnUid || uid;
      balloonCount += push;
      if (balloonCount >= balloonLimit) {
        balloonBoom = true;
        balloonLoserUid = actorUid;
      } else {
        balloonTurnUid = actorUid === uid ? partnerUid : uid;
      }
      renderBalloonGame(myName, partnerName);
      pushGamePatch({
        mode: 'balloon',
        balloon: { count: balloonCount, limit: balloonLimit, turnUid: balloonTurnUid, boom: balloonBoom, loserUid: balloonLoserUid }
      });
    };
  });

  q('#btnResetBalloon')?.addEventListener('click', () => {
    balloonCount = 0;
    balloonLimit = 15 + Math.floor(Math.random() * 20);
    balloonBoom = false;
    balloonLoserUid = '';
    balloonTurnUid = uid;
    renderBalloonGame(myName, partnerName);
    pushGamePatch({
      mode: 'balloon',
      balloon: { count: 0, limit: balloonLimit, turnUid: balloonTurnUid, boom: false, loserUid: '' }
    });
  });
}

// ==========================================
// ゲーム④：⭕ 消えるマルバツゲーム（最大3個ルール）
// ==========================================
function renderTttGame(myName: string, partnerName: string) {
  const area = q('#tttGameArea');
  if (!area) return;

  const partnerUid = members.find(m => m.user_id !== uid)?.user_id || 'partner';
  if (!tttTurnUid) tttTurnUid = uid;
  const isMyTurn = tttTurnUid === uid;
  const turnName = isMyTurn ? `${myName} (⭕)` : `${partnerName} (❌)`;

  const myMarks = tttMoves.filter(m => m.uid === uid);
  const partnerMarks = tttMoves.filter(m => m.uid !== uid);
  const myVanishIdx = myMarks.length >= 3 ? myMarks[0].idx : -1;
  const partnerVanishIdx = partnerMarks.length >= 3 ? partnerMarks[0].idx : -1;

  const cellsHtml = Array.from({ length: 9 }, (_, idx) => {
    const move = tttMoves.find(m => m.idx === idx);
    const isMine = move?.uid === uid;
    const mark = !move ? '' : (isMine ? '⭕' : '❌');
    const willVanish = idx === myVanishIdx || idx === partnerVanishIdx;
    return `
      <button class="ttt-cell" data-idx="${idx}" style="height:74px; border-radius:14px; border:1.5px ${willVanish ? 'dashed #E2556F' : 'solid #EDE8EB'}; background:${move ? (willVanish ? '#FCF4F6' : '#fff') : '#F7F4F6'}; font-size:26px; cursor:pointer; display:flex; flex-direction:column; align-items:center; justify-content:center; opacity:${willVanish ? '0.58' : '1'}; position:relative;">
        <span>${mark}</span>
        ${willVanish ? '<span style="font-size:9px; color:#C43E57; font-weight:700; position:absolute; bottom:4px;">次消える</span>' : ''}
      </button>
    `;
  }).join('');

  const winnerName = tttWinnerUid === uid ? myName : partnerName;

  area.innerHTML = `
    <div style="font-weight:800; font-size:15px; color:#211C1F; margin-bottom:4px;">⭕ 消えるマルバツゲーム</div>
    <div class="muted" style="font-size:11.5px; margin-bottom:10px;">置けるのは1人3個まで！4個目を置くと一番古い自分の印が消えます。</div>

    ${tttWinnerUid ? `
      <div style="padding:10px; background:#EBF7F2; border:1.5px solid #2D8A65; border-radius:12px; color:#1F6E50; font-weight:800; font-size:14.5px; margin-bottom:12px;">
        🏆 ${esc(winnerName)} の勝利！
      </div>
    ` : `
      <div style="margin-bottom:10px; font-weight:700; font-size:13.5px; color:${isMyTurn ? '#E2556F' : '#4A7FA7'};">
        手番：<b>${esc(turnName)}</b>
      </div>
    `}

    <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; margin-bottom:14px;">
      ${cellsHtml}
    </div>

    <button id="btnResetTtt" class="dark full" style="padding:12px;">盤面をリセット</button>
  `;

  const winLines = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6]
  ];

  area.querySelectorAll('.ttt-cell').forEach((cell: any) => {
    cell.onclick = () => {
      if (tttWinnerUid) return;
      const idx = Number(cell.dataset.idx);
      if (tttMoves.some(m => m.idx === idx)) return;

      const moverUid = tttTurnUid || uid;
      const moverExisting = tttMoves.filter(m => m.uid === moverUid);
      if (moverExisting.length >= 3) {
        const oldest = moverExisting[0];
        tttMoves = tttMoves.filter(m => !(m.idx === oldest.idx && m.uid === oldest.uid));
      }
      tttMoves.push({ idx, uid: moverUid });

      const moverIndices = tttMoves.filter(m => m.uid === moverUid).map(m => m.idx);
      const won = winLines.some(line => line.every(pos => moverIndices.includes(pos)));
      if (won) {
        tttWinnerUid = moverUid;
      } else {
        tttTurnUid = moverUid === uid ? partnerUid : uid;
      }
      renderTttGame(myName, partnerName);
      pushGamePatch({
        mode: 'ttt',
        ttt: { moves: tttMoves, turnUid: tttTurnUid, winnerUid: tttWinnerUid }
      });
    };
  });

  q('#btnResetTtt')?.addEventListener('click', () => {
    tttMoves = [];
    tttWinnerUid = '';
    tttTurnUid = uid;
    renderTttGame(myName, partnerName);
    pushGamePatch({
      mode: 'ttt',
      ttt: { moves: [], turnUid: tttTurnUid, winnerUid: '' }
    });
  });
}

function initBombGame(syncToRemote = false) {
  const bombIndex = Math.floor(Math.random() * 9);
  bombTiles = Array(9).fill(null).map((_, i) => ({ hasBomb: i === bombIndex, opened: false }));
  renderBombGame();
  if (syncToRemote) {
    pushGamePatch({ mode: 'bomb', bomb: { tiles: bombTiles, actorUid: '', boom: false } });
  }
}

function renderBombGame() {
  const grid = q('#bombGrid');
  if (!grid) return;
  grid.innerHTML = bombTiles.map((t, i) => `
    <button class="bomb-tile" data-idx="${i}" style="height:68px; border-radius:13px; border:1.5px solid #EDE8EB; background:${t.opened ? (t.hasBomb ? '#E2556F' : '#EBF7F2') : '#F7F4F6'}; font-size:24px; cursor:pointer; display:flex; align-items:center; justify-content:center;">
      ${t.opened ? (t.hasBomb ? '💣' : '⚪️') : '🎁'}
    </button>
  `).join('');

  document.querySelectorAll('.bomb-tile').forEach((b: any) => {
    b.onclick = () => {
      const idx = Number(b.dataset.idx);
      if (bombTiles[idx].opened) return;
      bombTiles[idx].opened = true;
      const isBoom = bombTiles[idx].hasBomb;
      if (isBoom) {
        q('#bombMsg').innerHTML = '💥 <b style="color:#C43E57;">ドカン！爆発した人の負け！</b>';
        bombTiles.forEach(tile => tile.opened = true);
      } else {
        q('#bombMsg').textContent = 'セーフ！次の人の番です';
      }
      renderBombGame();
      pushGamePatch({ mode: 'bomb', bomb: { tiles: bombTiles, actorUid: uid, boom: isBoom } });
    };
  });
}

// ★ 2人同時回答＆自動採点クイズUI（2台オンライン通信＆1台両対応）
function renderQuizArea(myName: string, partnerName: string, forceEvaluate = false) {
  const area = q('#quizPlayArea');
  if (!area || !currentQuiz) return;

  const ans = currentQuiz.answerIndex;

  const evaluateQuiz = () => {
    if (quizRevealed) return;
    quizRevealed = true;
    let msg = '';
    const p1Right = quizPickP1 === ans;
    const p2Right = quizPickP2 === ans;
    if (p1Right) quizScoreP1++;
    if (p2Right) quizScoreP2++;
    if (q('#quizScoreP1Label')) q('#quizScoreP1Label').textContent = `${quizScoreP1}点`;
    if (q('#quizScoreP2Label')) q('#quizScoreP2Label').textContent = `${quizScoreP2}点`;

    if (p1Right && p2Right) msg = '🎉 ふたりとも大正解！！ (+1点ずつ)';
    else if (p1Right) msg = `⭕ ${myName}の正解！！ (+1点)`;
    else if (p2Right) msg = `⭕ ${partnerName}の正解！！ (+1点)`;
    else msg = '❌ ふたりとも不正解…！';

    showToast(msg, !p1Right && !p2Right);
  };

  if (forceEvaluate && !quizRevealed) {
    evaluateQuiz();
  }

  // 選択肢リストの表示
  const optionsHtml = currentQuiz.options.map((opt, idx) => {
    let bg = '#fff'; let col = '#3e3438'; let border = '#f0dfe4';
    if (quizRevealed && idx === ans) {
      bg = '#e8f5e9'; col = '#2e7d32'; border = '#4caf50';
    }
    return `
      <div style="padding:10px 12px; border-radius:10px; border:2px solid ${border}; background:${bg}; color:${col}; font-weight:bold; font-size:13px;">
        ${idx + 1}. ${esc(opt)}
      </div>
    `;
  }).join('');

  // 2人分の回答ボタン生成ヘルパー
  const makePlayerButtons = (player: 'P1' | 'P2', picked: number | null, labelName: string, themeColor: string) => {
    let statusBadge = picked === null
      ? '<span style="font-size:11px; color:#9b8d93;">選択待ち...</span>'
      : (quizRevealed
          ? (picked === ans
              ? '<span style="font-size:12px; color:#2e7d32; font-weight:bold;">⭕ 正解！(+1点)</span>'
              : `<span style="font-size:12px; color:#bf4f68; font-weight:bold;">❌ 不正解 (${picked + 1}を選択)</span>`)
          : '<span style="font-size:11px; color:#4caf50; font-weight:bold;">🔒 選択済み！</span>');

    const btns = [0, 1, 2, 3].map(idx => {
      let btnBg = '#fff';
      let btnCol = themeColor;
      let btnBorder = '#f0dfe4';
      if (quizRevealed) {
        if (idx === ans) {
          btnBg = '#4caf50'; btnCol = '#fff'; btnBorder = '#4caf50';
        } else if (picked === idx) {
          btnBg = '#bf4f68'; btnCol = '#fff'; btnBorder = '#bf4f68';
        }
      } else if (picked !== null) {
        btnBg = '#f5eef0'; btnCol = '#b5a6ac';
      }
      return `<button class="quiz-player-pick" data-player="${player}" data-idx="${idx}" style="flex:1; padding:12px 0; border-radius:10px; border:2px solid ${btnBorder}; background:${btnBg}; color:${btnCol}; font-weight:900; font-size:16px; cursor:pointer;">${idx + 1}</button>`;
    }).join('');

    return `
      <div style="background:#fff; border:1px solid #f0dfe4; border-radius:12px; padding:10px; margin-top:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <b style="font-size:13px; color:${themeColor};">👤 ${esc(labelName)}の回答</b>
          ${statusBadge}
        </div>
        <div style="display:flex; gap:8px;">${btns}</div>
      </div>
    `;
  };

  area.innerHTML = `
    <div style="background:#fffafb; border:1px solid #f0dfe4; border-radius:14px; padding:14px;">
      <div style="font-weight:bold; font-size:15px; color:#3e3438; margin-bottom:10px; line-height:1.5;">Q. ${esc(currentQuiz.question)}</div>
      <div style="display:flex; flex-direction:column; gap:6px; margin-bottom:12px;">
        ${optionsHtml}
      </div>

      ${makePlayerButtons('P1', quizPickP1, myName, '#e7617d')}
      ${makePlayerButtons('P2', quizPickP2, partnerName, '#5995bd')}

      ${!quizRevealed ? `
        <div style="text-align:center; margin-top:10px;">
          <button id="btnRevealSingle" class="ghost" style="font-size:11px; padding:6px 12px; color:#9b8d93;">1人で遊ぶ / 今すぐ答えを見る</button>
        </div>
      ` : `
        <div style="margin-top:12px; padding:12px; background:#fff0f3; border-radius:10px; font-size:13px; color:#59464e;">
          <b>💡 正解は「${ans + 1}. ${esc(currentQuiz.options[ans])}」！</b><br>${esc(currentQuiz.explanation)}
        </div>
      `}
    </div>
  `;

  document.querySelectorAll('.quiz-player-pick').forEach((b: any) => {
    b.onclick = () => {
      if (quizRevealed) return;
      const player = b.dataset.player;
      const idx = Number(b.dataset.idx);
      if (player === 'P1') {
        quizPickP1 = idx;
        pushGamePatch({ mode: 'quiz' }, 'quiz_picks', idx);
      } else {
        quizPickP2 = idx;
      }

      if (quizPickP1 !== null && quizPickP2 !== null) {
        evaluateQuiz();
      }
      renderQuizArea(myName, partnerName);
    };
  });

  q('#btnRevealSingle')?.addEventListener('click', () => {
    if (quizRevealed) return;
    evaluateQuiz();
    renderQuizArea(myName, partnerName);
  });
}

function renderReceiptItems() {
  q('#receiptLoading').style.display = 'none';
  q('#receiptItemsWrap').style.display = 'block';
  q('#receiptFooter').style.display = 'block';
  
  let total = 0;
  const html = receiptState.map((item, i) => {
    let amt = 0;
    if (item.split === 'half') amt = item.price / 2;
    else if (item.split === 'partner') amt = item.price;
    total += amt;
    
    const btnActive = 'background:#211C1F; color:#fff; border-color:#211C1F;';
    const btnInactive = 'background:#F7F4F6; color:#665C62; border-color:#EDE8EB;';
    
    return `
      <div style="padding:12px 0; border-bottom:1px solid #EDE8EB;">
        <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
          <span style="font-weight:700; font-size:13.5px; color:#211C1F;">${esc(item.name)}</span>
          <span class="muted" style="font-weight:700; font-variant-numeric:tabular-nums;">¥${item.price}</span>
        </div>
        <div style="display:flex; gap:6px;">
          <button class="split-btn ghost" data-index="${i}" data-val="mine" style="flex:1; padding:8px; font-size:11px; ${item.split === 'mine' ? btnActive : btnInactive}">自分(0%)</button>
          <button class="split-btn ghost" data-index="${i}" data-val="half" style="flex:1; padding:8px; font-size:11px; ${item.split === 'half' ? btnActive : btnInactive}">折半(50%)</button>
          <button class="split-btn ghost" data-index="${i}" data-val="partner" style="flex:1; padding:8px; font-size:11px; ${item.split === 'partner' ? btnActive : btnInactive}">相手(100%)</button>
        </div>
      </div>
    `;
  }).join('');
  
  q('#receiptItemsList').innerHTML = html;
  q('#receiptTotalAmount').textContent = yen(Math.round(total));
  
  document.querySelectorAll('.split-btn').forEach((b: any) => {
    b.onclick = () => {
      receiptState[b.dataset.index].split = b.dataset.val;
      renderReceiptItems(); 
    };
  });
}

function calc() {
  let raw = val('#amount').replace(/,/g, '');
  if (!raw) return 0;
  raw = raw.replace(/[+\-*/.]+$/, ''); 
  if (!/^[0-9+\-*/(). ]+$/.test(raw)) return NaN;
  try {
    const n = Function(`"use strict";return (${raw})`)();
    return Number.isFinite(n) && n > 0 ? Math.round(n) : NaN;
  } catch {
    return NaN;
  }
}

function showCalc() {
  const n = calc();
  if (q('#result')) q('#result').textContent = Number.isFinite(n) ? `計算結果：${yen(n)}` : '計算式を確認';
}

function wire(state: any, myName: string, partnerName: string, partnerUid: string, filteredExpenses: any[], nameFn: (id: string) => string) {
  document.querySelectorAll('.manual-sync-btn').forEach((b: any) => {
    b.onclick = () => manualSync();
  });

  // 📩 相手からの確認申請バナー・承認・却下・取り消し・内訳確認
  q('#btnJumpToPending')?.addEventListener('click', () => {
    historyViewMode = 'timeline';
    setTab('history');
    render(false);
  });

  const approvePendingById = async (reqId: string, triggerBtn?: HTMLButtonElement | null) => {
    if (isApprovingPending) return;
    const list = getSharedList('pending_exp');
    const req = list.find((r: any) => r.id === reqId);
    if (!req) {
      showToast('この申請はすでに処理されています');
      render(false);
      return;
    }
    const sess = await ensureActiveSession();
    if (!sess.ok) {
      showToast(`⚠️ ${sess.error || '承認できませんでした'}`, true);
      if (sess.expired) authView('ログインの有効期限が切れました。もう一度ログインしてください。');
      return;
    }

    isApprovingPending = true;
    if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = '追加中…'; }
    try {
      const { error } = await supabase.rpc('add_shared_expense', {
        input_pair_id: pair,
        input_title: req.title || '支出',
        input_amount: Math.round(Number(req.amount) || 0),
        input_payer_id: req.payer_id || uid,
        input_category: req.category || 'その他',
        input_expense_date: req.expense_date || getToday(),
        input_memo: req.memo || null
      });
      if (error) throw error;

      const nextList = getSharedList('pending_exp').filter((r: any) => r.id !== reqId);
      await saveSharedListAsync('pending_exp', nextList);
      await load();
      render(false);
      showToast(`✅ 「${req.title} (${yen(req.amount)})」をOKして追加しました！`);
    } catch (err: any) {
      showToast(`⚠️ 承認に失敗しました（${err?.message || '通信エラー'}）`, true);
      if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = '✓ OKして追加'; }
    } finally {
      isApprovingPending = false;
    }
  };

  document.querySelectorAll('.approve-pending-exp').forEach((b: any) => {
    b.onclick = (e: Event) => {
      e.stopPropagation();
      approvePendingById(b.dataset.id, b);
    };
  });

  document.querySelectorAll('.pending-card-tap').forEach((card: any) => {
    card.onclick = () => {
      const id = card.dataset.id;
      const req = getSharedList('pending_exp').find((r: any) => r.id === id);
      if (!req) return;
      if (!confirm(`「${req.title} (${yen(req.amount)})」をOKして家計簿に追加しますか？`)) return;
      approvePendingById(id, card.querySelector('.approve-pending-exp'));
    };
  });

  document.querySelectorAll('.reject-pending-exp').forEach((b: any) => {
    b.onclick = async (e: Event) => {
      e.stopPropagation();
      const id = b.dataset.id;
      const list = getSharedList('pending_exp');
      const req = list.find((r: any) => r.id === id);
      if (!req) return;
      if (!confirm(`「${req.title} (${yen(req.amount)})」の申請を却下しますか？`)) return;
      const sess = await ensureActiveSession();
      if (!sess.ok) return showToast(`⚠️ ${sess.error || '却下できませんでした'}`, true);
      b.disabled = true;
      const res = await saveSharedListAsync('pending_exp', list.filter((r: any) => r.id !== id));
      if (!res.ok) {
        b.disabled = false;
        return showToast(`⚠️ 却下に失敗しました（${res.error || '通信エラー'}）`, true);
      }
      render(false);
      showToast('🗑️ 申請を却下しました');
    };
  });

  document.querySelectorAll('.cancel-pending-exp').forEach((b: any) => {
    b.onclick = async (e: Event) => {
      e.stopPropagation();
      const id = b.dataset.id;
      const list = getSharedList('pending_exp');
      const req = list.find((r: any) => r.id === id);
      if (!req) return;
      if (!confirm(`「${req.title} (${yen(req.amount)})」の申請を取り消しますか？`)) return;
      const sess = await ensureActiveSession();
      if (!sess.ok) return showToast(`⚠️ ${sess.error || '取り消しできませんでした'}`, true);
      b.disabled = true;
      const res = await saveSharedListAsync('pending_exp', list.filter((r: any) => r.id !== id));
      if (!res.ok) {
        b.disabled = false;
        return showToast(`⚠️ 取り消しに失敗しました（${res.error || '通信エラー'}）`, true);
      }
      render(false);
      showToast('↩️ 申請を取り消しました');
    };
  });

  document.querySelectorAll('.view-pending-detail').forEach((b: any) => {
    b.onclick = (e: Event) => {
      e.stopPropagation();
      const req = getSharedList('pending_exp').find((r: any) => r.id === b.dataset.id);
      if (!req) return;
      const receiptItems = parseReceiptMemo(req.memo);
      const smartDetail = parseSmartMemo(req.memo);
      if (receiptItems) {
        q('#receiptDetailTitle').textContent = `🧾 ${req.title}（確認待ち）`;
        q('#receiptDetailMeta').textContent = `支払: ${nameFn(req.payer_id)} ・ ${fmtTime(req.created_at || req.expense_date, req.memo, req.expense_date)}`;
        let rawSum = 0;
        q('#receiptDetailList').innerHTML = receiptItems.map(item => {
          const price = Number(item.price) || 0;
          rawSum += price;
          const share = item.split === 'half' ? Math.round(price / 2) : (item.split === 'partner' ? price : 0);
          const label = item.split === 'half' ? '折半(50%)' : (item.split === 'partner' ? '相手(100%)' : '自分(0%)');
          return `<div style="display:flex; justify-content:space-between; align-items:center; padding:9px 0; border-bottom:1px solid #f5e9ed; font-size:13px;"><div><b>${esc(item.name)}</b><div class="muted" style="font-size:11px;">単価 ${yen(price)} · ${label}</div></div><b style="color:#e7617d;">${yen(share)}</b></div>`;
        }).join('');
        q('#receiptDetailSummary').innerHTML = `<div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:6px;"><span>レシート合計 (${receiptItems.length}品)</span><b>${yen(rawSum)}</b></div><div style="display:flex; justify-content:space-between; font-size:16px; color:#e7617d; font-weight:800;"><span>相手への請求額</span><span>${yen(req.amount)}</span></div>`;
        q('#receiptDetailModal').style.display = 'flex';
      } else if (smartDetail) {
        q('#receiptDetailTitle').textContent = '🎙️ 音声入力データ詳細（確認待ち）';
        q('#receiptDetailMeta').textContent = `品目: ${req.title} (${req.category || 'その他'}) ・ 支払: ${nameFn(req.payer_id)}`;
        q('#receiptDetailList').innerHTML = `<div style="padding:10px 0;"><div class="muted" style="font-size:11px; font-weight:bold; margin-bottom:6px;">🗣️ 聞き取った文章</div><div style="background:#fffafb; border:1px solid #f0dfe4; border-left:4px solid #e7617d; border-radius:10px; padding:12px; font-size:14px; font-weight:bold; color:#3e3438;">「${esc(smartDetail.rawText || '')}」</div></div>`;
        q('#receiptDetailSummary').innerHTML = `<div style="display:flex; justify-content:space-between; font-size:16px; color:#e7617d; font-weight:800;"><span>相手への請求額</span><span>${yen(req.amount)}</span></div>`;
        q('#receiptDetailModal').style.display = 'flex';
      }
    };
  });
  q('#copyInviteBtn')?.addEventListener('click', async () => {
    const codeText = q('#copyInviteBtn')?.previousElementSibling?.textContent?.trim();
    if (!codeText || codeText === '------') return;
    try {
      await navigator.clipboard.writeText(codeText);
      showToast('招待コードをコピーしました');
    } catch {
      showToast(`招待コード: ${codeText}`);
    }
  });
  q('#menuBtn')?.addEventListener('click', () => q('#menuDrawer').classList.remove('hide'));
  q('#closeDrawerBtn')?.addEventListener('click', () => q('#menuDrawer').classList.add('hide'));
  q('#menuDrawer')?.addEventListener('click', () => q('#menuDrawer').classList.add('hide'));
  q('#menuContent')?.addEventListener('click', (e: Event) => e.stopPropagation());

  document.querySelectorAll('[data-nav]').forEach((b: any) => {
    b.onclick = () => { 
      setTab(b.dataset.nav); 
      if(b.dataset.nav === 'schedule') renderSchedUI(); 
      if(b.dataset.nav === 'minigame') renderMiniGameTabs();
    };
  });
  document.querySelectorAll('[data-tab]').forEach((b: any) => {
    b.onclick = () => { setTab(b.dataset.tab); };
  });

  // 履歴の金額タップで「レシート内訳詳細」を表示
  document.querySelectorAll('.view-receipt-detail').forEach((b: any) => {
    b.onclick = () => {
      const exp = expenses.find(x => x.id === b.dataset.id);
      if (!exp) return;
      const items = parseReceiptMemo(exp.memo);
      if (!items) return;

      q('#receiptDetailTitle').textContent = `🧾 ${exp.title}`;
      q('#receiptDetailMeta').textContent = `支払: ${nameFn(exp.payer_id)} ・ ${fmtTime(exp.created_at || exp.expense_date, exp.memo, exp.expense_date)}`;

      let rawSum = 0;
      let claimSum = 0;
      q('#receiptDetailList').innerHTML = items.map(item => {
        const price = Number(item.price) || 0;
        rawSum += price;
        let share = 0;
        let badgeText = '自分 (0%)';
        let badgeStyle = 'background:#f0f4f8; color:#5995bd;';
        if (item.split === 'half') {
          share = Math.round(price / 2);
          claimSum += price / 2;
          badgeText = '折半 (50%)';
          badgeStyle = 'background:#fff0f3; color:#e7617d;';
        } else if (item.split === 'partner') {
          share = price;
          claimSum += price;
          badgeText = '相手 (100%)';
          badgeStyle = 'background:#ffe5e9; color:#a13c52;';
        }
        return `
          <div style="display:flex; justify-content:space-between; align-items:center; padding:10px 0; border-bottom:1px solid #f5e9ed; font-size:13px;">
            <div style="flex:1; padding-right:8px;">
              <div style="font-weight:bold; color:#3e3438;">${esc(item.name)}</div>
              <div class="muted" style="font-size:11px; margin-top:2px;">単価 ${yen(price)} <span style="padding:2px 6px; border-radius:6px; font-weight:bold; font-size:10px; margin-left:4px; ${badgeStyle}">${badgeText}</span></div>
            </div>
            <div style="text-align:right; white-space:nowrap;">
              <span class="muted" style="font-size:11px;">請求分</span><br>
              <b style="color:#e7617d; font-size:14px;">${yen(share)}</b>
            </div>
          </div>
        `;
      }).join('');

      q('#receiptDetailSummary').innerHTML = `
        <div style="display:flex; justify-content:space-between; font-size:13px; color:#59464e; margin-bottom:6px;">
          <span>レシート合計 (${items.length}品):</span>
          <b>${yen(rawSum)}</b>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:16px; color:#e7617d; font-weight:800;">
          <span>相手への請求額:</span>
          <span>${yen(exp.amount || Math.round(claimSum))}</span>
        </div>
      `;

      q('#receiptDetailModal').style.display = 'flex';
    };
  });

  // 履歴の金額タップで「音声・AI入力データ詳細」を表示
  document.querySelectorAll('.view-smart-detail').forEach((b: any) => {
    b.onclick = () => {
      const exp = expenses.find(x => x.id === b.dataset.id);
      if (!exp) return;
      const detail = parseSmartMemo(exp.memo);
      if (!detail) return;

      const isVoice = detail.type === 'voice';
      q('#receiptDetailTitle').textContent = `${isVoice ? '🎙️ 音声入力データ詳細' : '🪄 AI文章入力データ詳細'}`;
      q('#receiptDetailMeta').textContent = `品目: ${exp.title} (${exp.category || 'その他'}) ・ 支払: ${nameFn(exp.payer_id)} ・ ${fmtTime(exp.created_at || exp.expense_date, exp.memo, exp.expense_date)}`;

      const totalAmt = detail.totalAmount || exp.amount;
      const splitLabel = detail.splitText || detail.note || (totalAmt !== exp.amount ? '割り勘 (50%)' : 'そのまま請求');

      q('#receiptDetailList').innerHTML = `
        <div style="padding: 10px 0;">
          <div class="muted" style="font-size:11px; font-weight:bold; margin-bottom:6px;">${isVoice ? '🗣️ 聞き取った音声テキスト（入力データ）' : '📝 入力した文章データ'}</div>
          <div style="background:#fffafb; border:1px solid #f0dfe4; border-left:4px solid ${isVoice ? '#e7617d' : '#4361ee'}; border-radius:10px; padding:12px; font-size:14px; font-weight:bold; color:#3e3438; line-height:1.5;">
            「${esc(detail.rawText || '')}」
          </div>
          ${detail.note ? `
            <div class="muted" style="font-size:11px; font-weight:bold; margin-top:14px; margin-bottom:6px;">🤖 AIの解釈・計算メモ</div>
            <div style="background:#f8f9fa; border:1px solid #e9ecef; border-radius:10px; padding:10px 12px; font-size:13px; color:#59464e;">
              ${esc(detail.note)} ${detail.splitText ? `（${esc(detail.splitText)}）` : ''}
            </div>
          ` : ''}
        </div>
      `;

      q('#receiptDetailSummary').innerHTML = `
        <div style="display:flex; justify-content:space-between; font-size:13px; color:#59464e; margin-bottom:6px;">
          <span>元の支払総額:</span>
          <b>${yen(totalAmt)}</b>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:13px; color:#59464e; margin-bottom:8px;">
          <span>計算方法:</span>
          <b>${esc(splitLabel)}</b>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:16px; color:#e7617d; font-weight:800; border-top:1px dashed #f0dfe4; padding-top:8px;">
          <span>相手への請求額:</span>
          <span>${yen(exp.amount)}</span>
        </div>
      `;

      q('#receiptDetailModal').style.display = 'flex';
    };
  });

  q('#closeReceiptDetailBtn')?.addEventListener('click', () => {
    q('#receiptDetailModal').style.display = 'none';
  });

  q('#reopenReceiptBtn')?.addEventListener('click', () => {
    if (pendingReceiptItems.length === 0) return;
    receiptState = pendingReceiptItems.map(i => ({ ...i }));
    q('#receiptModal').style.display = 'flex';
    renderReceiptItems();
  });

  // ----------------------------------------
  // 機能③：🪄 AIスマート文章・音声入力（マイクボタン搭載）
  // ----------------------------------------
  q('#btnSmartInput')?.addEventListener('click', () => {
    smartInputState = [];
    q('#smartInputPreview').style.display = 'none';
    q('#applySmartInputBtn').style.display = 'none';
    q('#smartInputModal').style.display = 'flex';
  });
  q('#closeSmartInputBtn')?.addEventListener('click', () => {
    if (isListening) stopVoiceRecording(true);
    q('#smartInputModal').style.display = 'none';
  });

  // ★ トップ画面の「🎙️ 音声入力」ボタン：押した瞬間に録音開始 → もう一度押すと直接AI解析＆入力欄へ反映＋文章確認ボックス表示
  q('#btnQuickVoice')?.addEventListener('click', async () => {
    if (isTranscribing) return;
    if (isListening) {
      stopVoiceRecording(false);
      return;
    }
    await startVoiceRecording(true);
  });

  // ★ 音声認識テキスト確認・文章修正パネルのイベント
  q('#btnDismissVoiceBox')?.addEventListener('click', () => {
    pendingVoiceDetail = null;
    render(false);
  });

  q('#btnReanalyzeVoiceText')?.addEventListener('click', async () => {
    const editedText = val('#voiceEditTranscript').trim();
    if (!editedText) return showToast('⚠️ 修正後の文章を入力してください', true);
    const btn = q('#btnReanalyzeVoiceText');
    isReanalyzingVoice = true;
    if (btn) { btn.textContent = '🤖 再計算中…'; btn.disabled = true; }
    try {
      const prompt = `以下の文章からペアの支出情報を抽出しJSON配列のみ出力せよ。
ルール:
- title: 品目・内容（例：「カフェ」「スーパー」）
- totalAmount: 支払った総額(整数、わかる場合。不明ならclaimAmountと同額)
- claimAmount: 「立て替えた人が相手に請求する金額(整数)」。割り勘・折半や特に指定がない共有支出は支払総額の半分(50%)、相手の分を全額立て替えた場合は100%にする。
- splitText: 「2人で割り勘 (50%)」「相手分を全額立替 (100%)」などの計算内訳説明
- payer: 話し手(私)が払ったなら"me"、相手(${partnerName})が払ったなら"partner"。特に言及がなければ"me"。
- category: 必ず ["食費","外食","生活","家賃","光熱費","交通","娯楽","旅行","その他"] の中から最も適切なものを自動判別して選ぶこと。
- note: 補足メモ
出力例: [{"title":"カフェ","totalAmount":1400,"claimAmount":700,"splitText":"2人で割り勘 (50%)","payer":"me","category":"外食","note":"1,400円の割り勘"}]

文章：${editedText}`;
      const resText = await callGeminiAPI([{ text: prompt }], true);
      const parsed = JSON.parse(resText);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        showToast('⚠️ 金額を読み取れませんでした。例：「スーパー3200円割り勘」のように修正してください', true);
        return;
      }
      const ok = applyParsedVoiceItems(parsed, editedText, partnerUid);
      if (!ok) showToast('⚠️ 有効な金額を読み取れませんでした', true);
    } catch (err: any) {
      alert(err?.message || '再計算に失敗しました');
    } finally {
      isReanalyzingVoice = false;
      const b = q('#btnReanalyzeVoiceText');
      if (b) { b.textContent = '🔄 文章で再計算・反映'; b.disabled = false; }
    }
  });

  // ★ モーダル内の音声入力ボタン：録音 → Geminiで文字起こし → 自動でAI解析
  q('#btnVoiceInput')?.addEventListener('click', async () => {
    if (isTranscribing) return;
    if (isListening) {
      stopVoiceRecording(false);
      return;
    }
    await startVoiceRecording(false);
  });

  q('#btnRunSmartParse')?.addEventListener('click', async () => {
    const textInput = val('#smartInputText').trim();
    if (!textInput) return showToast('⚠️ 文章を入力してください', true);
    const btn = q('#btnRunSmartParse');
    btn.textContent = '🤖 解析中...';
    btn.disabled = true;

    try {
      const prompt = `以下の文章からペアの支出リストを抽出しJSON配列のみ出力せよ。
ルール:
- totalAmountは支払った総額(整数、わかる場合。不明ならclaimAmountと同額)。
- claimAmountは「立て替えた人が相手に請求する金額(整数)」。割り勘・折半や特に指定がない共有支出は支払総額の半分(50%)、相手の分を全額立て替えた場合は100%にする。
- splitTextは「2人で割り勘 (50%)」「相手分を全額立替 (100%)」などの計算方法の説明。
- payerは私が払ったなら"me"、相手(${partnerName})が払ったなら"partner"。
- categoryは["食費","外食","生活","家賃","光熱費","交通","娯楽","旅行","その他"]のいずれか。
出力例: [{"title":"カフェ","totalAmount":1400,"claimAmount":700,"splitText":"2人で割り勘 (50%)","payer":"me","category":"外食","note":"1,400円の割り勘"}]
入力文: ${textInput}`;

      const resText = await callGeminiAPI([{ text: prompt }], true);
      const parsed = JSON.parse(resText);
      if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('支出が読み取れませんでした');
      smartInputState = parsed.map((p: any) => ({ ...p, rawText: textInput }));

      q('#smartInputPreview').style.display = 'block';
      q('#smartInputPreview').innerHTML = `<div class="muted" style="font-size:11px; margin-bottom:6px;">解析結果（${smartInputState.length}件）：</div>` + smartInputState.map(item => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid #f5e9ed; font-size:13px;">
          <div>
            <b>${esc(item.title)}</b> <span style="font-size:11px; color:#a76777;">(${esc(item.category)})</span><br>
            <span class="muted" style="font-size:11px;">支払: ${item.payer === 'partner' ? esc(partnerName) : esc(myName)} / ${esc(item.note || '')}</span>
          </div>
          <b style="color:#e7617d; font-size:15px;">請求 ${yen(item.claimAmount)}</b>
        </div>
      `).join('');
      q('#applySmartInputBtn').style.display = 'block';
    } catch (err: any) {
      alert(err.message);
    } finally {
      btn.textContent = '🤖 AIで解析する';
      btn.disabled = false;
    }
  });

  q('#applySmartInputBtn')?.addEventListener('click', async () => {
    if (smartInputState.length === 0) return;
    const date = getToday();
    const rawInputText = val('#smartInputText').trim();
    for (const item of smartInputState as any[]) {
      const payerId = item.payer === 'partner' ? partnerUid : uid;
      const amt = Math.round(Number(item.claimAmount) || 0);
      if (amt <= 0) continue;
      const memoJson = JSON.stringify({
        type: 'smart',
        rawText: item.rawText || rawInputText || item.note || '',
        note: item.note || '',
        totalAmount: Number(item.totalAmount) || amt,
        splitText: item.splitText || ''
      });
      expenses.unshift({
        id: 'temp-' + Date.now() + Math.random(),
        pair_id: pair,
        title: item.title || '支出',
        amount: amt,
        payer_id: payerId,
        category: item.category || 'その他',
        expense_date: date,
        memo: memoJson,
        created_at: new Date().toISOString()
      });
      await supabase.rpc('add_shared_expense', {
        input_pair_id: pair, input_title: item.title || '支出', input_amount: amt, input_payer_id: payerId, input_category: item.category || 'その他', input_expense_date: date, input_memo: memoJson
      });
    }
    q('#smartInputModal').style.display = 'none';
    showToast(`✅ ${smartInputState.length}件を一括追加しました！`);
    await load();
    render(false);
  });

  // ----------------------------------------
  // 機能④：📊 AI家計簿アナリスト
  // ----------------------------------------
  q('#btnAiAnalyst')?.addEventListener('click', async () => {
    const validExps = filteredExpenses.filter(e => !(typeof e.title === 'string' && e.title.startsWith('[削除済]')));
    if (validExps.length === 0) return showToast('⚠️ 分析する履歴がありません', true);

    q('#aiReportModal').style.display = 'flex';
    q('#aiReportContent').innerHTML = `<div style="text-align:center; padding:30px 0; color:#a76777; font-weight:bold;">🤖📊 AIがふたりの家計簿を分析中...</div>`;

    try {
      const summaryLines = validExps.slice(0, 60).map(e => `${e.expense_date}: ${e.title} (請求額¥${e.amount}, カテゴリ:${e.category || '未分類'})`).join('\n');
      const prompt = `あなたは優しいカップル専属の家計簿アドバイザーです。以下の支出データ（相手への請求額ベース）を分析し、日本語で温かく実用的な振り返りレポートを作成してください。
見出しには絵文字を使い、①全体傾向のまとめ、②褒めポイント、③来月に向けた無理のない節約・お出かけアイディアの3点を簡潔にまとめてください。マークダウンの**は使わずプレーンで見やすい改行にしてください。\n\n${summaryLines}`;

      const report = await callGeminiAPI([{ text: prompt }], false);
      q('#aiReportContent').innerHTML = esc(report).replace(/\n/g, '<br>');
    } catch (err: any) {
      q('#aiReportContent').innerHTML = `<span style="color:#bf4f68;">${esc(err.message)}</span>`;
    }
  });
  q('#closeAiReportBtn')?.addEventListener('click', () => {
    q('#aiReportModal').style.display = 'none';
  });

  // ----------------------------------------
  // 機能①：🍳 冷蔵庫からAI献立提案
  // ----------------------------------------
  document.querySelectorAll('.recipe-mood-chip').forEach((chip: any) => {
    chip.onclick = () => {
      recipeMood = chip.dataset.mood;
      document.querySelectorAll('.recipe-mood-chip').forEach((c: any) => c.classList.remove('selected'));
      chip.classList.add('selected');
    };
  });

  q('#btnRecipePhoto')?.addEventListener('click', () => q('#recipePhotoInput')?.click());
  q('#recipePhotoInput')?.addEventListener('change', async (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;
    q('#recipePhotoStatus').textContent = '圧縮中...';
    recipeImageBase64 = await compressImageToBase64(file, 700);
    q('#recipePhotoStatus').textContent = '✅ 写真セット済み';
  });

  const bindRecipeShopButtons = () => {
    document.querySelectorAll('.add-recipe-to-shop').forEach((btn: any) => {
      btn.onclick = () => {
        const rawIng = String(btn.dataset.ing || '').trim();
        const dishName = String(btn.dataset.dish || '').trim();
        if (!rawIng) return;
        const parsed = rawIng
          .split(/[、,・\/\n]+/)
          .map(s => s.replace(/（[^）]*）|\([^)]*\)/g, '').trim())
          .filter(Boolean);
        if (parsed.length === 0) return;
        const shop = getSharedList('shop');
        let added = 0;
        parsed.forEach((itemName, idx) => {
          const exists = shop.some((x: any) => !x.done && x.name === itemName);
          if (!exists) {
            shop.push({
              id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
              name: itemName,
              cat: 'スーパー',
              done: false,
              addedBy: uid,
              createdAt: Date.now()
            });
            added++;
          }
        });
        saveSharedList('shop', shop);
        btn.textContent = '✅ 買い物リストに追加済み';
        btn.disabled = true;
        showToast(added > 0 ? `🛒 ${dishName ? `「${dishName}」の材料 ` : ''}${added}点を買い物リストに追加しました！` : '🛒 すでに買い物リストに入っています');
      };
    });
  };
  bindRecipeShopButtons();

  q('#btnGenerateRecipe')?.addEventListener('click', async () => {
    const ing = val('#recipeIngredients').trim();
    if (!ing && !recipeImageBase64) return showToast('⚠️ 食材を入力するか写真を撮影してください', true);

    const btn = q('#btnGenerateRecipe');
    btn.textContent = '🍳 AIシェフが考案中...';
    btn.disabled = true;

    try {
      const parts: any[] = [{
        text: `食材「${ing || '画像の食材'}」と気分「${recipeMood}」に合う、ふたり暮らし向けの美味しい献立を3品提案しJSON配列のみ出力せよ。
[{"name":"料理名","time":"15分","ingredients":"主な材料","steps":"簡単な作り方(2〜3文)"}]`
      }];
      if (recipeImageBase64) {
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: recipeImageBase64 } });
      }
      const resText = await callGeminiAPI(parts, true);
      const dishes = JSON.parse(resText);
      lastRecipeHtml = dishes.map((d: any) => `
        <div style="background:#fffafb; border:1px solid #f0dfe4; border-radius:12px; padding:12px; margin-bottom:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; gap:8px;">
            <b style="font-size:15px; color:#e7617d;">🍽️ ${esc(d.name)}</b>
            <span style="font-size:11px; background:#fff0f3; color:#a76777; padding:3px 8px; border-radius:8px; font-weight:bold; white-space:nowrap;">⏱ ${esc(d.time)}</span>
          </div>
          <div style="font-size:12px; color:#59464e; margin-bottom:4px;"><b>材料:</b> ${esc(d.ingredients)}</div>
          <div style="font-size:12px; color:#3e3438; line-height:1.5; margin-bottom:8px;">${esc(d.steps)}</div>
          <button type="button" class="add-recipe-to-shop ghost full" data-dish="${esc(d.name)}" data-ing="${esc(d.ingredients)}" style="background:#fff; color:#C43E57; border-color:#F1D9E0; font-size:12px; padding:7px 10px; border-radius:9px;">🛒 材料を買い物リストへ追加</button>
        </div>
      `).join('');
      q('#recipeResultWrap').style.display = 'block';
      q('#recipeResultContent').innerHTML = lastRecipeHtml;
      bindRecipeShopButtons();
      recipeImageBase64 = '';
      q('#recipePhotoStatus').textContent = '写真なしでもOK';
    } catch (err: any) {
      alert(err.message);
    } finally {
      btn.textContent = '🍳 AIに3品提案してもらう';
      btn.disabled = false;
    }
  });

  // ----------------------------------------
  // 機能⑧：🎟️ ご褒美・おねだりチケット
  // ----------------------------------------
  document.querySelectorAll('.ticket-preset-chip').forEach((chip: any) => {
    chip.onclick = () => {
      q('#ticketTitle').value = chip.dataset.title;
    };
  });

  q('#btnAddTicket')?.addEventListener('click', () => {
    const title = val('#ticketTitle').trim();
    const holder = val('#ticketHolder');
    if (!title) return showToast('⚠️ チケット名を入力してください', true);
    const tickets = getSharedList('tickets');
    tickets.push({
      id: Date.now().toString(),
      title,
      holder,
      used: false,
      createdAt: getToday().replace(/-/g, '/')
    });
    saveSharedList('tickets', tickets);
    showToast('🎟️ チケットを発行しました！');
    render(false);
  });

  document.querySelectorAll('.use-ticket-btn').forEach((b: any) => {
    b.onclick = () => {
      if (!confirm('このチケットを使用済みにしますか？✨')) return;
      const tickets = getSharedList('tickets');
      const target = tickets.find((t: any) => t.id === b.dataset.id);
      if (target) {
        target.used = true;
        target.usedAt = getToday().replace(/-/g, '/');
      }
      saveSharedList('tickets', tickets);
      showToast('🎉 チケットを使いました！');
      render(false);
    };
  });

  document.querySelectorAll('.del-ticket-btn').forEach((b: any) => {
    b.onclick = () => {
      if (!confirm('このチケットを削除しますか？')) return;
      let tickets = getSharedList('tickets');
      tickets = tickets.filter((t: any) => t.id !== b.dataset.id);
      saveSharedList('tickets', tickets);
      render(false);
    };
  });

  // ----------------------------------------
  // 機能②：🎮 ミニゲーム（1台で2人遊べる7種ゲーム）
  // ----------------------------------------
  const switchMiniGame = (mode: typeof miniGameMode) => {
    miniGameMode = mode;
    renderMiniGameTabs();
    pushGamePatch({ mode });
  };

  q('#btnGameSync')?.addEventListener('click', () => switchMiniGame('sync'));
  q('#btnGameTimer')?.addEventListener('click', () => switchMiniGame('timer'));
  q('#btnGameBalloon')?.addEventListener('click', () => switchMiniGame('balloon'));
  q('#btnGameTtt')?.addEventListener('click', () => switchMiniGame('ttt'));
  q('#btnGameReact')?.addEventListener('click', () => switchMiniGame('react'));
  q('#btnGameBomb')?.addEventListener('click', () => switchMiniGame('bomb'));
  q('#btnGameQuiz')?.addEventListener('click', () => switchMiniGame('quiz'));

  q('#bombResetBtn')?.addEventListener('click', () => {
    q('#bombMsg').textContent = '交互にタップ！ハズレ(💣)で負け';
    initBombGame(true);
  });

  document.querySelectorAll('.quiz-theme-chip').forEach((chip: any) => {
    chip.onclick = () => { q('#quizThemeInput').value = chip.dataset.theme; };
  });

  // ★ クイズの得点リセットボタン
  q('#btnQuizResetScore')?.addEventListener('click', () => {
    quizScoreP1 = 0;
    quizScoreP2 = 0;
    q('#quizScoreP1Label').textContent = '0点';
    q('#quizScoreP2Label').textContent = '0点';
    showToast('スコアを0点にリセットしました');
  });

  q('#btnGenerateQuiz')?.addEventListener('click', async () => {
    const theme = val('#quizThemeInput').trim() || '雑学';
    const diff = val('#quizDiffSelect');
    const btn = q('#btnGenerateQuiz');
    btn.textContent = 'クイズを作成中…';
    btn.disabled = true;

    try {
      const prompt = `テーマ「${theme}」（難易度：${diff}）に関する面白い4択クイズを1問作成しJSONのみ出力せよ。
{"question":"問題文","options":["選択肢1","選択肢2","選択肢3","選択肢4"],"answerIndex":0,"explanation":"短い解説"}`;
      const resText = await callGeminiAPI([{ text: prompt }], true);
      currentQuiz = JSON.parse(resText);
      quizPickP1 = null;
      quizPickP2 = null;
      quizRevealed = false;
      lastQuizId = Date.now();
      renderQuizArea(myName, partnerName);
      pushGamePatch({ mode: 'quiz', quiz_id: lastQuizId, quiz: currentQuiz, quiz_picks: {} });
    } catch (err: any) {
      alert(err.message);
    } finally {
      btn.textContent = '次のクイズを出題する';
      btn.disabled = false;
    }
  });

  const nextReactRound = () => {
    reactGameState = 'waiting';
    q('#reactStatus').textContent = '待て… (赤)';
    q('#reactStatus').style.background = '#e7617d';
    q('#reactBtnP1').style.background = '#ffe5e9';
    q('#reactBtnP2').style.background = '#ffe5e9';

    const delay = 1500 + Math.random() * 3000;
    reactTimer = setTimeout(() => {
      reactGameState = 'ready';
      q('#reactStatus').textContent = '今だ！！ (緑)';
      q('#reactStatus').style.background = '#4caf50';
      q('#reactBtnP1').style.background = '#e8f5e9';
      q('#reactBtnP2').style.background = '#e8f5e9';
    }, delay);
  };

  const handleReactTap = (player: 'P1' | 'P2') => {
    if (reactGameState === 'idle') return;
    if (reactGameState === 'waiting') {
      clearTimeout(reactTimer);
      reactGameState = 'idle';
      const winner = player === 'P1' ? partnerName : myName;
      q('#reactStatus').textContent = `フライング！ ${winner}に1点！`;
      if (player === 'P1') reactScoreP2++; else reactScoreP1++;
    } else if (reactGameState === 'ready') {
      reactGameState = 'idle';
      const winner = player === 'P1' ? myName : partnerName;
      q('#reactStatus').textContent = `${winner}の勝ち！`;
      if (player === 'P1') reactScoreP1++; else reactScoreP2++;
    }
    q('#reactScoreP1').textContent = String(reactScoreP1);
    q('#reactScoreP2').textContent = String(reactScoreP2);

    if (reactScoreP1 >= 3 || reactScoreP2 >= 3) {
      const champ = reactScoreP1 >= 3 ? myName : partnerName;
      q('#reactStatus').textContent = `🏆 ${champ}の完全勝利！！`;
      q('#reactStartBtn').textContent = 'もう一回遊ぶ';
    } else {
      setTimeout(nextReactRound, 1500);
    }
  };

  q('#reactStartBtn')?.addEventListener('click', () => {
    reactScoreP1 = 0; reactScoreP2 = 0;
    q('#reactScoreP1').textContent = '0';
    q('#reactScoreP2').textContent = '0';
    q('#reactStartBtn').textContent = '対戦中...';
    nextReactRound();
  });

  q('#reactBtnP1')?.addEventListener('click', () => handleReactTap('P1'));
  q('#reactBtnP2')?.addEventListener('click', () => handleReactTap('P2'));

  // ----------------------------------------
  // スケジュール・レシート・既存の全イベント
  // ----------------------------------------
  renderSchedUI();
  q('#btnModeMulti')?.addEventListener('click', () => { schedMode = 'multi'; renderSchedUI(); });
  q('#btnModeSpan')?.addEventListener('click', () => { schedMode = 'span'; renderSchedUI(); });
  q('#calPrev')?.addEventListener('click', () => { schedCalMonth--; if(schedCalMonth<0){schedCalMonth=11;schedCalYear--;} renderSchedCal(); });
  q('#calNext')?.addEventListener('click', () => { schedCalMonth++; if(schedCalMonth>11){schedCalMonth=0;schedCalYear++;} renderSchedCal(); });

  q('#addSchedBtn')?.addEventListener('click', () => {
    const title = val('#schedTitle').trim();
    const startTime = val('#schedStartTime');
    const endTime = val('#schedEndTime');
    if (!title) { showToast('⚠️ 予定を入力してください', true); return; }

    const sched = getSharedList('sched');

    if (schedMode === 'multi') {
      if (schedSelectedDates.length === 0) { showToast('⚠️ 日付を選択してください', true); return; }
      schedSelectedDates.forEach(d => {
        sched.push({ id: Date.now().toString() + Math.random(), title, startDate: d, endDate: d, startTime, endTime, recurrence: 'none' });
      });
      schedSelectedDates = []; 
    } else {
      const startDate = val('#schedStartDate');
      let endDate = val('#schedEndDate') || startDate;
      const recurrence = val('#schedRecurrence');
      if (!startDate) { showToast('⚠️ 開始日を入力してください', true); return; }
      if (endDate < startDate) endDate = startDate;
      sched.push({ id: Date.now().toString(), title, startDate, endDate, startTime, endTime, recurrence });
    }

    saveSharedList('sched', sched);
    showToast('📅 リストに登録しました！');
    render();
  });

  q('#exportAllSchedBtn')?.addEventListener('click', () => {
    const scheds = getSharedList('sched');
    if (scheds.length === 0) return alert('書き出す予定がありません');

    let ics = 'BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//PairPocket//JP\n';
    scheds.forEach((s: any) => {
      const startD = s.startDate.replace(/-/g, '');
      const endD = s.endDate.replace(/-/g, '');
      let dtStart, dtEnd;

      if (s.startTime || s.endTime) {
        const st = s.startTime ? s.startTime.replace(':', '') + '00' : '000000';
        const et = s.endTime ? s.endTime.replace(':', '') + '00' : '235900';
        dtStart = `DTSTART;TZID=Asia/Tokyo:${startD}T${st}`;
        dtEnd = `DTEND;TZID=Asia/Tokyo:${endD}T${et}`;
      } else {
        const d = new Date(s.endDate);
        d.setDate(d.getDate() + 1);
        const endDPlus1 = d.toISOString().slice(0,10).replace(/-/g, '');
        dtStart = `DTSTART;VALUE=DATE:${startD}`;
        dtEnd = `DTEND;VALUE=DATE:${endDPlus1}`;
      }
      let rrule = '';
      if (s.recurrence && s.recurrence !== 'none') rrule = `\nRRULE:FREQ=${s.recurrence.toUpperCase()}`;
      
      ics += `BEGIN:VEVENT\nUID:${s.id}@pairpocket.app\n${dtStart}\n${dtEnd}\nSUMMARY:${s.title}${rrule}\nEND:VEVENT\n`;
    });
    ics += 'END:VCALENDAR';

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'PairPocket_Schedules.ics';
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
  });

  document.querySelectorAll('.del-sched').forEach((b: any) => {
    b.onclick = () => {
      if(!confirm('この予定を削除しますか？')) return;
      let sched = getSharedList('sched');
      sched = sched.filter((s: any) => s.id !== b.dataset.id);
      saveSharedList('sched', sched);
      render();
    };
  });

  // レシート読み込み（複数枚一括＆AI自動カテゴリ判別対応）
  q('#btnReceipt')?.addEventListener('click', () => q('#receiptInput')?.click());
  q('#receiptInput')?.addEventListener('change', async (e: any) => {
    const files: File[] = Array.from(e.target.files || []).slice(0, 8);
    if (files.length === 0) return;

    q('#receiptModal').style.display = 'flex';
    const loadingEl = q('#receiptLoading');
    if (loadingEl) {
      loadingEl.style.display = 'block';
      loadingEl.innerHTML = `<div style="font-size: 36px; margin-bottom: 12px;">📷</div>AIで${files.length > 1 ? `${files.length}枚のレシートをまとめて` : 'レシートを'}読み取り中…`;
    }
    if (q('#receiptItemsWrap')) q('#receiptItemsWrap').style.display = 'none';
    if (q('#receiptFooter')) q('#receiptFooter').style.display = 'none';

    try {
      const validCats = ['食費', '外食', '生活', '家賃', '光熱費', '交通', '娯楽', '旅行', 'その他'];
      const allItems: { name: string; price: number; split: 'mine' | 'half' | 'partner' }[] = [];
      const detectedCats: string[] = [];
      const detectedStores: string[] = [];

      // 4枚ずつチャンク処理してAPIサイズ上限を回避しつつ複数レシートを完全統合
      const chunkSize = 4;
      for (let i = 0; i < files.length; i += chunkSize) {
        const chunk = files.slice(i, i + chunkSize);
        if (files.length > chunkSize && loadingEl) {
          loadingEl.innerHTML = `<div style="font-size: 36px; margin-bottom: 12px;">📷</div>AIでレシートを読み取り中… (${Math.min(i + chunk.length, files.length)}/${files.length}枚)`;
        }
        const parts: any[] = [{
          text: `添付された${chunk.length}枚のレシート画像から、すべての品目と金額、および最も適切な用途カテゴリを抽出しJSONオブジェクトのみ出力せよ。小計・合計・消費税行・お釣りは除外。
ルール:
- category: 必ず ["食費","外食","生活","家賃","光熱費","交通","娯楽","旅行","その他"] の中から最も適切なものを1つ選ぶ（スーパー・食材→食費、飲食店・カフェ→外食、ドラッグストア・日用品→生活）。
- stores: 読み取れた店名の配列（分かれば短い名前、不明なら空配列）。
- items: 全レシート分の品目配列 [{"name":"品名","price":100}]（金額は整数）。
JSON以外出力禁止。`
        }];
        for (const f of chunk) {
          const base64 = await compressImageToBase64(f, 800);
          parts.push({ inlineData: { mimeType: 'image/jpeg', data: base64 } });
        }
        const text = await callGeminiAPI(parts, true);
        const parsedObj = JSON.parse(text);
        const rawItems = Array.isArray(parsedObj) ? parsedObj : (parsedObj?.items || []);
        if (Array.isArray(rawItems)) {
          rawItems.forEach((it: any) => {
            const price = Math.round(Number(it?.price) || 0);
            if (price > 0 && it?.name) {
              allItems.push({ name: String(it.name).trim(), price, split: 'half' });
            }
          });
        }
        if (typeof parsedObj?.category === 'string' && validCats.includes(parsedObj.category)) {
          detectedCats.push(parsedObj.category);
        }
        if (Array.isArray(parsedObj?.stores)) {
          parsedObj.stores.forEach((st: any) => {
            if (typeof st === 'string' && st.trim()) detectedStores.push(st.trim());
          });
        }
      }

      if (allItems.length === 0) throw new Error('レシートから品目と金額を読み取れませんでした');
      receiptState = allItems;
      pendingReceiptCategory = detectedCats[0] || '食費';
      const uniqStores = Array.from(new Set(detectedStores));
      pendingReceiptTitle = uniqStores.length === 1
        ? `🧾 ${uniqStores[0]} (${allItems.length}品)`
        : (files.length > 1 ? `🧾 レシート${files.length}枚 (${allItems.length}品)` : `🧾 レシート (${allItems.length}品)`);
      if (q('#receiptAutoCat')) q('#receiptAutoCat').value = pendingReceiptCategory;
      renderReceiptItems();
    } catch (err: any) {
      alert(err.message);
      q('#receiptModal').style.display = 'none';
    }
    q('#receiptInput').value = '';
  });

  q('#closeReceiptBtn')?.addEventListener('click', () => { q('#receiptModal').style.display = 'none'; });
  q('#applyReceiptBtn')?.addEventListener('click', () => {
    let total = 0;
    receiptState.forEach(i => {
      if(i.split === 'half') total += i.price / 2;
      if(i.split === 'partner') total += i.price;
    });
    pendingReceiptItems = receiptState.map(i => ({ ...i }));
    const chosenCat = val('#receiptAutoCat') || pendingReceiptCategory || '食費';
    pendingReceiptCategory = chosenCat;
    const newAmt = Math.round(total).toString();
    const newTitle = val('#title').trim() || pendingReceiptTitle || `🧾 レシート (${pendingReceiptItems.length}品)`;
    q('#amount').value = newAmt;
    q('#title').value = newTitle;
    if (q('#cat')) q('#cat').value = chosenCat;
    q('#receiptModal').style.display = 'none';
    render(false);
    showToast(`📝 仕分け＆カテゴリ「${chosenCat}」を反映しました！`); 
  });

  q('#monthSelect')?.addEventListener('change', (e: any) => { currentMonth = e.target.value; render(); });
  document.querySelectorAll('.history-mode-btn').forEach((b: any) => {
    b.onclick = () => {
      historyViewMode = b.dataset.mode === 'chart' ? 'chart' : 'timeline';
      render(false);
    };
  });
  document.querySelectorAll('[data-op]').forEach((b: any) => { b.onclick = (e: Event) => { e.preventDefault(); const input = q('#amount'); input.value += b.dataset.op; showCalc(); input.focus(); }; });
  document.querySelectorAll('[data-plus]').forEach((b: any) => { b.onclick = (e: Event) => { e.preventDefault(); const n = calc(); q('#amount').value = String((Number.isFinite(n) ? n : 0) + Number(b.dataset.plus)); showCalc(); q('#amount').focus(); }; });

  if (q('#clear')) q('#clear').onclick = (e: Event) => {
    e.preventDefault();
    pendingReceiptItems = [];
    pendingReceiptCategory = '';
    pendingReceiptTitle = '';
    pendingVoiceDetail = null;
    q('#amount').value = '';
    if (q('#title')) q('#title').value = '';
    if (q('#cat')) q('#cat').value = '';
    showCalc();
    render(false);
    q('#amount').focus();
  };
  if (q('#split')) q('#split').onclick = (e: Event) => { e.preventDefault(); const n = calc(); if (Number.isFinite(n) && n > 0) { q('#amount').value = String(Math.round(n / 2)); showCalc(); q('#amount').focus(); } };

  q('#utilModeToggle')?.addEventListener('click', () => { utilViewMode = utilViewMode === 'trend' ? 'average' : 'trend'; render(); });

  // 💧 水道・光熱費：検針票・請求書・明細スクショから複数枚まとめてAI自動読取＆月別仕分け
  q('#btnUtilScan')?.addEventListener('click', () => {
    if (isScanningUtil) return;
    q('#utilPhotoInput')?.click();
  });

  q('#utilPhotoInput')?.addEventListener('change', async (e: any) => {
    const files: File[] = Array.from(e.target.files || []).slice(0, 10);
    if (files.length === 0) return;
    isScanningUtil = true;
    pendingUtilScanItems = [];
    const btn = q('#btnUtilScan');
    const statusEl = q('#utilScanStatus');
    const batchWrap = q('#utilScanBatchWrap');
    if (btn) { btn.textContent = '🤖 解析中…'; btn.disabled = true; }
    if (statusEl) { statusEl.textContent = `AIが${files.length > 1 ? `${files.length}枚の画像から月別・種別ごとに` : '画像から請求月・種別・金額を'}読み取っています…`; statusEl.style.color = '#E2556F'; }
    if (batchWrap) batchWrap.style.display = 'none';

    try {
      const todayYM = new Date().toISOString().slice(0, 7);
      const collected: { type: 'water' | 'energy'; month: string; amount: number; note: string }[] = [];
      const chunkSize = 4;

      for (let i = 0; i < files.length; i += chunkSize) {
        const chunk = files.slice(i, i + chunkSize);
        if (files.length > chunkSize && statusEl) {
          statusEl.textContent = `AIが画像を解析中… (${Math.min(i + chunk.length, files.length)}/${files.length}枚)`;
        }
        const prompt = `添付された${chunk.length}枚の画像は水道代・電気代・ガス代などの検針票、請求書、またはアプリの料金明細スクリーンショットです。
すべての画像から請求データを1件ずつ漏らさず抽出し、必ず対象年月ごとに分けてJSONオブジェクトのみ出力せよ。
ルール:
- typeは水道・下水道なら"water"、電気・ガス・光熱費なら"energy"。
- monthは対象年月を"YYYY-MM"形式（例:"${todayYM}"）で出力。年が省略されている場合は直近の年月（現在:${todayYM}）を推測すること。複数月が載っている場合は月ごとに別アイテムにすること。
- amountは請求金額（税込合計の整数、カンマや円は不要）。
- noteは「電気代」「ガス代」「上下水道」「電気＋ガス」など短い内訳ラベル（10文字以内）。
- 読み取れない場合は {"items":[]} を出力せよ。
出力例: {"items":[{"type":"energy","month":"2026-10","amount":5820,"note":"電気代"},{"type":"water","month":"2026-11","amount":3400,"note":"水道代"}]}`;

        const parts: any[] = [{ text: prompt }];
        for (const f of chunk) {
          const base64Data = await compressImageToBase64(f, 900);
          parts.push({ inlineData: { mimeType: 'image/jpeg', data: base64Data } });
        }

        const resText = await callGeminiAPI(parts, true);
        const parsedObj = JSON.parse(resText);
        const rawItems = Array.isArray(parsedObj) ? parsedObj : (parsedObj?.items || []);
        rawItems.forEach((it: any) => {
          const amt = Math.round(Number(it?.amount) || 0);
          if (amt <= 0) return;
          collected.push({
            type: (it?.type === 'water' ? 'water' : 'energy') as 'water' | 'energy',
            month: typeof it?.month === 'string' && /^\d{4}-\d{2}$/.test(it.month) ? it.month : todayYM,
            amount: amt,
            note: typeof it?.note === 'string' ? it.note.trim() : ''
          });
        });
      }

      // 月別（新しい順）にソート
      const items = collected.sort((a, b) => b.month.localeCompare(a.month) || a.type.localeCompare(b.type));

      if (items.length === 0) {
        if (statusEl) { statusEl.textContent = '⚠️ 金額や明細を読み取れませんでした。明るい場所で撮り直すか、スクショをお試しください'; statusEl.style.color = '#C43E57'; }
        showToast('画像から料金を読み取れませんでした', true);
        return;
      }

      pendingUtilScanItems = items;
      const first = items[0];
      if (q('#utilMonth')) q('#utilMonth').value = first.month;
      if (q('#utilType')) q('#utilType').value = first.type;
      if (q('#utilAmount')) q('#utilAmount').value = String(first.amount);
      if (q('#utilNote')) q('#utilNote').value = first.note || '';

      if (items.length === 1 && files.length === 1) {
        if (statusEl) {
          statusEl.textContent = `✅ 読取完了：${first.month} ${first.type === 'water' ? '水道代' : '光熱費'}${first.note ? `(${first.note})` : ''} ${yen(first.amount)} を入力欄に反映しました！`;
          statusEl.style.color = '#1F6E50';
        }
        showToast('📷 画像から金額を入力欄に反映しました！');
      } else {
        // 月ごとにグループ化して表示
        const byMonth: Record<string, { item: any; idx: number }[]> = {};
        items.forEach((it, idx) => {
          if (!byMonth[it.month]) byMonth[it.month] = [];
          byMonth[it.month].push({ item: it, idx });
        });
        const monthKeys = Object.keys(byMonth).sort().reverse();

        if (statusEl) {
          statusEl.textContent = `✅ ${files.length}枚の画像から ${monthKeys.length}ヶ月分・計${items.length}件を月別に自動仕分けしました！`;
          statusEl.style.color = '#1F6E50';
        }
        if (batchWrap) {
          batchWrap.style.display = 'block';
          batchWrap.innerHTML = `
            <div style="font-size:11.5px; font-weight:800; color:#C43E57; margin-bottom:8px;">📷 月別に自動仕分けした料金（${monthKeys.length}ヶ月・${items.length}件）</div>
            ${monthKeys.map(m => `
              <div style="margin-bottom:8px; background:#fff; border:1px solid #F1D9E0; border-radius:10px; padding:8px 10px;">
                <div style="font-size:11.5px; font-weight:800; color:#211C1F; margin-bottom:4px;">📅 ${m.split('-')[0]}年${parseInt(m.split('-')[1], 10)}月</div>
                ${byMonth[m].map(({ item: it, idx }) => `
                  <label style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:5px 0; border-top:1px solid #F7EEF1; font-size:12.5px; cursor:pointer;">
                    <span style="display:flex; align-items:center; gap:6px; min-width:0;">
                      <input type="checkbox" class="util-scan-check" data-idx="${idx}" checked style="width:15px; height:15px; accent-color:#E2556F; flex-shrink:0;">
                      <span><b>${it.type === 'water' ? '💧 水道代' : '⚡ 光熱費'}</b>${it.note ? ` <span class="muted">(${esc(it.note)})</span>` : ''}</span>
                    </span>
                    <b style="font-variant-numeric:tabular-nums; white-space:nowrap;">${yen(it.amount)}</b>
                  </label>
                `).join('')}
              </div>
            `).join('')}
            <button id="btnAddAllScannedUtils" type="button" class="primary full" style="margin-top:6px; padding:11px; font-size:13px;">チェックした料金を月別にまとめて記録する</button>
          `;
          q('#btnAddAllScannedUtils')?.addEventListener('click', () => {
            const checkedIndices = Array.from(document.querySelectorAll('.util-scan-check'))
              .filter((cb: any) => cb.checked)
              .map((cb: any) => Number(cb.dataset.idx));
            if (checkedIndices.length === 0) return showToast('⚠️ 記録する項目にチェックを入れてください', true);
            const utils = getSharedList('utils');
            checkedIndices.forEach((idx, order) => {
              const it = pendingUtilScanItems[idx];
              if (!it) return;
              utils.push({ id: `${Date.now()}_${order}`, month: it.month, type: it.type, amount: it.amount, note: it.note || '' });
            });
            saveSharedList('utils', utils);
            pendingUtilScanItems = [];
            showToast(`💧 ${checkedIndices.length}件を月別にまとめて記録しました！`);
            render();
          });
        }
        showToast(`📷 ${monthKeys.length}ヶ月分（${items.length}件）を月別に仕分けました！`);
      }
    } catch (err: any) {
      if (statusEl) { statusEl.textContent = `⚠️ ${err?.message || '解析に失敗しました'}`; statusEl.style.color = '#C43E57'; }
      alert(err?.message || '画像の解析に失敗しました');
    } finally {
      isScanningUtil = false;
      e.target.value = '';
      if (btn) { btn.textContent = '📷 画像読込 (複数OK)'; btn.disabled = false; }
    }
  });

  q('#addUtilBtn')?.addEventListener('click', () => {
    const month = val('#utilMonth'); const type = val('#utilType'); const amount = Number(val('#utilAmount')); const note = val('#utilNote').trim();
    if (!month || !amount) { showToast('⚠️ 月と金額を入力してください', true); return; }
    const utils = getSharedList('utils');
    utils.push({ id: Date.now().toString(), month, type, amount, note });
    saveSharedList('utils', utils); 
    pendingUtilScanItems = [];
    showToast('💧 記録しました');
    q('#utilAmount').value = '';
    if (q('#utilNote')) q('#utilNote').value = '';
    render();
  });

  document.querySelectorAll('.del-util').forEach((b: any) => b.onclick = () => {
    if (!confirm('この記録を削除しますか？')) return;
    let utils = getSharedList('utils');
    utils = utils.filter((u: any) => u.id !== b.dataset.id);
    saveSharedList('utils', utils); render();
  });

  // ----------------------------------------
  // 🛒 リアルタイム共有 買い物リスト
  // ----------------------------------------
  const addShopItem = () => {
    const itemName = val('#shopItemName').trim();
    const cat = val('#shopItemCat') || 'スーパー';
    if (!itemName) return showToast('⚠️ 買うものを入力してください', true);
    const shop = getSharedList('shop');
    const names = itemName.split(/[、,\n]+/).map((s: string) => s.trim()).filter(Boolean);
    names.forEach((n: string, idx: number) => {
      shop.push({
        id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        name: n,
        cat,
        done: false,
        addedBy: uid,
        createdAt: Date.now()
      });
    });
    saveSharedList('shop', shop);
    if (q('#shopItemName')) q('#shopItemName').value = '';
    showToast(names.length > 1 ? `🛒 ${names.length}点を追加しました！` : `🛒 「${names[0]}」を追加しました`);
    render(false);
  };

  q('#btnAddShopItem')?.addEventListener('click', addShopItem);
  q('#shopItemName')?.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); addShopItem(); }
  });

  document.querySelectorAll('.toggle-shop-item').forEach((b: any) => {
    b.onclick = () => {
      const shop = getSharedList('shop');
      const target = shop.find((it: any) => it.id === b.dataset.id);
      if (!target) return;
      target.done = !target.done;
      target.doneAt = target.done ? Date.now() : null;
      saveSharedList('shop', shop);
      render(false);
    };
  });

  document.querySelectorAll('.del-shop-item').forEach((b: any) => {
    b.onclick = () => {
      const shop = getSharedList('shop').filter((it: any) => it.id !== b.dataset.id);
      saveSharedList('shop', shop);
      render(false);
    };
  });

  q('#btnClearCheckedShop')?.addEventListener('click', () => {
    const shop = getSharedList('shop').filter((it: any) => !it.done);
    saveSharedList('shop', shop);
    showToast('🧹 チェック済みを消去しました');
    render(false);
  });

  q('#btnShopToExpense')?.addEventListener('click', () => {
    const shop = getSharedList('shop');
    const checked = shop.filter((it: any) => it.done);
    if (checked.length === 0) return;
    const summaryNames = checked.slice(0, 3).map((it: any) => it.name).join('・') + (checked.length > 3 ? ` 他${checked.length - 3}点` : '');
    const hasDaily = checked.every((it: any) => it.cat === '日用品' || it.cat === 'ドラッグ');
    setTab('entry');
    if (q('#title')) q('#title').value = `🛒 ${summaryNames}`;
    if (q('#cat')) q('#cat').value = hasDaily ? '生活' : '食費';
    q('#amount')?.focus();
    showToast('💰 入力画面に反映しました！金額を入れて追加してください');
  });

  // ----------------------------------------
  // 🗂️ 暮らし情報メモ（AI写真読取対応）
  // ----------------------------------------
  document.querySelectorAll('.vault-filter-chip').forEach((chip: any) => {
    chip.onclick = () => {
      vaultFilter = chip.dataset.cat || 'すべて';
      render(false);
    };
  });

  q('#btnVaultScan')?.addEventListener('click', () => {
    if (isScanningVault) return;
    q('#vaultPhotoInput')?.click();
  });

  q('#vaultPhotoInput')?.addEventListener('change', async (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;
    isScanningVault = true;
    const btn = q('#btnVaultScan');
    const statusEl = q('#vaultScanStatus');
    if (btn) { btn.textContent = '🤖 解析中…'; btn.disabled = true; }
    if (statusEl) { statusEl.textContent = 'AIが写真から重要情報（SSID・パスワード・契約内容・期限など）を抽出しています…'; statusEl.style.color = '#E2556F'; }

    try {
      const base64Data = await compressImageToBase64(file, 900);
      const prompt = `この画像はふたり暮らしで共有したい情報（Wi-Fiルーターのシール、ゴミ出しカレンダー、賃貸契約書、家電の保証書、鍵や宅配ボックス番号など）の写真です。
重要な情報を整理し、以下のJSONオブジェクトのみ出力せよ。
{"category":"Wi-Fi・通信|ゴミ出し|契約・賃貸|家電・保証|カギ・暗証番号|その他 のいずれか","title":"分かりやすい短いタイトル","content":"パスワード・SSID・ルール・連絡先・型番などを改行区切りで簡潔に","expireDate":"有効期限や更新日があればYYYY-MM-DD、なければ空文字"}`;
      const resText = await callGeminiAPI([
        { text: prompt },
        { inlineData: { mimeType: 'image/jpeg', data: base64Data } }
      ], true);
      const parsed = JSON.parse(resText);
      const validCats = ['Wi-Fi・通信', 'ゴミ出し', '契約・賃貸', '家電・保証', 'カギ・暗証番号', 'その他'];
      if (q('#vaultCat') && validCats.includes(parsed?.category)) q('#vaultCat').value = parsed.category;
      if (q('#vaultTitle') && parsed?.title) q('#vaultTitle').value = String(parsed.title).trim();
      if (q('#vaultContent') && parsed?.content) q('#vaultContent').value = String(parsed.content).trim();
      if (q('#vaultExpire') && typeof parsed?.expireDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.expireDate)) {
        q('#vaultExpire').value = parsed.expireDate;
      }
      if (statusEl) {
        statusEl.textContent = '✅ 読取完了！内容を確認して「保存してふたりで共有」を押してください';
        statusEl.style.color = '#1F6E50';
      }
      showToast('📷 写真から暮らし情報を自動入力しました！');
    } catch (err: any) {
      if (statusEl) { statusEl.textContent = `⚠️ ${err?.message || '解析に失敗しました'}`; statusEl.style.color = '#C43E57'; }
      alert(err?.message || '画像の解析に失敗しました');
    } finally {
      isScanningVault = false;
      e.target.value = '';
      if (btn) { btn.textContent = '📷 写真からAI入力'; btn.disabled = false; }
    }
  });

  q('#btnAddVault')?.addEventListener('click', () => {
    const category = val('#vaultCat') || 'その他';
    const title = val('#vaultTitle').trim();
    const content = val('#vaultContent').trim();
    const expireDate = val('#vaultExpire') || '';
    if (!title || !content) return showToast('⚠️ タイトルと内容を入力してください', true);
    const vault = getSharedList('vault');
    vault.push({
      id: Date.now().toString(),
      category,
      title,
      content,
      expireDate,
      createdBy: uid,
      createdAt: getToday()
    });
    saveSharedList('vault', vault);
    showToast('🗂️ 暮らし情報を保存・共有しました！');
    render(false);
  });

  document.querySelectorAll('.copy-vault-btn').forEach((b: any) => {
    b.onclick = async () => {
      const vault = getSharedList('vault');
      const target = vault.find((v: any) => v.id === b.dataset.id);
      if (!target) return;
      try {
        await navigator.clipboard.writeText(target.content);
        showToast(`📋 「${target.title}」をコピーしました`);
      } catch {
        showToast('コピーに失敗しました', true);
      }
    };
  });

  document.querySelectorAll('.del-vault-btn').forEach((b: any) => {
    b.onclick = () => {
      if (!confirm('このメモを削除しますか？')) return;
      const vault = getSharedList('vault').filter((v: any) => v.id !== b.dataset.id);
      saveSharedList('vault', vault);
      render(false);
    };
  });

  // ----------------------------------------
  // ✈️ 旅行・イベント特別予算フォルダ
  // ----------------------------------------
  q('#btnToggleNewTrip')?.addEventListener('click', () => {
    const card = q('#newTripCard');
    if (card) card.style.display = card.style.display === 'none' ? 'block' : 'none';
  });

  q('#btnCreateTrip')?.addEventListener('click', () => {
    const tripName = val('#tripName').trim();
    const date = val('#tripDate') || getToday();
    const budget = Math.max(0, Math.round(Number(val('#tripBudget')) || 0));
    if (!tripName) return showToast('⚠️ イベント名を入力してください', true);
    const trips = getSharedList('trips');
    const newId = `trip_${Date.now()}`;
    trips.unshift({
      id: newId,
      name: tripName,
      date,
      budget,
      items: [],
      createdAt: Date.now()
    });
    activeTripId = newId;
    saveSharedList('trips', trips);
    showToast(`✈️ 「${tripName}」を作成しました！`);
    render(false);
  });

  document.querySelectorAll('.trip-select-chip').forEach((chip: any) => {
    chip.onclick = () => {
      activeTripId = chip.dataset.id || '';
      render(false);
    };
  });

  q('#btnDeleteActiveTrip')?.addEventListener('click', () => {
    const trips = getSharedList('trips');
    const target = trips.find((t: any) => t.id === activeTripId);
    if (!target) return;
    if (!confirm(`「${target.name}」と中の支出データをすべて削除しますか？`)) return;
    const next = trips.filter((t: any) => t.id !== activeTripId);
    activeTripId = next[0]?.id || '';
    saveSharedList('trips', next);
    showToast('🗑️ プロジェクトを削除しました');
    render(false);
  });

  q('#btnAddTripExp')?.addEventListener('click', async () => {
    const trips = getSharedList('trips');
    const trip = trips.find((t: any) => t.id === activeTripId);
    if (!trip) return;
    const title = val('#tripExpTitle').trim();
    const amount = Math.round(Number(val('#tripExpAmount')) || 0);
    const category = val('#tripExpCat') || 'その他';
    const payer_id = val('#tripExpPayer') || uid;
    const split = val('#tripExpSplit') || 'half';
    const syncMain = Boolean(q('#tripExpSyncMain')?.checked);

    if (!title || amount <= 0) return showToast('⚠️ 内容と金額を入力してください', true);

    if (!Array.isArray(trip.items)) trip.items = [];
    trip.items.push({
      id: `te_${Date.now()}`,
      title,
      amount,
      category,
      payer_id,
      split,
      date: getToday()
    });
    saveSharedList('trips', trips);

    if (syncMain) {
      const claimAmt = split === 'half' ? Math.round(amount / 2) : (split === 'partner' ? amount : 0);
      if (claimAmt > 0) {
        const mainTitle = `✈️ ${trip.name}: ${title}`;
        await supabase.rpc('add_shared_expense', {
          input_pair_id: pair,
          input_title: mainTitle,
          input_amount: claimAmt,
          input_payer_id: payer_id,
          input_category: '旅行',
          input_expense_date: getToday(),
          input_memo: JSON.stringify({
            type: 'smart',
            rawText: `${trip.name} / ${title} (総額${yen(amount)})`,
            totalAmount: amount,
            splitText: split === 'half' ? '折半(50%)' : '相手全額(100%)',
            note: `旅行フォルダ「${trip.name}」から連携`
          })
        });
        await load();
      }
    }

    showToast(syncMain ? '✈️ 旅行費＆メイン家計簿に追加しました！' : '✈️ 旅行費を追加しました！');
    render(false);
  });

  document.querySelectorAll('.del-trip-exp').forEach((b: any) => {
    b.onclick = () => {
      if (!confirm('この旅行費を削除しますか？')) return;
      const trips = getSharedList('trips');
      const trip = trips.find((t: any) => t.id === activeTripId);
      if (!trip || !Array.isArray(trip.items)) return;
      trip.items = trip.items.filter((it: any) => it.id !== b.dataset.id);
      saveSharedList('trips', trips);
      render(false);
    };
  });

  q('#btnCopyTripSummary')?.addEventListener('click', async () => {
    const trips = getSharedList('trips');
    const trip = trips.find((t: any) => t.id === activeTripId);
    if (!trip) return;
    const items = Array.isArray(trip.items) ? trip.items : [];
    const total = items.reduce((s: number, it: any) => s + (Number(it.amount) || 0), 0);
    let myNet = 0;
    items.forEach((it: any) => {
      const amt = Number(it.amount) || 0;
      const claim = it.split === 'partner' ? amt : (it.split === 'mine' ? 0 : amt / 2);
      if (it.payer_id === uid) myNet += claim;
      else myNet -= claim;
    });
    const settleAmt = Math.round(Math.abs(myNet));
    const settleLine = settleAmt === 0
      ? '精算：ぴったり完了✨'
      : (myNet > 0 ? `精算：${partnerName} → ${myName} へ ${yen(settleAmt)}` : `精算：${myName} → ${partnerName} へ ${yen(settleAmt)}`);
    const lines = [
      `✈️ 【${trip.name}】まとめ (${trip.date || ''})`,
      `合計：${yen(total)}（1人あたり ${yen(Math.round(total / 2))}）`,
      settleLine,
      '',
      ...items.map((it: any) => `・${it.title} (${it.category}) ${yen(it.amount)} [${nameFn(it.payer_id)}]`)
    ].join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      showToast('📋 旅行まとめをコピーしました！LINEに貼れます');
    } catch {
      showToast('コピーに失敗しました', true);
    }
  });

  q('#settleFullBtn')?.addEventListener('click', () => { q('#settleAmount').value = state.amount; });

  q('#addSubBtn')?.addEventListener('click', async () => {
    const title = val('#subTitle').trim(); const amount = Number(val('#subAmount')); const date = val('#subDate'); const payer = val('#subPayer');
    if (!title || !amount || !date) { showToast('⚠️ 名前、金額、日付を入力してください', true); return; }
    const subs = getSharedList('subs');
    subs.push({ id: Date.now().toString(), title, amount, date, payer_id: payer });
    saveSharedList('subs', subs); 
    showToast('🔄 サブスクを登録しました');
    await processAutoSubs();
    render();
  });

  document.querySelectorAll('.del-sub').forEach((b: any) => b.onclick = () => {
    if (!confirm('このサブスク設定を削除しますか？')) return;
    let subs = getSharedList('subs');
    subs = subs.filter((s: any) => s.id !== b.dataset.id);
    saveSharedList('subs', subs); render();
  });

  document.querySelectorAll('.sub-fill-btn').forEach((b: any) => b.onclick = () => {
    const subs = getSharedList('subs');
    const sub = subs.find((s: any) => s.id === b.dataset.id);
    if (sub) {
      q('#title').value = sub.title; q('#amount').value = sub.amount; q('#payer').value = sub.payer_id;
      document.querySelectorAll('.payer-btn').forEach((x: any) => x.classList.toggle('selected', x.dataset.payer === sub.payer_id));
      showCalc();
    }
  });

  q('#updateNameBtn')?.addEventListener('click', async () => {
    const newName = val('#myName').trim(); if (!newName) { showToast('⚠️ 名前を入力してください', true); return; }
    const { error } = await supabase.from('profiles').update({ display_name: newName }).eq('id', uid);
    if (error) return alert(error.message); 
    showToast('👤 名前を更新しました');
    await load(); render();
  });

  q('#delAllBtn')?.addEventListener('click', async () => {
    if (!confirm('【警告】\nすべての支出履歴と精算履歴を完全に削除します。\nこの操作は元に戻せません。よろしいですか？')) return;
    await supabase.from('expenses').delete().eq('pair_id', pair); await supabase.from('settlements').delete().eq('pair_id', pair);
    alert('すべての履歴を削除しました'); currentMonth = 'all'; await load(); render();
  });

  q('#resetUtilsBtn')?.addEventListener('click', () => {
    if (!confirm('【警告】\n水道代・光熱費の記録をすべて削除します。\nよろしいですか？')) return;
    saveSharedList('utils', []); alert('水道代・光熱費の記録をすべて削除しました'); render();
  });

  // ----------------------------------------
  // 🔐 管理者モードのイベントハンドラ
  // ----------------------------------------
  q('#toggleAdminModeBtn')?.addEventListener('click', () => {
    if (!isAdminMode) {
      const pw = prompt('🔐 管理者モードを開くにはパスワードを入力してください:');
      if (pw === null) return;
      if (pw !== '013000') {
        showToast('⚠️ パスワードが違います', true);
        return;
      }
      isAdminMode = true;
      showToast('🔓 管理者モードを解除しました');
    } else {
      isAdminMode = false;
    }
    render(false);
  });

  document.querySelectorAll('.admin-filter-btn').forEach((b: any) => {
    b.onclick = () => {
      adminFilter = b.dataset.filter;
      adminSelectedExpIds = [];
      render(false);
    };
  });

  document.querySelectorAll('.admin-exp-check').forEach((cb: any) => {
    cb.onchange = () => {
      const id = cb.dataset.id;
      if (cb.checked) {
        if (!adminSelectedExpIds.includes(id)) adminSelectedExpIds.push(id);
      } else {
        adminSelectedExpIds = adminSelectedExpIds.filter(x => x !== id);
      }
      const delSelBtn = q('#btnAdminDeleteSelected');
      if (delSelBtn) delSelBtn.textContent = `選択した項目 (${adminSelectedExpIds.length}件) を完全削除`;
    };
  });

  q('#btnAdminSelectAll')?.addEventListener('click', () => {
    const visibleChecks = Array.from(document.querySelectorAll('.admin-exp-check')) as HTMLInputElement[];
    const allIds = visibleChecks.map(c => c.dataset.id!);
    const allSelected = allIds.length > 0 && allIds.every(id => adminSelectedExpIds.includes(id));
    adminSelectedExpIds = allSelected ? [] : allIds;
    render(false);
  });

  // 1件ずつ完全削除（DBから物理削除）
  document.querySelectorAll('.admin-hard-del-one').forEach((b: any) => {
    b.onclick = async () => {
      const id = b.dataset.id;
      const target = expenses.find(x => x.id === id);
      if (!target) return;
      const cleanTitle = typeof target.title === 'string' && target.title.startsWith('[削除済]')
        ? target.title.replace('[削除済] ', '').split('::').slice(1).join('::')
        : target.title;
      if (!confirm(`「${cleanTitle} (${yen(target.amount)})」をデータベースから【完全削除】しますか？\n（薄く残るログも完全に消去され、元に戻せません）`)) return;

      expenses = expenses.filter(x => x.id !== id);
      adminSelectedExpIds = adminSelectedExpIds.filter(x => x !== id);
      render(false);

      const { error } = await supabase.from('expenses').delete().eq('id', id);
      if (error) {
        showToast('⚠️ 完全削除に失敗しました: ' + error.message, true);
        await load();
        render(false);
      } else {
        showToast('🗑️ 履歴から完全に消去しました');
        await load();
        render(false);
      }
    };
  });

  // 選択した複数項目を一括完全削除
  q('#btnAdminDeleteSelected')?.addEventListener('click', async () => {
    if (adminSelectedExpIds.length === 0) return showToast('⚠️ 完全削除する項目にチェックを入れてください', true);
    if (!confirm(`選択した ${adminSelectedExpIds.length} 件の履歴をデータベースから【完全削除】しますか？\n（この操作は元に戻せません）`)) return;

    const idsToDelete = [...adminSelectedExpIds];
    expenses = expenses.filter(x => !idsToDelete.includes(x.id));
    adminSelectedExpIds = [];
    render(false);

    const { error } = await supabase.from('expenses').delete().in('id', idsToDelete);
    if (error) {
      showToast('⚠️ 完全削除に失敗しました: ' + error.message, true);
    } else {
      showToast(`🗑️ ${idsToDelete.length}件を完全に消去しました`);
    }
    await load();
    render(false);
  });

  // 薄くなっている「[削除済]」ログのみを一括で完全消去
  q('#btnPurgeAllDeleted')?.addEventListener('click', async () => {
    const delIds = expenses
      .filter(e => typeof e.title === 'string' && e.title.startsWith('[削除済]'))
      .map(e => e.id);
    if (delIds.length === 0) return showToast('削除済みのログはありません');
    if (!confirm(`薄くなっている「[削除済]」ログ（${delIds.length}件）をすべてデータベースから【完全消去】しますか？`)) return;

    expenses = expenses.filter(x => !delIds.includes(x.id));
    adminSelectedExpIds = adminSelectedExpIds.filter(id => !delIds.includes(id));
    render(false);

    const { error } = await supabase.from('expenses').delete().in('id', delIds);
    if (error) {
      showToast('⚠️ 完全消去に失敗しました: ' + error.message, true);
    } else {
      showToast(`🧹 削除済みログ ${delIds.length}件を完全消去しました！`);
    }
    await load();
    render(false);
  });

  // タイムラインで「[削除済]」を隠すトグル
  q('#btnToggleHideDeleted')?.addEventListener('click', () => {
    hideDeletedInTimeline = !hideDeletedInTimeline;
    localStorage.setItem('pp_hide_deleted', hideDeletedInTimeline ? '1' : '0');
    showToast(hideDeletedInTimeline ? '👁️ タイムラインの[削除済]ログを非表示にしました' : '👁️ タイムラインの[削除済]ログを表示するようにしました');
    render(false);
  });

  // 部屋名（ペア名）の変更
  q('#btnUpdatePairName')?.addEventListener('click', async () => {
    const newPairName = val('#adminPairName').trim();
    if (!newPairName) return showToast('⚠️ 部屋名を入力してください', true);
    const { error } = await supabase.from('pairs').update({ name: newPairName }).eq('id', pair);
    if (error) return showToast('⚠️ 部屋名の変更に失敗しました: ' + error.message, true);
    showToast('🏠 部屋名を更新しました！');
    render(false);
  });

  // サブスク処理済フラグのリセット＆再実行
  q('#btnResetSubFlags')?.addEventListener('click', async () => {
    if (!confirm('登録されているサブスクの「今月の自動追加済みフラグ」をリセットし、今すぐ自動追加チェックを再実行しますか？')) return;
    const subs = getSharedList('subs');
    subs.forEach((s: any) => { delete s.lastProcessedMonth; });
    saveSharedList('subs', subs);
    showToast('🔄 フラグをリセットしました。自動追加を実行します...');
    await processAutoSubs();
    render(false);
  });

  // CSVエクスポート
  q('#btnExportCsv')?.addEventListener('click', () => {
    if (expenses.length === 0) return showToast('⚠️ 出力する履歴がありません', true);
    const header = '日付,内容,請求額,支払者,カテゴリー,ステータス\n';
    const rows = expenses.map(e => {
      const isDel = typeof e.title === 'string' && e.title.startsWith('[削除済]');
      const cleanTitle = (isDel ? e.title.replace('[削除済] ', '').split('::').slice(1).join('::') : (e.title || '')).replace(/"/g, '""');
      const payerName = nameFn(e.payer_id).replace(/"/g, '""');
      const cat = (e.category || 'その他').replace(/"/g, '""');
      const status = isDel ? '削除済' : '有効';
      return `"${e.expense_date || ''}","${cleanTitle}",${e.amount},"${payerName}","${cat}","${status}"`;
    }).join('\n');
    const bom = new Uint8Array([0xEF, 0xBB, 0xBF]);
    const blob = new Blob([bom, header + rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PairPocket_Expenses_${getToday()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('📥 CSVファイルを書き出しました');
  });

  // キャッシュ再構築
  q('#btnClearLocalCache')?.addEventListener('click', async () => {
    localStorage.removeItem('pp_cache');
    await load();
    render(false);
    showToast('🧹 キャッシュを再構築しました！');
  });

  document.querySelectorAll('[data-payer]').forEach((b: any) => b.onclick = () => {
    q('#payer').value = b.dataset.payer;
    document.querySelectorAll('[data-payer]').forEach((x: any) => x.classList.remove('selected')); b.classList.add('selected');
  });

  document.querySelectorAll('.edit').forEach((b: any) => b.onclick = () => {
    const id = b.dataset.id;
    const e = expenses.find(x => x.id === id);
    if (!e) return;
    
    q('#editId').value = e.id;
    q('#editAmount').value = e.amount;
    q('#editTitle').value = e.title;
    q('#editCat').value = e.category || '';
    q('#editDate').value = e.expense_date || (e.created_at ? e.created_at.slice(0, 10) : getToday());
    q('#editPayer').value = e.payer_id;
    
    q('#editModal').style.display = 'flex';
  });

  q('#closeEditBtn')?.addEventListener('click', () => {
    q('#editModal').style.display = 'none';
  });

  q('#saveEditBtn')?.addEventListener('click', async () => {
    const id = val('#editId');
    const amount = Number(val('#editAmount'));
    const title = val('#editTitle').trim();
    const cat = val('#editCat');
    const date = val('#editDate');
    const payer = val('#editPayer');

    if (!title || !amount || amount <= 0) return showToast('⚠️ 正しい金額と内容を入力してください', true);

    const btn = q('#saveEditBtn');
    const sess = await ensureActiveSession();
    if (!sess.ok) {
      showToast(`⚠️ ${sess.error || '保存できませんでした'}`, true);
      if (sess.expired) authView('ログインの有効期限が切れました。もう一度ログインしてください。');
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    try {
      const updatedAt = new Date().toISOString();
      const { error } = await supabase.from('expenses').update({
        amount, title, category: cat, expense_date: date, payer_id: payer, updated_at: updatedAt
      }).eq('id', id);
      if (error) throw error;

      q('#editModal').style.display = 'none';
      await load();
      render(false);
      showToast('✏️ 編集を保存しました！');
    } catch (err: any) {
      showToast(`⚠️ 保存に失敗しました（${err?.message || '通信エラー'}）`, true);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '保存する'; }
    }
  });
  
  q('#out')?.addEventListener('click', logout);
  q('#amount')?.addEventListener('input', showCalc);
  q('#saveTop')?.addEventListener('click', () => save());
  document.querySelectorAll('.quick-cat-save').forEach((b: any) => {
    b.onclick = () => save(b.dataset.cat);
  });
  
  q('#settleBtn')?.addEventListener('click', () => {
    const inputAmt = Number(val('#settleAmount'));
    if (!inputAmt || inputAmt <= 0) return showToast('⚠️ 金額を正しく入力してください', true);
    if (inputAmt > state.amount) return showToast('⚠️ 残高より多い金額は入力できません', true);
    state.amount = inputAmt; settle(state);
  });
  
  document.querySelectorAll('.del').forEach((b: any) => b.onclick = async () => {
    const id = b.dataset.id; const e = expenses.find(x => x.id === id);
    if (!e) return;
    const sess = await ensureActiveSession();
    if (!sess.ok) {
      showToast(`⚠️ ${sess.error || '削除できませんでした'}`, true);
      if (sess.expired) authView('ログインの有効期限が切れました。もう一度ログインしてください。');
      return;
    }
    const delTitle = '[削除済] ' + uid + '::' + (e.title || '支出');
    b.disabled = true;
    try {
      const { error } = await supabase.from('expenses').update({ title: delTitle }).eq('id', id);
      if (error) throw error;
      e.title = delTitle;
      await load();
      render(false);
      showToast('🗑 削除しました');
    } catch (err: any) {
      b.disabled = false;
      showToast(`⚠️ 削除に失敗しました（${err?.message || '通信エラー'}）`, true);
    }
  });

  document.querySelectorAll('.restore').forEach((b: any) => b.onclick = async () => {
    if (!confirm('この履歴を元に戻しますか？')) return;
    const id = b.dataset.id; const e = expenses.find(x => x.id === id);
    if (!e) return;
    const sess = await ensureActiveSession();
    if (!sess.ok) {
      showToast(`⚠️ ${sess.error || '復元できませんでした'}`, true);
      if (sess.expired) authView('ログインの有効期限が切れました。もう一度ログインしてください。');
      return;
    }
    const originalTitle = e.title.replace('[削除済] ', '').split('::').slice(1).join('::');
    b.disabled = true;
    try {
      const { error } = await supabase.from('expenses').update({ title: originalTitle }).eq('id', id);
      if (error) throw error;
      e.title = originalTitle;
      await load();
      render(false);
      showToast('↩️ 復元しました');
    } catch (err: any) {
      b.disabled = false;
      showToast(`⚠️ 復元に失敗しました（${err?.message || '通信エラー'}）`, true);
    }
  });

  document.querySelectorAll('.undo-settle').forEach((b: any) => b.onclick = async () => {
    if (!confirm('この精算を取り消しますか？')) return;
    const id = b.dataset.id;
    const sess = await ensureActiveSession();
    if (!sess.ok) {
      showToast(`⚠️ ${sess.error || '取り消しできませんでした'}`, true);
      if (sess.expired) authView('ログインの有効期限が切れました。もう一度ログインしてください。');
      return;
    }
    b.disabled = true;
    try {
      const { error } = await supabase.from('settlements').delete().eq('id', id);
      if (error) throw error;
      await load();
      render(false);
      showToast('↩️ 精算を取り消しました');
    } catch (err: any) {
      b.disabled = false;
      showToast(`⚠️ 取り消しに失敗しました（${err?.message || '通信エラー'}）`, true);
    }
  });
}

async function settle(x: any) {
  if (!confirm(`${yen(x.amount)}を精算済みにしますか？`)) return;
  const sess = await ensureActiveSession();
  if (!sess.ok) {
    showToast(`⚠️ ${sess.error || '精算できませんでした'}`, true);
    if (sess.expired) authView('ログインの有効期限が切れました。もう一度ログインしてください。');
    return;
  }

  const btn = q('#settleBtn');
  if (btn) { btn.disabled = true; btn.textContent = '精算を記録中…'; }
  try {
    const { error } = await supabase.from('settlements').insert({
      pair_id: pair, from_user_id: x.sender, to_user_id: x.receiver, amount: Math.round(x.amount), created_by: uid, memo: 'アプリから精算'
    });
    if (error) throw error;
    await load();
    render(false);
    showToast('🎉 精算完了！');
  } catch (err: any) {
    showToast(`⚠️ 精算の記録に失敗しました（${err?.message || '通信エラー'}）`, true);
  } finally {
    const b = q('#settleBtn');
    if (b) { b.disabled = false; b.textContent = 'この金額で精算を記録する'; }
  }
}

async function save(quickCat?: string) {
  if (isSavingExpense) return;
  const amount = calc();
  if (!Number.isFinite(amount) || amount <= 0) return showToast('⚠️ 金額または計算式を確認してください', true);

  const sess = await ensureActiveSession();
  if (!sess.ok) {
    showToast(`⚠️ 追加できませんでした（${sess.error || '通信エラー'}）`, true);
    if (sess.expired) authView('ログインの有効期限が切れました。もう一度ログインしてください。');
    return;
  }

  const chosenCat = (typeof quickCat === 'string' && quickCat) ? quickCat : (val('#cat') || 'その他');
  const title = val('#title').trim() || ((typeof quickCat === 'string' && quickCat) ? quickCat : (val('#cat') || '支出'));
  const payerId = val('#payer') || uid;
  const cat = chosenCat;
  const date = getToday();
  const memoPayload = pendingReceiptItems.length > 0
    ? JSON.stringify({ type: 'receipt', items: pendingReceiptItems })
    : (pendingVoiceDetail ? JSON.stringify(pendingVoiceDetail) : null);

  isSavingExpense = true;
  const saveBtn = q('#saveTop');
  const quickBtns = Array.from(document.querySelectorAll('.quick-cat-save')) as HTMLButtonElement[];
  const needsApproval = members.length >= 2;
  const partnerName = members.find(m => m.user_id !== uid)?.profiles?.display_name || '相手';
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = needsApproval ? '申請中…' : '保存中…'; }
  quickBtns.forEach(b => { b.disabled = true; b.style.opacity = '0.6'; });

  try {
    if (needsApproval) {
      const newReq = {
        id: 'req_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        title,
        amount,
        payer_id: payerId,
        category: cat,
        expense_date: date,
        memo: memoPayload,
        requested_by: uid,
        created_at: new Date().toISOString()
      };
      const curList = getSharedList('pending_exp');
      const saveRes = await saveSharedListAsync('pending_exp', [newReq, ...curList]);
      if (!saveRes.ok) throw new Error(saveRes.error || '申請の送信に失敗しました');

      pendingReceiptItems = [];
      pendingReceiptCategory = '';
      pendingReceiptTitle = '';
      pendingVoiceDetail = null;
      if (q('#amount')) q('#amount').value = '';
      if (q('#title')) q('#title').value = '';
      if (q('#cat')) q('#cat').value = '';
      showCalc();
      render(false);
      showToast(`📩 「${title} (${yen(amount)})」を${partnerName}に申請しました！`);
    } else {
      const { error } = await supabase.rpc('add_shared_expense', {
        input_pair_id: pair,
        input_title: title,
        input_amount: amount,
        input_payer_id: payerId,
        input_category: cat,
        input_expense_date: date,
        input_memo: memoPayload
      });
      if (error) throw error;

      pendingReceiptItems = [];
      pendingReceiptCategory = '';
      pendingReceiptTitle = '';
      pendingVoiceDetail = null;
      if (q('#amount')) q('#amount').value = '';
      if (q('#title')) q('#title').value = '';
      if (q('#cat')) q('#cat').value = '';
      showCalc();

      const loadRes = await load();
      if (!loadRes.ok) {
        expenses.unshift({
          id: 'saved-' + Date.now(),
          pair_id: pair,
          title,
          amount,
          payer_id: payerId,
          category: cat,
          expense_date: date,
          memo: memoPayload,
          created_at: new Date().toISOString()
        });
      }
      render(false);
      showToast(`✅ 「${title} (${yen(amount)})」を追加しました！`);
    }
  } catch (err: any) {
    showToast(`⚠️ 送信できませんでした（${err?.message || '通信エラー・未接続'}）`, true);
  } finally {
    isSavingExpense = false;
    const sb = q('#saveTop');
    if (sb) { sb.disabled = false; sb.textContent = members.length >= 2 ? '📩 申請する' : '＋ 追加する'; }
    document.querySelectorAll('.quick-cat-save').forEach((b: any) => {
      b.disabled = false;
      b.style.opacity = '1';
    });
  }
}

async function logout() {
  if (pair && liveDbAvailable) await pollLiveState(false);
  if (livePollTimer) { clearInterval(livePollTimer); livePollTimer = null; }
  localStorage.removeItem('pp_cache');
  hasBooted = false;
  uid = '';
  pair = '';
  partnerOnline = false;
  lastGameVer = 0;
  await supabase.auth.signOut();
  boot();
}
function q(s: string) { return document.querySelector(s) as any; }
function val(s: string) { return q(s)?.value || ''; }
function fail(s: string) {
  app.innerHTML = `
    <main class="app" style="padding-top:48px !important;">
      <div class="card" style="text-align:center; padding:24px;">
        <div style="font-size:32px; margin-bottom:8px;">⚠️</div>
        <h2 style="margin-bottom:8px;">接続できませんでした</h2>
        <div class="muted" style="font-size:12.5px; margin-bottom:16px; word-break:break-word;">${esc(s)}</div>
        <button id="retryBootBtn" class="primary full">🔄 再読み込みする</button>
      </div>
    </main>
  `;
  q('#retryBootBtn')?.addEventListener('click', () => boot());
}

supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
    if (session && !hasBooted) boot();
  } else if (event === 'SIGNED_OUT') {
    hasBooted = false;
    uid = ''; pair = '';
    authView();
  }
});

boot();
