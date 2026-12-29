"""Redraw only the three quantitative figures in Life Wealth Simulator v10.

Publication conventions adapted from Chen Liu, figures4papers (CC BY-NC 4.0)
https://github.com/ChenLiu-1996/figures4papers/tree/daa2833f03878454cb9b6ad3f9ecb68acad36ade/scientific-figure-making
See README.md for inputs, units, and reproduction instructions.
"""
import argparse
from dataclasses import dataclass
import json
import os
from pathlib import Path

os.environ.setdefault("SOURCE_DATE_EPOCH", "1798070400")
import matplotlib as mpl
mpl.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
from matplotlib.patches import Patch, Rectangle
from matplotlib.colors import LinearSegmentedColormap, TwoSlopeNorm
import numpy as np

HERE = Path(__file__).resolve().parent

@dataclass(frozen=True)
class FigureStyle:
    ink: str = "#282720"
    gray: str = "#625E50"
    grid: str = "#E6E2D8"
    blue: str = "#1D6B5D"
    red: str = "#B54A2C"
    blue_fill: str = "#508577"
    green_fill: str = "#E4C5B1"
    band: str = "#F6E5CD"
    line: float = 3.2
    pt: float = 16
    width: float = 400

S = FigureStyle()
COL = {"buy": S.red, "rent": S.blue}
MS = {"buy": "D", "rent": "o"}
LS = {"buy": (0, (3.5, 1.85)), "rent": "-"}
REF = (0, (1.4, 2.2))

def apply_publication_style():
    mpl.rcParams.update({
        "font.family": "sans-serif",
        "font.sans-serif": ["Liberation Sans","Arial","Helvetica","DejaVu Sans"],
        "font.size": S.pt, "font.weight": "regular", "text.color": S.ink,
        "axes.spines.top": False, "axes.spines.right": False,
        "axes.linewidth": 1.75, "axes.edgecolor": S.ink, "axes.labelcolor": S.ink,
        "axes.labelsize": 17, "axes.labelpad": 3, "axes.axisbelow": True,
        "xtick.color": S.ink, "ytick.color": S.ink,
        "xtick.major.size": 4, "ytick.major.size": 4,
        "xtick.major.width": 1.5, "ytick.major.width": 1.5,
        "xtick.major.pad": 3, "ytick.major.pad": 3,
        "legend.frameon": False, "legend.fontsize": 16, "legend.handletextpad": .5,
        "legend.borderpad": 0, "legend.columnspacing": 2,
        "lines.solid_capstyle": "round", "lines.dash_capstyle": "butt",
        "hatch.linewidth": 0.85, "figure.facecolor": "white", "axes.facecolor": "white",
        "pdf.fonttype": 42, "ps.fonttype": 42, "svg.fonttype": "none",
        "svg.hashsalt": "LifeWealth-v10", "path.simplify": False,
        "axes.unicode_minus": True, "savefig.transparent": False,
    })

def check_data(d):
    ages = d["ages"]
    assert ages == list(range(40,66)) and d["paths"] == 5000
    lc, wd, sh = (d[k] for k in ("lifecycle","withdrawals","essential_share"))
    def check(values,x):
        assert len(x)==len(values) and np.all(np.isfinite(values))
    for profile in ("CN","US"):
        for k in COL:
            check(lc[profile][k],ages)
            assert all(0<=p<=100 for p in lc[profile][k])
        v = wd["bars"][profile]
        for cat in ("essential","full"):
            check(v[cat],wd["rules"])
            assert all(0<=c<=v["reached"]<=d["paths"] for c in v[cat])
    for row in lc["markers"]:
        assert row["pct"] == lc[row["profile"]][row["housing"]][ages.index(row["age"])]
    assert { (x["balance"],x["housing"]) for x in wd["mechanism"] } == {(i,j) for i in COL for j in COL}
    for k in COL:
        check(wd["sweep"][k],ages)
        for sample in ("mc","hist_49w"):
            check(sh[sample][k],sh["shares_pct"])
        assert np.isclose(sh["mc"][k][sh["shares_pct"].index(sh["baseline_pct"])],
                          wd["sweep"][k][ages.index(sh["age"])])
    assert [a for a,b,r in zip(ages,wd["sweep"]["buy"],wd["sweep"]["rent"])
            if b>0>r] == wd["reversal_ages"]

