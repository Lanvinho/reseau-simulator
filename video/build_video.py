# -*- coding: utf-8 -*-
"""
Génère la vidéo de présentation de Netlab Academy.

Le script assemble :
  - des captures réelles de l'application (dossier captures/) ;
  - une animation graphique dessinée image par image avec Pillow ;
  - la narration française générée par la synthèse vocale de Windows ;
  - une musique d'ambiance synthétisée avec numpy.

Usage :
  python build_video.py --stills     # rend quelques images de contrôle
  python build_video.py --video      # rend le MP4 complet
"""

import argparse
import math
import os
import subprocess
from bisect import bisect_right
import sys
import wave
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent
CAPTURES = ROOT / "captures"
AUDIO = ROOT / "audio"
OUTPUT = ROOT / "netlab-academy-presentation.mp4"
STILLS = ROOT / "stills"

W, H, FPS = 1920, 1080, 30
SR = 44100

# ---------------------------------------------------------------------------
# Palette et polices
# ---------------------------------------------------------------------------
BG = (10, 14, 23)
INK = (242, 246, 252)
MUTED = (158, 169, 188)
FAINT = (110, 121, 141)
ACCENT = (109, 124, 255)
ACCENT_SOFT = (139, 155, 255)
CYAN = (79, 209, 197)
GREEN = (60, 203, 142)
AMBER = (240, 179, 90)
LINE = (255, 255, 255, 26)

FONT_DIR = Path("C:/Windows/Fonts")
FONTS = {
    "bold": FONT_DIR / "segoeuib.ttf",
    "semibold": FONT_DIR / "seguisb.ttf",
    "regular": FONT_DIR / "segoeui.ttf",
    "light": FONT_DIR / "segoeuisl.ttf",
    "mono": FONT_DIR / "consola.ttf",
    "mono_bold": FONT_DIR / "consolab.ttf",
    "display": FONT_DIR / "bahnschrift.ttf",
}


@lru_cache(maxsize=256)
def font(key: str, size: int) -> ImageFont.FreeTypeFont:
    path = FONTS[key]
    if not path.exists():
        path = FONTS["regular"]
    return ImageFont.truetype(str(path), size)


def smoothstep(x: float) -> float:
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def ease_out(x: float) -> float:
    x = max(0.0, min(1.0, x))
    return 1 - (1 - x) ** 3


def fade(t: float, start: float, duration: float = 0.6) -> float:
    return smoothstep((t - start) / duration)


def text_width(f: ImageFont.FreeTypeFont, text: str, tracking: float = 0) -> float:
    if not text:
        return 0
    return sum(f.getlength(ch) for ch in text) + tracking * (len(text) - 1)


def draw_text(d, x, y, text, f, fill, tracking=0.0, anchor="la"):
    """Écrit un texte, avec interlignage de lettres optionnel (titres capitales)."""
    if anchor == "ma":
        x -= text_width(f, text, tracking) / 2
    elif anchor == "ra":
        x -= text_width(f, text, tracking)
    if not tracking:
        d.text((x, y), text, font=f, fill=fill)
        return
    for ch in text:
        d.text((x, y), ch, font=f, fill=fill)
        x += f.getlength(ch) + tracking


def wrap(f, text, max_width):
    words = text.split()
    lines, current = [], ""
    for word in words:
        candidate = (current + " " + word).strip()
        if f.getlength(candidate) <= max_width or not current:
            current = candidate
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines


def draw_paragraph(d, x, y, text, f, fill, max_width, line_height, max_alpha=255):
    for i, line in enumerate(wrap(f, text, max_width)):
        draw_text(d, x, y + i * line_height, line, f, fill)


# ---------------------------------------------------------------------------
# Primitive graphiques
# ---------------------------------------------------------------------------
@lru_cache(maxsize=256)
def rounded_mask(w: int, h: int, radius: int) -> Image.Image:
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), radius=radius, fill=255)
    return mask


@lru_cache(maxsize=256)
def panel_shadow(w: int, h: int, radius: int = 20) -> Image.Image:
    pad = 90
    img = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((pad, pad, pad + w, pad + h), radius=radius, fill=(0, 0, 0, 150))
    return img.filter(ImageFilter.GaussianBlur(28))


def cover_crop(src: Image.Image, w: int, h: int, zoom=1.0, focus=(0.5, 0.5)):
    sw, sh = src.size
    ratio = w / h
    base_w, base_h = sw, sw / ratio
    if base_h > sh:
        base_h, base_w = sh, sh * ratio
    cw, ch = base_w / zoom, base_h / zoom
    cw, ch = min(cw, sw), min(ch, sh)
    cx = max(0.0, min(sw - cw, focus[0] * sw - cw / 2))
    cy = max(0.0, min(sh - ch, focus[1] * sh - ch / 2))
    return src.crop((cx, cy, cx + cw, cy + ch)).resize((w, h), Image.Resampling.BILINEAR)


def alpha_paste(frame: Image.Image, im: Image.Image, pos):
    """Pose une image RGBA en respectant son alpha (fondu + coins arrondis)."""
    im = im.convert("RGBA")
    pos = (int(pos[0]), int(pos[1]))
    if frame.mode == "RGBA":
        frame.alpha_composite(im, pos)
    else:
        frame.paste(im, pos, im)


