"""RESULTS.md and figures for exp_eval.py (04 §3.4 2×2 scatter, simulability maps)."""
from __future__ import annotations

import math

import numpy as np

FR_OK, FR_PART, THETA = 1.2, 1.5, 0.7
A_METRICS = ["participation", "durations", "wake", "sleep", "sequence", "home", "spouse", "child"]
B_METRICS = ["start_time", "start_count", "interval", "kwh", "shape", "peak", "cv"]


def fmt(x, nd=2):
    if x is None:
        return "–"
    if isinstance(x, float):
        if not math.isfinite(x):
            return "∞"
        return f"{x:.{nd}f}"
    return str(x)


def mark(fr: float) -> str:
    return "✓" if fr <= FR_OK else "~" if fr <= FR_PART else "✗"


def fr_table(block: dict, conds: list[str], metrics: list[str]) -> list[str]:
    lines = ["| Metric | " + " | ".join(conds) + " |", "|---|" + "---:|" * len(conds)]
    for m in metrics:
        cells = []
        for c in conds:
            v = block.get(c, {}).get("fr", {}).get(m)
            if v and v.get('fr') is not None:
                ci = v.get('ci')
                cells.append(f"{fmt(v['fr'])} {mark(v['fr'])}" + (f" [{fmt(ci[0])}, {fmt(ci[1])}]" if ci else ""))
            else:
                cells.append("∞ ✗" if v else "–")
        lines.append(f"| {m} | " + " | ".join(cells) + " |")
    lines.append("| **score (share FR ≤ 1.2)** | " + " | ".join(fmt(block.get(c, {}).get("score")) for c in conds) + " |")
    lines.append("| C2ST AUC | " + " | ".join(fmt(block.get(c, {}).get("c2st")) for c in conds) + " |")
    lines.append("| n | " + " | ".join(fmt(block.get(c, {}).get("n")) for c in conds) + " |")
    return lines


def figures(out: dict, root) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    grid = out.get("J1", {})
    pts = [(c, v["A"], v["B"]) for c, v in grid.items() if v.get("A") is not None and v.get("B") is not None]
    if pts:
        fig, ax = plt.subplots(figsize=(5, 5))
        for c, a, b in pts:
            ax.scatter(a, b, s=40, color="#b4432c" if c == "Ours" else "#2f4d6b")
            ax.annotate(c, (a, b), textcoords="offset points", xytext=(5, 4), fontsize=9)
        ax.axvline(THETA, ls="--", color="#888", lw=1)
        ax.axhline(THETA, ls="--", color="#888", lw=1)
        ax.set_xlim(-0.05, 1.05)
        ax.set_ylim(-0.05, 1.05)
        ax.set_xlabel("A score (share of path-A metrics with FR ≤ 1.2)")
        ax.set_ylabel("B score (share of path-B metrics with FR ≤ 1.2)")
        ax.set_title("2×2 diagnosis (J1)")
        fig.tight_layout()
        fig.savefig(root / "fig_2x2.png", dpi=150)
        plt.close(fig)
    for path, key, metrics in (("A", "T9", A_METRICS), ("B", "T12", B_METRICS)):
        block = out.get(key, {})
        conds = [c for c in ("Ours", "B0", "B1", "B3") if c in block]
        if not conds:
            continue
        mat = np.array([[block[c]["fr"].get(m, {}).get("fr", np.nan) for m in metrics] for c in conds], float)
        fig, ax = plt.subplots(figsize=(1.5 + 0.9 * len(metrics), 1.0 + 0.5 * len(conds)))
        im = ax.imshow(np.clip(mat, 0, 3), cmap="RdYlGn_r", vmin=0.5, vmax=2.0, aspect="auto")
        ax.set_xticks(range(len(metrics)), metrics, rotation=30, ha="right", fontsize=8)
        ax.set_yticks(range(len(conds)), conds, fontsize=9)
        for i in range(len(conds)):
            for j in range(len(metrics)):
                if np.isfinite(mat[i, j]):
                    ax.text(j, i, f"{mat[i, j]:.2f}", ha="center", va="center", fontsize=7)
        ax.set_title(f"Simulability map, path {path} (FR)")
        fig.colorbar(im, ax=ax, fraction=0.03)
        fig.tight_layout()
        fig.savefig(root / f"fig_map_{path}.png", dpi=150)
        plt.close(fig)