class Canvas:
    """Fixed print grid, in two-point units, to match the manuscript float widths."""
    def __init__(self, height):
        self.h = height
        self.fig = plt.figure(figsize=(S.width/36, height/36))
    def axes(self, left, top, width, height):
        return self.fig.add_axes([left/S.width,1-(top+height)/self.h,width/S.width,height/self.h])
    def text(self, x, y, txt, size=19, weight="bold", color=S.ink, align="left", **kw):
        return self.fig.text(x/S.width,1-y/self.h,txt,ha=align,va="center",
                             fontsize=size,weight=weight,color=color, **kw)
    def key(self, y, handles, **kw):
        self.fig.legend(handles=handles, loc="center", ncol=len(handles),
                        bbox_to_anchor=(.5,1-y/self.h),**kw)

def line_key(kind,label):
    return Line2D([],[],color=COL[kind],ls=LS[kind],lw=S.line,marker=MS[kind],
                  ms=8.5,mec="white",mew=1.2,label=label)

def housing_key(plate, y, ref):
    plate.key(y,[line_key("rent","Rent throughout"),line_key("buy","Buy at age 35"),
                 Line2D([],[],color=S.gray,lw=2,ls=REF,label=ref)],handlelength=2.9)

def make_trend(ax,x,y,k,mark=None):
    ax.plot(x,y,color=COL[k],lw=S.line,ls=LS[k],marker=MS[k],ms=8 if k=="buy" else 9,
            markevery=mark,mec="white",mew=1.35,clip_on=False,zorder=4)

def point(ax,x,y,k):
    ax.plot([x],[y],marker=MS[k],color=COL[k],ms=11.5,mec="white",mew=1.8,
            zorder=6,clip_on=False)

def callout(ax,pos,at,label,k,ha="left"):
    ax.annotate(label,xy=pos,xytext=at,ha=ha,va="center",color=COL[k],
                fontsize=15.7,weight="bold",zorder=5,bbox=dict(pad=.08,fc="white",ec="none"),
                arrowprops=dict(arrowstyle="-",color=COL[k],lw=1.5,shrinkA=3,shrinkB=5))

def signed(x):
    return f"{x:+.2f}".replace("-","−") if abs(x)>=.005 else "0.00"

def lifecycle(d):
    plate=Canvas(144.72)
    life=d["lifecycle"]
    for i,(profile,title) in enumerate([("CN","(a) Chinese household"),("US","(b) U.S. household")]):
        left=38+193*i
        plate.text(left,6,title)
        ax=plate.axes(left,17,161,88)
        ax.set(xlim=(40,65),ylim=(0,105),xticks=range(40,66,5))
        ax.set_yticks(range(0,101,25),[f"{n}%" for n in range(0,101,25)])
        ax.grid(axis="y",lw=1,color=S.grid)
        ax.set_xlabel("Retirement age")
        if not i:
            ax.set_ylabel("Completion rate")
        ax.axhline(life["target_pct"],color=S.gray,lw=2,ls=REF,zorder=2)
        for k in ("rent","buy"):
            make_trend(ax,d["ages"],life[profile][k],k,[0,5,10,15,20,25] if not i else [0,5,10,15,25])
        for item in life["markers"]:
            if item["profile"]!=profile:
                continue
            k,x,y=item["housing"],item["age"],item["pct"]
            if profile=="US" and x==61:
                rent=life[profile]["rent"][d["ages"].index(x)]
                assert all(next(a for a,p in zip(d["ages"],life[profile][h]) if p>=life["target_pct"])==x
                           for h in COL)
                ax.plot(x,rent,"o",mec=S.blue,mew=2.6,mfc="white",ms=15,clip_on=False,zorder=6)
                ax.plot(x,y,"D",mec="white",mew=1.1,mfc=S.red,ms=8,zorder=7)
                ax.annotate(f"Age {x}",xy=(x,rent),xytext=(42,77),weight="bold",
                            ha="left",va="center",fontsize=16,bbox=dict(pad=.08,fc="white",ec="none"),
                            arrowprops=dict(arrowstyle="-",color=S.gray,lw=1.4,shrinkA=4,shrinkB=10))
                for name,rate,yt in [("Rent",rent,64),("Buy",y,51)]:
                    for xp,lab in [(42,name),(45.6,f"{rate:.2f}%")]:
                        ax.text(xp,yt,lab,va="center",color=COL[name.lower()],fontsize=15.7,
                                weight="bold",bbox=dict(pad=.1,fc="white",ec="none"))
                continue
            point(ax,x,y,k)
            xy,ha,desc={
              ("CN",47): ((50.0,77.5),"left",f"Age {x} · {y:.2f}%"),
              ("CN",55): ((55.3,37),"left",f"{y:.2f}% ceiling"),
              ("US",55): ((55.65,15.3),"left",f"Age {x} · {y:.2f}%"),
            }[profile,x]
            callout(ax,(x,y),xy,desc,k,ha)
    housing_key(plate,138,"90% target")
    return plate.fig

