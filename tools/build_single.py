"""Baut web/index.html + analysis.js + app.js zu einer einzelnen HTML-Datei (dist/retrosampler.html)."""
import pathlib, sys
root = pathlib.Path(__file__).resolve().parent.parent
html = (root / "web/index.html").read_text(encoding="utf-8")
for name in ("analysis.js", "app.js"):
    js = (root / "web" / name).read_text(encoding="utf-8")
    html = html.replace(f'<script src="{name}"></script>', f"<script>\n{js}\n</script>")
out = root / "dist/retrosampler.html"
out.parent.mkdir(exist_ok=True)
out.write_text(html, encoding="utf-8")
print(out, len(html), "bytes")
