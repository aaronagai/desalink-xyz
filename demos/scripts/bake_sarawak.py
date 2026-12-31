"""Bake the Terminal dashboard's map of Sarawak's 82 state constituencies (DUN).

Input: argv[1], a checkout of the SarawakSeats project, for
  site/data/dun82-boundaries-detail.json  borders: MECo (Thevananthan & Chacko), CC0
  site/data/sarawak.pmtiles               rivers and roads: Protomaps cut of OpenStreetMap
  .cache/kampung/osm-sarawak.json         named places: OpenStreetMap
  .cache/dem/lv{9,11}.npy                 heights: AWS Terrain Tiles (SRTM)
Seat and parliament names come from the MECo layer in .cache/kampung.
Nothing else in that project (rolls, voters, results) is read.

Outputs:
  demos/src/terminal/geo.ts          state outline, seats, villages, main rivers and roads
  images/sarawak-height.bin          640-wide metres above sea, uint16, row deltas, zlib
  images/sarawak-relief.jpg          light on the ground; water painted dark
  images/terminal-terrain-mono.jpg   the same, dark, for the flat map
  images/seats/N.23.{json,bin,jpg}   close-up of each seat, fetched when it is opened

Village statuses, household counts and road distances are illustrative.
Map data (c) OpenStreetMap contributors, ODbL.
"""
import gzip, json, math, os, re, struct, sys, zlib
from multiprocessing import Pool
import numpy as np
from PIL import Image, ImageDraw
from shapely import STRtree
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import linemerge, unary_union

SRC = sys.argv[1]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
IMG = os.path.join(ROOT, 'images')
LON0, LON1, LAT0, LAT1 = 109.5, 115.72, 0.8, 5.05
W = 1000
my = lambda lat: math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))
MY0, MY1 = my(LAT1), my(LAT0)
H = round(W * (MY0 - MY1) / math.radians(LON1 - LON0))
UNIT = 40075016 * (LON1 - LON0) / 360 / W * math.cos(math.radians(2.7))   # metres per map unit
def proj(lon, lat): return (lon - LON0) / (LON1 - LON0) * W, (MY0 - my(lat)) / (MY0 - MY1) * H
def world(x, y):   # view -> web mercator 0..1
    n = lambda lon: (lon + 180) / 360
    top = (1 - MY0 / math.pi) / 2; bot = (1 - MY1 / math.pi) / 2
    return n(LON0) + x / W * (n(LON1) - n(LON0)), top + y / H * (bot - top)
def unworld(u, v):
    (a, b), (c, d) = world(0, 0), world(W, H)
    return (u - a) / (c - a) * W, (v - b) / (d - b) * H

# ---------- seats ----------
topo = json.load(open(f'{SRC}/site/data/dun82-boundaries-detail.json'))
(sx, sy), (tx, ty) = topo['transform']['scale'], topo['transform']['translate']
arcs = []
for a in topo['arcs']:
    x = y = 0; o = []
    for dx, dy in a:
        x += dx; y += dy; o.append(proj(x * sx + tx, y * sy + ty))
    arcs.append(o)
def shapes(tol):
    """Every seat at one level of detail. Shared borders are simplified once, so neighbours never part."""
    thin = [list(LineString(a).simplify(tol).coords) if len(a) > 2 else a for a in arcs]
    def ring(r):
        o = []
        for i in r:
            a = thin[i] if i >= 0 else thin[~i][::-1]
            o += a[1:] if o else a
        return o
    out = {}
    for g in topo['objects']['dun']['geometries']:
        ps = [g['arcs']] if g['type'] == 'Polygon' else g['arcs']
        polys = [Polygon(ring(p[0])).buffer(0) for p in ps if len(ring(p[0])) > 3]
        parts = [q for p in polys for q in getattr(p, 'geoms', [p]) if q.area > 0]
        big = max(q.area for q in parts)
        out[g['properties']['code_dun']] = MultiPolygon([q for q in parts if q.area > big * 0.002 and (q.area > 0.12 or q.area == big)])
    return out
names = {}
for f in json.load(open(f'{SRC}/.cache/kampung/sarawak_2015_dun.geojson'))['features']:
    p = f['properties']; names[p['code_dun']] = (p['dun'].split(' ', 1)[1], p['parlimen'])