def write_report(out: dict, root) -> None:
    L = ["# GridHome T9-T12 results (current paper subset: T9/T12/T10/T11)", ""]
    L += ["FR = distance(sim, real) / median distance between two equal-size real samples (D-88).",
          "✓ FR ≤ 1.2 simulable · ~ 1.2–1.5 partly · ✗ > 1.5 not simulable.", ""]
    L += ["## Cost and exclusions", "",
          "| Exp | Condition | Household-days | Valid | Tokens | USD (allowance) | Median seconds |",
          "|---|---|---:|---:|---:|---:|---:|"]
    for e, conds in out.get("costs", {}).items():
        for c, v in conds.items():
            L.append(f"| {e} | {c} | {v['n']} | {v['valid']} | {v['tokens']:,} | {v['usd']:.3f} | {v['seconds_median']:.0f} |")

    e1 = out.get("T9", {})
    L += ["", "## T9 path A (ATUS test respondents, same households and diary days)", ""]
    L += fr_table(e1, [c for c in ("Ours", "B1", "B3") if c in e1], A_METRICS)
    for c in ("Ours", "B1", "B3"):
        v = e1.get(c)
        if v:
            s = v["summary"]
            L.append(f"\n{c}: mean first wake {s['wake_mean']['sim'] / 60 + 4:.2f} h vs real {s['wake_mean']['real'] / 60 + 4:.2f} h; "
                     f"minutes at home {s['home_minutes']['sim']:.0f} vs {s['home_minutes']['real']:.0f}.")
    g = e1.get("Ours", {}).get("groups", {})
    if g:
        L += ["", "Group differences (Ours vs the ATUS test pool):", "",
              "| Group | Metric | Sim Δ | Real Δ | Rel. error |", "|---|---|---:|---:|---:|"]
        for grp, metrics in g.items():
            for m, v in metrics.items():
                if v:
                    L.append(f"| {grp} | {m} | {v['sim']:.0f} | {v['real']:.0f} | {v['rel_error']:.2f} |")

    e2 = out.get("T12", {})
    L += ["", "## T12 path B, appliance layer (REFIT test houses, same days)", ""]
    e2c = [c for c in ("Ours", "B0", "B1", "B3") if c in e2]
    L += fr_table(e2, e2c, B_METRICS)
    for c in e2c:
        k = e2[c]["kwh_mean"]
        L.append(f"\n{c}: mean day {k['sim']:.2f} kWh vs real {k['real']:.2f} kWh.")

    e3 = out.get("E3", {})
    if e3:
        L += ["", "## E3 path B, whole-house layer (London vs LCL test households)", ""]
        e3c = [c for c in ("Ours", "B0", "B1", "B3") if c in e3]
        L += fr_table(e3, e3c, ["kwh", "shape", "peak", "cv"])
        for c in e3c:
            k = e3[c]["kwh_mean"]
            co = e3[c].get("coincidence")
            L.append(f"\n{c}: mean day {k['sim']:.2f} kWh vs LCL {k['real']:.2f} kWh"
                     + (f"; coincidence-factor relative error {co['rel_error']:.2f}" if co else "") + ".")

    e4 = out.get("T10", {})
    if e4:
        L += ["", "## T10 price response (PB3)", "",
              f"Real LCL ToU change during events: {fmt(e4.get('real', {}).get('total_kwh'), 3)} kWh per household-event.", "",
              "| Condition | Change kWh | Direction agreement | Magnitude ratio [95% CI] | Rebound kWh | look_at display / day |",
              "|---|---:|---:|---|---:|---:|"]
        for c in ("I1", "I2", "I3"):
            v = e4.get(c)
            if v:
                mag = v.get("magnitude")
                ratio = f"{fmt(mag['ratio'])} [{fmt(mag['ci'][0])}, {fmt(mag['ci'][1])}]" if mag else "–"
                L.append(f"| {c} | {fmt(v.get('total_kwh'), 3)} | {fmt(v.get('direction_agreement'))} | {ratio} | "
                         f"{fmt(v.get('rebound_kwh'), 3)} | {fmt(v.get('look_at_display_per_day'))} |")
        if e4.get("placebo_tost"):
            t = e4["placebo_tost"]
            L.append(f"\nPlacebo TOST: I2 change {t['effect']:.3f} vs bound ±{t['bound']:.3f} → equivalent: {t['equivalent']}.")
        if e4.get("dose"):
            L.append(f"\nDose: I3 − I1 = {e4['dose']['I3_minus_I1_kwh']:.3f} kWh, one-sided p = {e4['dose']['p_one_sided']:.3f}.")

    e56 = out.get("E5E6", {})
    if e56.get("A"):
        L += ["", "## E5 ablations and A6 on the shared subset, path A", ""] + fr_table(e56["A"], list(e56["A"].keys()), A_METRICS)
    if e56.get("B"):
        L += ["", "Path B on the REFIT subset:", ""] + fr_table(e56["B"], list(e56["B"].keys()),
                                                              ["start_time", "start_count", "kwh", "shape", "peak"])
    e6 = out.get("T11", {})
    if e6.get("tests"):
        L += ["", f"## T11 energy blindness, paired Ours vs A6 (n = {e6['n']})", "",
              "| Measure | Ours | A6 | Δ | p | p (Holm) |", "|---|---:|---:|---:|---:|---:|"]
        for k, v in e6["tests"].items():
            L.append(f"| {k} | {fmt(v['ours'])} | {fmt(v['a6'])} | {fmt(v['diff'])} | {fmt(v['p'], 3)} | {fmt(v.get('p_holm'), 3)} |")
    e9 = out.get("E9", {})
    if any(c in e9 for c in ("Ours", "B1")):
        L += ["", "## E9 action sequences (CASAS test homes)", "",
              "| Condition | n | Activity transition L1 | Segment duration W1 (min) | Room transition L1 |", "|---|---:|---:|---:|---:|"]
        for c in ("Ours", "B1"):
            v = e9.get(c)
            if v:
                L.append(f"| {c} | {v['n']} | {fmt(v['activity_transition_l1'])} | {fmt(v['segment_duration_w1'])} | {fmt(v['room_transition_l1'])} |")
    pt = out.get("paired", {})
    if pt:
        L += ["", "## Paired comparisons, Ours vs each baseline (bootstrap over shared households, Holm within family)", "",
              "ΔFR < 0 means Ours is closer to the real data.", "",
              "| Family | Test | n | ΔFR | 95% CI | p (one-sided) | p (Holm) |", "|---|---|---:|---:|---|---:|---:|"]
        for fam in ("PA", "PB"):
            for k, v in pt.get(fam, {}).items():
                L.append(f"| {fam} | {k} | {v['n']} | {fmt(v['delta'])} | [{fmt(v['ci'][0])}, {fmt(v['ci'][1])}] | {fmt(v['p_one_sided'], 3)} | {fmt(v.get('p_holm'), 3)} |")
    for key, title in (("E2", "E2"), ("E3", "E3")):
        block = out.get(key, {})
        rows = [(c, block[c]["decomposition"]) for c in ("Ours", "B0", "B1", "B3") if isinstance(block.get(c), dict) and block[c].get("decomposition")]
        if rows:
            L += ["", f"## {title} daily energy split into base load and behaviour-driven load", "",
                  "Base load = 10th-percentile half-hour use × 48; the rest is behaviour-driven. Same rule for sim and real; not part of the pre-registered score.", "",
                  "| Condition | Base kWh sim / real | FR base | Behaviour kWh sim / real | FR behaviour |", "|---|---|---:|---|---:|"]
            for c, dcm in rows:
                fb, fh = dcm["fr"].get("kwh_base", {}), dcm["fr"].get("kwh_behaviour", {})
                L.append(f"| {c} | {fmt(dcm['base_kwh']['sim'])} / {fmt(dcm['base_kwh']['real'])} | {fmt(fb.get('fr'))} | "
                         f"{fmt(dcm['behaviour_kwh']['sim'])} / {fmt(dcm['behaviour_kwh']['real'])} | {fmt(fh.get('fr'))} |")
    e8 = out.get("E8", {})
    if e8:
        L += ["", "## E8 synthetic training, real testing (PB2)", "", f"T1: {e8.get('T1')}", ""]
        t2 = e8.get("T2", {})
        if t2:
            L += [f"T2 appliance recognition on real REFIT test houses ({t2.get('n_test_windows')} hour windows; "
                  f"{t2.get('n_days_per_source')} training household-days per source; positives {t2.get('test_positive_share')}).", "",
                  "| Training source | Macro F1 | Washer | Dishwasher | Kettle | Usability |", "|---|---:|---:|---:|---:|---:|"]
            for k in ("Real", "Ours", "B1", "B3", "B0"):
                v = t2.get(k)
                if isinstance(v, dict) and "macro_f1" in v:
                    f = v["f1"]
                    L.append(f"| {k} | {fmt(v['macro_f1'])} | {fmt(f['washer'])} | {fmt(f['dishwasher'])} | {fmt(f['kettle'])} | {fmt(v.get('usability'))} |")
        t3 = e8.get("T3", {})
        if t3:
            L += ["", "T3 peak of N real LCL test households, predicted from the peak-to-mean ratio of each source:", "",
                  "| Source | N=1 | 2 | 5 | 10 | 20 | Mean error | Usability |", "|---|---:|---:|---:|---:|---:|---:|---:|"]
            for k in ("Real", "Ours", "B1", "B3", "B0"):
                v = t3.get(k)
                if v:
                    e = v["error"]
                    L.append(f"| {k} | {' | '.join(fmt(e.get(n)) for n in ('1', '2', '5', '10', '20'))} | {fmt(v['mean_error'])} | {fmt(v.get('usability'))} |")
    b2 = out.get("B2", {})
    if b2:
        L += ["", "## B2 direct ask (distribution level only)", "",
              "Noise floor is one-sided: a real sample of 40 people / 20 household-days against the whole real group.", "",
              "| Path A group:day | FR (participation) |", "|---|---:|"]
        for k, v in b2.get("A", {}).get("cells", {}).items():
            L.append(f"| {k} | {fmt(v.get('fr'))} {mark(v['fr']) if v.get('fr') is not None else ''} |")
        L += ["", "| Path B season:day | FR shape | FR kWh | B2 kWh | Real kWh |", "|---|---:|---:|---:|---:|"]
        for k, v in b2.get("B", {}).get("cells", {}).items():
            L.append(f"| {k} | {fmt(v['shape']['fr'])} | {fmt(v['kwh']['fr'])} | {fmt(v['kwh']['b2'], 1)} | {fmt(v['kwh']['real'], 1)} |")
        L.append(f"\nScores: A {fmt(b2.get('A', {}).get('score'))}, B {fmt(b2.get('B', {}).get('score'))}; unanswered questions {b2.get('unanswered', 0)}.")
    try:
        from eval.report_third import sections
    except ImportError:  # retired with the archived B2/J1/J4 analyses
        def sections(_out: dict) -> list[str]:
            return []
    L += sections(out)
    j4 = out.get("J4", {})
    if j4:
        L += ["", "## J4 LLM behaviour biases (T9 Ours vs the ATUS test pool)", "", "| Bias | Sim | Real |", "|---|---:|---:|"]
        for k, v in j4.items():
            L.append(f"| {k} | {fmt(v['sim'])} | {fmt(v['real'])} |")
    j1 = out.get("J1", {})
    if j1:
        L += ["", "## J1 2×2 diagnosis (θ = 0.7)", "", "| Condition | A score | B score | Cell |", "|---|---:|---:|---|"]
        for c, v in j1.items():
            L.append(f"| {c} | {fmt(v['A'])} | {fmt(v['B'])} | {v['cell'] or '–'} |")
        L += ["", "![2x2](fig_2x2.png)", "", "![map A](fig_map_A.png)", "", "![map B](fig_map_B.png)"]
    (root / "RESULTS.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    try:
        figures(out, root)
    except Exception as err:  # figures are optional
        print("figures failed:", err)
