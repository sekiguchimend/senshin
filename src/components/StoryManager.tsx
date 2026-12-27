import { useState, useRef, useEffect } from "preact/hooks";
import {
  Plus, Trash2, Loader2, X, Type, ImagePlus, Smile, Palette, Circle, Crop,
  AlignCenter, AlignLeft, AlignRight, Check,
} from "lucide-preact";
import { api } from "../lib/client";
import { checkImageFile } from "../lib/upload";

interface Item { id: string; imageUrl: string | null; caption: string | null; }
interface Props { initialItems: Item[]; selfName: string; selfImage?: string | null; }
interface Sticker { emoji: string; x: number; y: number; }
interface Pos { x: number; y: number; }

const BGS: { angle: number; colors: string[] }[] = [
  { angle: 165, colors: ["#ffffff", "#eef0f4"] },
  { angle: 150, colors: ["#5865F2", "#8b5cf6", "#d6249f"] },
  { angle: 150, colors: ["#fd5949", "#fcb045"] },
  { angle: 150, colors: ["#11998e", "#38ef7d"] },
  { angle: 160, colors: ["#141e30", "#243b55"] },
  { angle: 150, colors: ["#ee9ca7", "#ffdde1"] },
  { angle: 150, colors: ["#2193b0", "#6dd5ed"] },
  { angle: 150, colors: ["#f7971e", "#ffd200"] },
  { angle: 150, colors: ["#c471f5", "#fa71cd"] },
  { angle: 160, colors: ["#000000", "#434343"] },
  { angle: 150, colors: ["#00c6ff", "#0072ff"] },
  { angle: 150, colors: ["#f85032", "#e73827"] },
];
const cssBg = (b: { angle: number; colors: string[] }) => `linear-gradient(${b.angle}deg,${b.colors.join(",")})`;
const TEXT_COLORS = [
  "#ffffff", "#000000", "#8e8e93", "#ff3b30", "#ff9500", "#ffcc00",
  "#34c759", "#00c7be", "#30b0c7", "#007aff", "#5856d6", "#af52de",
  "#ff2d55", "#a2845e", "#ff6482", "#5ac8fa", "#ffd60a", "#bf5af2",
];
const ALIGNS = ["center", "left", "right"] as const;
const RATIOS = [
  { l: "9:16", w: 9, h: 16 }, { l: "4:5", w: 4, h: 5 }, { l: "1:1", w: 1, h: 1 },
  { l: "3:4", w: 3, h: 4 }, { l: "16:9", w: 16, h: 9 },
];
const EMOJIS = ["😀","😂","😍","🥳","🔥","✨","❤️","👍","🎉","😎","🙌","💯","🌸","⭐","🥰","👀","💪","🍀","😭","🤩","🙏","🥺","😳","🤔","🎂","🍀","🌈","💖","😇","🤣"];

function gradCoords(angle: number, w: number, h: number): [number, number, number, number] {
  const rad = ((angle - 90) * Math.PI) / 180;
  const x = Math.cos(rad), y = Math.sin(rad);
  const half = (Math.abs(x) * w + Math.abs(y) * h) / 2;
  return [w / 2 - x * half, h / 2 - y * half, w / 2 + x * half, h / 2 + y * half];
}
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
}
function canvasDims(r: { w: number; h: number }) {
  const unit = 1080;
  return r.w >= r.h ? { CW: Math.round((unit * r.w) / r.h), CH: unit } : { CW: unit, CH: Math.round((unit * r.h) / r.w) };
}
const clamp = (v: number) => Math.min(0.95, Math.max(0.05, v));
// contentEditable を Preact の再描画で巻き戻させないため、同一参照の空 HTML を渡す
const EMPTY_HTML = { __html: "" };

