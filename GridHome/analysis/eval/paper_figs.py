"""Figures for the event paper, drawn from EVENTS.json and EVENTS_explore.json.

Usage: python -m eval.paper_figs <output dir>
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

from eval import exp_eval as X  # noqa: E402

SIM, REAL, GREY = "#C8553D", "#2F6690", "#8A8A8A"
plt.rcParams.update({"font.family": "serif", "font.size": 8, "axes.spines.top": False, "axes.spines.right": False,
                     "axes.linewidth": 0.6, "xtick.major.width": 0.6, "ytick.major.width": 0.6, "legend.frameon": False})

LABEL = {"sleep": "Sleep", "personal_care": "Personal care", "eat": "Eat", "cook": "Cook", "kitchen_cleanup": "Kitchen clean-up",
         "laundry": "Laundry", "cleaning": "Cleaning", "exercise_or_hobby": "Exercise / hobby", "watch_tv": "Watch TV",
         "screen_leisure": "Screen leisure", "read_or_rest": "Read / rest", "socialise_at_home": "Socialise at home",
         "childcare": "Childcare", "work_or_study_at_home": "Work at home", "out": "Out of home", "other": "Other",
         "home_minutes": "At home"}


def holiday_profile(ev: dict, out: Path) -> None:
    sim, real = np.array(ev["T1"]["profiles"]["sim"]), np.array(ev["T1"]["profiles"]["real"])
    hours = 4 + np.arange(48) * 0.5 + 0.25
    fig, axes = plt.subplots(2, 1, figsize=(3.4, 3.0), sharex=True)
    for ax, y, c, name in ((axes[0], sim, SIM, f"AgentHome (n = {ev['T1']['n_sim_households']} households)"), (axes[1], real, REAL, f"LCL smart meters ({ev['T1']['n_real_household_days']:,} household-days)")):
        ax.axvspan(9, 16, color="#EEEEEE", lw=0)
        ax.axhline(0, color="black", lw=0.5)
        ax.bar(hours, y, width=0.45, color=c)
        ax.set_title(name, fontsize=8, loc="left")
        ax.set_ylabel("Δ kWh / half-hour")
    axes[1].set_xticks([4, 8, 12, 16, 20, 24, 28], ["04", "08", "12", "16", "20", "00", "04"])
    axes[1].set_xlabel("Time of day")
    fig.tight_layout()
    fig.savefig(out / "fig_holiday_profile.pdf", bbox_inches="tight")
    plt.close(fig)


def holiday_activities(ex: dict, out: Path) -> None:
    h = ex["holiday_mechanism"]["all"]
    cats = sorted(h["tested"], key=lambda c: h["per_category"][c]["real"])
    cats = [c for c in cats if c != "home_minutes"]
    y = np.arange(len(cats))
    fig, ax = plt.subplots(figsize=(3.4, 3.0))
    sim = [h["per_category"][c]["sim"] for c in cats]
    real = [h["per_category"][c]["real"] for c in cats]
    ci = np.array([h["per_category"][c]["sim_ci"] for c in cats])
    ax.barh(y + 0.2, sim, height=0.38, color=SIM, label="AgentHome (UK bank holiday)")
    ax.errorbar(sim, y + 0.2, xerr=[np.array(sim) - ci[:, 0], ci[:, 1] - np.array(sim)], fmt="none", ecolor="black", elinewidth=0.5, capsize=1.5)
    ax.barh(y - 0.2, real, height=0.38, color=REAL, label="ATUS 2003–2019 (public holiday)")
    ax.axvline(0, color="black", lw=0.5)
    ax.set_yticks(y, [LABEL[c] for c in cats])
    ax.set_xlabel("Δ minutes per person-day")
    ax.legend(loc="lower center", bbox_to_anchor=(0.4, 1.0), ncol=1, fontsize=7)
    fig.tight_layout()
    fig.savefig(out / "fig_holiday_activities.pdf", bbox_inches="tight")
    plt.close(fig)


def stayhome(ex: dict, out: Path) -> None:
    s = ex["stayhome_by_employment"]
    cats = ["home_minutes", "out", "work_or_study_at_home"]
    fig, axes = plt.subplots(1, 2, figsize=(3.4, 2.5), sharey=True)
    for ax, grp, title in ((axes[0], "employed", "Employed"), (axes[1], "not_employed", "Not employed")):
        pc = s[grp]["per_category"]
        x = np.arange(len(cats))
        sim = [pc[c]["sim"] for c in cats]
        ci = np.array([pc[c]["sim_ci"] for c in cats])
        ax.bar(x - 0.2, sim, width=0.38, color=SIM, label="AgentHome")
        ax.errorbar(x - 0.2, sim, yerr=[np.array(sim) - ci[:, 0], ci[:, 1] - np.array(sim)], fmt="none", ecolor="black", elinewidth=0.5, capsize=1.5)
        ax.bar(x + 0.2, [pc[c]["real"] for c in cats], width=0.38, color=REAL, label="ATUS 2020 − 2019")
        ax.axhline(0, color="black", lw=0.5)
        ax.set_xticks(x, ["At\nhome", "Out", "Work\nat home"], fontsize=7)
        ax.set_title(f"{title} (n = {s[grp]['n_sim']})", fontsize=8)
    axes[0].set_ylabel("Δ minutes per day")
    handles, labels = axes[0].get_legend_handles_labels()
    fig.legend(handles, labels, fontsize=7, loc="lower center", ncol=2, bbox_to_anchor=(0.5, 0.0))
    fig.tight_layout(rect=(0, 0.08, 1, 1))
    fig.savefig(out / "fig_stayhome.pdf", bbox_inches="tight")
    plt.close(fig)


def attribution(ev: dict, out: Path) -> None:
    dev = {k: v for k, v in ev["T1_attribution"]["device_kwh_delta"].items() if abs(v) >= 0.01}
    act = {k: v for k, v in ev["T1_attribution"]["person_minutes_delta_all_members"].items() if abs(v) >= 10 and k != "walking"}
    fig, axes = plt.subplots(1, 2, figsize=(3.4, 2.2), gridspec_kw={"width_ratios": [1.1, 1]})
    a = sorted(act, key=act.get)
    axes[0].barh(range(len(a)), [act[k] for k in a], color=[SIM if act[k] > 0 else GREY for k in a])
    axes[0].set_yticks(range(len(a)), [LABEL.get(k, k) for k in a])
    axes[0].axvline(0, color="black", lw=0.5)
    axes[0].set_xlabel("Δ person-minutes")
    axes[0].set_title("What people did", fontsize=8)
    d = sorted(dev, key=dev.get)
    names = {"hob": "Hob", "dishwasher": "Dishwasher", "tv": "TV", "washer": "Washer", "kettle": "Kettle", "light": "Lights", "hair_dryer": "Hair dryer", "oven": "Oven", "microwave": "Microwave", "toaster": "Toaster", "dryer": "Dryer"}
    axes[1].barh(range(len(d)), [dev[k] for k in d], color=[SIM if dev[k] > 0 else GREY for k in d])
    axes[1].set_yticks(range(len(d)), [names.get(k, k) for k in d])
    axes[1].axvline(0, color="black", lw=0.5)
    axes[1].set_xlabel("Δ kWh")
    axes[1].set_title("What it used", fontsize=8)
    fig.tight_layout()
    fig.savefig(out / "fig_attribution.pdf", bbox_inches="tight")
    plt.close(fig)


GROUPS = [("Sleep", ("sleep",), "#4C5B7A"), ("Out of home", ("out",), "#B9B9B9"),
          ("Cook, eat, clean up", ("cook", "eat", "kitchen_cleanup"), "#C8553D"),
          ("TV and screens", ("watch_tv", "screen_leisure"), "#E0A458"),
          ("Rest, hobby, social", ("read_or_rest", "exercise_or_hobby", "socialise_at_home"), "#7FA88C"),
          ("Housework, care, other", ("laundry", "cleaning", "personal_care", "childcare", "work_or_study_at_home", "other"), "#9C89B8")]


def _group_of(act: str) -> int:
    for i, (_, acts, _) in enumerate(GROUPS):
        if act in acts:
            return i
    return len(GROUPS) - 1


def example_day(out: Path, house: str = "t1-11", date: str = "2013-03-29") -> None:
    """One household, the holiday run and its same-day placebo: who did what, and the load."""
    jobs = X.exp_dir("T1") / "jobs"
    runs = [("Same day, no event sentence", jobs / f"Ours__{house}__{date}"), ("Bank holiday sentence", jobs / f"Ours__{house}__{date}__hol")]
    fig, axes = plt.subplots(2, 2, figsize=(7.0, 2.9), sharex=True, gridspec_kw={"height_ratios": [1, 1.25]})
    ymax = 0.0
    loads = []
    for col, (title, d) in enumerate(runs):
        cfg = X.config(d)
        rows = X.read_jsonl(d / "activity.jsonl")
        ax = axes[0, col]
        for k, p in enumerate(cfg["people"]):
            arr = X.person_arrays(rows, p["id"])
            m = arr["minute_act"]
            start = 0
            for t in range(1, 1441):
                if t == 1440 or m[t] != m[start]:
                    g = _group_of(X.R.NAMES[int(m[start])])
                    ax.barh(k, (t - start) / 60, left=4 + start / 60, height=0.6, color=GROUPS[g][2], lw=0)
                    start = t
        ax.set_yticks(range(len(cfg["people"])), [f"Person {k + 1}" for k in range(len(cfg["people"]))])
        ax.invert_yaxis()
        ax.set_title(title, fontsize=8)
        total = X.sim_house_day(d)["total"] / 1000
        loads.append(total)
        ymax = max(ymax, float(total.max()))
    for col, total in enumerate(loads):
        ax = axes[1, col]
        ax.fill_between(4 + np.arange(1440) / 60, total, color=SIM, lw=0, alpha=0.85)
        ax.set_ylim(0, ymax * 1.05)
        ax.set_xlim(4, 28)
        ax.set_xticks([4, 8, 12, 16, 20, 24, 28], ["04", "08", "12", "16", "20", "00", "04"])
        ax.text(0.98, 0.9, f"{total.sum() / 60:.1f} kWh", transform=ax.transAxes, ha="right", fontsize=7)
    axes[1, 0].set_ylabel("Load (kW)")
    handles = [plt.Rectangle((0, 0), 1, 1, color=c) for _, _, c in GROUPS]
    fig.legend(handles, [n for n, _, _ in GROUPS], loc="lower center", ncol=6, fontsize=7, bbox_to_anchor=(0.5, -0.04))
    fig.tight_layout(rect=(0, 0.06, 1, 1))
    fig.savefig(out / "fig_example_day.pdf", bbox_inches="tight")
    plt.close(fig)


def _ci_bar(ax, x, v, color, label=None):
    ax.bar(x, v["mean"], width=0.36, color=color, label=label)
    ax.errorbar(x, v["mean"], yerr=[[v["mean"] - v["ci"][0]], [v["ci"][1] - v["mean"]]], fmt="none", ecolor="black", elinewidth=0.6, capsize=2)


def perception_events(ev: dict, out: Path) -> None:
    """Clock changes and overcast days: events that reach agents only through perception."""
    items = [("Spring clock\nchange, 17–20 h", ev["T2"]["spring"]["evening_17_20"]),
             ("Autumn clock\nchange, 17–20 h", ev["T2"]["autumn"]["evening_17_20"]),
             ("Overcast day,\n08–16 h", ev["T3"]["H3_daytime"])]
    fig, ax = plt.subplots(figsize=(3.5, 2.4))
    for i, (_, v) in enumerate(items):
        _ci_bar(ax, i - 0.19, v["sim"], SIM, "AgentHome" if i == 0 else None)
        _ci_bar(ax, i + 0.19, v["real"], REAL, "LCL smart meters" if i == 0 else None)
    ax.axhline(0, color="black", lw=0.5)
    ax.set_xticks(range(len(items)), [n for n, _ in items], fontsize=7)
    ax.set_ylabel("Δ kWh per household")
    ax.legend(fontsize=7, loc="upper left")
    fig.tight_layout()
    fig.savefig(out / "fig_perception_events.pdf", bbox_inches="tight")
    plt.close(fig)


def policy(out: Path) -> None:
    """T14: household load around the evening window by policy arm, and the window change against control."""
    t14 = X.EXP / "T14"
    pol = json.loads((t14 / "POLICY.json").read_text(encoding="utf-8"))
    arms = [("P1C", "Control", GREY), ("P1A", "Appeal", "#7A9E7E"), ("P1P", "High price (3×)", SIM), ("P1R", "Reward", REAL)]
    start, end = 12 * 60, 24 * 60
    prof: dict[str, list[np.ndarray]] = {a: [] for a, _, _ in arms}
    for d in sorted((t14 / "jobs").iterdir()):
        s = json.loads((d / "summary.json").read_text(encoding="utf-8"))
        if not s.get("valid") or s["condition"] not in prof:
            continue
        w = np.zeros(1440)
        for line in (d / "power_total.jsonl").read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                w[(r["minute"] + 240) % 1440] = r["w"]
        prof[s["condition"]].append(w[start:end].reshape(-1, 30).mean(axis=1) / 1000)
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(7.0, 2.3), gridspec_kw={"width_ratios": [1.6, 1]})
    hours = np.arange(start, end, 30) / 60 + 0.25
    a1.axvspan(17, 20, color="#EFEFEF", lw=0)
    for a, name, c in arms:
        a1.plot(hours, np.mean(prof[a], axis=0), color=c, lw=1.4 if a != "P1C" else 1.2, ls="--" if a == "P1C" else "-", label=name)
    a1.set_xlim(12, 24)
    a1.set_xticks(range(12, 25, 2), [f"{h:02d}:00" for h in range(12, 25, 2)], fontsize=7)
    a1.set_ylabel("Mean household load (kW)")
    a1.legend(fontsize=7, loc="upper center", bbox_to_anchor=(0.5, -0.13), ncol=4)
    a1.set_title(f"(a) Load by arm, {len(prof['P1C'])} households", fontsize=8, loc="left")
    for i, (a, name, c) in enumerate(arms[1:]):
        v = pol["paired"][a]["window"]
        a2.bar(i, v["mean_diff"], width=0.55, color=c)
        a2.errorbar(i, v["mean_diff"], yerr=[[v["mean_diff"] - v["ci"][0]], [v["ci"][1] - v["mean_diff"]]], fmt="none", ecolor="black", elinewidth=0.6, capsize=2)
    a2.axhline(0, color="black", lw=0.5)
    a2.set_xticks(range(3), ["Appeal", "High price", "Reward"], fontsize=7)
    a2.set_ylabel("Δ kWh, 17:00–20:00")
    a2.set_title("(b) Change against control", fontsize=8, loc="left")
    fig.tight_layout()
    fig.savefig(out / "fig_policy.pdf", bbox_inches="tight")
    plt.close(fig)


def robustness(ev: dict, out: Path) -> None:
    """Holiday minus placebo, daytime kWh: main run and the T5 variants."""
    rows = [("Main run, T = 0.7", ev["T1"]["H1c_event_vs_placebo_daytime"]), ("Temperature 0.3", ev["T5"]["T0.3"]),
            ("Temperature 1.0", ev["T5"]["T1.0"]), ("Other wording, T = 0.7", ev["T5"]["holiday_alt_wording"])]
    fig, ax = plt.subplots(figsize=(3.4, 1.7))
    for i, (name, v) in enumerate(rows):
        ax.errorbar(v["mean"], i, xerr=[[v["mean"] - v["ci"][0]], [v["ci"][1] - v["mean"]]], fmt="o", color=SIM, ms=4, elinewidth=1, capsize=2)
        ax.text(4.6, i, f"n = {v['n']}", va="center", fontsize=7)
    ax.axvline(0, color="black", lw=0.5)
    ax.set_yticks(range(len(rows)), [r[0] for r in rows])
    ax.invert_yaxis()
    ax.set_xlim(-0.6, 5.2)
    ax.set_xlabel("Δ daytime kWh, holiday − placebo")
    fig.tight_layout()
    fig.savefig(out / "fig_robustness.pdf", bbox_inches="tight")
    plt.close(fig)


def stayhome_categories(ev: dict, out: Path) -> None:
    pc = ev["T4"]["per_category"]
    tested = ev["T4"]["H4a"]["tested"]
    cats = sorted([c for c in tested if c != "home_minutes"], key=lambda c: pc[c]["real"])
    y = np.arange(len(cats))
    fig, ax = plt.subplots(figsize=(3.4, 2.8))
    sim = np.array([pc[c]["sim"] for c in cats])
    ci = np.array([pc[c]["sim_ci"] for c in cats])
    ax.barh(y + 0.2, sim, height=0.38, color=SIM, label="AgentHome, stay-at-home sentence")
    ax.errorbar(sim, y + 0.2, xerr=[sim - ci[:, 0], ci[:, 1] - sim], fmt="none", ecolor="black", elinewidth=0.5, capsize=1.5)
    ax.barh(y - 0.2, [pc[c]["real"] for c in cats], height=0.38, color=REAL, label="ATUS 2020 − 2019")
    ax.axvline(0, color="black", lw=0.5)
    ax.set_yticks(y, [LABEL[c] for c in cats])
    ax.set_xlabel("Δ minutes per respondent-day")
    ax.legend(loc="lower center", bbox_to_anchor=(0.4, 1.0), fontsize=7)
    fig.tight_layout()
    fig.savefig(out / "fig_stayhome_categories.pdf", bbox_inches="tight")
    plt.close(fig)


WAKE_KINDS = [("Own action or plan ended", ("action_finished", "plan_finished", "cap"), "#2F6690", "o"),
              ("Spoken to", ("say",), "#C8553D", "s"),
              ("Plan step refused", ("step_rejected", "plan_guard"), "#E0A458", "X"),
              ("Arrived or came home", ("arrived", "came_home", "arrival_error"), "#7FA88C", "^"),
              ("Day start or body need", ("day_start", "need", "continuation"), "#4C5B7A", "D")]


def _wake_kind(reason: str) -> int:
    first = reason.split("+")[0].split(":")[0]
    for i, (_, keys, _, _) in enumerate(WAKE_KINDS):
        if first in keys:
            return i
    return len(WAKE_KINDS) - 1


def wakes_day(out: Path, house: str = "t1-11", date: str = "2013-03-29") -> None:
    """When each member of one household was woken on the holiday, and why."""
    d = X.exp_dir("T1") / "jobs" / f"Ours__{house}__{date}__hol"
    cfg = X.config(d)
    rows = X.read_jsonl(d / "activity.jsonl")
    events = X.read_jsonl(d / "events.jsonl")
    fig, ax = plt.subplots(figsize=(7.0, 1.9))
    n = len(cfg["people"])
    for k, p in enumerate(cfg["people"]):
        arr = X.person_arrays(rows, p["id"])
        m = arr["minute_act"]
        start = 0
        for tt in range(1, 1441):
            if tt == 1440 or m[tt] != m[start]:
                g = _group_of(X.R.NAMES[int(m[start])])
                ax.barh(k, (tt - start) / 60, left=4 + start / 60, height=0.42, color=GROUPS[g][2], lw=0)
                start = tt
        seen = set()
        for e in events:
            if e["type"] != "wake" or e["payload"].get("personId") != p["id"]:
                continue
            tm = int(e["t"])
            if (tm, p["id"]) in seen:
                continue
            seen.add((tm, p["id"]))
            kind = _wake_kind(e["payload"]["reason"])
            _, _, col, mk = WAKE_KINDS[kind]
            ax.scatter(4 + tm / 60, k - 0.36, marker=mk, s=14, color=col, edgecolors="white", linewidths=0.3, zorder=3)
    ax.set_yticks(range(n), [f"Person {k + 1}" for k in range(n)])
    ax.set_ylim(n - 0.5, -0.75)
    ax.set_xlim(4, 28)
    ax.set_xticks([4, 8, 12, 16, 20, 24, 28], ["04", "08", "12", "16", "20", "00", "04"])
    ax.set_xlabel("Time of day")
    hs = [plt.Line2D([], [], ls="", marker=mk, color=c, ms=4) for _, _, c, mk in WAKE_KINDS]
    ax.legend(hs, [nm for nm, _, _, _ in WAKE_KINDS], loc="lower center", bbox_to_anchor=(0.5, 1.0), ncol=5, fontsize=6.5, handletextpad=0.2, columnspacing=0.9)
    fig.tight_layout()
    fig.savefig(out / "fig_wakes.pdf", bbox_inches="tight")
    plt.close(fig)


def main(out: Path) -> list[str]:
    out.mkdir(parents=True, exist_ok=True)
    ev = json.loads((X.EXP / "EVENTS.json").read_text(encoding="utf-8"))
    ex = json.loads((X.EXP / "EVENTS_explore.json").read_text(encoding="utf-8"))

    steps = [
        ("holiday_profile", lambda: holiday_profile(ev, out)),
        ("holiday_activities", lambda: holiday_activities(ex, out)),
        ("stayhome", lambda: stayhome(ex, out)),
        ("attribution", lambda: attribution(ev, out)),
        ("example_day", lambda: example_day(out)),
        ("policy", lambda: policy(out)),
        ("robustness", lambda: robustness(ev, out)),
        ("stayhome_categories", lambda: stayhome_categories(ev, out)),
        ("wakes_day", lambda: wakes_day(out)),
    ]
    # One missing input (e.g. no B2 runs for the baseline figure) must not stop the others.
    failed = []
    for name, fn in steps:
        try:
            fn()
        except Exception as err:  # noqa: BLE001
            failed.append(name)
            print(f"[paper_figs] {name} skipped: {type(err).__name__}: {err}")
    return failed


if __name__ == "__main__":
    main(Path(sys.argv[1]))
