"""White logo on smoked glass: the launcher icon of the Android app.
python3 tools/icon/glass.py   (needs Pillow, playwright and Chrome)
The keys stand where they stand on the real aerogu34 (mm, the same numbers as scene.py and both.py).
Android paints a transparent icon background black, so the glass is a picture, not real transparency."""
import io, os, sys
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
RES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../app/src/main/res")
LEFT = [(-x, y) for x in (50, 66.5, 83, 99.5, 116) for y in (-52.65, -69.15, -85.65)] + [(-40, -103.65), (-56.5, -103.65)]

def half(right, solid):
    s = -1 if right else 1
    r = lambda x, y, x2, y2, rad, fill: f'<rect x="{min(s*x, s*x2)}" y="{-y2}" width="{abs(x2-x)}" height="{y2-y}" rx="{rad}" fill="{fill}"/>'
    # The case is one shape: opacity on the group keeps the overlaps even.
    case = r(-126, -96, -31, -42.5, 3.5, "#fff") + r(-67, -114, -31, -90, 3.5, "#fff") + (r(-126, -114, -60, -90, 3.5, "#fff") if right else r(-126, -114, -92, -90, 3.5, "#fff"))
    keys = "".join(r(x - 7.35, y - 7.35, x + 7.35, y + 7.35, 2.2, "#fff") for x, y in LEFT)
    ball = '<circle cx="75.84" cy="102.6" r="7.2" fill="#fff"/>' if right else ""
    move = "translate(15 39) translate(-78 -76)" if right else "translate(-15 -38) translate(78 -76)"
    return f'<g transform="{move}"><g opacity="{solid}">{case}</g>{keys}{ball}</g>'

def logo(case, scale=.325):  # 108 x 108 dp; a round mask shows the middle 72, 66 is safe
    return f'<g transform="translate(54 54.3) scale({scale}) rotate(-15)">{half(False, case)}{half(True, case)}</g>'

svg = lambda body: f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="432" height="432">{body}</svg>'
def glass(high, mid, low, glow):
    return svg(f'''<defs>
<linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{high}"/><stop offset=".5" stop-color="{mid}"/><stop offset="1" stop-color="{low}"/></linearGradient>
<filter id="s" color-interpolation-filters="sRGB" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="11"/></filter>
<linearGradient id="h" x1="0" y1="0" x2=".55" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".42"/><stop offset=".5" stop-color="#fff" stop-opacity=".10"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  .5 0 0 0 -.2"/></filter></defs>
<rect width="108" height="108" fill="url(#b)"/>
<g filter="url(#s)"><circle cx="86" cy="30" r="16" fill="{glow}" opacity=".28"/><circle cx="26" cy="80" r="19" fill="{glow}" opacity=".30"/><circle cx="80" cy="86" r="16" fill="#08090a" opacity=".6"/><circle cx="28" cy="24" r="15" fill="#fff" opacity=".34"/></g>
<rect width="108" height="108" filter="url(#n)" opacity=".16"/>
<path d="M0 0H108V30L0 72Z" fill="url(#h)"/><path d="M0 84L108 42V49L0 91Z" fill="#fff" opacity=".10"/>''')
# Name in AppIcon.kt: high, middle and low color of the glass, and the light behind it.
KINDS = dict(
    smoke=("#6b6f75", "#3a3d42", "#1b1d20", "#a9adb3"), gray=("#a9adb2", "#7e8389", "#555a60", "#dfe2e6"),
    blue=("#8fb0ca", "#4d7295", "#2a4867", "#a5dcd8"), green=("#86b8a6", "#3f7d6b", "#1f4d42", "#c4e6b4"),
    wine=("#b98a9b", "#7d3f58", "#4a2136", "#f0b9a8"))
FRONT = svg('<defs><filter id="d" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy=".9" stdDeviation="1.1" flood-color="#000" flood-opacity=".45"/></filter></defs><g filter="url(#d)">' + logo(.38) + "</g>")
MONO = svg(logo(.35))

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    p = b.new_page(viewport={"width": 432, "height": 432}, device_scale_factor=2)
    out = {}
    for name, s in dict(foreground=FRONT, monochrome=MONO, **{k: glass(*v) for k, v in KINDS.items()}).items():
        p.set_content(f"<style>*{{margin:0}}svg{{display:block}}</style>{s}")
        out[name] = Image.open(io.BytesIO(p.screenshot(omit_background=True))).convert("RGBA")
    # Mac and Windows: finer, with the corners cut here. A Mac wants a margin of 100 around 824.
    q = b.new_page(viewport={"width": 432, "height": 432}, device_scale_factor=4)
    DESK = f"{RES}/../../../../desktop/build/icons"
    for name, v in KINDS.items():
        q.set_content(f"<style>*{{margin:0}}svg{{display:block;position:absolute}}</style>{glass(*v)}{FRONT}")
        whole = Image.open(io.BytesIO(q.screenshot())).convert("RGBA").crop((288, 288, 1440, 1440))
        for system, size, edge in (("mac", 1024, 100), ("win", 512, 8)):
            inner = size - 2 * edge
            cut = Image.new("L", (inner * 4, inner * 4)); ImageDraw.Draw(cut).rounded_rectangle((0, 0, inner * 4 - 1, inner * 4 - 1), inner * 4 * .2245, fill=255)
            face = whole.resize((inner, inner), Image.LANCZOS); face.putalpha(cut.resize((inner, inner), Image.LANCZOS))
            icon = Image.new("RGBA", (size, size)); icon.paste(face, (edge, edge)); icon.save(f"{DESK}/{name}-{system}.png", optimize=True)
    b.close()
PIC = f"{RES}/../../../../studio/src/icons"  # for the settings and the title of the app
os.makedirs(PIC, exist_ok=True)
def small(name, back, front):
    whole = back.copy(); whole.alpha_composite(front)
    whole.crop((144, 144, 720, 720)).resize((156, 156), Image.LANCZOS).convert("RGB").quantize(256, dither=Image.Dither.FLOYDSTEINBERG).save(f"{PIC}/{name}.png", optimize=True)
for name in KINDS: small(name, out[name], out["foreground"])
# The 3D one of the first versions: drawn by scene.py and both.py, on two shades of orange.
orange = Image.new("RGBA", (1, 2)); orange.putpixel((0, 0), (0xFF, 0xC8, 0x4A, 255)); orange.putpixel((0, 1), (0xF0, 0x9E, 0x16, 255))
small("orange", orange.resize((864, 864), Image.BILINEAR), Image.open(f"{RES}/mipmap-xxxhdpi/ic_launcher_orange_foreground.png").convert("RGBA").resize((864, 864), Image.LANCZOS))
for d, k in dict(mdpi=108, hdpi=162, xhdpi=216, xxhdpi=324, xxxhdpi=432).items():
    for name, im in out.items():
        im = im.resize((k, k), Image.LANCZOS)
        if name in ("foreground", "monochrome"): im.save(f"{RES}/mipmap-{d}/ic_launcher_{name}.png", optimize=True)
        else: im.convert("RGB").save(f"{RES}/mipmap-{d}/ic_launcher{'' if name == 'smoke' else '_' + name}_background.webp", quality=88)
