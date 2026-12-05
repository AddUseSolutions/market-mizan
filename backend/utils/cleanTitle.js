const LOCATION_PATTERN = /\baddis\s*abeba\b|\baddis\s*ababa\b|\bethiopia\b/gi;

function collapseRepeatedPhrase(input) {
  let words = String(input).split(/\s+/).filter(Boolean);
  let changed = true;
  while (changed) {
    changed = false;
    const maxLen = Math.min(5, Math.floor(words.length / 2));
    for (let len = maxLen; len >= 2 && !changed; len -= 1) {
      for (let i = 0; i + len < words.length; i += 1) {
        const phrase = words.slice(i, i + len).join(" ");
        if (!/\b(rent|sale|let|building|house|apartment|bedroom|bed)\b/i.test(phrase)) continue;
        const rest = words.slice(i + len);
        const restText = rest.join(" ");
        const idx = restText.toLowerCase().indexOf(phrase.toLowerCase());
        if (idx < 0) continue;
        if (idx > 0 && restText[idx - 1] !== " ") continue;
        const wordIndex = restText.slice(0, idx).split(/\s+/).filter(Boolean).length;
        rest.splice(wordIndex, len);
        words = words.slice(0, i + len).concat(rest);
        changed = true;
        break;
      }
    }
  }
  return words.join(" ");
}

function cleanTitle(title) {
  if (title == null) return "";

  let s = collapseRepeatedPhrase(
    String(title)
    // Scraped slugs glue the city onto the area ("Ayataddis Ababa", "160 Sqmaddis Ababa").
    .replace(/([a-z])addis\s*ab[ae]ba\b/gi, "$1")
    // Source-site agent codes appended to titles ("…Sunrise_Geo", "…Ayat Hbr", "…Summit _Geo 2").
    .replace(/[\s_]+(?:geo|nig|hbr|leu)(?:\s+\d)?\s*$/i, "")
    // Duplicate-slug counters ("…For Rent 2").
    .replace(/(\bfor\s+(?:rent|sale))\s+\d\s*$/i, "$1")
    .replace(LOCATION_PATTERN, " ")
  );
  s = s.replace(/,\s*,+/g, ",");
  s = s.replace(/,\s*$/g, "");
  s = s.replace(/^\s*,\s*/g, "");
  s = s.replace(/\s{2,}/g, " ");
  s = s.replace(/\s+,/g, ",");
  s = s.replace(/,\s+/g, ", ");
  s = s.replace(/\s+in\s*$/i, "");
  s = s.replace(/\s+at\s*$/i, "");

  return s.trim();
}

module.exports = { cleanTitle };
