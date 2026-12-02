import { daysBetween, findMerges, isLive, missingCardEntries, overduePlans, shopRelation, type CardEntry } from "../engine";
import { backend } from "../data/backend";
import { actions, type AppData, type ReviewRow, type Store } from "../data/store";
import { CARD_SOURCE_LABEL, cardTitle, Empty, md, STATUS_LABEL, toast, yen } from "./common";
import { AccountRow } from "./Ledger";
import type { Open } from "./Sheets";

const mailCards = (d: AppData) => d.cards.filter((e) => e.card === d.settings.cards[0].id);

/** GAS がこの時間より長く動いていなければ「止まっている」と出す（15分ごとに動くので、余裕を見て） */
const STALE_HOURS = 3;

/** メールの取り込み（GAS）の様子。問題がなければ null */
export function importProblem(d: AppData, now = Date.now()): string | null {
  if (backend.mode !== "supabase") return null;
  const hb = d.review.find((r) => r.kind === "gas");
  if (!hb) return "メールの取り込みが動いているか分かりません。GAS の コード.gs を、新しい gas/Code.gs の中身に貼り替えてください（貼り替えると、動くたびに時刻を残すので、止まったときにここに出ます）。";
  if (hb.title === "error") return `メールの取り込みが失敗しています：${hb.body}`;
  const hours = (now - Date.parse(hb.created_at)) / 3600e3;
  if (hours > STALE_HOURS) {
    const when = hours >= 48 ? `${Math.floor(hours / 24)}日` : `${Math.floor(hours)}時間`;
    return `メールの取り込みが${when}止まっています。GAS のエディタの「トリガー」と「実行数」で、15分ごとの run が動いているか、エラーが出ていないかを見てください。動き出せば、直近10日のメールは取り戻します。`;
  }
  return null;
}

/** 取消・返品のメールの中身（GAS が「取消・返品は自動で入れません」として入れたもの）を読む */
export function parseCancels(body: string): { date: string; shop: string; amount: number }[] {
  if (!body.startsWith("取消・返品")) return [];
  const out: { date: string; shop: string; amount: number }[] = [];
  for (const line of body.split("\n\n")[0].split("\n").slice(1)) {
    const m = /^(\d{4}-\d{2}-\d{2}) (.+) \S+ (-?[\d,，]+)円$/.exec(line.trim());
    if (m) out.push({ date: m[1], shop: m[2], amount: Math.abs(parseInt(m[3].replace(/[^\d]/g, ""), 10) || 0) });
  }
  return out;
}

/** 取消・返品の相手かもしれない明細：同じ金額で、取消の日から60日前までのもの。お店の名前が違うものは外す */
export function cancelTargets(d: AppData, c: { date: string; shop: string; amount: number }): CardEntry[] {
  return d.cards.filter((e) => isLive(e) && e.status !== "plan" && e.amount === c.amount && daysBetween(e.date, c.date) >= -1 && daysBetween(e.date, c.date) <= 60 && shopRelation(e.shop, c.shop) !== "different");
}

const openMails = (d: AppData) => d.review.filter((r) => !r.resolved && r.kind !== "gas");

export function reviewCount(d: AppData, today: string) {
  return findMerges(d.cards).review.length + missingCardEntries(mailCards(d), today).length + openMails(d).length + overduePlans(d, today).length + (importProblem(d) ? 1 : 0);
}

function Line({ e, data, onOpen }: { e: CardEntry; data: AppData; onOpen: (o: Open) => void }) {
  const card = data.settings.cards.find((c) => c.id === e.card)?.name ?? "";
  return (
    <button className="row" onClick={() => onOpen({ type: "card", entry: e })}>
      <span className="d num">{md(e.date)}</span>
      <span className="t"><div>{cardTitle(e)}</div><div>{card}・{CARD_SOURCE_LABEL[e.source]}・{STATUS_LABEL[e.status]}{e.category ? `・${e.category}` : ""}</div></span>
      <span className="a num">{yen(e.amount)}</span>
    </button>
  );
}

