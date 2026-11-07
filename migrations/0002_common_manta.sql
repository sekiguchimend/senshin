CREATE TABLE `conversation` (
	`id` text PRIMARY KEY NOT NULL,
	`user1_id` text NOT NULL,
	`user2_id` text NOT NULL,
	`last_message_at` integer DEFAULT (unixepoch()) NOT NULL,
	`last_message_text` text,
	`last_sender_id` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user1_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user2_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `conversation_user1_idx` ON `conversation` (`user1_id`,`last_message_at`);--> statement-breakpoint
CREATE INDEX `conversation_user2_idx` ON `conversation` (`user2_id`,`last_message_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `conversation_pair_uniq` ON `conversation` (`user1_id`,`user2_id`);--> statement-breakpoint
ALTER TABLE `message` ADD `conversation_id` text REFERENCES conversation(id);--> statement-breakpoint
CREATE INDEX `message_conv_idx` ON `message` (`conversation_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `user` ADD `follower_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user` ADD `following_count` integer DEFAULT 0 NOT NULL;