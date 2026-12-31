import { daysBetween } from "./dates";
import { isGenericShop, normalizeShop, payMethodOf, shopRelation } from "./rules";
import type { CardEntry } from "./types";

type Entry = CardEntry;

// 重複の処理（仕様書 §6）。クレカ明細の中で、信頼度の高い明細が低い明細を吸収する

/** 信頼度。予定 0 ＜ 手入力 1 ＜ カード速報 2 ＜ カード明細 3 */
export function rank(e: Entry): number {
  if (e.status === "plan") return 0;
  if (e.source === "card_statement") return 3;
  if (e.source === "card_flash") return 2;
  return 1;
}

export interface Merge {
  keep: Entry;
  absorb: Entry;
  patch: Partial<Entry>; // keep に書き足す項目（本人が入れた値）
}

export interface ReviewItem {
  entry: Entry;
  candidates: Entry[];
  reason: string;
}

export const isLive = (e: { merged_into?: string | null }) => !e.merged_into;

/**
 * 手入力の予定は未来の支出を先に押さえるメモ。当日になったら役目が終わり、
 * 実績が別に登録されるので、計算には入れない（二重に数えない）。
 * 定期由来の予定は実績が別に来ない記録なので対象外。
 */
export const isExpiredManualPlan = (e: { status: string; source: string; date: string }, today: string) =>
  e.status === "plan" && e.source === "manual" && e.date <= today;

const absDays = (a: Entry, b: Entry) => Math.abs(daysBetween(a.date, b.date));
const notDup = (a: Entry, b: Entry) => a.not_dup?.includes(b.id) || b.not_dup?.includes(a.id);

type Match = "auto" | "near" | null;

const isMail = (e: Entry) => e.source === "card_flash" || e.source === "card_statement";

/** 予定の名前・お店の欄から、お店の名前のヒントを取り出す（「定期代（モバイルSuica）」→ 定期代・モバイルSuica） */
function hints(plan: Entry): string[] {
  return [plan.shop, ...String(plan.name || "").split(/[（）()・＋+、,／/]/)].map((h) => normalizeShop(h)).filter((h) => h.length >= 3);
}

/** 手入力で選んだ払い方と、メールのお店の名前の後ろ書き（／ｉＤ など）が食い違うか。どちらか分からないか Apple Pay なら食い違わない */
function methodConflict(mail: Entry, manual: Entry): boolean {
  const m = manual.pay_method, x = payMethodOf(mail.shop);
  return !!m && m !== "apple" && !!x && m !== x;
}

function match(hi: Entry, lo: Entry): Match {
  if (notDup(hi, lo)) return null;
  const d = absDays(hi, lo);
  if (lo.status === "plan") {
    // 予定はカードを問わない。見込みの金額なので ±20% まで。ただし 3,000円未満は取り違えやすい（サブスクなど）ので、ぴったりのときだけ
    const ratio = lo.amount > 0 ? Math.abs(hi.amount - lo.amount) / lo.amount : 1;
    const tol = lo.amount >= 3000 ? 0.2 : 0;
    if (d > 7 || ratio > tol) return null;
    // 予定の名前かお店の欄にあるお店の名前が明細のお店に入っていれば、費目が違ってもまとめる（定期代のSuicaが「交通」で入るときなど）
    const shop = normalizeShop(hi.shop);
    const hinted = hints(lo).some((h) => shop.includes(h));
    if (hinted) return lo.source === "recurring" ? "auto" : "near";
    // それ以外は、費目が同じか、どちらかが未分類のときだけ
    if (hi.category && lo.category && hi.category !== lo.category) return null;
    // 一回きりの予定（飲み会・買い物など）は、同じ費目で似た金額の別の買い物と取り違えやすいので聞く。
    // ただし日付の決まっていない見込みの日なので、お店の手がかりがなければ、同じ日か1日違いのときだけ聞く
    if (lo.source !== "recurring") return d <= 1 ? "near" : null;
    // 定期のお金の予定は、費目がそろっているか、お店の名前が分からない明細（Mastercard加盟店など）なら自動でまとめる
    if (hi.category && hi.category === lo.category) return "auto";
    if (isGenericShop(hi.shop)) return "auto";
    // お店の名前が分かっていて費目が付いていない明細（知らないお店）は、別の買い物のことが多い。金額がぴったりのときだけ聞く
    return hi.amount === lo.amount ? "near" : null;
  }
  if (hi.card !== lo.card) return null;
  // お店の名前がどちらも分かっていて違えば、金額が同じでも別の買い物（同じ金額のコンビニの買い物はよくある）
  if (isMail(lo) && shopRelation(hi.shop, lo.shop) === "different") return null;
  // メールの明細と手入力・メールどうしは、どちらもその日に使ったものなので、日付は1日までしかずれない。
  // それより離れていれば別の買い物とし、聞かない
  if (d > 1) return null;
  if (lo.source === "manual" && methodConflict(hi, lo)) return null;
  if (hi.amount === lo.amount) return "auto";
  // 金額が少し違うのは、手で入れた金額がずれているときだけ。メールの明細どうしなら別の買い物
  if (lo.source !== "manual") return null;
  const ratio = lo.amount > 0 ? Math.abs(hi.amount - lo.amount) / lo.amount : 1;
  return ratio <= 0.1 ? "near" : null;
}

