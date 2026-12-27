-- いいね通知: notification.type に 'like' を追加し、ユーザーに notify_likes 設定を追加する。
-- SQLite は CHECK 制約を ALTER できないため、notification テーブルを作り直して差し替える。
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_notification` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`actor_id` text,
	`target_type` text,
	`target_id` text,
	`post_id` text,
	`excerpt` text,
	`is_read` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notification_type_chk" CHECK("__new_notification"."type" in ('comment_reply','post_reply','mention','mod','system','follow','message','like'))
);
--> statement-breakpoint
INSERT INTO `__new_notification`("id", "user_id", "type", "actor_id", "target_type", "target_id", "post_id", "excerpt", "is_read", "created_at") SELECT "id", "user_id", "type", "actor_id", "target_type", "target_id", "post_id", "excerpt", "is_read", "created_at" FROM `notification`;--> statement-breakpoint
DROP TABLE `notification`;--> statement-breakpoint
ALTER TABLE `__new_notification` RENAME TO `notification`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `notification_user_idx` ON `notification` (`user_id`,`is_read`);--> statement-breakpoint
CREATE INDEX `notification_created_idx` ON `notification` (`created_at`);--> statement-breakpoint
ALTER TABLE `user` ADD `notify_likes` integer DEFAULT true NOT NULL;
