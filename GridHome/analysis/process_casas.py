"""P1: CASAS labelled homes -> activity segments, room transitions, map, split."""
from __future__ import annotations

import csv
import re
import zipfile
from collections import Counter
from datetime import datetime
from pathlib import Path

import pandas as pd

from common import EXTRACT, PROCESSED, RAW, save_csv, save_parquet, split_ids
from mappings import map_casas

SEED = 20241124
DEV_FRACTION = 0.30
ZIP = RAW / "casas" / "labeled_data.zip"
OUT = EXTRACT / "labeled"
META_JSON = RAW / "casas" / "zenodo-15708568-metadata.json"

ANN = re.compile(r'^([^=]+)="(begin|end)"$')
ROOM_WORDS = {
    "bedroom": "bedroom", "kitchen": "kitchen", "living": "living_room",
    "dining": "dining_room", "bathroom": "bathroom", "office": "office",
    "hall": "hall", "entry": "entry", "porch": "entry", "garage": "garage",
    "laundry": "laundry", "porch": "entry", "stairs": "hall",
}


def _room(sensor: str) -> str | None:
    s = sensor.lower()
    for key, val in ROOM_WORDS.items():
        if key in s:
            return val
    return None


def _extract():
    if not (OUT / "labeled").exists():
        OUT.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(ZIP) as z:
            z.extractall(OUT)
    return OUT / "labeled"


def build():
    folder = _extract()
    files = sorted(folder.glob("*.csv"))
    files = [f for f in files if f.stem != "mv001"]  # D-52: no activity annotation in the Zenodo copy
    homes, segments, transitions, labels = [], [], [], Counter()
    for f in files:
        home = f.stem
        rows = 0
        active: dict[str, dict] = {}
        current_room = None
        prev_time = None
        start_date = end_date = None
        n_seg = n_trans = 0
        home_labels: set[str] = set()
        with open(f, newline="", encoding="utf-8", errors="replace") as fh:
            for parts in csv.reader(fh):
                if len(parts) < 2:
                    continue
                rows += 1
                date_s, time_s = parts[0], parts[1]
                try:
                    ts = datetime.fromisoformat(f"{date_s}T{time_s}")
                except ValueError:
                    continue
                start_date = start_date or date_s
                end_date = date_s
                sensor = parts[2] if len(parts) > 2 else ""
                message = parts[3] if len(parts) > 3 else ""
                room = _room(sensor)
                if room and message.upper() == "ON" and room != current_room:
                    if current_room is not None:
                        transitions.append({
                            "home": home, "time": ts.isoformat(),
                            "from_room": current_room, "to_room": room,
                        })
                        n_trans += 1
                    current_room = room
                annotation = None
                for p in parts[2:]:
                    m = ANN.match(p.strip())
                    if m:
                        annotation = (m.group(1).strip(), m.group(2))
                        break
                if annotation:
                    label, kind = annotation
                    labels[label] += 1
                    home_labels.add(label)
                    if kind == "begin":
                        active[label] = {
                            "start": ts, "room": current_room,
                        }
                    elif kind == "end" and label in active:
                        st = active.pop(label)
                        dur = (ts - st["start"]).total_seconds() / 60.0
                        if dur >= 0:
                            segments.append({
                                "home": home,
                                "activity_label": label,
                                "activity": map_casas(label),
                                "start": st["start"].isoformat(),
                                "end": ts.isoformat(),
                                "duration_min": round(dur, 2),
                                "room_start": st["room"],
                                "room_end": current_room,
                            })
                            n_seg += 1
                prev_time = ts
        homes.append({
            "home": home, "rows": rows, "activity_labels": len(home_labels),
            "activity_segments": n_seg, "room_transitions": n_trans,
            "has_annotations": len(home_labels) > 0,
            "start_date": start_date, "end_date": end_date,
        })

    homes_df = pd.DataFrame(homes).sort_values("home")
    seg_df = pd.DataFrame(segments)
    tr_df = pd.DataFrame(transitions)

    # If a home has no segments, keep it in homes with 0; acceptance will report it.
    save_parquet(seg_df, "casas_activity_segments.parquet", [ZIP, META_JSON], {
        "seed": SEED, "min_duration_min": 0,
    })
    save_parquet(tr_df, "casas_room_transitions.parquet", [ZIP, META_JSON], {
        "seed": SEED,
    })
    save_csv(homes_df, "casas_homes.csv", [ZIP, META_JSON], {"seed": SEED})

    label_map = pd.DataFrame(
        [{"activity_label": k, "activity": map_casas(k), "occurrences": v}
         for k, v in sorted(labels.items())]
    )
    save_csv(label_map, "maps/casas_map.csv", [ZIP, META_JSON], {"seed": SEED})

    split = split_ids(homes_df.home, DEV_FRACTION, SEED)
    save_csv(split, "splits/casas_split.csv", [ZIP, META_JSON], {
        "seed": SEED, "dev_fraction": DEV_FRACTION,
    })
    return homes_df, seg_df, split


if __name__ == "__main__":
    h, s, p = build()
    print(f"CASAS homes={len(h)} segments={len(s)} with_segments={(h.activity_segments>0).sum()} split={p.split.value_counts().to_dict()}")