full, coarse = shapes(0.0), shapes(0.3)
codes = sorted(full)

# ---------- vector tiles ----------
pm = open(f'{SRC}/site/data/sarawak.pmtiles', 'rb').read()
hd = struct.unpack('<11Q', pm[8:96])
def directory(b):
    b = gzip.decompress(b); i = 0
    def v():
        nonlocal i
        r = s = 0
        while True:
            c = b[i]; i += 1; r |= (c & 127) << s; s += 7
            if c < 128: return r
    n = v(); ids = []; last = 0
    for _ in range(n): last += v(); ids.append(last)
    run = [v() for _ in range(n)]; ln = [v() for _ in range(n)]; off = []
    for k in range(n):
        o = v(); off.append(off[-1] + ln[k - 1] if o == 0 and k else o - 1)
    return list(zip(ids, run, ln, off))
index = {}
def load(entries):
    for i, run, ln, off in entries:
        if run == 0: load(directory(pm[hd[4] + off:hd[4] + off + ln]))
        else:
            for k in range(run): index[i + k] = (off, ln)
load(directory(pm[hd[0]:hd[0] + hd[1]]))
def tile_id(z, x, y):
    acc = sum(4 ** i for i in range(z)); d = 0; s = 2 ** (z - 1) if z else 0
    while s > 0:
        rx, ry = int((x & s) > 0), int((y & s) > 0)
        d += s * s * ((3 * rx) ^ ry)
        if ry == 0:
            if rx == 1: x, y = s - 1 - x, s - 1 - y
            x, y = y, x
        s //= 2
    return acc + d
def fields(b):
    i, n = 0, len(b)
    def v():
        nonlocal i
        r = s = 0
        while True:
            c = b[i]; i += 1; r |= (c & 127) << s; s += 7
            if c < 128: return r
    while i < n:
        k = v(); t = k & 7
        if t == 0: yield k >> 3, v()
        elif t == 2: l = v(); yield k >> 3, b[i:i + l]; i += l
        elif t == 5: yield k >> 3, b[i:i + 4]; i += 4
        else: yield k >> 3, b[i:i + 8]; i += 8
def packed(b):
    r = s = 0; o = []
    for c in b:
        r |= (c & 127) << s; s += 7
        if c < 128: o.append(r); r = s = 0
    return o
def features(z, bounds, want):
    """(layer, tags, kind, parts) of a zoom level's tiles over a box of the view"""
    n = 2 ** z; (u0, v0), (u1, v1) = world(*bounds[:2]), world(*bounds[2:])
    for X in range(int(u0 * n), int(u1 * n) + 1):
        for Y in range(int(v0 * n), int(v1 * n) + 1):
            e = index.get(tile_id(z, X, Y))
            if not e: continue
            for f, layer in fields(gzip.decompress(pm[hd[6] + e[0]:hd[6] + e[0] + e[1]])):
                if f != 3: continue
                parts = list(fields(layer)); name = next(v for k, v in parts if k == 1).decode()
                if name not in want: continue
                keys = [v.decode() for k, v in parts if k == 3]
                vals = [next((x.decode() if q == 1 else x for q, x in fields(v)), None) for k, v in parts if k == 4]
                ext = next((v for k, v in parts if k == 5), 4096)
                for k, feat in parts:
                    if k != 2: continue
                    d = dict(fields(feat)); t = packed(d.get(2, b''))
                    tags = {keys[t[i]]: vals[t[i + 1]] for i in range(0, len(t), 2)}
                    g = packed(d.get(4, b'')); i = x = y = 0; lines = []
                    while i < len(g):
                        c = g[i]; i += 1
                        for _ in range(c >> 3):
                            if c & 7 == 7: lines[-1].append(lines[-1][0]); continue
                            x += (g[i] >> 1) ^ -(g[i] & 1); y += (g[i + 1] >> 1) ^ -(g[i + 1] & 1); i += 2
                            p = unworld((X + x / ext) / n, (Y + y / ext) / n)
                            if c & 7 == 1: lines.append([p])
                            else: lines[-1].append(p)
                    yield name, tags, d.get(3), lines

