import asyncio
import gc
import hashlib
import json
import logging
import os
import random
import re
import secrets
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import parse_qsl, urlencode, urljoin, urlparse

# Sticky Decodo session id — one IP per process (CF clearance needs same egress).
_PROXY_SESSION_ID: Optional[str] = None

# Wait until Cloudflare interstitial is gone and page has real body text.
WAIT_FOR_CF_CLEAR = (
    "js:() => {"
    "  const t = ((document.body && document.body.innerText) || '').toLowerCase();"
    "  const title = (document.title || '').toLowerCase();"
    "  const challenged = t.includes('just a moment') || title.includes('just a moment')"
    "    || t.includes('checking your browser') || t.includes('cf-browser-verification')"
    "    || !!document.querySelector('#challenge-running, #cf-challenge-running, .cf-browser-verification');"
    "  return !challenged && !!(document.body && document.body.innerText.trim().length > 180);"
    "}"
)

import cloudscraper
from bs4 import BeautifulSoup
from crawl4ai import (
    AsyncWebCrawler,
    BrowserConfig,
    CacheMode,
    CrawlerRunConfig,
    LLMConfig,
    LLMExtractionStrategy,
)
from pydantic import BaseModel, Field

from config import SCRAPER_SLEEP_MAX, SCRAPER_SLEEP_MIN
from utils.db import normalize_detail_url
from utils.helpers import (
    clean_text,
    extract_houzez_asking_price,
    parse_lat_lng_from_url,
    parse_number,
    sanitize_maps_fields,
)
from utils.canonical_areas import apply_canonical_area
from utils.listing_facts import apply_listing_fact_cleanup
from utils.justproperty_currency import (
    SWITCH_CURRENCY_TO_USD_JS,
    WAIT_FOR_USD_SELECTED,
    apply_site_converted_prices,
    extract_usd_from_display_price,
)
from utils.justproperty_price import extract_justproperty_base_price
from utils.listing_content import clean_original_description, limit_images, summarize_description

_DEFAULT_JUSTPROPERTY_ADDIS_SEARCH = (
    "https://www.just.property/results/residential/to-let/all/all/"
    "?advanced_search=dc4ba4a8-c6fe-5864-aa3c-19ed550997f1&area__province__in__or=381"
)

SITE_SPECS: Dict[str, Dict[str, Any]] = {
    "realethio": {
        "source_website": "realethio.com",
        "source_name": "RealEthio",
        "bare_host": "realethio.com",
        "sitemap_env": "REALETHIO_SITEMAP_URLS",
        "default_sitemaps": [
            "https://realethio.com/property-sitemap.xml",
            "https://realethio.com/property-sitemap2.xml",
        ],
    },
    "ethiopiarealty": {
        "source_website": "ethiopiarealty.com",
        "source_name": "EthiopiaRealty",
        "bare_host": "ethiopiarealty.com",
        "sitemap_env": "ETHIOPIAREALTY_SITEMAP_URLS",
        "default_sitemaps": [
            "https://ethiopiarealty.com/wp-sitemap-posts-property-1.xml",
        ],
        "discovery": "ethiopiarealty",
    },
    "justproperty": {
        "source_website": "just.property",
        "source_name": "Just Property",
        "bare_host": "just.property",
        "fetch_origin": "https://www.just.property",
        "sitemap_env": "JUSTPROPERTY_SITEMAP_URLS",
        "default_sitemaps": [],
        "discovery": "search",
        "search_env": "JUSTPROPERTY_SEARCH_URL",
        "default_search_url": _DEFAULT_JUSTPROPERTY_ADDIS_SEARCH,
        "verified_crawl": True,
    },
    "addislist": {
        "source_website": "addislist.com",
        "source_name": "Addis List",
        "bare_host": "addislist.com",
        "sitemap_env": "ADDISLIST_SITEMAP_URLS",
        "default_sitemaps": [
            "https://addislist.com/wp-sitemap-posts-property-1.xml",
        ],
        # Houzez WP theme — same discovery path as EthiopiaRealty (sitemap + HTML pages).
        "discovery": "houzez",
    },
}

# Addis-only search (HTML discovery; WP REST /wp-json/ often returns 403 for bots).
_DEFAULT_ADDIS_QUERY = [
    ("type[]", ""),
    ("location[]", "addis-ababa"),
    ("areas[]", ""),
    ("bedrooms", ""),
    ("furnished", ""),
    ("bathrooms", ""),
    ("property_id", ""),
    ("min-price", ""),
    ("max-price", ""),
    ("min-area", ""),
    ("max-area", ""),
]


class PropertySchema(BaseModel):
    """Structured extraction contract for listing detail pages."""

    property_id: Optional[str] = Field(default=None, description="Unique listing id from source site.")
    title: Optional[str] = Field(default=None, description="Listing title/headline.")
    description: Optional[str] = Field(default=None, description="Main textual description.")
    price: Optional[str] = Field(default=None, description="Price string as displayed, including currency text.")
    currency: Optional[str] = Field(default="ETB", description="Price currency.")
    property_type: Optional[str] = Field(default=None, description="Type such as apartment or house.")
    property_status: Optional[str] = Field(default=None, description="For rent / for sale status.")
    bedrooms: Optional[int] = Field(default=None, description="Number of bedrooms.")
    bathrooms: Optional[int] = Field(default=None, description="Number of bathrooms.")
    garage: Optional[int] = Field(default=None, description="Number of garage spaces if available.")
    floor: Optional[int] = Field(default=None, description="Floor number if available.")
    property_size_m2: Optional[float] = Field(default=None, description="Built area in square meters.")
    land_area_m2: Optional[float] = Field(default=None, description="Land area in square meters.")
    furnished: Optional[bool] = Field(default=None, description="Whether listing is furnished.")
    location_city: Optional[str] = Field(default="Addis Ababa", description="City name.")
    location_area: Optional[str] = Field(default=None, description="Area/subcity.")
    location_district: Optional[str] = Field(default=None, description="District/street-level location text.")
    google_maps_url: Optional[str] = Field(default=None, description="Google maps link if present.")
    features: List[str] = Field(default_factory=list, description="Feature tags.")
    images: List[str] = Field(default_factory=list, description="Absolute image URLs for gallery.")
    source_listing_updated: Optional[str] = Field(default=None, description="Original site updated timestamp text.")


@dataclass
class ScrapeStats:
    found: int = 0
    new: int = 0
    updated: int = 0


@dataclass
class ListingExtractionError(Exception):
    url: str
    error_type: str
    message: str

    def __str__(self) -> str:
        return f"{self.error_type}: {self.url} ({self.message})"


