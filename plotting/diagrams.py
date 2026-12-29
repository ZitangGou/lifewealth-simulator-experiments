"""Figures 3 and 4. Draw the method in vector form, without product screenshots.

This script shares the publication typography and palette of plot.py.
Run with --formats pdf svg png for the three publication formats.
"""
import argparse
from pathlib import Path
import sys
sys.dont_write_bytecode = True

from plot import S, apply_publication_style, finalize_figure, plt, mpl
from matplotlib.patches import Polygon, Circle, FancyBboxPatch
from matplotlib.lines import Line2D

HERE = Path(__file__).resolve().parent
INK, TEXT, BLUE, RED = S.ink, S.gray, "#804D31", S.red
NAVY, TEAL, WHITE = "#34382A", "#1D6B5D", "#FFFFFF"
PALE, MINT, LINE = "#F3EEE4", "#E4F0EA", "#D6D1C6"
# Use the original aspect ratios to retain the line and page breaks.
WIDTH = 397.988
HEIGHT = {"system": 191.990, "nl-preview": 113.991}

class Plate:
    def __init__(self, name):
        h=HEIGHT[name]
        self.fig=plt.figure(figsize=(WIDTH/36, h/36))
        self.ax=self.fig.add_axes([0,0,1,1], xlim=(0,WIDTH),ylim=(h,0))
        self.ax.set_axis_off()

    def text(self,x,y,value,size=8.45,col=INK,bold=False,ha="left",**kw):
        return self.ax.text(x,y,value,ha=ha,va="center",color=col,fontsize=size*2,
                            weight="bold" if bold else "normal",zorder=8,**kw)

    def box(self,x,y,w,h,fill,r=0,stroke="none",lw=.75,z=1):
        self.ax.add_patch(FancyBboxPatch((x,y),w,h,boxstyle=f"round,pad=0,rounding_size={r}",
                         fc=fill,ec=stroke,lw=lw*2,zorder=z))

    def dot(self,x,y,r,fill,ec="none",lw=.75,z=6):
        self.ax.add_patch(Circle((x,y),r,fc=fill,ec=ec,lw=2*lw,zorder=z))

    def line(self,pts,col=TEXT,lw=.9,ls="-",z=4):
        self.ax.add_line(Line2D(*zip(*pts),color=col,lw=2*lw,ls=ls,
                                 solid_capstyle="round",solid_joinstyle="round",zorder=z))

    def poly(self,pts,fill,edge="none",lw=1,z=5):
        self.ax.add_patch(Polygon(pts,fc=fill,ec=edge,lw=lw*2,joinstyle="round",zorder=z))

    def arrow(self,x,y,u,v,col=BLUE,lw=1.15,head=3.6):
        import math
        a,b=(u-x)/math.hypot(u-x,v-y),(v-y)/math.hypot(u-x,v-y)
        X,Y=u-head*a,v-head*b
        self.line([(x,y),(X+.45*a,Y+.45*b)],col,lw)
        self.poly([(u,v),(X+b*head*.61,Y-a*head*.61),(X-b*head*.61,Y+a*head*.61)],col)

    def icon(self,x,y,k,size=14,col=BLUE,fill=PALE):
        # Hand-drawn line symbols share a 16-unit grid and rounded joins.
        s=size/16
        def L(points,width=1.3,c=col):
            self.line([(x+u*s,y+v*s) for u,v in points],c,width*s,z=6)
        def R(u,v,w,h,f=fill,r=1,edge=col):
            self.box(x+u*s,y+v*s,w*s,h*s,f,r*s,edge,1.2*s,z=4)
        def O(u,v,r,f=col):
            self.dot(x+u*s,y+v*s,r*s,f)
        if k=="house":
            self.poly([(x+2*s,y+6.5*s),(x+8*s,y+s),(x+14*s,y+6.5*s),
                       (x+14*s,y+14*s),(x+2*s,y+14*s)],fill)
            L([(.6,7.6),(8,1),(15.4,7.6)])
            L([(2.45,6.3),(2.45,14.4),(13.55,14.4),(13.55,6.3)])
            L([(6,14.4),(6,9),(10,9),(10,14.4)])
        elif k=="market":
            L([(1,2),(1,14.8),(15.3,14.8)])
            for u,h in [(4.3,4),(8.6,6.7),(13,9.6)]:
                R(u-1.2,14.8-h,2.4,h,fill,.1)
            L([(3.5,7.4),(6.4,4.1),(8.2,5.1),(12.9,.9)],1.15)
            L([(10,.9),(12.9,.9),(12.9,3.4)],1.15)
        elif k=="speech":
            R(1,.9,14,11,fill,2.3)
            self.poly([(x+3*s,y+10.7*s),(x+3*s,y+15*s),(x+8*s,y+10.7*s)],fill)
            L([(3,11.85),(3,15),(7.1,11.85)])
            for u in (4.7,8,11.3): O(u,6.5,.9)
        elif k=="book":
            R(2,.8,12.8,14.4,fill,1.8)
            L([(5,.8),(5,15.2)],1)
            for v in [4.6,8,11.4]:
                L([(.35,v),(3,v)],1.25)
                L([(7.5,v),(12 if v<11 else 10.5,v)],1)
        elif k=="doc":
            R(2,.85,11.1,14,fill,1.25)
            L([(5,4),(10,4)],1.1)
            L([(5,7),(8.5,7)],1.1)
            O(11.7,11.6,4.2,col)
            L([(9.7,11.65),(11.2,13.1),(13.9,10)],1.2,WHITE)
        elif k=="calendar":
            R(1,2.8,14,12,fill,1.6)
            L([(1,6.2),(15,6.2)],1.15)
            for u in [4.5,11.5]: L([(u,.6),(u,4.2)],1.55)
            for v in [9,12]:
                for u in [4.6,8,11.4]: O(u,v,.77)
        elif k=="copy":
            R(1,3.8,10.6,11.4,fill,1.5)
            R(4.65,.75,10.4,11.5,WHITE,1.5)
            for v in [4.3,7,9.7]: L([(7,v),(12.6 if v<9 else 10.3,v)],1)
        elif k in ("tick","stop","next","back"):
            O(8,8,7.8,col)
            if k=="tick": L([(4.1,8),(6.8,10.8),(12,5.3)],1.65,WHITE)
            if k=="stop":
                L([(8,4),(8,9)],1.7,WHITE)
                O(8,11.8,.95,WHITE)
            if k in ("next","back"):
                a=1 if k=="next" else -1
                L([(8-a*4.6,8),(8+a*4.5,8)],1.5,WHITE)
                L([(8+a*.85,4.45),(8+a*4.5,8),(8+a*.85,11.55)],1.5,WHITE)

    def heading(self,x,y,k,title,color=BLUE,fill=PALE,fs=10.25,sz=14):
        self.icon(x,y-sz/2,k,sz,color,fill)
        self.text(x+sz+4,y,title,fs,INK,True)

