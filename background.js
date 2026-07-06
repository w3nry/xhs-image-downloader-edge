const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sanitizeSegment(value, fallback) {
  const cleaned = String(value || "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
  return cleaned || fallback;
}

function extensionFromUrl(url, fallback = "jpg") {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    const match = path.match(/\.([a-z0-9]{2,5})(?:$|[?#])/i);
    if (match) return match[1].replace("jpeg", "jpg");
    const format = parsed.searchParams.get("format") || parsed.searchParams.get("imageMogr2/format");
    if (format) return format.toLowerCase().replace("jpeg", "jpg");
  } catch (_) {
    // Keep fallback.
  }
  return fallback;
}

function uniqueFilename(base, index, total, url) {
  const ext = extensionFromUrl(url);
  const padded = String(index + 1).padStart(String(total).length, "0");
  return `小红书/${sanitizeSegment(base, "note")}_${padded}.${ext}`;
}

async function downloadOne(item, index, total, noteTitle) {
  const candidates = Array.isArray(item.candidates) && item.candidates.length
    ? item.candidates
    : [item.url].filter(Boolean);
  let lastError = null;

  for (const candidate of candidates) {
    try {
      const id = await chrome.downloads.download({
        url: candidate,
        filename: uniqueFilename(noteTitle, index, total, candidate),
        conflictAction: "uniquify",
        saveAs: false
      });
      return { ok: true, id, url: candidate };
    } catch (error) {
      lastError = String(error && error.message ? error.message : error);
      await sleep(120);
    }
  }

  return { ok: false, error: lastError || "download failed", url: item.url };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "XHS_DOWNLOAD_IMAGES") return false;

  (async () => {
    const images = Array.isArray(message.images) ? message.images.filter((item) => item && item.url) : [];
    const noteTitle = message.noteTitle || "note";
    const results = [];

    for (let i = 0; i < images.length; i += 1) {
      results.push(await downloadOne(images[i], i, images.length, noteTitle));
      await sleep(180);
    }

    sendResponse({
      ok: results.some((result) => result.ok),
      results
    });
  })();

  return true;
});
