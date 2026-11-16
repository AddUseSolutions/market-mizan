"""Quick fixture checks for listing_facts (python -m utils.listing_facts_test)."""
from __future__ import annotations

import sys
from pathlib import Path

# Allow `python scraper/utils/listing_facts_test.py` from repo root or scraper/
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from utils.listing_facts import (  # noqa: E402
    apply_listing_fact_cleanup,
    resolve_furnished,
    sanitize_house_areas,
)


def main() -> None:
    living, land = sanitize_house_areas("House", "6 Bedroom House To Let", 1300, 1300)
    assert living is None and land == 1300, (living, land)

    assert (
        resolve_furnished(
            furnished=False,
            features=[],
            title="Cozy 3-Bedroom Unfurnished Apartment",
            description="premium furnishings and excellent lighting",
        )
        is True
    )

    row = apply_listing_fact_cleanup(
        {
            "property_type": "House",
            "title": "5 Bedroom House To Let",
            "property_size_m2": 280,
            "land_area_m2": 500,
            "furnished": False,
            "features": ["Pet Friendly", "Furnished", "Security"],
            "description": "A soulful early 1970s double house",
        }
    )
    assert row["furnished"] is False
    assert "Furnished" not in row["features"]
    print("listing_facts_test.py OK")


if __name__ == "__main__":
    main()
