import { useEffect, useState } from "react";
import { budgetView, isLive, uncheckedImports, ymOf, type AccountEntry, type CardEntry } from "../engine";
import type { AppData } from "../data/store";
import { ACCOUNT_GROUP_LABEL, CARD_GROUP_LABEL, Chip, Empty, md, money, ownCost, wday, yen } from "./common";
import { AccountRow, CardRow } from "./Rows";
import type { Open } from "./Sheets";
import { ImportsView } from "./Imports";

// v5 の明細（設計書 §4.1 の2・§4.2）：入力と同じ「出金｜入金」で切り替える。
// 出金はカード・口座・財布をまとめて並べ、払い方で絞れる。クレカの請求（引き落とし）の行は出さない（見通しで見る）

export type LedgerKind = "out" | "in" | "imp";
type Kind = LedgerKind;
type View = "cat" | "time";
type Row = { e: CardEntry; card: true } | { e: AccountEntry; card: false };
const store = (k: string, v?: string) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* なし */ } return null; };

/** 出金の行の払い方：カードはそのカード、財布の出金は「財布」、ATM で引き出した額は「ATM」（前の版の費目「現金」も）、ほかの口座の出金は「口座」 */
const isAtm = (e: AccountEntry) => e.category === "現金" || (e.group === "other" && e.name === "ATMで引き出し");
const payOf = (r: Row) => (r.card ? `card:${r.e.card}` : r.e.account === "wallet" ? "wallet" : isAtm(r.e) ? "atm" : "bank");
const catOf = (r: Row) => {
  if (r.card) return r.e.group === "variable" || r.e.group === "fixed" || r.e.group === "purchase" ? r.e.category ?? "未分類" : CARD_GROUP_LABEL[r.e.group];
  return r.e.group === "variable" || r.e.group === "fixed" ? r.e.category ?? "未分類" : ACCOUNT_GROUP_LABEL[r.e.group];
};
const amountOf = (r: Row) => (r.card ? ownCost(r.e) : r.e.amount);

