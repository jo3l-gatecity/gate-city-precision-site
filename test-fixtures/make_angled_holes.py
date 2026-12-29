import cadquery as cq, math, os
S = 25.4
OUT = os.path.dirname(os.path.abspath(__file__))

def save(wp, name):
    cq.exporters.export(wp, os.path.join(OUT, name))
    print('wrote', name, 'solids', len(wp.solids().vals()), 'faces', len(wp.faces().vals()))

def slope_faces(wp, side):
    out = []
    for f in wp.faces().vals():
        if f.geomType() != 'PLANE':
            continue
        n = f.normalAt()
        if abs(n.x) > 0.2:
            continue
        if abs(n.z) < 0.2 or abs(n.z) > 0.98:
            continue
        if side > 0 and n.y <= 0.15:
            continue
        if side < 0 and n.y >= -0.15:
            continue
        out.append(f)
    return out

def cut_slope(wp, angle_deg, side):
    a = math.radians(angle_deg)
    cutter = cq.Workplane('XY').box(8*S, 8*S, 8*S).rotate((0, 0, 0), (1, 0, 0), side * angle_deg)
    bb = wp.val().BoundingBox()
    extras = [0.0, 0.2, 0.4, 0.6, 0.8, 1.0, -0.2]
    for extra in extras:
        y = side * ((bb.ymax if side > 0 else -bb.ymin) + 4*S * math.cos(a) - 0.22*S) + extra * S
        z = bb.zmax + 4*S * math.cos(a) - 0.42*S
        res = wp.cut(cutter.translate((0, y, z)))
        if slope_faces(res, side):
            return res
    raise RuntimeError('slope cut failed')

def holes_on_slope(wp, side, radius, depth, xs):
    faces = slope_faces(wp, side)
    if not faces:
        raise RuntimeError('no slope face side %s' % side)
    face = max(faces, key=lambda f: f.Area())
    n = face.normalAt()
    c = face.Center()
    inward = cq.Vector(-n.x, -n.y, -n.z)
    for x in xs:
        origin = cq.Vector(x, c.y, c.z) + cq.Vector(n.x, n.y, n.z) * (0.05*S)
        pl = cq.Plane(origin=origin, normal=inward)
        cutter = cq.Workplane(pl).circle(radius).extrude(depth + 0.05*S)
        wp = wp.cut(cutter)
    return wp

one = cq.Workplane('XY').box(2.0*S, 1.6*S, 1.2*S)
one = cut_slope(one, 40, 1)
one = holes_on_slope(one, 1, 0.045*S, 0.40*S, (-0.35*S, 0.35*S))
save(one, 'angled_holes_one_dir.step')

two = cq.Workplane('XY').box(2.2*S, 2.2*S, 1.4*S)
two = cut_slope(two, 40, 1)
two = cut_slope(two, 28, -1)
two = holes_on_slope(two, 1, 0.045*S, 0.38*S, (-0.30*S, 0.30*S))
two = holes_on_slope(two, -1, 0.045*S, 0.38*S, (-0.30*S, 0.30*S))
save(two, 'angled_holes_two_dir.step')

ob = cq.Workplane('XY').box(2.0*S, 1.5*S, 0.8*S)
tilt = math.radians(30)
direction = cq.Vector(0, math.sin(tilt), -math.cos(tilt))
origin = cq.Vector(0, -0.20*S, 0.40*S + 0.05*S)
pl = cq.Plane(origin=origin, normal=direction)
ob = ob.cut(cq.Workplane(pl).circle(0.05*S).extrude(2.0*S))
save(ob, 'oblique_hole_block.step')