def draw_panel(frame, src, box, zoom=1.0, focus=(0.5, 0.5), radius=18,
               shadow=True, alpha=255, border=26):
    x, y, w, h = box
    img = cover_crop(src, w, h, zoom, focus).convert("RGBA")
    mask = rounded_mask(w, h, radius)
    channel = Image.composite(img.getchannel("A"), Image.new("L", (w, h), 0), mask)
    if alpha < 255:
        channel = channel.point(lambda v: v * alpha // 255)
    img.putalpha(channel)
    if shadow:
        sh = panel_shadow(w, h, radius)
        alpha_paste(frame, sh, (x - 90, y - 74))
    alpha_paste(frame, img, (x, y))
    d = ImageDraw.Draw(frame, "RGBA")
    d.rounded_rectangle((x, y, x + w - 1, y + h - 1), radius=radius,
                        outline=(255, 255, 255, border), width=1)
    # reflet supérieur très discret
    d.line((x + radius, y + 1, x + w - radius, y + 1), fill=(255, 255, 255, 18), width=1)


def draw_icon(d, name, x, y, size, color, width=2):
    """Petites icônes vectorielles dessinées à la main (aucune dépendance)."""
    s = size
    c = color
    if name == "check":
        d.line((x + s * 0.18, y + s * 0.54, x + s * 0.42, y + s * 0.76,
                x + s * 0.84, y + s * 0.26), fill=c, width=width, joint="curve")
    elif name == "terminal":
        d.rounded_rectangle((x + 1, y + 2, x + s - 1, y + s - 2), radius=3, outline=c, width=width)
        d.line((x + s * 0.22, y + s * 0.36, x + s * 0.4, y + s * 0.5,
                x + s * 0.22, y + s * 0.64), fill=c, width=width, joint="curve")
        d.line((x + s * 0.52, y + s * 0.66, x + s * 0.76, y + s * 0.66), fill=c, width=width)
    elif name == "network":
        pts = [(x + s * 0.5, y + s * 0.2), (x + s * 0.2, y + s * 0.76), (x + s * 0.8, y + s * 0.76)]
        for p in pts:
            d.ellipse((p[0] - s * 0.11, p[1] - s * 0.11, p[0] + s * 0.11, p[1] + s * 0.11),
                      outline=c, width=width)
        d.line((pts[0][0], pts[0][1] + s * 0.1, pts[1][0], pts[1][1] - s * 0.1), fill=c, width=width)
        d.line((pts[0][0], pts[0][1] + s * 0.1, pts[2][0], pts[2][1] - s * 0.1), fill=c, width=width)
        d.line((pts[1][0] + s * 0.12, pts[1][1], pts[2][0] - s * 0.12, pts[2][1]), fill=c, width=width)
    elif name == "gamepad":
        d.rounded_rectangle((x + 1, y + s * 0.26, x + s - 1, y + s * 0.78), radius=int(s * 0.22),
                            outline=c, width=width)
        d.line((x + s * 0.3, y + s * 0.44, x + s * 0.3, y + s * 0.6), fill=c, width=width)
        d.line((x + s * 0.22, y + s * 0.52, x + s * 0.38, y + s * 0.52), fill=c, width=width)
        d.ellipse((x + s * 0.66, y + s * 0.44, x + s * 0.74, y + s * 0.52), fill=c)
        d.ellipse((x + s * 0.72, y + s * 0.56, x + s * 0.8, y + s * 0.64), fill=c)
    elif name == "shield":
        d.line((x + s * 0.5, y + s * 0.1, x + s * 0.86, y + s * 0.26,
                x + s * 0.8, y + s * 0.62, x + s * 0.5, y + s * 0.9,
                x + s * 0.2, y + s * 0.62, x + s * 0.14, y + s * 0.26,
                x + s * 0.5, y + s * 0.1), fill=c, width=width, joint="curve")
    elif name == "server":
        d.rounded_rectangle((x + s * 0.16, y + s * 0.12, x + s * 0.84, y + s * 0.44),
                            radius=2, outline=c, width=width)
        d.rounded_rectangle((x + s * 0.16, y + s * 0.56, x + s * 0.84, y + s * 0.88),
                            radius=2, outline=c, width=width)
        d.ellipse((x + s * 0.24, y + s * 0.25, x + s * 0.3, y + s * 0.31), fill=c)
        d.ellipse((x + s * 0.24, y + s * 0.69, x + s * 0.3, y + s * 0.75), fill=c)
    elif name == "monitor":
        d.rounded_rectangle((x + s * 0.1, y + s * 0.14, x + s * 0.9, y + s * 0.66),
                            radius=2, outline=c, width=width)
        d.line((x + s * 0.5, y + s * 0.66, x + s * 0.5, y + s * 0.84), fill=c, width=width)
        d.line((x + s * 0.3, y + s * 0.86, x + s * 0.7, y + s * 0.86), fill=c, width=width)
    elif name == "cable":
        d.line((x + s * 0.16, y + s * 0.3, x + s * 0.4, y + s * 0.3), fill=c, width=width)
        d.line((x + s * 0.6, y + s * 0.7, x + s * 0.84, y + s * 0.7), fill=c, width=width)
        d.arc((x + s * 0.28, y + s * 0.3, x + s * 0.72, y + s * 0.7), 270, 90, fill=c, width=width)
    elif name == "globe":
        d.ellipse((x + s * 0.12, y + s * 0.12, x + s * 0.88, y + s * 0.88), outline=c, width=width)
        d.line((x + s * 0.12, y + s * 0.5, x + s * 0.88, y + s * 0.5), fill=c, width=width)
        d.ellipse((x + s * 0.3, y + s * 0.12, x + s * 0.7, y + s * 0.88), outline=c, width=width)
    elif name == "lock":
        d.rounded_rectangle((x + s * 0.2, y + s * 0.44, x + s * 0.8, y + s * 0.88),
                            radius=3, outline=c, width=width)
        d.arc((x + s * 0.32, y + s * 0.12, x + s * 0.68, y + s * 0.52),
              180, 360, fill=c, width=width)
    elif name == "bolt":
        d.line((x + s * 0.55, y + s * 0.08, x + s * 0.25, y + s * 0.56,
                x + s * 0.48, y + s * 0.56, x + s * 0.4, y + s * 0.92), fill=c, width=width,
               joint="curve")


def draw_chip(d, x, y, label, icon_name=None, f=None, accent=ACCENT_SOFT, height=40):
    f = f or font("semibold", 17)
    pad = 15
    icon_w = 24 if icon_name else 0
    tw = f.getlength(label)
    width = pad * 2 + icon_w + tw
    d.rounded_rectangle((x, y, x + width, y + height), radius=height // 2,
                        fill=(255, 255, 255, 10), outline=(255, 255, 255, 26), width=1)
    if icon_name:
        draw_icon(d, icon_name, x + pad - 2, y + (height - 19) / 2, 19, accent, 2)
    draw_text(d, x + pad + icon_w, y + (height - f.size) / 2 - 3, label, f, INK)
    return width


# ---------------------------------------------------------------------------
# Fonds
# ---------------------------------------------------------------------------
def make_base_background() -> Image.Image:
    """Fond sombre avec dégradé, halos colorés, grille et vignettage."""
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    top = np.array([12, 17, 29], dtype=np.float32)
    bottom = np.array([5, 7, 12], dtype=np.float32)
    grad = (yy / H)[..., None]
    img = top * (1 - grad) + bottom * grad

    def glow(cx, cy, radius, color, strength):
        dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / radius
        mask = np.clip(1 - dist, 0, 1) ** 2.2
        return (mask[..., None] * strength) * (np.array(color) - img)

    img = img + glow(W * 0.78, H * 0.18, W * 0.55, (88, 104, 255), 0.55)
    img = img + glow(W * 0.16, H * 0.9, W * 0.6, (40, 160, 160), 0.22)

    # Grille technique
    grid = np.zeros((H, W), dtype=np.float32)
    grid[:, ::64] = 1
    grid[::64, :] = 1
    grid[:, ::256] = 1.8
    grid[::256, :] = 1.8
    img += grid[..., None] * np.array([70, 80, 120], dtype=np.float32) * 0.10

    # Vignettage
    dist = np.sqrt(((xx - W / 2) / (W * 0.62)) ** 2 + ((yy - H / 2) / (H * 0.72)) ** 2)
    vignette = np.clip(1 - dist, 0, 1)[..., None] ** 0.65
    img *= 0.55 + 0.45 * vignette

    # Grain léger
    rng = np.random.default_rng(7)
    img += rng.normal(0, 2.0, (H, W, 1))

    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB")


def make_screenshot_background(src: Image.Image, brightness=0.30) -> Image.Image:
    """Version floue et assombrie d'une capture, utilisée en fond de scène."""
    bg = cover_crop(src, W, H, 1.08, (0.5, 0.5))
    bg = bg.filter(ImageFilter.GaussianBlur(30))
    bg = Image.eval(bg, lambda v: int(v * brightness))
    overlay = Image.new("RGB", (W, H), (6, 9, 16))
    bg = Image.blend(bg, overlay, 0.45)
    return bg


# ---------------------------------------------------------------------------
# Narration : durées et placement
# ---------------------------------------------------------------------------
LEAD = 0.75
TAIL = 0.85

VOICE_FILES = [f"voice-{i:02d}.wav" for i in range(1, 9)]
VOICE_TEXTS = [
    "Bienvenue dans Netlab Academy, le simulateur d'ateliers réseau pour préparer le C-C-N-A 200 301.",
    "Fini les diaporamas : ici, vous incarnez un technicien dans une salle de simulation. Câblez routeurs, commutateurs, postes et serveurs, puis activez chaque interface.",
    "La console Cisco I-O-S est intégrée : modes, autocomplétion, historique, et toutes les commandes show de l'examen. Chaque commande modifie réellement les équipements.",
    "Onze laboratoires couvrent tout le programme : V-LAN et trunk, routage et O-S-P-F, services I-P, sécurité, dépannage, A-P-I REST, jusqu'à un examen final de douze équipements.",
    "Chaque atelier propose des missions guidées, des indices et une vérification automatique. Progression et chrono sont sauvegardés pour reprendre où vous en étiez.",
    "Ping, D-H-C-P, D-N-S, N-A-T, A-C-L, S-S-H, jusqu'aux A-P-I REST en JSON : les services répondent vraiment. Vous diagnostiquez comme sur du matériel.",
    "L'application fonctionne entièrement en local, dans votre navigateur ou en version Electron. Aucun serveur, aucun compte : vos données restent sur votre machine.",
    "Netlab Academy. Préparez le C-C-N-A 200 301 en construisant le réseau, une mission à la fois.",
]


def voice_duration(path: Path) -> float:
    with wave.open(str(path)) as w:
        return w.getnframes() / w.getframerate()


def compute_timeline():
    durations = []
    for i, name in enumerate(VOICE_FILES):
        d = voice_duration(AUDIO / name)
        durations.append(LEAD + d + TAIL + (1.2 if i == len(VOICE_FILES) - 1 else 0.0))
    starts = []
    t = 0.0
    for d in durations:
        starts.append(t)
        t += d
    return durations, starts, t


# ---------------------------------------------------------------------------
# Scènes
# ---------------------------------------------------------------------------
ASSETS = {}


def load_assets():
    names = {
        "fundamentals": "01-fundamentals.png",
        "switching": "02-switching.png",
        "routing": "03-routing.png",
        "services": "04-services.png",
        "security": "05-security.png",
        "troubleshooting": "06-troubleshooting.png",
        "exam": "07-exam.png",
        "modal": "08-device-modal.png",
        "terminal": "09-terminal-ios.png",
        "switch_terminal": "10-terminal-switch.png",
        "pc": "11-pc-workstation.png",
        "classic": "12-classic-view.png",
        "intervlan": "13-intervlan.png",
        "automation": "14-automation.png",
        "campus": "15-campus.png",
        "multisite": "16-multisite.png",
        "api": "17-api-json.png",
    }
    for key, file in names.items():
        im = Image.open(CAPTURES / file).convert("RGB")
        # Les captures sont en 3200x1800 : on réduit une fois pour accélérer
        # les recadrages animés de chaque image.
        if im.width > 2560:
            im = im.resize((2560, int(im.height * 2560 / im.width)), Image.Resampling.LANCZOS)
        ASSETS[key] = im

    ASSETS["bg"] = make_base_background()
    for key in ("fundamentals", "routing", "terminal", "services", "classic", "pc", "api"):
        ASSETS[f"bg_{key}"] = make_screenshot_background(ASSETS[key])


def draw_network_frame(frame, t, cx=1400, cy=520, spread=430, count=26, alpha=150):
    """Constellation de nœuds reliés, animée, pour les écrans de titre."""
    rng = np.random.default_rng(21)
    nodes = []
    for i in range(count):
        angle = rng.uniform(0, math.tau)
        radius = rng.uniform(0.15, 1.0) ** 0.7
        bx = cx + math.cos(angle) * spread * radius * 1.35
        by = cy + math.sin(angle) * spread * radius * 0.85
        phase = rng.uniform(0, math.tau)
        speed = rng.uniform(0.15, 0.5)
        nodes.append((bx, by, phase, speed))
    pos = []
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay, "RGBA")
    for (bx, by, phase, speed) in nodes:
        px = bx + math.sin(t * speed + phase) * 9
        py = by + math.cos(t * speed * 0.8 + phase) * 7
        pos.append((px, py))
    for i in range(len(pos)):
        for j in range(i + 1, len(pos)):
            dx = pos[i][0] - pos[j][0]
            dy = pos[i][1] - pos[j][1]
            dist = math.hypot(dx, dy)
            if dist < 215:
                a = int(alpha * (1 - dist / 215) * 0.55)
                d.line((pos[i][0], pos[i][1], pos[j][0], pos[j][1]),
                       fill=(120, 140, 255, a), width=1)
    for (px, py) in pos:
        d.ellipse((px - 9, py - 9, px + 9, py + 9), fill=(109, 124, 255, 26))
        d.ellipse((px - 2.6, py - 2.6, px + 2.6, py + 2.6), fill=(170, 185, 255, 220))
    if frame.mode == "RGBA":
        frame.alpha_composite(overlay)
    else:
        frame.paste(overlay, (0, 0), overlay)


