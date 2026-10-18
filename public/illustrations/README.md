# イラスト（unDraw）置き場

空状態・エラー・404 などのイラストをここに置きます。

## unDraw の使い方
1. https://undraw.co/illustrations を開く
2. 右上のカラーピッカーで **#333333**（テーマ色）を指定
3. 使いたいイラストの SVG をダウンロード
4. このフォルダに分かりやすい名前で保存（例: `notfound.svg` / `empty.svg` / `search.svg` / `error.svg`）

## コンポーネントからの参照
`EmptyState` / `Illustration` に `src` を渡すと、ここの画像を使います。

```astro
<EmptyState
  illustration="notfound"
  src="/illustrations/notfound.svg"
  title="404 — ページが見つかりません"
  message="..."
/>
```

`src` を省略すると、組み込みのモノクロ簡易イラストが表示されます（すぐ動く既定）。
unDraw はライセンス上、クレジット不要で商用利用できます。
