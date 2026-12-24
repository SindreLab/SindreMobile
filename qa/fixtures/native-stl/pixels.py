"""Check rendered geometry on screenshots, not status text or display mode."""
from pathlib import Path
import json
import re
import sys
from xml.etree import ElementTree
from PIL import Image

out = Path(sys.argv[1])
android = sys.argv[2:] == ["--android"]

def android_rect(name, w, h):
    path = out / ("android-ui-" + name + ".xml")
    for node in ElementTree.parse(path).iter("node"):
        if node.get("content-desc") != "偏心衬套三维视图":
            continue
        a,b,c,d = map(int, re.findall(r"\d+", node.attrib["bounds"]))
        assert 0 <= a < c <= w and 0 <= b < d <= h, "GLView is not wholly visible"
        assert c-a >= w*.30 and d-b >= h*.17, "GLView is clipped in the screenshot"
        return a+3,b+3,c-3,d-3
    raise ValueError("Missing GLView accessibility bounds in " + name)

def read(name):
    rgb = Image.open(out / (name + ".png")).convert("RGB")
    w, h = rgb.size
    # RGB test area inside the portrait GLView; leaves status bar, title and controls out.
    area = android_rect(name, w, h) if android else (int(w*.09),int(h*.253),int(w*.91),int(h*.447))
    scene = rgb.crop(area)
    return list(scene.getdata()), scene.size, w

def blue(p):
    r,g,b = p
    return b-r>20 and b-g>8 and b>=90 and r<195

def measure(pixels, dims, width):
    points=[i for i,p in enumerate(pixels) if blue(p)]
    span=(max(i%dims[0] for i in points)-min(i%dims[0] for i in points)) if points else 0
    return dict(model_pixels=len(points),span=span,screen_width=width)

def changed(a,b):
    return sum((blue(x) or blue(y)) and sum(abs(c-d) for c,d in zip(x,y))>=29
               for x,y in zip(a,b))

first,d,w=read("initial")
rotated,d2,_=read("rotated")
reset,d3,_=read("reset")
assert d==d2==d3,"Screenshot dimensions changed"
initial=measure(first,d,w)
report={"initial":initial, "rotated":measure(rotated,d,w), "reset":measure(reset,d,w),
        "rotation_pixel_changes":changed(first,rotated), "reset_pixel_changes":changed(first,reset)}
if (out/"unregistered.png").is_file():
    off,d4,_=read("unregistered")
    assert d4==d
    report["unregistered"]=measure(off,d,w)
(out/"pixels.json").write_text(json.dumps(report,indent=2)+"\n")
print(json.dumps(report,indent=2))
n=initial["model_pixels"]
assert n>=4000 and initial["span"]>w*.18, "No sizeable native STL mesh found; inspect the initial screenshot"
assert report["rotated"]["model_pixels"]>=n*.45, "Rotated scene did not keep a rendered mesh"
assert report["rotation_pixel_changes"]>=n*.12, "Rotated and initial GL viewport are too similar"
assert report["reset_pixel_changes"]<=max(80,n*.0075), "Reset did not restore the original mesh view"
if "unregistered" in report:
    assert report["unregistered"]["model_pixels"]<n*.12, "Fallback retained the previous 3D mesh"
