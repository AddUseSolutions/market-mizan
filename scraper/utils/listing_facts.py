"""Shared listing-fact cleanup for scrapers (areas + furnished)."""
from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Optional, Tuple


def _num(value: Any) -> Optional[float]:
    try:
        if value is None or value == "":
            return None
        n = float(value)
        return n if n == n and n > 0 else None
    except (TypeError, ValueError):
        return None


def _is_house(property_type: str = "", title: str = "") -> bool:
    blob = f"{property_type or ''} {title or ''}".lower()
    return bool(re.search(r"\bhouse\b|\bvilla\b|\btownhouse\b|\bduplex\b", blob))


def sanitize_house_areas(
    property_type: str = "",
    title: str = "",
    property_size_m2: Any = None,
    land_area_m2: Any = None,
) -> Tuple[Optional[float], Optional[float]]:
    """Clear living when a house copied plot size into floor size."""
    living = _num(property_size_m2)
    land = _num(land_area_m2)
    if _is_house(property_type, title) and living is not None and land is not None and abs(living - land) < 0.51:
        living = None
    return living, land


def resolve_furnished(
    *,
    furnished: Any = None,
    features: Optional[Iterable[str]] = None,
    title: str = "",
    description: str = "",
) -> bool:
    title_l = (title or "").lower()
    desc_l = (description or "").lower()
    feats = [str(f).strip() for f in (features or []) if str(f).strip()]
    feats_l = [f.lower() for f in feats]

    explicit_unfurn = bool(
        re.search(r"\bunfurnished\b|\bun-furnished\b|\bnot furnished\b", title_l)
        or re.search(r"\bunfurnished\b|\bun-furnished\b|\bnot furnished\b", desc_l)
    )
    desc_furnished = bool(
        re.search(
            r"\bpremium furnishings?\b|\bquality furnishings?\b|\bfully furnished\b|"
            r"\bfurnished apartment\b|\bwith furnishings\b",
            desc_l,
        )
        or (re.search(r"\bfurnishings\b", desc_l) and not re.search(r"\bunfurnished\b", desc_l))
    )
    feature_furnished = any(f in ("furnished", "fully furnished") for f in feats_l)

    if desc_furnished:
        return True
    if explicit_unfurn:
        return False
    if furnished is True or furnished == 1 or furnished == "1":
        return True
    if furnished is False or furnished == 0 or furnished == "0":
        return False
    # Lone "Furnished" chip is weak (JP Exterior section labels).
    if feature_furnished and re.search(r"\bfurnished\b", f"{title_l} {desc_l}"):
        return True
    return False


def clean_feature_list(features: Optional[Iterable[str]], furnished: bool = False) -> List[str]:
    out: List[str] = []
    for raw in features or []:
        f = str(raw).strip()
        if not f:
            continue
        low = f.lower()
        if "furnished exterior" in low:
            continue
        if low == "furnished" and not furnished:
            continue
        out.append(f)
    return out


def apply_listing_fact_cleanup(row: Dict[str, Any]) -> Dict[str, Any]:
    living, land = sanitize_house_areas(
        row.get("property_type") or "",
        row.get("title") or "",
        row.get("property_size_m2"),
        row.get("land_area_m2"),
    )
    row["property_size_m2"] = living
    row["land_area_m2"] = land
    features = row.get("features") or []
    if not isinstance(features, list):
        features = []
    furnished = resolve_furnished(
        furnished=row.get("furnished"),
        features=features,
        title=row.get("title") or "",
        description=f"{row.get('description') or ''} {row.get('description_original') or ''}",
    )
    row["furnished"] = furnished
    row["features"] = clean_feature_list(features, furnished=furnished)
    return row