def annotate_bars(ax, bars):
    for bar in bars:
        value=bar.get_height()
        ax.annotate(f"{int(value):,}",bbox=dict(pad=.15,fc="white",ec="none"),xy=(bar.get_x()+bar.get_width()/2,value),
                    xytext=((-1.8 if bar.get_x()<0 else 1.8) if bar.get_x()<.35 else 0,3.5),textcoords="offset points",va="bottom",ha="center",
                    weight="bold",fontsize=15.6)

def make_grouped_bar(ax,counts,rules):
    ax.set(xlim=(-.53,2.53),ylim=(0,5000))
    ax.set_xticks(range(3),rules)
    ax.set_yticks([0,2500,5000],["0","2,500","5,000"])
    ax.tick_params(axis="x",length=0,pad=5)
    ax.grid(axis="y",color=S.grid,lw=1)
    key=[]
    for row,dx,face,hatch,name in [
            ("essential",-.227,S.blue_fill,None,"Essential payments"),
            ("full",.227,S.green_fill,"///","Original budget")]:
        style=dict(facecolor=face,edgecolor=S.ink,hatch=hatch,linewidth=1.35)
        bars=ax.bar(np.arange(3)+dx,counts[row],width=.355,zorder=2,**style)
        for b in bars:
            # At publication scale a dark border alone can dwarf a one-path bar.
            if b.get_height()<20:
                b.set_linewidth(0)
        annotate_bars(ax,bars)
        key.append(Patch(label=name,**style))
    return key

def make_heatmap(plate,rows):
    # The row supplies liquid assets and the column supplies housing payments.
    z={(r["balance"],r["housing"]):r["delta_pp"] for r in rows}
    matrix=np.asarray([[z[x,y] for y in ("buy","rent")] for x in ("buy","rent")])
    norm=TwoSlopeNorm(vmin=-6, vcenter=0, vmax=6)
    cmap=LinearSegmentedColormap.from_list("loss_white_gain",[S.red,"#F7F5F0",S.blue])
    ax=plate.axes(276,132,116,49)
    ax.set(xlim=(0,2),ylim=(2,0))
    ax.set_axis_off()
    for r in range(2):
        for c in range(2):
            value=matrix[r,c]
            fill=cmap(norm(value))
            ax.add_patch(Rectangle((c,r),1,1,facecolor=fill,edgecolor="white",lw=3))
            ax.text(c+.5,r+.5,signed(value),ha="center",va="center",fontsize=21,weight="bold",
                    color="white" if abs(value)>4 else S.ink)
    plate.text(334,114,"Housing schedule",16,"bold",align="center")
    for i,k in enumerate(["Buyer","Renter"]):
        plate.text(305+i*58,125,k,16,"normal",align="center")
        plate.text(271,144+24.5*i,k,16,"normal",align="right")
    plate.text(229,156.5,"Entry balance",15.5,"bold",align="center",rotation=90)
    plate.text(334,192,"4% of balance − Fixed",15.6,"normal",S.gray,align="center")

