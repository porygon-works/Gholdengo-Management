import type { Rule } from "./types";

// お店→費目のルール。GAS（gas/Code.gs）にも同じ正規化を書いている。変えるときは両方直す

/** 全角英数を半角にし、決済手段の後ろ書き（／ｉＤ など）を取り、小文字にする */
export function normalizeShop(s: string): string {
  return (s || "")
    .normalize("NFKC")
    .replace(/[/／](iD|NFC|QUICPay|Apple Pay|Google Pay)$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * カードの払い方（iD・Apple Pay・タッチ・カード）。メールのお店の名前の後ろ書きで分かる（「／ｉＤ」→ iD、「／ＮＦＣ」→ タッチ、なし → カード）。
 * Apple Pay は iD にもタッチにもネットにもなるので、メールとは比べない
 */
export type PayMethod = "id" | "apple" | "nfc" | "card";
export const PAY_METHODS: PayMethod[] = ["id", "apple", "nfc", "card"];
export const PAY_METHOD_LABEL: Record<PayMethod, string> = { id: "iD", apple: "Apple Pay", nfc: "タッチ", card: "カード" };

/** メールのお店の名前から払い方を出す（iD・タッチ・カード）。お店の名前が分からない（空・Mastercard加盟店）か QUICPay などなら null（比べない） */
export function payMethodOf(shop: string): PayMethod | null {
  const s = (shop || "").normalize("NFKC").trim();
  if (isGenericShop(s)) return null;
  if (/[/／]iD$/i.test(s)) return "id";
  if (/[/／]NFC$/i.test(s)) return "nfc";
  if (/[/／](QUICPay|Apple Pay|Google Pay)$/i.test(s)) return null;
  return "card";
}

/** 中身が分からないお店の名前。ルールを覚えない */
const GENERIC = [/^mastercard加盟店/, /^visa加盟店/, /^jcb加盟店/, /加盟店$/, /^$/];

export const isGenericShop = (s: string) => GENERIC.some((re) => re.test(normalizeShop(s)));

/** 比べるための形：正規化して、空白と記号を取る */
const shopKey = (s: string) => normalizeShop(s).replace(/[\s\-‐－ー・.,'"’()（）\[\]［］「」●*＊/／]/g, "");

/**
 * 2つのお店の名前が同じお店か。どちらかが空か「Mastercard加盟店」のように中身が分からなければ unknown。
 * 片方がもう片方を含むか、頭の4文字（短いほうがそれより短ければその長さ）がそろえば same、それ以外は different
 */
export function shopRelation(a: string, b: string): "same" | "different" | "unknown" {
  if (isGenericShop(a) || isGenericShop(b)) return "unknown";
  const x = shopKey(a), y = shopKey(b);
  if (!x || !y) return "unknown";
  if (x.includes(y) || y.includes(x)) return "same";
  const n = Math.min(4, x.length, y.length);
  return x.slice(0, n) === y.slice(0, n) ? "same" : "different";
}

/** いちばん長く一致したルールの費目 */
export function categorize(shop: string, rules: Rule[]): string | null {
  const n = normalizeShop(shop);
  if (!n || isGenericShop(shop)) return null;
  let best: Rule | null = null;
  for (const r of rules) {
    const p = normalizeShop(r.pattern);
    if (p && n.includes(p) && (!best || p.length > normalizeShop(best.pattern).length)) best = r;
  }
  return best?.category ?? null;
}

/** 本人が費目を直したときに覚えるルールの形（お店の名前そのもの） */
export function ruleFor(shop: string): string | null {
  if (isGenericShop(shop)) return null;
  const n = normalizeShop(shop);
  return n || null;
}