def draw_progress(frame, t_global, total, starts, durations):
    d = ImageDraw.Draw(frame, "RGBA")
    d.line((0, H - 4, W, H - 4), fill=(255, 255, 255, 12), width=3)
    progress = max(0.0, min(1.0, t_global / total))
    d.line((0, H - 4, int(W * progress), H - 4), fill=(*ACCENT, 170), width=3)
    for s in starts[1:]:
        x = int(W * s / total)
        d.line((x, H - 8, x, H - 1), fill=(255, 255, 255, 46), width=1)


def draw_brand(frame, alpha=110):
    d = ImageDraw.Draw(frame, "RGBA")
    f = font("bold", 12)
    draw_text(d, W - 96, 42, "NETLAB ACADEMY", f, (255, 255, 255, alpha), tracking=3.2, anchor="ra")


def draw_logo(d, x, y, size, radius=None):
    radius = radius or int(size * 0.24)
    d.rounded_rectangle((x, y, x + size, y + size), radius=radius,
                        fill=(*ACCENT, 255))
    # léger dégradé simulé par un voile plus clair en haut
    d.rounded_rectangle((x, y, x + size, y + size * 0.55), radius=radius,
                        fill=(255, 255, 255, 18))
    draw_icon(d, "network", x + size * 0.2, y + size * 0.2, size * 0.6, (255, 255, 255, 255), 3)