export function ReviewView({ store, data, today, onOpen }: { store: Store; data: AppData; today: string; onOpen: (o: Open) => void }) {
  const { review } = findMerges(data.cards);
  const missing = missingCardEntries(mailCards(data), today);
  const overdue = overduePlans(data, today);
  const mails = openMails(data);
  const problem = importProblem(data);
  const merge = async (keep: CardEntry, absorb: CardEntry) => { if (await store.run(() => actions.merge(keep, absorb))) toast("まとめました"); };
  const separate = async (e: CardEntry, others: CardEntry[]) => { if (await store.run(() => actions.notDup(e, others))) toast("別のものとして残しました"); };

  if (!review.length && !missing.length && !mails.length && !overdue.length && !problem) return <Empty>確認することはありません</Empty>;
  return (
    <>
      {problem && (
        <section>
          <h2>メールの取り込み</h2>
          <div className="panel"><div className="note">{problem}</div></div>
        </section>
      )}
      {review.length > 0 && (
        <section>
          <h2>同じものかもしれないクレカ明細 <small>{review.length}件</small></h2>
          {review.map((r) => (
            <div className="panel" key={r.entry.id}>
              <div className="note">{r.reason}</div>
              <div className="list"><Line e={r.entry} data={data} onOpen={onOpen} /></div>
              <div className="note">候補</div>
              {r.candidates.map((c) => (
                <div key={c.id} style={{ display: "grid", gap: 6 }}>
                  <div className="list"><Line e={c} data={data} onOpen={onOpen} /></div>
                  <div className="btns"><button className="btn sm" onClick={() => merge(r.entry, c)}>同じもの（まとめる）</button></div>
                </div>
              ))}
              <div className="btns"><button className="btn sm ghost" onClick={() => separate(r.entry, r.candidates)}>どれとも別のもの</button></div>
            </div>
          ))}
        </section>
      )}
      {overdue.length > 0 && (
        <section>
          <h2>日付が過ぎた口座の予定 <small>確定にするか、消してください</small></h2>
          <div className="panel"><div className="list">{overdue.map((e) => <AccountRow key={e.id} e={e} onOpen={onOpen} showCat />)}</div></div>
        </section>
      )}
      {missing.length > 0 && (
        <section>
          <h2>{data.settings.cards[0].name}で入れたのにメールから入ってこない <small>7日以上</small></h2>
          <div className="panel">
            <div className="note">金額や日付がメールと違うのかもしれません。違っていれば直してください。</div>
            <div className="list">{missing.map((e) => <Line key={e.id} e={e} data={data} onOpen={onOpen} />)}</div>
          </div>
        </section>
      )}
      {mails.length > 0 && (
        <section>
          <h2>読めなかったメール <small>{mails.length}件</small></h2>
          {mails.map((m) => (
            <div className="panel" key={m.id}>
              <b>{m.title}</b>
              <CancelTargets m={m} data={data} store={store} onOpen={onOpen} />
              <pre className="mail">{m.body}</pre>
              <div className="note">必要なら手で入れてください。</div>
              <div className="btns"><button className="btn sm ghost" onClick={async () => { if (await store.run(() => actions.resolveReview(m.id))) toast("確認済みにしました"); }}>確認済みにする</button></div>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/** 取消・返品のメールなら、取り消された明細の候補を出し、消せるようにする */
function CancelTargets({ m, data, store, onOpen }: { m: ReviewRow; data: AppData; store: Store; onOpen: (o: Open) => void }) {
  const cancels = parseCancels(m.body);
  if (!cancels.length) return null;
  const drop = async (e: CardEntry) => {
    if (!confirm(`${md(e.date)} ${cardTitle(e)} ${yen(e.amount)} を消しますか？`)) return;
    if (await store.run(async () => { await actions.deleteCard(data, e.id); await actions.resolveReview(m.id); })) toast("取り消された明細を消しました");
  };
  return (
    <>
      {cancels.map((c, i) => {
        const targets = cancelTargets(data, c);
        return (
          <div key={i} style={{ display: "grid", gap: 6 }}>
            <div className="note">{targets.length ? `取り消された明細はこれですか？（${yen(c.amount)}）` : `${yen(c.amount)} の明細は見つかりません。もう消してあれば「確認済みにする」を押してください。`}</div>
            {targets.map((e) => (
              <div key={e.id} style={{ display: "grid", gap: 6 }}>
                <div className="list"><Line e={e} data={data} onOpen={onOpen} /></div>
                <div className="btns"><button className="btn sm" onClick={() => drop(e)}>この明細を消す</button></div>
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}