export default function StoryManager({ initialItems, selfName, selfImage = null }: Props) {
  const [items, setItems] = useState<Item[]>(initialItems);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [caption, setCaption] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [bg, setBg] = useState(0);
  const [colorIdx, setColorIdx] = useState(0);
  const [alignIdx, setAlignIdx] = useState(0);
  const [highlight, setHighlight] = useState(false);
  const [panel, setPanel] = useState<null | "emoji" | "color" | "bg" | "ratio">(null);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [textPos, setTextPos] = useState<Pos>({ x: 0.5, y: 0.5 });
  const [ratioIdx, setRatioIdx] = useState(0);
  const [fontScale, setFontScale] = useState(1);
  const [, forceTick] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const capRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const sizerRef = useRef<HTMLDivElement>(null);
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchBase = useRef(0);
  const scaleBase = useRef(1);
  const dragRef = useRef<{ sx: number; sy: number; offX: number; offY: number; rect: DOMRect; dragging: boolean } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onResize = () => forceTick((t) => t + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  function closeModal() {
    setOpen(false); setCaption(""); setPreview(null); setError(""); setSaving(false);
    setBg(0); setColorIdx(0); setAlignIdx(0); setHighlight(false); setPanel(null); setStickers([]);
    setTextPos({ x: 0.5, y: 0.5 }); setRatioIdx(0); setFontScale(1);
    pointers.current.clear(); dragRef.current = null; pinchBase.current = 0;
    if (capRef.current) capRef.current.textContent = "";
    if (fileRef.current) fileRef.current.value = "";
  }

  function onFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const bad = checkImageFile(file);
    if (bad) { setError(bad); return; }
    setError("");
    setPreview(URL.createObjectURL(file));
  }

  const color = TEXT_COLORS[colorIdx];
  const align = ALIGNS[alignIdx];
  const hasImage = !!preview;

  // 文字サイズの縦スライダー（上=大 / 下=小）
  function sizeDown(e: PointerEvent) {
    const el = sizerRef.current;
    const track = el?.querySelector(".igs__sizer-track") as HTMLElement | null;
    if (!el || !track) return;
    try { el.setPointerCapture(e.pointerId); } catch {}
    const apply = (y: number) => {
      const rect = track.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (y - rect.top) / rect.height));
      setFontScale(Math.round((0.5 + (1 - ratio) * 3.5) * 20) / 20);
    };
    apply(e.clientY);
    const move = (ev: PointerEvent) => { ev.preventDefault(); apply(ev.clientY); };
    const up = (ev: PointerEvent) => {
      try { el.releasePointerCapture(ev.pointerId); } catch {}
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  function togglePanel(p: "emoji" | "color" | "bg" | "ratio") { setPanel((cur) => (cur === p ? null : p)); }
  function cycleAlign() { setAlignIdx((i) => (i + 1) % ALIGNS.length); capRef.current?.focus(); }
  function addSticker(em: string) { setStickers((s) => [...s, { emoji: em, x: 0.5, y: 0.42 }]); setPanel(null); }
  function removeSticker(i: number) { setStickers((s) => s.filter((_, idx) => idx !== i)); }

  // テキスト本文: 1本指=ドラッグで移動/タップで編集、2本指=ピンチで文字サイズ変更
  function onTextDown(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement;
    try { el.setPointerCapture(e.pointerId); } catch {}
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinchBase.current = Math.hypot(a.x - b.x, a.y - b.y);
      scaleBase.current = fontScale;
      dragRef.current = null;
      capRef.current?.blur();
    } else if (pointers.current.size === 1) {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      dragRef.current = {
        sx: e.clientX, sy: e.clientY,
        offX: textPos.x - (e.clientX - rect.left) / rect.width,
        offY: textPos.y - (e.clientY - rect.top) / rect.height,
        rect, dragging: false,
      };
    }
  }
  function onTextMove(e: PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchBase.current > 0) setFontScale(Math.min(4, Math.max(0.5, scaleBase.current * (d / pinchBase.current))));
      e.preventDefault();
      return;
    }
    const ds = dragRef.current;
    if (!ds) return;
    if (!ds.dragging && Math.hypot(e.clientX - ds.sx, e.clientY - ds.sy) > 8) {
      ds.dragging = true;
      capRef.current?.blur();
      window.getSelection?.()?.removeAllRanges?.();
    }
    if (ds.dragging) {
      e.preventDefault();
      setTextPos({
        x: clamp((e.clientX - ds.rect.left) / ds.rect.width + ds.offX),
        y: clamp((e.clientY - ds.rect.top) / ds.rect.height + ds.offY),
      });
    }
  }
  function onTextUp(e: PointerEvent) {
    const wasPinch = pointers.current.size >= 2;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinchBase.current = 0;
    if (pointers.current.size === 0) {
      const ds = dragRef.current;
      dragRef.current = null;
      if (ds && !ds.dragging && !wasPinch) capRef.current?.focus();
    }
  }

  // 汎用ドラッグ（スタンプ）: ポインタキャプチャで確実に追従
  function startDrag(e: PointerEvent, onMove: (x: number, y: number) => void) {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    try { el.setPointerCapture(e.pointerId); } catch {}
    const move = (ev: PointerEvent) => {
      onMove(clamp((ev.clientX - rect.left) / rect.width), clamp((ev.clientY - rect.top) / rect.height));
    };
    const up = (ev: PointerEvent) => {
      try { el.releasePointerCapture(ev.pointerId); } catch {}
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  const r = RATIOS[ratioIdx];
  const vw = typeof window !== "undefined" ? window.innerWidth : 420;
  const vh = typeof window !== "undefined" ? window.innerHeight : 820;
  const mobile = vw <= 760;
  // 編集画面（モーダル）は常に 9:16 の固定サイズ。9:16 を選ぶとキャンバスが画面いっぱいになる。
  const availW = mobile ? vw : Math.min(vw * 0.94, 440);
  const availH = mobile ? vh : Math.min(vh * 0.9, 860);
  const baseScale = Math.min(availW / 9, availH / 16);
  const screenW = Math.round(9 * baseScale), screenH = Math.round(16 * baseScale);
  // キャンバス（背景の表示領域）を選択比率で 9:16 画面内にフィット
  const cscale = Math.min(screenW / r.w, screenH / r.h);
  const canvasW = Math.round(r.w * cscale), canvasH = Math.round(r.h * cscale);

  async function compose(): Promise<Blob> {
    const { CW, CH } = canvasDims(r);
    const cv = document.createElement("canvas");
    cv.width = CW; cv.height = CH;
    const ctx = cv.getContext("2d")!;
    try { await (document as any).fonts?.ready; } catch {}

    if (preview) {
      const img = await loadImage(preview);
      const sc = Math.max(CW / img.width, CH / img.height);
      const dw = img.width * sc, dh = img.height * sc;
      ctx.drawImage(img, (CW - dw) / 2, (CH - dh) / 2, dw, dh);
    } else {
      const b = BGS[bg];
      const [x0, y0, x1, y1] = gradCoords(b.angle, CW, CH);
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      b.colors.forEach((c, i) => g.addColorStop(i / (b.colors.length - 1), c));
      ctx.fillStyle = g; ctx.fillRect(0, 0, CW, CH);
    }

    const text = (capRef.current?.textContent ?? caption).trim();
    if (text) {
      const fs = Math.round(CW * 0.072 * fontScale);
      ctx.font = `800 ${fs}px "Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif`;
      const maxTW = CW * 0.84;
      const lines: string[] = []; let line = "";
      for (const ch of text) {
        if (ch === "\n") { lines.push(line); line = ""; continue; }
        if (ctx.measureText(line + ch).width > maxTW && line) { lines.push(line); line = ch; } else line += ch;
      }
      if (line) lines.push(line);
      const lh = fs * 1.4;
      const cx = textPos.x * CW;
      let y = textPos.y * CH - (lines.length * lh) / 2 + fs;
      for (const ln of lines) {
        const w = ctx.measureText(ln).width;
        ctx.textAlign = align as CanvasTextAlign;
        const x = cx;
        if (highlight) {
          const bx = align === "center" ? cx - w / 2 : align === "left" ? cx : cx - w;
          ctx.fillStyle = "rgba(0,0,0,0.45)";
          const rr = 20, px = 26, py = 10, rx = bx - px, ry = y - fs - py + 6, rw = w + px * 2, rh = lh;
          ctx.beginPath();
          ctx.moveTo(rx + rr, ry);
          ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rr);
          ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rr);
          ctx.arcTo(rx, ry + rh, rx, ry, rr);
          ctx.arcTo(rx, ry, rx + rw, ry, rr);
          ctx.fill();
        }
        ctx.fillStyle = color;
        ctx.fillText(ln, x, y);
        y += lh;
      }
    }

    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = `${Math.round(CW * 0.12)}px "Noto Color Emoji","Apple Color Emoji",sans-serif`;
    for (const s of stickers) ctx.fillText(s.emoji, s.x * CW, s.y * CH);

    return await new Promise<Blob>((res) => cv.toBlob((b) => res(b!), "image/jpeg", 0.9));
  }

  async function share() {
    if (saving) return;
    const text = (capRef.current?.textContent ?? caption).trim();
    if (!preview && !text && stickers.length === 0) { setError("画像かテキストを入れてください"); return; }
    setSaving(true); setError("");
    try {
      const blob = await compose();
      const form = new FormData();
      form.append("file", new File([blob], "story.jpg", { type: "image/jpeg" }));
      const up = await api<{ key: string; url: string; error?: string }>("/api/upload", { method: "POST", body: form });
      if (!up.ok || !up.data?.key) { setError(up.data?.error ?? "アップロードに失敗しました"); setSaving(false); return; }
      const { ok, data } = await api<Item & { error?: string }>("/api/stories", {
        method: "POST", body: JSON.stringify({ imageKey: up.data.key, caption: text || null }),
      });
      setSaving(false);
      if (ok && data?.id) {
        setItems((prev) => [...prev, { id: data.id, imageUrl: data.imageUrl ?? up.data.url, caption: data.caption }]);
        closeModal();
      } else setError(data?.error ?? "保存に失敗しました");
    } catch { setSaving(false); setError("作成に失敗しました"); }
  }

  async function remove(id: string) {
    setConfirmDel(null);
    const prev = items;
    setItems((cur) => cur.filter((i) => i.id !== id));
    const { ok } = await api(`/api/stories/${id}`, { method: "DELETE" });
    if (!ok) setItems(prev);
  }

  const initial = (selfName || "?").trim().charAt(0) || "?";
  const canShare = !saving && (!!preview || caption.trim().length > 0 || stickers.length > 0);
  const AlignIcon = align === "center" ? AlignCenter : align === "left" ? AlignLeft : AlignRight;
  const capStyle = `color:${color};text-align:${align};font-size:${(1.6 * fontScale).toFixed(3)}rem;` +
    (highlight ? "background:rgba(0,0,0,0.45);padding:6px 12px;border-radius:12px;" : "");

  return (
    <div class="stmgr">
      <div class="stmgr__row">
        <button type="button" class="stmgr__add" onClick={() => setOpen(true)} aria-label="固定投稿を追加">
          <Plus size={22} /><span>追加</span>
        </button>
        {items.map((it) => (
          <div class="stmgr__item" key={it.id}>
            {it.imageUrl ? <img src={it.imageUrl} alt={it.caption ?? ""} loading="lazy" />
              : <div class="stmgr__textcard">{it.caption}</div>}
            <button type="button" class="stmgr__del" onClick={() => setConfirmDel(it.id)} aria-label="削除"><Trash2 size={15} /></button>
          </div>
        ))}
      </div>

      {/* 削除の最終確認（iOS風アラート） */}
      {confirmDel && (
        <div class="confirm" onMouseDown={(e) => { if (e.target === e.currentTarget) setConfirmDel(null); }}>
          <div class="confirm__box" role="alertdialog" aria-label="固定投稿を削除">
            <div class="confirm__head">
              <span class="confirm__icon"><Trash2 size={15} /></span>
              <div class="confirm__text">
                <p class="confirm__title">固定投稿を削除</p>
                <p class="confirm__msg">この固定投稿を削除しますか？この操作は取り消せません。</p>
              </div>
            </div>
            <div class="confirm__actions">
              <button type="button" class="confirm__btn" onClick={() => setConfirmDel(null)}>キャンセル</button>
              <button type="button" class="confirm__btn confirm__btn--danger" onClick={() => remove(confirmDel)}>削除</button>
            </div>
          </div>
        </div>
      )}

      {open && (
        <div class="igs" onMouseDown={(e) => { if (e.target === e.currentTarget) closeModal(); }}>
          <div class="igs__screen" ref={screenRef} style={`width:${screenW}px;height:${screenH}px`}>
            {/* 背景キャンバス（選択比率）。画像/色・テキスト・スタンプはこの中に収まる */}
            <div class="igs__canvas" ref={canvasRef}
                 style={`width:${canvasW}px;height:${canvasH}px;` + (hasImage ? "" : `background:${cssBg(BGS[bg])}`)}>
              {hasImage && <img class="igs__img" src={preview!} alt="" />}

              {/* テキスト: タップで編集、ドラッグで移動、2本指ピンチでサイズ変更 */}
              <div class="igs__textwrap" style={`left:${textPos.x * 100}%;top:${textPos.y * 100}%`}>
                <div ref={capRef} class={`igs__text ${caption ? "" : "is-empty"}`} style={capStyle}
                     contentEditable data-ph="テキストを入力" dangerouslySetInnerHTML={EMPTY_HTML} draggable={false}
                     onPointerDown={(e) => onTextDown(e as any)}
                     onPointerMove={(e) => onTextMove(e as any)}
                     onPointerUp={(e) => onTextUp(e as any)}
                     onPointerCancel={(e) => onTextUp(e as any)}
                     onDragStart={(e) => e.preventDefault()}
                     onInput={(e) => setCaption((e.currentTarget as HTMLDivElement).textContent ?? "")} />
              </div>

              {/* スタンプ（ドラッグで移動） */}
              {stickers.map((s, i) => (
                <span key={i} class="igs__sticker" style={`left:${s.x * 100}%;top:${s.y * 100}%`}
                      onPointerDown={(e) => startDrag(e as any, (x, y) => setStickers((st) => st.map((v, idx) => idx === i ? { ...v, x, y } : v)))}>
                  {s.emoji}
                  <button type="button" class="igs__sticker-del" onPointerDown={(e) => e.stopPropagation()} onClick={() => removeSticker(i)} aria-label="削除"><X size={12} /></button>
                </span>
              ))}
            </div>

            {/* 文字サイズ: 左の縦スライダー（PCでもドラッグで変更可）。2本指ピンチでも変更可 */}
            <div class="igs__sizer" ref={sizerRef} onPointerDown={(e) => sizeDown(e as any)} aria-label="文字サイズ">
              <span class="igs__sizer-a igs__sizer-a--lg" aria-hidden="true">A</span>
              <span class="igs__sizer-track" />
              <span class="igs__sizer-thumb" style={`top:${(28 + (1 - (fontScale - 0.5) / 3.5) * 170).toFixed(1)}px`} />
              <span class="igs__sizer-a igs__sizer-a--sm" aria-hidden="true">A</span>
            </div>

            <div class="igs__top">
              <button type="button" class="igs__x" onClick={closeModal} aria-label="閉じる"><X size={26} /></button>
              <div class="igs__tools">
                <button type="button" class={`igs__tool ${highlight ? "is-on" : ""}`} onClick={() => setHighlight((h) => !h)} aria-label="文字ハイライト"><Type size={21} /></button>
                <button type="button" class={`igs__tool ${panel === "color" ? "is-on" : ""}`} onClick={() => togglePanel("color")} aria-label="文字色">
                  <Palette size={21} /><span class="igs__swatch" style={`background:${color}`} />
                </button>
                <button type="button" class="igs__tool" onClick={cycleAlign} aria-label="文字寄せ"><AlignIcon size={21} /></button>
                <button type="button" class={`igs__tool ${panel === "emoji" ? "is-on" : ""}`} onClick={() => togglePanel("emoji")} aria-label="スタンプ"><Smile size={21} /></button>
                {!hasImage && (
                  <button type="button" class={`igs__tool ${panel === "bg" ? "is-on" : ""}`} onClick={() => togglePanel("bg")} aria-label="背景色">
                    <Circle size={21} fill={BGS[bg].colors[0]} />
                  </button>
                )}
                <button type="button" class={`igs__tool ${panel === "ratio" ? "is-on" : ""}`} onClick={() => togglePanel("ratio")} aria-label="画像比"><Crop size={21} /></button>
                <label class="igs__tool" aria-label="写真を選ぶ">
                  <ImagePlus size={21} />
                  <input ref={fileRef} type="file" accept="image/*" onChange={onFile} hidden />
                </label>
              </div>
            </div>

            {panel === "emoji" && (
              <div class="igs__sheet igs__emojis">
                {EMOJIS.map((em, i) => <button type="button" key={i} class="igs__emoji" onClick={() => addSticker(em)}>{em}</button>)}
              </div>
            )}
            {panel === "color" && (
              <div class="igs__sheet igs__swatches">
                {TEXT_COLORS.map((c, i) => (
                  <button type="button" key={c} class={`igs__swatchbtn ${i === colorIdx ? "is-sel" : ""}`} style={`background:${c}`}
                          onClick={() => { setColorIdx(i); capRef.current?.focus(); }} aria-label={`文字色 ${c}`} />
                ))}
              </div>
            )}
            {panel === "bg" && (
              <div class="igs__sheet igs__swatches">
                {BGS.map((b, i) => (
                  <button type="button" key={i} class={`igs__swatchbtn ${i === bg ? "is-sel" : ""}`} style={`background:${cssBg(b)}`}
                          onClick={() => setBg(i)} aria-label={`背景 ${i + 1}`} />
                ))}
              </div>
            )}
            {panel === "ratio" && (
              <div class="igs__sheet igs__ratios">
                {RATIOS.map((rt, i) => (
                  <button type="button" key={rt.l} class={`igs__ratiobtn ${i === ratioIdx ? "is-sel" : ""}`} onClick={() => setRatioIdx(i)}>
                    <span class="igs__ratiobox" style={`aspect-ratio:${rt.w}/${rt.h}`} />
                    {rt.l}
                  </button>
                ))}
              </div>
            )}

            <div class="igs__bottom">
              <button type="button" class="igs__story" onClick={share} disabled={!canShare}>
                <span class="igs__ava">{selfImage ? <img src={selfImage} alt="" /> : <span aria-hidden="true">{initial}</span>}</span>
                <span class="igs__storylabel">固定投稿にする</span>
              </button>
              <button type="button" class="igs__send" onClick={share} disabled={!canShare} aria-label="固定投稿にする">
                {saving ? <Loader2 size={20} class="igs__spin" /> : <Check size={24} />}
              </button>
            </div>

            {error && <div class="igs__error">{error}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
