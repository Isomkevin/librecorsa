"""
Overline's car generator: builds a car body in Blender from a spec and exports it as a GLB on the game's ported-car rig
(src/lib/ported-car-model.ts):

    CAR    (extras: wheelCentres, tyreRadius, tyreHalfWidth)
      BODY       every sprung part
      STEER      the steering wheel, its column along local +Z
      WHEEL_xx   hub pivot at the tread centre; children WHEEL_xx_RIM, WHEEL_xx_TYRE (and the brake disc)
      HUB_xx     the upright and brake duct, steered with the wheel but not spun

    python3 scripts/cars/overline/build_car.py scripts/cars/overline/specs/or26.json [--render]

The spec (JSON) gives the vehicle model's dimensions (wheelbase, track, tyres) and the car's design knobs and livery,
so a person or a language model can describe a new car and this script builds it. Every mesh and texture is made
here, in code: the car is Overline's own work (AGPL-3.0, like this script).
"""
import json
import math
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import geom  # noqa: E402
import textures  # noqa: E402
from geom import (  # noqa: E402
    box, boolean_cut, ellipse_section, lathe, loft, make_mesh, plate, plate_h, sweep, to_blender, wing,
)

ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))


# ---------------------------------------------------------------------------------------------------------------------
# Scene and materials
# ---------------------------------------------------------------------------------------------------------------------

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb(c):
    """0..255 sRGB -> linear 0..1"""
    def ch(v):
        v /= 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (ch(c[0]), ch(c[1]), ch(c[2]), 1.0)


