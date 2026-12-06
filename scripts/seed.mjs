// 本番/ローカル D1 用のサンプルデータ生成スクリプト。
// 実行: node scripts/seed.mjs > seed.sql  →  wrangler d1 execute senshin-db --remote --file=seed.sql
// グループ・投稿(約100)・コメント・メンバー・コメント投票を自然な内容で生成する。

const now = Math.floor(Date.now() / 1000);
let seed = 20260101;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
function pick(a) { return a[Math.floor(rnd() * a.length)]; }
function int(min, max) { return min + Math.floor(rnd() * (max - min + 1)); }
function q(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }

const out = [];
const esc = (s) => s;

// ── ユーザー ──
const users = [
  ["yuki_dev", "ゆうき"], ["haru_m", "はる"], ["sora2025", "そら"], ["ken_photo", "けん"],
  ["mio_art", "みお"], ["tatsu", "たつや"], ["nao_game", "なお"], ["rin_cafe", "りん"],
  ["shin_run", "しんご"], ["aya_books", "あや"], ["gen_tech", "げん"], ["mei_trip", "めい"],
  ["dai_music", "だいき"], ["yui_pet", "ゆい"], ["kazu_study", "かず"], ["emi_cook", "えみ"],
  ["ryo_code", "りょう"], ["saki_", "さき"],
];
const userIds = users.map((_, i) => `usr_seed${i + 1}`);
users.forEach(([un, name], i) => {
  const karma = int(5, 900);
  out.push(`INSERT INTO user (id, name, email, username, post_karma, comment_karma, created_at) VALUES (${q(userIds[i])}, ${q(name)}, ${q(un + "@example.com")}, ${q(un)}, ${int(0, 500)}, ${karma}, ${now - int(86400 * 30, 86400 * 300)});`);
});

// ── グループ ──
const comms = [
  ["tech", "テック", "最新技術・プログラミング・ガジェットの話題"],
  ["gaming", "ゲーム", "ゲーム全般の雑談・攻略・新作情報"],
  ["anime", "アニメ", "今期アニメ・考察・おすすめ作品"],
  ["music", "音楽", "好きな曲・新譜・ライブの感想"],
  ["food", "グルメ", "おいしいお店・自炊・レシピ"],
  ["travel", "旅行", "旅の記録・おすすめスポット・持ち物"],
  ["pets", "ペット", "犬・猫・小動物のかわいい話"],
  ["study", "勉強", "資格・語学・効率的な学習法"],
];
const commIds = comms.map((_, i) => `cmm_seed${i + 1}`);
comms.forEach(([slug, title, desc], i) => {
  const creator = pick(userIds);
  out.push(`INSERT INTO community (id, slug, title, description, created_by, member_count, created_at) VALUES (${q(commIds[i])}, ${q(slug)}, ${q(title)}, ${q(desc)}, ${q(creator)}, 0, ${now - int(86400 * 60, 86400 * 320)});`);
});

// ── メンバー（各グループに作成者=moderator + ランダム参加） ──
const memberCount = {};
commIds.forEach((cid, ci) => {
  const joiners = new Set();
  // creator
  const creator = pick(userIds);
  joiners.add(creator);
  out.push(`INSERT INTO community_member (id, community_id, user_id, role, joined_at) VALUES (${q("mbr_" + cid + "_mod")}, ${q(cid)}, ${q(creator)}, 'moderator', ${now - int(86400 * 60, 86400 * 300)});`);
  const n = int(6, 14);
  let k = 0;
  while (joiners.size < n && k < 40) {
    k++;
    const u = pick(userIds);
    if (joiners.has(u)) continue;
    joiners.add(u);
    out.push(`INSERT INTO community_member (id, community_id, user_id, role, joined_at) VALUES (${q("mbr_" + cid + "_" + u)}, ${q(cid)}, ${q(u)}, 'member', ${now - int(86400, 86400 * 200)});`);
  }
  memberCount[cid] = joiners.size;
});

