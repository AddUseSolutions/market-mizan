/** Normalize property.images from API (array or JSON string). */
export function parsePropertyImages(propertyOrImages) {
  const raw = propertyOrImages?.images ?? propertyOrImages;
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "[]" || trimmed === "null") return [];
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [];
}

const MEDIA_URL_RE = /\/api\/media\/[a-f0-9]{32}$/;

/**
 * Source CDN that resizes on the fly from the size in the file name, e.g.
 * ..._t_w_1440_h_900.avif → ..._t_w_720_h_540.avif (fits inside the box).
 */
const RESIZING_CDN_RE = /^https:\/\/d21tw07c6rnmp0\.cloudfront\.net\/.+_t_w_\d+_h_\d+\.(avif|webp|jpe?g|png)$/i;
const CDN_SM_BOX = "_t_w_720_h_540";

/** Mizan uploads: "sm" is a 960 px card variant of the full-quality gallery image. */
export function mediaVariant(url, variant = "lg") {
  if (typeof url !== "string" || variant === "lg") return url;
  if (MEDIA_URL_RE.test(url)) return `${url}/${variant}`;
  if (variant === "xs" && RESIZING_CDN_RE.test(url)) {
    return url.replace(/_t_w_\d+_h_\d+(\.\w+)$/, "_t_w_400_h_300$1");
  }
  if (variant === "sm" && RESIZING_CDN_RE.test(url)) {
    return url.replace(/_t_w_\d+_h_\d+(\.\w+)$/, `${CDN_SM_BOX}$1`);
  }
  return url;
}

export function propertyImageThumb(property) {
  const list = parsePropertyImages(property);
  return list[0] ? mediaVariant(list[0], "sm") : null;
}
