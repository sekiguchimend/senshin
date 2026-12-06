-- グループの公開範囲。public=誰でも閲覧 / private=メンバーのみ閲覧。
-- 既存グループは public（従来挙動）を維持。
ALTER TABLE `community` ADD COLUMN `visibility` text DEFAULT 'public' NOT NULL;
