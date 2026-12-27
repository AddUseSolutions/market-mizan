import json
import os
import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Dict, List, Optional, Set
from urllib.parse import urlparse

USE_POSTGRES = bool(os.getenv("DATABASE_URL", "").strip())

if USE_POSTGRES:
    import psycopg
    from psycopg.rows import dict_row
    from psycopg.types.json import Json
else:
    import mysql.connector

from config import DB_CONFIG
from utils.fx_rate import apply_usd_pricing

# Kept inactive even if the source page returns (Benjam takedowns / removals).
TAKEDOWN_PROPERTY_IDS = frozenset(
    {
        "verified-mvqyocbb-xof57i",
        "verified-mvqyofwr-3rg9q9",
        "HL-0000014",
        "HL-0000011",
        "HL-0000002",
    }
)


def is_takedown_property_id(property_id: Optional[str]) -> bool:
    return (property_id or "").strip() in TAKEDOWN_PROPERTY_IDS


def get_connection():
    if USE_POSTGRES:
        return psycopg.connect(os.environ["DATABASE_URL"])
    return mysql.connector.connect(**DB_CONFIG)


def _dict_cursor(conn):
    if USE_POSTGRES:
        return conn.cursor(row_factory=dict_row)
    return conn.cursor(dictionary=True)