# --- Scène 1 : titre -------------------------------------------------------
def scene_intro(t, dur):
    frame = ASSETS["bg"].copy()
    draw_network_frame(frame, t, cx=1390, cy=500, spread=420, count=30, alpha=170)

    panel_alpha = int(255 * fade(t, 0.45, 0.8))
    draw_panel(frame, ASSETS["exam"], (1010, 148, 790, 444), zoom=1.03 + 0.02 * t / dur,
               focus=(0.42, 0.45), radius=20, alpha=panel_alpha)
    draw_panel(frame, ASSETS["terminal"], (1146, 614, 610, 343), zoom=1.02 + 0.02 * t / dur,
               focus=(0.6, 0.52), radius=16, alpha=int(255 * fade(t, 0.8, 0.8)))

    d = ImageDraw.Draw(frame, "RGBA")
    p = fade(t, 0.1, 0.7)
    draw_logo(d, 112, 142 - 14 * (1 - p), 78)
    draw_text(d, 212, 148 - 14 * (1 - p), "NETLAB", font("bold", 38), INK, tracking=5)
    draw_text(d, 214, 194 - 14 * (1 - p), "ACADEMY", font("bold", 15),
              (*ACCENT_SOFT, 235), tracking=7.5)

    p = fade(t, 0.35, 0.8)
    y = 300 - 18 * (1 - p)
    draw_text(d, 112, y, "Le réseau", font("bold", 70), (*INK, int(255 * p)))
    draw_text(d, 112, y + 82, "s'apprend en le", font("bold", 70), (*INK, int(255 * p)))
    draw_text(d, 112, y + 164, "construisant.", font("bold", 70), (*ACCENT_SOFT, int(255 * p)))

    p = fade(t, 0.7, 0.7)
    draw_text(d, 114, 592 + 14 * (1 - p), "Simulateur d'ateliers Cisco · CCNA 200-301",
              font("regular", 27), (*MUTED, int(255 * p)))
    p = fade(t, 0.9, 0.7)
    draw_paragraph(d, 114, 644 + 14 * (1 - p),
                   "Câblez, configurez et dépannez des topologies complètes dans un jeu de rôle technique.",
                   font("regular", 21), (*FAINT, int(255 * p)), 600, 32)

    p = fade(t, 1.15, 0.7)
    x = 114
    for label, icon in [("11 laboratoires", "shield"), ("Console IOS", "terminal"), ("100 % local", "globe")]:
        w = draw_chip(d, x, 736 + 12 * (1 - p), label, icon, font("semibold", 17))
        x += w + 12

    draw_text(d, 114, 838, "NETLAB TRAINING CENTER · ENVIRONNEMENT LOCAL",
              font("mono", 12), (*FAINT, 150), tracking=1.5)
    draw_brand(frame, 90)
    return frame.convert("RGB")


# --- Scène 2 : la salle ----------------------------------------------------
def scene_room(t, dur):
    frame = ASSETS["bg_fundamentals"].copy()
    d = ImageDraw.Draw(frame, "RGBA")

    p = fade(t, 0.0, 0.7)
    draw_text(d, 104, 120, "MODE JEU · IMMERSION", font("bold", 14), (*ACCENT_SOFT, int(255 * p)), tracking=4)
    y = 158 - 16 * (1 - p)
    lines = ["Entrez dans la", "salle de", "simulation."]
    for i, line in enumerate(lines):
        draw_text(d, 104, y + i * 66, line, font("bold", 58), (*INK, int(255 * p)))

    p2 = fade(t, 0.5, 0.7)
    draw_paragraph(d, 106, 378 + 12 * (1 - p2),
                   "Un technicien, une salle, et de vrais équipements Cisco à mettre en service.",
                   font("regular", 21), (*MUTED, int(255 * p2)), 510, 31)

    p3 = fade(t, 0.8, 0.7)
    items = [
        ("cable", "Câblage physique des équipements"),
        ("server", "Routeurs, switches, PC et serveurs"),
        ("gamepad", "Déplacement et interaction en WASD"),
    ]
    for i, (icon, label) in enumerate(items):
        fade_i = fade(t, 0.8 + i * 0.15, 0.6)
        yy = 486 + i * 62 + 12 * (1 - fade_i)
        d.rounded_rectangle((106, yy, 138, yy + 32), radius=8,
                            fill=(109, 124, 255, int(28 * fade_i)),
                            outline=(139, 155, 255, int(70 * fade_i)), width=1)
        draw_icon(d, icon, 112, yy + 7, 20, (*ACCENT_SOFT, int(255 * fade_i)))
        draw_text(d, 154, yy + 2, label, font("regular", 20), (*INK, int(235 * fade_i)))

    p4 = fade(t, 0.3, 0.8)
    draw_panel(frame, ASSETS["fundamentals"], (706, 198, 1116, 628),
               zoom=1.0 + 0.035 * ease_out(t / dur), focus=(0.5, 0.5),
               radius=20, alpha=int(255 * p4))

    # Légende sous l'image
    p5 = fade(t, 0.9, 0.7)
    d.rounded_rectangle((706, 846, 706 + 330, 846 + 34), radius=17,
                        fill=(10, 14, 23, int(190 * p5)), outline=(255, 255, 255, int(26 * p5)))
    d.ellipse((722, 859, 728, 865), fill=(*GREEN, int(255 * p5)))
    draw_text(d, 738, 852, "Le local technique · 3 équipements", font("regular", 15),
              (*MUTED, int(255 * p5)))

    draw_brand(frame)
    return frame.convert("RGB")


# --- Scène 3 : console IOS ------------------------------------------------
def scene_terminal(t, dur):
    frame = ASSETS["bg_terminal"].copy()

    if "terminal_crop" not in ASSETS:
        scale = ASSETS["terminal"].width / 3200
        ASSETS["terminal_crop"] = ASSETS["terminal"].crop(
            (int(1400 * scale), int(880 * scale), int(2545 * scale), int(1535 * scale)))

    p_panel = fade(t, 0.15, 0.8)
    draw_panel(frame, ASSETS["terminal_crop"], (700, 170, 1120, 600),
               zoom=1.0 + 0.02 * ease_out(t / dur), focus=(0.5, 0.5),
               radius=18, alpha=int(255 * p_panel))

    d = ImageDraw.Draw(frame, "RGBA")
    p = fade(t, 0.0, 0.7)
    draw_text(d, 104, 132, "CONSOLE CISCO IOS", font("bold", 14), (*CYAN, int(255 * p)), tracking=4)
    draw_text(d, 104, 170 - 16 * (1 - p), "Les vraies", font("bold", 60), (*INK, int(255 * p)))
    draw_text(d, 104, 236 - 16 * (1 - p), "commandes,", font("bold", 60), (*INK, int(255 * p)))
    draw_text(d, 104, 302 - 16 * (1 - p), "en direct.", font("bold", 60), (*ACCENT_SOFT, int(255 * p)))
    p = fade(t, 0.45, 0.7)
    draw_paragraph(d, 106, 406 + 12 * (1 - p),
                   "Modes IOS, autocomplétion, historique : la console répond comme sur un équipement réel.",
                   font("regular", 20), (*MUTED, int(255 * p)), 540, 30)

    commands = [
        ("enable", "accès privilégié"),
        ("show ip interface brief", "état des interfaces"),
        ("show vlan brief", "VLAN et ports d'accès"),
        ("show ip route", "table de routage"),
        ("show ip ospf neighbor", "voisinage OSPF"),
    ]
    for i, (cmd, caption) in enumerate(commands):
        a = fade(t, 0.7 + i * 0.18, 0.55)
        yy = 486 + i * 56 + 10 * (1 - a)
        d.rounded_rectangle((104, yy, 660, yy + 44), radius=8,
                            fill=(9, 13, 21, int(185 * a)),
                            outline=(255, 255, 255, int(22 * a)), width=1)
        d.ellipse((118, yy + 17, 124, yy + 23), fill=(*GREEN, int(255 * a)))
        draw_text(d, 136, yy + 10, cmd, font("mono", 16), (*INK, int(235 * a)))
        draw_text(d, 660 - 12, yy + 14, caption, font("regular", 13),
                  (*FAINT, int(210 * a)), anchor="ra")

    p = fade(t, 1.5, 0.7)
    draw_text(d, 104, 812, "Chaque commande modifie réellement la topologie.",
              font("regular", 16), (*FAINT, int(255 * p)))

    # Bandeau de saisie animé sous la capture : montre le terminal « en action ».
    p = fade(t, 0.6, 0.7)
    d.rounded_rectangle((700, 802, 1820, 954), radius=16,
                        fill=(9, 13, 21, int(225 * p)),
                        outline=(255, 255, 255, int(28 * p)), width=1)
    draw_text(d, 728, 816, "TERMINAL IOS · COMMANDE EN DIRECT", font("bold", 11),
              (*FAINT, int(220 * p)), tracking=2)
    prompt = "R1# "
    command = "show ip interface brief"
    typed = command[: max(0, int((t - 1.0) * 20))]
    draw_text(d, 728, 838, prompt, font("mono_bold", 20), (*GREEN, int(255 * p)))
    px = 728 + font("mono_bold", 20).getlength(prompt)
    draw_text(d, px, 838, typed, font("mono", 20), (*INK, int(255 * p)))
    cursor_x = px + font("mono", 20).getlength(typed)
    if (t * 2) % 2 < 1:
        d.rectangle((cursor_x + 2, 840, cursor_x + 11, 862), fill=(*CYAN, int(220 * p)))
    if t > 2.2:
        a = fade(t, 2.2, 0.4)
        draw_text(d, 728, 878, "GigabitEthernet0/0   192.168.10.1   YES manual up   up",
                  font("mono", 15), (*MUTED, int(255 * a)))
        draw_text(d, 728, 904, "GigabitEthernet0/1   unassigned      YES manual down down",
                  font("mono", 15), (*FAINT, int(255 * a)))
        draw_text(d, 728, 928, "→ interface active, lien opérationnel",
                  font("regular", 14), (*GREEN, int(235 * a)))

    draw_brand(frame)
    return frame.convert("RGB")


