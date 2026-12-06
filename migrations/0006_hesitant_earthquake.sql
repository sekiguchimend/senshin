CREATE TABLE `post_hide` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`post_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `post_hide_user_idx` ON `post_hide` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `post_hide_uniq` ON `post_hide` (`user_id`,`post_id`);