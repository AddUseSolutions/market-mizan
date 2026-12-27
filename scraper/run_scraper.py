#!/usr/bin/env python3
"""
Market Mizan – Manueller Scraper-Start
Verwendung: python run_scraper.py
             python run_scraper.py --source all
             python run_scraper.py --source all --force-rescrape
             python run_scraper.py --source realethio
             python run_scraper.py --source ethiopiarealty
             python run_scraper.py --source justproperty
             python run_scraper.py --source soft
             python run_scraper.py --source hard
             python run_scraper.py --source auto
             python run_scraper.py --source justproperty,expat,hoblen
             python run_scraper.py --test
             python run_scraper.py --limit 10
           Ablauf pro Quelle: (1) URL-Sync (Sitemap / bei RealEthio optional Search),
           (2) Orphan-Soft-Delete vs. DB, (3) Detail-LLM nur für Delta (Kandidaten) —
           Stundenfenster nur per SCRAPER_SKIP_IF_SCRAPED_WITHIN_HOURS (z. B. 336 = 14 Tage).
           --source soft = Just Property + Expat + Hoblen (günstig, kein CF).
           --source hard = RealEthio + EthiopiaRealty + AddisList (braucht Proxy + CF-Unlock).
"""
import argparse
import logging
import os
import time
from collections import Counter
from datetime import datetime, timezone
from typing import List, Optional, Tuple

from scrapers.expat_scraper import ExpatComScraper
from scrapers.hoblen_scraper import HoblenScraper
from scrapers.realethio_crawl4ai_scraper import RealEthioScraper
from utils.db import (
    count_active_for_source,
    deactivate_orphans_not_in_sync,
    ensure_properties_schema,
    enforce_takedowns,
    get_connection,
    list_justproperty_urls_needing_price_fix,
    list_urls_needing_detail_scrape_with_reasons,
    log_scrape,
    mark_scrape_failure_by_url,
    normalize_detail_url,
    touch_last_seen,
    upsert_property,
)

SOFT_SOURCES = ["justproperty", "expat", "hoblen"]
HARD_CF_SOURCES = ["realethio", "ethiopiarealty", "addislist"]
ALL_SOURCES = ["realethio", "ethiopiarealty", "justproperty", "expat", "addislist", "hoblen"]
KNOWN_SOURCES = set(ALL_SOURCES)


def _parse_sources(source_name: str) -> List[str]:
    """all | soft | hard | auto | single | comma-list (e.g. justproperty,expat,hoblen).

    auto is normally resolved in render-start.sh; if called directly, soft unless
    today is SCRAPER_HARD_DAY (default last = month end UTC) → all.
    """
    raw = (source_name or "").strip().lower()
    if not raw:
        raise ValueError("empty --source")
    if raw in ("auto", "schedule"):
        import calendar
        from datetime import datetime, timezone

        now = datetime.now(timezone.utc)
        last_day = calendar.monthrange(now.year, now.month)[1]
        hard_raw = (os.getenv("SCRAPER_HARD_DAY") or "last").strip().lower()
        if hard_raw in ("last", "eom", "end", "monthend"):
            hard_day = last_day
            hard_label = f"last ({last_day})"
        else:
            hard_day = int(hard_raw or "1")
            hard_label = str(hard_day)
        if now.day == hard_day:
            raw = (os.getenv("SCRAPER_HARD_SOURCE") or "all").strip().lower()
            print(f"🗓️  auto → HARD day {hard_label} UTC → --source {raw}")
        else:
            raw = (os.getenv("SCRAPER_SOFT_SOURCE") or "soft").strip().lower()
            print(f"🗓️  auto → soft (hard on UTC day {hard_label}) → --source {raw}")
    if raw == "all":
        return list(ALL_SOURCES)
    if raw in ("soft", "cheap", "safe"):
        return list(SOFT_SOURCES)
    if raw in ("hard", "cf", "cloudflare"):
        return list(HARD_CF_SOURCES)
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    unknown = [p for p in parts if p not in KNOWN_SOURCES]
    if unknown:
        raise ValueError(
            f"Unbekannte Quelle(n): {', '.join(unknown)}. "
            f"Erlaubt: all | soft | hard | {', '.join(ALL_SOURCES)}"
        )
    seen = set()
    out: List[str] = []
    for p in parts:
        if p not in seen:
            seen.add(p)
            out.append(p)
    return out


def _skip_scrape_hours(force_rescrape: bool = False) -> float:
    if force_rescrape or os.getenv("SCRAPER_FORCE_RESCRAPE", "").strip().lower() in ("1", "true", "yes"):
        print("♻️  FORCE RESCRAPE: SCRAPER_SKIP_IF_SCRAPED_WITHIN_HOURS=0 (alle Details neu, teurer LLM-Lauf)")
        return 0.0
    raw = os.getenv("SCRAPER_SKIP_IF_SCRAPED_WITHIN_HOURS", "336").strip()
    if not raw:
        return 336.0
    try:
        return float(raw)
    except ValueError as exc:
        raise RuntimeError(
            f"SCRAPER_SKIP_IF_SCRAPED_WITHIN_HOURS muss eine Zahl sein, nicht {raw!r}."
        ) from exc