/** 吸収するときに、低いほうから引き継ぐ値 */
function inherit(keep: Entry, lo: Entry): Partial<Entry> {
  const p: Partial<Entry> = {};
  const userSet = lo.locked || (lo.status !== "plan" && lo.source === "manual");
  // 本人が入れた費目と、予定の費目（何の支払いか本人が決めたもの）を、ルールで付いた費目より優先する
  if ((userSet || lo.status === "plan") && lo.category && !keep.locked && lo.category !== keep.category) p.category = lo.category;
  else if (!keep.category && lo.category) p.category = lo.category;
  if (userSet && !keep.locked) p.locked = true;
  if (!keep.name && lo.name) p.name = lo.name;
  if (lo.locked && lo.group !== keep.group && !keep.locked) p.group = lo.group;
  else if (lo.status === "plan" && lo.group !== keep.group && !keep.locked) p.group = lo.group;
  if (!keep.memo && lo.memo) p.memo = lo.memo;
  if (!keep.tatekae && lo.tatekae) p.tatekae = lo.tatekae;
  if (lo.status === "plan" && lo.recurring_id && !keep.recurring_id) p.recurring_id = lo.recurring_id;
  if (lo.goal_id && !keep.goal_id) p.goal_id = lo.goal_id;
  if (lo.pay_method && !keep.pay_method) p.pay_method = lo.pay_method;
  return p;
}

/**
 * まだ吸収されていない明細どうしを比べ、自動でまとめるものと要確認のものを返す。
 * 信頼度の高い明細から順に、それより低い明細の中で相手を探す。
 */
export function findMerges(entries: Entry[]): { merges: Merge[]; review: ReviewItem[] } {
  // 吸収で引き継いだ値を、続く吸収にも渡すため写しで持つ
  const live = entries.filter((e) => isLive(e)).map((e) => ({ ...e }));
  const taken = new Set<string>();
  const merges: Merge[] = [];
  const review: ReviewItem[] = [];
  // 低い信頼度から順に処理する。手入力→予定、速報→手入力、明細→速報 と段を上がるように吸収する
  const order = live.filter((e) => rank(e) >= 1).sort((a, b) => rank(a) - rank(b) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const hi of order) {
    if (taken.has(hi.id)) continue;
    const lows = live.filter((lo) => lo.id !== hi.id && !taken.has(lo.id) && rank(lo) < rank(hi));
    const autos: Entry[] = [], nears: Entry[] = [];
    for (const lo of lows) {
      const m = match(hi, lo);
      if (m === "auto") autos.push(lo);
      else if (m === "near") nears.push(lo);
    }
    // いちばん信頼度の高い候補だけを見る（明細なら、手入力より速報を相手にする）
    const top = autos.length ? Math.max(...autos.map(rank)) : -1;
    const pick = autos.filter((e) => rank(e) === top);
    if (pick.length === 1) {
      const lo = pick[0];
      const patch = inherit(hi, lo);
      merges.push({ keep: hi, absorb: lo, patch });
      Object.assign(hi, patch);
      taken.add(lo.id);
    } else if (pick.length > 1) {
      review.push({ entry: hi, candidates: pick, reason: "同じものの候補が2件以上あります" });
    } else if (nears.length) {
      const plans = nears.filter((e) => e.status === "plan");
      const reason = plans.length === nears.length
        ? `予定「${plans.map((p) => p.name || p.shop || p.category || "予定").join("」「")}」の支払いかもしれません`
        : "日付か金額が少し違う、同じかもしれない明細があります";
      review.push({ entry: hi, candidates: nears, reason });
    }
  }
  return { merges, review };
}

/** クレカで手入力したのに、7日たってもメールから入ってこない明細 */
export function missingCardEntries(entries: Entry[], today: string): Entry[] {
  return entries.filter((e) => isLive(e) && e.status !== "plan" && e.source === "manual" && daysBetween(e.date, today) > 7);
}

/** メールから取り込んだ明細（取込履歴に出すもの） */
export const isImported = (e: Entry) => e.source === "card_flash" || e.source === "card_statement";

/**
 * 取込履歴で、まだ本人が見ていない明細（仕様書 §4.3.2）。
 * まとめられていない・本人が直していない（locked でない）、利用日が今日から60日以内のメールの明細
 */
export function uncheckedImports(entries: Entry[], today: string): Entry[] {
  return entries.filter((e) => isImported(e) && isLive(e) && !e.locked && daysBetween(e.date, today) <= 60);
}
