import { describe, expect, it } from "vitest";
import {
  ACCOUNT_GROUP_LABEL, accountNow, applyLabels, CARD_GROUP_LABEL, PAY_GROUP_LABEL, accountsWithBills, billsFor, budgetsFor, cardPayDate, categorize, DEFAULT_SETTINGS, findMerges,
  holidays, isBusinessDay, missingRecurring, normalizeShop, payMethodOf, uncheckedImports,
  recurringDate, recurringDue, ruleFor, shiftBusiness, syncBills, emptyV5,
  type AccountEntry, type CardEntry, type Data, type Recurring,
} from "./index";

// 値はすべて作り物（このリポジトリは公開されている）

const S = DEFAULT_SETTINGS;
let n = 0;
const C = (p: Partial<CardEntry>): CardEntry => ({
  id: p.id ?? `c${++n}`, card: "smbc", status: "confirmed", date: "2026-10-10", amount: 1000, group: "variable", category: "食料品", name: "", shop: "", memo: "",
  tatekae: 0, source: "manual", source_ref: null, merged_into: null, not_dup: [], locked: false, recurring_id: null, goal_id: null, ...p,
});
const A = (p: Partial<AccountEntry>): AccountEntry => ({
  id: p.id ?? `a${++n}`, account: "bank", direction: "out", status: "confirmed", group: "variable", category: "食料品", name: "", memo: "", date: "2026-10-10",
  amount: 1000, source: "manual", source_ref: null, recurring_id: null, goal_id: null, card: null, pair_id: null, locked: false, ...p,
});
const D = (p: Partial<Data>): Data => ({ accounts: [], cards: [], balances: [], recurring: [], goals: [], plans: [], debts: [], funds: [], months: [], budgets: [], rules: [], settings: S, ...p, v5: p.v5 ?? emptyV5() });
const bal = (p: Partial<Data["balances"][number]> = {}) => ({ id: "b", date: "2026-10-19", bank: 300000, cash: 10000, paypay: 0, memo: "", ...p });

describe("日付と祝日", () => {
  it("2026年の祝日と振替休日", () => {
    const h = holidays(2026);
    for (const d of ["2026-01-01", "2026-01-12", "2026-03-20", "2026-05-06", "2026-07-20", "2026-09-21", "2026-09-22", "2026-09-23", "2026-10-12", "2026-11-23"]) {
      expect(h.has(d), d).toBe(true);
    }
    expect(h.has("2026-05-07")).toBe(false);
  });
  it("営業日にずらす", () => {
    expect(shiftBusiness("2026-09-26", "next")).toBe("2026-09-28");
    expect(shiftBusiness("2026-11-15", "next")).toBe("2026-11-16");
    expect(shiftBusiness("2026-11-15", "prev")).toBe("2026-11-13");
    expect(isBusinessDay("2027-01-02")).toBe(false);
  });
  it("カードごとの引落日", () => {
    expect(cardPayDate("2026-10", S)).toBe("2026-11-26");
    expect(cardPayDate("2026-08", S)).toBe("2026-09-28");
    expect(cardPayDate("2026-10", S, "saison")).toBe("2026-11-04");
    expect(cardPayDate("2026-12", S, "saison")).toBe("2027-01-04");
  });
});

describe("定期マスタ", () => {
  const rec = (p: Partial<Recurring>): Recurring => ({ id: "r1", name: "給与", kind: "income", group: "salary", category: null, amount: 250000, day: 15, shift: "next", pay: "bank", card: null, shop: "", every: 1, start_month: null, end_month: null, active: true, ...p });
  it("口座の予定とクレカの予定に分けて作る。土日祝はずらす", () => {
    const salary = rec({});
    const rent = rec({ id: "r2", name: "家賃", kind: "expense", group: "fixed", category: "家賃", amount: 70000, day: 27, pay: "card", card: "saison" });
    expect(recurringDate(salary, "2026-11")).toBe("2026-11-16");
    const out = missingRecurring({ recurring: [salary, rent], accounts: [], cards: [], settings: S }, ["2026-11"]);
    expect(out.accounts.map((e) => [e.direction, e.group, e.date, e.amount])).toEqual([["in", "salary", "2026-11-16", 250000]]);
    expect(out.cards.map((e) => [e.card, e.group, e.category, e.date])).toEqual([["saison", "fixed", "家賃", "2026-11-27"]]);
    const again = missingRecurring({ recurring: [salary], accounts: [A({ source_ref: "rec:r1:2026-11" })], cards: [], settings: S }, ["2026-11"]);
    expect(again.accounts).toHaveLength(0);
  });
});

