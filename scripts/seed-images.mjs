// シードデータにアイコン/バナー画像URLを付与する UPDATE を生成。
// user.image / community.icon_image / community.banner_image を外部サービスのURLで埋める。
// DiceBear(アイコン) + Picsum(バナー写真)。

const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const out = [];

// seed.mjs と同じ並び
const users = ["yuki_dev","haru_m","sora2025","ken_photo","mio_art","tatsu","nao_game","rin_cafe","shin_run","aya_books","gen_tech","mei_trip","dai_music","yui_pet","kazu_study","emi_cook","ryo_code","saki_"];
const commSlugs = ["tech","gaming","anime","music","food","travel","pets","study"];

// ユーザーアバター（スタイルを少しばらけさせる）
const userStyles = ["thumbs","notionists","fun-emoji","adventurer","bottts","lorelei"];
users.forEach((un, i) => {
  const style = userStyles[i % userStyles.length];
  const url = `https://api.dicebear.com/9.x/${style}/svg?seed=${encodeURIComponent(un)}`;
  out.push(`UPDATE user SET image = ${q(url)} WHERE id = ${q("usr_seed" + (i + 1))};`);
});

// グループアイコン（shapes/glass/icons）＋バナー（picsum 写真）
const iconStyles = ["shapes","glass","icons","identicon"];
commSlugs.forEach((slug, i) => {
  const icon = `https://api.dicebear.com/9.x/${iconStyles[i % iconStyles.length]}/svg?seed=${encodeURIComponent(slug)}`;
  const banner = `https://picsum.photos/seed/${encodeURIComponent(slug)}/1200/320`;
  out.push(`UPDATE community SET icon_image = ${q(icon)}, banner_image = ${q(banner)} WHERE id = ${q("cmm_seed" + (i + 1))};`);
});

process.stdout.write(out.join("\n") + "\n");