# --- Scène 4 : les laboratoires ------------------------------------------
LAB_CARDS = [
    ("01", "Fondamentaux", "Le local technique", "fundamentals"),
    ("02", "Accès réseau", "VLAN et trunk", "switching"),
    ("03", "Accès réseau", "Routage inter-VLAN", "intervlan"),
    ("04", "Connectivité IP", "Routage et OSPF", "routing"),
    ("05", "Services IP", "DHCP, DNS, NAT", "services"),
    ("06", "Sécurité", "ACL, port-security, SSH", "security"),
    ("07", "Dépannage", "Réseau en panne", "troubleshooting"),
    ("08", "Automatisation", "API REST et JSON", "automation"),
    ("09", "Intégration", "Campus complet", "campus"),
    ("10", "Intégration", "Deux sites reliés", "multisite"),
    ("11", "Examen final", "12 équipements", "exam"),
]


def build_lab_card(index):
    num, domain, title, key = LAB_CARDS[index]
    cw, ch = 620, 349
    header = 54
    card = Image.new("RGB", (cw, ch + header), (12, 17, 27))
    shot = cover_crop(ASSETS[key], cw, ch, 1.0, (0.5, 0.5))
    card.paste(shot, (0, 0))
    d = ImageDraw.Draw(card, "RGBA")
    d.rectangle((0, ch, cw, ch + header), fill=(11, 15, 24, 255))
    d.line((0, ch, cw, ch), fill=(255, 255, 255, 24), width=1)
    d.rounded_rectangle((14, ch + 12, 14 + 34, ch + 38), radius=5,
                        fill=(109, 124, 255, 34), outline=(139, 155, 255, 80), width=1)
    draw_text(d, 24, ch + 15, num, font("mono_bold", 13), (*ACCENT_SOFT, 255))
    draw_text(d, 60, ch + 9, domain.upper(), font("semibold", 10), (*FAINT, 255), tracking=1.4)
    draw_text(d, 60, ch + 25, title, font("semibold", 17), (*INK, 255))
    return card