def withdrawals(d):
    plate=Canvas(201)
    wd=d["withdrawals"]
    for i,(p,name) in enumerate([("CN","(a) Chinese buyer"),("US","(b) U.S. buyer")]):
        left=38+193*i
        v=wd["bars"][p]
        plate.text(left,6,name,18.3)
        plate.text(left+161,6,f'{v["reached"]:,} reach 55',15.5,"normal",S.gray,align="right")
        ax=plate.axes(left,18,161,46)
        if not i:
            ax.set_ylabel("Paths")
        key=make_grouped_bar(ax,v,wd["rules"])
    plate.key(85,key,handlelength=1.7)
    plate.text(38,101,"(c) U.S. coverage gain (pp)",18.3)
    plate.text(231,101,"(d) U.S. coverage gain at 55 (pp)",18.3)
    ax=plate.axes(38,122,161,51)
    ax.set(xlim=(40,65),ylim=(-6,7),xticks=range(40,66,5))
    ax.set_xlabel("Retirement age")
    ax.set_yticks([-6,-3,0,3,6],["−6","−3","0","+3","+6"])
    ax.set_ylabel("4% − Fixed")
    ax.axhline(0,color=S.gray,lw=1.45)
    a,b=wd["reversal_ages"][0],wd["reversal_ages"][-1]
    ax.axvspan(a-.5,b+.5,fc=S.band,zorder=0)
    for k in ("rent","buy"):
        make_trend(ax,d["ages"],wd["sweep"][k],k,[0,5,10,15,20,25])
        point(ax,wd["markers"]["age"],wd["markers"][k],k)
    ax.legend(handles=[line_key("rent","Rent"),line_key("buy","Buy"),
                       Patch(facecolor=S.band,label=f"Ages {a}–{b}")],loc="center",
              bbox_to_anchor=(.50,1.195),handlelength=2.2,columnspacing=1.1,ncol=3,fontsize=15)
    make_heatmap(plate,wd["mechanism"])
    return plate.fig

def essential_share(d):
    plate=Canvas(158)
    sh=d["essential_share"]
    for i,(scenario,title,years) in enumerate([
        ("mc","(a) Monte Carlo","2016–2025 · 5,000 paths"),
        ("hist_49w","(b) U.S. history","1928–2025 · 49 windows")]):
        left=31+191*i
        plate.text(left,6,title,18.5)
        plate.text(left+163,6,years,15.5,"normal",S.gray,"right")
        ax=plate.axes(left,18,163,98)
        ax.set(xlim=(50,100),ylim=(-12,9.5))
        ax.set_yticks(range(-12,10,3),[f"{n:+d}".replace("-","−") if n else "0" for n in range(-12,10,3)])
        ax.set_xticks(sh["shares_pct"],[f"{x}%" for x in sh["shares_pct"]])
        ax.get_xticklabels()[sh["shares_pct"].index(sh["baseline_pct"])].set_weight("bold")
        ax.set_xlabel("Essential share of living costs")
        if not i:
            ax.set_ylabel("Coverage gain (pp)")
        ax.grid(axis="y",lw=1,color=S.grid)
        ax.axhline(0,color=S.gray,lw=1.5)
        ax.axvline(sh["baseline_pct"],color=S.gray,lw=2,ls=REF)
        for k in ("rent","buy"):
            yy=sh[scenario][k]
            make_trend(ax,sh["shares_pct"],yy,k)
            for x in sh["marker_shares_pct"][:-1]:
                y=yy[sh["shares_pct"].index(x)]
                if x==sh["baseline_pct"]:
                    point(ax,x,y,k)
                off=13.5 if k=="buy" else -15
                if scenario=="hist_49w" and k=="rent" and x==50:
                    off=17
                ax.annotate(signed(y),xy=(x,y),xytext=(5,off),textcoords="offset points",
                            ha="left",va="center",fontsize=16.1,weight="bold",color=COL[k],
                            bbox=dict(pad=.06,fc="white",ec="none"))
        ax.annotate(signed(sh[scenario]["buy"][-1]),xy=(100,0),xytext=(0,22),
                    bbox=dict(pad=.06,fc="white",ec="none"),
                    ha="right",va="center",textcoords="offset points",fontsize=16.1,
                    weight="bold",arrowprops=dict(arrowstyle="-",lw=1.25,color=S.gray,shrinkB=5))
    housing_key(plate,151,"70% baseline")
    return plate.fig

def finalize_figure(fig, name, destination, formats, dpi):
    # Retain the common margins and the designed aspect ratio of each float.
    for ext in formats:
        target=destination / (name+"."+ext)
        fig.savefig(target,format=ext,dpi=dpi,facecolor="white",bbox_inches=None)
        print(target)
    plt.close(fig)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,default=HERE.parent/"figures")
    parser.add_argument("--formats",nargs="+",choices=["pdf","svg","png"],default=["pdf"])
    parser.add_argument("--data",type=Path,default=HERE/"chart_data.json")
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    data=json.loads(args.data.read_text(encoding="utf-8"))
    check_data(data)
    apply_publication_style()
    for name,plotter,dpi in [("lifecycle",lifecycle,300),("withdrawals",withdrawals,600),
                             ("essential-share",essential_share,300)]:
        finalize_figure(plotter(data),name,args.out,args.formats,dpi)

if __name__=="__main__":
    main()
