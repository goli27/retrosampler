"""Baut web/resonator/* samt Demo-Aufnahme (MP3) zu einer einzelnen Datei: dist/resonator.html
Aufruf: python3 tools/build_resonator.py aufnahme.mp3"""
import base64, json, pathlib, sys

DEMO = {
    "title": "Alfred A. Farland, Carnival of Venice (Banjo, 1917)", "license": "gemeinfrei",
    "page": "https://commons.wikimedia.org/wiki/File:Carnival_of_Venice,_composed_by_Julius_Benedict,_arranged_for_banjo_and_played_by_Alfred_A._Farland.flac",
}
root = pathlib.Path(__file__).resolve().parent.parent
src = root / "web/resonator"
html = (src / "index.html").read_text(encoding="utf-8")
demo = dict(DEMO, mp3=base64.b64encode(pathlib.Path(sys.argv[1]).read_bytes()).decode())
js = {"demo.js": "window.RESONATOR_DEMO = " + json.dumps(demo, ensure_ascii=False).replace("</", "<\\/") + ";"}
for name in ("demo.js", "engine.js", "app.js"):
    code = js.get(name) or (src / name).read_text(encoding="utf-8")
    html = html.replace(f'<script src="{name}"></script>', f"<script>\n{code}\n</script>")
out = root / "dist/resonator.html"
out.write_text(html, encoding="utf-8")
print(out, len(html) // 1024, "KB")