def system():
    p=Plate("system")
    p.heading(3,8.5,"house","Household plans")
    p.heading(207,8.5,"market","Shared market paths",TEAL,MINT)
    p.line([(198,3),(198,58)],LINE,.7)
    # The point and diamond repeat the rent/buy keys from Figures 5, 6 and 8.
    p.text(3,33,"Age 35",8.8,INK,True)
    p.line([(34,33),(42,33)],TEXT)
    p.line([(51,24.8),(42,24.8),(42,41.2),(51,41.2)],TEXT)
    p.poly([(51,21.7),(54.1,24.8),(51,27.9),(47.9,24.8)],RED)
    p.dot(51,41.2,3,S.blue)
    p.text(59,24.8,"Buy",8.7,RED,True)
    p.text(85,24.8,"Down payment + mortgage",8.4)
    p.text(59,41.2,"Rent",8.7,S.blue,True)
    p.text(85,41.2,"Annual rent",8.4)
    p.icon(3,48.5,"speech",10,BLUE,WHITE)
    p.text(17,53.5,"Preview event drafts on a copy (Fig. 4).",8.15,TEXT)
    # A possible bootstrap draw. The colored pairs are joint observations,
    # never individual series. Ellipses denote the other sampled blocks.
    p.text(207,22.5,"Bootstrap equities, bonds, and inflation jointly.",8.35)
    for i,(label,tint,color) in enumerate([("2019–20",MINT,TEAL),("2016–17",PALE,BLUE),
                                           ("2019–20",MINT,TEAL)]):
        x=207+i*41
        p.box(x,30,38,13.2,tint,2.4)
        p.text(x+19,36.5,label,8.05,color,True,"center")
    p.text(335,35.5,"…",10,INK,True,"center")
    p.arrow(344,36.5,355,36.5,TEAL,1.05,3.6)
    p.text(395,36.5,"50 years",8.65,TEAL,True,"right")
    p.text(207,53.5,"25 two-year blocks per path",8.1,TEXT)
    p.text(395,53.5,"5,000 paths",8.4,TEAL,True,"right")

    # Each plan and its paired draws feed both computations.
    for cx,color,caption in [(96,BLUE,r"Net obligation  $C_{j,t}$"),(300,TEAL,r"Real growth  $G_{j,t}$")]:
        p.line([(cx-92,64.3),(cx+92,64.3)],LINE,.65)
        p.box(cx-44,60,88,10,WHITE,z=5)
        p.text(cx,65,caption,8.2,color,True,"center")
        p.arrow(cx,70.5,cx,76.2,color,1.08,3.5)
    p.box(1,77,396,23,NAVY,3.6)
    p.icon(7,81.3,"book",14.5,WHITE,NAVY)
    p.text(27,88.4,"Annual cash-flow ledger",10.5,WHITE,True)
    p.line([(155,81.5),(155,95.5)],"#878A79",.7)
    p.text(168,88.4,r"Start  $s$",8.9,WHITE,True)
    p.arrow(204,88.4,234,88.4,"#E7C8A6",1,3.3)
    p.text(268,88.4,r"Retirement  $\tau$",8.8,WHITE,True,"center")
    p.arrow(302,88.4,335,88.4,"#E7C8A6",1,3.3)
    p.text(388,88.4,r"Last year  $T$",8.8,WHITE,True,"right")

    for x,c in [(96,BLUE),(300,TEAL)]: p.arrow(x,100,x,107,c,1.1,3.5)
    p.line([(198,109),(198,190)],LINE,.75)
    p.heading(3,115,"next","Forward settlement",BLUE,fs=10.35,sz=13.5)
    p.heading(207,115,"back","Backward recursion · fixed budget",TEAL,fs=10.05,sz=13.5)
    p.box(3,125,187,20,PALE,2.4)
    p.box(207,125,188,20,MINT,2.4)
    p.text(96.5,134.6,r"$W_{j,t+1}=(W_{j,t}-C_{j,t})\,G_{j,t}$",10.4,BLUE,False,"center")
    p.text(301,134.6,r"$R_t=\max\{0,\ C_t+R_{t+1}/G_t\}$",10,TEAL,False,"center")
    p.icon(3,149,"stop",10,RED)
    p.text(17,154,r"Record the first shortfall $\gamma_j$ when $W_{j,t}<C_{j,t}$.",8.4)
    p.icon(3,163,"tick",10,TEAL)
    p.text(17,168,r"At retirement, each rule starts with $W_{j,\tau}$.",8.4)
    p.line([(8,175),(8,184),(16,184)],LINE,1)
    for x,w,s in [(17,38,"Fixed"),(59,79,"4% of balance"),(142,48,"Switch")]:
        p.box(x,177,w,13.5,PALE,2.2)
        p.text(x+w/2,183.7,s,8.25,BLUE,True,"center")

    p.text(207,154,r"Set $R_{T+1}=K$. Rank required capital $R_s$.",8.4)
    # 90% of m=5000 at the 4,500th order statistic.
    x=207
    for i in range(20):
        p.box(x+i*9.45,163,8.1,6.2,TEAL if i<18 else "#E6E2D8",.65)
    p.text(207,177.4,"4,500th of 5,000",8.55,TEAL,True)
    p.text(395,177.4,"90% target",8.55,TEAL,True,"right")
    p.text(207,188,"Find the earliest age that meets the target.",8.1,TEXT)
    return p.fig

