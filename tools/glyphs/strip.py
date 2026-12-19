# Usage: python3 tools/glyphs/strip.py LINES_JSON OUT_JSON
# LINES_JSON lists {"path": screenshot, "text": "剩下3分0秒"}. Each entry is cut
# to the same strip as COUNTDOWN_STRIP in js/ocr.js and saved as raw RGBA for
# tools/glyphs/harvest.mjs.
import json
import math
import os
import sys

from PIL import Image

lines = json.load(open(sys.argv[1], encoding="utf-8"))
out = []
for line in lines:
    image = Image.open(line["path"]).convert("RGBA")
    width, height = image.size
    if line.get("whole"):
        # Already cut down to the countdown line by hand.
        strip = image
    else:
        top = math.floor(height * 0.456)
        strip = image.crop((0, top, math.ceil(width * 0.7), top + math.ceil(height * 0.028)))
    out.append({
        "name": os.path.basename(line["path"]),
        "text": line["text"],
        "w": strip.width,
        "h": strip.height,
        "rgba": strip.tobytes().hex()
    })
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)
print(f"{len(out)} strips")
