// 明細の扱いの決まり。統合（重複を自動でまとめる仕組み）は2026-12-31に廃止した。
// 過去に統合された明細は merged_into が付いたまま残り、計算には入れない。

export const isLive = (e: { merged_into?: string | null }) => !e.merged_into;

/**
 * 手入力の予定は未来の支出を先に押さえるメモ。当日になったら役目が終わり、
 * 実績が別に登録されるので、計算には入れない（二重に数えない）。
 * 定期由来の予定は実績が別に来ない記録なので対象外。
 */
export const isExpiredManualPlan = (e: { status: string; source: string; date: string }, today: string) =>
  e.status === "plan" && e.source === "manual" && e.date <= today;
