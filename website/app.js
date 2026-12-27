(function () {
  "use strict";

  var RELEASE_BASE = "https://github.com/marcuslong0618/JarvisAI-public/releases/download/v3.1.0/";
  var MIN_SUBMIT_MS = 1500;
  var pageLoadedAt = Date.now();
  var runtimeConfig = window.JARVIS_CONFIG || {};
  var TURNSTILE_SITE_KEY = String(runtimeConfig.TURNSTILE_SITE_KEY || "").trim();
  var turnstileWidgetId = null;
  var turnstileToken = "";

  function initTurnstile() {
    var slot = document.getElementById("turnstile-slot");
    if (!slot) return;
    if (!TURNSTILE_SITE_KEY) {
      slot.innerHTML = "";
      var hint = document.createElement("p");
      hint.className = "turnstile-hint";
      hint.textContent = "人机验证未配置（设置 TURNSTILE_SITE_KEY 后将自动启用 Cloudflare Turnstile 校验）。";
      slot.appendChild(hint);
      return;
    }
    window.onJarvisTurnstileLoad = function () {
      if (!window.turnstile || typeof window.turnstile.render !== "function") return;
      turnstileWidgetId = window.turnstile.render(slot, {
        sitekey: TURNSTILE_SITE_KEY,
        theme: "dark",
        callback: function (token) { turnstileToken = token || ""; },
        "expired-callback": function () { turnstileToken = ""; },
        "error-callback": function () { turnstileToken = ""; }
      });
    };
    var script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onJarvisTurnstileLoad&render=explicit";
    script.async = true;
    script.defer = true;
    document.head.appendChild(script);
  }

  function resetTurnstileIfNeeded() {
    if (TURNSTILE_SITE_KEY && window.turnstile && turnstileWidgetId !== null) {
      try { window.turnstile.reset(turnstileWidgetId); } catch (_) {}
      turnstileToken = "";
    }
  }

  function hasHoneypotValue() {
    var w = document.getElementById("hp-website");
    var h = document.getElementById("hp-field");
    return Boolean((w && w.value && w.value.trim()) || (h && h.value && h.value.trim()));
  }

  var OS_CONFIG = {
    windows: {
      label: "下载 Windows 客户端",
      sub: "v3.1.0 · .exe",
      url: RELEASE_BASE + "Jarvis-Desktop-v3.1.0-Windows-x64-setup.exe"
    },
    macos: {
      label: "下载 macOS 客户端",
      sub: "v3.1.0 · .zip",
      url: RELEASE_BASE + "Jarvis-Desktop-v3.1.0-macOS.zip"
    },
    android: {
      label: "下载 Android 客户端",
      sub: "v3.1.0 · .apk",
      url: RELEASE_BASE + "JarvisAI-3.1.0-android.apk"
    },
    ios: {
      label: "下载 iOS 客户端",
      sub: "v3.1.0 · .ipa",
      url: RELEASE_BASE + "JarvisAI-3.1.0-unsigned.ipa"
    }
  };

  function detectOS() {
    var ua = (navigator.userAgent || "").toLowerCase();
    var platform = "";

    if (navigator.userAgentData && navigator.userAgentData.platform) {
      platform = navigator.userAgentData.platform.toLowerCase();
    } else if (navigator.platform) {
      platform = navigator.platform.toLowerCase();
    }

    if (ua.indexOf("android") !== -1 || platform.indexOf("android") !== -1) {
      return "android";
    }

    var isIPadOS = platform === "macintel" && typeof navigator.maxTouchPoints === "number" && navigator.maxTouchPoints > 1;
    if (/iphone|ipad|ipod/.test(ua) || isIPadOS) {
      return "ios";
    }

    if (platform.indexOf("win") !== -1 || ua.indexOf("windows") !== -1) {
      return "windows";
    }

    if (platform.indexOf("mac") !== -1 || ua.indexOf("mac os") !== -1 || ua.indexOf("macintosh") !== -1) {
      return "macos";
    }

    return null;
  }

  function applyDetectedOS() {
    var os = detectOS();
    if (!os || !OS_CONFIG[os]) {
      return;
    }

    var config = OS_CONFIG[os];
    var heroBtn = document.getElementById("hero-download-btn");
    var heroBtnLabel = document.getElementById("hero-download-label");
    var heroBtnSub = document.getElementById("hero-download-sub");

    if (heroBtn && heroBtnLabel) {
      heroBtn.setAttribute("href", config.url);
      heroBtnLabel.textContent = config.label;
      if (heroBtnSub) {
        heroBtnSub.textContent = config.sub;
        heroBtnSub.hidden = false;
      }
    }

    var cards = document.querySelectorAll(".download-card[data-os]");
    cards.forEach(function (card) {
      if (card.getAttribute("data-os") === os) {
        card.classList.add("is-recommended");
      } else {
        card.classList.remove("is-recommended");
      }
    });
  }

  function initMobileMenu() {
    var toggle = document.getElementById("mobile-menu-toggle");
    var menu = document.getElementById("mobile-menu");
    if (!toggle || !menu) {
      return;
    }

    function setOpen(open) {
      menu.classList.toggle("is-open", open);
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    }

    toggle.addEventListener("click", function () {
      var isOpen = menu.classList.contains("is-open");
      setOpen(!isOpen);
    });

    menu.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        setOpen(false);
      });
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && menu.classList.contains("is-open")) {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  var API_BASE = "https://api.trumpcard.cn";
  var FP_STORAGE_KEY = "jarvis_preregister_device_fp";
  var cachedFingerprint = "";

  function detectPlatformForApi() {
    var os = detectOS();
    return os || "web";
  }

  function getCanvasFingerprint() {
    try {
      var canvas = document.createElement("canvas");
      canvas.width = 240;
      canvas.height = 48;
      var ctx = canvas.getContext("2d");
      if (!ctx) return "no-canvas-2d";
      ctx.textBaseline = "top";
      ctx.font = "14px 'Arial', sans-serif";
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, 240, 48);
      ctx.fillStyle = "#000000";
      ctx.fillText("JarvisAI-Beta-FP-2027", 6, 8);
      ctx.strokeStyle = "#111113";
      ctx.beginPath();
      ctx.arc(190, 24, 14, 0, Math.PI * 2);
      ctx.stroke();
      return canvas.toDataURL();
    } catch (_err) {
      return "canvas-unavailable";
    }
  }

  async function sha256HexBrowser(input) {
    if (window.crypto && window.crypto.subtle && typeof TextEncoder !== "undefined") {
      var bytes = new TextEncoder().encode(input);
      var digest = await window.crypto.subtle.digest("SHA-256", bytes);
      var arr = Array.from(new Uint8Array(digest));
      return arr.map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    }
    var h1 = 0x811c9dc5;
    var h2 = 0x9e3779b9;
    for (var i = 0; i < input.length; i++) {
      var c = input.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    }
    return ("fp-" + h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0") + "-fallback");
  }

  async function getOrCreateDeviceFingerprint() {
    if (cachedFingerprint && cachedFingerprint.length >= 16) {
      return cachedFingerprint;
    }
    try {
      var stored = window.localStorage.getItem(FP_STORAGE_KEY);
      if (stored && stored.length >= 16) {
        cachedFingerprint = stored;
        return stored;
      }
    } catch (_err) {
      // ignore storage errors
    }

    var platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    var tz = "";
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch (_err) {
      tz = "";
    }
    var langs = Array.isArray(navigator.languages) ? navigator.languages.join(",") : (navigator.language || "");
    var raw = [
      navigator.userAgent || "",
      platform,
      String(window.screen ? window.screen.width : 0) + "x" + String(window.screen ? window.screen.height : 0),
      String(window.devicePixelRatio || 1),
      tz,
      langs,
      String(navigator.hardwareConcurrency || 0),
      getCanvasFingerprint()
    ].join("|");

    var fp = await sha256HexBrowser(raw);
    cachedFingerprint = fp;
    try {
      window.localStorage.setItem(FP_STORAGE_KEY, fp);
    } catch (_err) {
      // ignore storage errors
    }
    return fp;
  }

  async function refreshPreregisterStats() {
    var totalEl = document.getElementById("prereg-total-text");
    var t1El = document.getElementById("tier1-remaining");
    var t2El = document.getElementById("tier2-remaining");
    if (!totalEl || !t1El || !t2El) return;

    try {
      var resp = await fetch(API_BASE + "/v1/auth/preregister-stats", { method: "GET" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      var data = await resp.json();
      var total = Number(data.total_registered || 0);
      var t1Limit = Number(data.tier1_limit || 20);
      var t1Remain = Math.max(0, Number(data.tier1_remaining || 0));
      var t2Limit = Number(data.tier2_limit || 80);
      var t2Remain = Math.max(0, Number(data.tier2_remaining || 0));

      totalEl.textContent = "已预注册 " + total + " 位 · 席位实时更新";
      t1El.textContent = t1Remain > 0 ? ("剩余 " + t1Remain + " / " + t1Limit) : "已抢光 (0 / " + t1Limit + ")";
      t1El.classList.toggle("is-exhausted", t1Remain === 0);
      t2El.textContent = t2Remain > 0 ? ("剩余 " + t2Remain + " / " + t2Limit) : "已抢光 (0 / " + t2Limit + ")";
      t2El.classList.toggle("is-exhausted", t2Remain === 0);
    } catch (_err) {
      totalEl.textContent = "实时余量同步中 · 请稍后刷新";
    }
  }

  function initPreregistration() {
    var form = document.getElementById("prereg-form");
    if (!form) return;

    var emailInput = document.getElementById("prereg-email");
    var otpInput = document.getElementById("prereg-otp");
    var passwordInput = document.getElementById("prereg-password");
    var nicknameInput = document.getElementById("prereg-nickname");
    var sendOtpBtn = document.getElementById("send-otp-btn");
    var submitBtn = document.getElementById("prereg-submit-btn");
    var feedbackEl = document.getElementById("prereg-feedback");
    var fpHintEl = document.getElementById("prereg-fp-hint");
    var successBox = document.getElementById("prereg-success");
    var cooldownTimer = null;

    function showFeedback(message, isError) {
      if (!feedbackEl) return;
      feedbackEl.textContent = message;
      feedbackEl.classList.toggle("is-error", Boolean(isError));
      feedbackEl.hidden = false;
    }

    function hideFeedback() {
      if (!feedbackEl) return;
      feedbackEl.hidden = true;
    }

    function startCooldown(seconds) {
      if (cooldownTimer) clearInterval(cooldownTimer);
      var remain = seconds;
      sendOtpBtn.disabled = true;
      sendOtpBtn.textContent = remain + "s 后重发";
      cooldownTimer = setInterval(function () {
        remain -= 1;
        if (remain <= 0) {
          clearInterval(cooldownTimer);
          cooldownTimer = null;
          sendOtpBtn.disabled = false;
          sendOtpBtn.textContent = "发送验证码";
        } else {
          sendOtpBtn.textContent = remain + "s 后重发";
        }
      }, 1000);
    }

    getOrCreateDeviceFingerprint().then(function (fp) {
      if (fpHintEl) {
        fpHintEl.textContent = "设备指纹已就绪：" + fp.slice(0, 12) + "…";
      }
    });

    initTurnstile();
    refreshPreregisterStats();

    function checkHumanGuards() {
      if (hasHoneypotValue()) {
        showFeedback("请求被安全策略拦截", true);
        return false;
      }
      if (Date.now() - pageLoadedAt < MIN_SUBMIT_MS) {
        showFeedback("操作过快，请稍后再试", true);
        return false;
      }
      if (TURNSTILE_SITE_KEY && !turnstileToken) {
        showFeedback("请先完成 Cloudflare Turnstile 人机验证", true);
        return false;
      }
      return true;
    }

    sendOtpBtn.addEventListener("click", async function () {
      hideFeedback();
      if (!checkHumanGuards()) return;
      var email = (emailInput.value || "").trim();
      if (!email || email.indexOf("@") === -1) {
        showFeedback("请输入有效的邮箱地址", true);
        emailInput.focus();
        return;
      }

      sendOtpBtn.disabled = true;
      sendOtpBtn.textContent = "发送中…";
      try {
        var otpBody = { email: email, purpose: "register" };
        if (turnstileToken) otpBody.turnstile_token = turnstileToken;
        var resp = await fetch(API_BASE + "/v1/auth/send-otp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(otpBody)
        });
        var data = await resp.json().catch(function () { return {}; });
        if (!resp.ok) {
          var errMsg = (data && data.error && data.error.message) || "验证码发送失败，请稍后重试";
          showFeedback(errMsg, true);
          sendOtpBtn.disabled = false;
          sendOtpBtn.textContent = "发送验证码";
          return;
        }
        var cd = Number(data.cooldown_seconds || 60);
        startCooldown(cd > 0 ? cd : 60);
        showFeedback("验证码已发送至 " + email + "，请在 5 分钟内完成验证", false);
      } catch (_err) {
        showFeedback("网络异常，无法连接至注册服务，请稍后重试", true);
        sendOtpBtn.disabled = false;
        sendOtpBtn.textContent = "发送验证码";
      } finally {
        resetTurnstileIfNeeded();
      }
    });

    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      hideFeedback();
      if (!checkHumanGuards()) return;

      var email = (emailInput.value || "").trim();
      var otpCode = (otpInput.value || "").trim();
      var password = passwordInput.value || "";
      var nickname = (nicknameInput.value || "").trim();

      if (!email || email.indexOf("@") === -1) {
        showFeedback("请输入有效的邮箱地址", true);
        return;
      }
      if (!otpCode) {
        showFeedback("请输入 6 位邮箱验证码", true);
        return;
      }
      if (password.length < 8) {
        showFeedback("密码长度至少需要 8 位", true);
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = "正在锁定席位…";

      try {
        var fp = await getOrCreateDeviceFingerprint();
        var regBody = {
          email: email,
          otp_code: otpCode,
          password: password,
          nickname: nickname,
          device_fingerprint: fp,
          platform: detectPlatformForApi()
        };
        if (turnstileToken) regBody.turnstile_token = turnstileToken;
        var resp = await fetch(API_BASE + "/v1/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(regBody)
        });
        var data = await resp.json().catch(function () { return {}; });
        if (!resp.ok) {
          var errMsg = (data && data.error && data.error.message) || "预注册失败，请检查输入信息后重试";
          showFeedback(errMsg, true);
          submitBtn.disabled = false;
          submitBtn.textContent = "立即预注册并锁定席位";
          return;
        }

        form.hidden = true;
        if (successBox) {
          var rank = data.preregister_rank || "--";
          var credits = data.bonus_credits !== undefined ? data.bonus_credits : "--";
          var grantedModel = data.granted_model || "";
          var discount = data.beta_discount_percent || 70;

          document.getElementById("success-rank-title").textContent = "你是第 " + rank + " 位内测用户";
          document.getElementById("success-credits").textContent = credits + " 积分";
          var modelBox = document.getElementById("success-model-box");
          var modelEl = document.getElementById("success-model");
          if (grantedModel) {
            modelEl.textContent = grantedModel;
            modelBox.hidden = false;
          } else {
            modelBox.hidden = true;
          }
          document.getElementById("success-tier").textContent = "内测用户";
          document.getElementById("success-discount").textContent = "未来正式版 " + (discount / 10) + " 折";
          successBox.hidden = false;
        }

        refreshPreregisterStats();
      } catch (_err) {
        showFeedback("网络异常，预注册请求失败，请稍后重试", true);
        submitBtn.disabled = false;
        submitBtn.textContent = "立即预注册并锁定席位";
      } finally {
        resetTurnstileIfNeeded();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    applyDetectedOS();
    initMobileMenu();
    initPreregistration();
  });
})();