def network(z, bounds, clip, tol, roads):
    """Water polygons, river lines and roads inside a shape"""
    water, rivers, major, minor = [], [], [], []
    for layer, tags, kind, lines in features(z, bounds, ('water', 'roads')):
        if layer == 'water' and kind == 3:
            if tags.get('kind') not in ('ocean',): water.append(lines)
        elif layer == 'water' and kind == 2:
            if tags.get('kind') == 'river': rivers += lines
        elif layer == 'roads' and kind == 2:
            k = tags.get('kind')
            if k == 'highway' or (k == 'major_road' and tags.get('kind_detail') in ('trunk', 'primary')): major += lines
            elif k == 'major_road' and roads: minor += lines
    def tidy(ls):
        ls = [LineString(l) for l in ls if len(l) > 1]
        if not ls: return []
        g = unary_union(ls).intersection(clip)
        g = [q for q in getattr(g, 'geoms', [g]) if q.geom_type == 'LineString']
        if not g: return []
        g = linemerge(g) if len(g) > 1 else g[0]
        return [q.simplify(tol) for q in getattr(g, 'geoms', [g]) if q.length > tol * 14]
    return water, tidy(rivers), tidy(major), tidy(minor)

# ---------- ground ----------
rng0 = lambda z: (int((109.3 + 180) / 360 * 2 ** z), int((1 - my(5.2) / math.pi) / 2 * 2 ** z))
OX, OY = (v * 2 for v in rng0(11))   # the mosaics start at this zoom-12 tile
def heights(z, b, w, h, blur):
    a = np.load(f'{SRC}/.cache/dem/lv{z}.npy', mmap_mode='r'); n = 2 ** z * 256
    (u0, v0), (u1, v1) = world(*b[:2]), world(*b[2:]); o = 2 ** (12 - z)
    x0, y0, x1, y1 = u0 * n - OX * 256 / o, v0 * n - OY * 256 / o, u1 * n - OX * 256 / o, v1 * n - OY * 256 / o
    ix, iy = max(0, int(x0) - 3), max(0, int(y0) - 3)
    c = np.clip(np.nan_to_num(np.array(a[iy:int(y1) + 4, ix:int(x1) + 4], np.float32)), 0, None)
    e = np.asarray(Image.fromarray(c).resize((w, h), Image.BICUBIC, box=(x0 - ix, y0 - iy, min(c.shape[1], x1 - ix), min(c.shape[0], y1 - iy)))).astype(np.float64)
    r = int(blur * 3) + 1; k = np.exp(-np.arange(-r, r + 1) ** 2 / (2 * blur * blur)); k /= k.sum()
    p = np.pad(e, r, mode='edge')
    p = sum(k[i] * p[:, i:p.shape[1] - 2 * r + i] for i in range(2 * r + 1))
    return np.clip(sum(k[i] * p[i:p.shape[0] - 2 * r + i] for i in range(2 * r + 1)), 0, None)
def save_heights(e, f):
    d = np.diff(np.round(e).astype(np.int32), axis=1, prepend=0).astype(np.uint16)
    open(f, 'wb').write(zlib.compress(d.astype('<u2').tobytes(), 9))
