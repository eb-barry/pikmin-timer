"""Draw the countdown characters in several fonts and save their ink.

Usage: python3 tools/glyphs/render.py FONT_DIR OUT_JSON

FONT_DIR holds NotoSansTC-Regular.otf, NotoSansTC-Medium.otf and
NotoSansTC-Bold.otf from https://github.com/notofonts/noto-cjk. The Latin
fonts come from the system font folder. tools/glyphs/build.mjs turns the
output into js/glyph-templates.js.
"""

import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

KANJI = "剩下小時分秒"
DIGITS = "0123456789"
SIZES = (18, 48)
SYSTEM = "/usr/share/fonts/truetype"


def ink_of(font, char, size):
    canvas = Image.new("L", (size * 3, size * 3), 0)
    ImageDraw.Draw(canvas).text((size, size // 2), char, font=font, fill=255)
    return canvas


def box_of(image, gate=0.3):
    mask = image.point(lambda value: 255 if value >= gate * 255 else 0)
    return mask.getbbox()


def union(boxes):
    return (
        min(box[0] for box in boxes),
        min(box[1] for box in boxes),
        max(box[2] for box in boxes),
        max(box[3] for box in boxes),
    )


def entry(label, font_name, size, image, box, ref_top, ref_height):
    crop = image.crop(box)
    data = [round(value / 255, 3) for value in crop.tobytes()]
    return {
        "label": label,
        "font": font_name,
        "size": size,
        "height": round((box[3] - box[1]) / ref_height, 4),
        "top": round((box[1] - ref_top) / ref_height, 4),
        "w": crop.width,
        "h": crop.height,
        "data": data,
    }


def main():
    font_dir, out_path = sys.argv[1], sys.argv[2]
    cjk = [
        ("NotoSansTC-Regular", os.path.join(font_dir, "NotoSansTC-Regular.otf")),
        ("NotoSansTC-Medium", os.path.join(font_dir, "NotoSansTC-Medium.otf")),
        ("NotoSansTC-Bold", os.path.join(font_dir, "NotoSansTC-Bold.otf")),
        ("DroidSansFallback", os.path.join(SYSTEM, "droid/DroidSansFallbackFull.ttf")),
    ]
    latin = [
        ("SourceSans3", os.path.join(SYSTEM, "macos/SourceSans3-Regular.ttf")),
        ("Inter-Medium", os.path.join(SYSTEM, "macos/Inter-Medium.ttf")),
        ("Inter-SemiBold", os.path.join(SYSTEM, "macos/Inter-SemiBold.ttf")),
        ("Arimo", os.path.join(SYSTEM, "croscore/Arimo-Regular.ttf")),
        ("Arimo-Bold", os.path.join(SYSTEM, "croscore/Arimo-Bold.ttf")),
    ]
    out = []
    ratios = []
    for name, path in cjk:
        for size in SIZES:
            font = ImageFont.truetype(path, size)
            kanji = {char: ink_of(font, char, size) for char in KANJI}
            ref = union([box_of(image) for image in kanji.values()])
            ref_top, ref_height = ref[1], ref[3] - ref[1]
            for char, image in kanji.items():
                out.append(entry(char, name, size, image, box_of(image), ref_top, ref_height))
            for char in DIGITS:
                image = ink_of(font, char, size)
                box = box_of(image)
                out.append(entry(char, name, size, image, box, ref_top, ref_height))
                if char == "0" and name.startswith("NotoSansTC"):
                    ratios.append(((box[3] - box[1]) / ref_height, (box[1] - ref_top) / ref_height))
    zero_height = sum(item[0] for item in ratios) / len(ratios)
    zero_top = sum(item[1] for item in ratios) / len(ratios)
    for name, path in latin:
        for size in SIZES:
            font = ImageFont.truetype(path, size)
            zero = box_of(ink_of(font, "0", size))
            ref_height = (zero[3] - zero[1]) / zero_height
            ref_top = zero[1] - zero_top * ref_height
            for char in DIGITS:
                image = ink_of(font, char, size)
                out.append(entry(char, name, size, image, box_of(image), ref_top, ref_height))
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(out, handle, ensure_ascii=False)
    print(f"{len(out)} glyphs")


if __name__ == "__main__":
    main()
