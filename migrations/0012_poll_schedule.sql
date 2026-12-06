DROP INDEX `poll_vote_uniq`;--> statement-breakpoint
CREATE UNIQUE INDEX `poll_vote_uniq` ON `poll_vote` (`post_id`,`user_id`,`option_id`);--> statement-breakpoint
ALTER TABLE `post` ADD `poll_expires_at` integer;--> statement-breakpoint
ALTER TABLE `post` ADD `poll_multiple` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `post` ADD `publish_at` integer;