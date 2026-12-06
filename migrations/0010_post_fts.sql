-- 投稿の全文検索（FTS5 / trigram）。
-- trigram トークナイザは日本語を含む部分一致をインデックスで解決できる（LIKE '%q%' の全表走査を回避）。
-- 外部コンテンツ方式で post テーブルの rowid に連動させ、トリガで同期する。
CREATE VIRTUAL TABLE post_fts USING fts5(
  title,
  body,
  content='post',
  content_rowid='rowid',
  tokenize='trigram'
);
--> statement-breakpoint
-- 既存データからインデックスを構築
INSERT INTO post_fts(post_fts) VALUES('rebuild');
--> statement-breakpoint
CREATE TRIGGER post_fts_ai AFTER INSERT ON post BEGIN
  INSERT INTO post_fts(rowid, title, body) VALUES (new.rowid, new.title, COALESCE(new.body, ''));
END;
--> statement-breakpoint
CREATE TRIGGER post_fts_ad AFTER DELETE ON post BEGIN
  INSERT INTO post_fts(post_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, COALESCE(old.body, ''));
END;
--> statement-breakpoint
CREATE TRIGGER post_fts_au AFTER UPDATE ON post BEGIN
  INSERT INTO post_fts(post_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, COALESCE(old.body, ''));
  INSERT INTO post_fts(rowid, title, body) VALUES (new.rowid, new.title, COALESCE(new.body, ''));
END;
