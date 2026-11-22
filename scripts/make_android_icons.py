"""把 PWA 的圖示（public/icons/）轉成 Android APP 的圖示與啟動畫面（android/app/src/main/res/）。

為什麼需要：`npx cap add android` 產生的專案用的是 Capacitor 的預設圖示與啟動畫面，安裝後會看到別人的標誌。
這裡用同一組圖示產生：
- 舊式圖示 ic_launcher.png、圓形 ic_launcher_round.png（各密度）
- 自適應圖示的前景 ic_launcher_foreground.png（108dp 畫布；系統只顯示中間 72dp，
  所以把 maskable 圖示縮到 90dp，看得到的範圍剛好是 maskable 的安全區）與背景色
- 啟動畫面 splash.png（保留原本各尺寸，背景色＋置中的圖示）

需要 Pillow。改了 public/icons/ 的圖示之後重跑：python scripts/make_android_icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "public" / "icons"
RES = ROOT / "android" / "app" / "src" / "main" / "res"
DENSITY = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}


def main():
    maskable = Image.open(ICONS / "maskable-512.png").convert("RGBA")
    bg = maskable.getpixel((4, 4))[:3]           # maskable 圖示的底色（四角）
    hexbg = "#{:02X}{:02X}{:02X}".format(*bg)
    for name, k in DENSITY.items():
        d = RES / f"mipmap-{name}"
        d.mkdir(parents=True, exist_ok=True)
        px = round(48 * k)
        maskable.resize((px, px), Image.LANCZOS).convert("RGB").save(d / "ic_launcher.png")
        mask = Image.new("L", (px * 4, px * 4), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, px * 4 - 1, px * 4 - 1), fill=255)
        rnd = maskable.resize((px, px), Image.LANCZOS)
        rnd.putalpha(mask.resize((px, px), Image.LANCZOS))
        rnd.save(d / "ic_launcher_round.png")
        full, art = round(108 * k), round(90 * k)
        fg = Image.new("RGBA", (full, full), bg + (255,))
        off = (full - art) // 2
        fg.paste(maskable.resize((art, art), Image.LANCZOS), (off, off))
        fg.save(d / "ic_launcher_foreground.png")
    (RES / "values" / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        f'    <color name="ic_launcher_background">{hexbg}</color>\n</resources>\n', encoding="utf-8")
    n = 0
    for splash in RES.glob("drawable*/splash.png"):
        w, h = Image.open(splash).size
        img = Image.new("RGB", (w, h), bg)
        s = round(min(w, h) * 0.32)
        icon = maskable.resize((s, s), Image.LANCZOS)
        img.paste(icon, ((w - s) // 2, (h - s) // 2), icon)
        img.save(splash)
        n += 1
    print(f"Android 圖示：{len(DENSITY)} 種密度；啟動畫面 {n} 張；底色 {hexbg}")


if __name__ == "__main__":
    main()