def _float_env(name: str, default: float) -> float:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _int_env(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _log_candidate_reasons(candidates, candidate_reasons):
    """Summarize why URLs need detail scrape — avoid dumping 1000+ lines in normal runs."""
    counts = Counter(candidate_reasons.get(u, "unknown") for u in candidates)
    print("   → Kandidaten nach Grund:")
    for reason, n in counts.most_common():
        label = {
            "stale_or_missing_scraped_at": "älter als Frischefenster oder ohne scraped_at (normal bei Vollsync)",
            "new_url_not_in_db": "neu auf der Quellseite",
            "reactivated_from_inactive": "wieder aktiv (war inaktiv)",
        }.get(reason, reason)
        print(f"      · {label}: {n}")
    verbose = os.getenv("SCRAPER_VERBOSE_CANDIDATES", "").lower() in ("1", "true", "yes")
    cap = len(candidates) if verbose else min(8, len(candidates))
    if cap and len(candidates) > cap:
        print(
            f"   → Beispiel-URLs ({cap} von {len(candidates)}; "
            "SCRAPER_VERBOSE_CANDIDATES=1 für alle):"
        )
    elif cap:
        print("   → Beispiel-URLs:")
    for i, u in enumerate(candidates[:cap], start=1):
        reason = candidate_reasons.get(u, "unknown")
        print(f"      {i:>3}. {reason} | {u}")


def setup_logger():
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )


