import cadquery as cq, os
S = 25.4
OUT = os.path.dirname(os.path.abspath(__file__))

def save(wp, name):
    cq.exporters.export(wp, os.path.join(OUT, name))
    print('wrote', name, 'faces', len(wp.faces().vals()))

# Rectangular pocket from the top, sharp inside corners.
block = cq.Workplane('XY').box(2.0*S, 1.5*S, 0.6*S)
pocket = cq.Workplane('XY').box(1.0*S, 0.7*S, 0.35*S).translate((0, 0, 0.6*S/2 - 0.35*S/2 + 0.001*S))
save(block.cut(pocket), 'sharp_pocket.step')

# Same pocket with R0.125 vertical corner fillets.
rounded = block.cut(pocket).edges('|Z').fillet(0.125*S)
save(rounded, 'rounded_pocket.step')

# Plate with fins: slots cut in from +X, sharp roots.
plate = cq.Workplane('XY').box(2.0*S, 1.6*S, 0.4*S)
for y in (-0.45*S, 0.0, 0.45*S):
    slot = cq.Workplane('XY').box(0.7*S, 0.18*S, 0.5*S).translate((1.0*S - 0.25*S, y, 0))
    plate = plate.cut(slot)
save(plate, 'sharp_fins.step')
