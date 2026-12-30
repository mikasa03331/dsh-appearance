/*
 * dsh-appearance — Client UI and appearance runtime (self-contained, no build step).
 *
 * Registers:
 *   - settings.section        id "appearance" (settings page)
 *   - settings.section.icon   id "appearance"
 *   - shell.overlay           id "appearance-zoom-toast" (Ctrl+wheel zoom feedback)
 *
 * Colours 1/2 use ctx.theme.overrideTokens; colour 3 is scoped to the settings
 * dialog. Background images are stored by the Host half and delivered as data
 * URLs over owner-only RPC. Chat images are rendered with a colour veil layer:
 * a semi-opaque background-colour gradient over the image is mathematically the
 * same as drawing the image at the chosen opacity over the background colour,
 * without pseudo-elements, stacking contexts, or compositing the file.
 */
window.__ModuleLoader__.load({
  id: "@local/dsh-appearance",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback, useMemo } = React;

    const NS = "dsh-appearance";
    const CHANNEL = "/dsh-appearance-api";
    const SOURCE = "@local/dsh-appearance";
    const ZOOM_KEY = "dsh-appearance.zoom.v1";
    const ZOOM_MIN = 0.7;
    const ZOOM_MAX = 1.5;
    const ZOOM_STEP = 0.05;
    const FONT_MIN = 10;
    const FONT_MAX = 22;
    const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
    const CLIENT_MAX_IMAGE_BYTES = 3_900_000;
    const SESSION_OPTION_LIMIT = 80;
    const REGIONS = ["chat", "sidebar", "settings"];

    const zh = {
      "nav.label": "外观",
      "page.title": "外观",
      "page.desc": "调整主页、侧边栏和设置页的颜色，为所有聊天或某个聊天设置背景图，并控制聊天字号与页面缩放。",
      "status.loading": "正在读取外观设置…",
      "status.saving": "保存中…",
      "status.saved": "已保存",
      "status.failed": "保存失败",
      "status.refreshFailed": "刷新失败",
      "status.imageFailed": "图片操作失败",
      "status.loadFailed": "读取失败",
      "status.imageBusy": "正在处理图片…",
      "action.retry": "重试",
      "action.reload": "重新加载",
      "action.dismiss": "关闭提示",
      "section.colors.title": "页面背景颜色",
      "section.colors.desc": "1 为主页（聊天主页）背景，2 为侧边栏背景，3 为设置页面背景。未选择时跟随当前主题；自定义颜色同时用于浅色和深色主题。",
      "region.chat.name": "主页背景",
      "region.chat.desc": "聊天主页、主面板与输入区的基础背景色。",
      "region.sidebar.name": "侧边栏背景",
      "region.sidebar.desc": "左侧工作区与会话列表所在的整列背景。",
      "region.settings.name": "设置页面背景",
      "region.settings.desc": "设置面板与导航的底色（内容卡片会略微透出该颜色），不影响其他页面。",
      "region.followTheme": "跟随主题",
      "region.reset": "恢复默认",
      "region.hexLabel": "「{name}」十六进制颜色",
      "region.pickLabel": "选择「{name}」颜色",
      "region.contrastWarn": "当前主题文字与该颜色对比度较低（{ratio}:1），可能影响可读性。",
      "region.invalidHex": "请输入 #RRGGBB 格式的十六进制颜色",
      "section.global.title": "聊天背景图",
      "section.global.desc": "作为所有聊天的默认背景图，叠在聊天背景色之上；图片透明度会透出背景色。单个聊天设置自己的背景图后会覆盖这里的全局图片。",
      "image.empty": "尚未设置全局背景图",
      "image.emptyHint": "支持 JPG、PNG、WebP，自动压缩，单张不超过 4 MB。",
      "image.sessionEmpty": "未单独设置",
      "image.previewLabel": "聊天背景图预览",
      "image.loading": "图片加载中…",
      "image.loadFailed": "预览加载失败",
      "image.choose": "选择图片…",
      "image.replace": "更换图片",
      "image.remove": "移除",
      "image.removing": "移除中…",
      "image.uploading": "上传中…",
      "image.working": "处理中…",
      "image.meta": "{width} × {height} · {size}",
      "error.image": "图片操作失败：{message}",
      "error.save": "保存失败：{message}",
      "error.refresh": "无法刷新外观设置：{message}",
      "error.load": "无法读取外观设置：{message}",
      "error.invalidImage": "仅支持 JPG、PNG、WebP 图片",
      "error.imageTooLarge": "图片过大，处理后仍超过 4 MB",
      "error.fileTooLarge": "原始图片超过 40 MB，请换一张较小的图片",
      "error.imageDecode": "无法读取这张图片，请换一张图片重试",
      "error.sessionRequired": "请先选择一个聊天",
      "section.opacity.title": "图片透明度",
      "section.opacity.desc": "同时作用于全局背景图和单个聊天的背景图。0% 只显示背景色，100% 完整显示图片。",
      "opacity.label": "图片透明度",
      "opacity.emptyHint": "先设置一张背景图，再调整透明度。",
      "section.session.title": "单个聊天的背景图",
      "section.session.desc": "每个会话可单独设置一张背景图，覆盖全局图片。选择一个聊天后上传图片；移除后会恢复使用全局背景图。",
      "session.targetLabel": "选择聊天",
      "session.current": "当前",
      "session.option": "{title}{current}",
      "session.optionCurrent": "（当前）",
      "session.noSessions": "还没有可设置的聊天",
      "session.noSessionsHint": "打开或新建一个聊天后，就可以在这里为它单独设置背景图。",
      "session.imageInherit": "正在使用全局背景图",
      "session.imageNone": "未单独设置，也未设置全局图片，将只显示聊天背景色",
      "session.choose": "为此聊天选择图片…",
      "session.replace": "更换此聊天的图片",
      "session.remove": "移除此聊天的图片",
      "session.removeHint": "移除后恢复使用全局背景图。",
      "session.opacityHint": "单聊背景图与全局图共用上方的「图片透明度」。",
      "session.limitHint": "仅显示最近的 80 个聊天；先打开目标聊天，再回到这里设置即可。",
      "section.type.title": "聊天字号与页面缩放",
      "section.type.desc": "字号使用 DSH 原生的正文字号设置；页面缩放可按住 Ctrl 滚动鼠标滚轮，也可拖动滑块。缩放值保存在当前浏览器。",
      "font.label": "聊天字体大小",
      "font.desc": "调整聊天正文、标题与输入框文字大小，与「设置 → 通用」中的正文字号同步。",
      "font.value": "{px} px",
      "font.decrease": "减小字号",
      "font.increase": "增大字号",
      "font.unavailable": "当前无法使用宿主主题的字号服务。",
      "font.error": "字号修改失败：{message}",
      "zoom.label": "页面缩放比例",
      "zoom.desc": "按住 Ctrl 滚动鼠标滚轮可随时缩放，Ctrl + 0 恢复 100%。",
      "zoom.value": "{percent}%",
      "zoom.decrease": "缩小页面",
      "zoom.increase": "放大页面",
      "zoom.reset": "恢复 100%",
      "zoom.toast": "页面缩放 {percent}%",
    };

    const en = {
      "nav.label": "Appearance",
      "page.title": "Appearance",
      "page.desc": "Choose colours for the home page, sidebar and Settings, set a global or per-chat background image, and control chat text size and page zoom.",
      "status.loading": "Loading appearance…",
      "status.saving": "Saving…",
      "status.saved": "Saved",
      "status.failed": "Save failed",
      "status.refreshFailed": "Refresh failed",
      "status.imageFailed": "Image failed",
      "status.loadFailed": "Load failed",
      "status.imageBusy": "Processing image…",
      "action.retry": "Try again",
      "action.reload": "Reload",
      "action.dismiss": "Dismiss",
      "section.colors.title": "Page background colours",
      "section.colors.desc": "1 is the home (chat) background, 2 is the sidebar background, and 3 is the Settings panel background. Unset colours follow the active theme; custom colours apply in both light and dark themes.",
      "region.chat.name": "Home background",
      "region.chat.desc": "Base background for the chat home, main panel and composer area.",
      "region.sidebar.name": "Sidebar background",
      "region.sidebar.desc": "Background of the left column containing workspaces and sessions.",
      "region.settings.name": "Settings background",
      "region.settings.desc": "Background of the Settings panel and navigation (content cards let a little of it show through); it does not affect other pages.",
      "region.followTheme": "Follow theme",
      "region.reset": "Reset",
      "region.hexLabel": "Hex colour for “{name}”",
      "region.pickLabel": "Pick a colour for “{name}”",
      "region.contrastWarn": "The theme text colour has low contrast with this colour ({ratio}:1) and may be hard to read.",
      "region.invalidHex": "Enter a hex colour in #RRGGBB format",
      "section.global.title": "Chat background image",
      "section.global.desc": "The default background image for every chat, drawn above the chat background colour. Its opacity lets the colour show through. A chat with its own image overrides this global image.",
      "image.empty": "No global background image yet",
      "image.emptyHint": "JPG, PNG and WebP are supported; images are compressed automatically and must be 4 MB or smaller.",
      "image.sessionEmpty": "No per-chat image",
      "image.previewLabel": "Chat background image preview",
      "image.loading": "Loading image…",
      "image.loadFailed": "Preview failed to load",
      "image.choose": "Choose image…",
      "image.replace": "Replace image",
      "image.remove": "Remove",
      "image.removing": "Removing…",
      "image.uploading": "Uploading…",
      "image.working": "Working…",
      "image.meta": "{width} × {height} · {size}",
      "error.image": "Image operation failed: {message}",
      "error.save": "Couldn't save: {message}",
      "error.refresh": "Couldn't refresh appearance settings: {message}",
      "error.load": "Couldn't load appearance settings: {message}",
      "error.invalidImage": "Only JPG, PNG and WebP images are supported",
      "error.imageTooLarge": "The image is still larger than 4 MB after processing",
      "error.fileTooLarge": "The original image is larger than 40 MB; try a smaller image.",
      "error.imageDecode": "Couldn't read this image. Try another image.",
      "error.sessionRequired": "Choose a chat first",
      "section.opacity.title": "Image opacity",
      "section.opacity.desc": "Applies to the global image and every per-chat image. 0% shows only the background colour; 100% shows the image fully.",
      "opacity.label": "Image opacity",
      "opacity.emptyHint": "Set a background image first, then adjust its opacity.",
      "section.session.title": "Per-chat background image",
      "section.session.desc": "Each conversation can have its own image that overrides the global image. Pick a chat and upload an image; removing it makes that chat fall back to the global image.",
      "session.targetLabel": "Choose chat",
      "session.current": "Current",
      "session.option": "{title}{current}",
      "session.optionCurrent": " (current)",
      "session.noSessions": "No chats to configure yet",
      "session.noSessionsHint": "Open or start a chat, then come back here to give it its own background image.",
      "session.imageInherit": "Using the global background image",
      "session.imageNone": "No per-chat or global image; only the chat background colour is shown",
      "session.choose": "Choose an image for this chat…",
      "session.replace": "Replace this chat's image",
      "session.remove": "Remove this chat's image",
      "session.removeHint": "Removing it makes this chat fall back to the global background image.",
      "session.opacityHint": "Per-chat images share the Image opacity control above with the global image.",
      "session.limitHint": "Showing the 80 most recent chats; open the target chat and return here to configure it.",
      "section.type.title": "Chat text size and page zoom",
      "section.type.desc": "Text size uses DSH's native content font-size preference. Hold Ctrl and scroll the mouse wheel to zoom, or use the slider. Zoom is stored in this browser.",
      "font.label": "Chat text size",
      "font.desc": "Adjusts chat body text, headings and the composer draft. It stays in sync with the content font size in Settings → General.",
      "font.value": "{px} px",
      "font.decrease": "Decrease text size",
      "font.increase": "Increase text size",
      "font.unavailable": "The host theme's font-size service is unavailable.",
      "font.error": "Couldn't change text size: {message}",
      "zoom.label": "Page zoom",
      "zoom.desc": "Hold Ctrl and scroll the mouse wheel to zoom at any time; Ctrl + 0 returns to 100%.",
      "zoom.value": "{percent}%",
      "zoom.decrease": "Zoom out",
      "zoom.increase": "Zoom in",
      "zoom.reset": "Reset to 100%",
      "zoom.toast": "Page zoom {percent}%",
    };

    let idSeq = 0;
    function nextId(prefix) {
      idSeq += 1;
      return prefix + "-" + idSeq;
    }

    function errorMessage(error) {
      if (error instanceof Error) return error.message;
      if (error && typeof error === "object" && typeof error.message === "string") return error.message;
      return String(error);
    }

    function isRecord(value) {
      return value !== null && typeof value === "object" && !Array.isArray(value);
    }

    class RpcError extends Error {
      constructor(message, code) {
        super(message);
        this.name = "RpcError";
        this.code = code;
      }
    }

    function makeCall(rpc) {
      return async function call(endpoint, payload) {
        const result = await rpc.call(CHANNEL, endpoint, payload || {});
        if (!result || result.ok !== true) {
          const info = (result && result.error) || {};
          throw new RpcError(info.message || "RPC " + endpoint + " failed", info.code);
        }
        return result.value;
      };
    }

    function clamp(value, min, max) {
      return Math.min(max, Math.max(min, value));
    }

    function normalizeHex(value) {
      if (typeof value !== "string") return null;
      let raw = value.trim().toLowerCase();
      if (raw === "") return "";
      if (/^#[0-9a-f]{3}$/.test(raw)) {
        raw = "#" + raw[1] + raw[1] + raw[2] + raw[2] + raw[3] + raw[3];
      }
      return /^#[0-9a-f]{6}$/.test(raw) ? raw : null;
    }

    function hexToRgb(hex) {
      const normalized = normalizeHex(hex);
      if (!normalized) return null;
      return {
        r: parseInt(normalized.slice(1, 3), 16),
        g: parseInt(normalized.slice(3, 5), 16),
        b: parseInt(normalized.slice(5, 7), 16),
      };
    }

    function rgbToHex(r, g, b) {
      const part = (value) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, "0");
      return "#" + part(r) + part(g) + part(b);
    }

    function cssColorToHex(value) {
      if (typeof value !== "string") return "";
      const raw = value.trim().toLowerCase();
      const direct = normalizeHex(raw);
      if (direct) return direct;
      const match = raw.match(/^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/);
      if (match) {
        return rgbToHex(Number(match[1]), Number(match[2]), Number(match[3]));
      }
      return "";
    }

    function readCssColor(variable, fallback) {
      try {
        if (typeof document === "undefined" || !document.body) return fallback;
        const raw = getComputedStyle(document.body).getPropertyValue(variable).trim();
        return cssColorToHex(raw) || fallback;
      } catch (error) {
        return fallback;
      }
    }

    function relativeLuminance(hex) {
      const rgb = hexToRgb(hex);
      if (!rgb) return 0;
      const channel = (value) => {
        const v = value / 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
    }

    function contrastRatio(a, b) {
      const la = relativeLuminance(a);
      const lb = relativeLuminance(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }

    function clampZoom(value) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return 1;
      return Math.round(clamp(numeric, ZOOM_MIN, ZOOM_MAX) * 20) / 20;
    }

    function readSavedZoom() {
      try {
        if (typeof localStorage === "undefined") return 1;
        const raw = localStorage.getItem(ZOOM_KEY);
        if (raw === null) return 1;
        return clampZoom(Number(raw));
      } catch (error) {
        return 1;
      }
    }

    function persistZoom(value) {
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem(ZOOM_KEY, String(value));
      } catch (error) {
        // The zoom still applies for this page; persistence is best-effort.
      }
    }

    function formatBytes(bytes) {
      if (!Number.isFinite(bytes) || bytes <= 0) return "—";
      if (bytes < 1024) return bytes + " B";
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + " KB";
      return (bytes / (1024 * 1024)).toFixed(1) + " MB";
    }

    function sessionOptionTitle(row) {
      const id = String(row.id);
      let label = String(row.displayTitle || row.title || id);
      const cwd = typeof row.cwd === "string" ? row.cwd : "";
      const workspaceName = cwd.split(/[\\/]/).filter(Boolean).pop() || "";
      if (workspaceName && !label.toLowerCase().includes(workspaceName.toLowerCase())) {
        label += " · " + workspaceName;
      }
      const shortId = id.slice(-6);
      if (shortId && !label.endsWith(shortId)) label += " · " + shortId;
      return label;
    }

    function escapeCssString(value) {
      return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\a ");
    }

    function buildVeil(color, opacity, fallbackExpr) {
      const base = color || fallbackExpr || "var(--dsw-alias-bg-base)";
      const percent = Math.round(clamp(1 - opacity, 0, 1) * 100);
      if (percent >= 100) return base;
      if (percent <= 0) return "transparent";
      return "color-mix(in srgb, " + base + " " + percent + "%, transparent)";
    }

    function previewStyle(color, opacity, url, fallbackHex) {
      const style = {
        backgroundColor: color || fallbackHex,
        backgroundSize: "cover",
        backgroundPosition: "center center",
        backgroundRepeat: "no-repeat",
      };
      if (url) {
        const rgb = hexToRgb(color || fallbackHex);
        const alpha = Math.round(clamp(1 - opacity, 0, 1) * 1000) / 1000;
        const veil = rgb
          ? "rgba(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ", " + alpha + ")"
          : buildVeil(color, opacity, fallbackHex);
        style.backgroundImage = 'linear-gradient(' + veil + ", " + veil + '), url("' + url + '")';
      }
      return style;
    }

    // Opacity and colours live in a tiny variables rule, while image data URLs
    // live in a separate rule that only changes when images or the session do.
    // Dragging the opacity slider therefore never rewrites multi-megabyte URLs.
    function buildVarsCss(data) {
      if (!isRecord(data)) return "";
      const vars = [];
      const colors = data.colors || {};
      if (colors.chat) vars.push("--dsh-appearance-chat-bg: " + colors.chat + ";");
      if (colors.settings) vars.push("--dsh-appearance-settings-bg: " + colors.settings + ";");
      const opacity = typeof data.opacity === "number" ? data.opacity : 0.35;
      vars.push("--dsh-appearance-veil-pct: " + Math.round(clamp(1 - opacity, 0, 1) * 100) + "%;");
      return "html[data-dsh-appearance] { " + vars.join(" ") + " }";
    }

    function buildImageCss(data, images, activeSessionId) {
      if (!isRecord(data)) return "";
      const parts = [];
      const rootSelector = 'html[data-dsh-appearance] #root div[data-phase]:has([data-conversation-content][data-conversation-variant="main"])';
      const backgroundRule = (url) => 'background-image: linear-gradient(var(--dsh-appearance-veil), var(--dsh-appearance-veil)), url("' + url + '");';

      if (data.globalImage && images[data.globalImage]) {
        parts.push(rootSelector + " { " + backgroundRule(images[data.globalImage]) + " }");
      }
      if (activeSessionId && data.sessionImages && data.sessionImages[activeSessionId]) {
        const imageId = data.sessionImages[activeSessionId];
        const url = images[imageId];
        if (url) {
          parts.push(rootSelector
            + ':has([data-conversation-session="' + escapeCssString(activeSessionId) + '"]) { '
            + backgroundRule(url) + " }");
        }
      }
      return parts.join("\n");
    }

    class PrepError extends Error {
      constructor(code) {
        super(code);
        this.name = "PrepError";
        this.code = code;
      }
    }

    const ALLOWED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

    function detectImageMime(file) {
      let mime = String((file && file.type) || "").toLowerCase();
      if (mime === "image/jpg") mime = "image/jpeg";
      if (ALLOWED_IMAGE_MIMES.has(mime)) return mime;
      const name = String((file && file.name) || "").toLowerCase();
      if (name.endsWith(".png")) return "image/png";
      if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
      if (name.endsWith(".webp")) return "image/webp";
      return "";
    }

    function canvasToBlob(canvas, mime, quality) {
      return new Promise((resolve) => {
        try {
          canvas.toBlob((blob) => resolve(blob || null), mime, quality);
        } catch (error) {
          resolve(null);
        }
      });
    }

    function blobToBase64(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const value = String(reader.result || "");
          const comma = value.indexOf(",");
          if (comma < 0) reject(new PrepError("decode"));
          else resolve(value.slice(comma + 1));
        };
        reader.onerror = () => reject(new PrepError("decode"));
        reader.readAsDataURL(blob);
      });
    }

    async function prepareImageFile(file) {
      if (!file || typeof file !== "object") throw new PrepError("decode");
      const inputMime = detectImageMime(file);
      if (!inputMime) throw new PrepError("unsupported");
      if (file.size > 40 * 1024 * 1024) throw new PrepError("file-too-large");
      if (typeof createImageBitmap !== "function" || typeof document === "undefined") throw new PrepError("decode");

      let bitmap;
      try {
        bitmap = await createImageBitmap(file);
      } catch (error) {
        throw new PrepError("decode");
      }
      try {
        const originalWidth = bitmap.width;
        const originalHeight = bitmap.height;
        if (!originalWidth || !originalHeight) throw new PrepError("decode");
        const initialScale = Math.min(1, 2560 / Math.max(originalWidth, originalHeight), Math.sqrt(4_600_000 / (originalWidth * originalHeight)));
        let width = Math.max(1, Math.round(originalWidth * initialScale));
        let height = Math.max(1, Math.round(originalHeight * initialScale));

        const render = (w, hh) => {
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = hh;
          const context = canvas.getContext("2d");
          if (!context) throw new PrepError("decode");
          context.imageSmoothingEnabled = true;
          context.imageSmoothingQuality = "high";
          context.drawImage(bitmap, 0, 0, w, hh);
          return canvas;
        };

        let canvas = render(width, height);
        let blob = null;
        for (const quality of [0.9, 0.82, 0.74, 0.66]) {
          const candidate = await canvasToBlob(canvas, "image/webp", quality);
          if (candidate && candidate.size <= CLIENT_MAX_IMAGE_BYTES) {
            blob = candidate;
            break;
          }
        }
        if (!blob) {
          const secondScale = Math.min(1, 1920 / Math.max(width, height), Math.sqrt(2_600_000 / (width * height)));
          width = Math.max(1, Math.round(width * secondScale));
          height = Math.max(1, Math.round(height * secondScale));
          canvas = render(width, height);
          for (const quality of [0.82, 0.72, 0.62, 0.52]) {
            const candidate = await canvasToBlob(canvas, "image/webp", quality);
            if (candidate && candidate.size <= CLIENT_MAX_IMAGE_BYTES) {
              blob = candidate;
              break;
            }
          }
        }
        if (!blob) {
          const fallbackMime = inputMime === "image/png" ? "image/png" : "image/jpeg";
          const fallback = await canvasToBlob(canvas, fallbackMime, 0.9);
          if (fallback && fallback.size <= CLIENT_MAX_IMAGE_BYTES) blob = fallback;
        }
        if (!blob) throw new PrepError("too-large");
        const mime = String(blob.type || "").toLowerCase();
        if (!ALLOWED_IMAGE_MIMES.has(mime)) throw new PrepError("decode");
        const base64 = await blobToBase64(blob);
        return {
          base64,
          mime,
          name: typeof file.name === "string" && file.name ? file.name : "background",
          width,
          height,
        };
      } finally {
        try { if (bitmap && typeof bitmap.close === "function") bitmap.close(); } catch (error) { /* ignore */ }
      }
    }

    //#region styles (plugin UI uses theme tokens only)
    const CSS = `
html[data-dsh-appearance] #root div[data-phase]:has([data-conversation-content][data-conversation-variant="main"]) {
  --dsh-appearance-veil: color-mix(in srgb, var(--dsh-appearance-chat-bg, var(--dsw-alias-bg-base)) var(--dsh-appearance-veil-pct, 100%), transparent);
  background-color: var(--dsh-appearance-chat-bg, var(--dsw-alias-bg-base));
  background-size: cover;
  background-position: center center;
  background-repeat: no-repeat;
}
html[data-dsh-appearance] [data-shortcut-modal="settings"] {
  background-color: var(--dsh-appearance-settings-bg, var(--dsw-alias-bg-layer-2)) !important;
}
@media (min-width: 768px) {
  /* The host Settings panel sizes itself with 100vh/100vw; constrain it to
     its fixed overlay as well so root CSS zoom cannot push it off-screen. */
  html[data-dsh-appearance] [data-shortcut-modal="settings"] {
    max-width: calc(100% - 48px) !important;
    max-height: calc(100% - 48px) !important;
  }
}
.dsha-page { display: flex; flex-direction: column; gap: 14px; width: 100%; min-width: 0; padding-bottom: 8px; color: var(--dsw-alias-label-primary); }
.dsha-header-card { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px 16px; padding: 16px 18px; border: .5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-xl, 16px); background: color-mix(in srgb, var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2)) 88%, transparent); min-width: 0; }
.dsha-header-text { flex: 1 1 260px; min-width: 0; }
.dsha-title { margin: 0; font-size: 24px; line-height: 32px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsha-lead { margin: 4px 0 0; max-width: 70ch; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsha-card { display: flex; flex-direction: column; min-width: 0; padding: 16px 18px; border: .5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-xl, 16px); background: color-mix(in srgb, var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2)) 88%, transparent); }
.dsha-card-head { min-width: 0; }
.dsha-card-title { margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsha-card-desc { margin: 4px 0 0; max-width: 74ch; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsha-section-body { display: flex; flex-direction: column; min-width: 0; margin-top: 10px; }
.dsha-status { display: inline-flex; align-items: center; gap: 6px; flex: none; height: 26px; padding: 0 9px; border-radius: 999px; corner-shape: round; background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; white-space: nowrap; max-width: 100%; }
.dsha-status-text { overflow: hidden; text-overflow: ellipsis; }
.dsha-status-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; corner-shape: round; background: currentColor; }
.dsha-status-saving { color: var(--dsw-alias-brand-primary); }
.dsha-status-saving .dsha-status-dot { animation: dsha-pulse 1.1s ease-in-out infinite; }
.dsha-status-error { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.dsha-status-saved .dsha-status-dot { background: var(--dsw-alias-state-success-primary); }
.dsha-alert-stack { position: sticky; top: 0; z-index: 4; display: flex; flex-direction: column; gap: 8px; }
.dsha-alert { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 12px; padding: 10px 12px; border: .5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 24%, transparent); border-radius: 10px; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-layer-2)); overflow-wrap: anywhere; }
.dsha-alert-text { flex: 1 1 220px; min-width: 0; }
.dsha-alert-btn { flex: none; height: 26px; padding: 0 8px; border: none; border-radius: 7px; background: transparent; color: inherit; font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.dsha-alert-btn:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
.dsha-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 12px; border: none; border-radius: var(--dsw-radius-md, 10px); font: inherit; font-size: 13px; line-height: 18px; cursor: pointer; color: var(--dsw-alias-label-primary); background: transparent; white-space: nowrap; }
.dsha-btn:disabled { opacity: .45; cursor: not-allowed; }
.dsha-btn-primary { background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
.dsha-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }
.dsha-btn-outline { box-shadow: inset 0 0 0 .5px var(--dsw-alias-border-l3); }
.dsha-btn-outline:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsha-btn-ghost:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsha-btn-danger { color: var(--dsw-alias-state-error-primary); }
.dsha-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent); }
.dsha-color-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 12px 0; min-width: 0; }
.dsha-color-row:first-child { padding-top: 2px; }
.dsha-color-row + .dsha-color-row { border-top: .5px solid var(--dsw-alias-border-l2); }
.dsha-region-num { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 26px; height: 26px; border-radius: 50%; corner-shape: round; font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent); font-variant-numeric: tabular-nums; }
.dsha-region-text { flex: 1 1 220px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dsha-region-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 500; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsha-region-desc { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsha-region-warn { flex: 1 1 100%; margin: 0 0 0 40px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-warn-primary); overflow-wrap: anywhere; }
.dsha-badge { flex: none; display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 999px; corner-shape: round; font-size: 11px; line-height: 16px; font-weight: 500; color: var(--dsw-alias-label-secondary); background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent); white-space: nowrap; }
.dsha-color-control { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; flex: 0 1 auto; min-width: 0; }
.dsha-swatch { position: relative; flex: none; width: 36px; height: 36px; border-radius: 10px; overflow: hidden; box-shadow: inset 0 0 0 .5px var(--dsw-alias-border-l3); }
.dsha-swatch:focus-within { box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent); }
.dsha-swatch input { position: absolute; inset: -6px; width: calc(100% + 12px); height: calc(100% + 12px); padding: 0; margin: 0; border: 0; background: transparent; cursor: pointer; }
.dsha-swatch input:focus-visible { outline: none; }
.dsha-hex { box-sizing: border-box; width: 92px; height: 32px; padding: 0 9px; border: .5px solid var(--dsw-alias-border-l3); border-radius: 9px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-family: var(--ds-font-family-code, ui-monospace, monospace); font-size: 12px; line-height: 20px; }
.dsha-hex[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.dsha-btn-sm { height: 28px; padding: 0 9px; font-size: 12px; }
.dsha-image-row { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; padding: 2px 0 12px; min-width: 0; }
.dsha-image-row + .dsha-slider-row { border-top: .5px solid var(--dsw-alias-border-l2); }
.dsha-preview { position: relative; flex: none; width: 128px; height: 76px; display: flex; align-items: center; justify-content: center; border-radius: 12px; overflow: hidden; background-color: color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent); background-size: cover; background-position: center center; background-repeat: no-repeat; box-shadow: inset 0 0 0 .5px var(--dsw-alias-border-l3); color: var(--dsw-alias-label-tertiary); }
.dsha-preview-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; font-size: 11px; line-height: 16px; text-align: center; padding: 6px; }
.dsha-image-info { flex: 1 1 220px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dsha-image-name { font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsha-image-meta { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsha-image-hint { margin-top: 4px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsha-image-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 5px; }
.dsha-slider-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 12px 0; min-width: 0; }
.dsha-slider-row:last-child { padding-bottom: 2px; }
.dsha-slider-row + .dsha-slider-row { border-top: .5px solid var(--dsw-alias-border-l2); }
.dsha-slider-text { flex: 1 1 220px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dsha-slider-title { font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsha-slider-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.dsha-slider-title-row .dsha-btn { margin-left: auto; }
.dsha-slider-desc { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsha-slider-control { flex: 0 1 250px; min-width: 190px; display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
.dsha-range { flex: 1 1 110px; min-width: 0; height: 20px; margin: 0; padding: 0; accent-color: var(--dsw-alias-brand-primary); cursor: pointer; }
.dsha-range:disabled { opacity: .45; cursor: not-allowed; }
.dsha-step { flex: none; width: 28px; height: 28px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 17px; line-height: 1; cursor: pointer; }
.dsha-step:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dsha-step:disabled { opacity: .35; cursor: not-allowed; }
.dsha-value { flex: none; min-width: 48px; text-align: right; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.dsha-select-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 2px 0 10px; min-width: 0; }
.dsha-select-label { flex: none; font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsha-select { flex: 1 1 220px; min-width: 0; height: 34px; padding: 0 10px; border: .5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-md, 10px); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; }
.dsha-session-hint { margin: 0 0 8px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsha-empty-state { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 22px 14px; text-align: center; border: .5px dashed var(--dsw-alias-border-l3); border-radius: 12px; color: var(--dsw-alias-label-tertiary); font-size: 12.5px; line-height: 19px; }
.dsha-empty-title { font-size: 13.5px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsha-loading { display: flex; align-items: center; gap: 8px; padding: 28px 4px; color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 20px; }
.dsha-error-card { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 28px 18px; text-align: center; }
.dsha-error-title { margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsha-error-text { margin: 0; max-width: 56ch; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsha-spinner { display: inline-block; flex: none; width: 12px; height: 12px; border-radius: 50%; corner-shape: round; border: 2px solid color-mix(in srgb, var(--dsw-alias-label-tertiary) 35%, transparent); border-top-color: var(--dsw-alias-label-secondary); animation: dsha-spin .8s linear infinite; }
.dsha-zoom-toast { position: fixed; right: 24px; bottom: 24px; z-index: 1200; pointer-events: none; display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border: .5px solid var(--dsw-alias-border-l2); border-radius: 999px; corner-shape: round; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, .18)); animation: dsha-toast-in .16s ease-out; }
.dsha-btn:focus-visible, .dsha-step:focus-visible, .dsha-hex:focus-visible, .dsha-select:focus-visible, .dsha-range:focus-visible, .dsha-alert-btn:focus-visible { outline: 2px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent); outline-offset: 2px; }
@keyframes dsha-spin { to { transform: rotate(360deg); } }
@keyframes dsha-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .3; } }
@keyframes dsha-toast-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
@media (max-width: 640px) {
  .dsha-color-control { flex-basis: 100%; justify-content: flex-start; padding-left: 40px; }
  .dsha-region-warn { margin-left: 0; }
  .dsha-slider-control { flex-basis: 100%; min-width: 0; }
  .dsha-preview { width: 100%; height: 132px; }
  .dsha-zoom-toast { right: 14px; bottom: 14px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsha-spinner, .dsha-status-saving .dsha-status-dot, .dsha-zoom-toast { animation: none; }
}
`;
    //#endregion

    //#region Client store
    function createAppearanceStore(call, translate) {
      const listeners = new Set();
      let disposed = false;
      let state = {
        phase: "loading",
        error: null,
        data: null,
        images: {},
        imageErrors: {},
        activeSessionId: null,
        zoom: readSavedZoom(),
        zoomNotice: null,
        saving: false,
        saveError: null,
        refreshError: null,
        notice: null,
        busy: null,
      };
      let pendingOps = 0;
      const timers = new Map();
      let opQueue = Promise.resolve();
      let settleSeq = 0;
      let noticeSeq = 0;
      let zoomNoticeSeq = 0;
      let zoomTimer = null;
      let confirmed = null;
      const versions = { colors: 0, opacity: 0 };
      const loadingImages = new Set();

      function isValidServer(server) {
        return isRecord(server) && isRecord(server.colors) && isRecord(server.sessionImages) && isRecord(server.images);
      }

      function referencedImageIds(data) {
        const referenced = new Set();
        if (!isRecord(data)) return referenced;
        if (data.globalImage) referenced.add(data.globalImage);
        for (const imageId of Object.values(data.sessionImages || {})) referenced.add(imageId);
        return referenced;
      }

      function isReferencedImage(data, imageId) {
        return referencedImageIds(data).has(imageId);
      }

      function pruneImages(images, data) {
        const next = {};
        for (const imageId of referencedImageIds(data)) {
          if (images[imageId]) next[imageId] = images[imageId];
        }
        return next;
      }

      function getSnapshot() {
        return state;
      }

      function subscribe(fn) {
        listeners.add(fn);
        return () => { listeners.delete(fn); };
      }

      function emit(patch) {
        if (disposed) return;
        state = Object.assign({}, state, patch);
        for (const fn of Array.from(listeners)) {
          try { fn(); } catch (error) { console.error("dsh-appearance: subscriber failed", error); }
        }
      }

      function isIdle() {
        return pendingOps === 0 && timers.size === 0;
      }

      function setSaving(during) {
        emit({ saving: Boolean(during) });
      }

      function ensureImage(imageId, force) {
        if (disposed || typeof imageId !== "string" || imageId === "") return;
        if (state.images[imageId] || loadingImages.has(imageId)) return;
        if (!force && state.imageErrors[imageId]) return;
        loadingImages.add(imageId);
        let request;
        try {
          request = call("appearance/image", { imageId });
        } catch (error) {
          request = Promise.reject(error);
        }
        Promise.resolve(request).then((result) => {
          loadingImages.delete(imageId);
          if (disposed) return;
          if (!isRecord(result) || typeof result.dataUrl !== "string" || !result.dataUrl.startsWith("data:image/")) {
            throw new Error("invalid image response");
          }
          if (!isReferencedImage(state.data, imageId)) return;
          const nextErrors = Object.assign({}, state.imageErrors);
          delete nextErrors[imageId];
          const nextImages = Object.assign({}, state.images);
          nextImages[imageId] = result.dataUrl;
          emit({ images: nextImages, imageErrors: nextErrors });
        }).catch((error) => {
          loadingImages.delete(imageId);
          if (disposed) return;
          emit({ imageErrors: Object.assign({}, state.imageErrors, { [imageId]: errorMessage(error) }) });
        });
      }

      function ensureNeededImages(data, force) {
        if (!isRecord(data)) return;
        if (data.globalImage) ensureImage(data.globalImage, force);
        const active = state.activeSessionId;
        if (active && data.sessionImages && data.sessionImages[active]) {
          ensureImage(data.sessionImages[active], force);
        }
      }

      function adoptServer(server, options) {
        const force = Boolean(options && options.forceImages);
        const referenced = referencedImageIds(server);
        const nextErrors = force ? {} : Object.assign({}, state.imageErrors);
        if (!force) {
          for (const id of Object.keys(nextErrors)) {
            if (!referenced.has(id)) delete nextErrors[id];
          }
        }
        const nextImages = pruneImages(state.images, server);
        confirmed = server;
        emit({ phase: "ready", error: null, data: server, images: nextImages, imageErrors: nextErrors, refreshError: null });
        ensureNeededImages(server, force);
      }

      function adoptImageFields(server, newImageId, dataUrl) {
        if (!isRecord(server) || !state.data) return;
        const nextImages = Object.assign({}, state.images);
        if (newImageId && dataUrl) nextImages[newImageId] = dataUrl;
        const nextData = Object.assign({}, state.data, {
          revision: server.revision,
          images: isRecord(server.images) ? server.images : state.data.images,
          globalImage: server.globalImage === undefined ? state.data.globalImage : server.globalImage,
          sessionImages: isRecord(server.sessionImages) ? server.sessionImages : state.data.sessionImages,
        });
        const pruned = pruneImages(nextImages, nextData);
        const baseConfirmed = confirmed || state.data;
        confirmed = Object.assign({}, baseConfirmed, {
          revision: nextData.revision,
          images: nextData.images,
          globalImage: nextData.globalImage,
          sessionImages: nextData.sessionImages,
        });
        emit({ data: nextData, images: pruned, refreshError: null });
        ensureNeededImages(nextData, false);
      }

      async function reload() {
        if (disposed) return;
        if (state.saving || state.busy || pendingOps > 0 || timers.size > 0) return;
        if (state.data === null) emit({ phase: "loading", error: null, saveError: null, refreshError: null });
        else emit({ saveError: null, refreshError: null });
        try {
          const server = await call("appearance/state");
          if (!isValidServer(server)) throw new Error("外观设置响应格式无效");
          if (disposed) return;
          adoptServer(server, { forceImages: true });
          emit({ phase: "ready", error: null, saveError: null, refreshError: null });
        } catch (error) {
          if (disposed) return;
          if (state.data === null) emit({ phase: "error", error: errorMessage(error), saveError: null, refreshError: null });
          else emit({ refreshError: errorMessage(error) });
        }
      }

      async function maybeSettle() {
        if (disposed || !isIdle()) return;
        const seq = ++settleSeq;
        let server;
        try {
          server = await call("appearance/state");
          if (!isValidServer(server)) throw new Error("外观设置响应格式无效");
        } catch (error) {
          if (disposed || seq !== settleSeq || !isIdle()) return;
          emit({ saving: false, refreshError: errorMessage(error) });
          return;
        }
        if (disposed || seq !== settleSeq || !isIdle()) return;
        adoptServer(server, { forceImages: false });
        emit({ saving: false, refreshError: null });
      }

      function enqueue(task, options) {
        const opts = options || {};
        const silent = Boolean(opts.silent);
        pendingOps += 1;
        emit({ saving: true });
        const run = opQueue.then(async () => {
          try {
            const result = await task();
            if (!silent) emit({ saveError: null });
            return result;
          } catch (error) {
            if (!silent) {
              const message = errorMessage(error);
              const patch = { saveError: message };
              if (opts.revertField && confirmed && state.data && versions[opts.revertField] === opts.version) {
                const reverted = Object.assign({}, state.data);
                if (opts.revertField === "colors") reverted.colors = Object.assign({}, confirmed.colors);
                else if (opts.revertField === "opacity") reverted.opacity = confirmed.opacity;
                patch.data = reverted;
              }
              emit(patch);
            }
            throw error;
          }
        });
        opQueue = run.then(() => undefined, () => undefined);
        return run.finally(() => {
          pendingOps -= 1;
          void maybeSettle();
        });
      }

      function schedule(key, delay, task) {
        if (disposed) return;
        if (timers.has(key)) clearTimeout(timers.get(key));
        emit({ saving: true, saveError: null, refreshError: null });
        const timer = setTimeout(() => {
          timers.delete(key);
          const version = versions[key];
          void enqueue(task, { silent: false, revertField: key, version }).catch(() => {});
        }, delay);
        timers.set(key, timer);
      }

      function setColor(region, value) {
        if (REGIONS.indexOf(region) < 0 || !state.data) return;
        const normalized = normalizeHex(value);
        if (normalized === null) return;
        const colors = Object.assign({}, state.data.colors, { [region]: normalized });
        versions.colors += 1;
        emit({ data: Object.assign({}, state.data, { colors }), saveError: null, refreshError: null });
        schedule("colors", 140, async () => {
          const latest = state.data;
          if (!latest) return;
          await call("appearance/setColors", { colors: latest.colors });
          if (confirmed) confirmed = Object.assign({}, confirmed, { colors: Object.assign({}, latest.colors) });
        });
      }

      function setOpacity(value) {
        if (!state.data) return;
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return;
        const opacity = Math.round(clamp(numeric, 0, 1) * 100) / 100;
        versions.opacity += 1;
        emit({ data: Object.assign({}, state.data, { opacity }), saveError: null, refreshError: null });
        schedule("opacity", 100, async () => {
          const latest = state.data;
          if (!latest) return;
          await call("appearance/setOpacity", { opacity: latest.opacity });
          if (confirmed) confirmed = Object.assign({}, confirmed, { opacity: latest.opacity });
        });
      }

      function noticeFor(error) {
        if (error && error.name === "PrepError") {
          if (error.code === "unsupported") return translate("error.invalidImage");
          if (error.code === "too-large") return translate("error.imageTooLarge");
          if (error.code === "file-too-large") return translate("error.fileTooLarge");
          if (error.code === "decode") return translate("error.imageDecode");
        }
        return translate("error.image", { message: errorMessage(error) });
      }

      async function uploadImageFor(target, sessionId, file) {
        if (disposed || !state.data || state.busy) return;
        if (target === "session" && (typeof sessionId !== "string" || sessionId === "")) {
          emit({ notice: { id: ++noticeSeq, message: translate("error.sessionRequired") } });
          return;
        }
        emit({
          busy: { scope: target, sessionId: target === "session" ? sessionId : null, action: "upload" },
          notice: null,
        });
        let prepared;
        try {
          prepared = await prepareImageFile(file);
        } catch (error) {
          if (disposed) return;
          emit({ busy: null, notice: { id: ++noticeSeq, message: noticeFor(error) } });
          return;
        }
        if (disposed) return;
        try {
          await enqueue(async () => {
            const uploaded = await call("appearance/upload", prepared);
            if (!isRecord(uploaded) || !isRecord(uploaded.image) || typeof uploaded.image.id !== "string") {
              throw new Error("invalid upload response");
            }
            const imageId = uploaded.image.id;
            const server = target === "global"
              ? await call("appearance/setGlobalImage", { imageId })
              : await call("appearance/setSessionImage", { sessionId, imageId });
            adoptImageFields(server, imageId, uploaded.dataUrl);
            return server;
          }, { silent: true });
          if (disposed) return;
          emit({ busy: null });
        } catch (error) {
          if (disposed) return;
          emit({ busy: null, notice: { id: ++noticeSeq, message: noticeFor(error) } });
        }
      }

      async function removeImage(target, sessionId) {
        if (disposed || !state.data || state.busy) return;
        if (target === "session" && (typeof sessionId !== "string" || sessionId === "")) {
          emit({ notice: { id: ++noticeSeq, message: translate("error.sessionRequired") } });
          return;
        }
        emit({
          busy: { scope: target, sessionId: target === "session" ? sessionId : null, action: "remove" },
          notice: null,
        });
        try {
          await enqueue(async () => {
            const server = target === "global"
              ? await call("appearance/setGlobalImage", { imageId: null })
              : await call("appearance/setSessionImage", { sessionId, imageId: null });
            adoptImageFields(server);
            return server;
          }, { silent: true });
          if (disposed) return;
          emit({ busy: null });
        } catch (error) {
          if (disposed) return;
          emit({ busy: null, notice: { id: ++noticeSeq, message: noticeFor(error) } });
        }
      }

      function dismissNotice() {
        emit({ notice: null });
      }

      function retryImage(imageId) {
        if (typeof imageId !== "string") return;
        const nextErrors = Object.assign({}, state.imageErrors);
        delete nextErrors[imageId];
        emit({ imageErrors: nextErrors });
        ensureImage(imageId, true);
      }

      function setActiveSession(sessionId) {
        const next = typeof sessionId === "string" && sessionId !== "" ? sessionId : null;
        if (next === state.activeSessionId) return;
        emit({ activeSessionId: next });
        if (next && state.data && state.data.sessionImages[next]) {
          ensureImage(state.data.sessionImages[next], false);
        }
      }

      function setZoom(value, source) {
        const zoom = clampZoom(value);
        const announce = source === "wheel" || source === "keyboard";
        const patch = { zoom };
        if (announce) patch.zoomNotice = { id: ++zoomNoticeSeq, zoom };
        emit(patch);
        persistZoom(zoom);
        if (announce) {
          if (zoomTimer !== null) clearTimeout(zoomTimer);
          const noticeId = patch.zoomNotice.id;
          zoomTimer = setTimeout(() => {
            zoomTimer = null;
            if (!disposed && state.zoomNotice && state.zoomNotice.id === noticeId) emit({ zoomNotice: null });
          }, 1200);
        }
      }

      function adjustZoom(delta) {
        setZoom(state.zoom + delta, "wheel");
      }

      function dispose() {
        disposed = true;
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
        if (zoomTimer !== null) {
          clearTimeout(zoomTimer);
          zoomTimer = null;
        }
        listeners.clear();
      }

      return {
        getSnapshot,
        subscribe,
        reload,
        setActiveSession,
        setColor,
        setOpacity,
        uploadImageFor,
        removeImage,
        ensureImage,
        retryImage,
        dismissNotice,
        setZoom,
        adjustZoom,
        dispose,
      };
    }
    //#endregion

    //#region React helpers and components
    function useStoreValue(store) {
      const [snap, setSnap] = useState(() => store.getSnapshot());
      useEffect(() => {
        setSnap(store.getSnapshot());
        return store.subscribe(() => setSnap(store.getSnapshot()));
      }, [store]);
      return snap;
    }

    function useAliveFlag() {
      const ref = useRef(true);
      useEffect(() => {
        ref.current = true;
        return () => { ref.current = false; };
      }, []);
      return ref;
    }

    function AppearanceGlyph(props) {
      const size = (props && props.size) || 16;
      return h("svg", {
        width: size, height: size, viewBox: "0 0 24 24", fill: "none",
        "aria-hidden": true, focusable: "false", style: { display: "block", flex: "none" },
      },
        h("path", {
          d: "M12 3.2c4.9 0 8.8 3.4 8.8 7.6 0 2.6-1.9 4.3-4.2 4.3h-1.3c-1 0-1.8.8-1.8 1.8 0 .5.2.9.4 1.3.3.5.5 1 .5 1.5 0 1.1-.9 1.9-2.2 1.9-4.9 0-8.8-4-8.8-9.1S7.1 3.2 12 3.2Z",
          stroke: "currentColor", strokeWidth: "1.5", strokeLinejoin: "round",
        }),
        h("circle", { cx: "7.7", cy: "11.4", r: "1.15", fill: "currentColor" }),
        h("circle", { cx: "10.2", cy: "7.8", r: "1.15", fill: "currentColor" }),
        h("circle", { cx: "14.4", cy: "7.8", r: "1.15", fill: "currentColor" }),
        h("circle", { cx: "16.9", cy: "11.1", r: "1.15", fill: "currentColor" }),
      );
    }

    function SectionIcon(props) {
      return h(AppearanceGlyph, { size: (props && props.size) || 16 });
    }

    function Spinner() {
      return h("span", { className: "dsha-spinner", "aria-hidden": true });
    }

    function StatusBadge(props) {
      const { kind, text } = props;
      return h("span", { className: "dsha-status dsha-status-" + kind, role: "status", "aria-live": "polite" },
        h("span", { className: "dsha-status-dot", "aria-hidden": true }),
        h("span", { className: "dsha-status-text" }, text));
    }

    function ColorRow(props) {
      const { index, region, name, desc, value, fallback, textColor, t, onChange, onClear } = props;
      const [draft, setDraft] = useState(value || fallback);
      const [invalid, setInvalid] = useState(false);
      const editedRef = useRef(false);
      const textId = useRef(nextId("dsha-color-text")).current;
      const hintId = useRef(nextId("dsha-color-hint")).current;
      const warnId = useRef(nextId("dsha-color-warn")).current;

      useEffect(() => {
        setDraft(value || fallback);
        setInvalid(false);
        editedRef.current = false;
      }, [value, fallback]);

      const commitText = () => {
        if (!editedRef.current && value === "") {
          setDraft(fallback);
          setInvalid(false);
          return;
        }
        const normalized = normalizeHex(draft);
        if (normalized === "") {
          setInvalid(false);
          setDraft(fallback);
          editedRef.current = false;
          if (value !== "") onClear();
          return;
        }
        if (normalized === null) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        setDraft(normalized);
        editedRef.current = false;
        if (normalized !== value) onChange(normalized);
      };

      const onTextChange = (event) => {
        const raw = event.currentTarget.value;
        setDraft(raw);
        editedRef.current = true;
        const normalized = normalizeHex(raw);
        if (normalized === null) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        // Commit full six-digit values while typing; three-digit shorthand waits for blur.
        if (normalized !== "" && /^#[0-9a-f]{6}$/i.test(raw.trim())) {
          onChange(normalized);
        }
      };

      const onTextKeyDown = (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commitText();
        } else if (event.key === "Escape") {
          setDraft(value || fallback);
          setInvalid(false);
          editedRef.current = false;
        }
      };

      const onPick = (event) => {
        const normalized = normalizeHex(event.currentTarget.value);
        if (!normalized) return;
        setDraft(normalized);
        setInvalid(false);
        editedRef.current = false;
        onChange(normalized);
      };

      const ratio = value ? contrastRatio(value, textColor) : null;
      const lowContrast = ratio !== null && ratio < 4.5;
      const titleId = "dsha-color-title-" + region;
      const describedBy = [invalid ? hintId : null, lowContrast ? warnId : null].filter(Boolean).join(" ") || undefined;

      return h("div", { className: "dsha-color-row", "data-region": region },
        h("span", { className: "dsha-region-num", "aria-hidden": true }, String(index)),
        h("div", { className: "dsha-region-text" },
          h("div", { className: "dsha-region-title" },
            h("span", { id: titleId }, name),
            !value ? h("span", { className: "dsha-badge" }, t("region.followTheme")) : null),
          h("div", { className: "dsha-region-desc" }, desc)),
        h("div", { className: "dsha-color-control" },
          h("span", { className: "dsha-swatch" },
            h("input", {
              type: "color",
              value: value || fallback,
              "aria-label": t("region.pickLabel", { name }),
              onChange: onPick,
            })),
          h("input", {
            id: textId,
            className: "dsha-hex",
            type: "text",
            value: draft,
            maxLength: 7,
            spellCheck: false,
            autoComplete: "off",
            "aria-label": t("region.hexLabel", { name }),
            "aria-invalid": invalid || undefined,
            "aria-describedby": describedBy,
            title: invalid ? t("region.invalidHex") : undefined,
            onChange: onTextChange,
            onBlur: commitText,
            onKeyDown: onTextKeyDown,
            onFocus: (event) => event.currentTarget.select(),
          }),
          h("button", {
            type: "button",
            className: "dsha-btn dsha-btn-ghost dsha-btn-sm",
            disabled: !value && !invalid && draft === (value || fallback),
            onClick: () => {
              setInvalid(false);
              setDraft(fallback);
              editedRef.current = false;
              if (value) onClear();
            },
          }, t("region.reset"))),
        invalid ? h("span", { className: "dsha-region-warn", id: hintId }, t("region.invalidHex")) : null,
        lowContrast ? h("span", { className: "dsha-region-warn", id: warnId, role: "note" }, t("region.contrastWarn", { ratio: ratio.toFixed(1) })) : null,
      );
    }

    function ImagePreview(props) {
      const { meta, url, error, color, opacity, fallbackHex, t, loading, onRetry, emptyLabel } = props;
      const label = meta ? meta.name : (emptyLabel || t("image.previewLabel"));
      if (!meta) {
        return h("div", { className: "dsha-preview", "aria-label": label, role: "img" },
          h("div", { className: "dsha-preview-empty" },
            h(AppearanceGlyph, { size: 24 }),
            h("span", null, label)));
      }
      if (url) {
        return h("div", {
          className: "dsha-preview",
          role: "img",
          "aria-label": label,
          style: previewStyle(color, opacity, url, fallbackHex),
        });
      }
      if (error) {
        return h("div", { className: "dsha-preview" },
          h("div", { className: "dsha-preview-empty" },
            h("span", null, t("image.loadFailed")),
            onRetry ? h("button", { type: "button", className: "dsha-btn dsha-btn-ghost dsha-btn-sm", onClick: onRetry }, t("action.retry")) : null));
      }
      return h("div", { className: "dsha-preview", role: "img", "aria-label": t("image.loading") + ": " + label },
        h("div", { className: "dsha-preview-empty" },
          loading ? h(Spinner) : null,
          h("span", null, t("image.loading"))));
    }

    function ImageActions(props) {
      const { hasImage, busyAction, t, onChoose, onRemove, disabled, chooseLabel, replaceLabel, removeLabel } = props;
      return h("div", { className: "dsha-image-actions" },
        h("button", {
          type: "button",
          className: "dsha-btn " + (hasImage ? "dsha-btn-outline" : "dsha-btn-primary"),
          disabled: disabled || Boolean(busyAction),
          onClick: onChoose,
        }, busyAction === "upload" ? h(Spinner) : null,
          busyAction === "upload" ? t("image.uploading") : (hasImage ? replaceLabel : chooseLabel)),
        hasImage ? h("button", {
          type: "button",
          className: "dsha-btn dsha-btn-ghost dsha-btn-danger",
          disabled: disabled || Boolean(busyAction),
          onClick: onRemove,
        }, busyAction === "remove" ? h(Spinner) : null,
          busyAction === "remove" ? t("image.removing") : removeLabel) : null,
      );
    }

    function SettingsPage(props) {
      const { store, setFontSize, themeAvailable, useTheme, useSessions } = props;
      const t = props.t || props.translate || ((key) => key);
      const snap = useStoreValue(store);
      const alive = useAliveFlag();
      const useThemeHook = typeof useTheme === "function" ? useTheme : null;
      const useSessionsHook = typeof useSessions === "function" ? useSessions : null;
      const themeSnap = useThemeHook ? useThemeHook((value) => value) : null;
      const sessionsSnap = useSessionsHook ? useSessionsHook((value) => value) : null;
      const [targetId, setTargetId] = useState(null);
      const manualTarget = useRef(false);
      const [fontError, setFontError] = useState(null);
      const globalInput = useRef(null);
      const sessionInput = useRef(null);

      const scheme = themeSnap && themeSnap.active && themeSnap.active.colorScheme === "dark" ? "dark" : "light";
      const labelColor = readCssColor("--dsw-alias-label-primary", scheme === "dark" ? "#f5f6f7" : "#17191d");
      const fallbacks = {
        chat: readCssColor("--dsw-alias-bg-base", scheme === "dark" ? "#1b1c1e" : "#ffffff"),
        sidebar: readCssColor("--dsw-specific-sidebar-fill", scheme === "dark" ? "#151618" : "#f7f8fa"),
        settings: readCssColor("--dsw-alias-bg-layer-2", scheme === "dark" ? "#232428" : "#ffffff"),
      };

      const sessionRows = useMemo(() => {
        if (!sessionsSnap || !isRecord(sessionsSnap.byId)) return [];
        const byId = sessionsSnap.byId;
        const currentId = Object.values(byId).find((row) => row && (row.retainedBy && row.retainedBy.mainView ? row.retainedBy.mainView : 0) > 0)?.id || null;
        const ids = Array.isArray(sessionsSnap.ids)
          ? sessionsSnap.ids.filter((id) => typeof id === "string" && isRecord(byId[id]))
          : Object.keys(byId);
        const rows = ids.map((id) => byId[id]);
        if (currentId && isRecord(byId[currentId]) && !rows.some((row) => row.id === currentId)) rows.unshift(byId[currentId]);
        const filtered = rows.filter((row) => row && typeof row.id === "string"
          && (row.id === currentId || (!row.blank && row.origin !== "subagent" && row.origin !== "side")));
        filtered.sort((a, b) => {
          if (a.id === currentId && b.id !== currentId) return -1;
          if (b.id === currentId && a.id !== currentId) return 1;
          return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
        });
        return filtered.slice(0, SESSION_OPTION_LIMIT);
      }, [sessionsSnap]);

      const currentSessionId = useMemo(() => {
        if (!sessionsSnap || !isRecord(sessionsSnap.byId)) return null;
        const found = Object.values(sessionsSnap.byId).find((row) => row && (row.retainedBy && row.retainedBy.mainView ? row.retainedBy.mainView : 0) > 0);
        return found ? found.id : null;
      }, [sessionsSnap]);

      const sessionLimited = useMemo(() => {
        if (!sessionsSnap || !isRecord(sessionsSnap.byId)) return false;
        const byId = sessionsSnap.byId;
        const currentId = currentSessionId;
        let count = 0;
        const ids = Array.isArray(sessionsSnap.ids) ? sessionsSnap.ids : Object.keys(byId);
        for (const id of ids) {
          const row = byId[id];
          if (!row || typeof row.id !== "string") continue;
          if (row.id === currentId || (!row.blank && row.origin !== "subagent" && row.origin !== "side")) count += 1;
        }
        return count > SESSION_OPTION_LIMIT;
      }, [sessionsSnap, currentSessionId]);

      useEffect(() => {
        if (sessionRows.length === 0) {
          manualTarget.current = false;
          setTargetId(null);
          return;
        }
        const stillThere = targetId !== null && sessionRows.some((row) => row.id === targetId);
        if (!manualTarget.current || !stillThere) {
          if (!stillThere) manualTarget.current = false;
          const preferred = currentSessionId && sessionRows.some((row) => row.id === currentSessionId) ? currentSessionId : sessionRows[0].id;
          if (preferred !== targetId) setTargetId(preferred);
        }
      }, [sessionRows, currentSessionId, targetId]);

      const data = snap.data;
      const globalId = data ? data.globalImage : null;
      const targetImageId = data && targetId && data.sessionImages ? data.sessionImages[targetId] || null : null;
      const globalMeta = data && globalId && data.images ? data.images[globalId] : null;
      const targetMeta = data && targetImageId && data.images ? data.images[targetImageId] : null;
      const globalUrl = globalId ? snap.images[globalId] : null;
      const targetUrl = targetImageId ? snap.images[targetImageId] : null;

      useEffect(() => {
        if (globalId) store.ensureImage(globalId);
      }, [globalId, store]);
      useEffect(() => {
        if (targetImageId) store.ensureImage(targetImageId);
      }, [targetImageId, store]);

      if (snap.phase === "loading" && !data) {
        return h("div", { className: "dsha-page" },
          h("div", { className: "dsha-loading" }, h(Spinner), h("span", null, t("status.loading"))));
      }

      if (snap.phase === "error" && !data) {
        return h("div", { className: "dsha-page" },
          h("section", { className: "dsha-card dsha-error-card" },
            h("h2", { className: "dsha-error-title" }, t("status.loadFailed")),
            h("p", { className: "dsha-error-text" }, t("error.load", { message: snap.error || "" })),
            h("button", { type: "button", className: "dsha-btn dsha-btn-primary", onClick: () => { void store.reload(); } }, t("action.retry"))));
      }

      if (!data) return null;

      let statusKind = "saved";
      let statusKey = "status.saved";
      if (snap.busy) { statusKind = "saving"; statusKey = "status.imageBusy"; }
      else if (snap.saving) { statusKind = "saving"; statusKey = "status.saving"; }
      else if (snap.saveError) { statusKind = "error"; statusKey = "status.failed"; }
      else if (snap.notice) { statusKind = "error"; statusKey = "status.imageFailed"; }
      else if (snap.refreshError) { statusKind = "error"; statusKey = "status.refreshFailed"; }

      const busyGlobal = snap.busy && snap.busy.scope === "global" ? snap.busy.action : null;
      const busySession = snap.busy && snap.busy.scope === "session" && snap.busy.sessionId === targetId ? snap.busy.action : null;
      const anyBusy = Boolean(snap.busy);
      const opacity = typeof data.opacity === "number" ? data.opacity : 0.35;
      const hasAnyImage = Boolean(globalId || (data.sessionImages && Object.keys(data.sessionImages).length > 0));
      const fontPx = themeSnap && themeSnap.fontSizes ? themeSnap.fontSizes.text : 14;
      const canChangeFont = Boolean(themeAvailable && setFontSize && themeSnap);
      const zoomPercent = Math.round(snap.zoom * 100);
      const targetSession = targetId ? sessionRows.find((row) => row.id === targetId) || null : null;
      const targetLabel = targetSession ? sessionOptionTitle(targetSession) : "";
      const targetIsCurrent = targetId !== null && targetId === currentSessionId;

      const colors = data.colors || { chat: "", sidebar: "", settings: "" };
      const regionItems = [
        { index: 1, region: "chat", name: t("region.chat.name"), desc: t("region.chat.desc") },
        { index: 2, region: "sidebar", name: t("region.sidebar.name"), desc: t("region.sidebar.desc") },
        { index: 3, region: "settings", name: t("region.settings.name"), desc: t("region.settings.desc") },
      ];

      const chooseGlobal = () => { if (!anyBusy && globalInput.current) globalInput.current.click(); };
      const chooseSession = () => { if (!anyBusy && targetId && sessionInput.current) sessionInput.current.click(); };
      const onGlobalFile = (event) => {
        const file = event.currentTarget.files && event.currentTarget.files[0];
        event.currentTarget.value = "";
        if (file) void store.uploadImageFor("global", null, file);
      };
      const onSessionFile = (event) => {
        const file = event.currentTarget.files && event.currentTarget.files[0];
        const chosenFor = targetId;
        event.currentTarget.value = "";
        if (file && chosenFor) void store.uploadImageFor("session", chosenFor, file);
      };
      const changeFont = (next) => {
        if (!canChangeFont) return;
        try {
          setFontSize(clamp(Math.round(next), FONT_MIN, FONT_MAX));
          setFontError(null);
        } catch (error) {
          if (alive.current) setFontError(errorMessage(error));
        }
      };
      const changeZoom = (next) => {
        store.setZoom(Number(next) / 100, "settings");
      };
      const retrySave = () => { void store.reload(); };
      const reloadDisabled = snap.saving || Boolean(snap.busy);
      const alerts = [];
      if (snap.saveError) {
        alerts.push(h("div", { key: "save", className: "dsha-alert", role: "alert" },
          h("span", { className: "dsha-alert-text" }, t("error.save", { message: snap.saveError })),
          h("button", { type: "button", className: "dsha-alert-btn", disabled: reloadDisabled, onClick: retrySave }, t("action.reload"))));
      }
      if (snap.refreshError) {
        alerts.push(h("div", { key: "refresh", className: "dsha-alert", role: "alert" },
          h("span", { className: "dsha-alert-text" }, t("error.refresh", { message: snap.refreshError })),
          h("button", { type: "button", className: "dsha-alert-btn", disabled: reloadDisabled, onClick: retrySave }, t("action.reload"))));
      }
      if (snap.notice) {
        alerts.push(h("div", { key: "notice", className: "dsha-alert", role: "alert" },
          h("span", { className: "dsha-alert-text" }, snap.notice.message),
          h("button", { type: "button", className: "dsha-alert-btn", onClick: () => store.dismissNotice() }, t("action.dismiss"))));
      }

      return h("div", { className: "dsha-page" },
        h("div", { className: "dsha-header-card" },
          h("div", { className: "dsha-header-text" },
            h("h1", { className: "dsha-title" }, t("page.title")),
            h("p", { className: "dsha-lead" }, t("page.desc"))),
          h(StatusBadge, { kind: statusKind, text: t(statusKey) })),

        alerts.length > 0 ? h("div", { className: "dsha-alert-stack" }, alerts) : null,

        h("section", { className: "dsha-card" },
          h("div", { className: "dsha-card-head" },
            h("h2", { className: "dsha-card-title" }, t("section.colors.title")),
            h("p", { className: "dsha-card-desc" }, t("section.colors.desc"))),
          h("div", { className: "dsha-section-body" },
            regionItems.map((item) => h(ColorRow, {
              key: item.region,
              index: item.index,
              region: item.region,
              name: item.name,
              desc: item.desc,
              value: colors[item.region] || "",
              fallback: fallbacks[item.region],
              textColor: labelColor,
              t,
              onChange: (next) => store.setColor(item.region, next),
              onClear: () => store.setColor(item.region, ""),
            })))),

        h("section", { className: "dsha-card", "aria-busy": busyGlobal === "upload" || busyGlobal === "remove" ? "true" : undefined },
          h("div", { className: "dsha-card-head" },
            h("h2", { className: "dsha-card-title" }, t("section.global.title")),
            h("p", { className: "dsha-card-desc" }, t("section.global.desc"))),
          h("div", { className: "dsha-section-body" },
            h("div", { className: "dsha-image-row" },
              h(ImagePreview, {
                meta: globalMeta,
                url: globalUrl,
                error: globalId ? snap.imageErrors[globalId] : null,
                color: colors.chat,
                opacity,
                fallbackHex: fallbacks.chat,
                t,
                emptyLabel: t("image.empty"),
                loading: Boolean(globalId) && !globalUrl && !snap.imageErrors[globalId],
                onRetry: globalId ? () => store.retryImage(globalId) : null,
              }),
              h("div", { className: "dsha-image-info" },
                h("div", { className: "dsha-image-name" }, globalMeta ? globalMeta.name : t("image.empty")),
                globalMeta ? h("div", { className: "dsha-image-meta" }, t("image.meta", { width: globalMeta.width, height: globalMeta.height, size: formatBytes(globalMeta.bytes) })) : null,
                h("div", { className: "dsha-image-hint" }, t("image.emptyHint")),
                h(ImageActions, {
                  hasImage: Boolean(globalId),
                  busyAction: busyGlobal,
                  t,
                  disabled: anyBusy,
                  chooseLabel: t("image.choose"),
                  replaceLabel: t("image.replace"),
                  removeLabel: t("image.remove"),
                  onChoose: chooseGlobal,
                  onRemove: () => { void store.removeImage("global", null); },
                }))),
            h("input", {
              ref: globalInput, type: "file", accept: "image/png,image/jpeg,image/webp",
              className: "dsha-hidden-input", style: { display: "none" },
              tabIndex: -1, "aria-hidden": true, onChange: onGlobalFile,
            }),
            h("div", { className: "dsha-slider-row" },
              h("div", { className: "dsha-slider-text" },
                h("div", { className: "dsha-slider-title" }, t("section.opacity.title")),
                h("div", { className: "dsha-slider-desc" }, t("section.opacity.desc")),
                !hasAnyImage ? h("div", { className: "dsha-slider-desc", role: "note" }, t("opacity.emptyHint")) : null),
              h("div", { className: "dsha-slider-control" },
                h("input", {
                  className: "dsha-range", type: "range", min: 0, max: 100, step: 1,
                  value: Math.round(opacity * 100),
                  disabled: !hasAnyImage,
                  "aria-label": t("opacity.label"),
                  "aria-valuetext": Math.round(opacity * 100) + "%",
                  onChange: (event) => store.setOpacity(Number(event.currentTarget.value) / 100),
                }),
                h("span", { className: "dsha-value" }, Math.round(opacity * 100) + "%"))))),

        h("section", { className: "dsha-card", "aria-busy": busySession ? "true" : undefined },
          h("div", { className: "dsha-card-head" },
            h("h2", { className: "dsha-card-title" }, t("section.session.title")),
            h("p", { className: "dsha-card-desc" }, t("section.session.desc"))),
          sessionRows.length === 0
            ? h("div", { className: "dsha-section-body" },
              h("div", { className: "dsha-empty-state" },
                h("span", { className: "dsha-empty-title" }, t("session.noSessions")),
                h("span", null, t("session.noSessionsHint"))))
            : h("div", { className: "dsha-section-body" },
              hasAnyImage ? h("p", { className: "dsha-session-hint" }, t("session.opacityHint")) : null,
              h("div", { className: "dsha-select-row" },
                h("label", { className: "dsha-select-label", htmlFor: "dsha-session-select" }, t("session.targetLabel")),
                h("select", {
                  id: "dsha-session-select",
                  className: "dsha-select",
                  value: targetId || "",
                  disabled: anyBusy,
                  onChange: (event) => {
                    manualTarget.current = true;
                    store.dismissNotice();
                    setTargetId(event.currentTarget.value || null);
                  },
                }, sessionRows.map((row) => h("option", { key: row.id, value: row.id },
                  t("session.option", {
                    title: sessionOptionTitle(row),
                    current: row.id === currentSessionId ? t("session.optionCurrent") : "",
                  })))),
                targetIsCurrent ? h("span", { className: "dsha-badge" }, t("session.current")) : null),
              sessionLimited ? h("p", { className: "dsha-session-hint", role: "note" }, t("session.limitHint")) : null,
              h("div", { className: "dsha-image-row" },
                h(ImagePreview, {
                  meta: targetMeta,
                  url: targetUrl,
                  error: targetImageId ? snap.imageErrors[targetImageId] : null,
                  color: colors.chat,
                  opacity,
                  fallbackHex: fallbacks.chat,
                  t,
                  emptyLabel: t("image.sessionEmpty"),
                  loading: Boolean(targetImageId) && !targetUrl && !snap.imageErrors[targetImageId],
                  onRetry: targetImageId ? () => store.retryImage(targetImageId) : null,
                }),
                h("div", { className: "dsha-image-info" },
                  h("div", { className: "dsha-image-name", title: targetLabel }, targetMeta ? targetMeta.name : (globalId ? t("session.imageInherit") : t("session.imageNone"))),
                  targetMeta ? h("div", { className: "dsha-image-meta" }, t("image.meta", { width: targetMeta.width, height: targetMeta.height, size: formatBytes(targetMeta.bytes) })) : null,
                  targetImageId ? h("div", { className: "dsha-image-hint" }, t("session.removeHint")) : null,
                  h(ImageActions, {
                    hasImage: Boolean(targetImageId),
                    busyAction: busySession,
                    t,
                    disabled: !targetId || anyBusy,
                    chooseLabel: t("session.choose"),
                    replaceLabel: t("session.replace"),
                    removeLabel: t("session.remove"),
                    onChoose: chooseSession,
                    onRemove: () => { if (targetId) void store.removeImage("session", targetId); },
                  }))),
              h("input", {
                ref: sessionInput, type: "file", accept: "image/png,image/jpeg,image/webp",
                className: "dsha-hidden-input", style: { display: "none" },
                tabIndex: -1, "aria-hidden": true, onChange: onSessionFile,
              }))),

        h("section", { className: "dsha-card" },
          h("div", { className: "dsha-card-head" },
            h("h2", { className: "dsha-card-title" }, t("section.type.title")),
            h("p", { className: "dsha-card-desc" }, t("section.type.desc"))),
          h("div", { className: "dsha-section-body" },
            h("div", { className: "dsha-slider-row" },
              h("div", { className: "dsha-slider-text" },
                h("div", { className: "dsha-slider-title" }, t("font.label")),
                h("div", { className: "dsha-slider-desc" }, t("font.desc")),
                !canChangeFont ? h("div", { className: "dsha-slider-desc", role: "note" }, t("font.unavailable")) : null,
                fontError ? h("div", { className: "dsha-slider-desc", role: "alert" }, t("font.error", { message: fontError })) : null),
              h("div", { className: "dsha-slider-control" },
                h("button", {
                  type: "button", className: "dsha-step", "aria-label": t("font.decrease"),
                  disabled: !canChangeFont || fontPx <= FONT_MIN,
                  onClick: () => changeFont(fontPx - 1),
                }, "−"),
                h("input", {
                  className: "dsha-range", type: "range", min: FONT_MIN, max: FONT_MAX, step: 1,
                  value: clamp(fontPx, FONT_MIN, FONT_MAX),
                  disabled: !canChangeFont,
                  "aria-label": t("font.label"),
                  "aria-valuetext": t("font.value", { px: fontPx }),
                  onChange: (event) => changeFont(Number(event.currentTarget.value)),
                }),
                h("button", {
                  type: "button", className: "dsha-step", "aria-label": t("font.increase"),
                  disabled: !canChangeFont || fontPx >= FONT_MAX,
                  onClick: () => changeFont(fontPx + 1),
                }, "+"),
                h("span", { className: "dsha-value" }, t("font.value", { px: fontPx })))),
            h("div", { className: "dsha-slider-row" },
              h("div", { className: "dsha-slider-text" },
                h("div", { className: "dsha-slider-title-row" },
                  h("div", { className: "dsha-slider-title" }, t("zoom.label")),
                  h("button", {
                    type: "button", className: "dsha-btn dsha-btn-ghost dsha-btn-sm",
                    disabled: zoomPercent === 100,
                    onClick: () => store.setZoom(1, "settings"),
                  }, t("zoom.reset"))),
                h("div", { className: "dsha-slider-desc" }, t("zoom.desc"))),
              h("div", { className: "dsha-slider-control" },
                h("button", {
                  type: "button", className: "dsha-step", "aria-label": t("zoom.decrease"),
                  disabled: snap.zoom <= ZOOM_MIN,
                  onClick: () => store.setZoom(snap.zoom - ZOOM_STEP, "settings"),
                }, "−"),
                h("input", {
                  className: "dsha-range", type: "range", min: Math.round(ZOOM_MIN * 100), max: Math.round(ZOOM_MAX * 100), step: 5,
                  value: zoomPercent,
                  "aria-label": t("zoom.label"),
                  "aria-valuetext": t("zoom.value", { percent: zoomPercent }),
                  onChange: (event) => changeZoom(Number(event.currentTarget.value)),
                }),
                h("button", {
                  type: "button", className: "dsha-step", "aria-label": t("zoom.increase"),
                  disabled: snap.zoom >= ZOOM_MAX,
                  onClick: () => store.setZoom(snap.zoom + ZOOM_STEP, "settings"),
                }, "+"),
                h("span", { className: "dsha-value" }, t("zoom.value", { percent: zoomPercent })))))));
    }

    function ZoomToast(props) {
      const snap = useStoreValue(props.store);
      const t = props.t || props.translate || ((key) => key);
      const useDocumentPortal = props.useDocumentPortal;
      const Portal = typeof useDocumentPortal === "function" ? useDocumentPortal() : null;
      if (!snap.zoomNotice) return null;
      const toast = h("div", { className: "dsha-zoom-toast", role: "status", "aria-live": "polite", style: { pointerEvents: "none" } },
        t("zoom.toast", { percent: Math.round(snap.zoomNotice.zoom * 100) }));
      return Portal ? h(Portal, null, toast) : toast;
    }
    //#endregion

    //#region module entry
    const inject = ["slots", "locale", "connection", "theme"];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en, ja: en, es: en, fr: en, de: en, ru: en, pt: en }), "dsh-appearance: dictionaries");
      const boundT = ctx.locale.bind(NS);
      const connection = ctx.get("connection");
      if (!connection || !connection.rpc) {
        throw new Error("dsh-appearance: connection service is unavailable");
      }
      const call = makeCall(connection.rpc);
      const theme = ctx.get("theme");
      const store = createAppearanceStore(call, boundT);

      const staticStyle = document.createElement("style");
      staticStyle.setAttribute("data-dsh-appearance", "styles");
      staticStyle.textContent = CSS;
      document.head.appendChild(staticStyle);
      const varsStyle = document.createElement("style");
      varsStyle.setAttribute("data-dsh-appearance", "variables");
      document.head.appendChild(varsStyle);
      const imageStyle = document.createElement("style");
      imageStyle.setAttribute("data-dsh-appearance", "images");
      document.head.appendChild(imageStyle);

      let overrideDisposer = null;
      let lastTokenKey = null;
      let lastVarsCss = null;
      let lastImageState = null;
      let wheelAccum = 0;

      function syncTheme() {
        const data = store.getSnapshot().data;
        const colors = data && data.colors ? data.colors : {};
        const tokens = {};
        if (colors.chat) tokens["--dsw-alias-bg-base"] = { light: colors.chat, dark: colors.chat };
        if (colors.sidebar) tokens["--dsw-specific-sidebar-fill"] = { light: colors.sidebar, dark: colors.sidebar };
        const key = JSON.stringify(tokens);
        if (key === lastTokenKey) return;
        lastTokenKey = key;
        if (overrideDisposer) {
          try { overrideDisposer(); } catch (error) { /* ignore */ }
          overrideDisposer = null;
        }
        if (Object.keys(tokens).length > 0 && theme && typeof theme.overrideTokens === "function") {
          try {
            overrideDisposer = theme.overrideTokens(SOURCE, tokens);
          } catch (error) {
            console.error("dsh-appearance: theme override failed", error);
          }
        }
      }

      function syncDom() {
        const snap = store.getSnapshot();
        const root = document.documentElement;
        root.setAttribute("data-dsh-appearance", "");
        root.style.zoom = snap.zoom === 1 ? "" : String(snap.zoom);
        const data = snap.data;
        const active = snap.activeSessionId;
        const varsCss = buildVarsCss(data);
        if (varsCss !== lastVarsCss) {
          lastVarsCss = varsCss;
          varsStyle.textContent = varsCss;
        }
        const globalId = data ? data.globalImage : null;
        const sessionImageId = active && data && data.sessionImages ? data.sessionImages[active] || null : null;
        const hasGlobalUrl = Boolean(globalId && snap.images[globalId]);
        const hasSessionUrl = Boolean(sessionImageId && snap.images[sessionImageId]);
        const previous = lastImageState;
        const imagesChanged = !previous
          || previous.globalId !== globalId
          || previous.sessionImageId !== sessionImageId
          || previous.activeSessionId !== active
          || previous.hasGlobalUrl !== hasGlobalUrl
          || previous.hasSessionUrl !== hasSessionUrl
          || previous.imagesRef !== snap.images;
        if (imagesChanged) {
          lastImageState = { globalId, sessionImageId, activeSessionId: active, hasGlobalUrl, hasSessionUrl, imagesRef: snap.images };
          imageStyle.textContent = buildImageCss(data, snap.images, active);
        }
        syncTheme();
      }

      const unsubscribe = store.subscribe(syncDom);
      ctx.effect(() => () => {
        unsubscribe();
        store.dispose();
        if (overrideDisposer) {
          try { overrideDisposer(); } catch (error) { /* ignore */ }
          overrideDisposer = null;
        }
        staticStyle.remove();
        varsStyle.remove();
        imageStyle.remove();
        const root = document.documentElement;
        root.removeAttribute("data-dsh-appearance");
        root.style.removeProperty("zoom");
      }, "dsh-appearance: styles and runtime");

      function readActiveSession() {
        try {
          const el = document.querySelector('[data-conversation-content][data-conversation-variant="main"][data-conversation-session]');
          return el ? el.getAttribute("data-conversation-session") : null;
        } catch (error) {
          return null;
        }
      }

      ctx.effect(() => {
        const target = document.getElementById("root") || document.body;
        let scheduled = null;
        const refresh = () => {
          scheduled = null;
          store.setActiveSession(readActiveSession());
        };
        const schedule = () => {
          if (scheduled !== null) return;
          if (typeof requestAnimationFrame === "function") {
            scheduled = { type: "raf", id: requestAnimationFrame(refresh) };
          } else {
            scheduled = { type: "timeout", id: setTimeout(refresh, 16) };
          }
        };
        const observer = new MutationObserver(schedule);
        observer.observe(target, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["data-conversation-session", "data-conversation-variant"],
        });
        store.setActiveSession(readActiveSession());
        return () => {
          observer.disconnect();
          if (scheduled !== null) {
            if (scheduled.type === "raf" && typeof cancelAnimationFrame === "function") cancelAnimationFrame(scheduled.id);
            else if (scheduled.type === "timeout") clearTimeout(scheduled.id);
            scheduled = null;
          }
        };
      }, "dsh-appearance: active conversation observer");

      function onWheel(event) {
        if (!event.ctrlKey || event.altKey || event.metaKey) return;
        if (!event.cancelable) return;
        event.preventDefault();
        if (event.deltaY === 0) return;
        const delta = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
        wheelAccum += delta;
        const threshold = 80;
        if (Math.abs(wheelAccum) < threshold) return;
        const steps = Math.min(3, Math.floor(Math.abs(wheelAccum) / threshold));
        const direction = wheelAccum < 0 ? 1 : -1;
        wheelAccum = 0;
        store.adjustZoom(direction * ZOOM_STEP * steps);
      }

      function onKeyDown(event) {
        if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
        if (event.key !== "0" && event.code !== "Digit0" && event.code !== "Numpad0") return;
        if (!event.cancelable) return;
        event.preventDefault();
        store.setZoom(1, "keyboard");
      }

      ctx.effect(() => {
        window.addEventListener("wheel", onWheel, { capture: true, passive: false });
        window.addEventListener("keydown", onKeyDown, { capture: true });
        return () => {
          window.removeEventListener("wheel", onWheel, { capture: true });
          window.removeEventListener("keydown", onKeyDown, { capture: true });
        };
      }, "dsh-appearance: zoom gestures");

      syncDom();
      void store.reload();

      ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "appearance",
        order: 5,
        label: () => boundT("nav.label"),
        locale: NS,
        inject: () => ({
          store,
          translate: boundT,
          setFontSize: (px) => {
            if (!theme || typeof theme.setFontSize !== "function") throw new Error("theme font-size service unavailable");
            theme.setFontSize("text", px);
          },
          themeAvailable: Boolean(theme && typeof theme.setFontSize === "function"),
        }),
      }, SettingsPage));

      ctx.slots.inject("settings.section.icon", () => ctx.slots.register({
        name: "settings.section.icon",
        id: "appearance",
      }, SectionIcon));

      ctx.slots.inject("shell.overlay", () => ctx.slots.register({
        name: "shell.overlay",
        id: "appearance-zoom-toast",
        order: 1000,
        locale: NS,
        inject: () => ({ store, translate: boundT }),
      }, ZoomToast));
    }
    //#endregion

    return { inject, apply };
  },
});
