"""
Overline's GT car: a closed GT3-class coupe, every mesh made here in code (AGPL-3.0, like this script), on the same
ported-car rig as the open-wheelers (build_car.py) and the GT3 vehicle model's dimensions.

    python3 scripts/cars/overline/build_gt.py scripts/cars/overline/specs/gt.json [--render]

The body's exterior paint is one material, `OVERLINE_GT_Paint`, so the GT3 livery painter (src/lib/render/
gt3-livery-painter.ts, profile "overline-gt") projects every livery onto it; the GLB carries no body decals of its own.
Glass is `Window_Glass` (see-through, so the cockpit view looks out), lamps `Headlight` / `Taillight`.
"""
import json
import math
import os
import sys

import bpy  # noqa: F401  (first: it makes bmesh importable)
import bmesh  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import build_car  # noqa: E402
import geom  # noqa: E402
import textures  # noqa: E402
from build_car import Car, box_uv, material, render_previews  # noqa: E402
from geom import box, boolean_cut, ellipse_section, lathe, loft, plate, plate_h, sweep, wing  # noqa: E402

ROOT = build_car.ROOT


def flip(obj):
    """Turns a mesh inside out: a lining seen from within"""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return obj


def lerp_table(rows, f, key):
    """Linear interpolation of `key` over rows sorted by descending f"""
    if f >= rows[0]["f"]:
        return rows[0][key]
    for a, b in zip(rows, rows[1:]):
        if b["f"] <= f <= a["f"]:
            t = (f - a["f"]) / (b["f"] - a["f"])
            return a[key] + (b[key] - a[key]) * t
    return rows[-1][key]


