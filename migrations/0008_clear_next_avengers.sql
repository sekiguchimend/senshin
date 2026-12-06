PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_draft` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`community_slug` text,
	`type` text DEFAULT 'text' NOT NULL,
	`title` text,
	`body` text,
	`url` text,
	`image_key` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "draft_type_chk" CHECK("__new_draft"."type" in ('text','link','image','poll'))
);
--> statement-breakpoint
INSERT INTO `__new_draft`("id", "user_id", "community_slug", "type", "title", "body", "url", "image_key", "created_at", "updated_at") SELECT "id", "user_id", "community_slug", "type", "title", "body", "url", "image_key", "created_at", "updated_at" FROM `draft`;--> statement-breakpoint
DROP TABLE `draft`;--> statement-breakpoint
ALTER TABLE `__new_draft` RENAME TO `draft`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `draft_user_idx` ON `draft` (`user_id`);--> statement-breakpoint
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
	CONSTRAINT "notification_type_chk" CHECK("__new_notification"."type" in ('comment_reply','post_reply','mention','mod','system','follow','message'))
);
--> statement-breakpoint
INSERT INTO `__new_notification`("id", "user_id", "type", "actor_id", "target_type", "target_id", "post_id", "excerpt", "is_read", "created_at") SELECT "id", "user_id", "type", "actor_id", "target_type", "target_id", "post_id", "excerpt", "is_read", "created_at" FROM `notification`;--> statement-breakpoint
DROP TABLE `notification`;--> statement-breakpoint
ALTER TABLE `__new_notification` RENAME TO `notification`;--> statement-breakpoint
CREATE INDEX `notification_user_idx` ON `notification` (`user_id`,`is_read`);--> statement-breakpoint
CREATE INDEX `notification_created_idx` ON `notification` (`created_at`);--> statement-breakpoint
CREATE TABLE `__new_report` (
	`id` text PRIMARY KEY NOT NULL,
	`reporter_id` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`handled_by` text,
	`resolved_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`reporter_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "report_target_type_chk" CHECK("__new_report"."target_type" in ('post','comment')),
	CONSTRAINT "report_status_chk" CHECK("__new_report"."status" in ('open','resolved','dismissed'))
);
--> statement-breakpoint
INSERT INTO `__new_report`("id", "reporter_id", "target_type", "target_id", "reason", "status", "handled_by", "resolved_at", "created_at") SELECT "id", "reporter_id", "target_type", "target_id", "reason", "status", "handled_by", "resolved_at", "created_at" FROM `report`;--> statement-breakpoint
DROP TABLE `report`;--> statement-breakpoint
ALTER TABLE `__new_report` RENAME TO `report`;--> statement-breakpoint
CREATE INDEX `report_target_idx` ON `report` (`target_type`,`target_id`);--> statement-breakpoint
CREATE INDEX `report_status_idx` ON `report` (`status`);--> statement-breakpoint
CREATE TABLE `__new_saved` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "saved_target_type_chk" CHECK("__new_saved"."target_type" in ('post','comment'))
);
--> statement-breakpoint
INSERT INTO `__new_saved`("id", "user_id", "target_type", "target_id", "created_at") SELECT "id", "user_id", "target_type", "target_id", "created_at" FROM `saved`;--> statement-breakpoint
DROP TABLE `saved`;--> statement-breakpoint
ALTER TABLE `__new_saved` RENAME TO `saved`;--> statement-breakpoint
CREATE INDEX `saved_user_idx` ON `saved` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `saved_uniq` ON `saved` (`user_id`,`target_type`,`target_id`);--> statement-breakpoint
CREATE TABLE `__new_vote` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`value` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "vote_target_type_chk" CHECK("__new_vote"."target_type" in ('post','comment')),
	CONSTRAINT "vote_value_chk" CHECK("__new_vote"."value" in (-1,1))
);
--> statement-breakpoint
INSERT INTO `__new_vote`("id", "user_id", "target_type", "target_id", "value", "created_at") SELECT "id", "user_id", "target_type", "target_id", "value", "created_at" FROM `vote`;--> statement-breakpoint
DROP TABLE `vote`;--> statement-breakpoint
ALTER TABLE `__new_vote` RENAME TO `vote`;--> statement-breakpoint
CREATE INDEX `vote_target_idx` ON `vote` (`target_type`,`target_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `vote_uniq` ON `vote` (`user_id`,`target_type`,`target_id`);