def scene_labs(t, dur):
    frame = ASSETS["bg"].copy()
    d = ImageDraw.Draw(frame, "RGBA")

    p = fade(t, 0.0, 0.7)
    draw_text(d, W / 2, 78, "PARCOURS CCNA 200-301", font("bold", 14),
              (*ACCENT_SOFT, int(255 * p)), tracking=4.5, anchor="ma")
    draw_text(d, W / 2, 108 - 14 * (1 - p), "Onze laboratoires, un parcours complet.",
              font("bold", 46), (*INK, int(255 * p)), anchor="ma")

    if "lab_cards" not in ASSETS:
        ASSETS["lab_cards"] = [build_lab_card(i) for i in range(len(LAB_CARDS))]

    scroll = 132 * t
    base_y = 214
    for i, card in enumerate(ASSETS["lab_cards"]):
        cx = 960 + i * 600 - scroll
        if cx < -420 or cx > W + 420:
            continue
        dist = abs(cx - 960)
        scale = 1.0 - 0.13 * min(1.0, dist / 900)
        scale = round(scale / 0.02) * 0.02
        alpha = int(255 * (1 - 0.55 * min(1.0, dist / 900)))
        cw = int(card.width * scale)
        chh = int(card.height * scale)
        card_scaled = card.resize((cw, chh), Image.Resampling.BILINEAR).convert("RGBA")
        mask = rounded_mask(cw, chh, 16)
        channel = Image.composite(card_scaled.getchannel("A"), Image.new("L", (cw, chh), 0), mask)
        if alpha < 255:
            channel = channel.point(lambda v: v * alpha // 255)
        card_scaled.putalpha(channel)
        x = int(cx - cw / 2)
        y = int(base_y + (1 - scale) * 60)
        sh = panel_shadow(cw, chh, 16)
        alpha_paste(frame, sh, (x - 90, y - 74))
        alpha_paste(frame, card_scaled, (x, y))
        d.rounded_rectangle((x, y, x + cw - 1, y + chh - 1), radius=16,
                            outline=(255, 255, 255, int(30 + 30 * (1 - min(1, dist / 900)))), width=1)

    # Domaines officiels
    p2 = fade(t, 0.9, 0.7)
    labels = ["Fondamentaux", "Accès réseau", "Connectivité IP", "Services IP",
              "Sécurité", "Automatisation", "Intégration", "Examen final"]
    total_w = sum(font("semibold", 15).getlength(l) + 34 for l in labels) + 10 * (len(labels) - 1)
    x = (W - total_w) / 2
    for label in labels:
        f = font("semibold", 15)
        w = f.getlength(label) + 34
        d.rounded_rectangle((x, 736, x + w, 770), radius=17,
                            fill=(255, 255, 255, int(9 * p2)),
                            outline=(255, 255, 255, int(24 * p2)), width=1)
        draw_text(d, x + 17, 743, label, f, (*MUTED, int(255 * p2)))
        x += w + 10

    p3 = fade(t, 1.2, 0.7)
    stats = [("11", "laboratoires indépendants"), ("62", "missions guidées"),
             ("6", "domaines officiels CCNA")]
    for i, (number, label) in enumerate(stats):
        cx = 530 + i * 430
        a = fade(t, 1.2 + i * 0.12, 0.6)
        draw_text(d, cx, 842 + 10 * (1 - a), number, font("bold", 42),
                  (*INK, int(255 * a)), anchor="ma")
        draw_text(d, cx, 900, label, font("regular", 15), (*MUTED, int(255 * a)), anchor="ma")
    d.line((745, 850, 745, 928), fill=(255, 255, 255, int(30 * p3)), width=1)
    d.line((1175, 850, 1175, 928), fill=(255, 255, 255, int(30 * p3)), width=1)
    draw_brand(frame)
    return frame.convert("RGB")


# --- Scène 5 : missions ----------------------------------------------------
def scene_missions(t, dur):
    frame = ASSETS["bg_fundamentals"].copy()
    d = ImageDraw.Draw(frame, "RGBA")

    p = fade(t, 0.0, 0.7)
    draw_text(d, 104, 132, "MISSIONS GUIDÉES", font("bold", 14), (*AMBER, int(255 * p)), tracking=4)
    draw_text(d, 104, 170 - 16 * (1 - p), "Des objectifs", font("bold", 58), (*INK, int(255 * p)))
    draw_text(d, 104, 234 - 16 * (1 - p), "clairs, une", font("bold", 58), (*INK, int(255 * p)))
    draw_text(d, 104, 298 - 16 * (1 - p), "progression", font("bold", 58), (*ACCENT_SOFT, int(255 * p)))
    draw_text(d, 104, 362 - 16 * (1 - p), "réelle.", font("bold", 58), (*ACCENT_SOFT, int(255 * p)))

    p = fade(t, 0.45, 0.7)
    draw_paragraph(d, 106, 458 + 12 * (1 - p),
                   "Chaque étape indique l'objectif à atteindre, propose un indice et se valide automatiquement.",
                   font("regular", 20), (*MUTED, int(255 * p)), 520, 30)

    items = [
        ("check", "Objectif et indice pour chaque étape"),
        ("bolt", "Vérification automatique des missions"),
        ("shield", "Progression et chrono sauvegardés"),
    ]
    for i, (icon, label) in enumerate(items):
        a = fade(t, 0.8 + i * 0.16, 0.6)
        yy = 570 + i * 58 + 10 * (1 - a)
        d.rounded_rectangle((106, yy, 138, yy + 32), radius=8,
                            fill=(240, 179, 90, int(26 * a)),
                            outline=(240, 179, 90, int(70 * a)), width=1)
        draw_icon(d, icon, 112, yy + 7, 20, (*AMBER, int(255 * a)))
        draw_text(d, 154, yy + 2, label, font("regular", 20), (*INK, int(235 * a)))

    # Panneau de mission agrandi (coordonnées ramenées à l'échelle des captures)
    scale = ASSETS["fundamentals"].width / 3200
    crop = ASSETS["fundamentals"].crop((int(16 * scale), int(96 * scale),
                                        int(736 * scale), int(820 * scale)))
    draw_panel(frame, crop, (1030, 150, 680, 680), zoom=1.02 + 0.03 * ease_out(t / dur),
               focus=(0.5, 0.42), radius=18, alpha=int(255 * fade(t, 0.2, 0.8)))

    # Carte flottante « mission validée »
    a = fade(t, 3.2, 0.5)
    if a > 0:
        yy = 858 - 16 * (1 - a)
        d.rounded_rectangle((1096, yy, 1096 + 500, yy + 72), radius=14,
                            fill=(10, 22, 18, int(238 * a)),
                            outline=(60, 203, 142, int(120 * a)), width=1)
        d.rounded_rectangle((1112, yy + 16, 1152, yy + 56), radius=10,
                            fill=(60, 203, 142, int(38 * a)))
        draw_icon(d, "check", 1119, yy + 22, 26, (*GREEN, int(255 * a)), 3)
        draw_text(d, 1168, yy + 13, "MISSION VALIDÉE", font("bold", 13),
                  (*GREEN, int(255 * a)), tracking=2)
        draw_text(d, 1168, yy + 33, "Objectif 1/1 · chrono 00:02:14", font("regular", 16),
                  (*MUTED, int(255 * a)))

    draw_brand(frame)
    return frame.convert("RGB")


# --- Scène 6 : services réseau -------------------------------------------
def scene_services(t, dur):
    frame = ASSETS["bg_services"].copy()
    d = ImageDraw.Draw(frame, "RGBA")

    p = fade(t, 0.0, 0.7)
    draw_text(d, 104, 96, "SERVICES IP & SÉCURITÉ", font("bold", 14), (*CYAN, int(255 * p)), tracking=4)
    draw_text(d, 104, 130 - 14 * (1 - p), "Un réseau qui répond vraiment.",
              font("bold", 46), (*INK, int(255 * p)))
    p = fade(t, 0.35, 0.7)
    draw_text(d, 106, 194 + 10 * (1 - p),
              "Ping, DHCP, DNS, NAT, ACL, SSH et API REST : chaque service est simulé.",
              font("regular", 19), (*MUTED, int(255 * p)))

    draw_panel(frame, ASSETS["services"], (104, 268, 1014, 570), zoom=1.0 + 0.025 * ease_out(t / dur),
               focus=(0.46, 0.5), radius=18, alpha=int(255 * fade(t, 0.15, 0.7)))
    draw_panel(frame, ASSETS["api"], (1160, 306, 640, 360), zoom=1.02 + 0.02 * ease_out(t / dur),
               focus=(0.5, 0.66), radius=14, alpha=int(255 * fade(t, 0.45, 0.7)))
    p2 = fade(t, 0.8, 0.6)
    d.rounded_rectangle((1184, 626, 1184 + 176, 626 + 30), radius=15,
                        fill=(10, 14, 23, int(210 * p2)), outline=(255, 255, 255, int(28 * p2)))
    draw_text(d, 1198, 633, "API REST · JSON", font("mono_bold", 12), (*CYAN, int(255 * p2)), tracking=0.6)

    # Bandeau de services
    p3 = fade(t, 1.1, 0.7)
    services = [("DHCP", "server"), ("DNS", "globe"), ("NAT / PAT", "network"),
                ("ACL", "shield"), ("SSH", "lock"), ("REST / JSON", "terminal")]
    for i, (label, icon) in enumerate(services):
        a = fade(t, 1.1 + i * 0.12, 0.55)
        col = i % 3
        row = i // 3
        x = 1160 + col * 214
        y = 690 + row * 54 + 10 * (1 - a)
        draw_chip(d, x, y, label, icon, font("semibold", 15), height=36)

    p4 = fade(t, 1.6, 0.7)
    draw_text(d, 104, 876, "Le diagnostic se fait comme sur du matériel : ping, baux DHCP, traductions NAT, ACL.",
              font("regular", 16), (*FAINT, int(255 * p4)))
    draw_brand(frame)
    return frame.convert("RGB")


# --- Scène 7 : local ------------------------------------------------------
def scene_local(t, dur):
    frame = ASSETS["bg_classic"].copy()
    d = ImageDraw.Draw(frame, "RGBA")

    p = fade(t, 0.0, 0.7)
    draw_text(d, 104, 132, "TOUJOURS DISPONIBLE", font("bold", 14), (*GREEN, int(255 * p)), tracking=4)
    draw_text(d, 104, 170 - 16 * (1 - p), "En local.", font("bold", 60), (*INK, int(255 * p)))
    draw_text(d, 104, 236 - 16 * (1 - p), "Sur votre", font("bold", 60), (*INK, int(255 * p)))
    draw_text(d, 104, 302 - 16 * (1 - p), "machine.", font("bold", 60), (*GREEN, int(255 * p)))

    p = fade(t, 0.45, 0.7)
    draw_paragraph(d, 106, 404 + 12 * (1 - p),
                   "Pas de compte, pas de serveur : l'application et votre progression restent chez vous.",
                   font("regular", 20), (*MUTED, int(255 * p)), 520, 30)

    items = [
        ("monitor", "Version Electron pour Windows"),
        ("globe", "Ou directement dans le navigateur"),
        ("shield", "Progression sauvegardée localement"),
    ]
    for i, (icon, label) in enumerate(items):
        a = fade(t, 0.8 + i * 0.15, 0.6)
        yy = 516 + i * 58 + 10 * (1 - a)
        d.rounded_rectangle((106, yy, 138, yy + 32), radius=8,
                            fill=(60, 203, 142, int(24 * a)),
                            outline=(60, 203, 142, int(70 * a)), width=1)
        draw_icon(d, icon, 112, yy + 7, 20, (*GREEN, int(255 * a)))
        draw_text(d, 154, yy + 2, label, font("regular", 20), (*INK, int(235 * a)))

    draw_panel(frame, ASSETS["classic"], (746, 190, 1074, 604), zoom=1.0 + 0.03 * ease_out(t / dur),
               focus=(0.5, 0.42), radius=20, alpha=int(255 * fade(t, 0.25, 0.8)))

    p2 = fade(t, 1.0, 0.7)
    x = 104
    for label, icon in [("Windows", "monitor"), ("Web", "globe"), ("Hors ligne", "shield")]:
        a = fade(t, 1.0 + (x - 104) / 600, 0.5)
        w = draw_chip(d, x, 790 + 10 * (1 - a), label, icon, font("semibold", 16), accent=GREEN)
        x += w + 12

    draw_text(d, 104, 872, "NETLAB V2.0 · SAUVEGARDE LOCALE · AUCUNE DONNÉE ENVOYÉE",
              font("mono", 12), (*FAINT, int(150 * p2)), tracking=1.2)
    draw_brand(frame)
    return frame.convert("RGB")


# --- Scène 8 : fin --------------------------------------------------------
def scene_outro(t, dur):
    frame = ASSETS["bg"].copy()
    draw_network_frame(frame, t, cx=960, cy=470, spread=520, count=34, alpha=120)
    d = ImageDraw.Draw(frame, "RGBA")

    p = fade(t, 0.1, 0.7)
    logo_size = 92
    draw_logo(d, 960 - logo_size / 2, 168 - 12 * (1 - p), logo_size)
    draw_text(d, W / 2, 282, "NETLAB ACADEMY", font("bold", 40), (*INK, int(255 * fade(t, 0.25, 0.7))),
              tracking=6, anchor="ma")
    p = fade(t, 0.45, 0.7)
    draw_text(d, W / 2, 352 + 12 * (1 - p), "Prêt à construire le réseau ?",
              font("bold", 52), (*INK, int(255 * p)), anchor="ma")
    p = fade(t, 0.7, 0.7)
    draw_text(d, W / 2, 428 + 10 * (1 - p), "Simulateur d'ateliers réseau · CCNA 200-301",
              font("regular", 24), (*MUTED, int(255 * p)), anchor="ma")

    p = fade(t, 1.0, 0.7)
    labels = [("11 laboratoires", "shield"), ("Console IOS", "terminal"),
              ("Missions guidées", "check"), ("100 % local", "globe")]
    f = font("semibold", 17)
    total = sum(f.getlength(l) + 58 for l, _ in labels) + 12 * (len(labels) - 1)
    x = (W - total) / 2
    for label, icon in labels:
        w = draw_chip(d, x, 520, label, icon, f)
        x += w + 12

    p = fade(t, 1.4, 0.7)
    draw_text(d, W / 2, 640, "CONSTRUIRE · CONFIGURER · MAÎTRISER",
              font("mono", 13), (*ACCENT_SOFT, int(180 * p)), tracking=3.4, anchor="ma")
    draw_text(d, W / 2, 1002, "Netlab Academy · application locale", font("regular", 13),
              (*FAINT, int(120 * fade(t, 1.6, 0.8))), anchor="ma")
    return frame.convert("RGB")


# ---------------------------------------------------------------------------
# Audio
# ---------------------------------------------------------------------------
def read_wav(path: Path):
    with wave.open(str(path)) as w:
        sr = w.getframerate()
        data = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        if w.getnchannels() == 2:
            data = data.reshape(-1, 2).mean(axis=1)
    return data, sr


def resample(data, src_sr, dst_sr):
    n = int(len(data) * dst_sr / src_sr)
    x_old = np.linspace(0, 1, len(data), endpoint=False)
    x_new = np.linspace(0, 1, n, endpoint=False)
    return np.interp(x_new, x_old, data).astype(np.float32)


def build_music(duration):
    n = int(duration * SR)
    t = np.arange(n) / SR
    hop = 6.8
    seg_len = 8.0
    chords = [
        [110.0, 164.81, 220.0, 261.63],   # Am
        [87.31, 130.81, 174.61, 220.0],   # F
        [130.81, 196.0, 261.63, 329.63],  # C
        [98.0, 146.83, 196.0, 246.94],    # G
    ]
    pad = np.zeros(n, dtype=np.float64)
    idx = 0
    start = 0.0
    while start < duration:
        chord = chords[idx % len(chords)]
        seg_n = int(min(seg_len, duration - start) * SR)
        if seg_n <= 0:
            break
        st = np.arange(seg_n) / SR
        env = np.ones(seg_n)
        attack = min(int(1.4 * SR), seg_n // 2)
        release = min(int(1.6 * SR), seg_n - attack)
        if attack > 1:
            env[:attack] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, attack))
        if release > 1:
            env[-release:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, release))
        voice = np.zeros(seg_n, dtype=np.float64)
        for k, freq in enumerate(chord):
            detune = 0.12 * (k + 1)
            lfo = 1.0 + 0.18 * np.sin(2 * np.pi * 0.07 * st + k)
            voice += np.sin(2 * np.pi * freq * st + 0.3 * k)
            voice += 0.45 * np.sin(2 * np.pi * (freq + detune) * st)
            voice += 0.18 * np.sin(2 * np.pi * freq * 2 * st) * lfo
        voice *= env / (len(chord) * 1.7)
        i0 = int(start * SR)
        i1 = min(n, i0 + seg_n)
        pad[i0:i1] += voice[: i1 - i0]
        idx += 1
        start += hop

    # Arpège lent et feutré
    arp = np.zeros(n, dtype=np.float64)
    rng = np.random.default_rng(5)
    step = 1.6
    pos = 1.6
    k = 0
    notes = [220.0, 261.63, 329.63, 392.0, 440.0, 523.25]
    while pos < duration - 1:
        freq = notes[(k * 3) % len(notes)]
        length = min(2.6, duration - pos)
        seg_n = int(length * SR)
        st = np.arange(seg_n) / SR
        env = np.exp(-st * 2.4)
        attack_n = min(seg_n, int(0.04 * SR))
        env[:attack_n] *= np.linspace(0, 1, attack_n)
        tone = np.sin(2 * np.pi * freq * st) + 0.3 * np.sin(2 * np.pi * freq * 2.01 * st)
        tone *= env * 0.035
        i0 = int(pos * SR)
        i1 = min(n, i0 + seg_n)
        arp[i0:i1] += tone[: i1 - i0]
        pos += step
        k += 1

    # Souffle continu très léger
    rng2 = np.random.default_rng(11)
    air = rng2.normal(0, 1, n)
    kernel = np.ones(600) / 600
    air = np.convolve(air, kernel, mode="same")
    air *= 0.012 * (0.6 + 0.4 * np.sin(2 * np.pi * 0.05 * t))

    music = pad * 0.55 + arp + air
    # Fondu d'entrée / sortie
    fade_n = int(3.0 * SR)
    music[:fade_n] *= np.linspace(0, 1, fade_n)
    music[-fade_n:] *= np.linspace(1, 0, fade_n)
    return music.astype(np.float32)