class GtCar(Car):
    def __init__(self, spec, out_dir):
        super().__init__(spec, out_dir)
        # drawn at full size: no stretch
        geom.F_SCALE = 1.0
        d = spec["driver"]
        self.eye = (d["eyeF"], d["eyeL"], d["eyeU"])

    # ------------------------------------------------------------------ materials
    def make_materials(self):
        super().make_materials()
        lv = self.s["livery"]
        m = self.m
        # the one exterior paint the livery painter projects onto
        m["paint"] = material("OVERLINE_GT_Paint", lv["primary"], metallic=0.35, roughness=0.3, coat=1.0)
        glass = material("Window_Glass", (16, 20, 26), metallic=0.0, roughness=0.04)
        bsdf = glass.node_tree.nodes["Principled BSDF"]
        bsdf.inputs["Alpha"].default_value = 0.32
        glass.surface_render_method = "BLENDED"
        m["window"] = glass
        m["head"] = material("Headlight", (200, 205, 215), emission=(200, 210, 230), roughness=0.1)
        m["head"].node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 0.6
        m["window_dark"] = material("Window_Glass_Dark", (8, 10, 14), metallic=0.2, roughness=0.05)
        m["tail"] = material("Taillight", (180, 10, 14), emission=(255, 20, 20), roughness=0.2)
        m["tail"].node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 1.5
        m["grille"] = material("Grille_Mesh", (10, 10, 12), metallic=0.4, roughness=0.6)
        m["cage"] = material("Cage", (70, 72, 78), metallic=0.6, roughness=0.45)
        m["lining"] = material("Interior_Lining", (22, 23, 26), roughness=0.95)
        m["dash"] = material("Dash", (12, 12, 14), roughness=0.7)
        m["exhaust"] = material("Exhaust", (60, 52, 46), metallic=1.0, roughness=0.35)

    # ------------------------------------------------------------------ the shell
    def body_rows(self):
        """The lower body's sections: floor u0 to shoulder u1, half width hw (the arches bulge it at each axle)"""
        return [
            dict(f=2.42, u0=0.17, u1=0.40, hw=0.60, nt=2.2, nb=2.4),
            dict(f=2.34, u0=0.11, u1=0.53, hw=0.86, nt=3.0, nb=4.0),
            dict(f=2.16, u0=0.09, u1=0.64, hw=0.97, nt=4.0, nb=5.0),
            dict(f=1.85, u0=0.09, u1=0.73, hw=1.03, nt=5.0, nb=6.0),
            dict(f=1.33, u0=0.09, u1=0.80, hw=1.055, nt=5.0, nb=6.0),
            dict(f=0.85, u0=0.09, u1=0.83, hw=1.02, nt=5.0, nb=6.0),
            dict(f=0.45, u0=0.09, u1=0.85, hw=0.965, nt=5.0, nb=6.0),
            dict(f=-0.10, u0=0.09, u1=0.87, hw=0.955, nt=5.0, nb=6.0),
            dict(f=-0.62, u0=0.09, u1=0.89, hw=0.98, nt=5.0, nb=6.0),
            dict(f=-1.00, u0=0.09, u1=0.92, hw=1.035, nt=5.0, nb=6.0),
            dict(f=-1.33, u0=0.09, u1=0.94, hw=1.06, nt=5.0, nb=6.0),
            dict(f=-1.80, u0=0.10, u1=0.955, hw=1.035, nt=5.0, nb=6.0),
            dict(f=-2.16, u0=0.15, u1=0.95, hw=0.98, nt=4.0, nb=5.0),
            dict(f=-2.38, u0=0.24, u1=0.93, hw=0.92, nt=3.4, nb=4.0),
        ]

    def greenhouse_rows(self):
        """The cabin above the shoulder: its roof line u1 and half width at the shoulder"""
        return [
            dict(f=0.74, u1=0.86, hw=0.80),
            dict(f=0.50, u1=0.98, hw=0.79),
            dict(f=0.18, u1=1.10, hw=0.765),
            dict(f=-0.20, u1=1.185, hw=0.74),
            dict(f=-0.58, u1=1.215, hw=0.73),
            dict(f=-0.98, u1=1.195, hw=0.73),
            dict(f=-1.38, u1=1.10, hw=0.75),
            dict(f=-1.78, u1=0.985, hw=0.79),
            dict(f=-2.02, u1=0.93, hw=0.82),
        ]

    def body_top(self, f, l):
        """The body's upper surface height at (f, l), from its rows (linear between them)"""
        rows = self.body_rows()
        u0, u1, hw, nt = (lerp_table(rows, f, k) for k in ("u0", "u1", "hw", "nt"))
        hh = (u1 - u0) / 2
        c = min(abs(l) / (hw * (1 - 0.06)), 0.999) ** (nt / 2)
        return u0 + hh + hh * math.sqrt(1 - c * c) ** (2 / nt)

    def gh_l(self, f, u, inset=0.0):
        """The greenhouse's half width at (f, u): where its glass is, less `inset`"""
        g = self.greenhouse_rows()
        base = 0.80
        u1, hw = lerp_table(g, f, "u1"), lerp_table(g, f, "hw")
        hh = max(0.02, (u1 - base) / 2)
        q = min(max((u - (base + hh)) / hh, 0.0), 0.999)
        return hw * (1 - q ** 3) ** (1 / 3) * (1 - 0.2 * q) - inset

    def shell(self):
        rows = self.body_rows()
        st = [dict(f=r["f"], cu=(r["u0"] + r["u1"]) / 2, hh=(r["u1"] - r["u0"]) / 2, hw=r["hw"], nt=r["nt"], nb=r["nb"],
                   tb=0.06, fb=0.3) for r in rows]
        body = loft("BodyShell", st, m=96, material=self.m["paint"], count=120)
        # the wheel openings: a cylinder round each wheel, from the body's side inwards to just outside the chassis
        w = self.s["wheels"]
        for front in (True, False):
            fa = w["wheelbase"] / 2 if front else -w["wheelbase"] / 2
            r = (w["frontRadius"] if front else w["rearRadius"]) + 0.055
            for side in (1, -1):
                cut = lathe("arch_cut", [(r, 0.52), (r, 1.4)], (fa, 0.0, r - 0.055 + 0.02), m=64, material=self.m["inlet"],
                            axis_sign=side)
                # close the cylinder's ends so the boolean sees a solid
                ends = []
                for a in (0.52, 1.4):
                    ends.append(lathe("arch_cap", [(0.0, a), (r, a)], (fa, 0.0, r - 0.035), m=64, axis_sign=side))
                for e in ends:
                    cut = self._merge([cut, e])
                boolean_cut(body, cut)
        box_uv(body, scale=1.0)
        self.add(body)
        self.shell_obj = body

    def _merge(self, objs):
        target = objs[0]
        with bpy.context.temp_override(active_object=target, object=target, selected_objects=objs,
                                       selected_editable_objects=objs):
            bpy.ops.object.join()
        bm = bmesh.new()
        bm.from_mesh(target.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-4)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.to_mesh(target.data)
        bm.free()
        return target

    def arch_liners(self):
        """The dark wheel-well liners: half drums inside each opening, so no daylight shows through the arch"""
        w = self.s["wheels"]
        for front in (True, False):
            fa = w["wheelbase"] / 2 if front else -w["wheelbase"] / 2
            R = w["frontRadius"] if front else w["rearRadius"]
            r = R + 0.05
            for side in (1, -1):
                path = []
                for k in range(0, 25):
                    t = math.pi * (-0.08 + 1.16 * k / 24)
                    path.append((fa + r * math.cos(t), 0.0, R - 0.035 + 0.02 + r * math.sin(t)))
                verts, faces = [], []
                for i, (f, _, u) in enumerate(path):
                    verts += [(f, 0.56 * side, u), (f, 1.02 * side, u)]
                for i in range(len(path) - 1):
                    a = i * 2
                    faces.append((a, a + 2, a + 3, a + 1) if side > 0 else (a, a + 1, a + 3, a + 2))
                liner = geom.make_mesh(f"ArchLiner_{'F' if front else 'R'}{side}", verts, faces, self.m["inlet"], sharp_deg=None)
                self.add(liner)
                # both sides of the liner face the wheel: a second, reversed copy
                back = geom.make_mesh(f"ArchLinerB_{'F' if front else 'R'}{side}", verts, [tuple(reversed(fc)) for fc in faces],
                                      self.m["inlet"], sharp_deg=None)
                self.add(back)

    def greenhouse(self):
        g = self.greenhouse_rows()
        base = 0.80
        st = [dict(f=r["f"], cu=(base + r["u1"]) / 2, hh=max(0.02, (r["u1"] - base) / 2), hw=r["hw"], nt=3.0, nb=6.0, tb=0.2)
              for r in g]
        self.add(loft("Window_Glass_Cabin", st, m=72, material=self.m["window"], count=60))
        self.gh = g
        # the roof: a painted panel over the glass from the screen header back to the rear window's top
        roof = []
        for k in range(14):
            f = 0.10 - k * (1.62 / 13)
            u1 = lerp_table(g, f, "u1")
            hw = lerp_table(g, f, "hw")
            roof.append(dict(f=f, cu=u1 - 0.012, hh=0.03, hw=hw * 0.84 * (1 - 0.2 * 0.6), nt=6.0, nb=2.0))
        self.add(loft("Roof", roof, m=64, material=self.m["paint"], count=40))
        # the roof's lining under it, seen from the seat
        lining = [dict(s, cu=s["cu"] - 0.05, hh=0.012, hw=s["hw"] * 0.97) for s in roof]
        self.add(flip(loft("RoofLining", lining, m=48, material=self.m["lining"], count=30)))
        # the fastback behind the B-pillar: painted, over the glass, with a small rear window in it
        back = [dict(f=r["f"], cu=(base + r["u1"]) / 2 + 0.003, hh=max(0.02, (r["u1"] - base) / 2) + 0.004, hw=r["hw"] + 0.006,
                     nt=3.0, nb=6.0, tb=0.2) for r in g if r["f"] <= -0.70]
        back.insert(0, dict(back[0], f=-0.82))
        self.add(loft("Fastback", back, m=72, material=self.m["paint"], count=40))
        rw = []
        for k in range(6):
            f = -1.02 - k * 0.12
            u1 = lerp_table(g, f, "u1")
            rw.append(dict(f=f, cu=u1 + 0.006, hh=0.006, hw=0.42 - 0.04 * k, nt=4, nb=4))
        self.add(loft("Window_Glass_Rear", rw, m=32, material=self.m["window_dark"], count=12))
        # pillars on the glass: A at the screen's sides, B behind the doors
        for sd in (1, -1):
            a_path = [(f, (self.gh_l(f, u) + 0.006) * sd, u) for f, u in ((0.72, 0.865), (0.52, 0.97), (0.30, 1.06), (0.10, 1.12),
                                                                          (-0.05, 1.15))]
            self.add(sweep(f"PillarA_{sd}", a_path, 0.026, self.m["paint"], m=14, section=ellipse_section(0.5)))
            b_path = [(-0.82, (self.gh_l(-0.82, u) + 0.008) * sd, u) for u in (0.86, 0.98, 1.08, 1.15, 1.19)]
            self.add(sweep(f"PillarB_{sd}", b_path, 0.03, self.m["paint"], m=14, section=ellipse_section(0.5)))

    # ------------------------------------------------------------------ aero and details
    def splitter_and_nose(self):
        m = self.m
        self.add(plate_h("Splitter", [(2.50, 0.30), (2.42, 0.82), (2.18, 0.98), (1.98, 0.98), (1.98, -0.98), (2.18, -0.98),
                                      (2.42, -0.82), (2.50, -0.30)], 0.018, 0.075, m["carbon"]), uv_carbon=True)
        # the main intake across the nose and the brake ducts either side of it
        self.add(loft("NoseIntake", [
            dict(f=2.43, cu=0.27, hw=0.46, hh=0.075, nt=4.0, nb=4.0),
            dict(f=2.36, cu=0.27, hw=0.44, hh=0.07, nt=4.0, nb=4.0),
        ], m=48, material=m["grille"], count=0))
        for sd in (1, -1):
            self.add(loft(f"BrakeDuct_{sd}", [
                dict(f=2.35, cl=0.72 * sd, cu=0.24, hw=0.13, hh=0.055, nt=3.5, nb=3.5),
                dict(f=2.24, cl=0.74 * sd, cu=0.24, hw=0.12, hh=0.05, nt=3.5, nb=3.5),
            ], m=40, material=m["inlet"], count=0))
            # canards on the bumper's corners
            self.add(plate_h(f"Canard_{sd}", [(2.30, 0.78 * sd), (2.22, 1.0 * sd), (2.06, 1.02 * sd), (2.12, 0.86 * sd)],
                             0.01, 0.40, m["carbon"]), uv_carbon=True)
            # headlights: slim clusters set into the bonnet's corners, swept back
            hl = []
            for f, l, hw, hh in ((2.30, 0.66, 0.05, 0.012), (2.25, 0.69, 0.13, 0.022), (2.10, 0.73, 0.15, 0.024),
                                 (1.98, 0.76, 0.09, 0.014)):
                hl.append(dict(f=f, cl=l * sd, cu=self.body_top(f, l) - 0.012, hw=hw, hh=hh, nt=3.0, nb=3.0))
            self.add(loft(f"Headlight_{sd}", hl, m=40, material=m["head"], count=16))
            # bonnet vents over the front wheels, letting the arches breathe: dark wells flush with the bonnet
            vent = [dict(f=f, cl=0.70 * sd, cu=self.body_top(f, 0.70) - 0.016, hw=0.19, hh=0.018, nt=4, nb=4)
                    for f in (1.62, 1.41, 1.20)]
            self.add(loft(f"BonnetVent_{sd}", vent, m=32, material=m["inlet"], count=8))
            for k in range(5):
                f = 1.58 - k * 0.085
                top = self.body_top(f, 0.70)
                self.add(box(f"VentSlat_{sd}_{k}", f, f - 0.016, 0.53 * sd, 0.87 * sd, top - 0.03, top + 0.002, m["carbon_matte"]))
        # the centre bonnet louvre panel, flush
        self.add(loft("BonnetLouvre", [dict(f=f, cu=self.body_top(f, 0.0) - 0.016, hw=0.24, hh=0.018, nt=4, nb=4)
                                       for f in (1.95, 1.75, 1.55)], m=32, material=m["inlet"], count=8))

    def tail(self):
        m = self.m
        # the light bar across the tail and the diffuser under it
        self.add(loft("Taillight", [
            dict(f=-2.355, cu=0.80, hw=0.82, hh=0.028, nt=6, nb=6),
            dict(f=-2.40, cu=0.80, hw=0.80, hh=0.022, nt=6, nb=6),
        ], m=48, material=m["tail"], count=0))
        self.add(plate_h("Diffuser", [(-1.60, 0.80), (-2.48, 0.80), (-2.48, -0.80), (-1.60, -0.80)], 0.014, 0.10, m["carbon_matte"]),
                 uv_carbon=True)
        for l in (-0.62, -0.30, 0.0, 0.30, 0.62):
            self.add(plate(f"DiffFin_{l:+.2f}", [(-1.75, 0.10), (-2.48, 0.10), (-2.48, 0.34), (-2.15, 0.26)], 0.012, l,
                           m["carbon_matte"]), uv_carbon=True)
        self.add(box("RearMesh", -2.36, -2.40, -0.70, 0.70, 0.30, 0.55, m["grille"]))
        # twin exhausts in the diffuser's centre
        for l in (-0.16, 0.16):
            self.add(sweep(f"Exhaust_{l:+.2f}", [(-2.20, l, 0.24), (-2.47, l, 0.24)], 0.055, m["exhaust"], m=24,
                           smooth_path=False, caps=False))
            self.add(lathe(f"ExhaustIn_{l:+.2f}", [(0.0, 0.0), (0.05, 0.0)], (-2.44, l, 0.24), m=24, material=m["inlet"]))
        # the wing: a twin-element GT wing on swan-neck pylons from the rear deck
        rw = self.s["rearWing"]
        span, top, f0 = rw.get("halfSpan", 0.86), rw.get("height", 1.24), rw.get("leadingEdge", -2.02)

        def stations(le_f, u, chord, aoa):
            return [dict(l=span * k / 6, f=le_f, u=u, chord=chord, aoa=aoa) for k in range(-6, 7)]

        self.add(wing("RW_Main", stations(f0, top, rw.get("mainChord", 0.30), 7), m["carbon"], camber=0.08, thick=0.11),
                 uv_carbon=True)
        self.add(wing("RW_Gurney", stations(f0 - 0.27, top + 0.07, 0.10, 32), m["carbon"], camber=0.04, thick=0.08),
                 uv_carbon=True)
        for sd in (1, -1):
            ep = [(f0 + 0.05, top - 0.06), (f0 + 0.05, top + 0.08), (f0 - 0.10, top + 0.14), (f0 - 0.38, top + 0.13),
                  (f0 - 0.40, top - 0.03), (f0 - 0.28, top - 0.09)]
            self.add(plate(f"RW_Endplate_{sd}", ep, 0.008, (span + 0.005) * sd, m["carbon"]), uv_carbon=True)
            neck = [(f0 + 0.16, 0.955), (f0 + 0.04, 0.955), (f0 - 0.10, top + 0.07), (f0 - 0.20, top + 0.095),
                    (f0 - 0.17, top + 0.045), (f0 - 0.08, top + 0.03), (f0 + 0.08, 1.02)]
            self.add(plate(f"RW_Neck_{sd}", neck, 0.016, 0.38 * sd, m["carbon"]), uv_carbon=True)
        # the ducktail lip under the wing
        self.add(loft("DuckLip", [
            dict(f=-2.30, cu=0.955, hw=0.86, hh=0.012, nt=6, nb=6),
            dict(f=-2.42, cu=0.975, hw=0.82, hh=0.008, nt=6, nb=6),
        ], m=40, material=m["carbon"], count=0), uv_carbon=True)

    def sides(self):
        m = self.m
        for sd in (1, -1):
            # side skirt between the arches
            self.add(sweep(f"Skirt_{sd}", [(0.92, 1.0 * sd, 0.12), (0.0, 0.985 * sd, 0.115), (-0.92, 1.0 * sd, 0.12)],
                           0.045, m["carbon_matte"], m=16, section=ellipse_section(0.5)), uv_carbon=True)
            # mirrors on the doors, ahead of the A-pillar's foot
            self.add(sweep(f"MirrorStalk_{sd}", [(0.56, 0.86 * sd, 0.88), (0.58, 0.93 * sd, 0.92), (0.60, 0.98 * sd, 0.95)],
                           0.012, m["carbon"], m=10, section=ellipse_section(0.45)), uv_carbon=True)
            self.add(loft(f"Mirror_{sd}", [
                dict(f=0.70, cl=1.02 * sd, cu=0.955, hw=0.05, hh=0.02, nt=2.2, nb=2.2),
                dict(f=0.64, cl=1.02 * sd, cu=0.955, hw=0.10, hh=0.045, nt=3.2, nb=3.2),
                dict(f=0.58, cl=1.02 * sd, cu=0.955, hw=0.10, hh=0.048, nt=3.4, nb=3.4),
            ], m=32, material=m["paint"], count=10))
            self.add(loft(f"MirrorGlass_{sd}", [
                dict(f=0.578, cl=1.02 * sd, cu=0.955, hw=0.088, hh=0.038, nt=3.4, nb=3.4),
                dict(f=0.574, cl=1.02 * sd, cu=0.955, hw=0.088, hh=0.038, nt=3.4, nb=3.4),
            ], m=32, material=m["glass"], count=0))
            # rear arch's outlet louvres behind the front wheel
            for k in range(4):
                f = 0.86 - k * 0.07
                self.add(box(f"FenderLouvre_{sd}_{k}", f, f - 0.03, 1.0 * sd, 1.028 * sd, 0.44, 0.68, m["inlet"]))
            # door window's lower trim
            self.add(sweep(f"BeltTrim_{sd}", [(0.66, 0.80 * sd, 0.87), (-0.20, 0.775 * sd, 0.885), (-0.78, 0.77 * sd, 0.895)],
                           0.012, m["black"], m=10))

    # ------------------------------------------------------------------ the cabin
    def cabin(self):
        m = self.m
        ef, el, eu = self.eye
        # the lining of the tub, doors and floor, seen from inside (an open-topped trough, reversed)
        lining = [dict(f=f, cu=0.50, hh=0.38, hw=hw, nt=6, nb=6) for f, hw in
                  [(0.62, 0.86), (0.20, 0.90), (-0.40, 0.90), (-0.98, 0.90)]]
        self.add(flip(loft("CabinLining", lining, m=56, material=m["lining"], count=16, caps=False)))
        self.add(box("RearBulkhead", -0.98, -1.02, -0.90, 0.90, 0.12, 0.88, m["lining"]))
        # the dashboard across the car, a binnacle in front of the driver
        self.add(loft("Dashboard", [
            dict(f=0.62, cu=0.74, hw=0.86, hh=0.08, nt=5, nb=5),
            dict(f=0.40, cu=0.77, hw=0.87, hh=0.085, nt=5, nb=5),
            dict(f=0.22, cu=0.74, hw=0.86, hh=0.07, nt=5, nb=5),
        ], m=48, material=m["dash"], count=10))
        self.add(loft("Binnacle", [
            dict(f=0.30, cl=el, cu=0.83, hw=0.15, hh=0.03, nt=3, nb=3),
            dict(f=0.20, cl=el, cu=0.835, hw=0.16, hh=0.035, nt=3, nb=3),
        ], m=32, material=m["dash"], count=6))
        # the centre console and the switch panel on it
        self.add(box("Console", 0.32, -0.30, -0.12, 0.12, 0.12, 0.52, m["dash"], bevel=0.01))
        # the seat: a moulded racing bucket where the driver sits, offset to the left
        self.add(loft("Seat", [
            dict(f=0.10, cl=el, cu=0.30, hw=0.20, hh=0.04, nt=3, nb=3),
            dict(f=-0.25, cl=el, cu=0.30, hw=0.24, hh=0.06, nt=3, nb=3),
            dict(f=-0.48, cl=el, cu=0.42, hw=0.25, hh=0.12, nt=3, nb=3),
            dict(f=-0.62, cl=el, cu=0.70, hw=0.25, hh=0.30, nt=3, nb=3),
            dict(f=-0.70, cl=el, cu=0.78, hw=0.22, hh=0.32, nt=3, nb=3),
        ], m=36, material=m["seat"], count=22))
        # the cage: main hoop behind the seat, the front hoop along the screen pillars, the roof rails between them
        r = 0.022
        roof_u = lambda f: lerp_table(self.greenhouse_rows(), f, "u1") - 0.08
        for sd in (1, -1):
            rail = [(f, self.gh_l(f, u, inset=0.07) * sd, u) for f, u in ((0.55, 0.88), (0.30, 0.99), (0.05, roof_u(0.05)),
                                                                         (-0.40, roof_u(-0.40)), (-0.78, roof_u(-0.78)))]
            self.add(sweep(f"CageRail_{sd}", rail, r, m["cage"], m=12))
            self.add(sweep(f"CageDoorBar_{sd}", [(0.30, 0.82 * sd, 0.30), (-0.20, 0.84 * sd, 0.52), (-0.78, 0.82 * sd, 0.40)],
                           r, m["cage"], m=12))
        top = roof_u(-0.78)
        lt = self.gh_l(-0.78, top, inset=0.07)
        self.add(sweep("CageHoop", [(-0.78, 0.82, 0.15), (-0.78, 0.76, 0.90), (-0.78, lt, top), (-0.78, -lt, top),
                                    (-0.78, -0.76, 0.90), (-0.78, -0.82, 0.15)], r, m["cage"], m=12))
        self.add(sweep("CageDiagonal", [(-0.78, 0.62, top - 0.04), (-0.78, -0.78, 0.35)], r, m["cage"], m=12, smooth_path=False))
        # the steering column from the wheel's hub into the dash
        c = self.steer_at
        self.add(sweep("SteeringColumn", [(c[0] + 0.03, c[1], c[2] - 0.005), (0.30, c[1], 0.76)], 0.022, m["carbon_matte"],
                       m=16, smooth_path=False))

    def driver(self):
        """The preview renders' helmet, at the eye (the game brings its own driver there)"""
        ef, el, eu = self.eye
        hc = (ef - 0.055, el, eu + 0.005)
        self.preview(loft("Helmet", [
            dict(f=hc[0] + 0.155, cl=el, cu=hc[2], hw=0.02, hh=0.02, nt=2, nb=2),
            dict(f=hc[0] + 0.125, cl=el, cu=hc[2], hw=0.095, hh=0.10, nt=2, nb=2),
            dict(f=hc[0] + 0.035, cl=el, cu=hc[2] + 0.005, hw=0.13, hh=0.135, nt=2, nb=2),
            dict(f=hc[0] - 0.065, cl=el, cu=hc[2], hw=0.125, hh=0.13, nt=2, nb=2),
            dict(f=hc[0] - 0.13, cl=el, cu=hc[2] - 0.01, hw=0.02, hh=0.02, nt=2, nb=2),
        ], m=40, material=self.m["helmet"], count=24))

    def window_banner(self):
        """The sun strip across the top of the screen: a decal on the glass, which no livery repaints"""
        lv = self.s["livery"]
        word = os.path.join(self.tex_dir, "banner.png")
        textures.decal(word, lv.get("name", "OVERLINE"), fg=tuple(lv.get("bannerText", (235, 240, 245))), size=(2048, 256))
        glass = next(o for o in self.body_parts if o.name == "Window_Glass_Cabin")
        self.decal("Banner", word, glass, (0.33, 0.0, 1.05), (0.90, 0.11), (0.55, 0, 0.84), (0, 1, 0), offset=0.002,
                   segs=(48, 8))
        pub = os.path.join(self.tex_dir, "endplate.png")
        textures.decal(pub, lv.get("publisher", "DUNGEON & GAMES"), fg=tuple(lv.get("endplateText", (204, 255, 0))),
                       size=(2048, 256), weight=700)
        f0 = self.s["rearWing"].get("leadingEdge", -2.02)
        top = self.s["rearWing"].get("height", 1.24)
        span = self.s["rearWing"].get("halfSpan", 0.86)
        for sd in (1, -1):
            ep = next(o for o in self.body_parts if o.name == f"RW_Endplate_{sd}")
            self.decal(f"RWEnd_{sd}", pub, ep, (f0 - 0.17, (span + 0.01) * sd, top + 0.02), (0.36, 0.045), (0, sd, 0),
                       (-sd, 0, 0), segs=(16, 4))

    # ------------------------------------------------------------------ assembly
    def build(self):
        self.make_materials()
        d = self.s["driver"]
        self.steer_at = (d["eyeF"] + d.get("wheelAhead", 0.42), d["eyeL"], d["eyeU"] - d.get("wheelBelow", 0.19))
        self.shell()
        self.arch_liners()
        self.greenhouse()
        self.splitter_and_nose()
        self.tail()
        self.sides()
        self.cabin()
        self.driver()
        for front in (True, False):
            for side in (1, -1):
                self.wheel(front, side)
        self.gt_steering_wheel()
        self.window_banner()
        for o in self.body_parts + self.steer_parts + self.steer_live:
            if o.modifiers:
                geom.apply_modifiers(o)

    def gt_steering_wheel(self):
        """The F1-style yoke of build_car.py, moved to the driver's seat, its shift lights on the GT3's rev range"""
        lo, hi = self.s["revRange"]
        # build_car's wheel reads its centre and rev range from these
        self._steer_centre_override = self.steer_at
        self._rev_override = (lo, hi)
        Car.steering_wheel(self)

    def rig(self):
        super().rig()
        ef, el, eu = self.eye

        def cam(f, l, u, pitch, fov):
            return {"pos": [l, u, f], "pitchDeg": pitch, "fov": fov}
        self.car["cameras"] = {
            "cockpit": cam(ef, el, eu, -4, 60),
            "dash": cam(ef + 0.42, el, eu - 0.09, -3, 58),
            "tcam": cam(-0.40, 0.0, 1.36, -7, 58),
            "bumper": cam(2.20, 0.0, 0.62, -3, 60),
            "nearChase": cam(-5.2, 0.0, 1.85, -10, 60),
            "farChase": cam(-7.2, 0.0, 2.35, -10, 60),
        }
        w = self.s["wheels"]
        self.car["wheelbaseM"] = w["wheelbase"]
        self.car["trackWidthM"] = {"front": w["trackFront"], "rear": w["trackRear"]}
        self.car["generator"] = {"spec": self.s["id"], "by": "scripts/cars/overline/build_gt.py"}


