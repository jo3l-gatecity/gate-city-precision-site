import cadquery as cq
from cadquery import Compound, Solid, Face, Shell
S=25.4
box = cq.Workplane('XY').box(2*S, 1.5*S, 0.5*S).val()
# surface body: a flat rectangular face floating beside the solid
surf = Face.makePlane(length=1*S, width=1*S, basePnt=(3*S, 0, 0))
cq.exporters.export(Compound.makeCompound([box, surf]), 'solid_plus_surface.step')
box2 = cq.Workplane('XY').box(1*S, 1*S, 1*S).translate((4*S, 0, 0)).val()
cq.exporters.export(Compound.makeCompound([box, box2]), 'two_solids.step')
# solid split into pieces by color: export box, then recolor faces differently via XCAF
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.TDocStd import TDocStd_Document
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ColorSurf
from OCP.Quantity import Quantity_Color, Quantity_TOC_RGB
from OCP.TCollection import TCollection_ExtendedString
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_FACE
from OCP.TopoDS import TopoDS
doc = TDocStd_Document(TCollection_ExtendedString('d'))
st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
ct = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
lab = st.AddShape(box.wrapped, False)
exp = TopExp_Explorer(box.wrapped, TopAbs_FACE)
i=0
cols=[(0.8,0.1,0.1),(0.1,0.1,0.8),(0.1,0.7,0.1)]
while exp.More():
    f = exp.Current()
    sub = st.AddSubShape(lab, f)
    c = cols[i % 3]
    ct.SetColor(f, Quantity_Color(c[0],c[1],c[2], Quantity_TOC_RGB), XCAFDoc_ColorSurf)
    i+=1
    exp.Next()
w = STEPCAFControl_Writer()
w.SetColorMode(True)
w.Transfer(doc)
w.Write('colored_solid.step')
print('ok')
