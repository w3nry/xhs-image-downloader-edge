(() => {
  const IMAGE_HOST_RE = /(?:xhscdn|xiaohongshu)\.(?:com|net)/i;
  const MIN_IMAGE_SIZE = 140;
  const toolbar = document.createElement("div");
  let currentImage = null;
  let hideTimer = null;
  let rafId = 0;

  toolbar.className = "xhs-od-toolbar";
  toolbar.hidden = true;
  toolbar.innerHTML = `
    <button class="xhs-od-button" data-action="all" title="选择并下载笔记全部图片" aria-label="选择并下载笔记全部图片">
      <svg viewBox="0 0 24 24"><path d="M8 7h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/><path d="M3 15V6a2 2 0 0 1 2-2h11"/><path d="M12 11v5"/><path d="m9.5 13.5 2.5 2.5 2.5-2.5"/></svg>
    </button>
    <button class="xhs-od-button" data-action="current" title="下载当前显示图片" aria-label="下载当前显示图片">
      <svg viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>
    </button>
  `;
  document.documentElement.appendChild(toolbar);

  function absoluteUrl(url) {
    if (!url) return "";
    try {
      return new URL(url, location.href).href;
    } catch (_) {
      return "";
    }
  }

  function looksLikeImageUrl(url) {
    return /^https?:\/\//i.test(url) && IMAGE_HOST_RE.test(url) && !/avatar|profile|icon|emoji|sprite/i.test(url);
  }

  function cleanPreviewUrl(url) {
    let clean = absoluteUrl(url).replace(/&amp;/g, "&");
    if (!clean) return "";
    clean = clean.replace(/^http:\/\//i, "https://");
    return clean;
  }

  function originalCandidates(url) {
    const clean = cleanPreviewUrl(url);
    if (!clean) return [];

    const out = new Set([clean]);
    try {
      const parsed = new URL(clean);
      const paramsToDrop = [
        "imageView2",
        "imageMogr2",
        "x-oss-process",
        "format",
        "thumbnail",
        "resize",
        "quality",
        "auto-orient",
        "type",
        "image_process"
      ];

      const raw = new URL(parsed.href);
      for (const key of paramsToDrop) raw.searchParams.delete(key);
      out.add(raw.href);

      const noQuery = `${parsed.origin}${parsed.pathname}`;
      out.add(noQuery);

      if (parsed.pathname.includes("!")) {
        out.add(`${parsed.origin}${parsed.pathname.split("!")[0]}`);
      }
    } catch (_) {
      // Keep cleaned URL.
    }

    return [...out].filter(looksLikeImageUrl);
  }

  function extractUrlsFromSrcset(srcset) {
    return String(srcset || "")
      .split(",")
      .map((part) => part.trim().split(/\s+/)[0])
      .filter(Boolean);
  }

  function isVisibleImage(img) {
    const rect = img.getBoundingClientRect();
    const style = getComputedStyle(img);
    return rect.width >= MIN_IMAGE_SIZE
      && rect.height >= MIN_IMAGE_SIZE
      && style.display !== "none"
      && style.visibility !== "hidden"
      && rect.bottom > 0
      && rect.right > 0
      && rect.top < innerHeight
      && rect.left < innerWidth;
  }

  function getNoteRoot() {
    const selectors = [
      "[role='dialog']",
      ".note-detail-mask",
      ".note-detail",
      ".engage-bar-container",
      "main",
      "body"
    ];

    for (const selector of selectors) {
      const node = currentImage && currentImage.closest(selector);
      if (node) return node;
    }
    return document.body;
  }

  function collectFromDom(root) {
    const found = [];
    root.querySelectorAll("img, source").forEach((node) => {
      const urls = [
        node.currentSrc,
        node.src,
        node.dataset && node.dataset.src,
        node.dataset && node.dataset.original,
        ...extractUrlsFromSrcset(node.srcset)
      ];
      urls.forEach((url) => {
        const clean = cleanPreviewUrl(url);
        if (looksLikeImageUrl(clean)) found.push(clean);
      });
    });

    root.querySelectorAll("[style]").forEach((node) => {
      const style = node.getAttribute("style") || "";
      const matches = style.match(/url\(["']?([^"')]+)["']?\)/gi) || [];
      matches.forEach((match) => {
        const clean = cleanPreviewUrl(match.replace(/^url\(["']?/i, "").replace(/["']?\)$/i, ""));
        if (looksLikeImageUrl(clean)) found.push(clean);
      });
    });

    return found;
  }

  function collectFromJson() {
    const urls = [];
    const scripts = [...document.scripts].slice(-30);
    const imageUrlRe = /https?:\\?\/\\?\/[^"'<>\s]+?(?:xhscdn|xiaohongshu)[^"'<>\s]+?/gi;

    scripts.forEach((script) => {
      const text = script.textContent || "";
      if (!text.includes("xhscdn") && !text.includes("xiaohongshu")) return;
      const matches = text.match(imageUrlRe) || [];
      matches.forEach((raw) => {
        const clean = raw.replace(/\\u002F/g, "/").replace(/\\\//g, "/").replace(/\\u0026/g, "&");
        if (looksLikeImageUrl(clean)) urls.push(clean);
      });
    });

    return urls;
  }

  function uniqueImages(urls) {
    const map = new Map();
    urls.forEach((url) => {
      const candidates = originalCandidates(url);
      if (!candidates.length) return;
      const key = candidates[candidates.length - 1].replace(/\?.*$/, "");
      if (!map.has(key)) {
        map.set(key, {
          url: candidates[0],
          candidates,
          preview: candidates[0]
        });
      }
    });
    return [...map.values()];
  }

  function collectNoteImages() {
    const root = getNoteRoot();
    const domUrls = collectFromDom(root);
    const jsonUrls = collectFromJson();
    const images = uniqueImages([...domUrls, ...jsonUrls]);

    return images.filter((item) => {
      if (!item.preview) return false;
      const lower = item.preview.toLowerCase();
      return !lower.includes("avatar") && !lower.includes("profile");
    });
  }

  function getCurrentImageItem() {
    if (!currentImage) return null;
    const urls = [
      currentImage.currentSrc,
      currentImage.src,
      currentImage.dataset && currentImage.dataset.src,
      ...extractUrlsFromSrcset(currentImage.srcset)
    ].filter(Boolean);
    return uniqueImages(urls)[0] || null;
  }

  function getNoteTitle() {
    const root = getNoteRoot();
    const titleSelectors = [
      "#detail-title",
      ".title",
      "[class*='title']",
      "h1",
      "h2"
    ];
    for (const selector of titleSelectors) {
      const node = root.querySelector(selector);
      const text = node && node.textContent && node.textContent.trim();
      if (text && text.length > 1) return text;
    }
    return document.title.replace(/小红书|Xiaohongshu/gi, "").trim() || "note";
  }

  function sendDownload(images) {
    return chrome.runtime.sendMessage({
      type: "XHS_DOWNLOAD_IMAGES",
      noteTitle: getNoteTitle(),
      images
    });
  }

  function updateToolbarPosition() {
    rafId = 0;
    if (!currentImage || !isVisibleImage(currentImage)) {
      toolbar.hidden = true;
      return;
    }

    const rect = currentImage.getBoundingClientRect();
    toolbar.style.left = `${Math.max(8, rect.right - 84)}px`;
    toolbar.style.top = `${Math.max(8, rect.top + 10)}px`;
    toolbar.hidden = false;
  }

  function requestToolbarUpdate() {
    if (rafId) return;
    rafId = requestAnimationFrame(updateToolbarPosition);
  }

  function findImageFromEvent(event) {
    const path = event.composedPath ? event.composedPath() : [];
    return path.find((node) => node && node.tagName === "IMG" && isVisibleImage(node)) || null;
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!toolbar.matches(":hover")) toolbar.hidden = true;
    }, 650);
  }

  function renderDialog(images) {
    const backdrop = document.createElement("div");
    const selected = new Array(images.length).fill(true);
    backdrop.className = "xhs-od-backdrop";
    backdrop.innerHTML = `
      <div class="xhs-od-dialog" role="dialog" aria-modal="true">
        <div class="xhs-od-head">
          <div class="xhs-od-title">选择要下载的图片</div>
          <button class="xhs-od-close" type="button" title="关闭">×</button>
        </div>
        <div class="xhs-od-grid"></div>
        <div class="xhs-od-foot">
          <div>
            <button class="xhs-od-secondary" data-action="toggle" type="button">反选</button>
          </div>
          <div class="xhs-od-status">${images.length} 张图片已默认勾选</div>
          <button class="xhs-od-action" data-action="download" type="button">下载选中图片</button>
        </div>
      </div>
    `;

    const grid = backdrop.querySelector(".xhs-od-grid");
    images.forEach((image, index) => {
      const card = document.createElement("div");
      card.className = "xhs-od-card is-selected";
      card.dataset.index = String(index);
      card.innerHTML = `
        <img alt="候选图片 ${index + 1}" src="${image.preview}">
        <input class="xhs-od-check" type="checkbox" checked tabindex="-1" aria-hidden="true">
        <span class="xhs-od-index">${index + 1}</span>
      `;
      grid.appendChild(card);
    });

    const status = backdrop.querySelector(".xhs-od-status");
    const syncCard = (index) => {
      const card = grid.querySelector(`.xhs-od-card[data-index="${index}"]`);
      if (!card) return;
      const checked = Boolean(selected[index]);
      card.classList.toggle("is-selected", checked);
      const input = card.querySelector(".xhs-od-check");
      if (input) input.checked = checked;
    };
    const updateStatus = () => {
      const count = selected.filter(Boolean).length;
      status.textContent = `${count}/${images.length} 张图片已选择`;
    };
    const setSelected = (index, value) => {
      selected[index] = Boolean(value);
      syncCard(index);
      updateStatus();
    };

    updateStatus();

    const close = () => backdrop.remove();
    backdrop.querySelector(".xhs-od-close").addEventListener("click", close);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close();
    });
    grid.addEventListener("click", (event) => {
      const card = event.target.closest(".xhs-od-card");
      if (!card || !grid.contains(card)) return;
      event.preventDefault();
      event.stopPropagation();
      const index = Number(card.dataset.index);
      setSelected(index, !selected[index]);
    });
    backdrop.querySelector("[data-action='toggle']").addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      selected.forEach((value, index) => {
        selected[index] = !value;
        syncCard(index);
      });
      updateStatus();
    });
    backdrop.querySelector("[data-action='download']").addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const selectedImages = images.filter((_image, index) => selected[index]);
      if (!selectedImages.length) {
        status.textContent = "请至少选择一张图片";
        return;
      }
      status.textContent = `正在下载 ${selectedImages.length} 张图片...`;
      const response = await sendDownload(selectedImages);
      const okCount = response && response.results ? response.results.filter((result) => result.ok).length : 0;
      status.textContent = `已发起 ${okCount}/${selectedImages.length} 张下载`;
      setTimeout(close, 900);
    });

    document.documentElement.appendChild(backdrop);
  }

  toolbar.addEventListener("mouseenter", () => clearTimeout(hideTimer));
  toolbar.addEventListener("mouseleave", scheduleHide);
  toolbar.addEventListener("click", async (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    event.stopPropagation();
    event.preventDefault();

    if (button.dataset.action === "current") {
      const item = getCurrentImageItem();
      if (item) await sendDownload([item]);
      return;
    }

    const images = collectNoteImages();
    if (images.length) renderDialog(images);
  }, true);

  document.addEventListener("pointerover", (event) => {
    const img = findImageFromEvent(event);
    if (!img) {
      scheduleHide();
      return;
    }
    currentImage = img;
    requestToolbarUpdate();
  }, { passive: true });

  document.addEventListener("scroll", requestToolbarUpdate, true);
  window.addEventListener("resize", requestToolbarUpdate);
})();