class RealEthioScraper:
    def __init__(
        self,
        site: str = "realethio",
        test_mode: bool = False,
        limit: Optional[int] = None,
    ):
        if site not in SITE_SPECS:
            raise ValueError(f"unknown site {site!r}; expected one of {tuple(SITE_SPECS)}")
        spec = SITE_SPECS[site]
        self._site_key = site
        self.source_website = spec["source_website"]
        self.source_name = spec["source_name"]
        self._bare_host = spec["bare_host"]
        self._origin = spec.get("fetch_origin") or f"https://{self._bare_host}"
        self._origin_slash = f"{self._origin}/"
        self._sitemap_env = spec["sitemap_env"]
        self._default_sitemaps = list(spec["default_sitemaps"])
        self._discovery_mode = spec.get("discovery", "sitemap")
        self._verified_crawl = bool(spec.get("verified_crawl"))
        self.test_mode = test_mode
        self.limit = limit
        self.logger = logging.getLogger(f"{self.__class__.__name__}.{site}")
        # Lower default concurrency on small hosts (Playwright is heavy per tab).
        self._sem = asyncio.Semaphore(int(os.getenv("SCRAPER_CONCURRENCY", "2")))
        # Keep batches tiny by default on Render cron instances to avoid OOM.
        self._batch_size = int(os.getenv("SCRAPER_BATCH_SIZE", "1"))
        self._batch_cooldown_sec = float(os.getenv("SCRAPER_BATCH_COOLDOWN_SEC", "2"))
        self._browser_restart_retries = int(os.getenv("SCRAPER_BROWSER_RESTART_RETRIES", "2"))
        self._detail_max_retries = int(os.getenv("REALETHIO_DETAIL_MAX_RETRIES", "2"))
        self._detail_retry_base_sec = float(os.getenv("REALETHIO_DETAIL_RETRY_BASE_SEC", "4"))
        self._detail_sleep_sec = float(os.getenv("REALETHIO_DETAIL_SLEEP_SEC", "0.5"))
        self._detail_css_selector = (os.getenv("REALETHIO_DETAIL_CSS_SELECTOR") or "").strip() or None
        self._llm_provider = os.getenv("CRAWL4AI_LLM_PROVIDER", "openai/gpt-4o-mini")
        self._llm_token = os.getenv("OPENAI_API_KEY") or os.getenv("LLM_API_TOKEN")
        self._discovery_query_pairs: Optional[List[tuple]] = None
        self._justproperty_search_base: Optional[str] = None
        self._http_session: Optional[cloudscraper.CloudScraper] = None
        # Abort remaining detail URLs after this many consecutive Cloudflare blocks (saves OpenAI $).
        self._cf_abort_after = int(os.getenv("SCRAPER_CF_ABORT_AFTER", "8"))
        self._cf_consecutive = 0
        self._cf_aborted = False
        self._cf_browser_cookies: List[Dict[str, Any]] = []
        self._cf_session_id = f"mm-{self._site_key}-{secrets.token_hex(4)}"
        # AddisList is Cloudflare-heavy: slower, single browser, fuller page render.
        if self._site_key == "addislist":
            self._sem = asyncio.Semaphore(int(os.getenv("ADDISLIST_CONCURRENCY", "1")))
            self._batch_size = int(os.getenv("ADDISLIST_BATCH_SIZE", "1"))
            self._batch_cooldown_sec = float(os.getenv("ADDISLIST_BATCH_COOLDOWN_SEC", "5"))
            self._detail_sleep_sec = float(os.getenv("ADDISLIST_DETAIL_SLEEP_SEC", "2.5"))
            self._detail_max_retries = int(os.getenv("ADDISLIST_DETAIL_MAX_RETRIES", "1"))
        elif self._site_key == "realethio":
            # Full rescrapes trip Cloudflare on Render IPs; go slower by default.
            self._sem = asyncio.Semaphore(int(os.getenv("REALETHIO_CONCURRENCY", "1")))
            self._batch_size = int(os.getenv("REALETHIO_BATCH_SIZE", "1"))
            self._batch_cooldown_sec = float(os.getenv("REALETHIO_BATCH_COOLDOWN_SEC", "3"))
            self._detail_sleep_sec = float(os.getenv("REALETHIO_DETAIL_SLEEP_SEC", "1.5"))
        override = (os.getenv("REALETHIO_SEARCH_URL") or "").strip()
        if self._site_key == "realethio" and override:
            try:
                self._discovery_query_pairs = self._parse_realethio_search_url_to_query_pairs(override)
                self.logger.info(
                    "Using REALETHIO_SEARCH_URL query for all pagination pages (%s params)",
                    len(self._discovery_query_pairs),
                )
            except ValueError as exc:
                self.logger.warning("Invalid REALETHIO_SEARCH_URL (%s) — falling back to default Addis query.", exc)
        jp_override = (os.getenv(spec.get("search_env") or "") or "").strip()
        if self._site_key == "justproperty":
            try:
                self._justproperty_search_base = self._parse_justproperty_search_url(
                    jp_override or spec.get("default_search_url") or _DEFAULT_JUSTPROPERTY_ADDIS_SEARCH
                )
                self.logger.info("Just Property discovery base: %s", self._justproperty_search_base)
            except ValueError as exc:
                raise ValueError(f"Invalid Just Property search URL: {exc}") from exc
        self._schema = (
            PropertySchema.model_json_schema()
            if hasattr(PropertySchema, "model_json_schema")
            else PropertySchema.schema()
        )

    def _fallback_property_id_from_url(self, url: str) -> str:
        if self._site_key == "justproperty":
            try:
                last = urlparse(url).path.rstrip("/").split("/")[-1]
                if last.isdigit():
                    return f"JP{last}"
            except Exception:
                pass
        if self._site_key == "addislist":
            try:
                parts = [p for p in urlparse(url).path.strip("/").split("/") if p]
                slug = parts[-1] if parts else ""
                if slug and slug not in ("property", "properties"):
                    clean = re.sub(r"[^a-zA-Z0-9_-]+", "", slug)[:40]
                    if clean:
                        return f"AL-{clean.upper()}"
            except Exception:
                pass
        h = hashlib.sha256(url.encode("utf-8")).hexdigest()[:12]
        if self._site_key == "ethiopiarealty":
            prefix = "ER"
        elif self._site_key == "justproperty":
            prefix = "JP"
        elif self._site_key == "addislist":
            prefix = "AL"
        else:
            prefix = "RE"
        return f"{prefix}{int(h, 16) % 1000000}"

    def _title_from_url(self, url: str) -> str:
        try:
            parts = [x for x in urlparse(url).path.strip("/").split("/") if x]
        except Exception:
            return ""
        if self._site_key == "justproperty" and len(parts) >= 6:
            # /results/residential/to-let/{subcity}/{area}/{type}/{id}/
            subcity = parts[3].replace("-", " ").title()
            area = parts[4].replace("-", " ").title()
            ptype = parts[5].replace("-", " ").title()
            return f"{ptype} in {area}, {subcity}"
        try:
            path = urlparse(url).path.rstrip("/").split("/")[-1]
        except Exception:
            return ""
        if not path or path in ("property", "properties"):
            return ""
        words = path.replace("-", " ").strip()
        if not words:
            return ""
        return words.title()

    def _normalize_property_href(self, href: str) -> str:
        u = (href or "").strip()
        if not u:
            return ""
        u = u.split("#")[0].strip()
        full = urljoin(self._origin_slash, u)
        n = normalize_detail_url(full)
        if not n or not n.startswith(f"https://{self.source_website}"):
            return ""
        return n

    def _is_property_detail_url(self, url: str) -> bool:
        try:
            u = (url or "").strip()
            if not u:
                return False
            u = u.split("#")[0].strip()
            if not u.startswith(("http://", "https://")):
                u = urljoin(self._origin_slash, u)
            n = normalize_detail_url(u)
            if not n or not n.startswith(f"https://{self.source_website}"):
                return False
            p = urlparse(n)
            parts = [x for x in p.path.strip("/").split("/") if x]
            if self._site_key == "justproperty":
                if len(parts) < 7:
                    return False
                if parts[0] != "results" or parts[1] != "residential" or parts[2] != "to-let":
                    return False
                if parts[3] == "all":
                    return False
                return parts[-1].isdigit()
            return len(parts) >= 2 and parts[0] == "property"
        except Exception:
            return False

    @staticmethod
    def _parse_realethio_search_url_to_query_pairs(url: str) -> List[tuple]:
        """Use the query string from REALETHIO_SEARCH_URL for every paginated discovery request."""
        parsed = urlparse(url.strip())
        host = (parsed.netloc or "").lower()
        if host.startswith("www."):
            host = host[4:]
        if host != "realethio.com":
            raise ValueError(f"expected host realethio.com, got {parsed.netloc!r}")
        path = (parsed.path or "").lower()
        if "search-results" not in path:
            raise ValueError("path must include search-results")
        pairs = parse_qsl(parsed.query, keep_blank_values=True)
        if not pairs:
            return list(_DEFAULT_ADDIS_QUERY)
        return pairs

    @staticmethod
    def _parse_justproperty_search_url(url: str) -> str:
        parsed = urlparse(url.strip())
        host = (parsed.netloc or "").lower()
        if host.startswith("www."):
            host = host[4:]
        if host != "just.property":
            raise ValueError(f"expected host just.property, got {parsed.netloc!r}")
        path = parsed.path or ""
        if "/results/residential/to-let/" not in path.lower():
            raise ValueError("path must be a residential to-let search results URL")
        pairs = [(k, v) for k, v in parse_qsl(parsed.query, keep_blank_values=True) if k.lower() != "page"]
        q = urlencode(pairs, doseq=True)
        base = f"https://www.just.property{path.rstrip('/')}/"
        return f"{base}?{q}" if q else base

    @staticmethod
    def _proxy_sticky_enabled() -> bool:
        return os.getenv("SCRAPER_PROXY_STICKY", "true").strip().lower() in ("1", "true", "yes")

    @staticmethod
    def _proxy_session_id() -> str:
        global _PROXY_SESSION_ID
        env = (os.getenv("SCRAPER_PROXY_SESSION_ID") or "").strip()
        if env:
            return env
        if not _PROXY_SESSION_ID:
            _PROXY_SESSION_ID = secrets.token_hex(6)
        return _PROXY_SESSION_ID

    @classmethod
    def _apply_decodo_sticky_username(cls, user: str) -> str:
        """Append Decodo sticky session params so CF clearance keeps the same egress IP."""
        if not user or not cls._proxy_sticky_enabled():
            return user
        if "-session-" in user:
            return user
        duration = (os.getenv("SCRAPER_PROXY_SESSION_DURATION_MIN") or "90").strip() or "90"
        try:
            mins = max(1, min(1440, int(duration)))
        except ValueError:
            mins = 90
        # Decodo only accepts session params with the "user-<name>" form; without it -> 400 Bad Request.
        if not user.startswith("user-"):
            user = f"user-{user}"
        return f"{user}-session-{cls._proxy_session_id()}-sessionduration-{mins}"

    @classmethod
    def _http_proxy_settings(cls) -> Optional[Dict[str, str]]:
        """
        Resolve proxy for HTTP + Playwright.
        Prefer split secrets (PASSWORD alone) over one SCRAPER_HTTP_PROXY URL:
          SCRAPER_HTTP_PROXY_USER / SCRAPER_HTTP_PROXY_PASSWORD
          SCRAPER_HTTP_PROXY_HOST (default gate.decodo.com)
          SCRAPER_HTTP_PROXY_PORT (default 10001)
        Or legacy: SCRAPER_HTTP_PROXY / HTTPS_PROXY = full http://user:pass@host:port
        Sticky (default on): username gets -session-…-sessionduration-… for Decodo.
        """
        user = (os.getenv("SCRAPER_HTTP_PROXY_USER") or "").strip()
        password = (os.getenv("SCRAPER_HTTP_PROXY_PASSWORD") or "").strip()
        host = (os.getenv("SCRAPER_HTTP_PROXY_HOST") or "gate.decodo.com").strip()
        port = (os.getenv("SCRAPER_HTTP_PROXY_PORT") or "10001").strip()
        if user and password:
            from urllib.parse import quote

            sticky_user = cls._apply_decodo_sticky_username(user)
            server = f"http://{host}:{port}"
            url = f"http://{quote(sticky_user, safe='')}:{quote(password, safe='')}@{host}:{port}"
            return {
                "url": url,
                "server": server,
                "username": sticky_user,
                "password": password,
            }

        full = (os.getenv("SCRAPER_HTTP_PROXY") or os.getenv("HTTPS_PROXY") or "").strip()
        if full:
            return {"url": full, "server": full}
        return None

    @classmethod
    def _http_proxy_url(cls) -> str:
        parts = cls._http_proxy_settings()
        return (parts or {}).get("url") or ""

    def _cf_unlock_enabled(self) -> bool:
        """Challenge-wait + stealth for CF-heavy Houzez sites (needs JS + sticky proxy)."""
        raw = (os.getenv("SCRAPER_CF_UNLOCK") or "true").strip().lower()
        if raw in ("0", "off", "false", "none"):
            return False
        if self._site_key not in ("realethio", "ethiopiarealty", "addislist"):
            return False
        return True

    def _create_scraper_session(self) -> cloudscraper.CloudScraper:
        session = cloudscraper.create_scraper(
            browser={"browser": "chrome", "platform": "linux", "mobile": False}
        )
        proxy = self._http_proxy_url()
        if proxy:
            session.proxies = {"http": proxy, "https": proxy}
            self.logger.info("%s HTTP session uses SCRAPER_HTTP_PROXY", self._site_key)
        session.headers.update(
            {
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.9",
                "Referer": self._origin_slash,
                "Cache-Control": "no-cache",
                "Pragma": "no-cache",
                "Upgrade-Insecure-Requests": "1",
            }
        )
        return session

    def _get_http_session(self) -> cloudscraper.CloudScraper:
        """Reuse one warmed session per scraper instance (fewer Cloudflare challenges)."""
        if self._http_session is None:
            self._http_session = self._create_scraper_session()
            self._warm_scraper_session(self._http_session)
        return self._http_session

    def _warm_scraper_session(self, session: cloudscraper.CloudScraper) -> None:
        if self._site_key not in ("ethiopiarealty", "addislist", "realethio"):
            return
        try:
            session.get(self._origin_slash, timeout=60)
            pause = random.uniform(1.2, 2.4) if self._site_key == "addislist" else random.uniform(0.8, 1.6)
            time.sleep(pause)
            if self._site_key in ("addislist", "realethio"):
                # Second hit with referer looks less like a cold bot.
                session.get(self._origin_slash, timeout=60, headers={"Referer": self._origin_slash})
                time.sleep(random.uniform(0.8, 1.5))
        except Exception as exc:
            self.logger.debug("%s warm-up skipped: %s", self._site_key, exc)

    def _search_results_url(self, page: int) -> str:
        if self._site_key in ("ethiopiarealty", "addislist"):
            if page <= 1:
                return self._origin_slash
            return f"{self._origin}/page/{page}/"
        if self._site_key == "justproperty":
            base = self._justproperty_search_base or _DEFAULT_JUSTPROPERTY_ADDIS_SEARCH
            if page <= 1:
                return base
            sep = "&" if "?" in base else "?"
            return f"{base}{sep}page={page}"
        pairs = self._discovery_query_pairs if self._discovery_query_pairs is not None else _DEFAULT_ADDIS_QUERY
        q = urlencode(pairs, doseq=True)
        if page <= 1:
            return f"https://realethio.com/search-results/?{q}"
        return f"https://realethio.com/search-results/page/{page}/?{q}"

    def _extract_property_urls_from_html(self, html: str) -> List[str]:
        found: List[str] = []
        seen_path = set()
        soup = BeautifulSoup(html, "html.parser")
        for a in soup.select("a[href]"):
            href = a.get("href") or ""
            full = urljoin(self._origin_slash, href)
            norm = self._normalize_property_href(full)
            if self._is_property_detail_url(norm):
                key = urlparse(norm).path.rstrip("/")
                if key and key not in seen_path:
                    seen_path.add(key)
                    found.append(norm)

        host_pat = re.escape(self._bare_host)
        if self._site_key == "justproperty":
            path_pat = rf'/results/residential/to-let/[^\s"\'<>]+/\d+/'
            for m in re.finditer(
                rf'https?://(?:www\.)?{host_pat}{path_pat}',
                html,
                re.I,
            ):
                norm = self._normalize_property_href(m.group(0))
                if self._is_property_detail_url(norm):
                    key = urlparse(norm).path.rstrip("/")
                    if key and key not in seen_path:
                        seen_path.add(key)
                        found.append(norm)
            for m in re.finditer(path_pat, html, re.I):
                norm = self._normalize_property_href(m.group(0))
                if self._is_property_detail_url(norm):
                    key = urlparse(norm).path.rstrip("/")
                    if key and key not in seen_path:
                        seen_path.add(key)
                        found.append(norm)
        else:
            for m in re.finditer(
                rf'https?://(?:www\.)?{host_pat}/property/[^\s"\'<>]+',
                html,
                re.I,
            ):
                norm = self._normalize_property_href(m.group(0))
                if self._is_property_detail_url(norm):
                    key = urlparse(norm).path.rstrip("/")
                    if key and key not in seen_path:
                        seen_path.add(key)
                        found.append(norm)
        return self._filter_discovered_urls(found)

    def _filter_discovered_urls(self, urls: List[str]) -> List[str]:
        if self._site_key != "justproperty":
            return urls
        raw = (os.getenv("JUSTPROPERTY_PROPERTY_TYPES") or "").strip().lower()
        if not raw:
            return urls
        allowed = {t.strip() for t in raw.split(",") if t.strip()}
        filtered: List[str] = []
        for u in urls:
            parts = [x for x in urlparse(u).path.strip("/").split("/") if x]
            if len(parts) >= 7 and parts[5].lower() in allowed:
                filtered.append(u)
        return filtered

    def _fetch_search_page(self, session: cloudscraper.CloudScraper, url: str):
        """GET search HTML; retry on transient errors (503 often = rate limit)."""
        max_retries = int(os.getenv("REALETHIO_SEARCH_MAX_RETRIES", "8"))
        base = float(os.getenv("REALETHIO_SEARCH_RETRY_BASE_SEC", "10"))
        last = None
        for attempt in range(max_retries):
            last = session.get(url, timeout=90)
            if last.status_code == 403 and attempt < max_retries - 1:
                wait = min(120.0, base * (2 ** attempt)) + random.uniform(2, 8)
                self.logger.warning(
                    "HTTP 403 on %s — retry %s/%s in %.0fs (warm session)",
                    url,
                    attempt + 1,
                    max_retries,
                    wait,
                )
                self._warm_scraper_session(session)
                time.sleep(wait)
                continue
            if last.status_code not in (429, 502, 503, 504):
                return last
            if attempt < max_retries - 1:
                wait = min(180.0, base * (2 ** attempt)) + random.uniform(2, 8)
                self.logger.warning(
                    "search HTTP %s — retry %s/%s in %.0fs: %s",
                    last.status_code,
                    attempt + 1,
                    max_retries,
                    wait,
                    url,
                )
                time.sleep(wait)
        return last

    def _merge_discovered_urls(self, *lists: List[str]) -> List[str]:
        seen = set()
        out: List[str] = []
        for lst in lists:
            for u in lst:
                n = self._normalize_property_href(u)
                if not n or n in seen:
                    continue
                seen.add(n)
                out.append(n)
        return out

    def _discover_listing_urls_sitemap(self, *, fail_soft: bool = False) -> List[str]:
        """
        Alle Property-URLs aus den XML-Sitemaps (schnell, ohne Pagination).
        URLs: REALETHIO_SITEMAP_URLS bzw. ETHIOPIAREALTY_SITEMAP_URLS (kommagetrennt), sonst Defaults pro Site.
        """
        raw = (os.getenv(self._sitemap_env) or "").strip()
        if raw:
            sitemap_urls = [u.strip() for u in raw.split(",") if u.strip()]
        else:
            sitemap_urls = list(self._default_sitemaps)

        session = self._create_scraper_session()
        self._warm_scraper_session(session)

        collected: List[str] = []
        seen = set()
        blocked = False
        for sm_url in sitemap_urls:
            self.logger.info("sitemap fetch %s", sm_url)
            response = self._fetch_search_page(session, sm_url)
            if response.status_code == 403:
                blocked = True
                self.logger.warning("sitemap HTTP 403 %s — blocked (will try HTML fallback if enabled)", sm_url)
                if fail_soft:
                    continue
            if not response.ok:
                self.logger.error("sitemap HTTP %s %s", response.status_code, sm_url)
                if fail_soft:
                    continue
                response.raise_for_status()
            for m in re.finditer(r"<loc>\s*([^<\s]+)\s*</loc>", response.text, re.I):
                loc = (m.group(1) or "").strip()
                norm = self._normalize_property_href(loc)
                if not self._is_property_detail_url(norm):
                    continue
                if norm not in seen:
                    seen.add(norm)
                    collected.append(norm)

        self.logger.info("sitemap discovery total=%s unique property URLs", len(collected))

        if not collected:
            if fail_soft and blocked:
                return []
            raise RuntimeError("Sitemap: keine Property-URLs gefunden (Layout geändert oder blockiert).")

        if self.limit:
            return collected[: self.limit]
        if self.test_mode:
            return collected[:3]
        return collected

    def _houzez_env(self, suffix: str, default: str = "") -> str:
        """Site-specific env first (ADDISLIST_… / ETHIOPIAREALTY_…), then shared HOUZEZ_…."""
        prefix = self._site_key.upper()
        for key in (f"{prefix}_{suffix}", f"HOUZEZ_{suffix}", f"ETHIOPIAREALTY_{suffix}"):
            raw = os.getenv(key)
            if raw is not None and str(raw).strip() != "":
                return str(raw).strip()
        return default

    def _discover_listing_urls_ethiopiarealty_html(self) -> List[str]:
        max_pages = int(self._houzez_env("MAX_SEARCH_PAGES", "160") or "160")
        session = self._create_scraper_session()
        self._warm_scraper_session(session)

        urls: List[str] = []
        seen = set()
        page = 1
        strict = self._houzez_env("STRICT_DISCOVERY", "").lower() in ("1", "true", "yes")
        extra_sleep = float(self._houzez_env("PAGINATION_EXTRA_SLEEP_SEC", "2.5") or "2.5")
        label = self._site_key

        while page <= max_pages:
            url = self._search_results_url(page)
            self.logger.info("%s HTML discovery page=%s %s", label, page, url)
            response = self._fetch_search_page(session, url)
            if response.status_code in (404, 410):
                self.logger.info("%s HTML page HTTP %s — stop pagination", label, response.status_code)
                break
            if response.status_code == 403:
                self.logger.error("%s HTML HTTP 403 — blocked on page %s", label, page)
                if page == 1 or strict:
                    response.raise_for_status()
                break
            if not response.ok:
                if len(urls) > 0 and not strict:
                    self.logger.warning(
                        "%s HTML HTTP %s after retries — using %s URLs collected so far",
                        label,
                        response.status_code,
                        len(urls),
                    )
                    break
                response.raise_for_status()

            batch = self._extract_property_urls_from_html(response.text)
            added = 0
            for u in batch:
                if u not in seen:
                    seen.add(u)
                    urls.append(u)
                    added += 1

            self.logger.info("%s HTML page=%s +%s listings (total=%s)", label, page, added, len(urls))

            if page == 1 and not urls and not batch:
                raise RuntimeError(f"{label} HTML: keine Property-Links auf Seite 1 (blockiert oder Layout geändert).")

            if page > 1 and added == 0:
                self.logger.info("%s HTML: keine neuen Listings auf Seite %s — Ende", label, page)
                break

            if self.limit and len(urls) >= self.limit:
                return urls[: self.limit]
            if self.test_mode and len(urls) >= 3:
                return urls[:3]

            page += 1
            time.sleep(extra_sleep + random.uniform(SCRAPER_SLEEP_MIN, SCRAPER_SLEEP_MAX))

        return urls

    def _discover_listing_urls_ethiopiarealty(self) -> List[str]:
        """Houzez sites (EthiopiaRealty, Addis List): sitemap first; HTML only if needed.

        `auto` (default): use sitemap when it returns enough URLs — skips 50–80 HTML
        pages over residential proxy (was burning Decodo GB for no detail gain).
        Force HTML with ETHIOPIAREALTY_DISCOVERY_MODE=html|both or SCRAPER_HTML_DISCOVERY_FALLBACK=1.
        """
        mode = (self._houzez_env("DISCOVERY_MODE", "auto") or "auto").strip().lower()
        label = self._site_key
        sitemap_urls: List[str] = []
        if mode in ("sitemap", "auto", "both"):
            try:
                sitemap_urls = self._discover_listing_urls_sitemap(fail_soft=True)
                if sitemap_urls:
                    self.logger.info("%s sitemap OK: %s URLs", label, len(sitemap_urls))
                    if mode == "sitemap":
                        return sitemap_urls
                    if mode == "auto":
                        min_urls = int(os.getenv("SCRAPER_SITEMAP_MIN_URLS", "50") or "50")
                        force_html = os.getenv("SCRAPER_HTML_DISCOVERY_FALLBACK", "").strip().lower() in (
                            "1",
                            "true",
                            "yes",
                        )
                        if len(sitemap_urls) >= min_urls and not force_html:
                            self.logger.info(
                                "%s skipping HTML pagination (sitemap=%s URLs; "
                                "set SCRAPER_HTML_DISCOVERY_FALLBACK=1 to force)",
                                label,
                                len(sitemap_urls),
                            )
                            return sitemap_urls
            except Exception as exc:
                self.logger.warning("%s sitemap failed: %s", label, exc)

        if mode in ("html", "search", "auto", "both"):
            self.logger.info("%s trying HTML homepage pagination fallback …", label)
            html_urls = self._discover_listing_urls_ethiopiarealty_html()
            if html_urls:
                self.logger.info("%s HTML OK: %s URLs", label, len(html_urls))
                if mode == "both" and sitemap_urls:
                    return self._merge_discovered_urls(sitemap_urls, html_urls)
                return html_urls

        if sitemap_urls:
            return sitemap_urls

        raise RuntimeError(
            f"{label}: keine Property-URLs (Sitemap/HTML blockiert). "
            f"Set {label.upper()}_DISCOVERY_MODE=html or SCRAPER_HTTP_PROXY if needed."
        )

    def _discover_listing_urls_search(self) -> List[str]:
        """
        Listings only for Addis Ababa via the site's search-results HTML (location=addis-ababa).
        Avoids /wp-json/ which often returns 403 on server IPs.
        """
        max_pages = int(
            os.getenv(
                "JUSTPROPERTY_MAX_SEARCH_PAGES" if self._site_key == "justproperty" else "REALETHIO_MAX_SEARCH_PAGES",
                "20" if self._site_key == "justproperty" else "200",
            )
        )

        session = self._create_scraper_session()
        self._warm_scraper_session(session)

        urls: List[str] = []
        seen = set()
        page = 1
        strict = (os.getenv("REALETHIO_STRICT_DISCOVERY", "").lower() in ("1", "true", "yes"))
        extra_sleep = float(os.getenv("REALETHIO_PAGINATION_EXTRA_SLEEP_SEC", "5"))

        while page <= max_pages:
            url = self._search_results_url(page)
            self.logger.info("discovery fetch search page=%s %s", page, url)
            response = self._fetch_search_page(session, url)
            if response.status_code in (404, 410):
                self.logger.info("search page HTTP %s — stop pagination", response.status_code)
                break
            if response.status_code == 403:
                self.logger.error("HTTP 403 on search HTML — blocked (try different IP or REALETHIO_SEARCH_URL).")
                response.raise_for_status()
            if not response.ok:
                if len(urls) > 0 and not strict:
                    self.logger.warning(
                        "Search pagination HTTP %s after retries — using %s URLs collected so far (set REALETHIO_STRICT_DISCOVERY=true to fail instead).",
                        response.status_code,
                        len(urls),
                    )
                    break
                response.raise_for_status()

            batch = self._extract_property_urls_from_html(response.text)
            added = 0
            for u in batch:
                if u not in seen:
                    seen.add(u)
                    urls.append(u)
                    added += 1

            self.logger.info("discovery page=%s +%s listings (total=%s)", page, added, len(urls))

            if page == 1 and not urls and not batch:
                site_label = "Just Property Addis Ababa" if self._site_key == "justproperty" else "Addis Ababa search"
                raise RuntimeError(
                    f"No property links on {site_label} page. Site layout may have changed or HTML was blocked."
                )

            if page > 1 and added == 0:
                self.logger.info("no new listings on page %s — end of results", page)
                break

            if self.limit and len(urls) >= self.limit:
                return urls[: self.limit]
            if self.test_mode and len(urls) >= 3:
                return urls[:3]

            page += 1
            time.sleep(extra_sleep + random.uniform(SCRAPER_SLEEP_MIN, SCRAPER_SLEEP_MAX))

        return urls

    def _discover_listing_urls(self) -> List[str]:
        """
        Phase 1: URL-Inventar ohne LLM.
        REALETHIO_DISCOVERY_MODE: sitemap (Default) | search | both
        (nur realethio.com; ethiopiarealty.com immer per Sitemap)
        """
        if self._site_key == "justproperty" or self._discovery_mode == "search":
            return self._discover_listing_urls_search()
        if self._site_key in ("ethiopiarealty", "addislist") or self._discovery_mode in (
            "ethiopiarealty",
            "houzez",
        ):
            return self._discover_listing_urls_ethiopiarealty()
        mode = (os.getenv("REALETHIO_DISCOVERY_MODE") or "sitemap").strip().lower()
        if mode == "search":
            return self._discover_listing_urls_search()
        if mode == "both":
            return self._merge_discovered_urls(
                self._discover_listing_urls_sitemap(),
                self._discover_listing_urls_search(),
            )
        return self._discover_listing_urls_sitemap()

    def discover_listing_urls(self) -> List[str]:
        """Phase 1: Discovery ohne LLM / Crawl4ai (siehe REALETHIO_DISCOVERY_MODE)."""
        return self._discover_listing_urls()

    def _normalize_property(self, extracted: Dict[str, Any], detail_url: str) -> Dict[str, Any]:
        images = limit_images(
            [u.strip() for u in (extracted.get("images") or []) if isinstance(u, str) and u.strip()]
        )
        maps_url = clean_text(extracted.get("google_maps_url"))
        lat = extracted.get("latitude")
        lng = extracted.get("longitude")
        if lat is None or lng is None:
            lat, lng = parse_lat_lng_from_url(maps_url)

        property_id = clean_text(extracted.get("property_id")) or self._fallback_property_id_from_url(detail_url)
        # Just Property: always use JP{digits} from the detail URL so LLM "RL…" / bare
        # ids cannot create duplicate rows for the same listing.
        if self._site_key == "justproperty":
            canonical = self._fallback_property_id_from_url(detail_url)
            if canonical.startswith("JP") and canonical[2:].isdigit():
                property_id = canonical
        # AddisList: LLM often returns bare numbers / "HZ-07". Prefer URL slug as AL-…
        if self._site_key == "addislist":
            property_id = self._fallback_property_id_from_url(detail_url)
        price_num = parse_number(str(extracted.get("price") or ""))
        currency = clean_text(extracted.get("currency")) or ("ZAR" if self._site_key == "justproperty" else "ETB")
        price_usd = extracted.get("price_usd")
        price_etb = extracted.get("price_etb")
        source_price_zar = extracted.get("source_price_zar")

        fact_data = {
            "property_status": clean_text(extracted.get("property_status")),
            "property_type": clean_text(extracted.get("property_type")),
            "location_area": clean_text(extracted.get("location_area")),
            "location_district": clean_text(extracted.get("location_district")),
            "bedrooms": extracted.get("bedrooms"),
            "bathrooms": extracted.get("bathrooms"),
            "property_size_m2": extracted.get("property_size_m2"),
            "land_area_m2": extracted.get("land_area_m2"),
            "furnished": extracted.get("furnished"),
            "features": extracted.get("features") or [],
        }
        if self._site_key == "justproperty" and not clean_text(extracted.get("property_status")):
            fact_data["property_status"] = "For Rent"
        if not clean_text(fact_data.get("property_status")):
            # Houzez pages sometimes omit status in structured fields; title/URL still say For Sale/Rent.
            blob = " ".join(
                [
                    clean_text(extracted.get("title")) or "",
                    clean_text(extracted.get("property_status")) or "",
                    detail_url or "",
                ]
            ).lower()
            if re.search(r"\bfor\s*rent\b|\bto[\s-]?let\b|\bfor\s*lease\b|/to-let/", blob) and not re.search(
                r"\bfor\s*sale\b", blob
            ):
                fact_data["property_status"] = "For Rent"
            elif re.search(r"\bfor\s*sale\b|/for-sale/", blob) and not re.search(
                r"\bfor\s*rent\b|\bto[\s-]?let\b", blob
            ):
                fact_data["property_status"] = "For Sale"

        raw_original = clean_original_description(extracted.get("description"))
        description_summary = summarize_description(fact_data, raw_original)

        if self._site_key == "justproperty" and source_price_zar is None and price_num:
            if str(currency or "ZAR").upper() in ("ZAR", "R", "RAND"):
                source_price_zar = price_num

        row = {
            "property_id": property_id,
            "source_website": self.source_website,
            "source_name": self.source_name,
            "detail_url": detail_url,
            "title": clean_text(extracted.get("title")) or self._title_from_url(detail_url) or "Property in Addis Ababa",
            "price": price_etb if price_etb is not None else price_num,
            "price_etb": price_etb,
            "price_usd": price_usd,
            "source_price_zar": source_price_zar,
            "fx_rate_zar_usd": extracted.get("fx_rate_zar_usd"),
            "fx_rate_etb_usd": extracted.get("fx_rate_etb_usd"),
            "fx_rate_date": extracted.get("fx_rate_date"),
            "currency": "ETB" if price_etb is not None else (currency or "ETB"),
            "property_size_m2": extracted.get("property_size_m2"),
            "land_area_m2": extracted.get("land_area_m2"),
            "bedrooms": extracted.get("bedrooms"),
            "bathrooms": extracted.get("bathrooms"),
            "garage": extracted.get("garage"),
            "property_type": clean_text(extracted.get("property_type")) or fact_data.get("property_type"),
            "property_status": clean_text(extracted.get("property_status")) or fact_data.get("property_status"),
            "floor": extracted.get("floor"),
            "furnished": bool(extracted.get("furnished")) if extracted.get("furnished") is not None else False,
            "features": [clean_text(f) for f in (extracted.get("features") or []) if clean_text(f)],
            "images": images,
            "google_maps_url": maps_url,
            "latitude": lat,
            "longitude": lng,
            "location_city": clean_text(extracted.get("location_city")) or "Addis Ababa",
            "location_area": clean_text(extracted.get("location_area")),
            "location_district": clean_text(extracted.get("location_district")),
            "description": raw_original or description_summary,
            "description_original": raw_original,
            "description_summary": description_summary,
            "source_listing_updated": clean_text(extracted.get("source_listing_updated")),
            "is_scraped": True,
            "created_at": datetime.utcnow().isoformat(),
        }
        row = apply_listing_fact_cleanup(row)
        if self._site_key == "justproperty":
            try:
                parts = [x for x in urlparse(detail_url).path.strip("/").split("/") if x]
                if len(parts) >= 7 and parts[0] == "results" and parts[2] == "to-let":
                    row["location_area"] = parts[4].replace("-", " ").title()
                    row["location_district"] = parts[3].replace("-", " ").title()
                    row["location_city"] = "Addis Ababa"
            except Exception:
                pass
        if self._verified_crawl:
            row["verification_status"] = "verified"
            row["verified_at"] = datetime.utcnow().isoformat()
            row["publisher_type"] = row.get("publisher_type") or "broker"
        return apply_canonical_area(sanitize_maps_fields(row))

    @staticmethod
    def _extract_meta_value(soup: BeautifulSoup, label: str) -> Optional[str]:
        label_low = label.lower()
        for row in soup.select("li, .property-meta > div, tr"):
            text = clean_text(row.get_text(" ", strip=True) or "")
            if label_low not in text.lower():
                continue
            if ":" in text:
                parts = text.split(":")
                if len(parts) > 1:
                    return clean_text(parts[-1])
            idx = text.lower().find(label_low)
            if idx >= 0:
                rest = text[idx + len(label) :].strip()
                rest = re.sub(r"^[:\s\-–]+", "", rest)
                if rest:
                    return clean_text(rest)
        return None

    @staticmethod
    def _extract_listing_updated_text(soup: BeautifulSoup, raw_text: str) -> Optional[str]:
        wrap = soup.select_one("#property-detail-wrap")
        if wrap:
            for sel in (".block-title-wrap span", ".block-title-wrap > span"):
                hit = wrap.select_one(sel)
                if hit:
                    t = clean_text(hit.get_text(" ", strip=True))
                    if t and "updated" in t.lower():
                        return t
            for span in wrap.find_all("span"):
                t = clean_text(span.get_text(" ", strip=True))
                if t and "updated on" in t.lower():
                    return t
        for pattern in (
            r"Updated on\s+.+?(?:a\.m\.|p\.m\.|am|pm)\b",
            r"Updated on\s+[A-Za-z]+\s+\d{1,2},\s+\d{4}\s+at\s+\d{1,2}:\d{2}",
        ):
            match = re.search(pattern, raw_text, re.IGNORECASE | re.DOTALL)
            if match:
                return clean_text(match.group(0))
        return None

    @staticmethod
    def _extract_floor(soup: BeautifulSoup, raw_text: str) -> Optional[int]:
        raw = RealEthioScraper._extract_meta_value(soup, "Floor")
        if raw:
            num = parse_number(raw)
            if num is not None:
                return int(num)
        m = re.search(r"floor[:\s]+(\d+)", raw_text, re.IGNORECASE)
        if m:
            return int(m.group(1))
        return None

    @staticmethod
    def _extract_justproperty_areas(raw_text: str) -> tuple[Optional[float], Optional[float]]:
        """Parse JP 'Floor size' / 'Land size' labels so plot is not copied into living m²."""
        text = raw_text or ""
        floor = None
        land = None
        m_floor = re.search(
            r"floor\s*size\s*[:=]?\s*([\d.,]+)\s*(?:m²|m2|sqm)?",
            text,
            re.I,
        )
        m_land = re.search(
            r"(?:land|erf)\s*size\s*[:=]?\s*([\d.,]+)\s*(?:m²|m2|sqm)?",
            text,
            re.I,
        )
        if m_floor:
            floor = parse_number(m_floor.group(1))
        if m_land:
            land = parse_number(m_land.group(1))
        return floor, land

    @staticmethod
    def _extract_maps_url(soup: BeautifulSoup) -> Optional[str]:
        iframe = soup.select_one("iframe[src*='google.com/maps']")
        if iframe and iframe.get("src"):
            return iframe.get("src")
        link = soup.select_one("a[href*='google.com/maps'], a[href*='maps.google.'], a[href*='goo.gl/maps']")
        return link.get("href") if link else None

    @staticmethod
    def _extract_lat_lng(soup: BeautifulSoup, maps_url: Optional[str], raw_text: str) -> tuple[Optional[float], Optional[float]]:
        lat, lng = parse_lat_lng_from_url(maps_url)
        if lat is not None and lng is not None:
            return lat, lng

        def to_float(value: Any) -> Optional[float]:
            try:
                if value is None:
                    return None
                return float(str(value).strip())
            except Exception:
                return None

        lat_input = soup.select_one(
            "input[name='houzez_geolocation_lat'], input#houzez_geolocation_lat, input[name='lat'], input[name='latitude']"
        )
        lng_input = soup.select_one(
            "input[name='houzez_geolocation_long'], input#houzez_geolocation_long, input[name='lng'], input[name='longitude']"
        )
        lat_val = to_float(lat_input.get("value")) if lat_input else None
        lng_val = to_float(lng_input.get("value")) if lng_input else None
        if lat_val is not None and lng_val is not None:
            return lat_val, lng_val

        patterns = [
            r"houzez_geolocation_lat[^0-9-]*(-?\d{1,2}\.\d+).*?houzez_geolocation_(?:long|lng)[^0-9-]*(-?\d{1,3}\.\d+)",
            r"L\.marker\(\s*\[\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*\]",
            r"setView\(\s*\[\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*\]",
            r"center\s*:\s*\[\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*\]",
        ]
        for pattern in patterns:
            m = re.search(pattern, raw_text, re.IGNORECASE | re.DOTALL)
            if m:
                a = to_float(m.group(1))
                b = to_float(m.group(2))
                if a is not None and b is not None:
                    return a, b

        return None, None

    @staticmethod
    def _normalize_image_key(url: str) -> str:
        # Just Property CDN: one 32-char hex id per photo (ignore size variants).
        m = re.search(r"([a-f0-9]{32})", url or "", re.I)
        if m:
            return m.group(1).lower()
        return re.sub(r"-\d+x\d+(?=\.[a-zA-Z]{3,4}($|\?))", "", url or "")

    def _extract_gallery_images(self, soup: BeautifulSoup, page_html: Optional[str] = None) -> List[str]:
        urls: List[str] = []
        seen = set()
        allow_any_host = self._site_key == "justproperty"
        is_houzez = self._site_key in ("realethio", "ethiopiarealty")
        best_by_key: dict = {}

        def width_of(url: str) -> int:
            m = re.search(r"_t_w_(\d+)", url or "", re.I)
            if m:
                return int(m.group(1))
            wp = re.search(r"-(\d+)x(\d+)(?=\.[a-zA-Z]{3,4}($|\?))", url or "", re.I)
            if wp:
                return int(wp.group(1))
            # Prefer uncropped WordPress originals over sized variants of same key.
            if is_houzez and not re.search(r"-\d+x\d+(?=\.[a-zA-Z]{3,4}($|\?))", url or ""):
                return 10000
            return 0

        def add(src: Optional[str]):
            if not src:
                return
            full = urljoin(self._origin, src.strip().replace("\\u002F", "/").replace("\\/", "/"))
            low = full.lower()
            host_ok = (
                "/wp-content/" in low
                or "cloudfront.net" in low
                or "/media/uploads/" in low
                or "just.property" in low
                or allow_any_host
            )
            if not host_ok:
                return
            if not re.search(r"\.(jpe?g|png|webp|avif)(\?|$)", full, re.IGNORECASE):
                return
            # Drop logos, agent headshots, app badges, map tiles, tiny WP crops.
            if re.search(
                r"logo|avatar|icon|favicon|sprite|placeholder|/maps/|/img/map/|pin-single|"
                r"/wp-content/themes/|portfolio|masre-portfolio|/leul\.jpg|"
                r"IMG_20220825_184149_891|"
                r"agent[-_]?image|google-play|app-store|play-store|dashboard|lightbox-logo|badge",
                full,
                re.IGNORECASE,
            ):
                return
            wp = re.search(r"-(\d+)x(\d+)(?=\.[a-zA-Z]{3,4}($|\?))", low)
            if wp and (int(wp.group(1)) <= 220 or int(wp.group(2)) <= 220):
                return
            # Skip related-listing thumbs / tiny agent crops when width/height attrs are tiny.
            # (URL alone may be a full-size agent photo like leul.jpg.)
            w = width_of(full)
            if w and w < 320 and not is_houzez:
                return
            key = self._normalize_image_key(full)
            prev = best_by_key.get(key)
            if not prev or width_of(full) > width_of(prev):
                best_by_key[key] = full

        # Never scrape agent / header / footer / related-rail chrome into the gallery.
        work = BeautifulSoup(str(soup), "html.parser") if is_houzez else soup
        if is_houzez:
            for sel in (
                ".agent-details",
                ".agent-image",
                ".agent-information",
                ".property-form",
                ".property-form-wrap",
                ".mobile-property-contact",
                ".listing-thumb",
                ".listing-image-wrap",
                ".item-listing-wrap",
                ".item-wrap",
                ".property-item",
                ".property-grid-item",
                ".similar-listings",
                ".related-property",
                ".related-listings",
                "#similar-listings",
                "#properties-carousel-view",
                ".listing-view",
                "header",
                "footer",
                ".modal",
                ".elementor-image",
            ):
                for el in work.select(sel):
                    el.decompose()

        # Prefer explicit gallery anchors (usually original-sized images).
        gallery_anchor_sel = (
            ".top-gallery-section a[href], .lightbox-gallery a[href], .houzez-gallery a[href], "
            ".property-gallery a[href], .gallery a[href], .listing-gallery a[href], "
            ".swiper-slide a[href]"
        )
        for a in work.select(gallery_anchor_sel):
            add(a.get("href"))

        # Gallery imgs only — never bare page-wide `img` or vague [class*=gallery]
        # (related rails / agent chrome still leak through broad selectors).
        if is_houzez:
            img_sel = (
                ".top-gallery-section img, .lightbox-gallery img, .lightbox-slider img, "
                "img.houzez-gallery-img, .property-gallery img, .listing-gallery img, "
                ".swiper-slide img"
            )
        else:
            img_sel = (
                ".property-gallery img, .gallery img, .listing-gallery img, .swiper-slide img, "
                "[class*='gallery'] img, [class*='carousel'] img, picture source, img"
            )
        for img in work.select(img_sel):
            # Skip tiny agent portrait attrs (width/height 50–70 on Houzez agent box).
            try:
                iw = int(str(img.get("width") or "0").strip() or "0")
                ih = int(str(img.get("height") or "0").strip() or "0")
                if (iw and iw <= 120) or (ih and ih <= 120):
                    continue
            except ValueError:
                pass
            for key in ("data-large_image", "data-original", "data-src", "data-lazy-src", "src", "data-srcset"):
                val = img.get(key) if hasattr(img, "get") else None
                if key == "data-srcset" and val:
                    for item in str(val).split(","):
                        add(item.strip().split(" ")[0])
                else:
                    add(val)
            srcset = img.get("srcset") if hasattr(img, "get") else None
            if srcset:
                for item in srcset.split(","):
                    piece = item.strip().split(" ")[0]
                    add(piece)

        # JP embeds many CDN URLs in page JSON; scrape them by hash so we get
        # the full gallery even when the DOM only exposes og:image / one slide.
        if self._site_key == "justproperty":
            raw = page_html if isinstance(page_html, str) else str(soup)
            cdn_re = re.compile(
                r"https?://[a-z0-9.-]*cloudfront\.net/media/uploads/[^\"'\\\s<>]+?\.(?:jpe?g|png|webp|avif)",
                re.I,
            )
            for m in cdn_re.finditer(raw):
                add(m.group(0).replace("\\u002F", "/").replace("\\/", "/"))

        # Open Graph / Twitter cards as last resort (often one hero image).
        for meta_sel in (
            "meta[property='og:image']",
            "meta[property='og:image:url']",
            "meta[name='twitter:image']",
        ):
            el = soup.select_one(meta_sel)
            if el:
                add(el.get("content"))

        ranked = sorted(best_by_key.values(), key=lambda u: width_of(u), reverse=True)
        return ranked[:60]

    @staticmethod
    def _extract_description_from_soup(soup: BeautifulSoup) -> Optional[str]:
        selectors = (
            ".property-description",
            ".entry-content",
            ".description",
            "[class*='property-description']",
            "[class*='listing-description']",
            "article .content",
        )
        best = ""
        for sel in selectors:
            el = soup.select_one(sel)
            if not el:
                continue
            text = clean_text(el.get_text(" ", strip=True) or "")
            if len(text) > len(best):
                best = text
        return best or None

    @staticmethod
    def _looks_like_not_found(raw_text: str) -> bool:
        t = (raw_text or "").strip().lower()
        if not t:
            return False
        needles = (
            "page not found",
            "oh oh! page not found",
            "we're sorry the page you are looking for doesn't exist",
            "we are sorry the page you are looking for doesn't exist",
            "404",
        )
        return any(n in t for n in needles)

    @staticmethod
    def _looks_like_bot_challenge(html_or_text: str) -> bool:
        """True when the page is a Cloudflare (or similar) interstitial, not a listing."""
        t = (html_or_text or "").lower()
        if not t:
            return False
        needles = (
            "just a moment",
            "cf-browser-verification",
            "cdn-cgi/challenge-platform",
            "challenge-platform",
            "checking your browser before accessing",
            "attention required! | cloudflare",
            "enable javascript and cookies to continue",
            "blocked by anti-bot protection",
        )
        return any(n in t for n in needles)

    def _preflight_sites(self) -> bool:
        """HTTP preflight before LLM — on for CF-heavy Houzez sites (override via SCRAPER_PREFLIGHT_SITES)."""
        raw = (os.getenv("SCRAPER_PREFLIGHT_SITES") or "addislist,realethio,ethiopiarealty").strip().lower()
        if raw in ("0", "off", "false", "none"):
            return False
        if raw in ("1", "on", "true", "all", "*"):
            return True
        return self._site_key in {s.strip() for s in raw.split(",") if s.strip()}

    def _preflight_detail_reachable(self, url: str) -> None:
        """Cheap HTTP check before LLM. Skip challenges so we do not burn OpenAI credits.

        With SCRAPER_HTTP_PROXY, do not hard-fail on Cloudflare here: cloudscraper often
        still sees a JS challenge while Playwright + residential proxy can pass. Browser
        preflight (_browser_preflight_ok) still blocks LLM if the page stays challenged.
        """
        if not self._preflight_sites():
            return
        try:
            session = self._get_http_session()
            response = session.get(url, timeout=45, headers={"Referer": self._origin_slash})
            body = response.text or ""
            if response.status_code == 403 or self._looks_like_bot_challenge(body):
                if self._http_proxy_url():
                    self.logger.info(
                        "%s HTTP preflight saw Cloudflare — trying browser+proxy anyway: %s",
                        self._site_key,
                        url,
                    )
                    return
                raise ListingExtractionError(
                    url=url,
                    error_type="blocked",
                    message="Cloudflare JS challenge (skipped LLM)",
                )
        except ListingExtractionError:
            raise
        except Exception as exc:
            self.logger.debug("%s preflight failed for %s: %s", self._site_key, url, exc)

    def _cf_wait_ms(self) -> int:
        try:
            return max(5000, int(os.getenv("SCRAPER_CF_WAIT_MS", "45000") or "45000"))
        except ValueError:
            return 45000

    def _apply_cf_unlock_run_kw(self, run_kw: Dict[str, Any]) -> None:
        """Wait out Managed Challenge; keep same browser session_id for cookie reuse."""
        if not self._cf_unlock_enabled():
            return
        run_kw["wait_for"] = WAIT_FOR_CF_CLEAR
        run_kw["wait_for_timeout"] = self._cf_wait_ms()
        run_kw["delay_before_return_html"] = float(os.getenv("SCRAPER_CF_DELAY_SEC", "3") or "3")
        run_kw["simulate_user"] = True
        run_kw["magic"] = True
        run_kw["session_id"] = self._cf_session_id
        if self._http_proxy_url() and self._proxy_sticky_enabled():
            run_kw["proxy_session_id"] = self._proxy_session_id()

    async def _sync_cf_cookies_from_crawler(self, crawler: AsyncWebCrawler) -> None:
        """After a successful clear, reuse cf_clearance on the HTTP session (same sticky IP)."""
        try:
            strategy = getattr(crawler, "crawler_strategy", None)
            export = getattr(strategy, "export_storage_state", None) if strategy else None
            if not callable(export):
                return
            state = await export()
            cookies = (state or {}).get("cookies") or []
            if not cookies:
                return
            useful = [
                c
                for c in cookies
                if isinstance(c, dict) and c.get("name") in ("cf_clearance", "__cf_bm", "cf_bm")
            ]
            if not useful:
                return
            self._cf_browser_cookies = [
                {
                    "name": c["name"],
                    "value": c.get("value") or "",
                    "domain": c.get("domain") or self._bare_host,
                    "path": c.get("path") or "/",
                    "url": self._origin_slash,
                }
                for c in useful
            ]
            session = self._get_http_session()
            for c in useful:
                try:
                    session.cookies.set(
                        c["name"],
                        c.get("value") or "",
                        domain=(c.get("domain") or self._bare_host).lstrip("."),
                        path=c.get("path") or "/",
                    )
                except Exception:
                    pass
            self.logger.info(
                "%s CF cookies synced to HTTP session (%s)",
                self._site_key,
                ", ".join(c["name"] for c in useful),
            )
        except Exception as exc:
            self.logger.debug("%s CF cookie sync skipped: %s", self._site_key, exc)

    async def _browser_preflight_ok(self, crawler: AsyncWebCrawler, url: str) -> str:
        """Fetch HTML/markdown without LLM. Raises ListingExtractionError on Cloudflare/404."""
        fetch_kw: Dict[str, Any] = dict(
            cache_mode=CacheMode.BYPASS,
            word_count_threshold=1,
        )
        if self._site_key == "justproperty":
            fetch_kw["js_code_before_wait"] = SWITCH_CURRENCY_TO_USD_JS
            fetch_kw["wait_for"] = WAIT_FOR_USD_SELECTED
            fetch_kw["wait_for_timeout"] = 15000
            fetch_kw["delay_before_return_html"] = 1.2
        else:
            self._apply_cf_unlock_run_kw(fetch_kw)
        if self._detail_css_selector:
            fetch_kw["css_selector"] = self._detail_css_selector
        try:
            fetch_config = CrawlerRunConfig(**fetch_kw)
        except TypeError:
            for drop in ("css_selector", "simulate_user", "magic", "proxy_session_id", "session_id"):
                fetch_kw.pop(drop, None)
            try:
                fetch_config = CrawlerRunConfig(**fetch_kw)
            except TypeError:
                fetch_kw.pop("wait_for", None)
                fetch_kw.pop("wait_for_timeout", None)
                fetch_config = CrawlerRunConfig(**fetch_kw)

        result = await crawler.arun(url=url, config=fetch_config)
        page_html = (
            (getattr(result, "html", None) if result else None)
            or (getattr(result, "cleaned_html", None) if result else None)
            or (getattr(result, "fit_html", None) if result else None)
            or ""
        )
        markdown = (getattr(result, "markdown", None) if result else None) or ""
        if hasattr(markdown, "raw_markdown"):
            markdown = markdown.raw_markdown or ""
        blob = f"{page_html}\n{markdown}"
        if self._looks_like_bot_challenge(blob):
            raise ListingExtractionError(
                url=url,
                error_type="blocked",
                message="Cloudflare JS challenge (skipped LLM)",
            )
        text_sample = ""
        if isinstance(page_html, str) and page_html.strip():
            text_sample = BeautifulSoup(page_html, "html.parser").get_text(" ", strip=True)
        elif isinstance(markdown, str):
            text_sample = markdown
        if self._looks_like_not_found(text_sample):
            raise ListingExtractionError(
                url=url,
                error_type="not_found",
                message="detail page looks like 404/not-found template",
            )
        if self._cf_unlock_enabled():
            await self._sync_cf_cookies_from_crawler(crawler)
        return page_html if isinstance(page_html, str) else ""

    async def _extract_listing(self, crawler: AsyncWebCrawler, url: str) -> Optional[Dict[str, Any]]:
        async with self._sem:
            if self._cf_aborted:
                raise ListingExtractionError(
                    url=url,
                    error_type="blocked",
                    message=f"Cloudflare abort after {self._cf_abort_after} consecutive blocks",
                )
            if self._detail_sleep_sec > 0:
                await asyncio.sleep(self._detail_sleep_sec + random.uniform(0, 0.8))

            self._preflight_detail_reachable(url)

            loc_hint = (
                "Ethiopia property listing"
                if self._site_key == "ethiopiarealty"
                else (
                    "Addis Ababa rental listing with price in US Dollars (USD)"
                    if self._site_key == "justproperty"
                    else "Addis Ababa property listing"
                )
            )
            price_hint = (
                " Price is displayed in USD ($); return numeric price and currency USD."
                if self._site_key == "justproperty"
                else ""
            )
            strategy = LLMExtractionStrategy(
                llm_config=LLMConfig(provider=self._llm_provider, api_token=self._llm_token),
                schema=self._schema,
                extraction_type="schema",
                input_format="markdown",
                instruction=(
                    f"Extract one {loc_hint}. Return exactly one JSON object matching the schema. "
                    f"{price_hint}"
                    "Capture up to six gallery image URLs (living room, bedroom, bathroom, kitchen, facade, garden). "
                    "For description: copy the COMPLETE original listing description text verbatim from the page "
                    "(full marketing/body copy, unabridged). Do not summarize in this field. "
                    "Keep numeric fields numeric where possible."
                ),
            )
            run_kw: Dict[str, Any] = dict(
                extraction_strategy=strategy,
                cache_mode=CacheMode.BYPASS,
                word_count_threshold=1,
            )
            if self._site_key == "justproperty":
                run_kw["js_code_before_wait"] = SWITCH_CURRENCY_TO_USD_JS
                run_kw["wait_for"] = WAIT_FOR_USD_SELECTED
                run_kw["wait_for_timeout"] = 15000
                run_kw["delay_before_return_html"] = 1.2
            else:
                self._apply_cf_unlock_run_kw(run_kw)
            if self._detail_css_selector:
                run_kw["css_selector"] = self._detail_css_selector
            try:
                config = CrawlerRunConfig(**run_kw)
            except TypeError:
                for drop in ("css_selector", "simulate_user", "magic", "proxy_session_id", "session_id"):
                    run_kw.pop(drop, None)
                config = CrawlerRunConfig(**run_kw)

            last_exc: Optional[Exception] = None
            for attempt in range(self._detail_max_retries + 1):
                try:
                    # Browser fetch first (no LLM). Stops paying OpenAI for challenge pages.
                    page_html_pre = await self._browser_preflight_ok(crawler, url)

                    result = await crawler.arun(url=url, config=config)
                    if not result or not getattr(result, "extracted_content", None):
                        self.logger.warning("No extracted content for %s", url)
                        return None

                    raw = result.extracted_content
                    try:
                        parsed = json.loads(raw)
                    except json.JSONDecodeError:
                        self.logger.warning("Invalid JSON for %s", url)
                        return None

                    obj = parsed[0] if isinstance(parsed, list) and parsed else parsed
                    if not isinstance(obj, dict):
                        self.logger.warning("Unexpected schema output for %s", url)
                        return None

                    page_html = (
                        getattr(result, "html", None)
                        or getattr(result, "cleaned_html", None)
                        or getattr(result, "fit_html", None)
                        or page_html_pre
                    )
                    if isinstance(page_html, str) and page_html.strip():
                        soup = BeautifulSoup(page_html, "html.parser")
                        raw_text = soup.get_text(" ", strip=True)
                        if self._looks_like_bot_challenge(page_html) or self._looks_like_bot_challenge(raw_text):
                            raise ListingExtractionError(
                                url=url,
                                error_type="blocked",
                                message="Cloudflare JS challenge",
                            )
                        if self._looks_like_not_found(raw_text):
                            raise ListingExtractionError(
                                url=url,
                                error_type="not_found",
                                message="detail page looks like 404/not-found template",
                            )

                        # Keep only listing gallery images to avoid extra site images.
                        gallery_images = self._extract_gallery_images(soup, page_html)
                        if gallery_images:
                            obj["images"] = gallery_images

                        if not clean_text(obj.get("source_listing_updated")):
                            obj["source_listing_updated"] = self._extract_listing_updated_text(soup, raw_text)

                        if obj.get("floor") is None:
                            obj["floor"] = self._extract_floor(soup, raw_text)

                        if not clean_text(obj.get("google_maps_url")):
                            obj["google_maps_url"] = self._extract_maps_url(soup)

                        html_desc = self._extract_description_from_soup(soup)
                        llm_desc = clean_text(obj.get("description"))
                        if html_desc and (not llm_desc or len(html_desc) >= len(llm_desc)):
                            obj["description"] = html_desc
                        elif llm_desc:
                            obj["description"] = llm_desc

                        maps_url = clean_text(obj.get("google_maps_url"))
                        lat, lng = self._extract_lat_lng(soup, maps_url, raw_text)
                        if lat is not None and lng is not None:
                            obj["latitude"] = lat
                            obj["longitude"] = lng

                        if self._site_key == "justproperty":
                            zar_amount, base_ccy = extract_justproperty_base_price(soup)
                            display_usd = extract_usd_from_display_price(soup)
                            if zar_amount is not None:
                                obj["source_price_zar"] = zar_amount
                                apply_site_converted_prices(
                                    obj,
                                    zar_amount,
                                    display_usd=display_usd,
                                )
                            floor_m2, land_m2 = self._extract_justproperty_areas(raw_text)
                            if floor_m2 is not None:
                                obj["property_size_m2"] = floor_m2
                            if land_m2 is not None:
                                obj["land_area_m2"] = land_m2
                        elif not parse_number(str(obj.get("price") or "")):
                            html_price = extract_houzez_asking_price(page_html)
                            if html_price:
                                obj["price"] = html_price
                                obj["currency"] = "ETB"

                    return self._normalize_property(obj, url)
                except ListingExtractionError:
                    raise
                except Exception as exc:
                    if self._looks_like_bot_challenge(str(exc)):
                        raise ListingExtractionError(
                            url=url,
                            error_type="blocked",
                            message="Cloudflare JS challenge",
                        ) from exc
                    last_exc = exc
                    if attempt < self._detail_max_retries:
                        wait = min(45.0, self._detail_retry_base_sec * (2 ** attempt)) + random.uniform(1, 4)
                        self.logger.warning(
                            "detail extraction retry %s/%s in %.1fs for %s (%s)",
                            attempt + 1,
                            self._detail_max_retries,
                            wait,
                            url,
                            exc,
                        )
                        await asyncio.sleep(wait)
                    else:
                        self.logger.warning("listing extraction failed after retries for %s: %s", url, last_exc)
                        raise ListingExtractionError(url=url, error_type="extract_failed", message=str(last_exc))
            raise ListingExtractionError(url=url, error_type="extract_failed", message=str(last_exc or "unknown"))

    async def scrape_async(self) -> List[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []

        def _collect(row: Dict[str, Any], _idx: int, _total: int):
            items.append(row)

        urls = self._discover_listing_urls()
        await self.scrape_stream_async_for_urls(urls, on_property=_collect)
        return items

    @staticmethod
    def _is_browser_crash_error(exc: Exception) -> bool:
        msg = str(exc or "").lower()
        needles = (
            "browsertype.launch",
            "target page, context or browser has been closed",
            "browser has been closed",
            "sigsegv",
            "received signal 11",
        )
        return any(n in msg for n in needles)

    async def scrape_stream_async_for_urls(
        self,
        urls: List[str],
        on_property: Optional[Callable[[Dict[str, Any], int, int], None]] = None,
        on_failure: Optional[Callable[[str, str, str], None]] = None,
    ) -> Dict[str, int]:
        """Phase 3: LLM detail extraction only for the given URL list."""
        if not self._llm_token:
            raise RuntimeError("OPENAI_API_KEY or LLM_API_TOKEN is required for crawl4ai LLM extraction.")

        if not urls:
            return {"discovered": 0, "extracted": 0}

        self.logger.info("Detail scrape for %s URLs", len(urls))
        if self._cf_unlock_enabled():
            self.logger.info(
                "%s CF unlock on (wait_ms=%s, sticky_proxy=%s, stealth)",
                self._site_key,
                self._cf_wait_ms(),
                self._proxy_sticky_enabled() and bool(self._http_proxy_url()),
            )
        self._cf_consecutive = 0
        self._cf_aborted = False
        extracted = 0
        batch_size = max(1, self._batch_size)
        total = len(urls)

        async def _run_batches(crawler: Optional[AsyncWebCrawler]) -> int:
            nonlocal extracted
            done = 0
            for start in range(0, total, batch_size):
                if self._cf_aborted:
                    skipped = total - start
                    self.logger.error(
                        "Cloudflare circuit breaker: skipping remaining %s/%s detail URLs "
                        "(set SCRAPER_HTTP_PROXY or raise SCRAPER_CF_ABORT_AFTER)",
                        skipped,
                        total,
                    )
                    break
                chunk = urls[start : start + batch_size]
                self.logger.info(
                    "extract batch %s-%s/%s (size=%s)",
                    start + 1,
                    min(start + len(chunk), total),
                    total,
                    len(chunk),
                )
                rows: List[Any] = []
                for attempt in range(self._browser_restart_retries + 1):
                    try:
                        if crawler is not None:
                            rows = await asyncio.gather(
                                *[self._extract_listing(crawler, url) for url in chunk],
                                return_exceptions=True,
                            )
                        else:
                            browser_config = self._browser_config()
                            async with AsyncWebCrawler(config=browser_config) as one_shot:
                                rows = await asyncio.gather(
                                    *[self._extract_listing(one_shot, url) for url in chunk],
                                    return_exceptions=True,
                                )
                        break
                    except Exception as exc:
                        crash = self._is_browser_crash_error(exc)
                        if crash and attempt < self._browser_restart_retries:
                            wait = min(20.0, (2 ** attempt) + random.uniform(0.5, 2.0))
                            self.logger.warning(
                                "browser crash on batch %s-%s/%s, restarting crawler in %.1fs (%s/%s): %s",
                                start + 1,
                                min(start + len(chunk), total),
                                total,
                                wait,
                                attempt + 1,
                                self._browser_restart_retries,
                                exc,
                            )
                            await asyncio.sleep(wait)
                            gc.collect()
                            if crawler is not None:
                                raise
                            continue
                        self.logger.exception(
                            "batch %s-%s/%s failed and will be skipped: %s",
                            start + 1,
                            min(start + len(chunk), total),
                            total,
                            exc,
                        )
                        rows = []
                        break
                for row in rows:
                    if isinstance(row, ListingExtractionError):
                        self.logger.warning("listing extraction error: %s", row)
                        if row.error_type == "blocked":
                            self._cf_consecutive += 1
                            if self._cf_abort_after > 0 and self._cf_consecutive >= self._cf_abort_after:
                                self._cf_aborted = True
                                self.logger.error(
                                    "Cloudflare circuit breaker tripped after %s consecutive blocks",
                                    self._cf_consecutive,
                                )
                        else:
                            self._cf_consecutive = 0
                        if on_failure:
                            on_failure(row.url, row.error_type, row.message)
                        continue
                    if isinstance(row, Exception):
                        self.logger.warning("listing extraction error: %s", row)
                        self._cf_consecutive = 0
                        if on_failure:
                            on_failure("", "extract_failed", str(row))
                        continue
                    if row:
                        self._cf_consecutive = 0
                        extracted += 1
                        if on_property:
                            on_property(row, extracted, total)
                done += len(chunk)
                if self._batch_cooldown_sec > 0 and start + batch_size < total and not self._cf_aborted:
                    await asyncio.sleep(self._batch_cooldown_sec)
                gc.collect()
            return done

        # One long-lived browser for CF sites so clearance cookies stick across batches.
        if self._cf_unlock_enabled():
            for attempt in range(self._browser_restart_retries + 1):
                try:
                    browser_config = self._browser_config()
                    async with AsyncWebCrawler(config=browser_config) as crawler:
                        await _run_batches(crawler)
                    break
                except Exception as exc:
                    if self._is_browser_crash_error(exc) and attempt < self._browser_restart_retries:
                        wait = min(20.0, (2 ** attempt) + random.uniform(0.5, 2.0))
                        self.logger.warning(
                            "CF unlock browser crashed — full restart in %.1fs (%s/%s): %s",
                            wait,
                            attempt + 1,
                            self._browser_restart_retries,
                            exc,
                        )
                        await asyncio.sleep(wait)
                        gc.collect()
                        continue
                    raise
        else:
            await _run_batches(None)

        self.logger.info("Extracted %s/%s listings", extracted, len(urls))
        return {"discovered": total, "extracted": extracted}

    async def scrape_stream_async(
        self,
        on_property: Optional[Callable[[Dict[str, Any], int, int], None]] = None,
    ) -> Dict[str, int]:
        """Discover all listing URLs, then run LLM extraction on every URL (no DB skip)."""
        urls = self._discover_listing_urls()
        self.logger.info("Discovered %s detail URLs (full scrape, no freshness skip)", len(urls))
        return await self.scrape_stream_async_for_urls(urls, on_property=on_property)

    def scrape_stream_for_urls(
        self,
        urls: List[str],
        on_property: Optional[Callable[[Dict[str, Any], int, int], None]] = None,
        on_failure: Optional[Callable[[str, str, str], None]] = None,
    ) -> Dict[str, int]:
        return asyncio.run(self.scrape_stream_async_for_urls(urls, on_property=on_property, on_failure=on_failure))

    def scrape_stream(self, on_property: Optional[Callable[[Dict[str, Any], int, int], None]] = None) -> Dict[str, int]:
        return asyncio.run(self.scrape_stream_async(on_property=on_property))
    
    def _browser_proxy_enabled(self) -> bool:
        """Residential browser proxy only for CF-heavy sites (saves Decodo GB).

        Override: SCRAPER_BROWSER_PROXY_SITES=ethiopiarealty,addislist,realethio
        or SCRAPER_BROWSER_PROXY_SITES=all
        """
        if not self._http_proxy_url():
            return False
        raw = (os.getenv("SCRAPER_BROWSER_PROXY_SITES") or "ethiopiarealty,addislist,realethio").strip().lower()
        if raw in ("1", "on", "true", "all", "*"):
            return True
        if raw in ("0", "off", "false", "none"):
            return False
        return self._site_key in {s.strip() for s in raw.split(",") if s.strip()}

    def _browser_config(self) -> BrowserConfig:
        """Tuned for low RAM / shared containers (e.g. Render) — override via env."""
        # Block images/fonts in Chromium without text_mode (text_mode also disables JS,
        # which breaks Cloudflare challenges). Gallery URLs still come from HTML attrs.
        extra = [
            "--disable-dev-shm-usage",
            "--disable-gpu",
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-extensions",
            "--disable-background-networking",
            "--blink-settings=imagesEnabled=false",
            "--disable-remote-fonts",
            "--disable-images",
        ]
        raw = (os.getenv("SCRAPER_CHROMIUM_EXTRA_ARGS") or "").strip()
        if raw:
            extra.extend(part.strip() for part in raw.split(",") if part.strip())

        cf_unlock = self._cf_unlock_enabled()
        # Never enable text_mode on CF sites: crawl4ai pairs it with --disable-javascript.
        if cf_unlock:
            text_mode = False
            light_mode = False
            # Ad/CSS blockers can interfere with challenge scripts — keep off for unlock.
            avoid_ads = os.getenv("SCRAPER_BROWSER_AVOID_ADS", "false").lower() in ("1", "true", "yes")
            avoid_css = os.getenv("SCRAPER_BROWSER_AVOID_CSS", "false").lower() in ("1", "true", "yes")
            enable_stealth = os.getenv("SCRAPER_BROWSER_STEALTH", "true").lower() in ("1", "true", "yes")
        elif self._site_key == "addislist":
            text_mode = os.getenv("ADDISLIST_BROWSER_TEXT_MODE", "false").lower() in ("1", "true", "yes")
            light_mode = os.getenv("ADDISLIST_BROWSER_LIGHT_MODE", "false").lower() in ("1", "true", "yes")
            avoid_ads = os.getenv("SCRAPER_BROWSER_AVOID_ADS", "true").lower() in ("1", "true", "yes")
            avoid_css = os.getenv("SCRAPER_BROWSER_AVOID_CSS", "true").lower() in ("1", "true", "yes")
            enable_stealth = os.getenv("SCRAPER_BROWSER_STEALTH", "").lower() in ("1", "true", "yes")
        else:
            text_mode = os.getenv("SCRAPER_BROWSER_TEXT_MODE", "").lower() in ("1", "true", "yes")
            light_mode = os.getenv("SCRAPER_BROWSER_LIGHT_MODE", "").lower() in ("1", "true", "yes")
            avoid_ads = os.getenv("SCRAPER_BROWSER_AVOID_ADS", "true").lower() in ("1", "true", "yes")
            avoid_css = os.getenv("SCRAPER_BROWSER_AVOID_CSS", "true").lower() in ("1", "true", "yes")
            enable_stealth = os.getenv("SCRAPER_BROWSER_STEALTH", "").lower() in ("1", "true", "yes")
        sleep_on_close = os.getenv("SCRAPER_BROWSER_SLEEP_ON_CLOSE", "true").lower() in ("1", "true", "yes")
        vw = int(os.getenv("SCRAPER_VIEWPORT_WIDTH", "1280" if self._site_key == "addislist" else "1024"))
        vh = int(os.getenv("SCRAPER_VIEWPORT_HEIGHT", "720" if self._site_key == "addislist" else "540"))

        base_kw: Dict[str, Any] = dict(
            headless=True,
            verbose=False,
            extra_args=extra,
            viewport_width=vw,
            viewport_height=vh,
        )
        if self._cf_browser_cookies:
            base_kw["cookies"] = list(self._cf_browser_cookies)
        rich_kw = dict(
            base_kw,
            text_mode=text_mode,
            light_mode=light_mode,
            sleep_on_close=sleep_on_close,
            avoid_ads=avoid_ads,
            avoid_css=avoid_css,
            enable_stealth=enable_stealth,
        )
        # Older crawl4ai without avoid_* / stealth — strip and retry.
        rich_kw_no_avoid = dict(
            base_kw,
            text_mode=text_mode,
            light_mode=light_mode,
            sleep_on_close=sleep_on_close,
        )

        proxy_parts = self._http_proxy_settings() if self._browser_proxy_enabled() else None
        proxy_attempts: List[Dict[str, Any]] = [{}]
        if proxy_parts:
            self.logger.info("%s browser will try SCRAPER_HTTP_PROXY", self._site_key)
            # crawl4ai expects a URL string (or ProxyConfig). Passing a raw dict as
            # `proxy=` is accepted at construct time but later crashes with
            # "'dict' object has no attribute 'strip'".
            proxy_url = proxy_parts["url"]
            server = proxy_parts.get("server") or proxy_url
            user = proxy_parts.get("username")
            password = proxy_parts.get("password")
            proxy_attempts = [
                {"proxy_config": proxy_url},
                {"proxy": proxy_url},
            ]
            try:
                from crawl4ai import ProxyConfig  # type: ignore

                if user and password:
                    pc = ProxyConfig(server=server, username=user, password=password)
                else:
                    pc = ProxyConfig(server=server)
                proxy_attempts.insert(0, {"proxy_config": pc})
            except Exception:
                pass
        elif self._http_proxy_url():
            self.logger.info(
                "%s browser skips SCRAPER_HTTP_PROXY (not in SCRAPER_BROWSER_PROXY_SITES)",
                self._site_key,
            )

        last_exc: Optional[Exception] = None
        for proxy_kw in proxy_attempts:
            for kw in (rich_kw, rich_kw_no_avoid, base_kw):
                try:
                    cfg = BrowserConfig(**kw, **proxy_kw)
                    if proxy_kw:
                        self.logger.info(
                            "%s BrowserConfig proxy ok (%s)",
                            self._site_key,
                            next(iter(proxy_kw.keys())),
                        )
                    if cf_unlock and enable_stealth and "enable_stealth" in kw:
                        self.logger.info("%s BrowserConfig enable_stealth=True", self._site_key)
                    return cfg
                except TypeError as exc:
                    last_exc = exc
                    # Retry without stealth if this crawl4ai build rejects it.
                    if "enable_stealth" in kw:
                        kw = {k: v for k, v in kw.items() if k != "enable_stealth"}
                        try:
                            cfg = BrowserConfig(**kw, **proxy_kw)
                            return cfg
                        except TypeError as exc2:
                            last_exc = exc2
                    continue
        self.logger.warning("BrowserConfig fallback without proxy/flags (%s)", last_exc)
        return BrowserConfig(headless=True, verbose=False, extra_args=extra)

    def scrape(self) -> List[Dict[str, Any]]:
        return asyncio.run(self.scrape_async())
