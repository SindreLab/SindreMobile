"""再生成本模板的原创纸样插图（仅设计时需 Inkscape；运行时只加载本地 PNG）。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run
from math import sin, cos, pi

OUT = Path(__file__).resolve().parent / "app" / "art"
PALETTES = {
    "ridge": ("#496454", "#dedcc0", "RIDGE", "01", "#d3d5c3"),
    "dune": ("#b25e45", "#fff0cd", "DUNE", "02", "#e5cdb9"),
    "tide": ("#5b7988", "#eaebd5", "TIDE", "03", "#cad8dc")
}

def contours(x, y, sx, sy, color):
    result = []
    for i in range(15):
        points = []
        for n in range(129):
            t = n*2*pi/128
            r = .14 + i*.074
            bend = 1+.09*sin(3*t+i*.05)+.065*cos(5*t-.2)+.035*sin(7*t)
            points.append(f"{x+sx*r*bend*cos(t):.1f},{y+sy*r*bend*sin(t):.1f}")
        result.append(f'<polygon points="{" ".join(points)}" fill="none" stroke="{color}" opacity=".60" stroke-width=".82"/>')
    return "".join(result)

def book(kind,turn,dim,x,y):
    face,ink,title,num,_ = PALETTES[kind]
    outline = contours(101,92,78,49,ink) if kind!="dune" else "".join(
        f'<path d="M-12 {55+i*8} Q52 {115+i*6} 162 {43+i*7}" fill="none" stroke="{ink}" stroke-width="1" opacity=".6"/>'
        for i in range(12))
    return f'''<g transform="translate({x} {y}) rotate({turn}) scale({dim})">
      <rect x="3" y="8" width="125" height="157" rx="3.5" fill="#38392f" opacity=".28" filter="url(#shadow)"/>
      <rect x=".5" y="4" width="122" height="155" rx="3" fill="#676e5f"/>
      <rect x="1" y="2" width="120" height="154" rx="2" fill="#eee9d4" stroke="#b7b49e"/>
      <path d="M5 154 H120 M5 151 H121 M120 5 V152" fill="none" stroke="#c7bfa6" stroke-width=".7"/>
      <rect width="121" height="151" rx="2" fill="{face}"/>
      <rect width="121" height="151" rx="2" fill="url(#cloth)"/>
      <g clip-path="url(#jacket)">{outline}</g>
      <path d="M6 3 V148" stroke="#1b261c" opacity=".5"/><path d="M8 3 V148" stroke="#f6f4d7" opacity=".22"/>
      <rect x="18" y="14" width="40" height="14" fill="{ink}" opacity=".94"/>
      <text x="22" y="24" font-size="8" fill="{face}" font-family="DejaVu Sans" font-weight="bold">FIELD / {num}</text>
      <text x="17" y="58" font-size="21" letter-spacing="-1" fill="{ink}" font-weight="bold" font-family="DejaVu Serif">{title}</text>
      <text x="17" y="138" font-size="5.7" letter-spacing="1" fill="{ink}" font-family="DejaVu Sans">PAPER STUDIES</text>
    </g>'''

def artwork(kind):
    bg = PALETTES[kind][4] if kind!="edition" else "#e6e4d7"
    if kind=="edition":
        books=book("tide",13,1.12,576,52)+book("dune",4,.91,501,127)+book("ridge",-12,1.32,369,47)
        note='''<g fill="#2b3b30" font-family="DejaVu Sans">
          <text x="29" y="41" font-size="13" font-weight="bold" letter-spacing="2">FIELD PRESS</text>
          <text x="26" y="134" font-family="DejaVu Serif" font-size="56" letter-spacing="-3">Paper</text>
          <text x="26" y="191" font-family="DejaVu Serif" font-size="56" letter-spacing="-3">Studies.</text>
          <path d="M30 213 H186" stroke="#73806c" stroke-width="1"/>
          <text x="30" y="238" font-size="12" letter-spacing="1.3">SERIES 01　/　3 PIECES</text></g>'''
    else:
        _,_,name,num,_=PALETTES[kind]
        note=f'''<g fill="#39493c" font-family="DejaVu Sans">
          <text x="29" y="43" font-size="14" font-weight="bold" letter-spacing="2">PAPER / {num}</text>
          <text x="29" y="236" font-size="21" letter-spacing="2">{name}</text></g>'''
        books=book(kind,-12,1.42,293,39)
    rules=''.join(f'<path d="M{614+i*9} 247v{-10 if i%5==0 else -5}" stroke="#616e61" opacity=".55"/>' for i in range(10))
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 266" width="720" height="266">
    <defs><filter id="shadow" x="-.4" y="-.4" width="2" height="2"><feGaussianBlur stdDeviation="4"/></filter>
    <clipPath id="jacket"><rect x="11" y="61" width="110" height="66"/></clipPath>
    <pattern id="cloth" width="3" height="3" patternUnits="userSpaceOnUse"><path d="M0 0H3M0 0V3" stroke="#fff8da" stroke-width=".3" opacity=".18"/></pattern>
    <pattern id="grain" width="6" height="7" patternUnits="userSpaceOnUse"><circle cx="1" cy="2" r=".45" fill="#4c5346" opacity=".16"/><circle cx="4.4" cy="5" r=".6" fill="#fff" opacity=".32"/></pattern>
    </defs><rect width="720" height="266" fill="{bg}"/><rect width="720" height="266" fill="url(#grain)"/>{note}{books}{rules}</svg>'''

if __name__ == "__main__":
    OUT.mkdir(parents=True,exist_ok=True)
    with TemporaryDirectory() as d:
        for name in ["edition", *PALETTES]:
            svg=Path(d)/(name+".svg")
            svg.write_text(artwork(name))
            run(["inkscape",str(svg), "--export-type=png","--export-filename="+str(OUT/(name+".png"))],check=True)
