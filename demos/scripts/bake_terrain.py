"""Bake Serian's elevation for the Terminal's 3D map.

Input: argv[1], a folder of AWS Terrain Tiles (terrarium, z11, 11-x-y.png)
covering the view of geo.ts. Outputs:
  images/serian-height.bin - 500 x 419 metres above sea, uint16, row deltas, zlib
  images/serian-relief.jpg - light: soft sun from the north-west, sky and cast shadow
Elevation: AWS Terrain Tiles (SRTM and others, open data).
"""
import math, os, sys, zlib
import numpy as np
from PIL import Image

SRC = sys.argv[1]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
LON0, LON1, LAT0, LAT1 = 110.36, 111.04, 0.83, 1.40
N = 2 ** 11
def tile(lon, lat): return (lon + 180) / 360 * N, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * N
(ax, ay), (bx, by) = tile(LON0, LAT1), tile(LON1, LAT0)
X, Y = range(int(ax), int(bx) + 1), range(int(ay), int(by) + 1)
big = np.zeros((len(Y) * 256, len(X) * 256), np.float32)
for i, x in enumerate(X):
    for j, y in enumerate(Y):
        a = np.asarray(Image.open(os.path.join(SRC, f'11-{x}-{y}.png')).convert('RGB')).astype(np.float32)
        big[j * 256:(j + 1) * 256, i * 256:(i + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
crop = ((ax - X[0]) * 256, (ay - Y[0]) * 256, (bx - X[0]) * 256, (by - Y[0]) * 256)
big = np.clip(big, 0, None)

def grid(w, h, blur):
    a = np.asarray(Image.fromarray(big).resize((w, h), Image.BICUBIC, box=crop)).astype(np.float64)
    r = int(blur * 3) + 1
    k = np.exp(-np.arange(-r, r + 1) ** 2 / (2 * blur * blur)); k /= k.sum()
    p = np.pad(a, r, mode='edge')
    p = sum(k[i] * p[:, i:p.shape[1] - 2 * r + i] for i in range(2 * r + 1))
    return sum(k[i] * p[i:p.shape[0] - 2 * r + i] for i in range(2 * r + 1))

hgt = np.clip(np.round(grid(500, 419, 0.8)), 0, 65535).astype(np.uint16)
# Differences along each row pack far smaller; the page adds them back up
delta = np.diff(hgt.astype(np.int32), axis=1, prepend=0).astype(np.uint16)
open(os.path.join(ROOT, 'images', 'serian-height.bin'), 'wb').write(zlib.compress(delta.astype('<u2').tobytes(), 9))

W, H = 2000, 1676
e = grid(W, H, 1.6)
cell = 40075016 * math.cos(math.radians(1.1)) / N / 256 * (crop[2] - crop[0]) / W
Z = 3.2  # vertical exaggeration, as on screen
gy, gx = np.gradient(e * Z, cell)
n = np.dstack([-gx, -gy, np.ones_like(gx)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
az, alt = math.radians(315), math.radians(38)
sun = np.clip(n @ np.array([math.sin(az) * math.cos(alt), -math.cos(az) * math.cos(alt), math.sin(alt)]), 0, 1)

# The steepest obstacle met when walking away in one direction
def horizon(a, steps, stride):
    dx, dy, m = math.sin(a), -math.cos(a), np.zeros_like(e)
    for s in range(1, steps):
        ox, oy = round(dx * s * stride), round(dy * s * stride)
        yy = np.clip(np.arange(H) + oy, 0, H - 1); xx = np.clip(np.arange(W) + ox, 0, W - 1)
        m = np.maximum(m, (e[yy][:, xx] - e) * Z / (math.hypot(ox, oy) * cell))
    return m
shadow = 1 - np.clip((np.arctan(horizon(az, 40, 2)) - alt + 0.10) / 0.20, 0, 1)
sky = np.mean([np.cos(np.arctan(horizon(math.radians(a), 16, 4))) ** 2 for a in range(0, 360, 45)], axis=0)
light = 0.62 * sun * (0.35 + 0.65 * shadow) + 0.38 * sky * (0.6 + 0.4 * n[..., 2])
flat = 0.62 * math.sin(alt) + 0.38
Image.fromarray(np.clip(light / flat * 128, 0, 255).astype(np.uint8)).save(
    os.path.join(ROOT, 'images', 'serian-relief.jpg'), quality=82, optimize=True, progressive=True)
print('max', hgt.max(), 'm; metres per relief pixel', round(cell, 1))
