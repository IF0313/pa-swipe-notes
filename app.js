/* Public Administration TikTok-Style Paper Swipe App (v2) */
(function () {
  "use strict";

  const STORAGE_KEYS = {
    state: "pa_swipe_reading_state_v1",
    theme: "pa_swipe_theme_v1",
    fontSize: "pa_swipe_font_size_v1",
    passcode: "pa_swipe_passcode_v1",
  };

  const FONT_SIZE_ORDER = ["standard", "large", "xlarge"];
  const FONT_SIZE_META = {
    standard: { label: "标准", short: "字", toast: "字号已切换：标准" },
    large: { label: "偏大", short: "字+", toast: "字号已切换：偏大" },
    xlarge: { label: "超大", short: "字++", toast: "字号已切换：超大" },
  };

  const DEFAULT_HERO_LABELS = {
    quantitative: "怎么做的（大白话拆解）",
    qualitative_case: "拿什么案例/材料说服你",
    qca_mixed: "怎么找条件组合（大白话）",
    theory_review: "核心思路与观察角度",
  };

  const ADAPTIVE_SECTION_META = {
    quantitative: { nav: "③ 怎么验证的", title: "🔬 三、怎么验证的？（去公式大白话版）" },
    qualitative_case: { nav: "③ 案例与材料", title: "🔍 三、拿什么案例和材料说服你？" },
    qca_mixed: { nav: "③ 条件组合法", title: "🧩 三、怎么找「成功配方」？（大白话版）" },
    theory_review: { nav: "③ 思路与框架", title: "🧭 三、核心框架是怎么搭起来的？" },
  };

  const QUOTE_CATEGORIES = ["核心论断", "田野原声", "数据制度", "名家转引"];

  const App = {
    allPapers: [],
    filteredPapers: [],
    siteTitle: "公管论文随手刷",
    updatedAt: "",
    isDemoOnly: false,
    isEncrypted: false,
    isLocalServer: false,
    passcode: "",
    viewMode: "swipe", // 'swipe' | 'list'
    activeIndex: 0,
    openPaperId: null,
    dirtyWhileSheetOpen: false,
    sheetHistoryActive: false,
    ignoreNextPopCount: 0,
    repushSheetAfterPop: false,
    pdfBlobCache: {}, // paperId -> objectURL
    filters: {
      status: "all", // 'all' | 'unread' | 'starred' | 'read'
      paperType: "",
      subfield: "",
      methodTag: "",
      folderTag: "",
      query: "",
    },
    readingState: {
      read: {},
      starred: {},
      notes: {},
      _ts: { read: {}, starred: {}, notes: {} },
    },
  };

  const $ = (id) => document.getElementById(id);

  function encodeUtf8Base64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function isLatin1(str) {
    for (let i = 0; i < str.length; i++) {
      if (str.charCodeAt(i) > 255) return false;
    }
    return true;
  }

  function buildAuthHeaders(passcode, extra = {}) {
    const headers = { ...extra };
    if (passcode) {
      headers["X-PA-Passcode-B64"] = encodeUtf8Base64(passcode);
      if (isLatin1(passcode)) {
        headers["X-PA-Passcode"] = passcode;
      }
    }
    return headers;
  }

  function escapeHtml(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function stripOuterQuotes(text) {
    let s = String(text || "").trim();
    const paired = [
      ["“", "”"],
      ["‘", "’"],
      ["「", "」"],
      ["『", "』"],
    ];
    const symmetric = ['"', "'"];
    while (s.length >= 2) {
      let stripped = false;
      for (const [op, cl] of paired) {
        if (s.startsWith(op) && s.endsWith(cl)) {
          let depth = 0;
          let wrapsWhole = true;
          for (let i = 0; i < s.length; i++) {
            const ch = s[i];
            if (ch === op) depth++;
            else if (ch === cl) {
              depth--;
              if (depth === 0 && i < s.length - 1) {
                wrapsWhole = false;
                break;
              }
            }
          }
          if (wrapsWhole && depth === 0) {
            s = s.slice(1, -1).trim();
            stripped = true;
            break;
          }
        }
      }
      if (stripped) continue;
      for (const qch of symmetric) {
        if (s.startsWith(qch) && s.endsWith(qch) && !s.slice(1, -1).includes(qch)) {
          s = s.slice(1, -1).trim();
          stripped = true;
          break;
        }
      }
      if (!stripped) break;
    }
    return s;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2500);
  }

  async function copyTextToClipboard(text, successMsg = "已复制到剪贴板") {
    const str = String(text || "");
    if (!str) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(str);
        showToast(successMsg);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = str;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) {
        showToast(successMsg);
        return true;
      }
    } catch (_) {}
    showToast("当前浏览器不支持自动复制，请手动长按选中");
    return false;
  }

  /* ---------- Author & Citation Formatting ---------- */
  function formatAuthorsCitation(paper) {
    const authors = Array.isArray(paper.authors) ? paper.authors.filter(Boolean) : [];
    if (!authors.length) return "未知作者";
    const isEn = paper.language === "en";
    if (authors.length === 1) return authors[0];
    if (authors.length === 2) return isEn ? `${authors[0]} & ${authors[1]}` : `${authors[0]}、${authors[1]}`;
    return isEn ? `${authors[0]} et al.` : `${authors[0]}等`;
  }

  function formatQuoteCitation(paper, quote) {
    const cleanText = stripOuterQuotes(quote.text || "");
    const authorLabel = formatAuthorsCitation(paper);
    const year = paper.year || "未知";
    const page = Number(quote.pdf_page || 0);
    const pagePart = page > 0 ? `，PDF第${page}页` : "";
    if (quote.verify_status === "unverified") {
      return `（参考转述）${cleanText}（${authorLabel}，${year}${pagePart}）`;
    }
    return `“${cleanText}”（${authorLabel}，${year}${pagePart}）`;
  }

  function getHeroLabel(paper) {
    const ptype = paper.paper_type || "quantitative";
    const swipe = paper.swipe_card || {};
    let label = String(swipe.hero_label || "").trim();
    if (!label) {
      label = DEFAULT_HERO_LABELS[ptype] || "核心设计一眼懂";
    }
    if (ptype === "theory_review" && label.includes("方法")) {
      label = DEFAULT_HERO_LABELS.theory_review;
    }
    return label;
  }

  function buildContentSummaryBadge(paper) {
    const parts = [];
    const quotes = Array.isArray(paper.quotes) ? paper.quotes : [];
    const deep = paper.deep_dive || {};
    const tables = Array.isArray(deep.tables) ? deep.tables : [];
    const mechs = Array.isArray(deep.mechanisms) ? deep.mechanisms : [];
    if (quotes.length) parts.push(`${quotes.length}条原话`);
    if (tables.length) parts.push(`${tables.length}张对比表`);
    if (mechs.length) parts.push(`${mechs.length}条逻辑链`);
    return parts.slice(0, 2).join(" · ");
  }

  function getVerifyBadgeHtml(status) {
    if (status === "exact") return `<span class="verify-pill verify-exact">✓ 原文核对</span>`;
    if (status === "fuzzy") return `<span class="verify-pill verify-fuzzy">≈ 近似核对</span>`;
    if (status === "unverified") return `<span class="verify-pill verify-unverified">参考转述·未逐字匹配</span>`;
    if (status === "scan_unchecked") return `<span class="verify-pill verify-scan_unchecked">扫描件未逐字核对</span>`;
    return "";
  }

  function getStanceBadgeClass(stance) {
    const s = String(stance || "");
    if (s.includes("延续") || s.includes("拓展") || s.includes("支持")) return "badge-green";
    if (s.includes("批") || s.includes("修正") || s.includes("反驳") || s.includes("挑战") || s.includes("交锋") || s.includes("质疑")) return "badge-rose";
    if (s.includes("借用") || s.includes("引入")) return "badge-purple";
    return "badge-blue";
  }

  function getEvidenceSourceBadgeClass(src) {
    const s = String(src || "");
    if (!s) return "badge-slate";
    if (s.includes("计量") || s.includes("回归") || s.includes("仿真") || s.includes("模型") || s.includes("实验")) return "badge-green";
    if (s.includes("田野") || s.includes("访谈") || s.includes("一手")) return "badge-blue";
    if (s.includes("公开") || s.includes("报道") || s.includes("政策") || s.includes("通报")) return "badge-gold";
    if (s.includes("二手") || s.includes("文献")) return "badge-purple";
    return "badge-rose";
  }

  function renderPageBadge(paper, pageNum) {
    const pg = Number(pageNum || 0);
    if (!pg || pg <= 0) return "";
    if (App.isLocalServer && !paper.is_demo) {
      return `<button type="button" class="pdf-page-btn" data-open-pdf="${escapeHtml(paper.paper_id)}" data-pdf-page="${pg}" title="点击打开本地原 PDF 第 ${pg} 页">📄 PDF第${pg}页</button>`;
    }
    return `<span class="pdf-page-static">PDF第${pg}页</span>`;
  }

  function clearPdfBlobCache() {
    Object.values(App.pdfBlobCache).forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    });
    App.pdfBlobCache = {};
  }

  /* ---------- Local On-Demand PDF Page Jump ---------- */
  async function openLocalPdfPage(paperId, pageNum) {
    if (!App.isLocalServer) return;
    const pg = Math.max(1, Number(pageNum || 1));

    if (App.pdfBlobCache[paperId]) {
      window.open(`${App.pdfBlobCache[paperId]}#page=${pg}`, "_blank", "noopener");
      return;
    }

    // Open blank tab synchronously inside user gesture so popup blockers allow it
    const popup = window.open("about:blank", "_blank");
    const headers = buildAuthHeaders(App.passcode);
    try {
      const resp = await fetch(`./api/pdf/${encodeURIComponent(paperId)}`, {
        headers,
        cache: "no-store",
      });
      if (!resp.ok) {
        if (popup && !popup.closed) popup.close();
        if (resp.status === 401) {
          showToast("访问密码已失效或变更，请刷新页面重新解锁");
          return;
        }
        let errMsg = "原始 PDF 文件已移动或不存在";
        try {
          const data = await resp.json();
          if (data && data.error) errMsg = data.error;
        } catch (_) {}
        showToast(errMsg);
        return;
      }
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      App.pdfBlobCache[paperId] = blobUrl;
      const targetUrl = `${blobUrl}#page=${pg}`;
      if (popup && !popup.closed) {
        popup.location.href = targetUrl;
        try {
          popup.opener = null;
        } catch (_) {}
      } else {
        window.open(targetUrl, "_blank", "noopener");
      }
    } catch (_) {
      if (popup && !popup.closed) popup.close();
      showToast("无法加载本地 PDF 文件，请确认本地预览服务仍在运行");
    }
  }

  const ICON_SUN_SVG =
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  const ICON_MOON_SVG =
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

  /* ---------- Theme & Font Size ---------- */
  function applyTheme(theme) {
    const t = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    try {
      localStorage.setItem(STORAGE_KEYS.theme, t);
    } catch (_) {}
    const btn = $("btnThemeToggle");
    if (btn) {
      btn.innerHTML = t === "dark" ? ICON_SUN_SVG : ICON_MOON_SVG;
      btn.setAttribute("aria-label", t === "dark" ? "切换为护眼浅色主题" : "切换为深色夜间主题");
    }
    document.querySelectorAll("[data-theme-choice]").forEach((el) => {
      const match = el.getAttribute("data-theme-choice") === t;
      el.classList.toggle("active", match);
      el.setAttribute("aria-checked", match ? "true" : "false");
    });
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", t === "dark" ? "#0b0e14" : "#efeae0");
    }
  }

  function applyFontSize(size, showFeedback = false) {
    const valid = FONT_SIZE_ORDER.includes(size) ? size : "standard";
    const meta = FONT_SIZE_META[valid];
    document.documentElement.setAttribute("data-font-size", valid);
    try {
      localStorage.setItem(STORAGE_KEYS.fontSize, valid);
    } catch (_) {}

    ["btnFontToggle", "sheetFontBtn"].forEach((id) => {
      const btn = $(id);
      if (!btn) return;
      btn.textContent = meta.short;
      btn.classList.toggle("is-enlarged", valid !== "standard");
      btn.setAttribute("aria-label", `切换字号：当前${meta.label}`);
      btn.setAttribute("title", `切换字号（当前：${meta.label}，点击循环切换）`);
    });

    document.querySelectorAll(".seg-btn[data-font-size]").forEach((el) => {
      const match = el.getAttribute("data-font-size") === valid;
      el.classList.toggle("active", match);
      el.setAttribute("aria-checked", match ? "true" : "false");
    });

    if (showFeedback) {
      showToast(meta.toast);
    }
  }

  function cycleFontSize() {
    const cur = document.documentElement.getAttribute("data-font-size") || "standard";
    const idx = FONT_SIZE_ORDER.indexOf(cur);
    const next = FONT_SIZE_ORDER[(idx + 1) % FONT_SIZE_ORDER.length];
    applyFontSize(next, true);
  }

  /* ---------- Local & Optional LAN Reading State ---------- */
  function normalizeReadingState(raw) {
    const r = raw && typeof raw === "object" ? raw : {};
    const rawTs = r._ts && typeof r._ts === "object" ? r._ts : {};
    return {
      read: r.read && typeof r.read === "object" ? { ...r.read } : {},
      starred: r.starred && typeof r.starred === "object" ? { ...r.starred } : {},
      notes: r.notes && typeof r.notes === "object" ? { ...r.notes } : {},
      _ts: {
        read: rawTs.read && typeof rawTs.read === "object" ? { ...rawTs.read } : {},
        starred: rawTs.starred && typeof rawTs.starred === "object" ? { ...rawTs.starred } : {},
        notes: rawTs.notes && typeof rawTs.notes === "object" ? { ...rawTs.notes } : {},
      },
    };
  }

  function loadLocalReadingState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.state);
      App.readingState = raw ? normalizeReadingState(JSON.parse(raw)) : normalizeReadingState(null);
    } catch (_) {
      App.readingState = normalizeReadingState(null);
    }
  }

  function mergeReadingState(remoteRaw) {
    if (!remoteRaw || typeof remoteRaw !== "object") return;
    const remote = normalizeReadingState(remoteRaw);
    const local = normalizeReadingState(App.readingState);
    const merged = normalizeReadingState(null);

    ["read", "starred", "notes"].forEach((k) => {
      const keys = new Set([
        ...Object.keys(local[k]),
        ...Object.keys(remote[k]),
        ...Object.keys(local._ts[k]),
        ...Object.keys(remote._ts[k]),
      ]);
      keys.forEach((id) => {
        const lHas = Object.prototype.hasOwnProperty.call(local[k], id);
        const rHas = Object.prototype.hasOwnProperty.call(remote[k], id);
        const lTs = Number(local._ts[k][id] || (typeof local[k][id] === "number" ? local[k][id] : 0));
        const rTs = Number(remote._ts[k][id] || (typeof remote[k][id] === "number" ? remote[k][id] : 0));

        if (rTs > lTs) {
          if (rHas) merged[k][id] = remote[k][id];
          merged._ts[k][id] = rTs;
        } else if (lTs > rTs) {
          if (lHas) merged[k][id] = local[k][id];
          merged._ts[k][id] = lTs;
        } else {
          if (lHas) merged[k][id] = local[k][id];
          else if (rHas) merged[k][id] = remote[k][id];
          if (lTs > 0) merged._ts[k][id] = lTs;
        }
      });
    });

    App.readingState = merged;
    saveLocalReadingState(false);
  }

  let serverSyncTimer = null;
  let pendingRemoteSync = false;

  async function pushReadingStateNow() {
    if (!App.isLocalServer) return;
    pendingRemoteSync = false;
    clearTimeout(serverSyncTimer);
    serverSyncTimer = null;
    const headers = buildAuthHeaders(App.passcode, { "Content-Type": "application/json" });
    try {
      await fetch("./api/state", {
        method: "POST",
        headers,
        body: JSON.stringify(App.readingState),
      });
    } catch (_) {}
  }

  function saveLocalReadingState(syncRemote = true) {
    localStorage.setItem(STORAGE_KEYS.state, JSON.stringify(App.readingState));
    if (syncRemote && App.isLocalServer) {
      pendingRemoteSync = true;
      clearTimeout(serverSyncTimer);
      serverSyncTimer = setTimeout(() => {
        pushReadingStateNow();
      }, 350);
    }
  }

  function appendToPaperNote(paperId, snippet) {
    const existing = String(App.readingState.notes[paperId] || "").trim();
    const updated = existing ? `${existing}\n\n${snippet}` : snippet;
    App.readingState.notes[paperId] = updated;
    App.readingState._ts.notes[paperId] = Date.now();
    if (App.openPaperId) App.dirtyWhileSheetOpen = true;
    saveLocalReadingState(true);
    const noteEl = $("sheetNoteInput");
    if (noteEl && App.openPaperId === paperId) {
      noteEl.value = updated;
    }
    showToast("已收入我的笔记 📝");
  }

  /* ---------- Client-Side PBKDF2 + AES-256-GCM Decryption ---------- */
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  async function decryptEnvelope(envelope, passcode) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("当前浏览器环境不支持 WebCrypto（加密模式需通过 HTTPS 或本机地址打开）");
    }
    const enc = new TextEncoder();
    const salt = b64ToBytes(envelope.salt_b64);
    const iv = b64ToBytes(envelope.iv_b64);
    const ciphertext = b64ToBytes(envelope.ciphertext_b64);
    const iterations = Number(envelope.iterations || 120000);

    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      enc.encode(passcode),
      { name: "PBKDF2" },
      false,
      ["deriveKey"]
    );
    const aesKey = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      aesKey,
      ciphertext
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  /* ---------- Data Loading (Auto-detects Local Server vs Static Cloud Hosting) ---------- */
  async function probeLocalServer() {
    try {
      const resp = await fetch("./api/health", { cache: "no-store" });
      if (!resp.ok) return null;
      const data = await resp.json();
      return data && data.local_server ? data : null;
    } catch (_) {
      return null;
    }
  }

  async function fetchLibraryData(passcodeAttempt) {
    const health = await probeLocalServer();
    App.isLocalServer = Boolean(health);

    if (App.isLocalServer) {
      $("btnTriggerScan").classList.remove("hidden");
      const headers = buildAuthHeaders(passcodeAttempt);
      const resp = await fetch("./api/papers", { headers, cache: "no-store" });
      if (resp.status === 401) {
        App.isEncrypted = true;
        return { locked: true, error: passcodeAttempt ? "密码不对，请重试" : "" };
      }
      if (!resp.ok) throw new Error("无法读取本地服务数据");
      const payload = await resp.json();
      App.isEncrypted = Boolean(health.passcode_required);
      if (pendingRemoteSync) {
        App.passcode = passcodeAttempt || "";
        await pushReadingStateNow();
      }
      try {
        const stResp = await fetch("./api/state", { headers, cache: "no-store" });
        if (stResp.ok) mergeReadingState(await stResp.json());
      } catch (_) {}
      return { locked: false, payload };
    }

    const mResp = await fetch("./data/manifest.json", { cache: "no-store" });
    if (!mResp.ok) {
      throw new Error("未找到论文数据包 (./data/manifest.json)，请先在电脑运行拆解与打包");
    }
    const manifest = await mResp.json();
    App.isEncrypted = Boolean(manifest.encrypted);

    if (!manifest.encrypted) {
      const pResp = await fetch(`./data/${manifest.data_file || "papers.json"}`, { cache: "no-store" });
      if (!pResp.ok) throw new Error("无法加载论文数据");
      return { locked: false, payload: await pResp.json() };
    }

    if (!passcodeAttempt) {
      return { locked: true, error: "" };
    }

    const eResp = await fetch(`./data/${manifest.data_file || "papers.enc.json"}`, { cache: "no-store" });
    if (!eResp.ok) throw new Error("无法加载加密数据包");
    const envelope = await eResp.json();
    try {
      const payload = await decryptEnvelope(envelope, passcodeAttempt);
      return { locked: false, payload };
    } catch (err) {
      const msg = err && err.message && err.message.includes("WebCrypto")
        ? err.message
        : "密码不正确，无法解密论文库";
      return { locked: true, error: msg };
    }
  }

  async function bootLoad(passcodeAttempt, opts = {}) {
    const isAutoBoot = Boolean(opts.isAutoBoot);
    const banner = $("stateBanner");
    banner.textContent = "正在加载论文卡片...";
    banner.classList.remove("hidden");

    try {
      const res = await fetchLibraryData(passcodeAttempt);
      if (res.locked) {
        banner.classList.add("hidden");
        if (isAutoBoot && passcodeAttempt) {
          localStorage.removeItem(STORAGE_KEYS.passcode);
          showUnlockScreen("访问密码已变更，请重新输入");
        } else {
          showUnlockScreen(res.error);
        }
        return false;
      }
      hideUnlockScreen();
      if (App.isEncrypted) {
        App.passcode = passcodeAttempt || "";
        $("btnLockNow").classList.remove("hidden");
      } else {
        App.passcode = "";
        localStorage.removeItem(STORAGE_KEYS.passcode);
        $("btnLockNow").classList.add("hidden");
      }

      const payload = res.payload || {};
      App.allPapers = Array.isArray(payload.papers) ? payload.papers : [];
      App.siteTitle = payload.site_title || "公管论文随手刷";
      App.updatedAt = payload.updated_at || "";
      App.isDemoOnly = Boolean(payload.is_demo_only);

      document.title = App.siteTitle;
      $("siteTitle").textContent = App.siteTitle;
      banner.classList.add("hidden");
      applyFiltersAndRender(true);
      updateLibraryInfoText();
      return true;
    } catch (err) {
      $("swipeFeed").classList.add("hidden");
      $("listView").classList.add("hidden");
      banner.innerHTML = `<div class="state-banner-title">加载失败</div><div class="state-banner-desc">${escapeHtml(err.message || err)}</div>`;
      banner.classList.remove("hidden");
      return false;
    }
  }

  function showUnlockScreen(errMsg) {
    $("unlockScreen").classList.remove("hidden");
    const errEl = $("unlockError");
    if (errMsg) {
      errEl.textContent = errMsg;
      errEl.classList.remove("hidden");
    } else {
      errEl.classList.add("hidden");
    }
    setTimeout(() => $("passcodeInput").focus(), 60);
  }

  function hideUnlockScreen() {
    $("unlockScreen").classList.add("hidden");
  }

  /* ---------- Filtering & Full-Text Search Index ---------- */
  function buildPaperSearchHaystack(p) {
    if (p._searchCache) return p._searchCache;
    const swipe = p.swipe_card || {};
    const deep = p.deep_dive || {};
    const imp = deep.pa_implications || {};
    const quotesText = (p.quotes || [])
      .map((q) => `${q.text || ""} ${q.zh_translation || ""} ${q.speaker || ""} ${q.note || ""} ${q.section || ""}`)
      .join(" ");
    const dialogueText = (deep.literature_dialogue || [])
      .map((d) => `${d.scholar_or_school || ""} ${d.stance || ""} ${d.point || ""}`)
      .join(" ");
    const findingsText = (deep.findings_detail || [])
      .map((f) => `${f.finding || ""} ${f.evidence || ""} ${f.evidence_source || ""} ${f.meaning || ""}`)
      .join(" ");
    const tablesText = (deep.tables || [])
      .map((t) => `${t.title || ""} ${(t.columns || []).join(" ")} ${(t.rows || []).map((r) => r.join(" ")).join(" ")} ${t.takeaway || ""}`)
      .join(" ");
    const mechText = (deep.mechanisms || [])
      .map((m) => `${m.name || ""} ${(m.steps || []).join(" ")} ${m.plain_summary || ""}`)
      .join(" ");
    const adaptiveText = (deep.adaptive_analysis || [])
      .map((a) => `${a.slot_title || ""} ${a.badge || ""} ${a.content || ""}`)
      .join(" ");
    const glossaryText = (deep.jargon_glossary || [])
      .map((g) => `${g.term || ""} ${g.en_term || ""} ${g.plain_meaning || ""}`)
      .join(" ");
    const sectionMapText = (deep.section_map || [])
      .map((s) => `${s.section || ""} ${s.gist || ""}`)
      .join(" ");
    const theoryText = (deep.theory_and_hypotheses || [])
      .map((t) => `${t.label || ""} ${t.plain_logic || ""}`)
      .join(" ");
    const legacyMethod = deep.method_explained || {};
    const legacyMethodText = [
      legacyMethod.method_overview,
      legacyMethod.data_and_sample,
      legacyMethod.how_it_works_plain,
      legacyMethod.identification_and_robustness,
    ].join(" ");
    const critiquesText = Array.isArray(imp.reviewer_critiques) ? imp.reviewer_critiques.join(" ") : (imp.limitations_and_critique || "");

    const haystack = [
      p.title,
      p.short_title,
      (p.authors || []).join(" "),
      p.journal,
      p.year,
      p.folder_tag,
      p.evidence_basis,
      (p.subfields || []).join(" "),
      (p.method_tags || []).join(" "),
      swipe.hook,
      swipe.puzzle_brief,
      swipe.hero_brief || swipe.method_plain_brief,
      (swipe.key_findings || []).join(" "),
      swipe.takeaway_badge,
      deep.background_and_puzzle,
      quotesText,
      dialogueText,
      sectionMapText,
      theoryText,
      findingsText,
      tablesText,
      mechText,
      adaptiveText,
      legacyMethodText,
      glossaryText,
      imp.theoretical_contribution,
      imp.lit_review_sentence,
      imp.reusable_ideas,
      critiquesText,
    ]
      .join(" ")
      .toLowerCase();
    p._searchCache = haystack;
    return haystack;
  }

  function paperMatchesFilters(p) {
    const f = App.filters;
    const isRead = Boolean(App.readingState.read[p.paper_id]);
    const isStar = Boolean(App.readingState.starred[p.paper_id]);

    if (f.status === "unread" && isRead) return false;
    if (f.status === "read" && !isRead) return false;
    if (f.status === "starred" && !isStar) return false;
    if (f.paperType && p.paper_type !== f.paperType) return false;
    if (f.folderTag && (p.folder_tag || "") !== f.folderTag) return false;
    if (f.subfield && !(p.subfields || []).includes(f.subfield)) return false;
    if (f.methodTag && !(p.method_tags || []).includes(f.methodTag)) return false;

    if (f.query) {
      const q = f.query.toLowerCase();
      if (!buildPaperSearchHaystack(p).includes(q)) return false;
    }
    return true;
  }

  function countAdvancedFilters() {
    let n = 0;
    if (App.filters.subfield) n++;
    if (App.filters.methodTag) n++;
    if (App.filters.folderTag) n++;
    if (App.filters.status === "read") n++;
    return n;
  }

  function applyFiltersAndRender(resetScroll = false) {
    App.filteredPapers = App.allPapers.filter(paperMatchesFilters);
    if (resetScroll) App.activeIndex = 0;
    if (App.activeIndex >= App.filteredPapers.length) {
      App.activeIndex = Math.max(0, App.filteredPapers.length - 1);
    }

    const advCount = countAdvancedFilters();
    const badge = $("filterBadge");
    if (advCount > 0) {
      badge.textContent = String(advCount);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }

    syncQuickStripUI();
    renderActiveView(resetScroll);
    updateCounter();
  }

  function syncQuickStripUI() {
    document.querySelectorAll(".quick-strip .chip").forEach((btn) => {
      const st = btn.getAttribute("data-status");
      const tp = btn.getAttribute("data-type");
      if (st) {
        btn.classList.toggle("active", App.filters.status === st);
      } else if (tp) {
        btn.classList.toggle("active", App.filters.paperType === tp);
      }
    });
  }

  function updateCounter() {
    const total = App.filteredPapers.length;
    const cur = total > 0 ? App.activeIndex + 1 : 0;
    $("counterPill").textContent = `${cur}/${total}`;
  }

  /* ---------- Layer 1: Swipe Card & List Rendering ---------- */
  function renderFeaturedQuoteHtml(p) {
    const quotes = Array.isArray(p.quotes) ? p.quotes : [];
    if (!quotes.length) return "";
    const swipe = p.swipe_card || {};
    const q = quotes.find((item) => item.id === swipe.featured_quote_id) || quotes[0];
    if (!q || !q.text) return "";

    const cleanTxt = stripOuterQuotes(q.text);
    const isUnverified = q.verify_status === "unverified";
    const quotedBody = isUnverified ? escapeHtml(cleanTxt) : `“${escapeHtml(cleanTxt)}”`;
    const speakerLabel = q.speaker ? `${escapeHtml(q.speaker)}` : "原文摘录";

    return `
      <div class="featured-quote-card ${isUnverified ? "is-unverified" : ""}">
        <div class="featured-quote-head">
          <div class="featured-quote-meta">
            <span>${isUnverified ? "📝 原文要点参考" : "💬 原文金句"}</span>
            <span>· ${speakerLabel}</span>
            ${getVerifyBadgeHtml(q.verify_status)}
          </div>
          ${renderPageBadge(p, q.pdf_page)}
        </div>
        <p class="featured-quote-text">${quotedBody}</p>
        ${q.zh_translation ? `<p class="featured-quote-zh">译：${escapeHtml(q.zh_translation)}</p>` : ""}
      </div>
    `;
  }

  function renderActiveView(resetScroll = false) {
    const feed = $("swipeFeed");
    const listView = $("listView");
    const banner = $("stateBanner");

    if (App.filteredPapers.length === 0) {
      feed.innerHTML = "";
      listView.innerHTML = "";
      feed.classList.add("hidden");
      listView.classList.add("hidden");
      banner.innerHTML = `
        <div class="state-banner-title">当前筛选下没有论文</div>
        <div class="state-banner-desc">
          可以清空筛选条件，或把新的 PDF 拖进电脑的「01_放入PDF论文」文件夹后运行拆解。
        </div>
        <button id="btnEmptyReset" class="btn-primary">重置筛选</button>
      `;
      banner.classList.remove("hidden");
      const resetBtn = $("btnEmptyReset");
      if (resetBtn) resetBtn.onclick = resetAllFilters;
      return;
    }

    banner.classList.add("hidden");

    if (App.viewMode === "swipe") {
      feed.classList.remove("hidden");
      listView.classList.add("hidden");
      $("btnViewToggle").textContent = "列表";
      renderSwipeFeed(resetScroll);
    } else {
      feed.classList.add("hidden");
      listView.classList.remove("hidden");
      $("btnViewToggle").textContent = "刷卡";
      renderListView(resetScroll);
    }
  }

  function renderSwipeFeed(resetScroll) {
    const feed = $("swipeFeed");
    const total = App.filteredPapers.length;

    feed.innerHTML = App.filteredPapers
      .map((p, idx) => {
        const swipe = p.swipe_card || {};
        const isStar = Boolean(App.readingState.starred[p.paper_id]);
        const isRead = Boolean(App.readingState.read[p.paper_id]);
        const hasNote = Boolean((App.readingState.notes[p.paper_id] || "").trim());
        const typeClass = `type-${escapeHtml(p.paper_type || "quantitative")}`;
        const findings = Array.isArray(swipe.key_findings) ? swipe.key_findings : [];
        const methodTags = Array.isArray(p.method_tags) ? p.method_tags : [];
        const subfields = Array.isArray(p.subfields) ? p.subfields : [];
        const authorsStr = (p.authors || []).slice(0, 3).join("、") + ((p.authors || []).length > 3 ? " 等" : "");
        const summaryBadge = buildContentSummaryBadge(p);
        const heroLabel = getHeroLabel(p);
        const heroBrief = swipe.hero_brief || swipe.method_plain_brief || "";
        const heroBlockClass = p.paper_type === "theory_review" ? "digest-block hero-theory" : "digest-block method-highlight";

        return `
          <article class="paper-slide" data-index="${idx}" data-paper-id="${escapeHtml(p.paper_id)}">
            <div class="paper-card" data-type="${escapeHtml(p.paper_type || "quantitative")}">
              <div class="card-scroll-body">
                <div class="card-meta-row">
                  <span class="type-pill ${typeClass}">${escapeHtml(p.paper_type_label || "论文")}</span>
                  ${summaryBadge ? `<span class="meta-pill summary-pill">${escapeHtml(summaryBadge)}</span>` : ""}
                  ${p.is_demo ? `<span class="meta-pill demo-pill">演示样例</span>` : ""}
                  ${p.folder_tag ? `<span class="meta-pill">📁 ${escapeHtml(p.folder_tag)}</span>` : ""}
                  ${isRead ? `<span class="meta-pill read-pill">✓ 已刷</span>` : ""}
                  ${hasNote ? `<span class="meta-pill">📝 有笔记</span>` : ""}
                </div>

                <h2 class="card-title">${escapeHtml(p.short_title || p.title)}</h2>
                <div class="card-byline">
                  <p class="card-authors">${escapeHtml(authorsStr)} · ${escapeHtml(p.journal || "未知来源")} (${escapeHtml(p.year || "未知")}) · 约 ${Number(p.reading_minutes || 3)} 分钟</p>
                  ${
                    p.evidence_basis || subfields.length
                      ? `<p class="card-submeta">${p.evidence_basis ? `<span class="card-evidence-tag">${escapeHtml(p.evidence_basis)}</span>` : ""}${p.evidence_basis && subfields.length ? " · " : ""}${subfields.map(escapeHtml).join(" / ")}</p>`
                      : ""
                  }
                </div>

                <div class="hook-box">
                  <div class="hook-label">💡 几句话看懂这篇在搞什么</div>
                  <p class="hook-text">${escapeHtml(swipe.hook || p.title)}</p>
                </div>

                <div class="card-two-col">
                  <div class="digest-block">
                    <div class="digest-label"><span>🎯 读完能带走什么</span></div>
                    <p class="digest-text">${escapeHtml(swipe.puzzle_brief || "")}</p>
                  </div>

                  <div class="${heroBlockClass}">
                    <div class="digest-label"><span>${escapeHtml(heroLabel)}</span></div>
                    ${
                      methodTags.length
                        ? `<div class="tag-row">${methodTags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}</div>`
                        : ""
                    }
                    <p class="digest-text">${escapeHtml(heroBrief)}</p>
                  </div>
                </div>

                <div class="digest-block">
                  <div class="digest-label"><span>✨ 核心干货结论</span></div>
                  <ul class="findings-list">
                    ${findings.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
                  </ul>
                </div>

                ${renderFeaturedQuoteHtml(p)}

                ${
                  swipe.takeaway_badge
                    ? `<div class="takeaway-strip">🔖 <span>一句话记住：${escapeHtml(swipe.takeaway_badge)}</span></div>`
                    : ""
                }
              </div>

              <div class="card-dock">
                <button class="btn-deep-dive" data-action="open" data-id="${escapeHtml(p.paper_id)}">
                  📖 展开深度拆解<span class="deep-dive-sub">（大白话导读）</span>
                </button>
                <button class="dock-btn ${isStar ? "is-starred" : ""}" data-action="star" data-id="${escapeHtml(p.paper_id)}" title="收藏 (S)" aria-label="${isStar ? "取消收藏" : "收藏"}">
                  ${isStar ? "★" : "☆"}
                </button>
                <button class="dock-btn ${isRead ? "is-read" : ""}" data-action="read" data-id="${escapeHtml(p.paper_id)}" title="标记已读 (D)" aria-label="${isRead ? "恢复为未读" : "标记已读"}">
                  ✓
                </button>
                ${
                  idx < total - 1
                    ? `<button class="dock-btn" data-action="next" data-index="${idx + 1}" title="下一篇 (↓)" aria-label="下一篇">↓</button>`
                    : `<button class="dock-btn" data-action="top" title="回到第一篇" aria-label="回到第一篇">↺</button>`
                }
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    if (resetScroll) {
      feed.scrollTo({ top: 0, behavior: "instant" });
    } else {
      scrollToSlide(App.activeIndex, "instant");
    }
  }

  function renderListView(resetScroll = false) {
    const listView = $("listView");
    const prevTop = resetScroll ? 0 : listView.scrollTop;
    listView.innerHTML = `
      <div class="list-inner">
        ${App.filteredPapers
          .map((p, idx) => {
            const isStar = Boolean(App.readingState.starred[p.paper_id]);
            const isRead = Boolean(App.readingState.read[p.paper_id]);
            const typeClass = `type-${escapeHtml(p.paper_type || "quantitative")}`;
            const summaryBadge = buildContentSummaryBadge(p);
            const bylineParts = [
              `${p.year || "未知"} · ${p.journal || "未知来源"}`,
              p.evidence_basis || "",
            ].filter(Boolean);
            return `
              <div class="list-item ${isStar ? "is-starred" : ""} ${isRead ? "is-read" : ""}" data-list-index="${idx}" data-id="${escapeHtml(p.paper_id)}">
                <div class="card-meta-row">
                  <span class="type-pill ${typeClass}">${escapeHtml(p.paper_type_label || "论文")}</span>
                  ${summaryBadge ? `<span class="meta-pill summary-pill">${escapeHtml(summaryBadge)}</span>` : ""}
                  ${p.folder_tag ? `<span class="meta-pill">📁 ${escapeHtml(p.folder_tag)}</span>` : ""}
                  ${isStar ? `<span class="meta-pill demo-pill">★ 收藏</span>` : ""}
                  ${isRead ? `<span class="meta-pill read-pill">✓ 已刷</span>` : ""}
                </div>
                <div class="list-item-title">${escapeHtml(p.short_title || p.title)}</div>
                <div class="list-item-byline">${escapeHtml(bylineParts.join(" · "))}</div>
                <p class="list-item-hook">${escapeHtml((p.swipe_card || {}).hook || "")}</p>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
    listView.scrollTop = prevTop;
  }

  function scrollToSlide(index, behavior = "smooth") {
    const feed = $("swipeFeed");
    const clamped = Math.max(0, Math.min(App.filteredPapers.length - 1, index));
    App.activeIndex = clamped;
    const target = feed.querySelector(`.paper-slide[data-index="${clamped}"]`);
    if (target) {
      target.scrollIntoView({ behavior, block: "start" });
    }
    updateCounter();
  }

  /* ---------- Zero-Cost Local Related Papers Cross-Linking ---------- */
  function extractTitleTokens(paper) {
    const raw = `${paper.title || ""} ${(paper.deep_dive && paper.deep_dive.jargon_glossary ? paper.deep_dive.jargon_glossary.map((g) => g.term).join(" ") : "")}`;
    const tokens = new Set();
    const matches = raw.match(/[\u4e00-\u9fff]{2,5}|[A-Za-z]{4,}/g) || [];
    const stop = new Set(["研究", "分析", "基于", "我国", "中国", "视角", "理论", "影响", "机制", "治理", "公共", "管理", "with", "from", "into", "their", "analysis", "model", "review", "risk"]);
    matches.forEach((m) => {
      const low = m.toLowerCase();
      if (!stop.has(low)) tokens.add(low);
    });
    return tokens;
  }

  function computeRelatedPapers(target) {
    if (!target || App.allPapers.length <= 1) return [];
    const tSub = new Set(target.subfields || []);
    const tMeth = new Set(target.method_tags || []);
    const tToks = extractTitleTokens(target);

    const scored = [];
    App.allPapers.forEach((cand) => {
      if (!cand || cand.paper_id === target.paper_id) return;
      if (!target.is_demo && cand.is_demo) return;

      let score = 0;
      const reasons = [];

      const sharedSub = (cand.subfields || []).filter((s) => tSub.has(s));
      if (sharedSub.length) {
        score += sharedSub.length * 3;
        reasons.push(`同主题：${sharedSub.slice(0, 2).join("、")}`);
      }

      const sharedMeth = (cand.method_tags || []).filter((m) => tMeth.has(m));
      if (sharedMeth.length) {
        score += sharedMeth.length * 3;
        reasons.push(`同方法：${sharedMeth.slice(0, 2).join("、")}`);
      }

      if (target.folder_tag && cand.folder_tag && target.folder_tag === cand.folder_tag) {
        score += 2;
        reasons.push(`同文件夹：${cand.folder_tag}`);
      }

      if (target.paper_type && cand.paper_type === target.paper_type) {
        score += 1;
      }

      const cToks = extractTitleTokens(cand);
      let tokHits = 0;
      cToks.forEach((tk) => {
        if (tToks.has(tk)) tokHits++;
      });
      if (tokHits > 0) {
        score += Math.min(3, tokHits);
        if (!reasons.length) reasons.push("关键词/术语关联");
      }

      if (score >= 2) {
        if (!reasons.length) reasons.push(`同属 ${cand.paper_type_label || "同类研究"}`);
        scored.push({ paper: cand, score, reason: reasons.slice(0, 2).join(" · ") });
      }
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 3);
  }

  /* ---------- Layer 2: 6 Orthogonal Deep Dive Modules ---------- */
  function buildAdaptiveCardsHtml(p) {
    const deep = p.deep_dive || {};
    const adaptive = Array.isArray(deep.adaptive_analysis) ? deep.adaptive_analysis : [];
    if (adaptive.length) {
      return adaptive
        .map(
          (slot) => `
        <div class="dd-subcard ${slot.highlight ? "hero-method" : ""}">
          <div class="dd-sub-header">
            <div class="dd-sub-label">${escapeHtml(slot.slot_title || "核心解析")}</div>
            ${slot.badge ? `<span class="dd-slot-badge">${escapeHtml(slot.badge)}</span>` : ""}
          </div>
          <div class="dd-sub-text">${escapeHtml(slot.content || "")}</div>
        </div>`
        )
        .join("");
    }

    // Legacy v1 fallback
    const method = deep.method_explained || {};
    const legacySlots = [
      ["为什么选这个方法", method.method_overview, false],
      ["数据来源 / 样本与案例选择", method.data_and_sample, false],
      ["一步步大白话讲透怎么做的", method.how_it_works_plain, true],
      ["内生性、稳健性检验或效度点评", method.identification_and_robustness, false],
    ];
    return legacySlots
      .filter(([, txt]) => Boolean(txt))
      .map(
        ([label, txt, hi]) => `
        <div class="dd-subcard ${hi ? "hero-method" : ""}">
          <div class="dd-sub-header"><div class="dd-sub-label">${escapeHtml(label)}</div></div>
          <div class="dd-sub-text">${escapeHtml(txt)}</div>
        </div>`
      )
      .join("");
  }

  function renderQuoteLibraryHtml(p) {
    const quotes = Array.isArray(p.quotes) ? p.quotes : [];
    if (!quotes.length) return "";

    const catCounts = {};
    quotes.forEach((q) => {
      const c = q.category || "核心论断";
      catCounts[c] = (catCounts[c] || 0) + 1;
    });
    const presentCats = QUOTE_CATEGORIES.filter((c) => catCounts[c] > 0);

    const filterHtml =
      presentCats.length > 1
        ? `
      <div class="quote-filter-bar" role="tablist" aria-label="原话分类筛选">
        <button type="button" class="chip active" data-quote-filter="all">全部 (${quotes.length})</button>
        ${presentCats
          .map(
            (cat) =>
              `<button type="button" class="chip" data-quote-filter="${escapeHtml(cat)}">${escapeHtml(cat)} (${catCounts[cat]})</button>`
          )
          .join("")}
      </div>`
        : "";

    const cardsHtml = quotes
      .map((q) => {
        const cleanTxt = stripOuterQuotes(q.text || "");
        const isUnverified = q.verify_status === "unverified";
        const bodyText = isUnverified ? escapeHtml(cleanTxt) : `“${escapeHtml(cleanTxt)}”`;
        const cat = q.category || "核心论断";
        return `
        <div id="quote-${escapeHtml(q.id)}" class="quote-card ${isUnverified ? "is-unverified" : ""}" data-quote-category="${escapeHtml(cat)}">
          <div class="quote-meta-row">
            <div class="quote-tags-left">
              <span class="stance-badge badge-gold">${escapeHtml(cat)}</span>
              ${q.speaker ? `<span class="meta-pill">${escapeHtml(q.speaker)}</span>` : ""}
              ${q.section ? `<span>${escapeHtml(q.section)}</span>` : ""}
              ${getVerifyBadgeHtml(q.verify_status)}
            </div>
            ${renderPageBadge(p, q.pdf_page)}
          </div>
          <p class="quote-text-body">${bodyText}</p>
          ${q.zh_translation ? `<p class="quote-zh-body">译：${escapeHtml(q.zh_translation)}</p>` : ""}
          ${q.note ? `<div class="quote-note">💡 ${escapeHtml(q.note)}</div>` : ""}
          <div class="quote-actions">
            <button type="button" class="mini-action-btn" data-copy-quote="${escapeHtml(q.id)}">
              📋 复制引文
            </button>
            <button type="button" class="mini-action-btn" data-note-quote="${escapeHtml(q.id)}">
              + 收进笔记
            </button>
          </div>
        </div>`;
      })
      .join("");

    return `
      <div class="dd-sub-heading">💬 原文金句库（点击复制标准引文：${escapeHtml("“原话”（作者，年份，PDF第X页）")}）</div>
      ${filterHtml}
      <div class="dd-list-stack">${cardsHtml}</div>
    `;
  }

  function renderTablesHtml(p, tables) {
    if (!tables.length) return "";
    return `
      <div class="dd-sub-heading">📋 一眼看懂对比表</div>
      <div class="dd-list-stack">
        ${tables
          .map(
            (t) => {
              const colCount = Array.isArray(t.columns) ? t.columns.length : 0;
              return `
          <div class="table-card" data-cols="${colCount}">
            <div class="dd-item-head-row">
              <div class="dd-item-head">${escapeHtml(t.title || "核心对比表")}</div>
              ${renderPageBadge(p, t.pdf_page)}
            </div>
            <div class="table-scroll-wrap">
              <table class="acad-table">
                <thead>
                  <tr>${(t.columns || []).map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr>
                </thead>
                <tbody>
                  ${(t.rows || [])
                    .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
                    .join("")}
                </tbody>
              </table>
            </div>
            ${colCount >= 3 ? `<div class="table-scroll-hint">← 左右滑动看完整对比 →</div>` : ""}
            ${t.takeaway ? `<div class="table-takeaway">要点：${escapeHtml(t.takeaway)}</div>` : ""}
          </div>`;
            }
          )
          .join("")}
      </div>
    `;
  }

  function openDeepDive(paperId) {
    const p = App.allPapers.find((x) => x.paper_id === paperId);
    if (!p) return;
    if (!App.openPaperId) App.dirtyWhileSheetOpen = false;
    App.openPaperId = paperId;

    const deep = p.deep_dive || {};
    const imp = deep.pa_implications || {};
    const quotes = Array.isArray(p.quotes) ? p.quotes : [];
    const quoteById = {};
    quotes.forEach((q) => {
      if (q && q.id) quoteById[q.id] = q;
    });

    const dialogueList = Array.isArray(deep.literature_dialogue) ? deep.literature_dialogue : [];
    const sectionMap = Array.isArray(deep.section_map) ? deep.section_map : [];
    const theoryList = Array.isArray(deep.theory_and_hypotheses) ? deep.theory_and_hypotheses : [];
    const mechanisms = Array.isArray(deep.mechanisms) ? deep.mechanisms : [];
    const tables = Array.isArray(deep.tables) ? deep.tables : [];
    const findingsList = Array.isArray(deep.findings_detail) ? deep.findings_detail : [];
    const glossary = Array.isArray(deep.jargon_glossary) ? deep.jargon_glossary : [];
    const critiques = Array.isArray(imp.reviewer_critiques) && imp.reviewer_critiques.length
      ? imp.reviewer_critiques
      : (imp.limitations_and_critique ? [imp.limitations_and_critique] : []);
    const related = computeRelatedPapers(p);
    const meta = p.meta || {};
    const swipe = p.swipe_card || {};

    const ptype = p.paper_type || "quantitative";
    const adaptiveMeta = ADAPTIVE_SECTION_META[ptype] || ADAPTIVE_SECTION_META.quantitative;

    const typePill = $("sheetTypePill");
    typePill.className = `type-pill type-${escapeHtml(ptype)}`;
    typePill.textContent = p.paper_type_label || "论文";
    const compactHeaderTitle = p.short_title || p.title || "";
    const fullArticleTitle = p.title || p.short_title || "";
    const showFullTitleInBody = Boolean(
      fullArticleTitle && (fullArticleTitle.trim() !== compactHeaderTitle.trim() || fullArticleTitle.length > 26)
    );
    $("sheetTitle").textContent = compactHeaderTitle;
    syncSheetHeaderButtons();

    // Dynamic Jump Nav (Mobile Top Pills + PC Sticky Left Nav)
    const hasMod2 = Boolean(theoryList.length || mechanisms.length || tables.length);
    const mod2Label = tables.length ? "② 逻辑与对比表" : "② 核心逻辑链";
    const mod5Label = quotes.length ? "⑤ 原话与名词" : "⑤ 术语大白话";

    const navItems = [
      { id: "sec-dialogue", label: "① 问题与背景", badge: dialogueList.length ? String(dialogueList.length) : "" },
    ];
    if (hasMod2) {
      const m2Count = mechanisms.length + tables.length;
      navItems.push({ id: "sec-framework", label: mod2Label, badge: m2Count ? String(m2Count) : "" });
    }
    navItems.push(
      { id: "sec-adaptive", label: adaptiveMeta.nav, badge: "", highlight: true },
      { id: "sec-findings", label: "④ 关键收获", badge: findingsList.length ? String(findingsList.length) : "" },
      { id: "sec-quotes", label: mod5Label, badge: quotes.length ? String(quotes.length) : "" },
      { id: "sec-toolkit", label: "⑥ 怎么用这篇", badge: related.length ? `关联${related.length}` : "" }
    );

    $("sheetJumpNav").innerHTML = navItems
      .map(
        (it, idx) =>
          `<a href="#${it.id}" class="${idx === 0 ? "active-jump" : ""} ${it.highlight ? "highlight-jump" : ""}">${escapeHtml(it.label)}</a>`
      )
      .join("");

    $("sheetSideNav").innerHTML = navItems
      .map(
        (it, idx) =>
          `<a href="#${it.id}" class="${idx === 0 ? "active-jump" : ""}"><span>${escapeHtml(it.label)}</span>${it.badge ? `<span class="side-nav-badge">${escapeHtml(it.badge)}</span>` : ""}</a>`
      )
      .join("");

    const noteVal = App.readingState.notes[paperId] || "";
    const qVerify = meta.quote_verify_summary;
    let verifyMetaStr = "";
    if (qVerify && qVerify.total > 0) {
      if (qVerify.scan_unchecked > 0) {
        verifyMetaStr = ` · <strong>原话核验：</strong>${qVerify.total} 条（扫描件未逐字核对）`;
      } else {
        verifyMetaStr = ` · <strong>原话核验：</strong>${qVerify.exact || 0} 精确 / ${qVerify.fuzzy || 0} 近似 / ${qVerify.unverified || 0} 未匹配`;
      }
    }

    $("sheetBody").innerHTML = `
      <div class="dd-article-head">
        ${showFullTitleInBody ? `<h2 class="dd-full-title">${escapeHtml(fullArticleTitle)}</h2>` : ""}
        <div class="dd-meta-card">
          <div class="dd-meta-line"><span class="dd-meta-k">作者</span><span class="dd-meta-v">${escapeHtml((p.authors || []).join("、") || "未知")}</span></div>
          <div class="dd-meta-line"><span class="dd-meta-k">出处</span><span class="dd-meta-v">${escapeHtml(p.journal || "未知来源")} (${escapeHtml(p.year || "未知")})</span></div>
          ${p.evidence_basis ? `<div class="dd-meta-line"><span class="dd-meta-k">证据</span><span class="dd-meta-v">${escapeHtml(p.evidence_basis)}</span></div>` : ""}
          ${(p.subfields || []).length ? `<div class="dd-meta-line"><span class="dd-meta-k">领域</span><span class="dd-meta-v">${escapeHtml((p.subfields || []).join(" · "))}</span></div>` : ""}
          ${(p.method_tags || []).length ? `<div class="dd-meta-line"><span class="dd-meta-k">标签</span><span class="dd-meta-v">${escapeHtml((p.method_tags || []).join(" · "))}</span></div>` : ""}
        </div>
      </div>

      ${
        swipe.hook
          ? `
      <div class="dd-opener-card">
        <div class="hook-label">💡 几句话先看懂这篇在搞什么</div>
        <div class="dd-opener-text">${escapeHtml(swipe.hook)}</div>
      </div>`
          : ""
      }

      <!-- Module ①: Problem & Academic Dialogue -->
      <section id="sec-dialogue" class="dd-section">
        <h3>🎯 一、这篇到底在解决什么问题？</h3>
        <div class="dd-card">${escapeHtml(deep.background_and_puzzle || swipe.puzzle_brief || "无")}</div>

        ${
          dialogueList.length
            ? `
          <div class="dd-sub-heading">🗣️ 作者在和谁「隔空对话」</div>
          <div class="dd-list-stack">
            ${dialogueList
              .map(
                (d) => `
              <div class="dd-item-card">
                <div class="dd-item-head-row">
                  <div class="dd-item-head">${escapeHtml(d.scholar_or_school)}</div>
                  <span class="stance-badge ${getStanceBadgeClass(d.stance)}">${escapeHtml(d.stance || "视角对话")}</span>
                </div>
                <div class="dd-item-body">${escapeHtml(d.point)}</div>
              </div>`
              )
              .join("")}
          </div>`
            : ""
        }

        ${
          sectionMap.length
            ? `
          <details class="section-map-details">
            <summary>
              <span>📑 全文脉络导图（共 ${sectionMap.length} 节，点此展开/收起）</span>
              ${App.isLocalServer && !p.is_demo ? `<span style="font-size:11.5px;color:var(--text-muted)">想看原文细节可直接点页码跳转</span>` : ""}
            </summary>
            <ul class="section-map-list">
              ${sectionMap
                .map(
                  (s) => `
                <li class="section-map-item">
                  <div class="section-map-main"><strong>${escapeHtml(s.section)}</strong>${escapeHtml(s.gist)}</div>
                  ${renderPageBadge(p, s.pdf_page)}
                </li>`
                )
                .join("")}
            </ul>
          </details>`
            : ""
        }
      </section>

      <!-- Module ②: Core Logic, Mechanisms & Comparison Tables (Zero Formulas) -->
      ${
        hasMod2
          ? `
      <section id="sec-framework" class="dd-section">
        <h3>🧩 二、核心思路、运作链条与对比表</h3>
        ${
          theoryList.length
            ? `
          <div class="dd-sub-heading">📌 核心观点 / 拆解维度</div>
          <div class="dd-list-stack">
            ${theoryList
              .map(
                (t) => `
              <div class="dd-item-card">
                <div class="dd-item-head">${escapeHtml(t.label)}</div>
                <div class="dd-item-body">${escapeHtml(t.plain_logic)}</div>
              </div>`
              )
              .join("")}
          </div>`
            : ""
        }

        ${
          mechanisms.length
            ? `
          <div class="dd-sub-heading">⚡ 事情是怎么一步步发生的（核心链条）</div>
          <div class="dd-list-stack">
            ${mechanisms
              .map(
                (m) => `
              <div class="mech-card">
                <div class="dd-item-head">${escapeHtml(m.name || "核心机制")}</div>
                ${
                  Array.isArray(m.steps) && m.steps.length
                    ? `<div class="mech-flow">${m.steps
                        .map((st, idx) => `${idx > 0 ? `<span class="mech-arrow">→</span>` : ""}<span class="mech-node">${escapeHtml(st)}</span>`)
                        .join("")}</div>`
                    : ""
                }
                ${m.plain_summary ? `<div class="dd-item-body">${escapeHtml(m.plain_summary)}</div>` : ""}
              </div>`
              )
              .join("")}
          </div>`
            : ""
        }

        ${renderTablesHtml(p, tables)}
      </section>`
          : ""
      }

      <!-- Module ③: Type-Adaptive Core -->
      <section id="sec-adaptive" class="dd-section">
        <h3>${escapeHtml(adaptiveMeta.title)}</h3>
        <div class="dd-method-box">
          ${buildAdaptiveCardsHtml(p)}
        </div>
      </section>

      <!-- Module ④: Findings, Hard Evidence & Anchored Quotes -->
      <section id="sec-findings" class="dd-section">
        <h3>📊 四、读完最该记住的发现与证据</h3>
        <div class="dd-list-stack">
          ${
            findingsList.length
              ? findingsList
                  .map((f) => {
                    const qids = Array.isArray(f.quote_ids) ? f.quote_ids.filter((id) => Boolean(quoteById[id])) : [];
                    return `
                  <div class="dd-item-card">
                    <div class="dd-item-head-row">
                      <div class="dd-item-head">${escapeHtml(f.finding)}</div>
                      ${
                        f.evidence_source
                          ? `<span class="ev-src-badge ${getEvidenceSourceBadgeClass(f.evidence_source)}">${escapeHtml(f.evidence_source)}</span>`
                          : ""
                      }
                    </div>
                    ${f.meaning ? `<div class="dd-item-body">${escapeHtml(f.meaning)}</div>` : ""}
                    ${f.evidence ? `<div class="dd-item-evidence"><strong>原文支撑：</strong>${escapeHtml(f.evidence)}</div>` : ""}
                    ${
                      qids.length
                        ? `<div class="quote-anchor-row">${qids
                            .map((qid) => {
                              const qObj = quoteById[qid];
                              const pgLabel = qObj && qObj.pdf_page > 0 ? ` · PDF第${qObj.pdf_page}页` : "";
                              const isUnv = qObj && qObj.verify_status === "unverified";
                              const isFuz = qObj && qObj.verify_status === "fuzzy";
                              const prefix = isUnv ? "📝 参考" : isFuz ? "≈ 原话" : "💬 原话";
                              return `<button type="button" class="quote-anchor-chip ${isUnv ? "is-unverified" : ""}" data-jump-quote="${escapeHtml(qid)}">${prefix} ${escapeHtml(qid)}${pgLabel}</button>`;
                            })
                            .join("")}</div>`
                        : ""
                    }
                  </div>`;
                  })
                  .join("")
              : `<div class="dd-card">见首屏核心结论。</div>`
          }
        </div>
      </section>

      <!-- Module ⑤: Verbatim Quote Library & Plain-Language Glossary -->
      <section id="sec-quotes" class="dd-section">
        <h3>📖 五、可引用原文金句 &amp; 陌生词大白话</h3>
        ${renderQuoteLibraryHtml(p)}

        <div class="dd-sub-heading">📘 陌生词大白话词典</div>
        <div class="glossary-grid">
          ${
            glossary.length
              ? glossary
                  .map(
                    (g) => `
                <div class="dd-item-card">
                  <div class="dd-item-head-row">
                    <div class="dd-item-head">
                      ${escapeHtml(g.term)}${g.en_term ? `<span class="glossary-en">${escapeHtml(g.en_term)}</span>` : ""}
                    </div>
                    ${g.term_type ? `<span class="dd-slot-badge">${escapeHtml(g.term_type)}</span>` : ""}
                  </div>
                  <div class="dd-item-body">${escapeHtml(g.plain_meaning)}</div>
                </div>`
                  )
                  .join("")
              : `<div class="dd-card">本篇未单独提取难点术语。</div>`
          }
        </div>
      </section>

      <!-- Module ⑥: Reader Takeaways, Writing Toolkit & Personal Notes -->
      <section id="sec-toolkit" class="dd-section">
        <h3>✍️ 六、这篇能怎么为你所用 &amp; 我的笔记</h3>

        ${
          imp.lit_review_sentence
            ? `
          <div class="lit-review-card">
            <div class="dd-item-head-row">
              <div class="dd-item-head">📚 可直接引用的文献综述句</div>
              <button type="button" class="mini-action-btn" data-copy-litreview="1">📋 复制综述句</button>
            </div>
            <div class="dd-item-body">${escapeHtml(imp.lit_review_sentence)}</div>
          </div>`
            : ""
        }

        <div class="dd-list-stack">
          ${
            imp.theoretical_contribution
              ? `
            <div class="dd-item-card">
              <div class="dd-item-head">🌟 这篇到底新在哪儿？</div>
              <div class="dd-item-body">${escapeHtml(imp.theoretical_contribution)}</div>
            </div>`
              : ""
          }
          ${
            imp.reusable_ideas
              ? `
            <div class="dd-item-card">
              <div class="dd-item-head">🧰 读完能拿来怎么用？（写作与思考借鉴）</div>
              <div class="dd-item-body">${escapeHtml(imp.reusable_ideas)}</div>
            </div>`
              : ""
          }
          ${
            critiques.length
              ? `
            <div class="dd-item-card">
              <div class="dd-item-head">🔍 辩证看待：还有哪些局限或盲区？</div>
              <ul class="critique-list">
                ${critiques.map((c, i) => `<li><strong>思考 ${i + 1}：</strong>${escapeHtml(c)}</li>`).join("")}
              </ul>
            </div>`
              : ""
          }
        </div>

        <div class="dd-sub-heading">📝 我的随手批注（自动保存 · 点击原话「+ 收进笔记」会自动追加）</div>
        <textarea id="sheetNoteInput" class="note-textarea" placeholder="随手记下可借鉴的指标、变量、理论缺口、原话引文或写作灵感（自动保存）...">${escapeHtml(noteVal)}</textarea>

        ${
          related.length
            ? `
          <div class="dd-sub-heading">🔗 本地论文库关联阅读</div>
          <div class="related-grid">
            ${related
              .map(
                (rel) => `
              <button type="button" class="related-card" data-open-related="${escapeHtml(rel.paper.paper_id)}">
                <div class="card-meta-row">
                  <span class="type-pill type-${escapeHtml(rel.paper.paper_type || "quantitative")}">${escapeHtml(rel.paper.paper_type_label || "论文")}</span>
                  <span class="meta-pill">${escapeHtml(rel.paper.year || "未知")} · ${escapeHtml(rel.paper.journal || "")}</span>
                </div>
                <div class="related-title">${escapeHtml(rel.paper.short_title || rel.paper.title)}</div>
                <div class="related-reason">${escapeHtml(rel.reason)}</div>
              </button>`
              )
              .join("")}
          </div>`
            : ""
        }
      </section>

      <div class="meta-footer">
        <strong>源文件：</strong>${escapeHtml(p.source_relpath || p.filename || "未知")}
        ${p.pdf_present === false && !p.is_demo ? "（原 PDF 已移出拖放目录，卡片仍保留）" : ""}<br/>
        <strong>拆解模型：</strong>${escapeHtml(meta.model_used || "-")} ·
        <strong>提取方式：</strong>${escapeHtml(meta.extraction_mode || "-")} ·
        <strong>页数：</strong>${escapeHtml(meta.page_count || "-")}
        ${meta.body_chars ? ` · <strong>正文约：</strong>${Number(meta.body_chars).toLocaleString()} 字` : ""}
        ${verifyMetaStr}
        ${meta.warning ? `<br/><strong>提示：</strong>${escapeHtml(meta.warning)}` : ""}
        ${
          App.isLocalServer && !p.is_demo && p.pdf_present !== false
            ? `<div class="meta-footer-actions">
                 <button type="button" class="pdf-page-btn" data-open-pdf="${escapeHtml(p.paper_id)}" data-pdf-page="1">📄 打开本地完整 PDF</button>
               </div>`
            : ""
        }
      </div>
    `;

    $("deepDiveBackdrop").classList.remove("hidden");
    const sheetBodyEl = $("sheetBody");
    sheetBodyEl.scrollTop = 0;
    const jumpNavEl = $("sheetJumpNav");
    if (jumpNavEl) jumpNavEl.scrollLeft = 0;
    const sideNavEl = $("sheetSideNav");
    if (sideNavEl) sideNavEl.scrollTop = 0;
    try {
      if (App.ignoreNextPopCount > 0) {
        App.repushSheetAfterPop = true;
      } else if (!App.sheetHistoryActive) {
        history.pushState({ paSwipeSheet: paperId }, "");
        App.sheetHistoryActive = true;
      }
    } catch (_) {}

    const noteEl = $("sheetNoteInput");
    noteEl.addEventListener("input", () => {
      const val = noteEl.value;
      if (val.trim()) {
        App.readingState.notes[paperId] = val;
      } else {
        delete App.readingState.notes[paperId];
      }
      App.readingState._ts.notes[paperId] = Date.now();
      App.dirtyWhileSheetOpen = true;
      saveLocalReadingState(true);
    });
  }

  function setDeepDiveActiveNav(activeId) {
    ["sheetJumpNav", "sheetSideNav"].forEach((navId) => {
      const nav = $(navId);
      if (!nav) return;
      nav.querySelectorAll("a[href^='#']").forEach((a) => {
        const isActive = a.getAttribute("href") === `#${activeId}`;
        a.classList.toggle("active-jump", isActive);
        if (isActive && navId === "sheetJumpNav") {
          try {
            a.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
          } catch (_) {}
        }
      });
    });
  }

  function updateDeepDiveActiveNav() {
    const body = $("sheetBody");
    if (!body || !App.openPaperId) return;
    const sections = Array.from(body.querySelectorAll(".dd-section[id]"));
    if (!sections.length) return;

    // If scrolled right to the bottom, activate the final section
    if (body.scrollHeight - body.clientHeight - body.scrollTop <= 24) {
      setDeepDiveActiveNav(sections[sections.length - 1].id);
      return;
    }

    const bodyTop = body.getBoundingClientRect().top;
    let activeId = sections[0].id;
    for (let i = 0; i < sections.length; i++) {
      const relTop = sections[i].getBoundingClientRect().top - bodyTop;
      if (relTop <= 48) {
        activeId = sections[i].id;
      }
    }
    setDeepDiveActiveNav(activeId);
  }

  function syncCardInPlace(paperId) {
    const isStar = Boolean(App.readingState.starred[paperId]);
    const isRead = Boolean(App.readingState.read[paperId]);
    const hasNote = Boolean((App.readingState.notes[paperId] || "").trim());

    const slide = Array.from(document.querySelectorAll("#swipeFeed .paper-slide")).find(
      (el) => el.getAttribute("data-paper-id") === paperId
    );
    if (slide) {
      const starBtn = slide.querySelector('[data-action="star"]');
      if (starBtn) {
        starBtn.classList.toggle("is-starred", isStar);
        starBtn.textContent = isStar ? "★" : "☆";
        starBtn.setAttribute("aria-label", isStar ? "取消收藏" : "收藏");
      }
      const readBtn = slide.querySelector('[data-action="read"]');
      if (readBtn) {
        readBtn.classList.toggle("is-read", isRead);
        readBtn.setAttribute("aria-label", isRead ? "恢复为未读" : "标记已读");
      }
      const metaRow = slide.querySelector(".card-meta-row");
      if (metaRow) {
        let readPill = metaRow.querySelector(".read-pill");
        if (isRead && !readPill) {
          readPill = document.createElement("span");
          readPill.className = "meta-pill read-pill";
          readPill.textContent = "✓ 已刷";
          metaRow.appendChild(readPill);
        } else if (!isRead && readPill) {
          readPill.remove();
        }
        let notePill = Array.from(metaRow.querySelectorAll(".meta-pill")).find(
          (el) => el.textContent && el.textContent.includes("有笔记")
        );
        if (hasNote && !notePill) {
          notePill = document.createElement("span");
          notePill.className = "meta-pill";
          notePill.textContent = "📝 有笔记";
          metaRow.appendChild(notePill);
        } else if (!hasNote && notePill) {
          notePill.remove();
        }
      }
    }
  }

  function refreshAfterReadingStateChange(paperId) {
    const nextFiltered = App.allPapers.filter(paperMatchesFilters);
    const sameOrder =
      nextFiltered.length === App.filteredPapers.length &&
      nextFiltered.every((p, i) => p.paper_id === App.filteredPapers[i].paper_id);
    if (sameOrder && App.viewMode === "swipe") {
      if (paperId) {
        syncCardInPlace(paperId);
      } else {
        App.filteredPapers.forEach((p) => syncCardInPlace(p.paper_id));
      }
      return;
    }
    applyFiltersAndRender(false);
  }

  function closeDeepDive(fromPopState = false) {
    if (!App.openPaperId) return;
    App.openPaperId = null;
    $("deepDiveBackdrop").classList.add("hidden");
    if (App.dirtyWhileSheetOpen) {
      App.dirtyWhileSheetOpen = false;
      refreshAfterReadingStateChange(null);
    }
    if (fromPopState) {
      App.sheetHistoryActive = false;
      App.repushSheetAfterPop = false;
    } else {
      try {
        if (App.repushSheetAfterPop) {
          App.repushSheetAfterPop = false;
        } else if (App.sheetHistoryActive) {
          App.sheetHistoryActive = false;
          App.ignoreNextPopCount++;
          history.back();
        }
      } catch (_) {}
    }
  }

  function syncSheetHeaderButtons() {
    if (!App.openPaperId) return;
    const isStar = Boolean(App.readingState.starred[App.openPaperId]);
    const isRead = Boolean(App.readingState.read[App.openPaperId]);
    const starBtn = $("sheetStarBtn");
    const readBtn = $("sheetReadBtn");
    starBtn.textContent = isStar ? "★" : "☆";
    starBtn.classList.toggle("is-starred", isStar);
    starBtn.setAttribute("aria-label", isStar ? "取消收藏" : "收藏");
    readBtn.classList.toggle("is-read", isRead);
    readBtn.setAttribute("aria-label", isRead ? "恢复为未读" : "标记已读");
  }

  function toggleStar(paperId) {
    const now = Date.now();
    if (App.readingState.starred[paperId]) {
      delete App.readingState.starred[paperId];
      showToast("已取消收藏");
    } else {
      App.readingState.starred[paperId] = now;
      showToast("已加入收藏 ⭐");
    }
    App.readingState._ts.starred[paperId] = now;
    saveLocalReadingState(true);
    syncSheetHeaderButtons();
    if (App.openPaperId) {
      App.dirtyWhileSheetOpen = true;
    } else {
      refreshAfterReadingStateChange(paperId);
    }
  }

  function toggleRead(paperId) {
    const now = Date.now();
    if (App.readingState.read[paperId]) {
      delete App.readingState.read[paperId];
      showToast("已恢复为未读");
    } else {
      App.readingState.read[paperId] = now;
      showToast("已标记为已刷 ✓");
    }
    App.readingState._ts.read[paperId] = now;
    saveLocalReadingState(true);
    syncSheetHeaderButtons();
    if (App.openPaperId) {
      App.dirtyWhileSheetOpen = true;
    } else {
      refreshAfterReadingStateChange(paperId);
    }
  }

  /* ---------- Advanced Filter Drawer ---------- */
  function openFilterDrawer() {
    const subfields = new Set();
    const methods = new Set();
    const folders = new Set();
    App.allPapers.forEach((p) => {
      (p.subfields || []).forEach((s) => subfields.add(s));
      (p.method_tags || []).forEach((m) => methods.add(m));
      if (p.folder_tag) folders.add(p.folder_tag);
    });

    const buildGroup = (title, attr, items, currentVal) => {
      if (!items.length) return "";
      return `
        <div>
          <div class="filter-group-title">${escapeHtml(title)}</div>
          <div class="filter-chip-wrap">
            <button class="chip ${!currentVal ? "active" : ""}" data-${attr}="">全部</button>
            ${items
              .map(
                (v) =>
                  `<button class="chip ${currentVal === v ? "active" : ""}" data-${attr}="${escapeHtml(v)}">${escapeHtml(v)}</button>`
              )
              .join("")}
          </div>
        </div>
      `;
    };

    $("filterContent").innerHTML = `
      <div>
        <div class="filter-group-title">阅读状态</div>
        <div class="filter-chip-wrap">
          ${[
            ["all", "全部"],
            ["unread", "未读"],
            ["starred", "⭐ 收藏"],
            ["read", "✓ 已读"],
          ]
            .map(
              ([val, label]) =>
                `<button class="chip ${App.filters.status === val ? "active" : ""}" data-adv-status="${val}">${label}</button>`
            )
            .join("")}
        </div>
      </div>
      ${buildGroup("子文件夹分类", "adv-folder", Array.from(folders).sort(), App.filters.folderTag)}
      ${buildGroup("公共管理子领域", "adv-subfield", Array.from(subfields).sort(), App.filters.subfield)}
      ${buildGroup("研究方法与分析标签", "adv-method", Array.from(methods).sort(), App.filters.methodTag)}
    `;

    $("filterBackdrop").classList.remove("hidden");
  }

  function resetAllFilters() {
    App.filters = {
      status: "all",
      paperType: "",
      subfield: "",
      methodTag: "",
      folderTag: "",
      query: "",
    };
    $("searchInput").value = "";
    $("filterBackdrop").classList.add("hidden");
    applyFiltersAndRender(true);
  }

  function updateLibraryInfoText() {
    const readCount = Object.keys(App.readingState.read).length;
    const starCount = Object.keys(App.readingState.starred).length;
    const v2Count = App.allPapers.filter((p) => Number(p.card_schema_version || 1) >= 2).length;
    $("libraryInfoText").innerHTML = `
      <strong>论文池累计：</strong>${App.allPapers.length} 篇${App.isDemoOnly ? "（当前为演示样例）" : `（v2 深度卡 ${v2Count} 篇 · 新论文自动累加排在最前，旧卡片永久保留）`}<br/>
      <strong>阅读进度：</strong>已刷 ${readCount} 篇 · 收藏 ${starCount} 篇<br/>
      <strong>最后更新：</strong>${escapeHtml(App.updatedAt || "刚刚")}<br/>
      <strong>运行模式：</strong>${App.isLocalServer ? "电脑本地/局域网实时模式（支持 PDF 页码直跳）" : "云端静态私人网页模式"}
    `;
  }

  /* ---------- Event Wiring ---------- */
  function bindEvents() {
    // Unlock form
    $("unlockForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pw = $("passcodeInput").value.trim();
      if (!pw) return;
      const ok = await bootLoad(pw);
      if (ok) {
        if ($("rememberPasscode").checked) {
          localStorage.setItem(STORAGE_KEYS.passcode, pw);
        } else {
          localStorage.removeItem(STORAGE_KEYS.passcode);
        }
      }
    });

    // Theme & font size controls
    $("btnThemeToggle").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme");
      applyTheme(cur === "dark" ? "light" : "dark");
    });
    if ($("btnFontToggle")) {
      $("btnFontToggle").addEventListener("click", cycleFontSize);
    }
    if ($("sheetFontBtn")) {
      $("sheetFontBtn").addEventListener("click", cycleFontSize);
    }
    document.querySelectorAll(".seg-btn[data-font-size]").forEach((btn) => {
      btn.addEventListener("click", () => {
        applyFontSize(btn.getAttribute("data-font-size"), true);
      });
    });
    document.querySelectorAll(".seg-btn[data-theme-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        applyTheme(btn.getAttribute("data-theme-choice"));
      });
    });

    // View toggle
    $("btnViewToggle").addEventListener("click", () => {
      App.viewMode = App.viewMode === "swipe" ? "list" : "swipe";
      renderActiveView(false);
    });

    // Search bar
    $("btnSearchToggle").addEventListener("click", () => {
      const wrap = $("searchBarWrap");
      wrap.classList.toggle("hidden");
      if (!wrap.classList.contains("hidden")) $("searchInput").focus();
    });
    $("searchInput").addEventListener("input", (e) => {
      App.filters.query = e.target.value.trim();
      applyFiltersAndRender(true);
    });
    $("btnSearchClear").addEventListener("click", () => {
      $("searchInput").value = "";
      App.filters.query = "";
      applyFiltersAndRender(true);
    });

    // Quick filter strip
    document.querySelector(".quick-strip").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      const st = btn.getAttribute("data-status");
      const tp = btn.getAttribute("data-type");
      if (st) {
        App.filters.status = st;
        if (st === "all") App.filters.paperType = "";
      } else if (tp) {
        App.filters.paperType = App.filters.paperType === tp ? "" : tp;
      }
      applyFiltersAndRender(true);
    });

    // Swipe feed scroll tracking (debounced)
    let scrollTimer = null;
    $("swipeFeed").addEventListener("scroll", () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const feed = $("swipeFeed");
        const slideH = feed.clientHeight || 1;
        const idx = Math.round(feed.scrollTop / slideH);
        if (idx !== App.activeIndex && idx >= 0 && idx < App.filteredPapers.length) {
          App.activeIndex = idx;
          updateCounter();
        }
      }, 80);
    });

    // Swipe feed button & PDF page jump delegation
    $("swipeFeed").addEventListener("click", (e) => {
      const pdfBtn = e.target.closest("[data-open-pdf]");
      if (pdfBtn) {
        e.stopPropagation();
        openLocalPdfPage(pdfBtn.getAttribute("data-open-pdf"), Number(pdfBtn.getAttribute("data-pdf-page") || 1));
        return;
      }
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.getAttribute("data-action");
      const id = btn.getAttribute("data-id");
      if (action === "open") openDeepDive(id);
      else if (action === "star") toggleStar(id);
      else if (action === "read") toggleRead(id);
      else if (action === "next") scrollToSlide(Number(btn.getAttribute("data-index")));
      else if (action === "top") scrollToSlide(0);
    });

    // List view click
    $("listView").addEventListener("click", (e) => {
      const item = e.target.closest(".list-item");
      if (!item) return;
      App.activeIndex = Number(item.getAttribute("data-list-index") || 0);
      openDeepDive(item.getAttribute("data-id"));
    });

    // Deep dive controls & dynamic nav (mobile top pills + PC side nav)
    $("sheetCloseBtn").addEventListener("click", () => closeDeepDive(false));
    $("deepDiveBackdrop").addEventListener("click", (e) => {
      if (e.target === $("deepDiveBackdrop")) closeDeepDive(false);
    });

    function handleJumpNavClick(e) {
      const link = e.target.closest('a[href^="#"]');
      if (!link) return;
      e.preventDefault();
      const targetId = link.getAttribute("href").slice(1);
      const targetEl = document.getElementById(targetId);
      const body = $("sheetBody");
      if (targetEl && body) {
        const delta = targetEl.getBoundingClientRect().top - body.getBoundingClientRect().top;
        body.scrollTo({ top: Math.max(0, body.scrollTop + delta - 12), behavior: "smooth" });
        setDeepDiveActiveNav(targetId);
      }
    }
    $("sheetJumpNav").addEventListener("click", handleJumpNavClick);
    $("sheetSideNav").addEventListener("click", handleJumpNavClick);

    let ddScrollTimer = null;
    $("sheetBody").addEventListener("scroll", () => {
      clearTimeout(ddScrollTimer);
      ddScrollTimer = setTimeout(updateDeepDiveActiveNav, 60);
    });

    // Deep dive body delegated interactions: PDF jump, quote filter, quote copy, +note, anchor jump, lit review copy, related papers
    $("sheetBody").addEventListener("click", (e) => {
      const pdfBtn = e.target.closest("[data-open-pdf]");
      if (pdfBtn) {
        openLocalPdfPage(pdfBtn.getAttribute("data-open-pdf"), Number(pdfBtn.getAttribute("data-pdf-page") || 1));
        return;
      }

      const filterBtn = e.target.closest("[data-quote-filter]");
      if (filterBtn) {
        const chosen = filterBtn.getAttribute("data-quote-filter");
        const bar = filterBtn.closest(".quote-filter-bar");
        if (bar) {
          bar.querySelectorAll("[data-quote-filter]").forEach((b) => b.classList.toggle("active", b === filterBtn));
        }
        $("sheetBody").querySelectorAll(".quote-card[data-quote-category]").forEach((card) => {
          const match = chosen === "all" || card.getAttribute("data-quote-category") === chosen;
          card.classList.toggle("hidden", !match);
        });
        return;
      }

      const jumpQ = e.target.closest("[data-jump-quote]");
      if (jumpQ) {
        const qid = jumpQ.getAttribute("data-jump-quote");
        // Ensure quote isn't hidden by an active category filter
        const allBtn = $("sheetBody").querySelector('[data-quote-filter="all"]');
        if (allBtn && !allBtn.classList.contains("active")) allBtn.click();
        const qEl = document.getElementById(`quote-${qid}`);
        if (qEl) {
          qEl.scrollIntoView({ behavior: "smooth", block: "center" });
          qEl.classList.add("flash-highlight");
          setTimeout(() => qEl.classList.remove("flash-highlight"), 1400);
        }
        return;
      }

      const copyQ = e.target.closest("[data-copy-quote]");
      if (copyQ && App.openPaperId) {
        const p = App.allPapers.find((x) => x.paper_id === App.openPaperId);
        const q = p && (p.quotes || []).find((it) => it.id === copyQ.getAttribute("data-copy-quote"));
        if (p && q) {
          copyTextToClipboard(formatQuoteCitation(p, q), "已复制引文格式 📋");
        }
        return;
      }

      const noteQ = e.target.closest("[data-note-quote]");
      if (noteQ && App.openPaperId) {
        const p = App.allPapers.find((x) => x.paper_id === App.openPaperId);
        const q = p && (p.quotes || []).find((it) => it.id === noteQ.getAttribute("data-note-quote"));
        if (p && q) {
          appendToPaperNote(p.paper_id, formatQuoteCitation(p, q));
        }
        return;
      }

      const copyLit = e.target.closest("[data-copy-litreview]");
      if (copyLit && App.openPaperId) {
        const p = App.allPapers.find((x) => x.paper_id === App.openPaperId);
        const sent = p && p.deep_dive && p.deep_dive.pa_implications && p.deep_dive.pa_implications.lit_review_sentence;
        if (sent) {
          copyTextToClipboard(sent, "已复制文献综述句 📋");
        }
        return;
      }

      const relBtn = e.target.closest("[data-open-related]");
      if (relBtn) {
        openDeepDive(relBtn.getAttribute("data-open-related"));
      }
    });

    window.addEventListener("popstate", () => {
      if (App.ignoreNextPopCount > 0) {
        App.ignoreNextPopCount--;
        if (App.repushSheetAfterPop && App.openPaperId) {
          App.repushSheetAfterPop = false;
          try {
            history.pushState({ paSwipeSheet: App.openPaperId }, "");
            App.sheetHistoryActive = true;
          } catch (_) {}
        }
        return;
      }
      if (App.openPaperId) {
        closeDeepDive(true);
      } else {
        App.sheetHistoryActive = false;
      }
    });
    $("sheetStarBtn").addEventListener("click", () => {
      if (App.openPaperId) toggleStar(App.openPaperId);
    });
    $("sheetReadBtn").addEventListener("click", () => {
      if (App.openPaperId) toggleRead(App.openPaperId);
    });

    // Filter drawer
    $("btnFilterToggle").addEventListener("click", openFilterDrawer);
    $("btnFilterClose").addEventListener("click", () => $("filterBackdrop").classList.add("hidden"));
    $("filterBackdrop").addEventListener("click", (e) => {
      if (e.target === $("filterBackdrop")) $("filterBackdrop").classList.add("hidden");
    });
    $("btnFilterReset").addEventListener("click", resetAllFilters);
    $("btnFilterApply").addEventListener("click", () => {
      $("filterBackdrop").classList.add("hidden");
      applyFiltersAndRender(true);
    });
    $("filterContent").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      if (btn.hasAttribute("data-adv-status")) App.filters.status = btn.getAttribute("data-adv-status");
      if (btn.hasAttribute("data-adv-folder")) App.filters.folderTag = btn.getAttribute("data-adv-folder");
      if (btn.hasAttribute("data-adv-subfield")) App.filters.subfield = btn.getAttribute("data-adv-subfield");
      if (btn.hasAttribute("data-adv-method")) App.filters.methodTag = btn.getAttribute("data-adv-method");
      openFilterDrawer();
    });

    // More drawer
    $("btnMoreToggle").addEventListener("click", () => {
      updateLibraryInfoText();
      $("moreBackdrop").classList.remove("hidden");
    });
    $("btnMoreClose").addEventListener("click", () => $("moreBackdrop").classList.add("hidden"));
    $("moreBackdrop").addEventListener("click", (e) => {
      if (e.target === $("moreBackdrop")) $("moreBackdrop").classList.add("hidden");
    });
    $("btnRefreshData").addEventListener("click", async () => {
      $("moreBackdrop").classList.add("hidden");
      await bootLoad(App.passcode || localStorage.getItem(STORAGE_KEYS.passcode) || "");
      showToast("已刷新最新论文数据");
    });
    $("btnTriggerScan").addEventListener("click", async () => {
      $("moreBackdrop").classList.add("hidden");
      const headers = buildAuthHeaders(App.passcode);
      try {
        const resp = await fetch("./api/scan", { method: "POST", headers });
        const data = await resp.json();
        showToast(data.message || "已开始扫描");
      } catch (_) {
        showToast("触发扫描失败");
      }
    });
    $("btnExportState").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(App.readingState, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `pa-swipe-state-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("已导出阅读记录与笔记");
    });
    $("btnImportState").addEventListener("click", () => $("importStateFile").click());
    $("importStateFile").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        mergeReadingState(parsed);
        applyFiltersAndRender(false);
        $("moreBackdrop").classList.add("hidden");
        showToast("已合并导入阅读记录");
      } catch (_) {
        showToast("JSON 文件格式有误");
      }
      e.target.value = "";
    });
    $("btnLockNow").addEventListener("click", () => {
      localStorage.removeItem(STORAGE_KEYS.passcode);
      App.passcode = "";
      clearPdfBlobCache();
      App.openPaperId = null;
      App.sheetHistoryActive = false;
      App.repushSheetAfterPop = false;
      App.allPapers = [];
      App.filteredPapers = [];
      $("deepDiveBackdrop").classList.add("hidden");
      $("swipeFeed").innerHTML = "";
      $("listView").innerHTML = "";
      $("sheetBody").innerHTML = "";
      $("moreBackdrop").classList.add("hidden");
      showUnlockScreen("");
    });

    // Keyboard shortcuts for PC reading
    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") {
        if (e.key === "Escape") e.target.blur();
        return;
      }
      if (e.key === "Escape") {
        if (!$("filterBackdrop").classList.contains("hidden")) {
          $("filterBackdrop").classList.add("hidden");
          return;
        }
        if (!$("moreBackdrop").classList.contains("hidden")) {
          $("moreBackdrop").classList.add("hidden");
          return;
        }
      }
      if (App.openPaperId) {
        if (e.key === "Escape" || e.key === "ArrowLeft") closeDeepDive();
        else if (e.key.toLowerCase() === "s") toggleStar(App.openPaperId);
        else if (e.key.toLowerCase() === "d") toggleRead(App.openPaperId);
        return;
      }
      if (App.viewMode !== "swipe" || !App.filteredPapers.length) return;
      const cur = App.filteredPapers[App.activeIndex];
      if (e.key === "ArrowDown" || e.key.toLowerCase() === "j") {
        e.preventDefault();
        scrollToSlide(App.activeIndex + 1);
      } else if (e.key === "ArrowUp" || e.key.toLowerCase() === "k") {
        e.preventDefault();
        scrollToSlide(App.activeIndex - 1);
      } else if (e.key === "Enter" || e.key === "ArrowRight" || e.key.toLowerCase() === "o") {
        if (cur) openDeepDive(cur.paper_id);
      } else if (e.key.toLowerCase() === "s" && cur) {
        toggleStar(cur.paper_id);
      } else if (e.key.toLowerCase() === "d" && cur) {
        toggleRead(cur.paper_id);
      }
    });

    window.addEventListener("beforeunload", clearPdfBlobCache);
  }

  /* ---------- Init ---------- */
  function registerServiceWorker() {
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    let savedTheme = "dark";
    let savedFontSize = "standard";
    let savedPasscode = "";
    try {
      savedTheme = localStorage.getItem(STORAGE_KEYS.theme) || "dark";
      savedFontSize = localStorage.getItem(STORAGE_KEYS.fontSize) || "standard";
      savedPasscode = localStorage.getItem(STORAGE_KEYS.passcode) || "";
    } catch (_) {}
    applyTheme(savedTheme);
    applyFontSize(savedFontSize, false);
    loadLocalReadingState();
    bindEvents();
    registerServiceWorker();
    bootLoad(savedPasscode, { isAutoBoot: Boolean(savedPasscode) });
  });
})();
