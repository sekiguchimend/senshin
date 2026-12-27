-- 使い捨てチャット（15分限定のグループ専用チャット投稿）。
-- post.type に 'chat' を追加するため notification 同様テーブル再構築...ではなく、
-- post.type は CHECK 制約を持たない enum（drizzle の text enum のみ）なので ALTER 不要。
-- チャット用のテーブルだけ追加する。
CREATE TABLE `chat_room` (
	`id` text PRIMARY KEY NOT NULL,
	`post_id` text NOT NULL,
	`community_id` text NOT NULL,
	`ends_at` integer NOT NULL,
	`restricted` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`community_id`) REFERENCES `community`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_room_post_id_unique` ON `chat_room` (`post_id`);--> statement-breakpoint
CREATE TABLE `chat_allow` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`user_id` text NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `chat_room`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_allow_uniq` ON `chat_allow` (`room_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `chat_participant` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`user_id` text NOT NULL,
	`joined_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `chat_room`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_participant_uniq` ON `chat_participant` (`room_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `chat_participant_room_idx` ON `chat_participant` (`room_id`);--> statement-breakpoint
CREATE TABLE `chat_message` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`sender_id` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `chat_room`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sender_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chat_message_room_idx` ON `chat_message` (`room_id`,`created_at`);