def material(name, colour=(200, 200, 200), metallic=0.0, roughness=0.5, coat=0.0, emission=None, texture=None,
             rough_tex=None, alpha_tex=False, uv_scale=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb(colour)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if coat:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    if emission:
        bsdf.inputs["Emission Color"].default_value = srgb(emission)
        bsdf.inputs["Emission Strength"].default_value = 4.0
    if texture:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(texture)
        if uv_scale != 1.0:
            mapping = nt.nodes.new("ShaderNodeMapping")
            coord = nt.nodes.new("ShaderNodeTexCoord")
            mapping.inputs["Scale"].default_value = (uv_scale, uv_scale, 1)
            nt.links.new(coord.outputs["UV"], mapping.inputs["Vector"])
            nt.links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if alpha_tex:
            nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
            mat.surface_render_method = "DITHERED"
    if rough_tex:
        rt = nt.nodes.new("ShaderNodeTexImage")
        rt.image = bpy.data.images.load(rough_tex)
        rt.image.colorspace_settings.name = "Non-Color"
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(rt.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Red"], bsdf.inputs["Roughness"])
    return mat


# ---------------------------------------------------------------------------------------------------------------------
# UVs
# ---------------------------------------------------------------------------------------------------------------------

def box_uv(obj, scale=10.0):
    """World-space triplanar-ish UVs (each face from its dominant axis), for tiling textures like carbon"""
    me = obj.data
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    uv = me.uv_layers.active.data
    mw = obj.matrix_world
    for poly in me.polygons:
        n = poly.normal
        ax = max(range(3), key=lambda k: abs(n[k]))
        for li in poly.loop_indices:
            co = mw @ me.vertices[me.loops[li].vertex_index].co
            a, b = [(co.y, co.z), (co.x, co.z), (co.x, co.y)][ax]
            uv[li].uv = (a * scale, b * scale)


# ---------------------------------------------------------------------------------------------------------------------
# The car
# ---------------------------------------------------------------------------------------------------------------------

def join(objs, name):
    """Joins meshes into one object (one mesh, a primitive per material), named `name`"""
    objs = [o for o in objs if o.type == "MESH"]
    target = objs[0]
    if len(objs) > 1:
        with bpy.context.temp_override(active_object=target, object=target, selected_objects=objs,
                                       selected_editable_objects=objs):
            bpy.ops.object.join()
    target.name = name
    target.data.name = name
    return target


class Car:
    def __init__(self, spec, out_dir):
        self.s = spec
        self.out = out_dir
        # the body was drawn on a 3.4 m wheelbase; a longer car stretches it (geom.F_SCALE), never its wheels
        geom.F_SCALE = spec["wheels"]["wheelbase"] / 3.4
        # intermediate textures (embedded in the GLB) stay out of public/
        self.tex_dir = os.path.join(HERE, ".cache", spec["id"])
        os.makedirs(self.tex_dir, exist_ok=True)
        self.body_parts = []
        self.preview_parts = []
        self.hubs = {k: [] for k in ("LF", "RF", "LR", "RR")}
        self.wheels = {k: [] for k in ("LF", "RF", "LR", "RR")}
        self.steer_parts = []
        self.steer_live = []
        self.decals = []

    # ------------------------------------------------------------------ materials
    def make_materials(self):
        lv = self.s["livery"]
        t = self.tex_dir
        textures.carbon_weave(os.path.join(t, "carbon.jpg"))
        textures.sidewall(os.path.join(t, "sidewall.jpg"), text=lv.get("tyreText", "OVERLINE"), stripe=tuple(lv["tyreStripe"]))
        m = {}
        m["paint"] = material("Paint_Primary", lv["primary"], metallic=0.35, roughness=0.3, coat=1.0)
        m["accent"] = material("Paint_Accent", lv["accent"], metallic=0.1, roughness=0.32, coat=1.0)
        m["third"] = material("Paint_Third", lv["third"], metallic=0.2, roughness=0.3, coat=1.0)
        m["carbon"] = material("Carbon", texture=os.path.join(t, "carbon.jpg"), rough_tex=os.path.join(t, "carbon_rough.jpg"),
                               metallic=0.0, roughness=0.35, coat=0.7)
        m["carbon_matte"] = material("Carbon_Matte", texture=os.path.join(t, "carbon.jpg"), metallic=0.0, roughness=0.7)
        m["black"] = material("Gloss_Black", (6, 6, 8), roughness=0.4)
        m["inlet"] = material("Inlet", (2, 2, 3), roughness=0.9)
        m["tyre"] = material("Tyre", (20, 20, 22), roughness=0.82)
        m["sidewall"] = material("Tyre_Sidewall", texture=os.path.join(t, "sidewall.jpg"), roughness=0.75)
        m["rim"] = material("Rim", lv.get("rim", (28, 30, 36)), metallic=0.9, roughness=0.32)
        m["rim_accent"] = material("Rim_Accent", lv["accent"], metallic=0.4, roughness=0.3)
        m["rim_dark"] = material("Rim_Dark", (8, 8, 10), metallic=0.5, roughness=0.5)
        m["cover"] = material("Wheel_Cover", lv.get("cover", lv["primary"]), metallic=0.3, roughness=0.3, coat=1.0)
        m["metal"] = material("Titanium", (150, 152, 158), metallic=1.0, roughness=0.28)
        m["disc"] = material("Brake_Disc", (40, 38, 36), metallic=0.3, roughness=0.6)
        m["helmet"] = material("Helmet", lv["helmet"], metallic=0.2, roughness=0.25, coat=1.0)
        m["visor"] = material("Visor", (12, 12, 18), metallic=0.8, roughness=0.05)
        m["seat"] = material("Cockpit", (14, 14, 16), roughness=0.8)
        m["rain"] = material("Rain_Light", (255, 40, 40), emission=(255, 30, 30), roughness=0.3)
        m["glass"] = material("Mirror_Glass", (180, 190, 200), metallic=1.0, roughness=0.02)
        self.m = m

    def preview(self, obj):
        """Drawn in the preview renders, left out of the GLB"""
        self.preview_parts.append(obj)
        return obj

    def add(self, obj, uv_carbon=False):
        if uv_carbon:
            box_uv(obj)
        self.body_parts.append(obj)
        return obj

    # ------------------------------------------------------------------ main body
    def monocoque(self):
        g = self.s["body"]
        nose = g.get("noseDrop", 0.0)
        # The scuttle rises ahead of the cockpit to cover the driver's legs, the wheel tucked under its edge
        st = [
            dict(f=2.92, cu=0.15 - nose, hw=0.07, hh=0.04, nt=2.2, nb=2.2),
            dict(f=2.74, cu=0.19 - nose * 0.8, hw=0.10, hh=0.06, nt=2.3, nb=2.2),
            dict(f=2.42, cu=0.255 - nose * 0.4, hw=0.14, hh=0.088, nt=2.5, nb=2.2),
            dict(f=2.06, cu=0.325, hw=0.18, hh=0.12, nt=2.7, nb=2.4),
            dict(f=1.70, cu=0.39, hw=0.215, hh=0.155, nt=2.9, nb=2.6),
            dict(f=1.30, cu=0.445, hw=0.265, hh=0.185, nt=3.1, nb=2.9),
            dict(f=0.90, cu=0.495, hw=0.31, hh=0.215, nt=3.2, nb=3.0),
            dict(f=0.50, cu=0.515, hw=0.35, hh=0.23, nt=3.3, nb=3.2),
            dict(f=0.05, cu=0.48, hw=0.385, hh=0.21, nt=3.3, nb=3.3),
            dict(f=-0.35, cu=0.465, hw=0.37, hh=0.205, nt=3.1, nb=3.2),
            dict(f=-0.62, cu=0.44, hw=0.31, hh=0.18, nt=2.8, nb=3.0),
        ]
        self.tub_stations = st
        tub = loft("Monocoque", st, m=64, material=self.m["paint"], count=90)
        # The cockpit: a well cut deep into the tub, its walls the tub's carbon (the cut's faces take the carbon), from
        # the scuttle's edge just ahead of the wheel back to the bulkhead behind the seat
        cut = loft("cockpit_cut", self.cockpit_outline(), m=48, material=self.m["carbon_matte"], count=40)
        boolean_cut(tub, cut)
        box_uv(tub)
        self.add(tub)
        self.cockpit_interior()

    def cockpit_outline(self):
        """The cockpit opening as loft stations: its half width at each f, from the floor (u 0.30) to above the tub"""
        rows = [(0.47, 0.05), (0.43, 0.17), (0.34, 0.22), (0.20, 0.245), (-0.10, 0.25), (-0.30, 0.21), (-0.38, 0.08)]
        return [dict(f=f, cu=0.62, hw=hw, hh=0.32, nt=2.4 if hw < 0.1 else 3.2, nb=4) for f, hw in rows]

    def tub_top(self, f, l):
        """The tub's upper surface height at (f, l), from its stations"""
        st = self.tub_stations
        for a, b in zip(st, st[1:]):
            if b["f"] <= f <= a["f"]:
                t = (f - a["f"]) / (b["f"] - a["f"])
                k = {key: a[key] + (b[key] - a[key]) * t for key in ("cu", "hw", "hh", "nt")}
                x = min(abs(l) / k["hw"], 0.999)
                return k["cu"] + k["hh"] * (1 - x ** k["nt"]) ** (1 / k["nt"])
        return st[-1]["cu"]

    def cockpit_interior(self):
        """What the driver sits in: the seat shell, the padded rim round the opening, the headrest round the helmet,
        and the steering column from the wheel to the front bulkhead"""
        m = self.m
        if "pad" not in m:
            m["pad"] = material("Cockpit_Pad", (20, 21, 24), roughness=1.0)
        # the seat: a moulded shell filling the floor of the well, its back rising behind the driver
        seat = loft("Seat", [
            dict(f=0.30, cu=0.33, hw=0.17, hh=0.03, nt=3, nb=3),
            dict(f=0.05, cu=0.34, hw=0.21, hh=0.05, nt=3, nb=3),
            dict(f=-0.16, cu=0.38, hw=0.22, hh=0.08, nt=3, nb=3),
            dict(f=-0.26, cu=0.48, hw=0.2, hh=0.16, nt=3, nb=3),
            dict(f=-0.34, cu=0.52, hw=0.17, hh=0.2, nt=3, nb=3),
        ], m=32, material=m["seat"], count=20)
        self.add(seat)
        # the padded rim along the opening's edge, sitting on the tub's top surface
        outline = [(f, hw) for f, hw in [(0.47, 0.05), (0.43, 0.17), (0.34, 0.22), (0.20, 0.245), (-0.10, 0.25),
                                          (-0.30, 0.21), (-0.38, 0.08)]]
        loop = [(f, hw + 0.012, self.tub_top(f, hw + 0.02) - 0.004) for f, hw in outline]
        path = loop + [(f, -l, u) for f, l, u in reversed(loop)] + [loop[0]]
        self.add(sweep("CockpitRim", path, 0.02, m["pad"], m=12, caps=False))
        # the headrest: side pads either side of the helmet and a pad behind it, standing on the rim
        for sd in (1, -1):
            self.add(loft(f"Headrest{'L' if sd > 0 else 'R'}", [
                dict(f=0.0, cl=0.2 * sd, cu=0.70, hw=0.04, hh=0.04, nt=2.4, nb=3),
                dict(f=-0.12, cl=0.2 * sd, cu=0.73, hw=0.05, hh=0.07, nt=2.6, nb=3),
                dict(f=-0.30, cl=0.18 * sd, cu=0.72, hw=0.05, hh=0.07, nt=2.6, nb=3),
            ], m=24, material=m["pad"], count=12))
        self.add(loft("HeadrestBack", [
            dict(f=-0.25, cu=0.69, hw=0.15, hh=0.07, nt=3, nb=3),
            dict(f=-0.34, cu=0.70, hw=0.16, hh=0.08, nt=3, nb=3),
        ], m=24, material=m["pad"], count=6))
        # the steering column, from behind the wheel's hub to the bulkhead under the scuttle, and its mount there
        self.add(sweep("SteeringColumn", [(0.39, 0.0, 0.655), (0.50, 0.0, 0.62)], 0.018, m["carbon_matte"], m=16,
                       smooth_path=False))
        self.add(box("ColumnMount", 0.49, 0.53, -0.05, 0.05, 0.58, 0.66, m["carbon_matte"], bevel=0.008))

    def engine_cover(self):
        g = self.s["body"]
        hoop = g.get("rollHoopHeight", 0.97)
        st = [
            dict(f=0.02, cu=hoop - 0.27, hw=0.10, hh=0.10, nt=2.2, nb=2.4),
            dict(f=-0.18, cu=hoop - 0.18, hw=0.13, hh=0.17, nt=2.3, nb=2.6),
            dict(f=-0.42, cu=hoop - 0.17, hw=0.16, hh=0.17, nt=2.4, nb=2.8),
            dict(f=-0.75, cu=hoop - 0.29, hw=0.21, hh=0.20, nt=2.6, nb=3.0),
            dict(f=-1.10, cu=0.55, hw=0.205, hh=0.17, nt=2.6, nb=3.0),
            dict(f=-1.45, cu=0.45, hw=0.15, hh=0.12, nt=2.5, nb=3.0),
            dict(f=-1.80, cu=0.36, hw=0.10, hh=0.08, nt=2.4, nb=2.8),
            dict(f=-2.02, cu=0.33, hw=0.06, hh=0.05, nt=2.2, nb=2.4),
        ]
        self.add(loft("EngineCover", st, m=56, material=self.m["paint"], count=80))
        # airbox inlet above the driver's head, and the T-camera on the hoop
        self.add(loft("Airbox", [
            dict(f=-0.03, cu=hoop - 0.10, hw=0.075, hh=0.06, nt=2.2, nb=2.2),
            dict(f=-0.02, cu=hoop - 0.10, hw=0.068, hh=0.053, nt=2.2, nb=2.2),
        ], m=32, material=self.m["inlet"], count=0))
        self.add(loft("AirboxLip", [
            dict(f=-0.02, cu=hoop - 0.10, hw=0.085, hh=0.07, nt=2.2, nb=2.2),
            dict(f=-0.05, cu=hoop - 0.10, hw=0.09, hh=0.075, nt=2.2, nb=2.2),
        ], m=32, material=self.m["accent"], count=0))
        self.add(box("TCam", -0.16, -0.30, -0.045, 0.045, hoop, hoop + 0.05, self.m["black"], bevel=0.008))
        # shark fin
        fin = plate("SharkFin", [(-0.50, hoop - 0.02), (-0.80, hoop - 0.06), (-1.55, 0.62), (-1.62, 0.50),
                                 (-1.10, 0.62), (-0.70, hoop - 0.15)], 0.006, 0.0, self.m["paint"])
        self.add(fin)

    def sidepods(self):
        g = self.s["body"]
        under = g.get("undercut", 0.35)
        for side in (1, -1):
            st = [
                dict(f=0.66, cl=0.52, cu=0.45, hw=0.155, hh=0.135, nt=3.0, nb=2.2, fb=under * 0.4),
                dict(f=0.52, cl=0.565, cu=0.445, hw=0.19, hh=0.16, nt=3.2, nb=2.0, fb=under * 0.4),
                dict(f=0.15, cl=0.585, cu=0.43, hw=0.205, hh=0.17, nt=3.2, nb=1.8, tb=0.12, fb=under * 0.5),
                dict(f=-0.30, cl=0.54, cu=0.39, hw=0.195, hh=0.155, nt=3.0, nb=1.9, tb=0.18, fb=under * 0.4),
                dict(f=-0.72, cl=0.42, cu=0.33, hw=0.155, hh=0.115, nt=2.8, nb=2.2, tb=0.15),
                dict(f=-1.10, cl=0.29, cu=0.29, hw=0.10, hh=0.08, nt=2.6, nb=2.4),
                dict(f=-1.45, cl=0.18, cu=0.27, hw=0.05, hh=0.045, nt=2.4, nb=2.4),
            ]
            for s in st:
                s["cl"] *= side
            name = "Sidepod_L" if side > 0 else "Sidepod_R"
            self.add(loft(name, st, m=56, material=self.m["paint"], count=70))
            # inlet: a dark mouth set just inside the sidepod's front face, outlined by a thin accent pinstripe
            mouth = dict(f=0.664, cl=0.52 * side, cu=0.465, hw=0.13, hh=0.088, nt=3.6, nb=2.8)
            self.add(loft(f"Inlet_{'L' if side > 0 else 'R'}", [mouth, dict(mouth, f=0.655, hw=0.12, hh=0.08)], m=48,
                          material=self.m["inlet"], count=0))
            ring = [(0.6665, 0.52 * side + l, 0.465 + u) for l, u in geom.superellipse(0.137, 0.094, 3.6, 2.8, 48)]
            self.add(sweep(f"InletPin_{'L' if side > 0 else 'R'}", ring + ring[:1], 0.0045, self.m["accent"], m=8,
                           smooth_path=False, caps=False))

    def floor(self):
        # floor plan, the plank and the floor edge
        outline = [(1.20, 0.30), (1.05, 0.52), (0.70, 0.74), (0.0, 0.80), (-0.80, 0.78), (-1.15, 0.62),
                   (-1.15, -0.62), (-0.80, -0.78), (0.0, -0.80), (0.70, -0.74), (1.05, -0.52), (1.20, -0.30)]
        self.add(plate_h("Floor", outline, 0.014, 0.055, self.m["carbon_matte"]), uv_carbon=True)
        self.add(plate_h("Plank", [(1.0, 0.15), (-1.1, 0.15), (-1.1, -0.15), (1.0, -0.15)], 0.012, 0.042,
                         self.m["carbon_matte"]), uv_carbon=True)
        for side in (1, -1):
            edge = [(0.70, 0.745 * side, 0.07), (0.0, 0.805 * side, 0.075), (-0.80, 0.785 * side, 0.075), (-1.12, 0.63 * side, 0.08)]
            self.add(sweep(f"FloorEdge_{side}", edge, 0.018, self.m["carbon"], m=12, section=ellipse_section(0.6)), uv_carbon=True)
            # floor fences ahead of the sidepods
            for k, lat in enumerate((0.30, 0.38, 0.46)):
                fence = [(1.18 - k * 0.04, 0.062), (0.75, 0.062), (0.75, 0.20 - k * 0.02), (1.05 - k * 0.04, 0.13)]
                self.add(plate(f"Fence_{side}_{k}", fence, 0.006, lat * side, self.m["carbon"]), uv_carbon=True)
        # diffuser: a roof that sweeps up behind the rear axle, its fences and side walls
        self.add(loft("DiffuserRoof", [
            dict(f=-1.12, cu=0.065, hw=0.50, hh=0.008, nt=6, nb=6),
            dict(f=-1.45, cu=0.11, hw=0.52, hh=0.008, nt=6, nb=6),
            dict(f=-1.80, cu=0.21, hw=0.54, hh=0.008, nt=6, nb=6),
            dict(f=-2.05, cu=0.31, hw=0.55, hh=0.008, nt=6, nb=6),
        ], m=24, material=self.m["carbon_matte"], count=30), uv_carbon=True)
        for lat in (-0.55, -0.32, -0.12, 0.12, 0.32, 0.55):
            prof = [(-1.15, 0.055), (-1.45, 0.06), (-2.05, 0.06), (-2.05, 0.31 + 0.01), (-1.80, 0.215), (-1.45, 0.115), (-1.15, 0.07)]
            self.add(plate(f"DiffFence_{lat:+.2f}", prof, 0.006, lat, self.m["carbon"]), uv_carbon=True)
        # crash structure and rain light
        self.add(box("RearCrash", -1.98, -2.20, -0.055, 0.055, 0.27, 0.36, self.m["carbon"], bevel=0.01), uv_carbon=True)
        self.add(box("RainLight", -2.20, -2.215, -0.045, 0.045, 0.285, 0.345, self.m["rain"], bevel=0.004))
        # exhaust
        self.add(sweep("Exhaust", [(-1.85, 0.0, 0.43), (-2.02, 0.0, 0.42), (-2.12, 0.0, 0.415)], 0.034, self.m["metal"], m=24))
        self.add(sweep("ExhaustBore", [(-2.10, 0.0, 0.415), (-2.125, 0.0, 0.415)], 0.026, self.m["inlet"], m=24))

    def front_wing(self):
        fw = self.s["frontWing"]
        span = fw.get("halfSpan", 0.88)
        lift = fw.get("tipRise", 0.18)

        def stations(le_f, base_u, chord, aoa, l0=0.0, rise=1.0, chord_tip=None):
            out = []
            for k in range(-8, 9):
                l = span * k / 8
                if abs(l) < l0:
                    continue
                x = abs(l) / span
                out.append(dict(l=l, f=le_f - 0.05 * x * x, u=base_u + lift * rise * x ** 2.2,
                                chord=chord + ((chord_tip or chord) - chord) * x, aoa=aoa + 8 * x))
            return out

        self.add(wing("FW_Main", stations(3.06, 0.085, 0.30, 3.0), self.m["carbon"], camber=0.05, thick=0.10), uv_carbon=True)
        self.add(wing("FW_Flap1", stations(2.78, 0.125, 0.18, 14, rise=1.05), self.m["carbon"], camber=0.07, thick=0.09), uv_carbon=True)
        self.add(wing("FW_Flap2", stations(2.62, 0.165, 0.145, 24, l0=0.18, rise=1.1), self.m["accent"], camber=0.07, thick=0.09))
        self.add(wing("FW_Flap3", stations(2.50, 0.205, 0.115, 34, l0=0.22, rise=1.12), self.m["carbon"], camber=0.07, thick=0.09), uv_carbon=True)
        for side in (1, -1):
            ep = [(3.10, 0.045), (3.11, 0.13), (3.03, 0.24), (2.86, 0.33), (2.62, 0.385), (2.44, 0.39), (2.40, 0.33),
                  (2.47, 0.20), (2.58, 0.10), (2.70, 0.045)]
            self.add(plate(f"FW_Endplate_{side}", ep, 0.008, (span + 0.006) * side, self.m["paint"]))
            # the endplate's lower footplate, curling inwards
            self.add(sweep(f"FW_Foot_{side}", [(3.06, (span - 0.005) * side, 0.05), (2.80, (span - 0.02) * side, 0.045),
                                               (2.62, (span - 0.06) * side, 0.05)], 0.012, self.m["carbon"], m=10,
                           section=ellipse_section(0.35), roll_up=True), uv_carbon=True)
        # camera pods on the nose's flanks
        for side in (1, -1):
            self.add(loft(f"NoseCam_{side}", [
                dict(f=2.36, cl=0.152 * side, cu=0.300, hw=0.006, hh=0.006, nt=2, nb=2),
                dict(f=2.32, cl=0.158 * side, cu=0.302, hw=0.022, hh=0.018, nt=2.2, nb=2.2),
                dict(f=2.16, cl=0.165 * side, cu=0.32, hw=0.024, hh=0.02, nt=2.2, nb=2.2),
                dict(f=2.12, cl=0.165 * side, cu=0.322, hw=0.012, hh=0.012, nt=2, nb=2),
            ], m=20, material=self.m["black"], count=10))
        # nose meets the mainplane
        self.add(loft("NoseTip", [
            dict(f=3.08, cu=0.115, hw=0.06, hh=0.03, nt=2.2, nb=2.2),
            dict(f=2.90, cu=0.15, hw=0.075, hh=0.042, nt=2.2, nb=2.2),
        ], m=32, material=self.m["paint"], count=8))

    def rear_wing(self):
        rw = self.s["rearWing"]
        span = rw.get("halfSpan", 0.46)
        top = rw.get("height", 0.80)

        def stations(le_f, u, chord, aoa, spoon=0.03):
            out = []
            for k in range(-6, 7):
                l = span * k / 6
                x = abs(l) / span
                out.append(dict(l=l, f=le_f, u=u + spoon * (1 - x * x), chord=chord, aoa=aoa))
            return out

        mc, fc = rw.get("mainChord", 0.30), rw.get("flapChord", 0.19)
        self.add(wing("RW_Main", stations(-2.02, top - 0.04, mc, 9), self.m["carbon"], camber=0.07, thick=0.11), uv_carbon=True)
        self.add(wing("RW_Flap", stations(-2.02 - mc * 0.73, top + 0.05, fc, rw.get("flapAoa", 30), spoon=0.02), self.m["accent"],
                      camber=0.07, thick=0.09))
        self.add(wing("BeamWing_1", stations(-1.98, 0.43, 0.17, 8, spoon=0.0), self.m["carbon"], camber=0.05, thick=0.10), uv_carbon=True)
        self.add(wing("BeamWing_2", stations(-2.13, 0.48, 0.12, 20, spoon=0.0), self.m["carbon"], camber=0.05, thick=0.10), uv_carbon=True)
        for side in (1, -1):
            ep = [(-1.99, 0.62), (-1.97, top + 0.06), (-2.03, top + 0.14), (-2.16, top + 0.17), (-2.40, top + 0.15),
                  (-2.44, top + 0.06), (-2.40, top - 0.08), (-2.28, 0.62), (-2.14, 0.58)]
            self.add(plate(f"RW_Endplate_{side}", ep, 0.008, (span + 0.006) * side, self.m["paint"]))
        # swan-neck pylon from the crash structure up over the mainplane
        pylon = [(-1.90, 0.36), (-2.05, 0.38), (-2.18, 0.60), (-2.16, top + 0.04), (-2.08, top + 0.05),
                 (-2.06, 0.62), (-1.96, 0.44)]
        self.add(plate("RW_Pylon", pylon, 0.014, 0.0, self.m["carbon"]), uv_carbon=True)

    def halo(self):
        h = self.s["body"].get("haloHeight", 0.905)
        mat = self.m["paint"]
        self.add(sweep("Halo_Pillar", [(0.70, 0.0, 0.67), (0.66, 0.0, 0.78), (0.60, 0.0, h - 0.01)], 0.026, mat, m=20))
        for side in (1, -1):
            path = [(0.60, 0.0, h), (0.50, 0.17 * side, h + 0.01), (0.30, 0.275 * side, h + 0.01), (0.05, 0.30 * side, h),
                    (-0.14, 0.28 * side, h - 0.03), (-0.24, 0.25 * side, h - 0.11), (-0.28, 0.245 * side, 0.70)]
            self.add(sweep(f"Halo_{side}", path, 0.024, mat, m=20))
        # headrest pads around the helmet
        for side in (1, -1):
            self.add(loft(f"Headrest_{side}", [
                dict(f=0.15, cl=0.205 * side, cu=0.675, hw=0.035, hh=0.04),
                dict(f=-0.10, cl=0.20 * side, cu=0.69, hw=0.05, hh=0.055),
                dict(f=-0.28, cl=0.16 * side, cu=0.70, hw=0.06, hh=0.06),
            ], m=24, material=self.m["seat"], count=12))

    def driver(self):
        """A helmet for the preview renders only. In the game a car without a DRIVER node gets the 2026 car's own
        driver at the eye point (extras.cameras.cockpit): its helmet, kept out of the onboard views, and on the
        player's car a figure whose hands hold the steering wheel."""
        lv = self.s["livery"]
        self.preview(loft("Helmet", [
            dict(f=0.10, cu=0.83, hw=0.02, hh=0.02, nt=2, nb=2),
            dict(f=0.07, cu=0.83, hw=0.095, hh=0.10, nt=2, nb=2),
            dict(f=-0.02, cu=0.835, hw=0.13, hh=0.135, nt=2, nb=2),
            dict(f=-0.12, cu=0.83, hw=0.125, hh=0.13, nt=2, nb=2),
            dict(f=-0.17, cu=0.82, hw=0.08, hh=0.09, nt=2, nb=2),
            dict(f=-0.185, cu=0.82, hw=0.02, hh=0.02, nt=2, nb=2),
        ], m=48, material=self.m["helmet"], count=30))
        self.preview(loft("Visor", [
            dict(f=0.085, cu=0.845, hw=0.06, hh=0.03, nt=2.6, nb=2.6),
            dict(f=0.055, cu=0.85, hw=0.115, hh=0.045, nt=2.6, nb=2.6),
            dict(f=0.0, cu=0.855, hw=0.132, hh=0.045, nt=2.6, nb=2.6),
        ], m=40, material=self.m["visor"], count=12))
        self.preview(loft("HelmetStripe", [
            dict(f=0.06, cu=0.91, hw=0.02, hh=0.03, nt=2, nb=2),
            dict(f=-0.05, cu=0.955, hw=0.03, hh=0.02, nt=2, nb=2),
            dict(f=-0.15, cu=0.90, hw=0.025, hh=0.02, nt=2, nb=2),
        ], m=24, material=self.m["third"], count=12))

    def mirrors(self):
        for side in (1, -1):
            self.add(sweep(f"MirrorStalk_{side}", [(0.26, 0.47 * side, 0.60), (0.31, 0.52 * side, 0.68), (0.35, 0.555 * side, 0.725)],
                           0.008, self.m["carbon"], m=10, section=ellipse_section(0.45)), uv_carbon=True)
            self.add(loft(f"Mirror_{side}", [
                dict(f=0.43, cl=0.565 * side, cu=0.735, hw=0.035, hh=0.012, nt=2.2, nb=2.2),
                dict(f=0.40, cl=0.565 * side, cu=0.735, hw=0.068, hh=0.024, nt=3.2, nb=3.2),
                dict(f=0.365, cl=0.565 * side, cu=0.735, hw=0.07, hh=0.026, nt=3.4, nb=3.4),
            ], m=32, material=self.m["paint"], count=10))
            self.add(loft(f"MirrorEdge_{side}", [
                dict(f=0.3655, cl=0.565 * side, cu=0.735, hw=0.072, hh=0.028, nt=3.4, nb=3.4),
                dict(f=0.361, cl=0.565 * side, cu=0.735, hw=0.072, hh=0.028, nt=3.4, nb=3.4),
            ], m=32, material=self.m["accent"], count=0))
            self.add(loft(f"MirrorGlass_{side}", [
                dict(f=0.3612, cl=0.565 * side, cu=0.735, hw=0.062, hh=0.021, nt=3.4, nb=3.4),
                dict(f=0.3605, cl=0.565 * side, cu=0.735, hw=0.062, hh=0.021, nt=3.4, nb=3.4),
            ], m=32, material=self.m["glass"], count=0))

    # ------------------------------------------------------------------ suspension, hubs, wheels
    def corner_points(self, front, side, body=False):
        w = self.s["wheels"]
        fa = w["wheelbase"] / 2 if front else -w["wheelbase"] / 2
        if body:
            fa /= geom.F_SCALE
        half = (w["trackFront"] if front else w["trackRear"]) / 2
        r = w["frontRadius"] if front else w["rearRadius"]
        return fa, half * side, r

    def suspension(self):
        mat = self.m["carbon"]
        sec = ellipse_section(0.32)
        for front in (True, False):
            for side in (1, -1):
                fa, l, r = self.corner_points(front, side, body=True)
                ul = (l - 0.09 * side)       # upright's inboard face
                top = (fa, ul, r + 0.15)
                bot = (fa, ul, r - 0.17)
                if front:
                    pick = [(fa + 0.26, 0.17 * side, 0.53), (fa - 0.22, 0.19 * side, 0.52),
                            (fa + 0.28, 0.13 * side, 0.33), (fa - 0.26, 0.16 * side, 0.33)]
                else:
                    pick = [(fa + 0.30, 0.15 * side, 0.46), (fa - 0.05, 0.12 * side, 0.45),
                            (fa + 0.32, 0.14 * side, 0.27), (fa - 0.10, 0.11 * side, 0.26)]
                tag = ("F" if front else "R") + ("L" if side > 0 else "R")
                self.add(sweep(f"Wish_{tag}_UF", [pick[0], top], 0.019, mat, m=12, section=sec, smooth_path=False, roll_up=True), uv_carbon=True)
                self.add(sweep(f"Wish_{tag}_UR", [pick[1], top], 0.019, mat, m=12, section=sec, smooth_path=False, roll_up=True), uv_carbon=True)
                self.add(sweep(f"Wish_{tag}_LF", [pick[2], bot], 0.019, mat, m=12, section=sec, smooth_path=False, roll_up=True), uv_carbon=True)
                self.add(sweep(f"Wish_{tag}_LR", [pick[3], bot], 0.019, mat, m=12, section=sec, smooth_path=False, roll_up=True), uv_carbon=True)
                rod_in = (fa - 0.12, 0.20 * side, 0.60) if front else (fa + 0.15, 0.10 * side, 0.30)
                rod_out = (fa, ul, r - 0.12) if front else (fa, ul, r + 0.12)
                self.add(sweep(f"Pushrod_{tag}", [rod_in, rod_out], 0.014, mat, m=12, section=sec, smooth_path=False, roll_up=True), uv_carbon=True)
                track = [(fa - 0.10, 0.18 * side, 0.42), (fa - 0.10, ul, r + 0.02)] if front else \
                        [(fa - 0.15, 0.13 * side, 0.36), (fa - 0.10, ul, r + 0.0)]
                self.add(sweep(f"TrackRod_{tag}", track, 0.012, mat, m=12, section=sec, smooth_path=False, roll_up=True), uv_carbon=True)

    def wheel(self, front, side):
        scale, geom.F_SCALE = geom.F_SCALE, 1.0
        try:
            self._wheel(front, side)
        finally:
            geom.F_SCALE = scale

    def _wheel(self, front, side):
        w = self.s["wheels"]
        fa, l, R = self.corner_points(front, side)
        width = w["frontWidth"] if front else w["rearWidth"]
        rim_r = w["rimRadius"]
        hw = width / 2
        key = ("L" if side > 0 else "R") + ("F" if front else "R")
        name = f"WHEEL_{key}"
        o = side  # outward along +l for the left wheels
        centre = (fa, l, R)
        # tyre: a profile round from the inner bead, over the tread, to the outer bead
        prof = [
            (rim_r + 0.014, -hw * 0.90), (R - 0.085, -hw * 1.00), (R - 0.035, -hw * 0.985), (R - 0.010, -hw * 0.92),
            (R, -hw * 0.75), (R + 0.0015, -hw * 0.3), (R + 0.002, 0.0), (R + 0.0015, hw * 0.3), (R, hw * 0.75),
            (R - 0.010, hw * 0.92), (R - 0.035, hw * 0.985), (R - 0.085, hw * 1.00), (rim_r + 0.014, hw * 0.90),
        ]
        tyre = lathe(f"{name}_TYRE", [(r, a) for r, a in prof], (0, 0, 0), m=96, material=self.m["tyre"], axis_sign=o)
        # sidewall branding on the outer wall
        sw = self.sidewall_ring(f"{name}_SIDEWALL", rim_r + 0.03, R - 0.05, hw * 1.003 * o, o)
        # rim: barrel, outer lip and a dished ten-spoke face
        rim_prof = [(rim_r - 0.004, -hw * 0.92), (rim_r - 0.006, hw * 0.60), (rim_r - 0.004, hw * 0.88),
                    (rim_r + 0.012, hw * 0.90), (rim_r + 0.012, hw * 0.94), (rim_r - 0.012, hw * 0.95)]
        rim = lathe(f"{name}_RIM", rim_prof, (0, 0, 0), m=96, material=self.m["rim"], axis_sign=o)
        parts = [tyre, sw, rim]
        lip = lathe(f"{name}_RIMLIP", [(rim_r + 0.013, hw * 0.935), (rim_r - 0.002, hw * 0.945)], (0, 0, 0), m=96,
                    material=self.m["rim_accent"], axis_sign=o)
        parts.append(lip)
        for k in range(10):
            t = 2 * math.pi * k / 10
            a0, a1 = 0.045, rim_r - 0.01
            p0 = (a0 * math.cos(t), hw * 0.50 * o, a0 * math.sin(t))
            pm = ((a0 + a1) / 2 * math.cos(t + 0.06), hw * 0.66 * o, (a0 + a1) / 2 * math.sin(t + 0.06))
            p1 = (a1 * math.cos(t + 0.10), hw * 0.80 * o, a1 * math.sin(t + 0.10))
            parts.append(sweep(f"{name}_SPOKE{k}", [p0, pm, p1], 0.016, self.m["rim"], m=8, section=ellipse_section(0.55)))
        parts.append(lathe(f"{name}_BACK", [(0.0, hw * 0.40), (rim_r - 0.006, hw * 0.40)], (0, 0, 0), m=48,
                           material=self.m["rim_dark"], axis_sign=o))
        if w.get("covers"):
            # 2022-25 wheel covers: a disc over the outer rim face
            parts.append(lathe(f"{name}_COVER", [(0.0, hw * 0.93), (0.07, hw * 0.925), (rim_r + 0.006, hw * 0.92)], (0, 0, 0),
                               m=72, material=self.m["cover"], axis_sign=o))
        parts.append(lathe(f"{name}_NUT", [(0.0, hw * 0.62), (0.05, hw * 0.60), (0.05, hw * 0.48), (0.0, hw * 0.46)], (0, 0, 0),
                           m=6, material=self.m["rim_accent"], axis_sign=o, sharp_deg=20))
        parts.append(lathe(f"{name}_DISC", [(0.09, -0.02), (0.17, -0.02), (0.17, 0.015), (0.09, 0.015)], (0, 0, 0), m=48,
                           material=self.m["disc"], axis_sign=o))
        self.wheels[key[0] + key[1]] = (centre, parts)
        # hub (upright, brake duct): steered, not spun
        duct = lathe(f"HUB_{key}_DUCT", [(0.0, -hw * 0.55), (0.20, -hw * 0.55), (0.205, -hw * 0.05), (0.19, 0.0), (0.0, 0.0)],
                     (0, 0, 0), m=40, material=self.m["carbon"], axis_sign=o)
        box_uv(duct)
        hub = [duct]
        if front and w.get("winglets"):
            # wheel-wake deflector over the front tyre, steered with it
            st = [dict(l=o * (hw * k), f=0.10, u=R + 0.05 + 0.01 * k, chord=0.15, aoa=14 + 6 * k) for k in (-0.9, -0.3, 0.3, 0.9)]
            wl = wing(f"HUB_{key}_WINGLET", st, self.m["carbon"], camber=0.06, thick=0.08)
            box_uv(wl)
            hub.append(wl)
        for p in [*parts, *hub]:
            p.location = (centre[1], -centre[0], centre[2])
        self.hubs[key] = (centre, hub)

    def sidewall_ring(self, name, r0, r1, a, o, m=128):
        verts, faces, uvs = [], [], []
        for i in range(m + 1):
            t = 2 * math.pi * i / m
            for r in (r0, r1):
                verts.append((r * math.cos(t), a, r * math.sin(t)))
        for i in range(m):
            p = i * 2
            faces.append((p, p + 2, p + 3, p + 1) if o > 0 else (p, p + 1, p + 3, p + 2))
        obj = make_mesh(name, verts, faces, self.m["sidewall"], sharp_deg=None)
        me = obj.data
        uv = me.uv_layers["UVMap"].data
        for poly in me.polygons:
            for li in poly.loop_indices:
                vi = me.loops[li].vertex_index
                i, k = divmod(vi, 2)
                uv[li].uv = ((i / m) * (1 if o > 0 else -1), k)
        return obj

    def steering_wheel(self):
        """An F1 wheel the game brings to life: its screen is an `INT_DISPLAY` mesh (steering-display.ts draws the live
        dash page on it, 1.72 : 1) and its 15 shift lights are `STEER_LED_xx` nodes the CAR node's `revLeds` extras
        list (ported-wheel-dash.ts lights each in its colour from its rpm, blinking past the last).
        The wheel faces the driver: its front face is at the smaller f."""
        lv = self.s["livery"]
        # a closed car moves it to its driver's seat (build_gt.py)
        c = getattr(self, "_steer_centre_override", (0.36, 0.0, 0.66))
        cf, cl, cu = c
        face = cf - 0.017
        m = self.m
        if "wheel_screen" not in m:
            m["wheel_screen"] = material("INT_DISPLAY", (4, 5, 7), roughness=0.2)
            m["led"] = material("Wheel_LED", (22, 22, 26), roughness=0.3)
            m["grip"] = material("Wheel_Grip", (24, 24, 27), roughness=0.95)
        parts = []
        # the body: a carbon yoke, flat top and bottom, the grips' necks at its ends
        body = loft("STEER_Body", [
            dict(f=cf + 0.016, cu=cu, hw=0.115, hh=0.058, nt=3.5, nb=3.5),
            dict(f=cf, cu=cu, hw=0.125, hh=0.066, nt=4, nb=4),
            dict(f=cf - 0.016, cu=cu, hw=0.12, hh=0.062, nt=3.8, nb=3.8),
        ], m=48, material=m["carbon"], count=12)
        box_uv(body)
        parts.append(body)
        # the grips, moulded rubber, swept round at each end
        for sd in (1, -1):
            parts.append(sweep(f"STEER_Grip{'L' if sd > 0 else 'R'}", [
                (cf, 0.105 * sd, cu - 0.075), (cf - 0.008, 0.135 * sd, cu - 0.035), (cf - 0.01, 0.142 * sd, cu + 0.01),
                (cf - 0.006, 0.13 * sd, cu + 0.05), (cf, 0.105 * sd, cu + 0.07)], 0.019, m["grip"], m=14))
            # the shift paddle behind each grip
            parts.append(box(f"STEER_Paddle{'L' if sd > 0 else 'R'}", cf + 0.03, cf + 0.024, 0.05 * sd, 0.15 * sd,
                             cu - 0.01, cu + 0.05, m["carbon_matte"], bevel=0.003))
            # rotaries and buttons either side of the screen
            for k, (dl, du, col) in enumerate([(0.085, 0.035, "accent"), (0.085, -0.002, "third"), (0.085, -0.04, "accent"),
                                               (0.06, -0.048, "third")]):
                parts.append(sweep(f"STEER_Rotary{'L' if sd > 0 else 'R'}{k}", [(face + 0.002, dl * sd, cu + du),
                                   (face - 0.007, dl * sd, cu + du)], 0.0075, m[col], m=18, smooth_path=False))
            # two buttons each side under the screen, clear of it and of the lights
            for k, (l0, l1) in enumerate(((0.012, 0.028), (0.034, 0.05))):
                parts.append(box(f"STEER_Button{'L' if sd > 0 else 'R'}{k}", face, face - 0.005, l0 * sd, l1 * sd,
                                 cu - 0.047, cu - 0.035, m["accent" if k == 0 else "third"], bevel=0.002))
        # the quick-release hub behind the wheel, turning with it, meeting the column
        parts.append(sweep("STEER_Hub", [(cf + 0.012, 0.0, cu), (cf + 0.032, 0.0, cu - 0.003)], 0.026, m["black"], m=20,
                           smooth_path=False))
        # the screen: 110 x 64 mm, just proud of the face
        screen = box("STEER_DISPLAY", face, face - 0.002, -0.055, 0.055, cu - 0.026, cu + 0.038, m["wheel_screen"])
        # 15 shift lights along the top edge, all blinking at the shift point
        leds, table = [], []
        # the shift lights of the car's vehicle model (rev-range.ts revRangeFor)
        lo, hi = getattr(self, "_rev_override", None) or {"lc26": (10500, 12350), "lc25": (10200, 12050)}[self.s.get("vehicleModel", "lc26")]
        for k in range(15):
            l = 0.063 - k * 0.009
            led = box(f"STEER_LED_{k + 1:02d}", face + 0.001, face - 0.004, l - 0.0035, l + 0.0035, cu + 0.046, cu + 0.054,
                      m["led"], bevel=0.0012)
            leds.append(led)
            # the HUD's bands (rev-range.ts revLedBand: 5 green, 5 yellow, 3 red, 2 shift) and its count of lit lights
            colour = (0.05, 1.0, 0.15) if k < 5 else (1.0, 0.75, 0.0) if k < 10 else (1.0, 0.06, 0.04) if k < 13 else (0.2, 0.4, 1.0)
            table.append({"node": led.name, "rpm": round(lo + (hi - lo) * (k + 0.5) / 15), "color": list(colour)})
        self.rev_leds = {"leds": table, "blinkRpm": hi, "blinkHz": 6}
        if cl:
            # built on the centreline, then moved to the seat
            for o in [*parts, screen, *leds]:
                o.location.x += cl
        self.steer_centre = c
        self.steer_parts = parts
        self.steer_live = [screen, *leds]

    # ------------------------------------------------------------------ livery decals
    def decal(self, name, image, target, centre, size, axis, reading, offset=0.0025, segs=(48, 12)):
        """A decal shrink-wrapped onto `target`: a grid `size` (w along `reading`, h up the surface) centred at `centre`
        (f, l, u), pushed onto the surface along -`axis` (the surface's outward normal)"""
        mat = material(f"Decal_{name}", texture=image, alpha_tex=True, roughness=0.3, coat=1.0)
        w, h = size
        nu, nv = segs
        ax = [float(v) for v in axis]
        rd = [float(v) for v in reading]
        up = [ax[1] * rd[2] - ax[2] * rd[1], ax[2] * rd[0] - ax[0] * rd[2], ax[0] * rd[1] - ax[1] * rd[0]]
        verts, uvs = [], []
        for j in range(nv + 1):
            for i in range(nu + 1):
                a = (i / nu - 0.5) * w
                b = (j / nv - 0.5) * h
                p = [centre[k] + rd[k] * a + up[k] * b + ax[k] * 0.06 for k in range(3)]
                verts.append(tuple(p))
                uvs.append((i / nu, j / nv))
        faces = [(j * (nu + 1) + i, j * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i)
                 for j in range(nv) for i in range(nu)]
        obj = make_mesh(f"Decal_{name}", verts, faces, mat, sharp_deg=None)
        me = obj.data
        uvl = me.uv_layers["UVMap"].data
        for poly in me.polygons:
            for li in poly.loop_indices:
                uvl[li].uv = uvs[me.loops[li].vertex_index]
        sw = obj.modifiers.new("wrap", "SHRINKWRAP")
        sw.target = target
        sw.wrap_method = "PROJECT"
        sw.use_project_x, sw.use_project_y, sw.use_project_z = False, False, False
        sw.use_negative_direction = True
        sw.use_positive_direction = True
        sw.offset = offset
        geom.apply_modifiers(obj)
        self.decals.append(name)
        self.body_parts.append(obj)
        return obj

    def livery(self):
        lv = self.s["livery"]
        t = self.tex_dir
        word = os.path.join(t, "wordmark.png")
        textures.decal(word, lv.get("name", "OVERLINE"), fg=tuple(lv["decalText"]))
        sub = os.path.join(t, "publisher.png")
        textures.decal(sub, lv.get("publisher", "DUNGEON & GAMES"), fg=tuple(lv["decalText"]), size=(2048, 256), weight=700)
        num = os.path.join(t, "number.png")
        textures.number_plate(num, lv.get("number", "01"), fg=tuple(lv["primary"]), bg=tuple(lv["accent"]))
        stripe = os.path.join(t, "stripe.png")
        textures.decal(stripe, "█" * 1, fg=tuple(lv["accent"]), size=(512, 64))
        parts = {o.name: o for o in self.body_parts}
        sw_side = os.path.join(t, "swoosh.png")
        textures.swoosh(sw_side, tuple(lv["accent"]) + (255,), tuple(lv["third"]) + (255,))
        louv = os.path.join(t, "louvres.png")
        textures.louvres(louv)
        for side, name in ((1, "Sidepod_L"), (-1, "Sidepod_R")):
            self.decal(f"Swoosh_{side}", sw_side, parts[name], (0.02, 0.76 * side, 0.40), (1.30, 0.34), (0, side, 0), (-side, 0, 0),
                       offset=0.0016, segs=(64, 16))
            self.decal(f"CoverSwoosh_{side}", sw_side, parts["EngineCover"], (-0.95, 0.19 * side, 0.58), (1.05, 0.26),
                       (0, side, 0.15), (-side, 0, 0), offset=0.0016, segs=(64, 16))
            self.decal(f"Louvres_{side}", louv, parts["EngineCover"], (-1.30, 0.15 * side, 0.50), (0.20, 0.15),
                       (0, side, 0.6), (-side, 0, 0), offset=0.0022, segs=(12, 12))
        for side, name in ((1, "Sidepod_L"), (-1, "Sidepod_R")):
            sp = parts[name]
            # wordmark along the sidepod flank, reading front to back as seen from that side
            self.decal(f"SideWord_{side}", word, sp, (0.05, 0.78 * side, 0.45), (0.62, 0.155), (0, side, 0), (-side, 0, 0), offset=0.0032)
            self.decal(f"SidePub_{side}", sub, sp, (-0.40, 0.70 * side, 0.34), (0.40, 0.05), (0, side, 0), (-side, 0, 0))
            ec = parts["EngineCover"]
            self.decal(f"CoverNum_{side}", num, ec, (-0.62, 0.20 * side, 0.74), (0.20, 0.20), (0, side, 0.25), (-side, 0, 0), offset=0.0032)
        mono = parts["Monocoque"]
        self.decal("NoseNum", num, mono, (2.10, 0.0, 0.44), (0.16, 0.16), (0, 0, 1), (0, 1, 0))
        self.decal("NoseStripe", stripe, mono, (1.30, 0.0, 0.62), (1.6, 0.05), (0, 0, 1), (-1, 0, 0), segs=(96, 4))
        self.decal("CoverStripe", stripe, parts["EngineCover"], (-1.0, 0.0, 0.76), (1.5, 0.05), (0, 0, 1), (-1, 0, 0), segs=(96, 4))
        for side in (1, -1):
            ep = parts[f"RW_Endplate_{side}"]
            self.decal(f"RWEnd_{side}", word, ep, (-2.21, 0.474 * side, 0.875), (0.40, 0.10), (0, side, 0), (-side, 0, 0), segs=(16, 4))
            fe = parts[f"FW_Endplate_{side}"]
            self.decal(f"FWEnd_{side}", sub, fe, (2.76, 0.886 * side, 0.255), (0.48, 0.06), (0, side, 0), (-side, 0, 0), segs=(16, 4))

    # ------------------------------------------------------------------ assembly
    def build(self):
        self.make_materials()
        self.monocoque()
        self.engine_cover()
        self.sidepods()
        self.floor()
        self.front_wing()
        self.rear_wing()
        self.halo()
        self.driver()
        self.mirrors()
        self.suspension()
        for front in (True, False):
            for side in (1, -1):
                self.wheel(front, side)
        self.steering_wheel()
        self.livery()
        for o in self.body_parts + self.steer_parts + self.steer_live:
            if o.modifiers:
                geom.apply_modifiers(o)

    def rig(self):
        """Parents everything under the CAR / BODY / STEER / WHEEL_xx / HUB_xx nodes the game reads"""
        coll = bpy.context.scene.collection

        def empty(name, loc=(0, 0, 0), parent=None):
            e = bpy.data.objects.new(name, None)
            coll.objects.link(e)
            e.location = loc
            if parent:
                e.parent = parent
            return e

        bpy.context.view_layer.update()
        car = empty("CAR")
        body = empty("BODY", parent=car)
        decal_parts = [o for o in self.body_parts if o.name.startswith("Decal_")]
        solid = [o for o in self.body_parts if not o.name.startswith("Decal_")]
        for o in [join(solid, "BODY_SHELL"), join(decal_parts, "BODY_DECALS")]:
            o.parent = body
        steer = empty("STEER", to_blender(*self.steer_centre), parent=car)
        bpy.context.view_layer.update()
        merged = join(self.steer_parts, "STEER_WHEEL")
        merged.parent = steer
        merged.matrix_parent_inverse = steer.matrix_world.inverted()
        for o in self.steer_live:
            o.parent = steer
            o.matrix_parent_inverse = steer.matrix_world.inverted()
        car["revLeds"] = self.rev_leds
        wheel_centres, radii, halves = {}, {}, {}
        w = self.s["wheels"]
        for key, (centre, parts) in self.wheels.items():
            side, axle = key[0], key[1]
            node = empty(f"WHEEL_{side}{axle}", to_blender(*centre), parent=car)
            tyre = [p for p in parts if p.name.endswith("_TYRE") or p.name.endswith("_SIDEWALL")]
            rim = [p for p in parts if p not in tyre]
            for p in parts:
                p.location = (0, 0, 0)
            for p in (join(tyre, f"WHEEL_{side}{axle}_TYRE"), join(rim, f"WHEEL_{side}{axle}_RIM")):
                p.parent = node
            front = axle == "F"
            # glTF rig space: x = left, y = up, z = forward
            wheel_centres[f"WHEEL_{side}{axle}"] = [centre[1], centre[2], centre[0]]
            radii[f"{side}{axle}"] = w["frontRadius"] if front else w["rearRadius"]
            halves[f"{side}{axle}"] = (w["frontWidth"] if front else w["rearWidth"]) / 2
        for key, (centre, parts) in self.hubs.items():
            node = empty(f"HUB_{key}", to_blender(*centre), parent=car)
            for p in parts:
                p.parent = node
                p.location = (0, 0, 0)
        car["wheelCentres"] = wheel_centres
        car["tyreRadius"] = radii
        car["tyreHalfWidth"] = halves
        # The views the game places on the car (ported-car-model.ts: extras.cameras), glTF rig space like the wheels.
        # The eye 5.5 cm ahead of where the driver's helmet centre sits, as on the 2026 car
        def cam(f, l, u, pitch, fov):
            return {"pos": [l, u, f * geom.F_SCALE], "pitchDeg": pitch, "fov": fov}
        eye = (0.035, 0.0, 0.83)
        hoop = self.s["body"].get("rollHoopHeight", 0.97)
        car["cameras"] = {
            "cockpit": cam(eye[0], 0.0, eye[2], -5, 58),
            "dash": cam(eye[0] + 0.08, 0.0, eye[2] - 0.02, -22, 58),
            "tcam": cam(-0.23, 0.0, hoop + 0.10, -8, 60),
            "bumper": cam(2.0, 0.0, 0.50, -3, 62),
            "nearChase": cam(-6.0, 0.0, 1.6, -9, 60),
            "farChase": cam(-8.0, 0.0, 2.1, -9, 60),
        }
        car["generator"] = {"spec": self.s["id"], "by": "scripts/cars/overline/build_car.py"}
        self.car = car

    def export(self, path):
        bpy.ops.object.select_all(action="DESELECT")
        for o in self.preview_parts:
            o.hide_set(True)
        bpy.ops.export_scene.gltf(use_visible=True, 
            filepath=path, export_format="GLB", export_extras=True, export_apply=True, export_yup=True,
            export_image_format="AUTO", export_texcoords=True, export_normals=True, export_materials="EXPORT",
        )
        for o in self.preview_parts:
            o.hide_set(False)
        patch_glb(path)

    def stats(self):
        tris = 0
        for o in bpy.data.objects:
            if o.type == "MESH":
                tris += sum(len(p.vertices) - 2 for p in o.data.polygons)
        return tris


# ---------------------------------------------------------------------------------------------------------------------
# Preview renders (Cycles, CPU)
# ---------------------------------------------------------------------------------------------------------------------

def render_previews(out_dir, name, samples=48, res=(1280, 720), hide=()):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX"
    world = bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.55, 0.6, 0.68, 1)
    bg.inputs["Strength"].default_value = 0.55
    # floor
    bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0))
    floor = bpy.context.active_object
    fm = material("Studio_Floor", (52, 56, 64), roughness=0.55)
    floor.data.materials.append(fm)
    # lights: a big soft key, a rim and a fill
    def area(name, loc, rot, size, power):
        d = bpy.data.lights.new(name, "AREA")
        d.size = size
        d.energy = power
        o = bpy.data.objects.new(name, d)
        scene.collection.objects.link(o)
        o.location = loc
        o.rotation_euler = [math.radians(a) for a in rot]
    area("Key", (4, -3, 6), (35, 0, 55), 5, 2400)
    area("Rim", (-5, 4, 4), (-50, 0, -140), 4, 1500)
    area("Top", (0, 0, 7), (0, 0, 0), 6, 900)
    cam_d = bpy.data.cameras.new("Cam")
    cam = bpy.data.objects.new("Cam", cam_d)
    scene.collection.objects.link(cam)
    scene.camera = cam
    target = bpy.data.objects.new("Target", None)
    scene.collection.objects.link(target)
    target.location = (0, 0, 0.45)
    tc = cam.constraints.new("TRACK_TO")
    tc.target = target
    tc.track_axis = "TRACK_NEGATIVE_Z"
    tc.up_axis = "UP_Y"
    views = {
        "front34": ((4.4, -5.6, 1.9), 45),
        "side": ((7.6, 0.0, 0.9), 40),
        "rear34": ((-4.0, 5.2, 2.2), 45),
        "top": ((0.01, 0.0, 9.5), 45),
        "cockpit": ((1.6, -2.4, 1.9), 40),
        # down into the cockpit from above the nose, the preview driver taken out: the seat, rim, headrest, column
        "interior": ((0.75, -1.5, 1.75), 55, (0.0, 0.05, 0.55)),
    }
    paths = []
    for v, (loc, lens, *aim) in views.items():
        cam.location = loc
        target.location = aim[0] if aim else (0, 0, 0.45)
        for o in hide:
            o.hide_render = v == "interior"
        cam_d.lens = lens if v != "top" else 35
        p = os.path.join(out_dir, f"{name}-{v}.png")
        scene.render.filepath = p
        bpy.ops.render.render(write_still=True)
        paths.append(p)
    return paths


