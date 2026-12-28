import cadquery as cq, math, os
S = 25.4
OUT = os.path.dirname(os.path.abspath(__file__))
def save(wp, name):
    cq.exporters.export(wp, os.path.join(OUT, name)); print('wrote', name)

# Plain block, all 12 edges chamfered 0.03 in
b = cq.Workplane('XY').box(2*S, 1.5*S, 0.75*S).edges().chamfer(0.03*S)
save(b, 'chamfered_block.step')
# Plain block, all 12 edges filleted R0.03
b = cq.Workplane('XY').box(2*S, 1.5*S, 0.75*S).edges().fillet(0.03*S)
save(b, 'edge_fillet_block.step')
# Block with 0.06 chamfers (leg) on top edges only
b = cq.Workplane('XY').box(2*S, 1.5*S, 0.75*S).faces('>Z').edges().chamfer(0.06*S)
save(b, 'chamfer_006_block.step')
# Block with a large 0.25 functional chamfer on vertical corners (should stay counted)
b = cq.Workplane('XY').box(2*S, 2*S, 1*S).edges('|Z').chamfer(0.25*S)
save(b, 'large_chamfer_block.step')
