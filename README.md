# Life Wealth Simulator — Paper Experiments & Reproducibility Package

Official experimental code, derived market series, 32-prompt bilingual event evaluation suite, archived outputs, and publication plotting scripts for:

> **Life Wealth Simulator: Variations on Personal Lifecycle Financial Planning**  
> Daliang Hong, Meiqi Li, Xiangchao Fan, Yanyan Lyu, and Zitang Gou (Fudan University)

- **Interactive Application**: [ccclemenfff/lifewealth-simulator](https://github.com/ccclemenfff/lifewealth-simulator) (offline Windows desktop application for end-user exploration)
- **Paper Experiments & Reproducibility (this repository)**: [ZitangGou/lifewealth-simulator-experiments](https://github.com/ZitangGou/lifewealth-simulator-experiments)

## Repository Structure

```text
├── data/                        # Derived annual return & CPI series (CN 2016–2025, U.S. 1928–2025)
├── lifewealth/                  # Moving-block bootstrap (NumPy PCG64, seed 42) and withdrawal rules
├── simulator/
│   ├── app/                     # Unified JavaScript cash-flow ledger, event parser, and cloned preview engine
│   ├── research/                # Schema-gated hybrid server, 32 bilingual prompts, archived LLM runs, offline verifier
│   └── tests/                   # 44 Node.js unit tests covering ledger settlement, branching, and event drafts
├── experiments/
│   ├── family_scenarios.mjs     # Forward settlement + backward recursion + discounted-obligation equivalence check
│   ├── run_family_scenarios.py  # Paired moving-block path driver (m = 5,000 paths, b ∈ {1, 2, 5})
│   ├── run_lifecycle.py         # Coupled retirement withdrawal replay (Fixed, 4% of balance, Switch)
│   ├── run_cross_market.py      # Full cross-market study (480,000 fixed-plan runs + withdrawal comparisons)
│   ├── run_extended_analysis.py # U.S. age 40–65 sweep, 2x2 Shapley mechanism, 49 historical windows, essential-share sweep
│   ├── run_retirement_control.py# 30-year 69-window retirement-only sequence-of-returns control (Table 5)
│   └── results/                 # Archived JSON results matching all paper tables and figures
└── plotting/                    # Publication vector figure scripts (Figures 3, 4, 5, 6, and 8)
```

## Requirements

- **Python** 3.10+ with `numpy` and `matplotlib` (`pip install -r requirements.txt`)
- **Node.js** 20+ (tested on Node.js v24.22.3; zero external npm dependencies)
- **Hardware**: Single CPU workstation (no GPU required). Full cross-market reruns finish in ~38 s with <400 MiB peak RAM.

## Quick Verification & Reproduction

### 1. Run all 44 JavaScript ledger and event-draft unit tests
```bash
node --test simulator/tests/*.mjs
```

### 2. Verify Table 4 & committable-error preview audit (offline, from archived runs)
```bash
node simulator/research/summarize-events.mjs
```
Recomputes all counts in Table 4 (`Rule parser`: 19/32, `Qwen2.5-1.5B`: 1/16, `gpt-5.6-luna`: 23/32, `Hybrid`: 28/32, `gpt-6.2-sol`: 32/32) and confirms preview shifts on committable errors (`3/4` rule errors with E04 unchanged, `2/2` Hybrid, `1/3` Qwen2.5-1.5B).

To re-run live LLM parsing against an OpenAI-compatible endpoint:
```bash
LIFEWEALTH_MODEL_URL="https://<your-endpoint>/v1" \
LIFEWEALTH_MODEL_KEY="<your-api-key>" \
LIFEWEALTH_MODEL="gpt-5.6-luna" \
node simulator/research/evaluate-events.mjs --cases event-cases-bilingual.json --output out.json
```

### 3. Reproduce main cross-market & lifecycle experiments (Tables 1–3, Figure 5, Figure 6a–b)
```bash
python experiments/run_cross_market.py --household CN --output /tmp/cn_out.json
python experiments/run_cross_market.py --household US --output /tmp/us_out.json
```
Both outputs match `experiments/results/cn_household_cross_market.json` and `experiments/results/us_household_cross_market.json` byte for byte, verifying backward-recursion and discounted-obligation equivalence within 0.005 currency units across all 480,000 fixed-plan runs.

### 4. Reproduce extended analyses (Figure 6c–d, Table 3 Panel C, Figure 8, Appendix B)
```bash
python experiments/run_extended_analysis.py --verify
```
Recomputes and verifies within `1e-9` against archived JSONs:
- U.S. retirement-age sweep (`tau = 40..65`, ages 54–58 reversal window) and `2 x 2` Shapley decomposition (`phi_bal = 5.01 pp` / `66.7%`, `phi_hsg = 2.50 pp` / `33.3%`, conditional 95% CIs, and `1,461/5,000` pathwise reversals)
- 49 overlapping 50-year U.S. historical windows (`1928–2025`, real mortgages reversing across ages 54–57 with `19/49` individual windows, nominal mortgages narrowing reversal to age 54 with `41/49` fixed-budget completions)
- Essential living-cost share sweep (`50%–100%`) under both Monte Carlo and 49 historical windows
- Sensitivity checks (`60/40` equity–bond mix and inflation-deflated nominal mortgages)

### 5. Reproduce the 30-year 69-window retirement-only control (Table 5)
```bash
python experiments/run_retirement_control.py --verify
```

### 6. Regenerate publication vector figures (Figures 3, 4, 5, 6, and 8)
```bash
python plotting/extract_results.py --root . --output plotting/chart_data.json
python plotting/diagrams.py --out figures_out --formats pdf
python plotting/plot.py --out figures_out --formats pdf
```

## Paper-to-Code Map

| Paper Element | Script / Module | Archived Data |
|---|---|---|
| Figure 3 & Figure 4 (Pipeline & Event Preview) | `plotting/diagrams.py`, `simulator/app/event-drafts.mjs` | — |
| Table 1–2, Figure 5 (Shortfall Timing & Capital Thresholds) | `experiments/run_cross_market.py`, `experiments/family_scenarios.mjs` | `experiments/results/{cn,us}_household_cross_market.json` |
| Figure 6 (Coupled Withdrawals, Age Sweep, `2x2` Shapley) | `experiments/run_lifecycle.py`, `experiments/run_extended_analysis.py` | `experiments/results/mechanism_results_us.json` |
| Table 3 & Figure 8 (Sensitivity, 49 Windows, Essential Share) | `experiments/run_cross_market.py`, `experiments/run_extended_analysis.py` | `experiments/results/{historical_lifecycle_us,essential_share_results}.json` |
| Table 4 & Section 4.5 (32 Bilingual Prompts & Preview Audit) | `simulator/research/{event-model,serve-event-drafts,evaluate-events,summarize-events}.mjs` | `simulator/research/event-results*.json` |
| Table 5 (30-Year 69-Window Control) | `experiments/run_retirement_control.py` | `experiments/results/us_paper_results.json` |

## Data Sources & Licensing

- **Code in this repository**: MIT License (see `LICENSE`).
- **U.S. returns & CPI (1928–2025)**: Aswath Damodaran historical annual return series (permitted for research use with attribution) and FRED `CPIAUCNS` (public domain with attribution).
- **Chinese returns & CPI (2016–2025)**: Annual NAV growth figures cited from statutory public ETF disclosures (CSI 300 ETF 510300 and SSE 5-Year Treasury Bond ETF 511010; original disclosure PDFs are not redistributed here) paired with BIS consumer price statistics (BIS statistical-use terms).
- **Archived local model outputs**: Generated from `Qwen2.5-1.5B-Instruct-Q4_K_M` (Apache-2.0).

## Disclaimer

Life Wealth Simulator is an educational and research framework for comparing lifecycle financial plans. It does not provide licensed financial, tax, or investment advice.
