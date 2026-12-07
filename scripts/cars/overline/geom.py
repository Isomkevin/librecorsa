"""
Geometry primitives for Overline's car generator (scripts/cars/overline): lofts, airfoils, swept tubes, lathes.

Every function works in the car's own frame, metres:  f = forward, l = left, u = up.  The axle midpoint is at f = 0,
the centreline at l = 0 and the floor at u = 0.  `to_blender` maps that frame to Blender's (x = left, y = back,
z = up), which the glTF exporter turns into the game's rig space (+X left, +Y up, +Z forward).
"""
import math

import bmesh
import bpy
import numpy as np


# Lengthwise scale for the body (a car on a longer wheelbase stretches its bodywork, not its wheels): `build_car.py`
# sets it from the spec's wheelbase and turns it off while it builds wheels, which must stay round
F_SCALE = 1.0


def to_blender(f, l, u):
    return (l, -f * F_SCALE, u)


# ---------------------------------------------------------------------------------------------------------------------
# Curves
# ---------------------------------------------------------------------------------------------------------------------

def catmull_rom(points, samples_per_seg=8, closed=False):
    """Smooth curve through `points` (list of tuples of equal length); keeps the end points"""
    pts = [np.asarray(p, dtype=float) for p in points]
    n = len(pts)
    if n < 3:
        return [tuple(p) for p in pts]
    out = []
    segs = n if closed else n - 1
    for i in range(segs):
        p0 = pts[(i - 1) % n] if (closed or i > 0) else pts[i] * 2 - pts[i + 1]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        p3 = pts[(i + 2) % n] if (closed or i + 2 < n) else pts[-1] * 2 - pts[-2]
        for k in range(samples_per_seg):
            t = k / samples_per_seg
            t2, t3 = t * t, t * t * t
            p = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
            out.append(tuple(p))
    if not closed:
        out.append(tuple(pts[-1]))
    return out


def resample_stations(stations, count):
    """Interpolates a list of section dicts (each with a numeric 'f' and other numeric keys) to `count` stations,
    smoothly (Catmull-Rom over every key), keeping the first and last"""
    defaults = {"nt": 2.5, "nb": 2.5}
    keys = []
    for s in stations:
        for k, v in s.items():
            if isinstance(v, (int, float)) and k not in keys:
                keys.append(k)
    rows = [[s.get(k, defaults.get(k, 0.0)) for k in keys] for s in stations]
    per = max(2, math.ceil(count / (len(stations) - 1)))
    curve = catmull_rom(rows, samples_per_seg=per)
    return [dict(zip(keys, row)) for row in curve]


# ---------------------------------------------------------------------------------------------------------------------
# Mesh building
# ---------------------------------------------------------------------------------------------------------------------

