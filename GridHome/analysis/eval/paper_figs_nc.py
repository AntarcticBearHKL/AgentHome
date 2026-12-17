"""Figures restyled for Nature Communications (sans-serif, 1 pt lines, bold lower-case panel letters).

The drawing functions and the data are those of paper_figs; only the style changes. The CREST figure is
drawn here from the official v2.3.3 rerun (CREST_official.json), the result the paper reports.

Usage: python -m eval.paper_figs_nc <output dir>
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib.colors import to_hex  # noqa: E402
from matplotlib.figure import Figure  # noqa: E402

from eval import exp_eval as X  # noqa: E402
from eval import paper_figs as P  # noqa: E402

# Axes that carry a panel letter, by file name: index into fig.axes -> (letter, offset from the axes in points).
PANELS = {
    "fig_example_day": {0: ("a", -24), 1: ("b", -24)},
    "fig_crest_baseline": {0: ("a", -24), 1: ("b", -24)},
    "fig_holiday_activities": {0: ("a", -24)},
    "fig_attribution": {0: ("b", -24), 1: ("c", -24)},
    "fig_stayhome_categories": {0: ("a", -24)},
    "fig_stayhome": {0: ("b", -24), 1: ("c", -3)},
    "fig_policy": {0: ("a", -24), 1: ("b", -24)},
}
# The journal asks for no red/green pairs: greens become amber (appeal) or light blue (rest, hobby, social).
RECOLOUR = {"#7a9e7e": "#E0A458", "#7fa88c": "#8FC1E3"}
CREST_OFFICIAL = X.EXP / "T1" / "crest-baseline-record-2026-11-30" / "official-v2.3.3" / "results" / "CREST_official.json"
RENAME = {"Bank holiday sentence": "Public holiday sentence", "AgentHome (UK bank holiday)": "AgentHome (UK public holiday)"}
STYLE = {"font.family": "sans-serif", "font.sans-serif": ["Arial", "Helvetica", "DejaVu Sans"], "font.size": 8,
         "axes.labelsize": 8, "axes.titlesize": 8, "xtick.labelsize": 7, "ytick.labelsize": 7, "pdf.fonttype": 42,
         "axes.linewidth": 1.0, "xtick.major.width": 1.0, "ytick.major.width": 1.0, "legend.frameon": False,
         "axes.spines.top": False, "axes.spines.right": False}


def restyle(fig: Figure, name: str) -> None:
    for ax in fig.axes:
        title = ax.get_title() or ax.get_title(loc="left")
        ax.set_title("")
        ax.set_title(re.sub(r"^\([a-z]\) ", "", title), loc="left", fontsize=8)
    for text in fig.findobj(matplotlib.text.Text):
        text.set_text(RENAME.get(text.get_text(), text.get_text()))
        text.set_fontfamily("sans-serif")
    for patch in fig.findobj(matplotlib.patches.Patch):
        new = RECOLOUR.get(to_hex(patch.get_facecolor()))
        if new:
            patch.set_color(new)
    for line in fig.findobj(matplotlib.lines.Line2D):
        line.set_color(RECOLOUR.get(to_hex(line.get_color()), line.get_color()))
        if 0 < line.get_linewidth() < 1:
            line.set_linewidth(1.0)
    for lines in fig.findobj(matplotlib.collections.LineCollection):
        lines.set_linewidth([max(1.0, w) for w in lines.get_linewidth()])
    for i, (letter, dx) in PANELS.get(name, {}).items():
        fig.axes[i].annotate(letter, xy=(0, 1), xytext=(dx, 5), xycoords="axes fraction", textcoords="offset points",
                             fontsize=9, fontweight="bold", ha="right", va="bottom", family="sans-serif")


def crest_official(out: Path) -> None:
    res = json.loads(CREST_OFFICIAL.read_text(encoding="utf-8"))
    crest = "#7B5EA7"
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(7.0, 2.7), gridspec_kw={"width_ratios": [1.35, 1]})
    edges = 4 + np.arange(41) / 2
    a1.axvspan(9, 16, color="#EEEEEE", lw=0)
    a1.axhline(0, color="black", lw=1)
    for data, name, c, ls in ((res["real"], "LCL meters", P.REAL, "-"), (res["agent"], "AgentHome", P.SIM, "-"),
                              (res["modes"]["full"], "CREST, weekend mapping", crest, "--")):
        a1.stairs(data["profile"], edges, baseline=None, label=name, color=c, ls=ls, lw=1.5)
    a1.set_xlim(4, 24)
    a1.set_xticks([4, 8, 12, 16, 20, 24], ["04:00", "08:00", "12:00", "16:00", "20:00", "24:00"])
    a1.set_xlabel("Local time")
    a1.set_ylabel("Change (kWh per half-hour)")
    a1.set_title("Holiday load response")
    a1.legend(fontsize=7, loc="upper right")
    rows = [("LCL meters", res["real"]["daytime"], res["real"]["ci"], P.REAL),
            ("AgentHome", res["agent"]["daytime"], res["agent"]["ci"], P.SIM)]
    rows += [(n, res["modes"][m]["mean"], res["modes"][m]["ci"], crest) for m, n in
             (("full", "CREST, weekend mapping"), ("same_date", "CREST, same-date switch"), ("nomap", "CREST, all weekdays"))]
    a2.axvline(0, color="black", lw=1)
    for i, (_, mean, ci, c) in enumerate(rows):
        a2.errorbar(mean, i, xerr=[[mean - ci[0]], [ci[1] - mean]], fmt="o", color=c, ms=4, capsize=3, elinewidth=1.2)
    a2.set_yticks(range(len(rows)), [r[0] for r in rows])
    a2.invert_yaxis()
    a2.set_xlabel("Daytime change (kWh per household)")
    a2.set_title("09:00–16:00")
    fig.tight_layout()
    fig.savefig(out / "fig_crest_baseline.pdf", bbox_inches="tight")
    plt.close(fig)


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    plt.rcParams.update(STYLE)
    save = Figure.savefig

    def savefig(fig, path, *args, **kwargs):
        if Path(path).suffix == ".pdf":
            restyle(fig, Path(path).stem)
            save(fig, path, *args, **kwargs)

    Figure.savefig = savefig
    try:
        ev = json.loads((X.EXP / "EVENTS.json").read_text(encoding="utf-8"))
        ex = json.loads((X.EXP / "EVENTS_explore.json").read_text(encoding="utf-8"))
        P.example_day(out)
        P.holiday_activities(ex, out)
        P.attribution(ev, out)
        P.stayhome_categories(ev, out)
        P.stayhome(ex, out)
        P.policy(out)
        P.wakes_day(out)
        crest_official(out)
    finally:
        Figure.savefig = save


if __name__ == "__main__":
    main(Path(sys.argv[1]))
