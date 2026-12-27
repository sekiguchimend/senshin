-- いいね等の重複通知チェックをホットパスで定数時間にするための複合索引。
-- notifyLike() の「同一 recipient・actor・target の既存通知があるか」を
-- (user_id, actor_id, target_id) の等値検索で引けるようにする（従来は user_id だけで範囲スキャンしていた）。
CREATE INDEX `notification_dedup_idx` ON `notification` (`user_id`,`actor_id`,`target_id`);