export function Ledger5({ data, month, today, focusCat, focusKind, onOpen, onAdd }: { data: AppData; month: string; today: string; focusCat: string | null; focusKind?: Kind | null; onOpen: (o: Open) => void; onAdd: (k: "out" | "in") => void }) {
  const [kind, setKind] = useState<Kind>(() => focusKind || (store("gholdengo.ledger5.kind2") as Kind) || "out");
  useEffect(() => { if (focusKind) setKind(focusKind); }, [focusKind]);
  const [view, setView] = useState<View>(() => (store("gholdengo.ledger5.view") as View) || "cat");
  const [pay, setPay] = useState("all");
  const [showPlans, setShowPlans] = useState(false);
  useEffect(() => { store("gholdengo.ledger5.kind2", kind); store("gholdengo.ledger5.view", view); }, [kind, view]);
  const [open, setOpen] = useState<string | null>(focusCat);
  useEffect(() => { setOpen(focusCat); if (focusCat) { setView("cat"); setKind("out"); setPay("all"); } }, [focusCat]);

  const v = budgetView(data, month, today);
  const unchecked = uncheckedImports(data.cards, today).length;
  const s = data.settings;
  // 過ぎた手入力の予定はデフォルトで出さない（実績が別に登録されるため）。「予定込み」で見られる
  const pastPlan = (e: { status: string; source: string; date: string }) => !showPlans && e.status === "plan" && e.source === "manual" && e.date < today;
  const outs: Row[] = [
    ...data.cards.filter((e) => isLive(e) && ymOf(e.date) === month && !pastPlan(e)).map((e) => ({ e, card: true as const })),
    ...data.accounts.filter((e) => e.direction === "out" && e.group !== "card" && ymOf(e.date) === month && !pastPlan(e)).map((e) => ({ e, card: false as const })),
  ];
  const ins: Row[] = data.accounts.filter((e) => e.account === "bank" && e.direction === "in" && ymOf(e.date) === month).map((e) => ({ e, card: false as const }));
  const pays: [string, string][] = [["all", "全部"], ...s.cards.map((c) => [`card:${c.id}`, c.name] as [string, string]), ["bank", "口座"], ["wallet", "財布"], ["atm", "ATM"]];
  const rows = (kind === "out" ? outs.filter((r) => pay === "all" || payOf(r) === pay) : ins).sort((a, b) => b.e.date.localeCompare(a.e.date));
  const byCat = kind === "out" && view === "cat";
  const keyOf = (r: Row) => (byCat ? catOf(r) : r.e.date);
  const row = (r: Row) => (r.card ? <CardRow key={r.e.id} e={r.e} data={data} onOpen={onOpen} showCat={!byCat} /> : <AccountRow key={r.e.id} e={r.e} onOpen={onOpen} showCat={!byCat} />);

  const groups = [...new Set(rows.map(keyOf))];
  const catOrder = v.cats.map((c) => c.cat);
  if (byCat) groups.sort((a, b) => (catOrder.indexOf(a) + 1 || 999) - (catOrder.indexOf(b) + 1 || 999));

  return (
    <>
      <section>
        <div className="sec-h">
          <div className="seg" role="tablist" aria-label="出金か入金か">
            <button role="tab" aria-pressed={kind === "out"} onClick={() => setKind("out")}>出金</button>
            <button role="tab" aria-pressed={kind === "in"} onClick={() => setKind("in")}>入金</button>
            <button role="tab" aria-pressed={kind === "imp"} onClick={() => setKind("imp")}>取込{unchecked ? ` ${unchecked}` : ""}</button>
          </div>
          {kind !== "imp" && <button className="btn sm" onClick={() => onAdd(kind)}>新規入力</button>}
        </div>
        {kind === "out" && (
          <>
            <div className="seg" role="tablist" aria-label="並べ方">
              <button role="tab" aria-pressed={view === "cat"} onClick={() => setView("cat")}>費目別</button>
              <button role="tab" aria-pressed={view === "time"} onClick={() => setView("time")}>日付別</button>
            </div>
            <div className="seg" role="group" aria-label="払い方" style={{ marginTop: 8 }}>
              {pays.map(([k, l]) => <button key={k} type="button" aria-pressed={pay === k} onClick={() => setPay(k)}>{l}</button>)}
              <button type="button" aria-pressed={showPlans} onClick={() => setShowPlans(!showPlans)}>予定込み</button>
            </div>
          </>
        )}
      </section>
      {kind === "imp" ? <ImportsView data={data} month={month} today={today} onOpen={onOpen} /> : !rows.length ? <Empty>この月の{kind === "out" ? "出金" : "入金"}はまだありません</Empty> : groups.map((g) => {
        const items = rows.filter((r) => keyOf(r) === g);
        const cat = byCat && pay === "all" ? v.cats.find((c) => c.cat === g) : undefined;
        const isOpen = !byCat || open === g;
        const total = items.reduce((a, r) => a + amountOf(r), 0);
        return (
          <div className="panel" key={g} id={`cat-${g}`}>
            <button className="cathead" aria-expanded={isOpen} onClick={() => byCat && setOpen(isOpen ? null : g)}>
              <span className="n">{byCat ? g : `${md(g)}（${wday(g)}）`} {cat && <Chip kind={cat.over ? "bad" : "ok"}>{cat.over ? `超過 ${yen(-cat.left)}` : `残り ${yen(cat.left)}`}</Chip>}</span>
              <span className="s num">{kind === "in" ? "＋" : ""}{money(total)}{cat ? ` / 予算 ${money(cat.budget)}` : ""}</span>
            </button>
            {isOpen ? <div className="list">{items.map(row)}</div> : <div className="note">{items.length}件 ›</div>}
          </div>
        );
      })}
    </>
  );
}
