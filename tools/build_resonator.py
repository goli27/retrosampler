"""Baut web/resonator/* samt Demo-Aufnahme (MP3) zu einer einzelnen Datei: dist/resonator.html
Aufruf: python3 tools/build_resonator.py"""
import base64, json, pathlib

DEMO = {
    "title": "Vess L. Ossman, The Buffalo Rag (Banjo, 1906)",
    "source": "Free Music Archive", "license": "gemeinfrei",
    "page": "http://freemusicarchive.org/music/Vess_L_Ossman/Antique_Phonograph_Music_Program_09232008/Vess_L_Ossman_-_The_Buffalo_Ragmp3_1606",
}
root = pathlib.Path(__file__).resolve().parent.parent
src = root / "web/resonator"
html = (src / "index.html").read_text(encoding="utf-8")
demo = dict(DEMO, mp3=base64.b64encode((src / "demo.mp3").read_bytes()).decode())
js = {"demo.js": "window.RESONATOR_DEMO = " + json.dumps(demo, ensure_ascii=False).replace("</", "<\\/") + ";"}
for name in ("demo.js", "engine.js", "app.js"):
    code = js.get(name) or (src / name).read_text(encoding="utf-8")
    html = html.replace(f'<script src="{name}"></script>', f"<script>\n{code}\n</script>")
out = root / "dist/resonator.html"
out.write_text(html, encoding="utf-8")
print(out, len(html) // 1024, "KB")
