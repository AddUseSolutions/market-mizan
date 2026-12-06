# Coolify image for the daily scraper (Hetzner).
# The container stays idle; Coolify's scheduled task runs `bash render-start.sh`
# at 0 20 * * * UTC, the same entrypoint the Render cron used.
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PLAYWRIGHT_BROWSERS_PATH=0

WORKDIR /app/scraper

COPY requirements.txt .
# Playwright's bundled Node driver needs libatomic1 before it can install Chromium.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libatomic1 \
 && python -m pip install --upgrade pip \
 && pip install -r requirements.txt \
 && python -m playwright install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/*

COPY . .

CMD ["sleep", "infinity"]
