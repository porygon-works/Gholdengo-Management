import { isImported, isLive, payMethodOf, PAY_METHOD_LABEL, uncheckedImports, ymOf, type CardEntry } from "../engine";
import type { AppData } from "../data/store";
import { CARD_SOURCE_LABEL, cardTitle, Empty, md, wday, yen } from "./common";
import type { Open } from "./Sheets";

// 取込履歴（仕様書 §4.3.2）：メールから入った明細だけを並べる。行を開いて費目・名称・立替・メモを足し、確認済みにする

function ImportRow({ e, data, onOpen }: { e: CardEntry; data: AppData; onOpen: (o: Open) => void }) {
  const card = data.settings.cards.find((c) => c.id === e.card)?.name ?? "クレカ";
  const m = payMethodOf(e.shop);
  const sub = [card, m ? PAY_METHOD_LABEL[m] : "", e.category ?? "未分類", CARD_SOURCE_LABEL[e.source]].filter(Boolean).join("・");
  return (
    <button className="row" onClick={() => onOpen({ type: "card", entry: e })}>
      <span className="d num">{md(e.date)}</span>
      <span className="t"><div>{!e.locked && <span className="dot-new" aria-label="未確認">●</span>} {e.name || e.shop || cardTitle(e)}</div><div>{sub}</div></span>
      <span className="a num">{yen(e.amount)}</span>
    </button>
  );
}

export function ImportsView({ data, month, today, onOpen }: { data: AppData; month: string; today: string; onOpen: (o: Open) => void }) {
  const byDate = (a: CardEntry, b: CardEntry) => b.date.localeCompare(a.date) || (b.at ?? "").localeCompare(a.at ?? "");
  const todo = uncheckedImports(data.cards, today).sort(byDate);
  const done = data.cards.filter((e) => isImported(e) && isLive(e) && e.locked && ymOf(e.date) === month).sort(byDate);
  return (
    <>
      <div className="panel">
        <div className="cathead" style={{ cursor: "default" }}><span className="n">未確認 <small>{todo.length}件</small></span></div>
        {todo.length ? <div className="list">{todo.map((e) => <ImportRow key={e.id} e={e} data={data} onOpen={onOpen} />)}</div> : <div className="note">メールから入った明細は、全部確認済みです</div>}
      </div>
      {!done.length ? <Empty>この月の確認済みの取込はまだありません</Empty> : [...new Set(done.map((e) => e.date))].map((d) => (
        <div className="panel" key={d}>
          <div className="cathead" style={{ cursor: "default" }}><span className="n">{md(d)}（{wday(d)}）</span></div>
          <div className="list">{done.filter((e) => e.date === d).map((e) => <ImportRow key={e.id} e={e} data={data} onOpen={onOpen} />)}</div>
        </div>
      ))}
    </>
  );
}
