
import cadquery as cq, os
S = 25.4
OUT = os.path.dirname(os.path.abspath(__file__))

def save(wp, name):
    cq.exporters.export(wp, os.path.join(OUT, name))
    print('wrote', name, 'solids', len(wp.solids().vals()), 'faces', len(wp.faces().vals()))

# Block with a large horizontal cylindrical floor: a shallow trough cut from the top,
# cylinder axis along Y, radius 3.125 in.
block = cq.Workplane('XY').box(2.25*S, 4.0*S, 0.8*S)
# Place cylinder so its lowest point is 0.25 in below the top face.
# Top is at z = 0.4 in. Lowest point of cylinder = center_z - radius.
radius = 3.125*S
top = 0.4*S
depth = 0.25*S
center_z = top - depth + radius
cutter = cq.Workplane('XZ').center(0, center_z).circle(radius).extrude(2.2*S, both=True)
trough = block.cut(cutter)
save(trough, 'horizontal_cyl_floor.step')

# Block with vertical corner fillets R0.07 and a horizontal top-edge fillet R0.10.
b = cq.Workplane('XY').box(2.0*S, 1.5*S, 0.75*S).edges('|Z').fillet(0.07*S)
b = b.faces('>Z').edges().fillet(0.10*S)
save(b, 'fillet_radius_block.step')
