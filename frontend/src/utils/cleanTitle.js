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

export function cleanTitle(title) {
  if (title == null) return "";

  let s = collapseRepeatedPhrase(String(title).replace(LOCATION_PATTERN, " "));
  s = s.replace(/\b(\d{3,})\s*(?:bedrooms?|bathrooms?|baths?)\b/gi, (match, count) =>
    Number(count) > 30 ? "" : match
  );
  s = s.replace(/,\s*,+/g, ",");
  s = s.replace(/,\s*$/g, "");
  s = s.replace(/^\s*,\s*/g, "");
  s = s.replace(/\s{2,}/g, " ");
  s = s.replace(/\s+,/g, ",");
  s = s.replace(/,\s+/g, ", ");
  s = s.replace(/\s+in\s*$/i, "");
  s = s.replace(/\s+at\s*$/i, "");

  return trimDisplayText(s);
}

export function trimDisplayText(text) {
  if (text == null) return "";
  return String(text).replace(/[,.\s]+$/, "").trim();
}

export function isLocationNoise(part) {
  if (!part) return true;
  const probe = String(part).trim();
  if (!probe) return true;
  return /\baddis\s*abeba\b|\baddis\s*ababa\b|\bethiopia\b/i.test(probe);
}

export function locationKickerParts({ district, area } = {}) {
  const parts = [];
  const d = trimDisplayText(district);
  const a = trimDisplayText(area);
  const districtLower = d.toLowerCase();

  if (d && !isLocationNoise(d)) parts.push(d);
  if (a && !districtLower.includes(a.toLowerCase()) && !isLocationNoise(a)) parts.push(a);

  return parts;
}
