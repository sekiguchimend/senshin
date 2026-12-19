-- オンボーディング: 初回ログイン時に興味グループを選ばせる。
-- onboarded_at が null のユーザーだけ誘導する。既存ユーザーは誘導しないよう now でバックフィル。
ALTER TABLE `user` ADD `onboarded_at` integer;
--> statement-breakpoint
UPDATE `user` SET `onboarded_at` = unixepoch() WHERE `onboarded_at` IS NULL;
