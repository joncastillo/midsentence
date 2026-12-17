"""Glass-and-wood home office with a dim stormy forest outside, built from code (Blender 5.x, Cycles).

    blender -b -P scripts/blender/office.py -- --out data/background/test.png [--samples 48] [--res 1280x720] [--seed 1]

First pass: one still to judge the look. Animation (camera drift, rain, trees, lightning) is added once the still is right.
"""
from __future__ import annotations

import math
import random
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
opts = {"--out": "//test.png", "--samples": "48", "--res": "1280x720", "--seed": "1", "--view": "room", "--frames": "0", "--blocks": "0", "--cpu": "0"}
for i in range(0, len(argv) - 1, 2):
    opts[argv[i]] = argv[i + 1]
random.seed(int(opts["--seed"]))

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def mat(name, color, rough=0.5, metal=0.0, **extra):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    for k, v in extra.items():
        b.inputs[k.replace("_", " ")].default_value = v
    return m


def wood(name, tint=(0.36, 0.2, 0.09), scale=4.0, rough=0.42, stretch=14.0, vertical=False):
    """Procedural wood: stretched wave rings over noise, mixed between two browns."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    coord = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scale * 5, scale * 5, scale * 0.35) if vertical else (scale * 5, scale * 0.35, scale * 5)
    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.wave_type = "RINGS"
    wave.inputs["Scale"].default_value = 3.0
    wave.inputs["Distortion"].default_value = 2.5
    wave.inputs["Detail"].default_value = 2.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*[c * 0.55 for c in tint], 1)
    ramp.color_ramp.elements[1].color = (*[min(1, c * 1.25) for c in tint], 1)
    nt.links.new(coord.outputs["Object"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], wave.inputs["Vector"])
    nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = rough
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.15
    nt.links.new(wave.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def box(name, loc, size, material, bevel=0.01):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.object
    o.name = name
    o.scale = (size[0] / 2, size[1] / 2, size[2] / 2)
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        bv = o.modifiers.new("bevel", "BEVEL")
        bv.width = bevel
        bv.segments = 2
    o.data.materials.append(material)
    return o


def cyl(name, loc, r, h, material, verts=24, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=h, location=loc, rotation=rot)
    o = bpy.context.object
    o.name = name
    o.data.materials.append(material)
    return o


# ---------- materials
oak = wood("oak", (0.42, 0.25, 0.12))
walnut = wood("walnut", (0.2, 0.1, 0.05), scale=3.0, rough=0.35)
pale = wood("ash_ceiling", (0.55, 0.4, 0.25), scale=2.2, rough=0.5)
glass = bpy.data.materials.new("glass")
glass.use_nodes = True
_g = glass.node_tree
_g.nodes.clear()
_t = _g.nodes.new("ShaderNodeBsdfTransparent")
_p = _g.nodes.new("ShaderNodeBsdfGlass")
_p.inputs["Roughness"].default_value = 0.0
_p.inputs["IOR"].default_value = 1.45
_mx = _g.nodes.new("ShaderNodeMixShader")
_mx.inputs["Fac"].default_value = 0.08   # a faint reflection, so the glass reads without hiding the forest
_o = _g.nodes.new("ShaderNodeOutputMaterial")
_g.links.new(_t.outputs[0], _mx.inputs[1])
_g.links.new(_p.outputs[0], _mx.inputs[2])
_g.links.new(_mx.outputs[0], _o.inputs["Surface"])
black = mat("black_steel", (0.015, 0.015, 0.017), rough=0.35, metal=0.8)
wall = mat("plaster", (0.6, 0.58, 0.54), rough=0.85)
fabric = mat("fabric", (0.12, 0.13, 0.14), rough=0.95)
leaf = mat("leaf", (0.05, 0.16, 0.05), rough=0.6)
pot = mat("pot", (0.5, 0.45, 0.4), rough=0.7)
trunk = mat("trunk", (0.04, 0.03, 0.025), rough=0.9)
pine = mat("pine", (0.012, 0.045, 0.02), rough=0.9)
lamp = bpy.data.materials.new("lamp_glow")
lamp.use_nodes = True
em = lamp.node_tree.nodes["Principled BSDF"]
em.inputs["Emission Color"].default_value = (1.0, 0.62, 0.3, 1)
em.inputs["Emission Strength"].default_value = 12.0
em.inputs["Base Color"].default_value = (1, 0.7, 0.4, 1)

# ---------- a small, plain home office: x -1.7..1.7, y -2.4..1.8 (glass wall at y = 1.8), 2.5 m high
pinewood = wood("pine_board", (0.62, 0.42, 0.2), scale=3.0, rough=0.55)
plank = wood("floor_plank", (0.5, 0.33, 0.16), scale=3.5, rough=0.6)
paint = mat("white_paint", (0.72, 0.7, 0.66), rough=0.9)
W, D0, D1, H = 3.8, -2.8, 1.8, 2.5
gap = mat("gap", (0.03, 0.02, 0.015), rough=1.0)
box("floor", (0, (D0 + D1) / 2, -0.07), (W, D1 - D0, 0.08), gap, 0)
box("ceiling", (0, (D0 + D1) / 2 + 0.2, H + 0.04), (W + 0.3, D1 - D0 + 0.4, 0.08), pinewood, 0)
for i in range(8):   # plain ceiling battens
    box(f"batten{i}", (-1.75 + i * 0.5, (D0 + D1) / 2, H - 0.04), (0.05, D1 - D0, 0.08), pinewood, 0.004)
box("back_wall", (0, D0 - 0.05, H / 2), (W, 0.1, H), gap, 0)
# the left wall is glass too (a corner of glass), same plain frame
box("glass_left", (-W / 2, (D0 + D1) / 2, H / 2), (0.02, D1 - D0, H), glass, 0)
for i in range(5):
    box(f"mullion_l{i}", (-W / 2, D0 + i * (D1 - D0) / 4, H / 2), (0.08, 0.05, H), black, 0.003)
box("transom_l", (-W / 2, (D0 + D1) / 2, 1.9), (0.08, D1 - D0, 0.04), black, 0.003)
box("header_l", (-W / 2, (D0 + D1) / 2, H - 0.05), (0.14, D1 - D0, 0.1), pinewood, 0.006)
box("sill_l", (-W / 2, (D0 + D1) / 2, 0.04), (0.14, D1 - D0, 0.08), pinewood, 0.006)
box("right_wall", (W / 2 + 0.05, (D0 + D1) / 2, H / 2), (0.1, D1 - D0, H), gap, 0)
# wooden panelling: vertical boards on the two solid walls, planks along the floor, a few tones so it reads as real boards
tones = [(0.62, 0.42, 0.2), (0.56, 0.37, 0.17), (0.68, 0.47, 0.23), (0.5, 0.33, 0.15)]
wall_w = [wood(f"wallboard{i}", t, scale=3.0, rough=0.55, vertical=True) for i, t in enumerate(tones)]
floor_w = [wood(f"floorboard{i}", tuple(c * 0.85 for c in t), scale=3.2, rough=0.5) for i, t in enumerate(tones)]
bw, n = 0.14, 0
yy = D0
while yy < D1 - 0.01:
    box(f"rw{n}", (W / 2 - 0.0, yy + bw / 2, H / 2), (0.03, bw - 0.006, H), wall_w[random.randrange(4)], 0.002)
    yy += bw
    n += 1
xx = -W / 2
while xx < W / 2 - 0.01:
    box(f"bw{n}", (xx + bw / 2, D0 + 0.005, H / 2), (bw - 0.006, 0.03, H), wall_w[random.randrange(4)], 0.002)
    xx += bw
    n += 1
xx = -W / 2
while xx < W / 2 - 0.01:
    box(f"fl{n}", (xx + 0.08, (D0 + D1) / 2, -0.01), (0.16 - 0.005, D1 - D0, 0.02), floor_w[random.randrange(4)], 0.0015)
    xx += 0.16
    n += 1
# one wall of glass in a plain dark frame
box("glass", (0, D1, H / 2), (W, 0.02, H), glass, 0)
for i in range(5):
    box(f"mullion{i}", (-W / 2 + i * W / 4, D1, H / 2), (0.05, 0.08, H), black, 0.003)
box("transom", (0, D1, 1.9), (W, 0.08, 0.04), black, 0.003)
box("header", (0, D1, H - 0.05), (W, 0.14, 0.1), pinewood, 0.006)
box("sill", (0, D1, 0.04), (W, 0.14, 0.08), pinewood, 0.006)

# ---------- furniture: a studio. Desk under the glass to work at, a single bed to relax on, a TV at the foot of it
box("desk_top", (-0.35, 1.38, 0.73), (1.3, 0.58, 0.035), pinewood, 0.006)
for sx in (-1, 1):
    for sy in (-1, 1):
        box(f"desk_leg{sx}{sy}", (-0.35 + sx * 0.6, 1.38 + sy * 0.25, 0.36), (0.045, 0.045, 0.72), pinewood, 0.003)
# a desktop computer: monitor on a stand, keyboard, mouse, a tower under the desk
box("monitor", (-0.35, 1.55, 1.0), (0.56, 0.025, 0.34), black, 0.004)
mon = bpy.data.materials.new("monitor_screen")
mon.use_nodes = True
_m = mon.node_tree.nodes["Principled BSDF"]
_m.inputs["Base Color"].default_value = (0.08, 0.1, 0.14, 1)
_m.inputs["Emission Color"].default_value = (0.4, 0.55, 0.8, 1)
_m.inputs["Emission Strength"].default_value = 0.12
box("monitor_screen", (-0.35, 1.536, 1.0), (0.52, 0.004, 0.3), mon, 0)
cyl("monitor_neck", (-0.35, 1.57, 0.85), 0.012, 0.2, black, 10)
box("monitor_foot", (-0.35, 1.52, 0.757), (0.2, 0.14, 0.012), black, 0.004)
box("keyboard", (-0.35, 1.2, 0.757), (0.38, 0.13, 0.015), black, 0.004)
box("mouse", (-0.04, 1.2, 0.76), (0.06, 0.1, 0.03), black, 0.01)
box("tower", (0.12, 1.4, 0.21), (0.2, 0.42, 0.42), black, 0.006)
box("notebook", (0.28, 1.22, 0.755), (0.2, 0.28, 0.012), mat("notebook", (0.35, 0.12, 0.1), rough=0.8), 0.003).rotation_euler = (0, 0, 0.25)
cyl("mug", (-0.68, 1.4, 0.79), 0.04, 0.09, mat("mug", (0.85, 0.83, 0.78), rough=0.4), 20)
cyl("lamp_base", (0.2, 1.58, 0.75), 0.05, 0.012, black, 16)
cyl("lamp_stem", (0.2, 1.58, 0.95), 0.006, 0.4, black, 8)
cyl("lamp_shade", (0.15, 1.5, 1.17), 0.07, 0.08, lamp, 20, (math.radians(25), 0, 0))
box("chair_seat", (-0.35, 0.62, 0.45), (0.42, 0.42, 0.04), fabric, 0.02)
box("chair_back", (-0.35, 0.42, 0.72), (0.42, 0.04, 0.4), fabric, 0.02)
for sx in (-1, 1):
    for sy in (-1, 1):
        box(f"chair_leg{sx}{sy}", (-0.35 + sx * 0.18, 0.62 + sy * 0.18, 0.22), (0.03, 0.03, 0.44), black, 0.002)
box("rug", (-0.1, -0.6, 0.008), (1.5, 1.0, 0.012), mat("rug", (0.28, 0.25, 0.21), rough=1.0), 0.003)
# a single bed along the right wall, head to the back, foot toward the glass
box("bed_frame", (1.42, -1.0, 0.16), (0.95, 1.95, 0.22), pinewood, 0.008)
box("headboard", (1.42, -2.0, 0.5), (0.95, 0.04, 0.5), pinewood, 0.008)
box("mattress", (1.42, -0.95, 0.35), (0.9, 1.88, 0.18), mat("sheet", (0.72, 0.72, 0.7), rough=0.95), 0.04)
box("pillow", (1.42, -1.7, 0.5), (0.5, 0.3, 0.1), mat("pillow", (0.8, 0.8, 0.78), rough=0.95), 0.04)
box("blanket", (1.42, -0.55, 0.47), (0.94, 1.15, 0.05), mat("blanket", (0.2, 0.28, 0.33), rough=1.0), 0.03)
box("nightstand", (1.62, -2.5, 0.22), (0.4, 0.35, 0.44), pinewood, 0.006)
cyl("night_lamp", (1.62, -2.5, 0.55), 0.06, 0.2, lamp, 16)
# a small TV on a low stand in front of the glass, turned toward the bed
box("tv_stand", (1.25, 1.5, 0.2), (1.1, 0.38, 0.4), pinewood, 0.006)
box("tv", (1.25, 1.52, 0.66), (0.9, 0.04, 0.5), black, 0.004)
tvm = bpy.data.materials.new("tv_screen")
tvm.use_nodes = True
_tv = tvm.node_tree.nodes["Principled BSDF"]
_tv.inputs["Base Color"].default_value = (0.1, 0.15, 0.25, 1)
_tv.inputs["Emission Color"].default_value = (0.35, 0.5, 0.8, 1)
_tv.inputs["Emission Strength"].default_value = 0.1
box("tv_screen", (1.25, 1.495, 0.66), (0.84, 0.005, 0.45), tvm, 0)
# a couple of shelves over the bed, a plant by the glass, a box in the corner
for z, ln in ((1.5, 0.9), (1.1, 0.7)):
    box(f"wallshelf{z}", (1.78, -1.0, z), (0.2, ln, 0.03), pinewood, 0.002)
y = -1.4
while y < -0.65:
    w = random.uniform(0.025, 0.055)
    h = random.uniform(0.17, 0.25)
    box("book", (1.78, y, 1.515 + h / 2), (0.15, w, h), mat("b", [random.uniform(0.05, 0.45) for _ in range(3)], 0.7), 0.002)
    y += w + 0.004
box("box_in_corner", (-1.55, -2.4, 0.18), (0.45, 0.35, 0.36), mat("cardboard", (0.42, 0.3, 0.18), rough=0.9), 0.006)
def plant(x, y, z, size=1.0, leaves=9, pot_h=0.22, pot_r=0.1):
    """A potted plant: a plain pot and a handful of long leaves; size scales the whole thing."""
    cyl("pot", (x, y, z + pot_h * size / 2), pot_r * size, pot_h * size, pot, 20)
    for _ in range(leaves):
        a = random.uniform(0, 2 * math.pi)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.08 * size, location=(x + math.cos(a) * 0.07 * size, y + math.sin(a) * 0.07 * size,
                                                                           z + (pot_h + 0.12 + random.uniform(0, 0.4)) * size))
        o = bpy.context.object
        o.scale = (1.0, 0.25, 1.5)
        o.rotation_euler = (random.uniform(-0.5, 0.5), 0, a)
        o.data.materials.append(leaf)


plant(-1.5, 1.45, 0.0, 1.6, 14, pot_h=0.25, pot_r=0.11)   # tall one in the glass corner
plant(-0.9, 1.6, 0.752, 0.45, 6)                           # small one on the desk, beside the monitor
plant(1.0, 1.5, 0.4, 0.5, 7)                               # on the TV stand
plant(1.78, -0.85, 1.515, 0.4, 6)                          # on the upper wall shelf
plant(1.62, -2.5, 0.44, 0.35, 5)                           # on the nightstand
plant(-1.6, -0.6, 0.0, 1.1, 10)                            # by the left glass, nearer the camera

# ---------- framed modern prints on the right wall (the others are glass): flat colour shapes on a white mount
def art(name, y, z, w, h, shapes):
    X = 1.9
    box(f"{name}_frame", (X - 0.015, y, z), (0.03, w, h), black, 0.003)
    box(f"{name}_mount", (X - 0.032, y, z), (0.004, w - 0.04, h - 0.04), mat("mount", (0.85, 0.84, 0.8), rough=0.9), 0)
    for kind, dy, dz, sw, sh, col in shapes:
        m = mat("ink", col, rough=0.8)
        if kind == "round":
            cyl(f"{name}_dot", (X - 0.037, y + dy, z + dz), sw / 2, 0.004, m, 32, (0, math.radians(90), 0))
        else:
            box(f"{name}_bar", (X - 0.037, y + dy, z + dz), (0.004, sw, sh), m, 0)


art("print_a", -2.15, 1.45, 0.5, 0.7, [("round", 0, 0.12, 0.2, 0.2, (0.8, 0.35, 0.2)),
                                         ("box", 0, -0.14, 0.36, 0.22, (0.15, 0.3, 0.3)),
                                         ("box", 0.1, -0.02, 0.1, 0.04, (0.85, 0.7, 0.3))])
art("print_b", 0.4, 1.45, 0.55, 0.42, [("box", -0.14, 0, 0.08, 0.3, (0.2, 0.2, 0.25)),
                                        ("box", 0.0, 0, 0.08, 0.22, (0.75, 0.55, 0.3)),
                                        ("box", 0.14, 0, 0.08, 0.34, (0.55, 0.25, 0.22))])
art("print_c", 0.4, 0.92, 0.3, 0.3, [("round", 0, 0, 0.18, 0.18, (0.25, 0.4, 0.45))])

# ---------- the forest outside: dark conifers in layers, fog does the rest.
# The studio is on an upper floor: the forest floor is DROP metres below the room, so the treetops are about level with the eyes.
DROP = 3.6
trees = []
for layer, (y0, y1, count, hmin, hmax) in enumerate([(5.0, 12.0, 26, 8, 15), (12.0, 30.0, 70, 12, 24), (30.0, 70.0, 110, 16, 32)]):
    for _ in range(count):
        x = random.uniform(-45 - y1 * 0.4, 45 + y1 * 0.4)
        y = random.uniform(y0, y1)
        h = random.uniform(hmin, hmax)
        base = (x, y, -0.5)
        cyl("t", (x, y, h * 0.5 - 0.5 - DROP), 0.18 + h * 0.012, h, trunk, 8)
        for t in range(6):   # stacked cones read as a conifer
            z = h * (0.28 + 0.12 * t)
            r = (h * 0.16) * (1 - t * 0.14)
            bpy.ops.mesh.primitive_cone_add(vertices=10, radius1=r, radius2=0.0, depth=h * 0.26, location=(x, y, z - DROP))
            bpy.context.object.data.materials.append(pine)
for _ in range(22):   # the forest wraps round the glass corner on the left
    x = random.uniform(-34.0, -4.0)
    y = random.uniform(D0 - 8, D1 + 14)
    h = random.uniform(3.0, 6.5)    # low: their tops stay under the window's eye level
    cyl("t", (x, y, h * 0.5 - 0.5 - DROP), 0.18 + h * 0.012, h, trunk, 8)
    for t in range(6):
        r = (h * 0.16) * (1 - t * 0.14)
        bpy.ops.mesh.primitive_cone_add(vertices=10, radius1=r, radius2=0.0, depth=h * 0.26, location=(x, y, h * (0.28 + 0.12 * t) - DROP))
        bpy.context.object.data.materials.append(pine)
# ---------- more than trees: a lake, far ridges, a road, cabins with lit windows, boulders, a pole line
def ground_mat(name, col, rough=1.0):
    return mat(name, col, rough=rough)


water = bpy.data.materials.new("lake")
water.use_nodes = True
_w = water.node_tree.nodes["Principled BSDF"]
_w.inputs["Base Color"].default_value = (0.02, 0.04, 0.05, 1)
_w.inputs["Roughness"].default_value = 0.06
_w.inputs["Metallic"].default_value = 0.0
box("lake", (-95, 0, -DROP - 0.35), (100, 70, 0.1), water, 0)
rock = ground_mat("rock", (0.05, 0.05, 0.055))
for i, (x, y, r) in enumerate([(-120, 90, 30), (-80, 140, 42), (-30, 170, 36), (30, 190, 52), (90, 170, 40), (-230, -30, 70), (-250, 40, 80), (150, 120, 34)]):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=r, location=(x, y, -DROP + r * 0.15))
    o = bpy.context.object
    o.scale = (1.8, 1.4, 0.9 + (i % 3) * 0.3)
    o.data.materials.append(rock)
road_m = ground_mat("asphalt", (0.03, 0.03, 0.032), 0.35)
for i in range(30):   # a road curving along the far bank of the lake
    t = i / 29
    box(f"road{i}", (-42 + math.sin(t * 5) * 3, -45 + t * 95, -DROP + 0.1), (5.0, 6.0, 0.06), road_m, 0).rotation_euler = (0, 0, -math.cos(t * 5) * 0.3)
glow = bpy.data.materials.new("window_glow")
glow.use_nodes = True
_g2 = glow.node_tree.nodes["Principled BSDF"]
_g2.inputs["Emission Color"].default_value = (1.0, 0.7, 0.35, 1)
_g2.inputs["Emission Strength"].default_value = 18.0
wall_c = ground_mat("cabin_wall", (0.07, 0.05, 0.035))
roof_c = ground_mat("cabin_roof", (0.025, 0.025, 0.03))
for (x, y, sc) in [(-160, -18, 2.4), (-175, 12, 3.0), (-150, 30, 2.2), (-190, -8, 2.6)]:
    box("cabin", (x, y, -DROP + 2.2 * sc), (7 * sc, 5 * sc, 4.4 * sc), wall_c, 0)
    bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=5.6 * sc, radius2=0.0, depth=2.6 * sc, location=(x, y, -DROP + 5.6 * sc), rotation=(0, 0, math.radians(45)))
    bpy.context.object.scale = (1.0, 0.75, 1.0)
    bpy.context.object.data.materials.append(roof_c)
    box("cabin_light", (x + 3.52 * sc, y + 0.5, -DROP + 2.4 * sc), (0.05, 1.4 * sc, 1.1 * sc), glow, 0)
for i in range(8):   # a line of poles, wire left out
    yv = -40 + i * 12
    cyl("pole", (-36, yv, -DROP + 5), 0.18, 10, trunk, 8)
    box("arm", (-36, yv, -DROP + 9.2), (3.0, 0.15, 0.15), trunk, 0)
rock_s = ground_mat("boulder", (0.04, 0.045, 0.045))
for _ in range(22):   # boulders along the near ground
    x, y, r = random.uniform(-14, 18), random.uniform(3, 14), random.uniform(0.4, 1.4)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=r, location=(x, y, -DROP + r * 0.3))
    bpy.context.object.scale = (1.3, 1.0, 0.7)
    bpy.context.object.data.materials.append(rock_s)
# ground outside
box("ground", (0, 20, -0.6 - DROP), (240, 160, 0.2), mat("moss", (0.015, 0.03, 0.012), rough=1.0), 0)

# ---------- world: heavy dark storm sky, volumetric fog in the forest
world = bpy.data.worlds.new("storm")
scene.world = world
world.use_nodes = True
nt = world.node_tree
bg = nt.nodes["Background"]
tc = nt.nodes.new("ShaderNodeTexCoord")
sep = nt.nodes.new("ShaderNodeSeparateXYZ")
ramp = nt.nodes.new("ShaderNodeValToRGB")
ramp.color_ramp.elements[0].position = 0.5
ramp.color_ramp.elements[0].color = (0.30, 0.34, 0.36, 1)
ramp.color_ramp.elements[1].position = 0.75
ramp.color_ramp.elements[1].color = (0.05, 0.06, 0.07, 1)
nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
bg.inputs["Strength"].default_value = 1.1

fog = bpy.data.objects.new("fog", None)
bpy.ops.mesh.primitive_cube_add(location=(0, 30, 6), scale=(120, 80, 20))
fogbox = bpy.context.object
fogbox.name = "fog"
fm = bpy.data.materials.new("fog")
fm.use_nodes = True
fm.node_tree.nodes.clear()
vs = fm.node_tree.nodes.new("ShaderNodeVolumeScatter")
vs.inputs["Density"].default_value = 0.012
vs.inputs["Color"].default_value = (0.55, 0.62, 0.66, 1)
out = fm.node_tree.nodes.new("ShaderNodeOutputMaterial")
fm.node_tree.links.new(vs.outputs["Volume"], out.inputs["Volume"])
fogbox.data.materials.append(fm)
fogbox.display_type = "WIRE"

# ---------- lights: cool storm light through the glass, warm pools inside
def area(name, loc, size, energy, color, rot=(0, 0, 0), shape="RECTANGLE"):
    d = bpy.data.lights.new(name, "AREA")
    d.energy, d.size, d.color, d.shape = energy, size, color, shape
    if shape == "RECTANGLE":
        d.size_y = size
    o = bpy.data.objects.new(name, d)
    o.location, o.rotation_euler = loc, rot
    scene.collection.objects.link(o)
    return o


area("storm_sky", (0, 12, 14), 40, 6000, (0.6, 0.72, 0.85), (math.radians(25), 0, math.radians(180))).visible_camera = False
area("desk_lamp", (0.1, 1.4, 1.1), 0.2, 45, (1.0, 0.62, 0.32), (0, 0, 0), "DISK")
area("night_lamp", (1.62, -2.5, 0.8), 0.15, 8, (1.0, 0.6, 0.3), (0, 0, 0), "DISK")
area("tv_glow", (1.25, 1.3, 0.8), 0.6, 10, (0.45, 0.6, 1.0), (math.radians(90), 0, 0))
area("ceiling_wash", (0, -0.5, H - 0.12), 2.5, 55, (1.0, 0.72, 0.5), (0, 0, 0))


# ---------- camera: sitting height, looking out toward the forest with the desk on the left
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
cam.location = (0.3, -2.6, 1.3)
cam.rotation_euler = (math.radians(87), 0, math.radians(2))
cam.data.lens = 18
if opts["--view"] == "seated":      # scene 2: sitting in the desk chair, looking at the monitor
    cam.location = (-0.35, 0.42, 1.18)
    cam.rotation_euler = (math.radians(88), 0, 0)
    cam.data.lens = 24
elif opts["--view"] == "window":    # scene 3: standing, looking out across the left glass wall
    cam.location = (-0.75, -0.2, 1.6)
    cam.rotation_euler = (math.radians(89), 0, math.radians(86))
    cam.data.lens = 20
scene.collection.objects.link(cam)
scene.camera = cam

# ---------- --blocks 1: ordinary blocks (user, 2026-12-16): the same layout and camera, every surface one flat matte colour, no
# bevels, grain or texture, so a video model following this as a guide takes the layout and the camera path and not the
# render's materials. Glass, the steel frames and the glowing lamp and screens keep what they have.
if opts["--blocks"] == "1":
    CLAY = (("glass", None), ("glow", None), ("black_steel", None), ("screen", None),
            ("pine_board", (0.62, 0.45, 0.25)), ("leaf", (0.12, 0.35, 0.12)), ("pine", (0.04, 0.14, 0.07)), ("trunk", (0.08, 0.06, 0.05)), ("pot", (0.55, 0.5, 0.45)),
            ("fabric", (0.35, 0.38, 0.42)), ("plank", (0.55, 0.4, 0.22)), ("oak", (0.5, 0.36, 0.2)), ("walnut", (0.4, 0.28, 0.16)),
            ("ash", (0.6, 0.48, 0.3)), ("paint", (0.78, 0.76, 0.72)), ("plaster", (0.7, 0.68, 0.64)),
            ("gap", (0.1, 0.08, 0.06)))
    flats = {}

    def flat(m):
        for key, col in CLAY:
            if key in m.name.lower():
                if col is None:
                    return m
                if key not in flats:
                    fm = bpy.data.materials.new("block_" + key)
                    fm.use_nodes = True
                    b = fm.node_tree.nodes["Principled BSDF"]
                    b.inputs["Base Color"].default_value = (*col, 1)
                    b.inputs["Roughness"].default_value = 1.0
                    flats[key] = fm
                return flats[key]
        if "block_other" not in flats:   # grass, lake, road, boulders, prints: one plain mid colour
            fm = bpy.data.materials.new("block_other")
            fm.use_nodes = True
            b = fm.node_tree.nodes["Principled BSDF"]
            b.inputs["Base Color"].default_value = (0.18, 0.22, 0.2, 1)
            b.inputs["Roughness"].default_value = 1.0
            flats["block_other"] = fm
        return flats["block_other"]

    for ob in bpy.data.objects:
        if ob.type != "MESH":
            continue
        for md in list(ob.modifiers):
            ob.modifiers.remove(md)
        for slot in ob.material_slots:
            if slot.material:
                slot.material = flat(slot.material)

# ---------- render
w, h = (int(v) for v in opts["--res"].split("x"))
scene.render.engine = "CYCLES"
scene.render.resolution_x, scene.render.resolution_y = w, h
scene.cycles.samples = int(opts["--samples"])
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8
scene.cycles.transmission_bounces = 8
scene.cycles.volume_bounces = 2
prefs = bpy.context.preferences.addons["cycles"].preferences
for dev_type in ("OPTIX", "CUDA"):
    try:
        prefs.compute_device_type = dev_type
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == dev_type
        if any(d.use for d in prefs.devices):
            break
    except Exception:
        continue
scene.cycles.device = "CPU" if opts["--cpu"] == "1" else "GPU"
if opts["--cpu"] == "1":
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 12   # gentle: leaves the rest of the PC free
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Base Contrast"
scene.render.filepath = opts["--out"]
scene.render.image_settings.file_format = "PNG"
n_frames = int(opts["--frames"])
if n_frames <= 0:
    bpy.ops.render.render(write_still=True)
else:
    # A seamless loop: the camera drifts out and back on whole sine cycles, so frame N is frame 0 again.
    # --out is a folder; frames are written as f0001.png ... one process keeps the scene loaded.
    import os
    os.makedirs(opts["--out"], exist_ok=True)
    base = cam.location.copy()
    for f in range(n_frames):
        t = f / n_frames
        cam.location = (base.x + 0.10 * math.sin(2 * math.pi * t), base.y + 0.06 * math.sin(2 * math.pi * t + 1.0), base.z + 0.025 * math.sin(4 * math.pi * t))
        scene.render.filepath = os.path.join(opts["--out"], f"f{f + 1:04d}.png")
        bpy.ops.render.render(write_still=True)
print("rendered", opts["--out"])
