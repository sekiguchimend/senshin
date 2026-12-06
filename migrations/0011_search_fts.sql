-- グループ / ユーザーの全文検索（FTS5 / trigram）。投稿と同じく部分一致をインデックス化し、LIKE '%q%' の全表走査を排除。
CREATE VIRTUAL TABLE community_fts USING fts5(
  title,
  slug,
  description,
  content='community',
  content_rowid='rowid',
  tokenize='trigram'
);
--> statement-breakpoint
INSERT INTO community_fts(community_fts) VALUES('rebuild');
--> statement-breakpoint
CREATE TRIGGER community_fts_ai AFTER INSERT ON community BEGIN
  INSERT INTO community_fts(rowid, title, slug, description) VALUES (new.rowid, new.title, new.slug, COALESCE(new.description, ''));
END;
--> statement-breakpoint
CREATE TRIGGER community_fts_ad AFTER DELETE ON community BEGIN
  INSERT INTO community_fts(community_fts, rowid, title, slug, description) VALUES('delete', old.rowid, old.title, old.slug, COALESCE(old.description, ''));
END;
--> statement-breakpoint
CREATE TRIGGER community_fts_au AFTER UPDATE ON community BEGIN
  INSERT INTO community_fts(community_fts, rowid, title, slug, description) VALUES('delete', old.rowid, old.title, old.slug, COALESCE(old.description, ''));
  INSERT INTO community_fts(rowid, title, slug, description) VALUES (new.rowid, new.title, new.slug, COALESCE(new.description, ''));
END;
--> statement-breakpoint
CREATE VIRTUAL TABLE user_fts USING fts5(
  username,
  name,
  content='user',
  content_rowid='rowid',
  tokenize='trigram'
);
--> statement-breakpoint
INSERT INTO user_fts(user_fts) VALUES('rebuild');
--> statement-breakpoint
CREATE TRIGGER user_fts_ai AFTER INSERT ON "user" BEGIN
  INSERT INTO user_fts(rowid, username, name) VALUES (new.rowid, new.username, COALESCE(new.name, ''));
END;
--> statement-breakpoint
CREATE TRIGGER user_fts_ad AFTER DELETE ON "user" BEGIN
  INSERT INTO user_fts(user_fts, rowid, username, name) VALUES('delete', old.rowid, old.username, COALESCE(old.name, ''));
END;
--> statement-breakpoint
CREATE TRIGGER user_fts_au AFTER UPDATE ON "user" BEGIN
  INSERT INTO user_fts(user_fts, rowid, username, name) VALUES('delete', old.rowid, old.username, COALESCE(old.name, ''));
  INSERT INTO user_fts(rowid, username, name) VALUES (new.rowid, new.username, COALESCE(new.name, ''));
END;