describe("定期マスタ：何か月ごと・消した予定", () => {
  const rec = (p: Partial<Recurring>): Recurring => ({ id: "r9", name: "年払い", kind: "expense", group: "fixed", category: "サブスク", amount: 2400, day: 10, shift: "none", pay: "card", card: null, shop: "", every: 1, start_month: null, end_month: null, active: true, ...p });
  it("2か月ごと・毎年は、始める月から数えた月だけ作る。固定費の見込みもその月だけ", () => {
    const months = ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03"];
    const two = missingRecurring({ recurring: [rec({ every: 2, start_month: "2026-11" })], accounts: [], cards: [], settings: S }, months);
    expect(two.cards.map((e) => e.date)).toEqual(["2026-11-10", "2027-01-10", "2027-03-10"]);
    const year = rec({ every: 12, start_month: "2026-12" });
    expect(missingRecurring({ recurring: [year], accounts: [], cards: [], settings: S }, months).cards.map((e) => e.date)).toEqual(["2026-12-10"]);
    expect([recurringDue(year, "2027-12"), recurringDue(year, "2027-11")]).toEqual([true, false]);
    const d = D({ recurring: [year] });
    expect([budgetsFor(d, "2026-12").get("サブスク"), budgetsFor(d, "2027-01").has("サブスク")]).toEqual([2400, false]);
  });
  it("消した予定（removedRefs）は、また作らない", () => {
    const r = rec({});
    expect(missingRecurring({ recurring: [r], accounts: [], cards: [], settings: S, removedRefs: ["rec:r9:2026-11"] }, ["2026-11", "2026-12"]).cards.map((e) => e.date)).toEqual(["2026-12-10"]);
  });
});

