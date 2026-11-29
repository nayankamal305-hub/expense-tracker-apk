#!/usr/bin/env python3
"""Generate placeholder launcher icons and splash images (pure stdlib).

The repo does not store binary PNGs; the CI workflow runs this before the
Gradle build so the Android resources the manifest/theme references exist:
  - @mipmap/ic_launcher and @mipmap/ic_launcher_round
  - @mipmap/ic_launcher_foreground (adaptive icon foreground)
  - @drawable/splash (launch theme background)
All images are solid colours matching the app theme (black + lime).
"""
import os
import struct
import zlib

ROOT = os.path.join(os.path.dirname(__file__), "..", "android", "app", "src", "main", "res")

BLACK = (11, 11, 11)      # #0b0b0b - app background
LIME = (191, 255, 0)      # #bfff00 - app accent


def write_png(path, w, h, rgb):
    def chunk(typ, data):
        c = struct.pack(">I", len(data)) + typ + data
        return c + struct.pack(">I", zlib.crc32(typ + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)  # 8-bit RGB
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    data = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)


def main():
    splash = [
        ("drawable/splash.png", 480, 320),
        ("drawable-land-hdpi/splash.png", 800, 480),
        ("drawable-land-mdpi/splash.png", 480, 320),
        ("drawable-land-xhdpi/splash.png", 1280, 720),
        ("drawable-land-xxhdpi/splash.png", 1600, 960),
        ("drawable-land-xxxhdpi/splash.png", 1920, 1280),
        ("drawable-port-hdpi/splash.png", 480, 800),
        ("drawable-port-mdpi/splash.png", 320, 480),
        ("drawable-port-xhdpi/splash.png", 720, 1280),
        ("drawable-port-xxhdpi/splash.png", 960, 1600),
        ("drawable-port-xxxhdpi/splash.png", 1280, 1920),
    ]
    launcher = {"hdpi": 72, "mdpi": 48, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    foreground = {"hdpi": 162, "mdpi": 108, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}

    for rel, w, h in splash:
        write_png(os.path.join(ROOT, rel), w, h, BLACK)
    for d, s in launcher.items():
        write_png(os.path.join(ROOT, f"mipmap-{d}", "ic_launcher.png"), s, s, LIME)
        write_png(os.path.join(ROOT, f"mipmap-{d}", "ic_launcher_round.png"), s, s, LIME)
    for d, s in foreground.items():
        write_png(os.path.join(ROOT, f"mipmap-{d}", "ic_launcher_foreground.png"), s, s, LIME)
    print("placeholder icons/splash generated")


if __name__ == "__main__":
    main()