def _run_single_site(
    conn,
    site_key: str,
    test_mode: bool,
    limit: Optional[int],
    skip_hours: float,
    not_found_cooldown_hours: float,
    not_found_deactivate_after: int,
) -> Tuple[int, int, int, int, int, datetime, datetime, Optional[Exception]]:
    """
    Returns:
        found_count (successful detail extractions), new_count, updated_count,
        deactivated_count, len(discovered_urls), started, finished, error
    """
    started = datetime.now(timezone.utc)
    new_count = 0
    updated_count = 0
    deactivated_count = 0
    found_count = 0
    discovered_urls: List[str] = []
    if site_key == "expat":
        scraper = ExpatComScraper(test_mode=test_mode, limit=limit)
    elif site_key == "hoblen":
        scraper = HoblenScraper(test_mode=test_mode, limit=limit)
    else:
        scraper = RealEthioScraper(site=site_key, test_mode=test_mode, limit=limit)
    src = scraper.source_website

    try:
        print(f"🚀 Starte Scraper: {site_key} ({src})")

        print("📡 Phase 1: URL-Sync (ohne LLM) …")
        discovered_urls = scraper.discover_listing_urls()
        sync_normalized = {normalize_detail_url(u) for u in discovered_urls if normalize_detail_url(u)}
        print(f"   → {len(discovered_urls)} Detail-URLs auf der Seite gefunden.")

        # Guard: if discovery found far fewer URLs than we hold as active (Cloudflare, a capped
        # sitemap, a timeout), the sync set is incomplete and must not deactivate anything.
        active_before = count_active_for_source(conn, src)
        min_ratio = _float_env("SCRAPER_ORPHAN_MIN_RATIO", 0.6)
        sync_trusted = not (active_before >= 20 and len(sync_normalized) < min_ratio * active_before)
        if limit or test_mode:
            print("ℹ️ Phase 2: Überspringe Orphan-Deaktivierung bei --limit/--test.")
            deactivated_count = 0
        elif not sync_trusted:
            print(
                f"⚠️ Phase 2: Sync unvollständig ({len(sync_normalized)} URLs vs {active_before} aktiv, "
                f"< {min_ratio:.0%}) — keine Orphan-Deaktivierung."
            )
            deactivated_count = 0
        else:
            print("📡 Phase 2: Orphan-Erkennung (Soft-Delete) …")
            deactivated_count = deactivate_orphans_not_in_sync(conn, src, sync_normalized)
            print(f"   → {deactivated_count} Inserate als inaktiv markiert (nicht mehr auf der Seite).")
        if sync_normalized:
            touched = touch_last_seen(conn, src, sync_normalized)
            print(f"   → last_seen aktualisiert für {touched} Inserate, die noch auf der Seite sind.")

        print(
            f"📡 Phase 3: Detail-Scrape (LLM) — Kandidaten nach Frischefenster "
            f"({skip_hours:g}h / SCRAPER_SKIP_IF_SCRAPED_WITHIN_HOURS) …"
        )
        candidates, candidate_reasons = list_urls_needing_detail_scrape_with_reasons(
            conn, src, discovered_urls, skip_hours, not_found_cooldown_hours
        )
        if site_key == "justproperty":
            price_fix_urls = list_justproperty_urls_needing_price_fix(conn)
            if price_fix_urls:
                seen = {normalize_detail_url(u) for u in candidates if normalize_detail_url(u)}
                added = 0
                for u in price_fix_urls:
                    n = normalize_detail_url(u)
                    if n and n not in seen:
                        candidates.append(u)
                        candidate_reasons[u] = "jp_price_needs_site_usd_fix"
                        seen.add(n)
                        added += 1
                if added:
                    print(f"   → +{added} Just Property URLs mit falschem USD (Site-API-Neuberechnung).")
        print(f"   → {len(candidates)} URLs benötigen Detail-Extraktion (von {len(discovered_urls)} im Sync).")
        # Cap per source so a run fits in the scheduled-task timeout (Cloudflare sources take
        # ~1 min per listing). New and re-listed URLs first, then the stalest.
        cap = _int_env("SCRAPER_MAX_DETAILS_PER_SOURCE", 0)
        if site_key in HARD_CF_SOURCES:
            cap = _int_env("SCRAPER_HARD_MAX_DETAILS", 30)
        if cap > 0 and len(candidates) > cap and not limit:
            rank = {"new_url_not_in_db": 0, "reactivated_from_inactive": 1}
            candidates = sorted(candidates, key=lambda u: rank.get(candidate_reasons.get(u, ""), 2))[:cap]
            print(f"   → Cap {cap}: nur die ersten {cap} (neu/reaktiviert zuerst) in diesem Lauf.")
        if candidates:
            _log_candidate_reasons(candidates, candidate_reasons)

        if not candidates:
            print("   → Keine Detail-Scrapes nötig (alles frisch genug).")
        else:

            def persist_property(prop, idx, detail_total):
                nonlocal new_count, updated_count, found_count
                try:
                    status = upsert_property(conn, prop)
                except Exception as exc:
                    # Keep the run alive when a single row is malformed/out-of-range.
                    conn.rollback()
                    print(
                        f"⚠️ Upsert übersprungen ({idx}/{detail_total}) "
                        f"{prop.get('detail_url', '')} | {exc}"
                    )
                    return
                found_count += 1
                if status == "new":
                    new_count += 1
                    emoji = "🆕"
                else:
                    updated_count += 1
                    emoji = "🔄"
                print(f"{emoji} ({idx}/{detail_total}) {prop['property_id']} - {prop.get('title', 'Ohne Titel')}")

            def persist_failure(url: str, error_type: str, message: str):
                if error_type != "not_found" or not url:
                    return
                mark_scrape_failure_by_url(
                    conn,
                    source_website=src,
                    detail_url=url,
                    error_type=error_type,
                    deactivate_after_failures=not_found_deactivate_after,
                )
                print(
                    f"⚠️ Not-Found erkannt, Cooldown aktiv: {url} "
                    f"(deaktivieren nach {not_found_deactivate_after} Fehlversuchen)"
                )

            stream_summary = scraper.scrape_stream_for_urls(
                candidates,
                on_property=persist_property,
                on_failure=persist_failure,
            )
            found_count = stream_summary.get("extracted", found_count)

        discovered_total = len(discovered_urls)
        print(
            f"📦 [{src}] Sync: {discovered_total} URLs | Detail-Extraktionen (erfolgreich): {found_count} "
            f"(neu {new_count}, aktualisiert {updated_count})"
        )
        taken = enforce_takedowns(conn)
        if taken:
            print(f"   → Takedowns enforced: {taken} listing(s) kept inactive.")
        finished = datetime.now(timezone.utc)
        log_scrape(
            conn=conn,
            source=src,
            started=started,
            finished=finished,
            found=len(discovered_urls),
            new=new_count,
            updated=updated_count,
            deactivated=deactivated_count,
            status="success",
        )
        return (
            found_count,
            new_count,
            updated_count,
            deactivated_count,
            len(discovered_urls),
            started,
            finished,
            None,
        )
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        finished = datetime.now(timezone.utc)
        try:
            log_scrape(
                conn=conn,
                source=src,
                started=started,
                finished=finished,
                found=len(discovered_urls),
                new=new_count,
                updated=updated_count,
                deactivated=0,
                status="error",
                error=str(exc),
            )
        except Exception as log_exc:
            print(f"⚠️ Konnte scrape_logs nicht schreiben ({src}): {log_exc}")
        return found_count, new_count, updated_count, 0, len(discovered_urls), started, finished, exc