def make_mesh(name, verts, faces, material=None, smooth=True, sharp_deg=38.0, collection=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([to_blender(*v) for v in verts], [], faces)
    me.validate(clean_customdata=False)
    me.uv_layers.new(name="UVMap")
    me.update()
    obj = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(obj)
    if material is not None:
        me.materials.append(material)
    if smooth:
        me.shade_smooth()
        if sharp_deg is not None:
            me.set_sharp_from_angle(angle=math.radians(sharp_deg))
    return obj


def grid_faces(rows, cols, closed_cols=True, flip=False):
    """Quads for a grid of rows x cols vertices laid out row by row"""
    faces = []
    cmax = cols if closed_cols else cols - 1
    for r in range(rows - 1):
        for c in range(cmax):
            a = r * cols + c
            b = r * cols + (c + 1) % cols
            cc = (r + 1) * cols + (c + 1) % cols
            d = (r + 1) * cols + c
            faces.append((a, d, cc, b) if not flip else (a, b, cc, d))
    return faces


def cap(ring_start, count, centre_index, reverse=False):
    faces = []
    for c in range(count):
        a = ring_start + c
        b = ring_start + (c + 1) % count
        faces.append((centre_index, b, a) if not reverse else (centre_index, a, b))
    return faces


def superellipse(hw, hh, n_top, n_bot, m, flat_bottom=0.0, tumble=0.0):
    """Closed section in (l, u) around 0: half width hw, half height hh, exponents for the upper and lower halves
    (2 = ellipse, higher = boxier). `flat_bottom` pulls the lower half towards a flat floor; `tumble` narrows the top
    (a tumblehome, + narrower top)."""
    pts = []
    for i in range(m):
        t = 2 * math.pi * i / m
        c, s = math.cos(t), math.sin(t)
        n = n_top if s >= 0 else n_bot
        l = hw * math.copysign(abs(c) ** (2 / n), c)
        u = hh * math.copysign(abs(s) ** (2 / n), s)
        if s > 0 and tumble:
            l *= 1 - tumble * (u / hh)
        if s < 0 and flat_bottom:
            u = u * (1 - flat_bottom) - hh * flat_bottom * (abs(s) ** 0.15)
        pts.append((l, u))
    return pts


def loft(name, stations, m=48, material=None, count=60, caps=True, sharp_deg=None, section=None):
    """A smooth closed body through cross-sections along f. Each station: f, cu (centre height), cl (centre left,
    default 0), hw, hh, nt, nb (exponents) and optionally fb (flat bottom), tb (tumblehome). `section` may replace the
    superellipse with any function(station, m) -> [(l, u)]."""
    st = resample_stations(stations, count) if count else stations
    verts = []
    for s in st:
        ring = section(s, m) if section else superellipse(
            s["hw"], s["hh"], s.get("nt", 2.5), s.get("nb", 2.5), m, s.get("fb", 0.0), s.get("tb", 0.0)
        )
        for l, u in ring:
            verts.append((s["f"], s.get("cl", 0.0) + l, s["cu"] + u))
    rows = len(st)
    faces = grid_faces(rows, m)
    if caps:
        verts.append((st[0]["f"], st[0].get("cl", 0.0), st[0]["cu"]))
        faces += cap(0, m, len(verts) - 1, reverse=True)
        verts.append((st[-1]["f"], st[-1].get("cl", 0.0), st[-1]["cu"]))
        faces += cap((rows - 1) * m, m, len(verts) - 1)
    return make_mesh(name, verts, faces, material, sharp_deg=sharp_deg)


# ---------------------------------------------------------------------------------------------------------------------
# Airfoils and wings
# ---------------------------------------------------------------------------------------------------------------------

def naca4(camber, pos, thick, n=28):
    """NACA 4-digit section, chord 0..1 along x, thickness up; returns a closed loop (upper TE -> LE -> lower TE)"""
    xs = [(1 - math.cos(math.pi * i / n)) / 2 for i in range(n + 1)]
    up, lo = [], []
    for x in xs:
        yt = 5 * thick * (0.2969 * math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4)
        if camber and pos:
            if x < pos:
                yc = camber / pos ** 2 * (2 * pos * x - x * x)
                dy = 2 * camber / pos ** 2 * (pos - x)
            else:
                yc = camber / (1 - pos) ** 2 * ((1 - 2 * pos) + 2 * pos * x - x * x)
                dy = 2 * camber / (1 - pos) ** 2 * (pos - x)
        else:
            yc, dy = 0.0, 0.0
        th = math.atan(dy)
        up.append((x - yt * math.sin(th), yc + yt * math.cos(th)))
        lo.append((x + yt * math.sin(th), yc - yt * math.cos(th)))
    loop = list(reversed(up)) + lo[1:-1]
    return loop


def wing(name, stations, material=None, camber=0.06, pos=0.4, thick=0.09, n=24, invert=True, count=None):
    """A wing element swept along its span. Station keys: l (span position), f (leading edge forward position), u
    (leading edge height), chord, aoa (deg, + nose down for a downforce wing). Sections are inverted (camber down) for
    downforce when `invert`."""
    st = resample_stations(stations, count) if count else stations
    foil = naca4(camber, pos, thick, n)
    if invert:
        foil = [(x, -y) for x, y in foil]
    m = len(foil)
    verts = []
    for s in st:
        a = math.radians(s.get("aoa", 0.0))
        for x, y in foil:
            # the chord runs back (-f) from the leading edge and climbs by aoa (a downforce wing's trailing edge sits
            # higher); thickness along the chord's normal
            cx, cy = x * s["chord"], y * s["chord"]
            df = -cx * math.cos(a) + cy * math.sin(a)
            du = cx * math.sin(a) + cy * math.cos(a)
            verts.append((s["f"] + df, s["l"], s["u"] + du))
    rows = len(st)
    faces = grid_faces(rows, m)
    verts.append(tuple(np.mean([verts[i] for i in range(m)], axis=0)))
    faces += cap(0, m, len(verts) - 1, reverse=True)
    verts.append(tuple(np.mean([verts[(rows - 1) * m + i] for i in range(m)], axis=0)))
    faces += cap((rows - 1) * m, m, len(verts) - 1)
    return make_mesh(name, verts, faces, material, sharp_deg=50)


def plate(name, outline, thickness, l, material=None, bevel=0.004):
    """A flat plate in the f-u plane at lateral position l (an endplate, a fin), from a closed outline [(f, u)]"""
    pts = outline
    m = len(pts)
    verts = [(f, l - thickness / 2, u) for f, u in pts] + [(f, l + thickness / 2, u) for f, u in pts]
    faces = [tuple(range(m - 1, -1, -1)), tuple(range(m, 2 * m))]
    for i in range(m):
        j = (i + 1) % m
        faces.append((i, j, m + j, m + i))
    obj = make_mesh(name, verts, faces, material, sharp_deg=30)
    if bevel:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        mod.limit_method = "ANGLE"
    return obj


def plate_h(name, outline, thickness, u, material=None, bevel=0.003):
    """A flat plate in the f-l plane at height u (a floor, a plank), from a closed outline [(f, l)]"""
    m = len(outline)
    verts = [(f, l, u - thickness / 2) for f, l in outline] + [(f, l, u + thickness / 2) for f, l in outline]
    faces = [tuple(range(m)), tuple(range(2 * m - 1, m - 1, -1))]
    for i in range(m):
        j = (i + 1) % m
        faces.append((i, m + i, m + j, j))
    obj = make_mesh(name, verts, faces, material, sharp_deg=30)
    if bevel:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        mod.limit_method = "ANGLE"
    return obj


# ---------------------------------------------------------------------------------------------------------------------
# Swept tubes and lathes
# ---------------------------------------------------------------------------------------------------------------------

def _frames(path):
    """Parallel-transport frames along a polyline"""
    P = [np.asarray(p, float) for p in path]
    T = []
    for i in range(len(P)):
        a = P[max(0, i - 1)]
        b = P[min(len(P) - 1, i + 1)]
        t = b - a
        T.append(t / (np.linalg.norm(t) or 1))
    up = np.array([0.0, 0.0, 1.0])
    N0 = np.cross(T[0], up)
    if np.linalg.norm(N0) < 1e-6:
        N0 = np.cross(T[0], np.array([0.0, 1.0, 0.0]))
    N0 /= np.linalg.norm(N0)
    Ns = [N0]
    for i in range(1, len(P)):
        v = np.cross(T[i - 1], T[i])
        n = Ns[-1]
        if np.linalg.norm(v) > 1e-9:
            ang = math.acos(max(-1, min(1, float(np.dot(T[i - 1], T[i])))))
            v /= np.linalg.norm(v)
            n = n * math.cos(ang) + np.cross(v, n) * math.sin(ang) + v * np.dot(v, n) * (1 - math.cos(ang))
        Ns.append(n / np.linalg.norm(n))
    Bs = [np.cross(T[i], Ns[i]) for i in range(len(P))]
    return P, T, Ns, Bs


def sweep(name, path, radius=0.02, material=None, m=16, smooth_path=True, section=None, caps=True, radii=None,
          roll_up=False):
    """A tube (or any section) swept along a path of (f, l, u) points. `section(m)` -> [(a, b)] replaces the circle
    (a along the frame's normal, b along its binormal). `radii` scales the section along the path. `roll_up` aligns
    the section's b axis with world up as far as the path allows (a flat aero section lying level)."""
    pts = catmull_rom(path, 10) if smooth_path and len(path) > 2 else path
    P, T, N, B = _frames(pts)
    if roll_up:
        N, B = [], []
        for t in T:
            b = np.array([0.0, 0.0, 1.0]) - t * t[2]
            if np.linalg.norm(b) < 1e-6:
                b = np.array([0.0, 1.0, 0.0])
            b /= np.linalg.norm(b)
            N.append(np.cross(b, t))
            B.append(b)
    sec = section(m) if section else [(math.cos(2 * math.pi * i / m), math.sin(2 * math.pi * i / m)) for i in range(m)]
    k = len(sec)
    verts = []
    for i, p in enumerate(P):
        r = radius * (radii[i * (len(radii) - 1) // max(1, len(P) - 1)] if radii else 1.0)
        for a, b in sec:
            v = p + (N[i] * a + B[i] * b) * r
            verts.append(tuple(v))
    faces = grid_faces(len(P), k)
    if caps:
        verts.append(tuple(P[0]))
        faces += cap(0, k, len(verts) - 1, reverse=True)
        verts.append(tuple(P[-1]))
        faces += cap((len(P) - 1) * k, k, len(verts) - 1)
    return make_mesh(name, verts, faces, material, sharp_deg=60)


def ellipse_section(ratio):
    """An aerofoil-ish flat ellipse (a wishbone's section): b = ratio * a"""
    return lambda m: [(math.cos(2 * math.pi * i / m), ratio * math.sin(2 * math.pi * i / m)) for i in range(m)]


def lathe(name, profile, centre, m=72, material=None, sharp_deg=40, axis_sign=1.0):
    """Revolves a profile [(r, a)] (radius, axial offset along +l) about the lateral axis through `centre` (f, l, u).
    `axis_sign` mirrors the axial offsets for the right-hand wheels."""
    cf, cl, cu = centre
    verts = []
    for i in range(m):
        t = 2 * math.pi * i / m
        for r, a in profile:
            verts.append((cf + r * math.cos(t), cl + a * axis_sign, cu + r * math.sin(t)))
    k = len(profile)
    faces = []
    for i in range(m):
        i2 = (i + 1) % m
        for j in range(k - 1):
            a, b = i * k + j, i * k + j + 1
            c, d = i2 * k + j + 1, i2 * k + j
            faces.append((a, b, c, d) if axis_sign > 0 else (a, d, c, b))
    obj = make_mesh(name, verts, faces, material, sharp_deg=sharp_deg)
    # cylindrical UVs (u round the axle, v along the profile), so joined parts keep one UV layer
    me = obj.data
    uv = me.uv_layers["UVMap"].data
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            i, j = divmod(vi, k)
            uv[li].uv = (i / m, j / max(1, k - 1))
    return obj


def box(name, f0, f1, l0, l1, u0, u1, material=None, bevel=0.0):
    v = [(f0, l0, u0), (f1, l0, u0), (f1, l1, u0), (f0, l1, u0), (f0, l0, u1), (f1, l0, u1), (f1, l1, u1), (f0, l1, u1)]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    obj = make_mesh(name, v, faces, material, smooth=False)
    if bevel:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 3
    return obj


def mirror_l(obj):
    """Adds a mirror across the centreline (Blender x) and keeps the original"""
    mod = obj.modifiers.new("mirror", "MIRROR")
    mod.use_axis[0] = True
    return obj


def apply_modifiers(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
    obj.modifiers.clear()
    old = obj.data
    obj.data = me
    bpy.data.meshes.remove(old)
    return obj


def boolean_cut(target, cutter, solver="EXACT"):
    """Cut `cutter` out of `target`. The new faces the cut opens take the cutter's material, when it has one"""
    mod = target.modifiers.new("cut", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.object = cutter
    mod.solver = solver
    if cutter.data.materials and hasattr(mod, "material_mode"):
        mod.material_mode = "TRANSFER"
    apply_modifiers(target)
    bpy.data.objects.remove(cutter, do_unlink=True)
    return target