def build_audio(total, voice_starts, voice_files):
    n = int(round(total * SR))
    voice = np.zeros(n, dtype=np.float32)
    active = np.zeros(n, dtype=np.float32)
    for start, name in zip(voice_starts, voice_files):
        data, sr = read_wav(AUDIO / name)
        data = resample(data, sr, SR)
        data = data * (0.92 / max(1e-6, np.max(np.abs(data))))
        ramp = int(0.012 * SR)
        if len(data) > 2 * ramp:
            data[:ramp] *= np.linspace(0, 1, ramp)
            data[-ramp:] *= np.linspace(1, 0, ramp)
        i0 = int(start * SR)
        i1 = min(n, i0 + len(data))
        voice[i0:i1] += data[: i1 - i0]
        active[i0:i1] = 1.0

    # Enveloppe de ducking lissée (moyenne glissante)
    win = int(0.35 * SR)
    kernel = np.ones(win, dtype=np.float32) / win
    duck = np.convolve(active, kernel, mode="same")
    duck = 1.0 - 0.32 * np.clip(duck, 0, 1)

    music = build_music(total)
    music = music[:n] * duck
    music *= 0.30  # niveau global de la musique

    # Whoosh discret aux changements de scène
    rng = np.random.default_rng(3)
    whoosh = np.zeros(n, dtype=np.float32)
    for start in voice_starts[1:]:
        length = int(1.1 * SR)
        i0 = max(0, int((start - 0.55) * SR))
        i1 = min(n, i0 + length)
        if i1 <= i0:
            continue
        seg_n = i1 - i0
        st = np.arange(seg_n) / SR
        env = np.sin(np.clip(st / 1.1, 0, 1) * np.pi) ** 2
        noise = rng.normal(0, 1, seg_n)
        smooth = np.convolve(noise, np.ones(120) / 120, mode="same")
        noise = (noise - smooth) * env * 0.011
        whoosh[i0:i1] += noise.astype(np.float32)

    mix = voice + music + whoosh
    mix = np.tanh(mix * 1.05) * 0.96
    peak = float(np.max(np.abs(mix)))
    if peak > 0:
        mix *= 0.97 / peak

    # Léger élargissement stéréo par retard opposé
    delay = int(0.009 * SR)
    left = mix.copy()
    right = np.empty_like(mix)
    right[delay:] = mix[:-delay]
    right[:delay] = mix[:delay]
    stereo = np.stack([left * 0.99, right * 0.99], axis=1)
    pcm = (np.clip(stereo, -1, 1) * 32767).astype(np.int16)

    out_path = AUDIO / "mix.wav"
    with wave.open(str(out_path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    return out_path


# ---------------------------------------------------------------------------
# Rendu
# ---------------------------------------------------------------------------
def render_still(scene_fn, t, dur):
    return scene_fn(t, dur)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--stills", action="store_true")
    parser.add_argument("--video", action="store_true")
    args = parser.parse_args()

    for path in [AUDIO / name for name in VOICE_FILES]:
        if not path.exists():
            print(f"Narration manquante : {path}", file=sys.stderr)
            return 1

    load_assets()
    durations, starts, total = compute_timeline()
    voice_starts = [s + LEAD for s in starts]
    print(f"Durée totale : {total:.1f} s · {len(durations)} scènes")
    for i, (s, d) in enumerate(zip(starts, durations)):
        print(f"  scène {i + 1}: {s:6.2f} → {s + d:6.2f}  ({d:.2f} s)")

    scenes = [scene_intro, scene_room, scene_terminal, scene_labs,
              scene_missions, scene_services, scene_local, scene_outro]

    if args.stills:
        STILLS.mkdir(exist_ok=True)
        picks = []
        for i, (start, dur) in enumerate(zip(starts, durations)):
            picks.append((i, dur * 0.62))
        for i, local_t in picks:
            frame = scenes[i](local_t, durations[i])
            frame.save(STILLS / f"scene-{i + 1:02d}.png")
            print("still", i + 1)
        return 0

    if not args.video:
        parser.print_help()
        return 0

    total_frames = int(round(total * FPS))
    total = total_frames / FPS
    audio_path = build_audio(total, voice_starts, VOICE_FILES)
    print("Audio mixé :", audio_path)

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg, "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-i", str(audio_path),
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k",
        "-shortest", "-movflags", "+faststart",
        str(OUTPUT),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    transition = 0.65
    cache_next = {}
    try:
        for f in range(total_frames):
            t = f / FPS
            idx = max(0, bisect_right(starts, t + 1e-9) - 1)
            idx = min(idx, len(scenes) - 1)
            local = t - starts[idx]
            frame = scenes[idx](local, durations[idx])

            # Transition en fondu avec l'image d'ouverture de la scène suivante
            end = starts[idx] + durations[idx]
            if idx + 1 < len(scenes) and end - t < transition:
                if idx + 1 not in cache_next:
                    cache_next[idx + 1] = scenes[idx + 1](0.0, durations[idx + 1])
                p = smoothstep((transition - (end - t)) / transition)
                frame = Image.blend(frame, cache_next[idx + 1], p)

            draw_progress(frame, t, total, starts, durations)

            if f < int(0.7 * FPS):
                k = f / (0.7 * FPS)
                black = Image.new("RGB", (W, H), (0, 0, 0))
                frame = Image.blend(black, frame, smoothstep(k))
            remaining = total - t
            if remaining < 1.2:
                black = Image.new("RGB", (W, H), (0, 0, 0))
                frame = Image.blend(frame, black, smoothstep(1 - remaining / 1.2))

            proc.stdin.write(frame.tobytes())
            if f % 120 == 0:
                print(f"  frame {f}/{total_frames} ({100 * f / total_frames:5.1f} %)")
    finally:
        try:
            proc.stdin.close()
        except Exception:
            pass
        proc.wait()

    if proc.returncode != 0:
        print("Échec de l'encodage ffmpeg", file=sys.stderr)
        return 1
    print("Vidéo générée :", OUTPUT)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