def ensure_properties_schema(conn):
    """
    Bestehende DBs: fehlende Spalten nachziehen.
    """
    if USE_POSTGRES:
        cur = conn.cursor()
        try:
            cur.execute(
                "ALTER TABLE properties ADD COLUMN IF NOT EXISTS source_listing_updated VARCHAR(512)"
            )
            cur.execute("ALTER TABLE properties ALTER COLUMN location_district TYPE VARCHAR(512)")
            cur.execute(
                "ALTER TABLE properties ADD COLUMN IF NOT EXISTS location_area VARCHAR(255)"
            )
            cur.execute(
                "ALTER TABLE properties ADD COLUMN IF NOT EXISTS canonical_area VARCHAR(255)"
            )
            cur.execute(
                "ALTER TABLE properties ADD COLUMN IF NOT EXISTS detail_url_normalized VARCHAR(2048)"
            )
            cur.execute(
                "ALTER TABLE properties ADD COLUMN IF NOT EXISTS last_scrape_error_at TIMESTAMPTZ"
            )
            cur.execute(
                "ALTER TABLE properties ADD COLUMN IF NOT EXISTS scrape_fail_count INT NOT NULL DEFAULT 0"
            )
            cur.execute(
                "ALTER TABLE properties ADD COLUMN IF NOT EXISTS last_scrape_error_type VARCHAR(64)"
            )
            cur.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_properties_src_detail_url_norm
                ON properties (source_website, detail_url_normalized)
                """
            )
            cur.execute("ALTER TABLE properties ADD COLUMN IF NOT EXISTS description_original TEXT")
            cur.execute("ALTER TABLE properties ADD COLUMN IF NOT EXISTS description_summary TEXT")
            cur.execute(
                """
                UPDATE properties
                SET description_summary = description
                WHERE description_summary IS NULL
                  AND description IS NOT NULL
                  AND TRIM(description) <> ''
                """
            )
            conn.commit()
        finally:
            cur.close()
        _backfill_detail_url_normalized(conn)
        return

    cur = conn.cursor()
    try:
        cur.execute(
            """
            ALTER TABLE properties
            ADD COLUMN source_listing_updated VARCHAR(512) NULL AFTER description
            """
        )
        conn.commit()
    except mysql.connector.Error as err:
        conn.rollback()
        if err.errno != 1060:
            raise
    finally:
        cur.close()

    cur = conn.cursor()
    try:
        cur.execute(
            "ALTER TABLE properties MODIFY COLUMN location_district VARCHAR(512) NULL"
        )
        conn.commit()
    finally:
        cur.close()

    cur = conn.cursor()
    try:
        cur.execute(
            "ALTER TABLE properties ADD COLUMN location_area VARCHAR(255) NULL AFTER location_city"
        )
        conn.commit()
    except mysql.connector.Error as err:
        conn.rollback()
        if err.errno != 1060:
            raise
    finally:
        cur.close()

    cur = conn.cursor()
    try:
        cur.execute(
            "ALTER TABLE properties ADD COLUMN canonical_area VARCHAR(255) NULL AFTER location_area"
        )
        conn.commit()
    except mysql.connector.Error as err:
        conn.rollback()
        if err.errno != 1060:
            raise
    finally:
        cur.close()

    cur = conn.cursor()
    try:
        cur.execute(
            "ALTER TABLE properties ADD COLUMN detail_url_normalized VARCHAR(2048) NULL"
        )
        conn.commit()
    except mysql.connector.Error as err:
        conn.rollback()
        if err.errno != 1060:
            raise
    finally:
        cur.close()

    cur = conn.cursor()
    try:
        cur.execute(
            "ALTER TABLE properties ADD COLUMN last_scrape_error_at TIMESTAMP NULL"
        )
        conn.commit()
    except mysql.connector.Error as err:
        conn.rollback()
        if err.errno != 1060:
            raise
    finally:
        cur.close()

    cur = conn.cursor()
    try:
        cur.execute(
            "ALTER TABLE properties ADD COLUMN scrape_fail_count INT NOT NULL DEFAULT 0"
        )
        conn.commit()
    except mysql.connector.Error as err:
        conn.rollback()
        if err.errno != 1060:
            raise
    finally:
        cur.close()

    cur = conn.cursor()
    try:
        cur.execute(
            "ALTER TABLE properties ADD COLUMN last_scrape_error_type VARCHAR(64) NULL"
        )
        conn.commit()
    except mysql.connector.Error as err:
        conn.rollback()
        if err.errno != 1060:
            raise
    finally:
        cur.close()

    try:
        cur = conn.cursor()
        cur.execute(
            "CREATE INDEX idx_properties_src_detail_url_norm ON properties (source_website, detail_url_normalized(512))"
        )
        conn.commit()
    except mysql.connector.Error as err:
        conn.rollback()
        if err.errno not in (1061, 1062):
            raise
    finally:
        try:
            cur.close()
        except Exception:
            pass

    _backfill_detail_url_normalized(conn)


def utc_now():
    return datetime.now(timezone.utc)


def _sanitize_numeric_for_db(value, max_abs: float = 9999999999999.99):
    """
    Keep numerics within DECIMAL(15,2)-safe absolute range.
    Out-of-range or invalid values are stored as NULL.
    """
    if value is None:
        return None
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if abs(v) > max_abs:
        return None
    return Decimal(f"{v:.2f}")


def normalize_detail_url(url: str) -> str:
    """
    Canonical detail URL for supported listing hosts.
    Trailing slash is always present so DB sync and scraper inventory match regardless
    of how the source URL was written.
    """
    u = (url or "").strip()
    if not u:
        return ""
    u = u.split("#")[0].split("?")[0].strip()
    if not u.startswith(("http://", "https://")):
        u = "https://" + u.lstrip("/")
    p = urlparse(u)
    host = (p.netloc or "").lower()
    if host.startswith("www."):
        host = host[4:]
    if host == "realethio.com":
        canonical = "realethio.com"
    elif host == "ethiopiarealty.com":
        canonical = "ethiopiarealty.com"
    elif host == "just.property":
        canonical = "just.property"
    elif host == "expat.com":
        canonical = "expat.com"
    elif host == "hoblen.com":
        canonical = "hoblen.com"
    elif host == "addislist.com":
        canonical = "addislist.com"
    else:
        return ""
    path = p.path or ""
    if not path.endswith("/"):
        path = path + "/"
    return f"https://{canonical}{path}"


def _backfill_detail_url_normalized(conn):
    """Einmalig detail_url_normalized für bestehende Zeilen (Duplikat-Erkennung)."""
    cur = _dict_cursor(conn)
    cur.execute(
        """
        SELECT id, detail_url FROM properties
        WHERE detail_url IS NOT NULL AND TRIM(detail_url) <> ''
          AND (detail_url_normalized IS NULL OR detail_url_normalized = '')
        LIMIT 20000
        """
    )
    rows = cur.fetchall()
    cur.close()
    if not rows:
        return
    ucur = conn.cursor()
    for r in rows:
        nu = normalize_detail_url(r["detail_url"])
        if not nu:
            continue
        ucur.execute(
            "UPDATE properties SET detail_url_normalized = %s WHERE id = %s",
            (nu, r["id"]),
        )
    conn.commit()
    ucur.close()


def _scraped_at_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def list_urls_needing_detail_scrape_with_reasons(
    conn,
    source_website: str,
    discovered_urls: List[str],
    skip_if_scraped_within_hours: float,
    not_found_cooldown_hours: float = 168.0,
) -> tuple[List[str], Dict[str, str]]:
    """
    Returns canonical discovered URLs that need an LLM detail scrape: new URLs, re-listed (inactive),
    or last successful scraped_at older than the freshness window.
    """
    if not discovered_urls:
        return [], {}

    cutoff = utc_now() - timedelta(hours=skip_if_scraped_within_hours)
    not_found_cutoff = utc_now() - timedelta(hours=not_found_cooldown_hours)

    cur = _dict_cursor(conn)
    cur.execute(
        """
        SELECT detail_url, detail_url_normalized, property_id, scraped_at, is_active,
               last_scrape_error_at, last_scrape_error_type
        FROM properties
        WHERE source_website = %s
        """,
        (source_website,),
    )
    rows = cur.fetchall()
    cur.close()

    merged: Dict[str, Dict] = {}
    for row in rows:
        n = (row.get("detail_url_normalized") or "").strip()
        if not n:
            n = normalize_detail_url(row.get("detail_url") or "")
        if not n:
            continue
        sa = row.get("scraped_at")
        ia = bool(row.get("is_active", True))
        pid = (row.get("property_id") or "").strip()
        if n not in merged:
            merged[n] = {
                "scraped_at": sa,
                "is_active": ia,
                "property_id": pid,
                "last_scrape_error_at": row.get("last_scrape_error_at"),
                "last_scrape_error_type": (row.get("last_scrape_error_type") or "").strip().lower(),
            }
        else:
            prev = merged[n]
            prev["is_active"] = prev["is_active"] or ia
            if pid and not prev.get("property_id"):
                prev["property_id"] = pid
            if sa is not None and (prev["scraped_at"] is None or sa > prev["scraped_at"]):
                prev["scraped_at"] = sa
            err_at = row.get("last_scrape_error_at")
            if err_at is not None and (
                prev["last_scrape_error_at"] is None or err_at > prev["last_scrape_error_at"]
            ):
                prev["last_scrape_error_at"] = err_at
                prev["last_scrape_error_type"] = (row.get("last_scrape_error_type") or "").strip().lower()

    seen_norm: Set[str] = set()
    out: List[str] = []
    reasons: Dict[str, str] = {}
    for u in discovered_urls:
        n = normalize_detail_url(u)
        if not n or n in seen_norm:
            continue
        seen_norm.add(n)
        info = merged.get(n)
        if info is None:
            out.append(u)
            reasons[u] = "new_url_not_in_db"
            continue
        if is_takedown_property_id(info.get("property_id")):
            # Never re-scrape / re-activate Benjam takedowns.
            continue
        err_at = _scraped_at_utc(info.get("last_scrape_error_at"))
        err_type = (info.get("last_scrape_error_type") or "").strip().lower()
        if err_type == "not_found" and err_at is not None and err_at >= not_found_cutoff:
            continue
        if not info["is_active"]:
            out.append(u)
            reasons[u] = "reactivated_from_inactive"
            continue
        sa_utc = _scraped_at_utc(info.get("scraped_at"))
        if sa_utc is None or sa_utc < cutoff:
            out.append(u)
            reasons[u] = "stale_or_missing_scraped_at"

    return out, reasons


def list_urls_needing_detail_scrape(
    conn,
    source_website: str,
    discovered_urls: List[str],
    skip_if_scraped_within_hours: float,
    not_found_cooldown_hours: float = 168.0,
) -> List[str]:
    urls, _reasons = list_urls_needing_detail_scrape_with_reasons(
        conn,
        source_website,
        discovered_urls,
        skip_if_scraped_within_hours,
        not_found_cooldown_hours,
    )
    return urls


def mark_scrape_failure_by_url(
    conn,
    source_website: str,
    detail_url: str,
    error_type: str,
    deactivate_after_failures: int = 2,
) -> int:
    """
    Merkt Fehler pro URL und deaktiviert nach N not_found-Fehlern.
    """
    norm = normalize_detail_url(detail_url)
    if not norm:
        return 0
    err = (error_type or "unknown").strip().lower()

    cur = conn.cursor()
    cur.execute(
        """
        UPDATE properties
        SET
            scrape_fail_count = COALESCE(scrape_fail_count, 0) + 1,
            last_scrape_error_at = %s,
            last_scrape_error_type = %s,
            is_active = CASE
                WHEN %s = 'not_found' AND COALESCE(scrape_fail_count, 0) + 1 >= %s THEN FALSE
                ELSE is_active
            END
        WHERE source_website = %s
          AND detail_url_normalized = %s
        """,
        (utc_now(), err, err, max(1, int(deactivate_after_failures)), source_website, norm),
    )
    affected = cur.rowcount or 0
    conn.commit()
    cur.close()
    return affected


def count_active_for_source(conn, source_website: str) -> int:
    cur = conn.cursor()
    cur.execute(
        "SELECT COUNT(*) FROM properties WHERE source_website = %s AND is_active = TRUE",
        (source_website,),
    )
    n = cur.fetchone()[0]
    cur.close()
    return int(n or 0)


def touch_last_seen(conn, source_website: str, sync_normalized_urls: Set[str]) -> int:
    """Mark active rows that are still listed on the source as seen now (no LLM, no other field)."""
    if not sync_normalized_urls:
        return 0
    cur = _dict_cursor(conn)
    cur.execute(
        """
        SELECT id, detail_url, detail_url_normalized
        FROM properties
        WHERE source_website = %s AND is_active = TRUE
        """,
        (source_website,),
    )
    rows = cur.fetchall()
    cur.close()
    ids = []
    for r in rows:
        n = (r.get("detail_url_normalized") or "").strip() or normalize_detail_url(r.get("detail_url") or "")
        if n and n in sync_normalized_urls:
            ids.append(r["id"])
    if not ids:
        return 0
    cursor = conn.cursor()
    total = 0
    for i in range(0, len(ids), 400):
        chunk = ids[i : i + 400]
        placeholders = ", ".join(["%s"] * len(chunk))
        cursor.execute(f"UPDATE properties SET last_seen = NOW() WHERE id IN ({placeholders})", tuple(chunk))
        total += cursor.rowcount or 0
    conn.commit()
    cursor.close()
    return total


def deactivate_orphans_not_in_sync(conn, source_website: str, sync_normalized_urls: Set[str]) -> int:
    """
    Soft-delete (is_active=FALSE) rows for this source whose normalized detail_url is not in the
    current crawl sync set.
    """
    cur = _dict_cursor(conn)
    cur.execute(
        """
        SELECT id, detail_url, detail_url_normalized
        FROM properties
        WHERE source_website = %s AND is_active = TRUE
        """,
        (source_website,),
    )
    rows = cur.fetchall()
    cur.close()

    to_deactivate: List[int] = []
    for r in rows:
        n = (r.get("detail_url_normalized") or "").strip() or normalize_detail_url(r.get("detail_url") or "")
        if n and n not in sync_normalized_urls:
            to_deactivate.append(r["id"])

    if not to_deactivate:
        return 0

    cursor = conn.cursor()
    total = 0
    chunk_size = 400
    for i in range(0, len(to_deactivate), chunk_size):
        chunk = to_deactivate[i : i + chunk_size]
        placeholders = ", ".join(["%s"] * len(chunk))
        cursor.execute(
            f"UPDATE properties SET is_active = FALSE WHERE id IN ({placeholders})",
            tuple(chunk),
        )
        total += cursor.rowcount or 0
    conn.commit()
    cursor.close()
    return total


def _load_locked_fx(conn, source_website: str, property_id: str, detail_url_norm: str | None) -> dict | None:
    """Return stored FX rates for an existing row so re-scrapes keep first_seen conversion."""
    cur = _dict_cursor(conn)
    cur.execute(
        """
        SELECT fx_rate_zar_usd, fx_rate_zar_etb, fx_rate_etb_usd, fx_rate_date
        FROM properties
        WHERE source_website = %s AND property_id = %s
        """,
        (source_website, property_id),
    )
    row = cur.fetchone()
    if not row and detail_url_norm:
        cur.execute(
            """
            SELECT fx_rate_zar_usd, fx_rate_zar_etb, fx_rate_etb_usd, fx_rate_date
            FROM properties
            WHERE source_website = %s AND detail_url_normalized = %s
            """,
            (source_website, detail_url_norm),
        )
        row = cur.fetchone()
    cur.close()
    if not row or not row.get("fx_rate_date"):
        return None
    locked = {
        "fx_rate_zar_usd": row.get("fx_rate_zar_usd"),
        "fx_rate_zar_etb": row.get("fx_rate_zar_etb"),
        "fx_rate_etb_usd": row.get("fx_rate_etb_usd"),
        "fx_rate_date": row.get("fx_rate_date"),
    }
    if source_website == "just.property":
        from utils.fx_rate import _is_stale_zar_usd_rate

        if _is_stale_zar_usd_rate(locked.get("fx_rate_zar_usd")):
            return None
    return locked


def list_justproperty_urls_needing_price_fix(conn) -> List[str]:
    """Active just.property rows with legacy wrong USD (0.055) or ZAR-as-ETB."""
    from utils.fx_rate import _jp_needs_price_fix

    cur = _dict_cursor(conn)
    cur.execute(
        """
        SELECT detail_url, price_etb, price_usd, fx_rate_zar_usd, fx_rate_etb_usd
        FROM properties
        WHERE source_website = 'just.property' AND is_active = TRUE AND detail_url IS NOT NULL
        """
    )
    rows = cur.fetchall()
    cur.close()
    out: List[str] = []
    seen: Set[str] = set()
    for row in rows:
        if not _jp_needs_price_fix(row):
            continue
        url = (row.get("detail_url") or "").strip()
        if not url:
            continue
        norm = normalize_detail_url(url)
        if norm and norm not in seen:
            seen.add(norm)
            out.append(url)
    return out


def upsert_property(conn, data):
    """
    - Gleiche property_id → UPDATE
    - Gleiche normalisierte detail_url (andere property_id) → UPDATE dieselbe Zeile (Duplikat-Vermeidung)
    - Sonst INSERT
    """
    norm = normalize_detail_url(data.get("detail_url") or "")
    locked_fx = _load_locked_fx(
        conn,
        data.get("source_website") or "",
        data.get("property_id") or "",
        norm if norm else None,
    )
    payload = data.copy()
    if payload.get("source_website") == "just.property":
        from utils.justproperty_currency import apply_site_converted_prices

        zar = payload.get("source_price_zar")
        needs_convert = payload.get("price_etb") is None
        if (not zar or float(zar or 0) <= 0) and needs_convert:
            for key in ("price_usd", "price"):
                try:
                    candidate = float(payload.get(key) or 0)
                except (TypeError, ValueError):
                    candidate = 0
                if candidate > 0:
                    zar = candidate
                    break
        try:
            zar_f = float(zar) if zar is not None else None
        except (TypeError, ValueError):
            zar_f = None
        if zar_f and zar_f > 0 and (needs_convert or locked_fx):
            apply_site_converted_prices(payload, zar_f, locked_fx=locked_fx)
    payload = apply_usd_pricing(payload, locked_fx=locked_fx)
    payload["detail_url_normalized"] = norm if norm else None
    payload["price"] = _sanitize_numeric_for_db(payload.get("price"))
    payload["property_size_m2"] = _sanitize_numeric_for_db(payload.get("property_size_m2"))
    payload["land_area_m2"] = _sanitize_numeric_for_db(payload.get("land_area_m2"))
    # Hoblen (and any other source) must never show as Verified on Market Mizan.
    if "hoblen" in str(payload.get("source_website") or "").lower():
        payload["verification_status"] = "unverified"
        payload["verified_at"] = None
    active_flag = not is_takedown_property_id(payload.get("property_id"))

    incoming_images = payload.get("images") or []
    if isinstance(incoming_images, str):
        try:
            incoming_images = json.loads(incoming_images)
        except Exception:
            incoming_images = []
    if not isinstance(incoming_images, list):
        incoming_images = []
    incoming_images = [u for u in incoming_images if isinstance(u, str) and u.strip()]
    payload["images"] = incoming_images

    if USE_POSTGRES:
        payload["features"] = Json(payload.get("features", []) or [])
        payload["images"] = Json(payload.get("images", []) or [])
    else:
        payload["features"] = json.dumps(payload.get("features", []), ensure_ascii=False)
        payload["images"] = json.dumps(payload.get("images", []) or [], ensure_ascii=False)
    ld = payload.get("location_district")
    if isinstance(ld, str) and len(ld) > 512:
        payload["location_district"] = ld[:512].rstrip()

    fields = [
        "property_id", "source_website", "source_name", "detail_url", "detail_url_normalized", "title", "price",
        "price_etb", "price_usd", "fx_rate_zar_usd", "fx_rate_zar_etb", "fx_rate_etb_usd", "fx_rate_date",
        "currency", "property_size_m2", "land_area_m2", "bedrooms", "bathrooms", "garage",
        "property_type", "property_status", "floor", "furnished", "features", "images",
        "google_maps_url", "latitude", "longitude", "location_city", "location_area", "location_district",
        "canonical_area",
        "description", "description_original", "description_summary", "source_listing_updated", "is_scraped",
        "listing_origin", "verification_status", "is_paid", "publisher_type", "verified_at",
    ]

    cursor = _dict_cursor(conn)
    cursor.execute(
        """
        SELECT id FROM properties
        WHERE source_website = %s AND property_id = %s
        """,
        (payload["source_website"], payload["property_id"]),
    )
    exists_pid = cursor.fetchone()
    cursor.close()

    def _existing_row(row_id: int):
        cur = _dict_cursor(conn)
        cur.execute(
            """
            SELECT images, bedrooms, bathrooms, property_size_m2, land_area_m2,
                   property_type, property_status, description, description_original, description_summary, title,
                   price, price_etb, price_usd, currency,
                   owner_id, source_name, is_paid, verification_status, publisher_type, verified_at
            FROM properties WHERE id = %s
            """,
            (row_id,),
        )
        row = cur.fetchone() or {}
        cur.close()
        return row

    def _image_list(raw) -> list:
        if isinstance(raw, list):
            return [u for u in raw if isinstance(u, str) and u.strip()]
        if isinstance(raw, str):
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, list):
                    return [u for u in parsed if isinstance(u, str) and u.strip()]
            except Exception:
                return []
        return []

    def _image_keys(urls: list) -> set:
        """Distinct photos (JP CDN uses a 32-char hash per photo; WP sizes share one key)."""
        keys = set()
        for u in urls:
            m = re.search(r"([a-f0-9]{32})", str(u), re.I)
            if m:
                keys.add(m.group(1).lower())
            else:
                keys.add(re.sub(r"-\d+x\d+(?=\.[a-z]{3,4}$)", "", str(u).split("?")[0].lower()))
        return keys

    def _unique_image_count(urls: list) -> int:
        return len(_image_keys(urls))

    def _run_update(where_field: str, where_val):
        # Never wipe an existing gallery / facts with an empty or thinner scrape result.
        if where_field == "id":
            existing = _existing_row(where_val)
            kept_list = _image_list(existing.get("images"))
            incoming_unique = _unique_image_count(incoming_images)
            kept_unique = _unique_image_count(kept_list)
            # Keep the richer gallery only for a thin crawl (nothing, or a subset such as just
            # og:image). New photos mean the source listing changed: take the fresh gallery.
            thin_crawl = not incoming_images or _image_keys(incoming_images) <= _image_keys(kept_list)
            # Expat.com used to store page chrome (guides/marketplace) — always replace with
            # real /upload/housing/{id}/ photos when the crawl brings those.
            source_site = str(payload.get("source_website") or existing.get("source_website") or "").lower()
            kept_has_housing = any("/upload/housing/" in str(u).lower() for u in kept_list)
            incoming_has_housing = any("/upload/housing/" in str(u).lower() for u in incoming_images)
            junk_expat_kept = source_site == "expat.com" and kept_list and not kept_has_housing
            if (
                kept_list
                and thin_crawl
                and incoming_unique < max(2, kept_unique)
                and not (junk_expat_kept and incoming_has_housing)
            ):
                if USE_POSTGRES:
                    payload["images"] = Json(kept_list)
                else:
                    payload["images"] = json.dumps(kept_list, ensure_ascii=False)

            for key in (
                "bedrooms",
                "bathrooms",
                "property_size_m2",
                "land_area_m2",
                "property_type",
                "property_status",
                "description",
                "description_original",
                "description_summary",
                "title",
            ):
                if payload.get(key) in (None, "", []):
                    if existing.get(key) not in (None, "", []):
                        payload[key] = existing.get(key)

            # Never wipe a known asking price with a failed/empty re-scrape (price 0 / null).
            def _positive(v):
                try:
                    return v is not None and float(v) > 0
                except (TypeError, ValueError):
                    return False

            if not _positive(payload.get("price_etb")) and _positive(existing.get("price_etb")):
                payload["price_etb"] = existing.get("price_etb")
            if not _positive(payload.get("price")) and _positive(existing.get("price")):
                payload["price"] = existing.get("price")
            if not _positive(payload.get("price_usd")) and _positive(existing.get("price_usd")):
                payload["price_usd"] = existing.get("price_usd")
            if not payload.get("currency") and existing.get("currency"):
                payload["currency"] = existing.get("currency")

            # Keep broker/EPM attribution when listing is already assigned (owner_id set).
            if existing.get("owner_id") is not None:
                for key in ("source_name", "is_paid", "verification_status", "publisher_type", "verified_at"):
                    if existing.get(key) not in (None, ""):
                        payload[key] = existing.get(key)

        # property_id mit aktualisieren (wichtig bei Merge über gleiche detail_url_normalized)
        set_clause = ", ".join([f"{field} = %s" for field in fields])
        values = [payload.get(field) for field in fields]
        values.extend([active_flag, utc_now(), utc_now(), 0, None, None, where_val])
        cursor = conn.cursor()
        cursor.execute(
            f"""
            UPDATE properties
            SET {set_clause},
                is_active = %s,
                last_seen = %s,
                scraped_at = %s,
                scrape_fail_count = %s,
                last_scrape_error_at = %s,
                last_scrape_error_type = %s
            WHERE {where_field} = %s
            """,
            tuple(values),
        )
        conn.commit()
        cursor.close()

    if exists_pid:
        _record_price_change(conn, exists_pid["id"], payload)
        _run_update("id", exists_pid["id"])
        return "updated"

    if norm:
        cursor = _dict_cursor(conn)
        cursor.execute(
            """
            SELECT id, property_id FROM properties
            WHERE source_website = %s AND detail_url_normalized = %s
            """,
            (payload["source_website"], norm),
        )
        exists_url = cursor.fetchone()
        cursor.close()
        if exists_url:
            if is_takedown_property_id(exists_url.get("property_id")):
                active_flag = False
            _record_price_change(conn, exists_url["id"], payload)
            _run_update("id", exists_url["id"])
            return "updated"

    placeholders = ", ".join(["%s"] * len(fields))
    cursor = conn.cursor()
    cursor.execute(
        f"""
        INSERT INTO properties ({", ".join(fields)}, is_active, last_seen, scraped_at, scrape_fail_count, last_scrape_error_at, last_scrape_error_type)
        VALUES ({placeholders}, %s, %s, %s, %s, %s, %s)
        """,
        tuple([payload.get(field) for field in fields] + [active_flag, utc_now(), utc_now(), 0, None, None]),
    )
    conn.commit()
    cursor.close()
    _insert_price_history(conn, payload.get("property_id"), payload.get("price_etb") or payload.get("price"), payload.get("price_usd"))
    return "new"


def _num(value):
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _prices_differ(a, b):
    left = _num(a)
    right = _num(b)
    if left is None and right is None:
        return False
    if left is None or right is None:
        return True
    return abs(left - right) > 0.01


def _insert_price_history(conn, property_id, price_etb, price_usd):
    if not property_id:
        return
    etb = _num(price_etb)
    usd = _num(price_usd)
    if etb is None and usd is None:
        return
    cur = conn.cursor()
    try:
        cur.execute(
            "INSERT INTO price_history (property_id, price_etb, price_usd) VALUES (%s, %s, %s)",
            (property_id, etb, usd),
        )
        conn.commit()
    except Exception:
        conn.rollback()
    finally:
        cur.close()


def _history_count(conn, property_id):
    cur = _dict_cursor(conn)
    try:
        cur.execute("SELECT COUNT(*) AS c FROM price_history WHERE property_id = %s", (property_id,))
        row = cur.fetchone() or {}
        return int(row.get("c") or 0)
    except Exception:
        return 0
    finally:
        cur.close()


def _record_price_change(conn, row_id, payload):
    """Seed baseline if missing; append a row when ETB (or USD-only) changes."""
    cur = _dict_cursor(conn)
    cur.execute("SELECT property_id, price, price_etb, price_usd FROM properties WHERE id = %s", (row_id,))
    old = cur.fetchone()
    cur.close()
    if not old:
        return

    property_id = old.get("property_id")
    new_etb = payload.get("price_etb") or payload.get("price")
    new_usd = payload.get("price_usd")
    old_etb = old.get("price_etb") if old.get("price_etb") is not None else old.get("price")
    old_usd = old.get("price_usd")
    count = _history_count(conn, property_id)

    if count == 0 and (old_etb is not None or old_usd is not None):
        _insert_price_history(conn, property_id, old_etb, old_usd)
        count = 1

    if _prices_differ(old_etb, new_etb) and (new_etb is not None or new_usd is not None):
        _insert_price_history(conn, property_id, new_etb, new_usd)
    elif new_etb is None and _prices_differ(old_usd, new_usd) and new_usd is not None:
        _insert_price_history(conn, property_id, old_etb, new_usd)
    elif count == 0 and (new_etb is not None or new_usd is not None):
        _insert_price_history(conn, property_id, new_etb, new_usd)



def deactivate_missing(conn, source_website, scraped_ids):
    """
    Setzt is_active=FALSE für alle Immobilien dieser Quelle,
    deren property_id NICHT in scraped_ids vorkommt.
    """
    cursor = conn.cursor()
    if not scraped_ids:
        cursor.execute(
            "UPDATE properties SET is_active = FALSE WHERE source_website = %s AND is_active = TRUE",
            (source_website,),
        )
    else:
        placeholders = ", ".join(["%s"] * len(scraped_ids))
        query = f"""
            UPDATE properties
            SET is_active = FALSE
            WHERE source_website = %s
              AND is_active = TRUE
              AND property_id NOT IN ({placeholders})
        """
        cursor.execute(query, tuple([source_website] + scraped_ids))
    affected = cursor.rowcount
    conn.commit()
    cursor.close()
    return affected


def enforce_takedowns(conn) -> int:
    """Force Benjam takedown IDs inactive after every scrape pass."""
    ids = sorted(TAKEDOWN_PROPERTY_IDS)
    if not ids:
        return 0
    placeholders = ", ".join(["%s"] * len(ids))
    cursor = conn.cursor()
    cursor.execute(
        f"""
        UPDATE properties
        SET is_active = FALSE,
            verification_status = 'unverified',
            verified_at = NULL
        WHERE property_id IN ({placeholders})
          AND (is_active = TRUE OR LOWER(COALESCE(verification_status, '')) = 'verified')
        """,
        tuple(ids),
    )
    affected = cursor.rowcount or 0
    conn.commit()
    cursor.close()
    return affected


def log_scrape(conn, source, started, finished, found, new, updated, deactivated, status, error=None):
    """Schreibt Eintrag in scrape_logs Tabelle"""
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO scrape_logs (
            source_website, started_at, finished_at, properties_found,
            properties_new, properties_updated, properties_deactivated, status, error_message
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (source, started, finished, found, new, updated, deactivated, status, error),
    )
    conn.commit()
    cursor.close()
