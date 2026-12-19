-- better-auth twoFactor プラグイン 1.7.x が要求する追加カラム
-- （検証状態と総当たりロック）。既存 two_factor テーブルに付与する。
ALTER TABLE `two_factor` ADD `verified` integer DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE `two_factor` ADD `failed_verification_count` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `two_factor` ADD `locked_until` integer;