def preview():
    p=Plate("nl-preview")
    # Original English wording used by the form, with the plan currency.
    p.box(1,.8,396,19.8,PALE,3.3)
    p.icon(6,4,"speech",13.8,BLUE,WHITE)
    p.text(26,10.6,"“At age 35, pay 2,000 per month for 2 years.”",10.45,BLUE,True)
    p.text(389,10.6,"Currency   CNY",8.65,NAVY,True,"right")
    p.heading(3,32.5,"doc","Validate the draft",BLUE,fs=9.8,sz=13.5)
    p.heading(125,32.5,"calendar","Sum by year",BLUE,fs=9.8,sz=13.5)
    p.heading(245,32.5,"copy","Preview on a copy",TEAL,MINT,fs=9.8,sz=13.5)
    for x in [116,236]:
        p.arrow(x-10,32.5,x+3,32.5,BLUE,1.1,3.9)
        p.line([(x-2,43),(x-2,92)],LINE,.7)
    p.text(3,49,"Rule / LLM + fallback",8.25,INK,True)
    p.text(3,61,"Check JSON schema,",8.15)
    p.text(3,71.5,"currency, dates, and bounds.",8.15)
    p.text(3,86.4,"Request missing details.",8.2,BLUE,True)

    p.text(125,49,"24 monthly payments",8.25,INK,True)
    for i,age in enumerate([35,36]):
        y=62+20*i
        p.text(125,y,f"Age {age}",8.35)
        p.text(224,y,"+24,000",8.7,BLUE,True,"right")
        for m in range(12):
            p.box(125+m*8.4,y+6,6.5,4.2,"#C87D55",1)
    p.text(340,48,"Current",8.2,TEXT,True,"right")
    p.text(395,48,"Proposed",8.2,TEAL,True,"right")
    p.line([(245,54.5),(395,54.5)],LINE,.7)
    for i,(label,old,new,color) in enumerate([
            ("First shortfall","None","Age 36",RED),
            ("Unpaid deficit","0","35,107",RED),
            ("Required capital","487,750","528,752",NAVY)]):
        y=62+12.5*i
        p.text(245,y,label,8.15)
        p.text(340,y,old,8.5,TEXT,False,"right")
        p.text(395,y,new,8.8,color,True,"right")
    p.box(1,98,396,15.5,MINT,2.6)
    p.icon(6,100.5,"tick",10.5,TEAL)
    p.text(21,105.8,"Review and confirm to update the plan.",8.6,TEAL,True)
    p.text(389,105.8,"Editing the plan resets the preview.",8.45,INK,False,"right")
    return p.fig

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,default=HERE.parent/"figures")
    parser.add_argument("--formats",nargs="+",choices=["pdf","svg","png"],default=["pdf"])
    opt=parser.parse_args()
    opt.out.mkdir(exist_ok=True,parents=True)
    apply_publication_style()
    mpl.rcParams.update({"mathtext.fontset":"stixsans","mathtext.default":"it"})
    for stem,make in [("system",system),("nl-preview",preview)]:
        finalize_figure(make(),stem,opt.out,opt.formats,dpi=450)

if __name__=="__main__":
    main()
