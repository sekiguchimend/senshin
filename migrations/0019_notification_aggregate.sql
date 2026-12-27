-- 通知の集約（coalescing）と保持管理の土台。
-- ・count 列: いいね等を1投稿1行に畳み、反応のたびに +1（「〇〇さん他N人」表示用）
-- ・部分ユニーク索引: 1受信者×1対象の like 通知を1行に保つ（notifyLike の UPSERT 衝突先）
-- ・(user_id, created_at) 索引: 一覧の降順取得と剪定サブクエリを支える
-- ・0018 の dedup 索引は集約方式に置き換わり不要になったので削除（ホットパスの書き込み増幅を避ける）
ALTER TABLE `notification` ADD `count` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
DROP INDEX IF EXISTS `notification_dedup_idx`;--> statement-breakpoint
CREATE INDEX `notification_user_created_idx` ON `notification` (`user_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `notification_like_uniq` ON `notification` (`user_id`,`target_id`) WHERE `type` = 'like';
