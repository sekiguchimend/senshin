-- フィードアルゴリズム v1: 表示/開封カウントと興味の親和性テーブル
ALTER TABLE `post` ADD `impressions` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `post` ADD `opens` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE `user_affinity` (
	`user_id` text NOT NULL,
	`community_id` text NOT NULL,
	`weight` real DEFAULT 0 NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	PRIMARY KEY(`user_id`, `community_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`community_id`) REFERENCES `community`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `user_affinity_user_idx` ON `user_affinity` (`user_id`);
