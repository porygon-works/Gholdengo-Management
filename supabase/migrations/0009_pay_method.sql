-- 手入力のクレカ明細に、払い方（iD・Apple Pay・タッチ・カード）を持たせる（docs/SPEC.md §6.2）
-- メールの明細はお店の名前の後ろ書き（／ｉＤ・／ＮＦＣ）で分かるので、この列は手入力のときに使う
-- 何度実行しても壊れない
alter table ggmg.card_entries add column if not exists pay_method text check (pay_method in ('id','apple','nfc','card'));
