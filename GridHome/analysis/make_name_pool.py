"""D-59: a frozen common-name pool for US and UK households.

200 distinct first names per country and sex.  Names that are themselves
forbidden words (for example Bill) are removed, and only plain ASCII names
are kept so the audit filter stays a simple whole-word match.
"""
from __future__ import annotations

from faker import Faker

from common import PROCESSED, RAW, save_csv

SEED = 20241128
BANNED = {
    "electricity", "electric", "electrical", "energy", "power", "kwh", "watt",
    "watts", "bill", "tariff", "price", "consumption", "eco", "environment",
    "environmental", "carbon", "research", "experiment", "simulation",
    "simulated", "observe", "observed",
}
LOCALES = {"US": "en_US", "UK": "en_GB"}


def _names(locale: str, sex: str) -> list[str]:
    fake = Faker(locale)
    Faker.seed(SEED + (0 if locale == "en_US" else 1) + (0 if sex == "male" else 2))
    out: list[str] = []
    seen: set[str] = set()
    guard = 0
    while len(out) < 200 and guard < 100_000:
        guard += 1
        name = fake.first_name_male() if sex == "male" else fake.first_name_female()
        name = name.strip()
        if not name.isascii() or not name.isalpha():
            continue
        if name.lower() in BANNED:
            continue
        if name.lower() in seen:
            continue
        seen.add(name.lower())
        out.append(name)
    if len(out) < 200 and locale != "en_US":
        # en_GB has fewer distinct first names in Faker; top up with names that
        # are common in both countries.
        fallback = Faker("en_US")
        Faker.seed(SEED + 7 + (0 if sex == "male" else 2))
        guard = 0
        while len(out) < 200 and guard < 100_000:
            guard += 1
            name = fallback.first_name_male() if sex == "male" else fallback.first_name_female()
            name = name.strip()
            if not name.isascii() or not name.isalpha() or name.lower() in BANNED or name.lower() in seen:
                continue
            seen.add(name.lower())
            out.append(name)
    if len(out) < 200:
        raise RuntimeError(f"only {len(out)} names for {locale}/{sex}")
    return out


def build():
    rows = []
    for country, locale in LOCALES.items():
        for sex in ("male", "female"):
            for name in _names(locale, sex):
                rows.append({"country": country, "sex": sex, "name": name})
    df = __import__("pandas").DataFrame(rows)
    save_csv(df, "maps/name_pool.csv", [], {
        "seed": SEED, "per_country_sex": 200, "locales": LOCALES,
        "banned_removed": sorted(BANNED),
    })
    print("names", len(df))


if __name__ == "__main__":
    build()