def patch_glb(path):
    """Decals as alpha-masked (no sorting against the body they sit on)"""
    import struct
    with open(path, "rb") as fh:
        data = bytearray(fh.read())
    jlen = struct.unpack("<I", data[12:16])[0]
    doc = json.loads(data[20:20 + jlen])
    for m in doc.get("materials", []):
        if m.get("name", "").startswith("Decal_"):
            m["alphaMode"] = "MASK"
            m["alphaCutoff"] = 0.5
    js = json.dumps(doc, separators=(",", ":")).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    rest = data[20 + jlen:]
    out = bytearray(b"glTF") + struct.pack("<II", 2, 12 + 8 + len(js) + len(rest)) + struct.pack("<I", len(js)) + b"JSON" + js + rest
    with open(path, "wb") as fh:
        fh.write(out)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    spec_path = args[0] if args else os.path.join(HERE, "specs", "or26.json")
    with open(spec_path) as fh:
        spec = json.load(fh)
    out_dir = os.path.join(ROOT, spec["outDir"])
    os.makedirs(out_dir, exist_ok=True)
    reset_scene()
    car = Car(spec, out_dir)
    car.build()
    car.rig()
    glb = os.path.join(out_dir, f"{spec['id']}.glb")
    car.export(glb)
    # meshopt-compressed, as every car the game loads (scripts/cars/compress-car-glb.mjs)
    import subprocess
    if os.environ.get("NO_COMPRESS") != "1": subprocess.run(["node", os.path.join(ROOT, "scripts", "cars", "compress-car-glb.mjs"), glb], check=True, cwd=ROOT,
                   stdout=subprocess.DEVNULL)
    print(f"{spec['id']}: {car.stats():,} triangles, {len(car.decals)} decals -> {os.path.relpath(glb, ROOT)} "
          f"({os.path.getsize(glb) / 1e6:.1f} MB)")
    if "--render" in sys.argv:
        prev = os.path.join(HERE, ".previews")
        os.makedirs(prev, exist_ok=True)
        for p in render_previews(prev, spec["id"], samples=int(os.environ.get("SAMPLES", "32")),
                                hide=car.preview_parts):
            print("render:", os.path.relpath(p, ROOT))


if __name__ == "__main__":
    main()