describe("重複の処理（クレカ明細）", () => {
  it("速報と明細：同じカード・同じ金額・3日以内なら明細が速報を吸収する", () => {
    const flash = C({ id: "f", source: "card_flash", shop: "Mastercard加盟店", amount: 2990, date: "2026-10-15", category: null });
    const stmt = C({ id: "s", source: "card_statement", shop: "サンプル動画", amount: 2990, date: "2026-10-14", category: null });
    const { merges, review } = findMerges([flash, stmt]);
    expect(review).toHaveLength(0);
    expect(merges.map((m) => `${m.keep.id}<${m.absorb.id}`)).toEqual(["s<f"]);
  });
  it("手入力→速報→明細の順に吸収し、本人の費目と名称が残る", () => {
    const manual = C({ id: "m", amount: 5000, date: "2026-10-17", category: "外食", name: "飲み会" });
    const flash = C({ id: "f", source: "card_flash", amount: 5000, date: "2026-10-17", category: null });
    const stmt = C({ id: "s", source: "card_statement", amount: 5000, date: "2026-10-17", category: "食料品" });
    const { merges } = findMerges([manual, flash, stmt]);
    expect(merges.map((m) => `${m.keep.id}<${m.absorb.id}`)).toEqual(["f<m", "s<f"]);
    expect(merges[1].patch.category).toBe("外食");
    expect(merges[1].patch.name).toBe("飲み会");
  });
  it("定期の予定は ±20%・7日以内なら吸収。3,000円未満はぴったりのときだけ", () => {
    expect(findMerges([C({ id: "p", status: "plan", source: "recurring", amount: 5000, date: "2026-10-24", category: "通信" }), C({ source: "card_statement", amount: 5800, date: "2026-10-25", category: "通信" })]).merges[0]?.absorb.id).toBe("p");
    expect(findMerges([C({ status: "plan", source: "recurring", amount: 550, category: "サブスク" }), C({ source: "card_statement", amount: 600, category: "サブスク" })]).merges).toHaveLength(0);
  });
  it("一回きりの予定は要確認で聞く。お店の手がかりがなければ、日付が1日までのときだけ", () => {
    const plan = C({ id: "p", status: "plan", source: "manual", amount: 3000, date: "2026-10-17", category: "日用品・通販", name: "スマホケース" });
    const net = C({ id: "a", source: "card_statement", amount: 3200, date: "2026-10-18", category: "日用品・通販", shop: "SAMPLE.SHOP" });
    const { merges, review } = findMerges([plan, net]);
    expect(merges).toHaveLength(0);
    expect(review[0].reason).toContain("スマホケース");
    // 4日ずれたら聞かない
    expect(findMerges([plan, { ...net, date: "2026-10-21" }]).review).toHaveLength(0);
    // 予定の名前にお店があれば、日付がずれていても聞く（自動ではまとめない）
    const hinted = findMerges([{ ...plan, name: "サンプルショップ" }, { ...net, date: "2026-10-21", shop: "サンプルショップ 渋谷" }]);
    expect([hinted.merges.length, hinted.review.length]).toEqual([0, 1]);
  });
  it("手入力とメールの明細は、日付が2日以上ずれたら聞かない", () => {
    const hand = C({ id: "h", amount: 1500, date: "2026-11-01" });
    for (const date of ["2026-11-03", "2026-11-05", "2026-11-08"]) {
      const r = findMerges([hand, C({ source: "card_flash", amount: 1500, date, shop: "テストカフェ" })]);
      expect([r.merges, r.review]).toEqual([[], []]);
    }
    expect(findMerges([hand, C({ source: "card_flash", amount: 1500, date: "2026-11-02", shop: "テストカフェ" })]).merges).toHaveLength(1);
  });
  it("手入力で選んだ払い方が、メールのお店の名前の後ろ書きと違えばまとめない", () => {
    const idHand = C({ id: "h", amount: 640, date: "2026-11-01", pay_method: "id" });
    const idMail = C({ id: "i", source: "card_flash", amount: 640, date: "2026-11-01", shop: "テストマート／ｉＤ" });
    const nfcMail = C({ id: "n", source: "card_flash", amount: 640, date: "2026-11-01", shop: "テストカフェ／ＮＦＣ" });
    // iD を選んでいれば、同じ日に同じ金額のタッチの明細があっても迷わない
    const r = findMerges([idHand, idMail, nfcMail]);
    expect(r.merges.map((m) => [m.keep.id, m.absorb.id])).toEqual([["i", "h"]]);
    expect(r.merges[0].patch.pay_method).toBe("id");
    expect(r.review).toHaveLength(0);
    // 差し込み・ネットを選んだら、後ろ書きのない明細だけが相手
    expect(findMerges([{ ...idHand, pay_method: "card" }, idMail]).merges).toHaveLength(0);
    expect(findMerges([{ ...idHand, pay_method: "card" }, { ...idMail, shop: "SAMPLE.SHOP" }]).merges).toHaveLength(1);
    // Apple Pay は iD にもタッチにもなるので比べない
    expect(findMerges([{ ...idHand, pay_method: "apple" }, nfcMail]).merges).toHaveLength(1);
    // 選んでいなければ（前の版の手入力）、今までどおり
    expect(findMerges([{ ...idHand, pay_method: null }, nfcMail]).merges).toHaveLength(1);
    // お店の名前が分からない明細（Mastercard加盟店）は、払い方で除かない
    expect(findMerges([idHand, { ...nfcMail, shop: "Mastercard加盟店" }]).merges).toHaveLength(1);
  });
  it("定期の予定と、知らないお店で費目のない明細は、金額がぴったりのときだけ聞く", () => {
    const plan = C({ id: "p", status: "plan", source: "recurring", amount: 8000, date: "2026-11-28", category: "通信" });
    const r = findMerges([plan, C({ source: "card_flash", amount: 6620, date: "2026-11-28", shop: "テスト書店", category: null })]);
    expect([r.merges, r.review]).toEqual([[], []]);
  });
  it("取込履歴の未確認：メールの明細で、まとめられておらず本人がまだ見ていない（locked でない）60日以内のもの", () => {
    const rows = [
      C({ id: "a", source: "card_flash", date: "2026-11-30" }),
      C({ id: "b", source: "card_statement", date: "2026-11-30", locked: true }),
      C({ id: "c", source: "card_flash", date: "2026-11-30", merged_into: "x" }),
      C({ id: "d", source: "manual", date: "2026-11-30" }),
      C({ id: "e", source: "card_flash", date: "2026-09-01" }),
    ];
    expect(uncheckedImports(rows, "2026-12-01").map((e) => e.id)).toEqual(["a"]);
  });
  it("払い方をメールのお店の名前から出す", () => {
    expect(["テストマート／ｉＤ", "テストカフェ／ＮＦＣ", "SAMPLE.SHOP", "Mastercard加盟店", "テスト／QUICPay"].map(payMethodOf)).toEqual(["id", "nfc", "card", null, null]);
  });
  it("お店の名前のヒントがあれば費目が違ってもまとめ、費目と大費目は予定に合わせる", () => {
    const plan = C({ id: "p", status: "plan", source: "recurring", amount: 6660, date: "2026-11-10", group: "fixed", category: "定期代", shop: "モバイルSuica" });
    const flash = C({ id: "f", source: "card_flash", amount: 6660, date: "2026-11-09", category: "交通", shop: "モバイルＳｕｉｃａ（Ａｐｐｌｅ）" });
    const { merges } = findMerges([plan, flash]);
    expect(merges[0].absorb.id).toBe("p");
    expect([merges[0].patch.category, merges[0].patch.group]).toEqual(["定期代", "fixed"]);
  });
  it("お店の名前が違えば、同じ金額でもまとめない（速報と明細）", () => {
    const stmt = C({ id: "s", source: "card_statement", shop: "サンプルマート／ｉＤ", amount: 640, date: "2026-11-21" });
    const flash = C({ id: "f", source: "card_flash", shop: "テスト駅売店／ｉＤ", amount: 640, date: "2026-11-21" });
    const r = findMerges([stmt, flash]);
    expect([r.merges, r.review]).toEqual([[], []]);
    // 同じお店なら、全角・半角や「／ｉＤ」の違いがあってもまとめる
    expect(findMerges([stmt, C({ id: "g", source: "card_flash", shop: "サンプルマート", amount: 640, date: "2026-11-21" })]).merges).toHaveLength(1);
  });
  it("速報と明細は日付が2日以上ずれたらまとめない（同じお店で同じ金額の買い物を何度もする）", () => {
    const stmt = C({ id: "s", source: "card_statement", shop: "テスト駅売店／ｉＤ", amount: 640, date: "2026-11-19" });
    const flash = C({ id: "f", source: "card_flash", shop: "テスト駅売店／ｉＤ", amount: 640, date: "2026-11-21" });
    const r = findMerges([stmt, flash]);
    expect([r.merges, r.review]).toEqual([[], []]);
  });
  it("定期の予定は、知らないお店で費目のない明細を自動でまとめず聞く。予定の名前にお店があればまとめる", () => {
    const plan = C({ id: "p", status: "plan", source: "recurring", amount: 3500, date: "2026-11-03", category: "サブスク", name: "サンプルAI" });
    const r = findMerges([plan, C({ id: "x", source: "card_flash", shop: "テストスーパー", amount: 3500, date: "2026-11-01", category: null })]);
    expect(r.merges).toHaveLength(0);
    expect(r.review[0].candidates[0].id).toBe("p");
    const m = findMerges([plan, C({ id: "y", source: "card_flash", shop: "サンプルＡＩ　月額", amount: 3500, date: "2026-11-02", category: null })]);
    expect(m.merges[0]?.absorb.id).toBe("p");
    // お店の名前が分からない明細（Mastercard加盟店）は今までどおりまとめる
    expect(findMerges([plan, C({ source: "card_flash", shop: "Mastercard加盟店", amount: 3500, date: "2026-11-03", category: null })]).merges).toHaveLength(1);
  });
  it("お店の名前が分からない明細は、金額±3%・日付5日以内のときだけ定期の予定に自動でまとめ、それ以外は聞く", () => {
    const plan = C({ id: "p", status: "plan", source: "recurring", amount: 3000, date: "2026-11-10", category: "サブスク", name: "〔氏名#7〕" });
    const mc = (amount: number, date: string) => C({ id: "m", source: "card_flash", shop: "Mastercard加盟店", amount, date, category: null });
    // 3% 以内・5日以内 → 自動
    expect(findMerges([plan, mc(3090, "2026-11-06")]).merges[0]?.absorb.id).toBe("p");
    // 金額の差が 3% をこえる → 聞く
    const far = findMerges([plan, mc(3450, "2026-11-12")]);
    expect(far.merges).toHaveLength(0);
    expect(far.review[0].candidates[0].id).toBe("p");
    // 日付の差が 6日 → 聞く
    const late = findMerges([plan, mc(3000, "2026-11-16")]);
    expect(late.merges).toHaveLength(0);
    expect(late.review[0].candidates[0].id).toBe("p");
    // 20% をこえれば聞きもしない
    expect(findMerges([plan, mc(3700, "2026-11-10")]).review).toHaveLength(0);
  });
  it("候補が2件なら要確認。カードが違えばまとめない。「別のもの」はまとめない", () => {
    const r = findMerges([C({ id: "a", amount: 500 }), C({ id: "b", amount: 500, date: "2026-10-11" }), C({ id: "f", source: "card_flash", amount: 500 })]);
    expect(r.review[0].candidates.map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(findMerges([C({ amount: 500, card: "saison" }), C({ source: "card_flash", amount: 500 })]).merges).toHaveLength(0);
    expect(findMerges([C({ id: "x", amount: 500, not_dup: ["y"] }), C({ id: "y", source: "card_flash", amount: 500 })]).merges).toHaveLength(0);
  });
});

describe("クレカの請求（口座明細のクレカ支払い）", () => {
  const d = D({
    cards: [
      C({ amount: 5000, date: "2026-10-05" }),
      C({ amount: 3000, date: "2026-10-31", status: "plan" }),
      C({ amount: 9000, date: "2026-11-01" }), // 12月の請求
      C({ amount: 40000, date: "2026-10-12", group: "purchase", category: null }), // 分割（購入）は請求に入らない
      C({ amount: 8000, date: "2026-10-20", group: "tatekae", category: null }),
      C({ card: "saison", amount: 70000, date: "2026-10-27", group: "fixed", category: "家賃" }),
      C({ card: "saison", amount: 10000, date: "2026-10-31", group: "installment", category: null, status: "plan" }),
    ],
  });
  it("見込み＝締め期間のクレカ明細（予定・立替を含む。分割（購入）を除く）", () => {
    const [smbc, saison] = billsFor(d, "2026-11");
    expect([smbc.date, smbc.estimate, smbc.amount]).toEqual(["2026-11-26", 16000, 16000]);
    expect([saison.date, saison.estimate]).toEqual(["2026-11-04", 80000]);
  });
  it("先の請求は保存せずに見込みで出す。引落日が来たら見込みの額で確定の行を作る。確定した行は変えない。前の版の見込みの行は消す", () => {
    // 引落日の前：保存しない（見通し・明細には accountsWithBills の見込みで出る）
    expect(syncBills(d, "2026-10-21", ["2026-11"]).inserts).toEqual([]);
    const virt = accountsWithBills(d, "2026-10-21", ["2026-11"]).filter((e) => e.group === "card");
    expect(virt.map((e) => [e.name, e.date, e.amount, e.status])).toEqual([["三井 10月分", "2026-11-26", 16000, "plan"], ["セゾン 10月分", "2026-11-04", 80000, "plan"]]);
    // 引落日が来た：見込みの額で確定の行を作る
    expect(syncBills(d, "2026-11-26", ["2026-11"]).inserts.map((e) => [e.name, e.amount, e.status])).toEqual([["三井 10月分", 16000, "confirmed"], ["セゾン 10月分", 80000, "confirmed"]]);
    // 前の版の見込みの行：先の日付なら消す、引落日が来ていれば確定にする
    const row = A({ id: "r", group: "card", card: "smbc", status: "plan", amount: 1, date: "2026-11-26", source: "card_bill", source_ref: "bill:smbc:2026-11-26" });
    expect(syncBills({ ...d, accounts: [row] }, "2026-10-21", ["2026-11"]).removes).toEqual(["r"]);
    expect(syncBills({ ...d, accounts: [row] }, "2026-11-26", ["2026-11"]).updates).toEqual([{ id: "r", patch: { status: "confirmed", amount: 16000 } }]);
    // 確定の額が入った行は変えない・消さない
    const done = { ...row, status: "confirmed" as const, amount: 15800, locked: true };
    const s1 = syncBills({ ...d, accounts: [done] }, "2026-10-21", ["2026-11"]);
    expect([s1.updates, s1.removes]).toEqual([[], []]);
    expect(billsFor({ ...d, accounts: [done] }, "2026-11")[0].amount).toBe(15800);
  });
});

describe("口座", () => {
  it("いまの口座と財布：最後の残高 ＋ そのあと今日までの確定した口座明細。予定は数えない", () => {
    const d = D({
      balances: [bal()],
      accounts: [
        A({ direction: "in", group: "other", name: "売却代金", amount: 40000, date: "2026-10-20" }),
        A({ group: "other", name: "ATMで引き出し", amount: 20000, date: "2026-10-20", category: null }),
        A({ account: "wallet", direction: "in", group: "other", amount: 20000, date: "2026-10-20", category: null }),
        A({ account: "wallet", amount: 3000, date: "2026-10-21" }),
        A({ amount: 30000, group: "fixed", category: "奨学金", date: "2026-10-21", status: "plan" }),
        A({ amount: 999, date: "2026-10-18" }), // 残高の日より前
      ],
      cards: [C({ amount: 9000, date: "2026-10-21" })], // 口座はすぐには減らない
    });
    const x = accountNow(d, "2026-10-21")!;
    expect([x.bank, x.wallet]).toEqual([320000, 27000]);
    // 残高を直した日と同じ日の明細は、直したあとに入れたものだけ数える
    const fixed = D({ balances: [bal({ date: "2026-10-21", bank: 400000, at: "2026-10-21T03:00:00Z" })], accounts: [A({ amount: 1000, date: "2026-10-21", at: "2026-10-21T02:00:00Z" }), A({ amount: 2000, date: "2026-10-21", at: "2026-10-21T04:00:00Z" })] });
    expect(accountNow(fixed, "2026-10-21")!.bank).toBe(398000);
  });
});

describe("区分", () => {
  it("大費目の名前を変えると、画面で使う名前の表が変わる（計算は id のまま）", () => {
    applyLabels({ ...S, labels: { variable: "やりくり費", installment: "リボ" } });
    expect([ACCOUNT_GROUP_LABEL.variable, CARD_GROUP_LABEL.variable, CARD_GROUP_LABEL.installment, PAY_GROUP_LABEL.installment, PAY_GROUP_LABEL.fixed]).toEqual(["やりくり費", "やりくり費", "リボ", "計画の支払い", "固定費"]);
    applyLabels(S);
    expect([ACCOUNT_GROUP_LABEL.variable, PAY_GROUP_LABEL.installment]).toEqual(["変動費", "計画の支払い"]);
  });
});

describe("お店→費目のルール", () => {
  const rules = [
    { id: "1", pattern: "ファミリーマート", category: "食料品" },
    { id: "2", pattern: "モバイルSuica", category: "交通" },
    { id: "3", pattern: "amazon", category: "日用品・通販" },
  ];
  it("全角や決済手段の後ろ書きをそろえて、いちばん長く一致したルールを使う", () => {
    expect(normalizeShop("ローソン／ｉＤ")).toBe("ローソン");
    expect(categorize("ファミリーマート／ｉＤ", rules)).toBe("食料品");
    expect(categorize("モバイルＳｕｉｃａ（Ａｐｐｌｅ） ●", rules)).toBe("交通");
    expect(categorize("ＡＭＡＺＯＮ．ＣＯ．ＪＰ", rules)).toBe("日用品・通販");
    expect(categorize("Mastercard加盟店", rules)).toBeNull();
  });
  it("中身の分からないお店は覚えない", () => {
    expect(ruleFor("Mastercard加盟店")).toBeNull();
    expect(ruleFor("サンプルストア／ｉＤ")).toBe("サンプルストア");
  });
});
