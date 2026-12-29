# Life Wealth Simulator v10 · Figures 3–6 and 8

The manuscript uses the compiled vector PDFs in `figures/`. Select `main.tex` and pdfLaTeX on Overleaf. No Python or shell escape is required to typeset the manuscript. The product walkthrough, event illustrations and interface captures (Figures 1, 2 and 7) are unchanged from v9.

## Redrawing the plots

Run from the top level of the manuscript. The reference render uses CPython 3.12 with Liberation Sans installed. The script falls back to Arial, Helvetica or DejaVu Sans. Changing fonts can change label widths.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r plotting/requirements.txt
.venv/bin/python plotting/diagrams.py
.venv/bin/python plotting/plot.py
.venv/bin/python plotting/diagrams.py --out exports --formats pdf svg png
.venv/bin/python plotting/plot.py --out exports --formats pdf svg png
latexmk -pdf -halt-on-error main.tex
```

The diagrams script writes `figures/system.pdf` and `figures/nl-preview.pdf`. Its icons, arrows, equations and amount labels are vector elements. PNG exports use 450 dpi for both diagrams.

The plot script only replaces `figures/lifecycle.pdf`, `figures/withdrawals.pdf`, and `figures/essential-share.pdf`. Vector PDFs embed TrueType fonts. SVG retains editable text. PNG exports use 300 dpi for the two line charts and 600 dpi for the four-panel figure.

## Method diagrams

* Figure 3 combines the two inputs to the annual ledger. The top right illustrates a possible draw of adjacent annual observations with replacement under the two-year baseline. The sample blocks explain the method and do not identify a particular simulated path. Each path provides a minimum balance for the fixed schedule. Ranking 5,000 minimum balances gives the amount required for the target share. The row of twenty segments shows 90% in 5% increments.
* Figure 4 uses the monthly payment example from Section 3.4. The rule parser reads “per month” and a two-year duration as 24 monthly payments. Each of the two rows has 12 marks. The before and after values are the single-plan results in the original preview, rounded to whole CNY. The working copy is separate from the saved plan until confirmation. Figure 7 preserves the product screenshots unchanged.

## Measurements

`chart_data.json` is a complete numerical input to `plot.py`. Its `sources` field records the original experiment files and filters. No model was retrained and no market path was resampled for this revision.

* Figure 5 plots 104 completion rates, one per household, housing choice and retirement age from 40 to 65. The denominator is 5,000 paths for each choice. The plotted points use the original counts. The U.S. values at 61 are 92.06% for renting and 90.90% for buying.
* Figure 6a–b reports 12 path counts. The horizontal axis remains at zero. Bar heights use the counts directly, including 1, 11 and 13. Figure 6c contains 52 differences in mean coverage at the same ages. The light apricot band spans the integer ages at which the difference is positive for buyers and negative for renters. In Figure 6d rows supply retirement savings and columns supply the remaining housing payments. Cell values are differences in percentage points. The color scale has a neutral midpoint at zero and endpoints of −6 and +6.
* Figure 8 contains 24 differences in mean coverage at age 55 for six essential shares. Both plots use the same vertical scale. The historical panel averages 49 overlapping 50-year windows. The value for the simulated renter at a 100% essential share is approximately −0.000835 percentage points, which rounds to 0.00 in the label. All curves retain the underlying observations.

Coverage differences in Figures 6 and 8 are mean budget coverage under 4% of balance minus mean coverage under Fixed. Each observation comes from the archived calculations. Lines connect adjacent evaluated points.

## Optional extraction from the full research workspace

The manuscript can be rebuilt using the included data alone. If the full local FinTech project and original JSON files are available, run the following from the manuscript root. The optional `--check-v9` comparison also expects the v9 project under the workspace root.

```sh
python3 plotting/extract_results.py --root .. --check-v9 --output /tmp/wealth-recheck.json
cmp /tmp/wealth-recheck.json plotting/chart_data.json
```

## Figure design

The Python implementation follows [Chen Liu's figures4papers scientific-figure-making guide](https://github.com/ChenLiu-1996/figures4papers/tree/daa2833f03878454cb9b6ad3f9ecb68acad36ade/scientific-figure-making) ([CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)). It adapts the guide's sans-serif type, open axes, bar hatching and vector exports to the paper's existing figure widths. Manual panel positions reserve space for the legends and labels. The plots use the Life Wealth Simulator project data.


The colors follow the Variations interface, with the warm clay and green pairing also seen in [figure_MACL](https://github.com/ChenLiu-1996/figures4papers/blob/daa2833f03878454cb9b6ad3f9ecb68acad36ade/figure_MACL/plot_exp_qa.py). Figure 1 provides the exact colors for buying (`#B54A2C`) and renting (`#1D6B5D`). The ledger is olive (`#34382A`), the monthly marks use the product accent (`#C87D55`), and the hatched bars use the color of the family-care illustration (`#E4C5B1`). In the plotting scripts, names such as `blue` and `red` refer to the original series roles. Only their display colors have changed.