def run_source(source_name, test_mode=False, limit=None, force_rescrape: bool = False):
    started = datetime.now(timezone.utc)
    try:
        from utils.fx_rate import refresh_etb_per_usd_from_nbe, get_etb_per_usd

        live = refresh_etb_per_usd_from_nbe()
        print(f"💱 FX USD/ETB: {live or get_etb_per_usd()} ({'NBE live' if live else 'fallback'})")
    except Exception as fx_exc:
        print(f"⚠️ FX refresh skipped: {fx_exc}")
    proxy = (os.getenv("SCRAPER_HTTP_PROXY") or os.getenv("HTTPS_PROXY") or "").strip()
    proxy_user = (os.getenv("SCRAPER_HTTP_PROXY_USER") or "").strip()
    proxy_pass = (os.getenv("SCRAPER_HTTP_PROXY_PASSWORD") or "").strip()
    if proxy or (proxy_user and proxy_pass):
        print("🛡️  SCRAPER_HTTP_PROXY gesetzt (HTTP-Session + Browser, wenn crawl4ai es akzeptiert)")
    elif source_name in ("all", "addislist"):
        print(
            "ℹ️  Kein SCRAPER_HTTP_PROXY — AddisList bleibt Cloudflare-anfällig. "
            "Residential-Proxy in Render setzen für bessere Abdeckung."
        )
    conn = get_connection()
    ensure_properties_schema(conn)
    new_count = 0
    updated_count = 0
    deactivated_count = 0
    found_count = 0
    skip_hours = _skip_scrape_hours(force_rescrape=force_rescrape)
    not_found_cooldown_hours = _float_env("SCRAPER_NOT_FOUND_COOLDOWN_HOURS", 168.0)
    not_found_deactivate_after = _int_env("SCRAPER_NOT_FOUND_DEACTIVATE_AFTER_FAILS", 2)
    discovered_urls_total = 0
    try:
        sites = _parse_sources(source_name)
    except ValueError as exc:
        conn.close()
        raise ValueError(str(exc)) from exc

    last_error: Optional[Exception] = None
    try:
        if len(sites) > 1:
            print(f"🚀 Lineare Pipeline: {' → '.join(sites)}")
        else:
            print(f"🚀 Einzelquelle: {sites[0]}")

        for sk in sites:
            fc, nc, uc, dc, sync_n, _st, _fi, err = _run_single_site(
                conn,
                sk,
                test_mode,
                limit,
                skip_hours,
                not_found_cooldown_hours,
                not_found_deactivate_after,
            )
            found_count += fc
            new_count += nc
            updated_count += uc
            deactivated_count += dc
            discovered_urls_total += sync_n
            if err:
                last_error = err
                print(f"💥 Fehler bei {sk}: {err}")

        finished = datetime.now(timezone.utc)
        if last_error:
            return (
                found_count,
                new_count,
                updated_count,
                deactivated_count,
                discovered_urls_total,
                started,
                finished,
                last_error,
            )
        return (
            found_count,
            new_count,
            updated_count,
            deactivated_count,
            discovered_urls_total,
            started,
            finished,
            None,
        )
    finally:
        conn.close()


def main():
    setup_logger()
    parser = argparse.ArgumentParser(description="Market Mizan Scraper Runner")
    parser.add_argument(
        "--source",
        default="all",
        help="Quelle: auto | all | soft | hard | realethio | … | comma-list (auto = soft daily, all on SCRAPER_HARD_DAY)",
    )
    parser.add_argument("--test", action="store_true", help="Nur 3 Immobilien laden")
    parser.add_argument("--limit", type=int, default=0, help="Temporäres Limit, 0 = unbegrenzt (Standard)")
    parser.add_argument(
        "--force-rescrape",
        action="store_true",
        help="Ignoriert das 14-Tage-Fenster und scrapt alle Detailseiten neu (teuer)",
    )
    args = parser.parse_args()

    wall_start = time.time()
    limit = args.limit if args.limit and args.limit > 0 else None
    detail_ok, new_count, updated_count, deactivated_count, sync_urls, started, finished, error = run_source(
        args.source,
        args.test,
        limit,
        force_rescrape=args.force_rescrape,
    )
    duration_min = round((time.time() - wall_start) / 60, 2)

    if error:
        print(f"💥 Fehler (mindestens eine Quelle): {error}")
    print("\n📊 Zusammenfassung (alle durchlaufenen Quellen)")
    print(f"✅ Neue Inserate: {new_count}")
    print(f"🔄 Aktualisiert: {updated_count}")
    print(f"❌ Deaktiviert: {deactivated_count}")
    print(f"📡 URLs im Sync (Summe): {sync_urls}")
    print(f"📦 Detail-Extraktionen (erfolgreich): {detail_ok}")
    print(f"⏱️  Dauer: {duration_min} Minuten")
    print(f"🕒 Start: {started} | Ende: {finished}")


if __name__ == "__main__":
    main()
