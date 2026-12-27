-- DM に画像添付を追加。message.image_key に R2 キーを保持する（画像のみの場合 body は空文字）。
ALTER TABLE `message` ADD `image_key` text;