def light(e, cell, Z):
    """Sun from the north-west with cast shadows, and open sky: 128 is flat ground"""
    h, w = e.shape
    gy, gx = np.gradient(e * Z, cell)
    n = np.dstack([-gx, -gy, np.ones_like(gx)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    az, alt = math.radians(315), math.radians(38)
    sun = np.clip(n @ np.array([math.sin(az) * math.cos(alt), -math.cos(az) * math.cos(alt), math.sin(alt)]), 0, 1)
    def horizon(a, steps, stride):
        dx, dy, m = math.sin(a), -math.cos(a), np.zeros_like(e)
        for s in range(1, steps):
            ox, oy = round(dx * s * stride), round(dy * s * stride)
            q = e[np.clip(np.arange(h) + oy, 0, h - 1)][:, np.clip(np.arange(w) + ox, 0, w - 1)]
            m = np.maximum(m, (q - e) * Z / (math.hypot(ox, oy) * cell))
        return m
    shadow = 1 - np.clip((np.arctan(horizon(az, 30, 2)) - alt + 0.10) / 0.20, 0, 1)
    sky = np.mean([np.cos(np.arctan(horizon(math.radians(a), 12, 4))) ** 2 for a in range(0, 360, 45)], axis=0)
    lit = 0.62 * sun * (0.35 + 0.65 * shadow) + 0.38 * sky * (0.6 + 0.4 * n[..., 2])
    return np.clip(lit / (0.62 * math.sin(alt) + 0.38) * 128, 34, 255)
def paint_water(rel, water, b):
    h, w = rel.shape
    m = Image.new('L', (w * 2, h * 2), 0); d = ImageDraw.Draw(m)
    at = lambda p: ((p[0] - b[0]) / (b[2] - b[0]) * w * 2, (p[1] - b[1]) / (b[3] - b[1]) * h * 2)
    for rings in water:
        for r in rings:
            if len(r) < 4: continue
            area = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(r, r[1:]))
            d.polygon([at(p) for p in r], fill=255 if area > 0 else 0)   # tiles wind outer rings positively, holes negatively
    m = np.asarray(m.resize((w, h), Image.LANCZOS)).astype(np.float64) / 255
    return rel * (1 - m) + 12 * m

num = lambda v, k: f'{v:.{k}f}'.rstrip('0').rstrip('.')
def d_of(line, k, close=False):
    c = list(line.coords)
    return 'M' + 'L'.join(f'{num(x, k)} {num(y, k)}' for x, y in (c[:-1] if close else c)) + ('Z' if close else '')
def d_poly(m, k): return ''.join(d_of(p.exterior, k, True) for p in sorted(m.geoms, key=lambda q: -q.area))

def seat(code):
    g = full[code]; x0, y0, x1, y1 = g.bounds; size = max(x1 - x0, y1 - y0); m = size * 0.02
    b = (x0 - m, y0 - m, x1 + m, y1 + m); bw, bh = b[2] - b[0], b[3] - b[1]; k = max(bw, bh)
    px = 1280 / k; w, h = round(bw * px), round(bh * px)
    gw, gh = max(24, round(bw / k * 224)), max(24, round(bh / k * 224))
    cell = UNIT * bw / w
    z = min(13, max(9, round(math.log2(360 / (LON1 - LON0) * W / k * 1.6)) + 1))
    tol = k / 1100
    water, rivers, major, minor = network(z, b, g, tol, True)
    # The survey behind the heights is 76 m a pixel: smooth what is drawn finer than that
    rel = light(heights(11, b, w, h, max(1.3, 95 / cell)), cell, 3.4 * max(1, cell / 45) ** 0.4)
    Image.fromarray(paint_water(rel, water, b).astype(np.uint8)).save(f'{IMG}/seats/{code}.jpg', quality=76, optimize=True, progressive=True)
    save_heights(heights(11, b, gw, gh, max(0.8, 110 / (UNIT * bw / gw))), f'{IMG}/seats/{code}.bin')
    dp = max(2, 4 - int(math.log10(k)))
    json.dump({'box': [round(v, 4) for v in b], 'w': gw, 'h': gh, 'path': d_poly(MultiPolygon([q for q in (p.simplify(tol) for p in g.geoms) if q.geom_type == 'Polygon']), dp),
               'rivers': [d_of(l, dp) for l in rivers], 'major': [d_of(l, dp) for l in major], 'minor': [d_of(l, dp) for l in minor]},
              open(f'{IMG}/seats/{code}.json', 'w'), separators=(',', ':'))
    return code, w, h, z, len(water), len(rivers), len(major), len(minor)

if __name__ == '__main__':
    os.makedirs(f'{IMG}/seats', exist_ok=True)
    # Villages: named rural places, and the kampung and longhouses inside towns
    tree = STRtree([full[c] for c in codes]); villages, seen = [], []
    crc = lambda s: zlib.crc32(s.encode())
    KG = re.compile(r'^(kampung|kpg\.?|kg\.?|rumah|rh\.?|long|nanga)\s', re.I)
    for e in json.load(open(f'{SRC}/.cache/kampung/osm-sarawak.json'))['elements']:
        t = e.get('tags', {}); n = (t.get('name:ms') or t.get('name') or '').strip()
        p = t.get('place')
        if e['type'] != 'node' or not n or not (p in ('village', 'hamlet', 'isolated_dwelling') or (p in ('neighbourhood', 'suburb', 'quarter', 'locality') and KG.match(n))): continue
        if not re.search('[A-Za-z]', n) or n.lower() in ('village', 'kampung', 'longhouse', 'rumah panjang'): continue
        n = re.sub(r'^(kpg|kg)\.?\s+', 'Kampung ', n, flags=re.I); n = re.sub(r'^rh\.?\s+', 'Rumah ', n, flags=re.I).replace("'", '’')
        x, y = proj(e['lon'], e['lat']); pt = Point(x, y)
        c = next((codes[i] for i in tree.query(pt, 'intersects')), None)
        if not c or any(s[0] == n.lower() and math.hypot(s[1] - x, s[2] - y) < 3 for s in seen): continue
        seen.append((n.lower(), x, y)); k = crc(n); off = k % 100 < 17
        villages.append([n, round(x, 3), round(y, 3), codes.index(c), 28 + k % 130, 0 if off else 150 + (k >> 8) % 90, round(0.3 + ((k >> 4) % 40) / 10, 1)])
    state = unary_union([coarse[c].buffer(0.02) for c in codes])
    state = MultiPolygon([Polygon(p.exterior).simplify(0.12) for p in getattr(state, 'geoms', [state]) if p.area > 0.4])
    view = (0, 0, W, H)
    water, rivers, major, _ = network(8, view, state, 0.25, False)
    e = heights(9, view, 2400, round(H * 2.4), 1.0)
    rel = paint_water(light(e, UNIT / 2.4, 7), water, view)
    Image.fromarray(rel.astype(np.uint8)).save(f'{IMG}/sarawak-relief.jpg', quality=80, optimize=True, progressive=True)
    Image.fromarray(np.clip(rel * 0.42, 0, 255).astype(np.uint8)).resize((1600, round(H * 1.6)), Image.LANCZOS).save(f'{IMG}/terminal-terrain-mono.jpg', quality=74, optimize=True, progressive=True)
    save_heights(heights(9, view, 640, round(H * .64), 0.9), f'{IMG}/sarawak-height.bin')
    seats = []
    for c in codes:
        q = max(full[c].geoms, key=lambda p: p.area); r = q.representative_point() if not q.contains(q.centroid) else q.centroid
        seats.append({'id': c, 'name': names[c][0], 'par': names[c][1], 'path': d_poly(coarse[c], 2), 'cx': round(r.x, 2), 'cy': round(r.y, 2), 'box': [round(v, 2) for v in full[c].bounds]})
    J = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    open(f'{ROOT}/demos/src/terminal/geo.ts', 'w').write('\n'.join([
        '// Generated by demos/scripts/bake_sarawak.py. Do not edit by hand.',
        '// Seat borders: MECo (CC0). Map data (c) OpenStreetMap contributors (ODbL). Elevation: AWS Terrain Tiles.',
        '// Village statuses, household counts and road distances are illustrative.',
        f'export const VIEW = {{ w: {W}, h: {H}, gw: 640, gh: {round(H * .64)}, lon: [{LON0}, {LON1}], lat: [{LAT0}, {LAT1}], unit: {UNIT:.1f} }}',
        f'export const STATE = {J(d_poly(state, 2))}',
        f'export const SEATS: {{ id: string; name: string; par: string; path: string; cx: number; cy: number; box: number[] }}[] = {J(seats)}',
        f'export const RIVERS: string[] = {J([d_of(l, 1) for l in rivers])}', f'export const ROADS: string[] = {J([d_of(l, 1) for l in major])}',
        '// name, x, y, seat, homes, Mbps (0: no coverage), km to a road',
        f'export const PLACES: [string, number, number, number, number, number, number][] = {J(villages)}', '']))
    print('view', W, H, 'unit', round(UNIT), 'villages', len(villages), 'off', sum(not v[5] for v in villages), 'rivers', len(rivers), 'roads', len(major), 'water', len(water), 'empty', [c for i, c in enumerate(codes) if not any(v[3] == i for v in villages)])
    if 'geo' in sys.argv: sys.exit()   # only geo.ts and the statewide pictures
    with Pool(6) as p:
        for r in p.imap(seat, codes): print(*r)
