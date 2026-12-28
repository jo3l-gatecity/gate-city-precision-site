import cadquery as cq, math, os
from cadquery import Wire
S=25.4
OUT=os.path.dirname(os.path.abspath(__file__))
pitch=0.05

def helix(radius, height, z0):
    return Wire.makeHelix(pitch*S, height*S, radius*S).translate((0,0,z0*S))

# Internal 1/4-20-like thread in a 1.5 x 1.5 x 0.6 block, through hole at tap-drill-ish 0.201 dia
blk = cq.Workplane('XY').box(1.5*S, 1.5*S, 0.6*S).faces('>Z').workplane().hole(0.25*S)  # major dia: thread crests at 0.25, roots at 0.201
path = helix(0.1005, 0.6+2*pitch, -0.3-pitch)
prof = cq.Workplane('XZ').polyline([(0.1005*S, 0.0), (0.125*S, 0.4*pitch*S), (0.1005*S, 0.8*pitch*S)]).close()
cutter = prof.sweep(cq.Workplane(obj=path), isFrenet=True)
threaded = blk.cut(cutter)
solids = threaded.solids().vals()
print('internal solids', len(solids), [round(s.Volume()/S**3,4) for s in solids])
main = max(solids, key=lambda s: s.Volume())
cq.exporters.export(cq.Workplane(obj=main), os.path.join(OUT,'threaded_hole_block.step'))

# External thread on a 0.25 dia boss standing 0.5 above a plate
plate = cq.Workplane('XY').box(1.5*S, 1.5*S, 0.25*S)
boss = cq.Workplane('XY').workplane(offset=0.125*S).circle(0.125*S).extrude(0.5*S)
part = plate.union(boss)
path2 = helix(0.1251, 0.5+2*pitch, 0.125-pitch)
prof2 = cq.Workplane('XZ').polyline([(0.1249*S, 0.0), (0.100*S, 0.4*pitch*S), (0.1249*S, 0.8*pitch*S)]).close()
cutter2 = prof2.sweep(cq.Workplane(obj=path2), isFrenet=True)
part2 = part.cut(cutter2)
solids = part2.solids().vals()
print('external solids', len(solids), [round(s.Volume()/S**3,4) for s in solids])
main = max(solids, key=lambda s: s.Volume())
cq.exporters.export(cq.Workplane(obj=main), os.path.join(OUT,'threaded_boss_plate.step'))