def patch_glass(path):
    """Window glass as alpha-blended and double-sided in the GLB"""
    import struct
    with open(path, "rb") as fh:
        data = bytearray(fh.read())
    jlen = struct.unpack("<I", data[12:16])[0]
    doc = json.loads(data[20:20 + jlen])
    for m in doc.get("materials", []):
        if m.get("name") == "Window_Glass":
            m["alphaMode"] = "BLEND"
            m["doubleSided"] = True
            pbr = m.setdefault("pbrMetallicRoughness", {})
            c = pbr.get("baseColorFactor", [0.01, 0.012, 0.016, 1])
            pbr["baseColorFactor"] = [c[0], c[1], c[2], 0.32]
    js = json.dumps(doc, separators=(",", ":")).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    rest = data[20 + jlen:]
    out = bytearray(b"glTF") + struct.pack("<II", 2, 12 + 8 + len(js) + len(rest)) + struct.pack("<I", len(js)) + b"JSON" + js + rest
    with open(path, "wb") as fh:
        fh.write(out)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    spec_path = args[0] if args else os.path.join(HERE, "specs", "gt.json")
    with open(spec_path) as fh:
        spec = json.load(fh)
    out_dir = os.path.join(ROOT, spec["outDir"])
    os.makedirs(out_dir, exist_ok=True)
    build_car.reset_scene()
    car = GtCar(spec, out_dir)
    car.build()
    car.rig()
    glb = os.path.join(out_dir, f"{spec['id']}.glb")
    car.export(glb)
    patch_glass(glb)
    import subprocess
    if os.environ.get("NO_COMPRESS") != "1":
        subprocess.run(["node", os.path.join(ROOT, "scripts", "cars", "compress-car-glb.mjs"), glb], check=True, cwd=ROOT,
                       stdout=subprocess.DEVNULL)
    print(f"{spec['id']}: {car.stats():,} triangles -> {os.path.relpath(glb, ROOT)} ({os.path.getsize(glb) / 1e6:.1f} MB)")
    if "--render" in sys.argv:
        prev = os.path.join(HERE, ".previews")
        os.makedirs(prev, exist_ok=True)
        for p in render_previews(prev, spec["id"], samples=int(os.environ.get("SAMPLES", "24")), hide=car.preview_parts):
            print("render:", os.path.relpath(p, ROOT))


if __name__ == "__main__":
    main()
