"""P1: Open-Meteo hourly weather -> daylight/rain perceptions."""
from __future__ import annotations

import json
import math
from datetime import datetime

import pandas as pd

from common import RAW, save_parquet
from mappings import DAYLIGHT_BINS

LONDON = RAW / "openmeteo" / "london_2013.json"
LOUGHBOROUGH = RAW / "openmeteo" / "loughborough_2013_2015.json"


def solar_elevation(lat: float, lon: float, dt: datetime) -> float:
    n = dt.timetuple().tm_yday
    hour = dt.hour + dt.minute / 60.0
    decl = math.radians(23.44) * math.sin(2 * math.pi * (284 + n) / 365.0)
    solar_time = hour + lon / 15.0
    hour_angle = math.radians(15.0 * (solar_time - 12.0))
    lat_r = math.radians(lat)
    elev = math.asin(
        math.sin(lat_r) * math.sin(decl)
        + math.cos(lat_r) * math.cos(decl) * math.cos(hour_angle)
    )
    return math.degrees(elev)


def classify(elev: float, cloud: float) -> str:
    if elev < -6:
        return "dark"
    if elev < 0:
        return "dim"
    if cloud >= 80:
        return "dim"
    if elev < 20:
        return "bright enough"
    return "bright"


def build():
    frames = []
    for path, label in ((LONDON, "london"), (LOUGHBOROUGH, "loughborough")):
        d = json.loads(path.read_text(encoding="utf-8"))
        h = d["hourly"]
        lat, lon = float(d["latitude"]), float(d["longitude"])
        times = pd.to_datetime(h["time"])
        rows = []
        for i, t in enumerate(times):
            cloud = float(h["cloud_cover"][i] or 0)
            elev = solar_elevation(lat, lon, t.to_pydatetime())
            rows.append({
                "location": label,
                "time": t.isoformat(),
                "cloud_cover_pct": cloud,
                "precipitation_mm": float(h["precipitation"][i] or 0),
                "temperature_c": float(h["temperature_2m"][i]) if h["temperature_2m"][i] is not None else None,
                "is_day_api": bool(h["is_day"][i]),
                "sun_elevation_deg": round(elev, 2),
                "light": classify(elev, cloud),
            })
        frames.append(pd.DataFrame(rows))
    df = pd.concat(frames, ignore_index=True)
    save_parquet(df, "weather_hourly.parquet", [LONDON, LOUGHBOROUGH], {
        "locations": ["london", "loughborough"],
        "daylight_bins": DAYLIGHT_BINS,
    })
    return df


if __name__ == "__main__":
    d = build()
    print("weather rows", len(d), d.light.value_counts().to_dict())
