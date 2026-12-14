"""Ovalo logo: an oval running track that forms the "O", with a runner dot
breaking out of it at the top-right (the track opens behind the runner).
Generates SVG sources + every PNG the Expo app needs."""
import math
import sys
from pathlib import Path

import cairosvg

NAVY = "#13233F"
ORANGE = "#FF5B2E"
WHITE = "#FFFFFF"

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "out")
OUT.mkdir(parents=True, exist_ok=True)


def stadium_points(a: float, r: float, n: int = 720):
    """Closed stadium (two straights of half-length a, semicircles radius r), anticlockwise
    on screen, starting at the right end. Returns list of (x, y) with y pointing down."""
    L = 4 * a + 2 * math.pi * r
    pts = []
    for k in range(n):
        s = L * k / n
        # segments: right arc (-90..90 deg, centre (+a,0)), top straight, left arc, bottom straight
        if s < math.pi * r:                                  # right semicircle, going up (screen)
            t = -math.pi / 2 + s / r
            x, y = a + r * math.cos(t), r * math.sin(t)
        elif s < math.pi * r + 2 * a:                        # top straight, right -> left
            d = s - math.pi * r
            x, y = a - d, r
        elif s < 2 * math.pi * r + 2 * a:                    # left semicircle
            t = math.pi / 2 + (s - math.pi * r - 2 * a) / r
            x, y = -a + r * math.cos(t), r * math.sin(t)
        else:                                                # bottom straight, left -> right
            d = s - 2 * math.pi * r - 2 * a
            x, y = -a + d, -r
        pts.append((x, -y))                                  # flip to screen coords
    return pts, L


def mark(cx: float, cy: float, scale: float, angle_deg: float, track: str, dot: str,
         lane: str | None, stroke: float = 84) -> str:
    """The symbol, as SVG elements, centred at (cx, cy)."""
    a, r = 105 * scale, 175 * scale
    pts, L = stadium_points(a, r)
    n = len(pts)
    runner = int(n * 0.30)            # top of the right bend
    gap_back = int(n * 0.11)          # opening behind the runner: the 'trail'
    gap_front = int(n * 0.085)        # small space in front of the runner
    arc = [pts[(runner + gap_front + i) % n] for i in range(n - gap_back - gap_front)]
    rot = math.radians(angle_deg)

    def tr(p):
        x, y = p
        return (cx + x * math.cos(rot) - y * math.sin(rot), cy + x * math.sin(rot) + y * math.cos(rot))

    d = "M " + " L ".join(f"{x:.1f},{y:.1f}" for x, y in map(tr, arc))
    parts = [f'<path d="{d}" fill="none" stroke="{track}" stroke-width="{stroke * scale:.1f}" '
             f'stroke-linecap="round" stroke-linejoin="round"/>']
    if lane:
        inner_pts, _ = stadium_points(a, r - 0.0, 720)
        # lane line: the same opening, drawn thin inside the track
        inner = [inner_pts[(runner + gap_front + i) % n] for i in range(n - gap_back - gap_front)]
        di = "M " + " L ".join(f"{x:.1f},{y:.1f}" for x, y in map(tr, inner))
        parts.append(f'<path d="{di}" fill="none" stroke="{lane}" stroke-opacity="0.55" '
                     f'stroke-width="{7 * scale:.1f}" stroke-linecap="round" stroke-dasharray="{26 * scale:.0f} {22 * scale:.0f}"/>')
    rx, ry = tr(pts[runner])
    parts.append(f'<circle cx="{rx:.1f}" cy="{ry:.1f}" r="{62 * scale:.1f}" fill="{dot}"/>')
    return "\n".join(parts)


def svg(w: int, h: int, body: str, bg: str | None = None, radius: int = 0) -> str:
    back = f'<rect width="{w}" height="{h}" rx="{radius}" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{back}{body}</svg>'


def save(name: str, content: str, px: int | None = None, h: int | None = None):
    (OUT / f"{name}.svg").write_text(content)
    cairosvg.svg2png(bytestring=content.encode(), write_to=str(OUT / f"{name}.png"),
                     output_width=px, output_height=h)


ANGLE = -18
# App icon (full bleed square; Android/iOS add their own rounding)
save("icon", svg(1024, 1024, mark(512, 512, 1.0, ANGLE, ORANGE, WHITE, None), NAVY), 1024)
# Android adaptive icon: foreground must stay inside the central ~66% safe zone
save("android-icon-foreground", svg(1024, 1024, mark(512, 512, 0.8, ANGLE, ORANGE, WHITE, None)), 1024)
save("android-icon-background", svg(1024, 1024, "", NAVY), 1024)
save("android-icon-monochrome", svg(1024, 1024, mark(512, 512, 0.8, ANGLE, WHITE, WHITE, None)), 1024)
# Splash: mark on transparent, the app's splash background colour is navy
save("splash-icon", svg(1024, 1024, mark(512, 512, 0.95, ANGLE, ORANGE, WHITE, None)), 1024)
# Notification small icon: white silhouette on transparent (Android tints it)
save("notification-icon", svg(96, 96, mark(48, 48, 0.085, ANGLE, WHITE, WHITE, None)), 96)
save("favicon", svg(64, 64, mark(32, 32, 0.075, ANGLE, ORANGE, WHITE, None), NAVY, 14), 64)
# In-app / README logo on light backgrounds
save("logo-mark", svg(512, 512, mark(256, 256, 0.5, ANGLE, ORANGE, NAVY, None)), 512)

# Wordmark: the mark replaces the "O" of OVALO
WORD = f'''
<text x="455" y="292" font-family="Poppins, 'Montserrat', 'Arial Rounded MT Bold', Arial, sans-serif"
      font-weight="800" font-size="210" letter-spacing="6" fill="{{ink}}">VALO</text>'''
for name, ink, bg in (("logo-wordmark-light", NAVY, None), ("logo-wordmark-dark", WHITE, NAVY)):
    body = mark(235, 215, 0.56, ANGLE, ORANGE, ink if bg is None else WHITE, None) + WORD.replace("{ink}", ink)
    save(name, svg(1100, 420, body, bg, 40 if bg else 0), 1100)
print("done:", sorted(p.name for p in OUT.iterdir()))