// ── 投稿タイトル/本文テンプレ（トピック別） ──
const titlesByTopic = {
  tech: ["新しいフレームワーク触ってみた感想", "みんなのエディタ設定教えて", "型安全ってどこまでこだわる？", "久々にLinux入れ直したらハマった", "AIコーディング、実際どう使ってる？", "個人開発のモチベ維持どうしてる", "軽量ノートPCのおすすめ", "初めてOSS出した話", "リファクタのやりすぎ良くない説", "通知周りの設計で悩んでる", "CSSだけでここまでできる", "DBのインデックス入れたら爆速になった"],
  gaming: ["今年のGOTY何だと思う？", "積みゲー消化の進捗報告", "協力プレイできるおすすめある？", "コントローラー新調した", "インディーゲーの当たり引いた", "難易度高すぎて心折れそう", "レトロゲーまた遊んでる", "オンライン対戦で勝てない民集合", "神BGMといえば", "セール何買った？"],
  anime: ["今期で一番話題の作品", "作画がすごい回あったよね", "原作既読勢の感想", "OP/EDが良すぎるアニメ", "泣けるアニメ教えて", "考察が捗る最終回だった", "声優さんの演技に感動した", "久々に見返したら印象変わった", "アニメ化してほしい漫画"],
  music: ["最近のヘビロテ教えて", "ライブ行ってきた感想", "作業用BGM何聴いてる", "イントロ神曲選手権", "新譜のレビュー", "サブスクで見つけた良曲", "この歌詞がぐっとくる", "初めて行ったフェスの話"],
  food: ["簡単で旨い自炊レシピ", "近所の名店紹介する", "コンビニの当たり商品", "お取り寄せでよかったもの", "朝ごはん何食べてる", "一人暮らしの作り置き", "激辛好き集まれ", "コスパ最強ランチ"],
  travel: ["次の旅行先どこがいい？", "一人旅のおすすめスポット", "旅の持ち物これ便利だった", "絶景を見てきた", "温泉でととのってきた", "海外行くなら最初はどこ", "弾丸日帰りの記録", "ローカル線の旅よかった"],
  pets: ["うちの子自慢させて", "保護猫を迎えた話", "ペットの健康管理どうしてる", "散歩コースのおすすめ", "留守番の工夫", "動物病院選びのコツ", "かわいい瞬間撮れた", "初めてのトリミング"],
  study: ["資格勉強のモチベ維持", "英語学習これが続いた", "集中できる環境づくり", "朝型にしたら捗った", "ノートの取り方工夫してる", "過去問の使い方", "通勤時間の活用法", "独学で合格した話"],
};
const bodies = [
  "最近ずっと気になってたので試してみたらけっこう良かった。みんなはどう？",
  "詳しい人いたら教えてほしいです。情報交換しましょう。",
  "備忘録も兼ねてまとめておきます。参考になれば。",
  "正直まだ手探りだけど、少しずつ分かってきた気がする。",
  "気づいたら時間が溶けてた。おすすめあったら知りたい。",
  "初心者なのでやさしく教えてもらえると助かります。",
  "長めになっちゃったけど、結論はシンプルです。",
  "同じ人いるかな？共感してくれる人いたら嬉しい。",
  "",
];
const linkUrls = ["https://example.com/article", "https://example.org/post", "https://blog.example.com/entry"];
const commentTexts = [
  "めっちゃ分かる", "それ気になってた、参考になります", "いいね、自分も試してみる", "詳しく教えてほしい",
  "同じ経験ある", "ナイス情報ありがとう", "うらやましい", "自分はこっち派かな", "最高すぎる",
  "初めて知った", "これは保存案件", "続き気になる", "わかりみが深い", "画像も見たい",
  "やってみたらできた、感謝", "異論は認める", "それな", "勉強になります", "笑った",
];

// ── 投稿 + コメント + コメント投票 ──
let postN = 0, commentN = 0, voteN = 0;
const TARGET_POSTS = 100;
let guard = 0;
while (postN < TARGET_POSTS && guard < 1000) {
  guard++;
  const ci = postN % commIds.length;              // 均等に配分
  const cid = commIds[ci];
  const topic = comms[ci][0];
  const author = pick(userIds);
  const pid = `pst_seed${postN + 1}`;
  const ageSec = int(3600, 86400 * 30);           // 直近30日に分散
  const created = now - ageSec;
  const score = Math.max(0, int(-3, 260) + (rnd() < 0.3 ? int(0, 200) : 0));
  const r = rnd();
  let type = "text", body = "NULL", url = "NULL", title = pick(titlesByTopic[topic]);
  if (r < 0.1) { type = "link"; url = q(pick(linkUrls)); body = "NULL"; }
  else { body = rnd() < 0.5 ? q(pick(bodies)) : "NULL"; }

  // コメント数（この投稿に紐づく実コメント数を後で commentCount に反映）
  const nComments = rnd() < 0.25 ? 0 : int(1, 6);
  out.push(`INSERT INTO post (id, community_id, author_id, type, title, body, url, score, comment_count, created_at) VALUES (${q(pid)}, ${q(cid)}, ${q(author)}, ${q(type)}, ${q(title)}, ${body}, ${url}, ${score}, ${nComments}, ${created});`);

  // コメント
  const madeComments = [];
  for (let c = 0; c < nComments; c++) {
    const cAuthor = pick(userIds);
    const commId = `cmt_seed${commentN + 1}`;
    commentN++;
    const cScore = Math.max(0, int(0, Math.min(users.length - 1, 10)));
    const cCreated = created + int(60, Math.max(120, ageSec));
    // たまに既存コメントへの返信
    const parent = (madeComments.length && rnd() < 0.35) ? pick(madeComments) : null;
    out.push(`INSERT INTO comment (id, post_id, author_id, parent_id, body, score, created_at) VALUES (${q(commId)}, ${q(pid)}, ${q(cAuthor)}, ${parent ? q(parent) : "NULL"}, ${q(pick(commentTexts))}, ${cScore}, ${cCreated});`);
    madeComments.push(commId);
    // コメントへのアップ投票（Wilson/物議ソート用）。score 分だけ別ユーザーから。
    const voters = new Set();
    let vg = 0;
    while (voters.size < cScore && vg < 40) {
      vg++;
      const v = pick(userIds);
      if (v === cAuthor || voters.has(v)) continue;
      voters.add(v);
      out.push(`INSERT INTO vote (id, user_id, target_type, target_id, value, created_at) VALUES (${q("vte_seed" + (++voteN))}, ${q(v)}, 'comment', ${q(commId)}, 1, ${cCreated + 30});`);
    }
  }
  postN++;
}

// ── member_count を実数に更新 ──
Object.entries(memberCount).forEach(([cid, n]) => {
  out.push(`UPDATE community SET member_count = ${n} WHERE id = ${q(cid)};`);
});

process.stdout.write(out.join("\n") + "\n");
process.stderr.write(`-- generated: ${users.length} users, ${comms.length} communities, ${postN} posts, ${commentN} comments, ${voteN} votes\n`);
