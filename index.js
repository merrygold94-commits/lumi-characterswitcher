export function setup(ctx) {
  if (typeof window.__spindleCharSwitcherCleanup === "function") {
    try {
      window.__spindleCharSwitcherCleanup();
    } catch (_) {}
  }

  const RULES_KEY = "spindle_char_rules_v1";
  const DEFAULT_RULE_KEY = "spindle_char_default_rule_v1";
  const CACHE_PROFILES_KEY = "spindle_char_profiles_cache_v1";
  const LAST_STATE_KEY = "spindle_char_last_applied_v1";

  let isApplying = false;

  function loadLastApplied() {
    try {
      return JSON.parse(localStorage.getItem(LAST_STATE_KEY) || "null") || { charKey: "", sig: "" };
    } catch (_) {
      return { charKey: "", sig: "" };
    }
  }

  function saveLastApplied(charKey, sig) {
    try {
      localStorage.setItem(LAST_STATE_KEY, JSON.stringify({ charKey, sig }));
    } catch (_) {}
  }

  function clearLastApplied() {
    try {
      localStorage.removeItem(LAST_STATE_KEY);
    } catch (_) {}
  }

  function buildRuleSignature(rule) {
    if (!rule) return "";
    return [
      (rule.chatProfileName || "").trim(),
      (rule.presetName || "").trim(),
      (rule.summaryProfileName || "").trim()
    ].join("|");
  }

  function loadRules() {
    try {
      const data = JSON.parse(localStorage.getItem(RULES_KEY) || "{}");
      return data && typeof data === "object" ? data : {};
    } catch (_) {
      return {};
    }
  }

  function saveRules(rules) {
    try {
      localStorage.setItem(RULES_KEY, JSON.stringify(rules));
    } catch (_) {}
  }

  function loadDefaultRule() {
    try {
      return JSON.parse(localStorage.getItem(DEFAULT_RULE_KEY) || "null");
    } catch (_) {
      return null;
    }
  }

  function saveDefaultRule(rule) {
    try {
      localStorage.setItem(DEFAULT_RULE_KEY, JSON.stringify(rule));
    } catch (_) {}
  }

  function showToast(msg, duration = 3400) {
    let toast = document.getElementById("spindle-cs-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "spindle-cs-toast";
      toast.style.cssText = `
        position: fixed; bottom: 84px; left: 50%; transform: translateX(-50%);
        z-index: 2147483647; background: rgba(24, 24, 32, 0.96); color: #f3f4f6;
        border: 1px solid rgba(167, 139, 250, 0.5); border-radius: 999px;
        padding: 8px 16px; font-size: 12px; font-weight: 600;
        box-shadow: 0 8px 24px rgba(0,0,0,0.5); pointer-events: none;
        transition: opacity 0.2s; max-width: 92vw; text-align: center;
      `;
      document.documentElement.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.opacity = "1";
    clearTimeout(toast._t);
    toast._t = setTimeout(() => {
      toast.style.opacity = "0";
    }, duration);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || "").replace(/\s+/g, "").toLowerCase();

  async function getProfilesSafe() {
    let cachedList = null;
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_PROFILES_KEY) || "[]");
      if (Array.isArray(cached) && cached.length > 0) cachedList = cached;
    } catch (_) {}

    if (typeof ctx.connections?.list === "function") {
      try {
        const fetchPromise = Promise.resolve(ctx.connections.list())
          .then((apiList) => {
            if (Array.isArray(apiList) && apiList.length > 0) {
              try {
                localStorage.setItem(CACHE_PROFILES_KEY, JSON.stringify(apiList));
              } catch (_) {}
              return apiList;
            }
            return null;
          })
          .catch(() => null);

        if (cachedList) {
          void fetchPromise;
          return cachedList;
        }

        const apiList = await Promise.race([
          fetchPromise,
          new Promise((resolve) => setTimeout(() => resolve(null), 900))
        ]);
        if (apiList) return apiList;
      } catch (_) {}
    }

    if (cachedList) return cachedList;

    const scanned = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const raw = localStorage.getItem(k);
        if (!raw || (!raw.includes("openrouter") && !raw.includes("gemini") && !raw.includes("claude"))) continue;
        const parsed = JSON.parse(raw);
        const arr = Array.isArray(parsed) ? parsed : (parsed?.profiles || parsed?.connections || []);
        if (Array.isArray(arr)) {
          arr.forEach((item) => {
            if (item && item.name && !scanned.some((x) => x.name === item.name)) {
              scanned.push({
                id: item.id || item.name,
                name: item.name,
                model: item.model || item.modelId || ""
              });
            }
          });
        }
      }
    } catch (_) {}

    return scanned;
  }

  function getHeaderCharacterNameFast() {
    const headerLeaves = Array.from(document.querySelectorAll("header span, header div, header h1, header h2, nav span")).filter((el) => {
      if (el.closest("#spindle-cs-overlay, #spindle-cs-btn")) return false;
      if (el.children.length > 0) return false;
      const t = (el.textContent || "").trim();
      if (t.length < 1 || t.length > 30) return false;
      const r = el.getBoundingClientRect();
      return (
        r.top >= 4 &&
        r.top <= 52 &&
        r.left >= 28 &&
        r.left <= window.innerWidth * 0.55
      );
    });
    if (headerLeaves.length > 0) {
      headerLeaves.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      return (headerLeaves[0].textContent || "").trim();
    }
    return "";
  }

  async function getCurrentCharacter(fastMode = false) {
    const domName = getHeaderCharacterNameFast();
    if (fastMode && domName) {
      return { charId: "", charName: domName };
    }

    let charId = "";
    let charName = "";

    if (typeof ctx.state?.get === "function") {
      try {
        const active = await Promise.race([
          Promise.resolve(ctx.state.get("chat.active")),
          new Promise((resolve) => setTimeout(() => resolve(null), fastMode ? 300 : 900))
        ]);
        if (active) {
          charId = active.characterId || active.character_id || "";
          charName = active.characterName || active.name || "";
        }
      } catch (_) {}
    }

    if (!charName && charId && typeof ctx.characters?.get === "function") {
      try {
        const ch = await Promise.race([
          Promise.resolve(ctx.characters.get(charId)),
          new Promise((resolve) => setTimeout(() => resolve(null), fastMode ? 300 : 800))
        ]);
        if (ch?.name) charName = ch.name;
      } catch (_) {}
    }

    if (!charName && domName) {
      charName = domName;
    }

    return { charId, charName };
  }

  function getReactProps(el) {
    if (!el) return null;
    const pk = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return pk ? el[pk] : null;
  }

  function setReactSelectValue(sel, value) {
    if (!sel) return false;
    const lastValue = sel.value;
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set;
    if (nativeSetter) {
      nativeSetter.call(sel, value);
    } else {
      sel.value = value;
    }

    if (sel._valueTracker) {
      sel._valueTracker.setValue(lastValue);
    }

    const props = getReactProps(sel);
    if (props && typeof props.onChange === "function") {
      try {
        props.onChange({
          target: sel,
          currentTarget: sel,
          type: "change",
          preventDefault() {},
          stopPropagation() {}
        });
      } catch (_) {}
    }

    sel.dispatchEvent(new Event("input", { bubbles: true }));
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function findClickableWrapper(el) {
    if (!el) return null;
    let cur = el;
    while (cur && cur !== document.body) {
      const props = getReactProps(cur);
      const hasHandler =
        props &&
        (typeof props.onClick === "function" ||
          typeof props.onPointerDown === "function" ||
          typeof props.onMouseDown === "function" ||
          typeof props.onTouchStart === "function" ||
          typeof props.onTouchEnd === "function");
      if (
        hasHandler ||
        cur.tagName === "BUTTON" ||
        cur.getAttribute("role") === "combobox" ||
        cur.getAttribute("role") === "button" ||
        cur.getAttribute("role") === "option" ||
        cur.hasAttribute("aria-haspopup")
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return el;
  }

  function triggerNativeTap(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const cx = Math.max(1, rect.left + rect.width / 2);
    const cy = Math.max(1, rect.top + rect.height / 2);

    let cur = el;
    let invoked = false;
    while (cur && cur !== document.body) {
      const props = getReactProps(cur);
      if (props) {
        const fakeEvent = {
          preventDefault() {},
          stopPropagation() {},
          target: cur,
          currentTarget: cur,
          button: 0,
          buttons: 1,
          type: "click",
          nativeEvent: new MouseEvent("click", { bubbles: true, clientX: cx, clientY: cy })
        };
        if (typeof props.onTouchStart === "function") {
          try { props.onTouchStart({ ...fakeEvent, type: "touchstart" }); invoked = true; } catch (_) {}
        }
        if (typeof props.onPointerDown === "function") {
          try { props.onPointerDown({ ...fakeEvent, type: "pointerdown" }); invoked = true; } catch (_) {}
        }
        if (typeof props.onMouseDown === "function") {
          try { props.onMouseDown({ ...fakeEvent, type: "mousedown" }); invoked = true; } catch (_) {}
        }
        if (typeof props.onTouchEnd === "function") {
          try { props.onTouchEnd({ ...fakeEvent, type: "touchend" }); invoked = true; } catch (_) {}
        }
        if (typeof props.onClick === "function") {
          try { props.onClick(fakeEvent); invoked = true; } catch (_) {}
        }
        if (invoked) break;
      }
      cur = cur.parentElement;
    }

    try {
      if (typeof Touch === "function" && typeof TouchEvent === "function") {
        const touchObj = new Touch({
          identifier: Date.now(),
          target: el,
          clientX: cx,
          clientY: cy,
          pageX: cx + window.scrollX,
          pageY: cy + window.scrollY,
          radiusX: 4,
          radiusY: 4,
          rotationAngle: 0,
          force: 1
        });
        el.dispatchEvent(new TouchEvent("touchstart", {
          bubbles: true, cancelable: true, view: window,
          touches: [touchObj], targetTouches: [touchObj], changedTouches: [touchObj]
        }));
        el.dispatchEvent(new TouchEvent("touchend", {
          bubbles: true, cancelable: true, view: window,
          touches: [], targetTouches: [], changedTouches: [touchObj]
        }));
      }
    } catch (_) {}

    try {
      const common = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: 0 };
      el.dispatchEvent(new PointerEvent("pointerdown", { ...common, pointerId: 1, pointerType: "touch", isPrimary: true }));
      el.dispatchEvent(new MouseEvent("mousedown", { ...common, buttons: 1 }));
      el.dispatchEvent(new PointerEvent("pointerup", { ...common, pointerId: 1, pointerType: "touch", isPrimary: true }));
      el.dispatchEvent(new MouseEvent("mouseup", { ...common, buttons: 0 }));
      el.click();
    } catch (_) {}

    return invoked;
  }

  function getBottomTextarea() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const textareas = Array.from(document.querySelectorAll("textarea")).filter((el) => {
      if (el.closest("#spindle-ghost-panel, #spindle-ghost-cfg-modal, #spindle-lumitalk-overlay, #spindle-cs-overlay")) {
        return false;
      }
      if (el.offsetParent === null && window.getComputedStyle(el).position !== "fixed") return false;
      const r = el.getBoundingClientRect();
      return r.width > 120 && r.height > 0 && r.top > vh * 0.4 && r.bottom <= vh + 10 && r.left >= -5 && r.right <= vw + 5;
    });
    if (textareas.length === 0) return null;
    textareas.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    return textareas[textareas.length - 1];
  }

  function isSettingsDrawerOpen() {
    return Boolean(
      Array.from(document.querySelectorAll("*")).find((el) => {
        if (el.closest("#spindle-cs-overlay")) return false;
        if (el.children.length > 0) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const t = (el.textContent || "").trim();
        return t === "Weaver" || t === "Council";
      })
    );
  }

  async function ensureSettingsModalOpen() {
    if (isSettingsDrawerOpen()) return false;

    const topButtons = Array.from(document.querySelectorAll("button, [role='button']")).filter((btn) => {
      if (btn.closest("#spindle-cs-btn, #spindle-lumitalk-btn, #spindle-cs-overlay")) return false;
      const r = btn.getBoundingClientRect();
      return r.width > 0 && r.top >= 0 && r.top <= 64 && r.left >= window.innerWidth * 0.84;
    });

    if (topButtons.length > 0) {
      triggerNativeTap(topButtons[topButtons.length - 1]);
      for (let i = 0; i < 14; i++) {
        await sleep(100);
        if (isSettingsDrawerOpen()) {
          await sleep(280);
          return true;
        }
      }
    }
    return false;
  }

  async function clickSettingsTopTab(tabLabel) {
    for (let retry = 0; retry < 4; retry++) {
      const allLeaves = Array.from(document.querySelectorAll("*")).filter((el) => {
        if (el.closest("#spindle-cs-overlay")) return false;
        if (el.children.length > 0) return false;
        return (el.textContent || "").trim() === tabLabel;
      });

      for (const leaf of allLeaves) {
        const btn = leaf.closest("button, [role='tab'], [role='button']") || leaf;
        const r = btn.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.top >= 0 && r.top <= 145) {
          let p = btn.parentElement;
          while (p && p !== document.body) {
            if (p.scrollWidth > p.clientWidth) {
              p.scrollLeft = Math.max(0, btn.offsetLeft - 40);
              break;
            }
            p = p.parentElement;
          }
          await sleep(100);
          triggerNativeTap(btn);
          await sleep(450);
          return true;
        }
      }
      await sleep(150);
    }
    return false;
  }

  async function pickFromOpenedSheet(keywords, beforeNodes, triggerEl) {
    const kws = keywords.map(norm).filter(Boolean);
    if (kws.length === 0) return false;

    for (let attempt = 0; attempt < 15; attempt++) {
      const selects = Array.from(document.querySelectorAll("select")).filter(
        (s) => !s.closest("#spindle-cs-overlay")
      );
      for (const sel of selects) {
        const opt = Array.from(sel.options).find((o) =>
          kws.some((kw) => norm(o.text).includes(kw) || norm(o.value).includes(kw))
        );
        if (opt) {
          setReactSelectValue(sel, opt.value);
          await sleep(280);
          return true;
        }
      }

      const newMatches = Array.from(document.querySelectorAll("*")).filter((el) => {
        if (el.closest("#spindle-cs-overlay")) return false;
        if (triggerEl && (el === triggerEl || triggerEl.contains(el))) return false;
        if (beforeNodes.has(el)) return false;
        if (el.children.length > 0) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const txt = norm(el.textContent || "");
        return kws.some((kw) => txt.includes(kw));
      });

      if (newMatches.length > 0) {
        newMatches.sort((a, b) => (a.textContent || "").length - (b.textContent || "").length);
        triggerNativeTap(findClickableWrapper(newMatches[0]));
        await sleep(360);
        return true;
      }

      const optionMatches = Array.from(
        document.querySelectorAll("[role='option'], [role='listbox'] *, [data-radix-popper-content-wrapper] *")
      ).filter((el) => {
        if (el.closest("#spindle-cs-overlay")) return false;
        if (triggerEl && (el === triggerEl || triggerEl.contains(el))) return false;
        if (el.children.length > 0) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const txt = norm(el.textContent || "");
        return kws.some((kw) => txt.includes(kw));
      });

      if (optionMatches.length > 0) {
        optionMatches.sort((a, b) => (a.textContent || "").length - (b.textContent || "").length);
        triggerNativeTap(findClickableWrapper(optionMatches[0]));
        await sleep(360);
        return true;
      }

      await sleep(140);
    }
    return false;
  }

  async function switchChatProfile(profileName, profileModel, profiles, alreadyOpened) {
    if (!profileName || !profileName.trim()) return { ok: true, skipped: true, openedModal: false };
    const kw = norm(profileName);

    const targetObj = profiles.find((p) => norm(p.name) === kw || norm(p.name).includes(kw));
    if (targetObj && targetObj.id) {
      try {
        if (typeof ctx.connections?.setActiveAcknowledged === "function") {
          await Promise.resolve(ctx.connections.setActiveAcknowledged(targetObj.id));
          return { ok: true, openedModal: false };
        }
        if (typeof ctx.connections?.setActive === "function") {
          await Promise.resolve(ctx.connections.setActive(targetObj.id));
          return { ok: true, openedModal: false };
        }
      } catch (_) {}
    }

    const openedByUs = alreadyOpened ? false : await ensureSettingsModalOpen();
    const tabOk = await clickSettingsTopTab("연결");
    if (!tabOk) return { ok: false, openedModal: openedByUs };

    const cardLeaf = Array.from(document.querySelectorAll("*")).find((el) => {
      if (el.closest("#spindle-cs-overlay")) return false;
      if (el.children.length > 0) return false;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.top < 110) return false;
      const txt = norm(el.textContent || "");
      return txt === kw || (profileModel && txt.includes(norm(profileModel)));
    });

    if (cardLeaf) {
      triggerNativeTap(findClickableWrapper(cardLeaf));
      await sleep(320);
      return { ok: true, openedModal: openedByUs };
    }

    return { ok: false, openedModal: openedByUs };
  }

  async function switchLoomPreset(presetName) {
    if (!presetName || !presetName.trim()) return null;
    const tabOk = await clickSettingsTopTab("프리셋");
    if (!tabOk) return false;

    const kw = norm(presetName);

    for (let i = 0; i < 10; i++) {
      const selects = Array.from(document.querySelectorAll("select")).filter(
        (s) => !s.closest("#spindle-cs-overlay")
      );

      for (const sel of selects) {
        const opts = Array.from(sel.options);
        const isPresetSelect = opts.some((o) => /\(블록\s*\d+개\)/.test(o.text || ""));
        if (isPresetSelect) {
          const targetOpt = opts.find((o) => norm(o.text).includes(kw));
          if (targetOpt) {
            if (sel.value === targetOpt.value) return true;

            setReactSelectValue(sel, targetOpt.value);
            await sleep(380);

            if (sel.value !== targetOpt.value) {
              setReactSelectValue(sel, targetOpt.value);
              await sleep(380);
            }

            await sleep(280);
            return sel.value === targetOpt.value;
          }
        }
      }

      for (const sel of selects) {
        const targetOpt = Array.from(sel.options).find((o) => norm(o.text).includes(kw));
        if (targetOpt) {
          setReactSelectValue(sel, targetOpt.value);
          await sleep(450);
          return true;
        }
      }

      await sleep(130);
    }

    const blockLeaf = Array.from(document.querySelectorAll("*")).find((el) => {
      if (el.closest("#spindle-cs-overlay")) return false;
      if (el.children.length > 1) return false;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      return /\(블록\s*\d+개\)/.test(el.textContent || "");
    });

    if (!blockLeaf) return false;
    if (norm(blockLeaf.textContent || "").includes(kw)) return true;

    const trigger = findClickableWrapper(blockLeaf);
    if (!trigger) return false;

    const beforeNodes = new Set(document.querySelectorAll("*"));
    triggerNativeTap(trigger);
    await sleep(320);

    const ok = await pickFromOpenedSheet([presetName], beforeNodes, trigger);
    if (ok) await sleep(380);
    return ok;
  }

  async function switchSummaryProfile(profileName, profileModel) {
    if (!profileName || !profileName.trim()) return null;
    const tabOk = await clickSettingsTopTab("요약");
    if (!tabOk) return false;

    const kw = norm(profileName);
    const modelKw = norm(profileModel);
    const searchKws = [profileName, profileModel].filter(Boolean);

    const labelRegex = /^(연결\s*프로필|요약\s*프로필|요약\s*모델|연결\s*모델|프로필|모델)$/;
    const findSummaryLabel = () =>
      Array.from(document.querySelectorAll("*")).find((el) => {
        if (el.closest("#spindle-cs-overlay")) return false;
        if (el.children.length > 0) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || r.top < 90) return false;
        return labelRegex.test((el.textContent || "").trim());
      });

    if (!findSummaryLabel()) {
      const dedicatedLeaf = Array.from(document.querySelectorAll("*")).find(
        (el) =>
          !el.closest("#spindle-cs-overlay") &&
          el.children.length === 0 &&
          /전용\s*연결|커스텀\s*연결|별도\s*연결/.test((el.textContent || "").trim())
      );
      if (dedicatedLeaf) {
        triggerNativeTap(findClickableWrapper(dedicatedLeaf));
        await sleep(380);
      }
    }

    for (let attempt = 0; attempt < 7; attempt++) {
      const selects = Array.from(document.querySelectorAll("select")).filter(
        (s) => !s.closest("#spindle-cs-overlay")
      );
      for (const sel of selects) {
        const opt = Array.from(sel.options).find((o) => {
          const ot = norm(o.text);
          const ov = norm(o.value);
          return (kw && (ot.includes(kw) || ov.includes(kw))) || (modelKw && (ot.includes(modelKw) || ov.includes(modelKw)));
        });
        if (opt) {
          setReactSelectValue(sel, opt.value);
          await sleep(300);
          return true;
        }
      }

      const lbl = findSummaryLabel();
      if (lbl) {
        lbl.scrollIntoView?.({ block: "center", inline: "nearest" });
        await sleep(160);
        const lblRect = lbl.getBoundingClientRect();

        const underElements = Array.from(document.querySelectorAll("*")).filter((el) => {
          if (el.closest("#spindle-cs-overlay")) return false;
          if (el === lbl || el.contains(lbl)) return false;
          const r = el.getBoundingClientRect();
          return (
            r.width >= 24 &&
            r.height >= 16 &&
            r.top >= lblRect.bottom - 4 &&
            r.top <= lblRect.bottom + 110
          );
        });

        if (underElements.length > 0) {
          underElements.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
          const trigger = findClickableWrapper(underElements[0]) || underElements[0];

          const curTxt = norm(trigger.innerText || trigger.textContent || "");
          if ((kw && curTxt.includes(kw)) || (modelKw && curTxt.includes(modelKw))) {
            return true;
          }

          const beforeNodes = new Set(document.querySelectorAll("*"));
          triggerNativeTap(trigger);
          await sleep(320);

          if (document.querySelectorAll("*").length === beforeNodes.size) {
            const innerBtn = trigger.querySelector("button, [role='combobox'], svg") || underElements[0];
            if (innerBtn) {
              triggerNativeTap(innerBtn);
              await sleep(280);
            }
          }

          if (document.querySelectorAll("*").length === beforeNodes.size) {
            trigger.focus?.();
            for (const key of ["Enter", " ", "ArrowDown"]) {
              trigger.dispatchEvent(new KeyboardEvent("keydown", { key, code: key === " " ? "Space" : key, bubbles: true }));
              await sleep(150);
              if (document.querySelectorAll("*").length > beforeNodes.size) break;
            }
          }

          const picked = await pickFromOpenedSheet(searchKws, beforeNodes, trigger);
          if (picked) {
            await sleep(260);
            return true;
          }
        }
      }

      await sleep(160);
    }

    return false;
  }

  async function applyCharacterRule(displayTitle, rule, charKey = "") {
    if (!rule || (!rule.chatProfileName && !rule.presetName && !rule.summaryProfileName)) return;
    if (isApplying) return;
    isApplying = true;
    showToast(`👤 [${displayTitle}] 자동 세팅 적용 중...`, 2400);

    try {
      const profiles = await getProfilesSafe();
      const status = [];
      let openedByUs = false;

      if (rule.summaryProfileName) {
        if (!openedByUs) {
          openedByUs = await ensureSettingsModalOpen();
        }
        const okSum = await switchSummaryProfile(rule.summaryProfileName, rule.summaryProfileModel || "");
        status.push(`요약:${okSum ? rule.summaryProfileName : "실패"}`);
        await sleep(200);
      }

      if (rule.chatProfileName) {
        const chatRes = await switchChatProfile(
          rule.chatProfileName,
          rule.chatProfileModel || "",
          profiles,
          openedByUs || isSettingsDrawerOpen()
        );
        if (chatRes.openedModal) openedByUs = true;
        status.push(`대화:${chatRes.ok ? rule.chatProfileName : "실패"}`);
      }

      if (rule.presetName) {
        if (!openedByUs) {
          openedByUs = await ensureSettingsModalOpen();
        }
        const okPreset = await switchLoomPreset(rule.presetName);
        status.push(`프리셋:${okPreset ? rule.presetName : "실패"}`);
        await sleep(400);
      }

      await sleep(250);
      if (openedByUs) {
        const closeBtn = Array.from(document.querySelectorAll("button")).find((btn) => {
          if (btn.closest("#spindle-cs-overlay")) return false;
          const r = btn.getBoundingClientRect();
          const txt = (btn.textContent || "").trim();
          return (
            r.width > 0 &&
            r.top >= 80 &&
            r.top <= 170 &&
            r.left >= window.innerWidth * 0.8 &&
            (txt === "✕" || txt === "×" || btn.querySelector("svg"))
          );
        });
        if (closeBtn) triggerNativeTap(closeBtn);
        else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      }

      saveLastApplied(charKey, buildRuleSignature(rule));
      showToast(`✅ [${displayTitle}] ${status.join(" · ")}`, 3800);
    } catch (err) {
      showToast(`❌ 전환 실패: ${err?.message || err}`);
    } finally {
      isApplying = false;
    }
  }

  // 같은 채팅방(또는 이미 동일한 세팅이 적용된 방) 재입장 시 건너뜀
  async function watchCharacterChange() {
    if (isApplying) return;
    if (!getBottomTextarea()) return;

    const { charId, charName } = await getCurrentCharacter(true);
    const key = charId || norm(charName);
    if (!key) return;

    const rules = loadRules();
    const matched =
      (charId && rules[charId]) ||
      Object.values(rules).find((r) => charName && norm(r.charName) === norm(charName));

    const targetRule = matched || loadDefaultRule();
    if (!targetRule || (!targetRule.chatProfileName && !targetRule.presetName && !targetRule.summaryProfileName)) {
      return;
    }

    const nextSig = buildRuleSignature(targetRule);
    const prev = loadLastApplied();

    // 방을 나갔다 다시 들어와도 같은 캐릭터이거나 세팅 조합이 완전히 같으면 실행 생략
    if (prev.charKey === key || (prev.sig && prev.sig === nextSig)) {
      return;
    }

    if (matched) {
      await applyCharacterRule(matched.charName || charName, matched, key);
    } else {
      await applyCharacterRule(`${charName || "기본"} (기본값)`, targetRule, key);
    }
  }

  function injectStyles() {
    if (document.getElementById("spindle-cs-style")) return;
    const style = document.createElement("style");
    style.id = "spindle-cs-style";
    style.textContent = `
      #spindle-cs-btn {
        position: relative;
        background: transparent;
        border: 1px solid transparent;
        border-radius: 8px;
        width: 32px;
        height: 32px;
        padding: 0;
        margin-right: 4px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        vertical-align: middle;
        cursor: pointer;
        flex-shrink: 0;
        touch-action: manipulation;
        transition: background 0.15s;
      }
      #spindle-cs-btn:active {
        background: rgba(139, 92, 246, 0.25);
      }
      #spindle-cs-card-btn {
        margin-left: 8px;
        background: rgba(139, 92, 246, 0.25);
        border: 1px solid rgba(139, 92, 246, 0.55);
        color: #ddd6fe;
        border-radius: 8px;
        padding: 4px 9px;
        font-size: 11.5px;
        font-weight: 700;
        cursor: pointer;
        vertical-align: middle;
        touch-action: manipulation;
      }
      #spindle-cs-overlay {
        position: fixed !important;
        inset: 0 !important;
        z-index: 2147483647 !important;
        background: rgba(10, 10, 14, 0.82) !important;
        backdrop-filter: blur(6px) !important;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
        box-sizing: border-box;
      }
      #spindle-cs-modal {
        width: 100%;
        max-width: 390px;
        max-height: 88vh;
        background: #1b1a22;
        border: 1px solid rgba(255,255,255,0.12);
        border-radius: 18px;
        padding: 18px;
        color: #f3f4f6;
        display: flex;
        flex-direction: column;
        gap: 12px;
        overflow-y: auto;
        font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif;
        box-shadow: 0 20px 50px rgba(0,0,0,0.7);
      }
      .scs-box {
        background: #24222e;
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 13px;
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .scs-lbl {
        font-size: 11px;
        color: #9ca3af;
        margin-bottom: -3px;
      }
      .scs-select, .scs-input {
        width: 100%;
        box-sizing: border-box;
        background: #1a1822;
        border: 1px solid rgba(255,255,255,0.14);
        border-radius: 9px;
        padding: 8px 10px;
        color: #ffffff;
        font-size: 12.5px;
        outline: none;
      }
      .scs-select:focus, .scs-input:focus { border-color: #8b5cf6; }
      .scs-btn {
        border: none;
        background: #8b5cf6;
        color: #ffffff;
        border-radius: 8px;
        padding: 8px 12px;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
      }
      .scs-mini-btn {
        border: 1px solid rgba(255,255,255,0.15);
        background: rgba(255,255,255,0.06);
        color: #e5e7eb;
        border-radius: 7px;
        padding: 4px 8px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .scs-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        background: #1a1822;
        border: 1px solid rgba(255,255,255,0.08);
        padding: 8px 10px;
        border-radius: 9px;
        font-size: 12px;
        gap: 8px;
      }
    `;
    document.head.appendChild(style);
  }

  function ensureModal() {
    if (document.getElementById("spindle-cs-overlay")) return;
    const overlay = document.createElement("div");
    overlay.id = "spindle-cs-overlay";
    overlay.innerHTML = `
      <div id="spindle-cs-modal">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span style="font-size:16px; font-weight:700;">👤 캐릭터별 모델 · 프리셋 설정</span>
          <button type="button" id="scs-close-btn" style="background:transparent; border:none; color:#9ca3af; font-size:20px; cursor:pointer; padding:4px 8px;">✕</button>
        </div>

        <div style="font-size:12px; color:#9ca3af; line-height:1.45;">
          캐릭터 채팅방에 들어가면 지정된 <b>요약 모델 · 대화 모델 · 프리셋</b> 순으로 자동 전환됩니다. (같은 방 재입장 시에는 건너뜁니다)
        </div>

        <div class="scs-box" style="border-color: rgba(139,92,246,0.35);">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:13px; font-weight:700; color:#c4b5fd;">캐릭터 규칙 추가 / 수정</span>
            <button type="button" class="scs-mini-btn" id="scs-fill-cur-char">현재 방 캐릭터 불러오기</button>
          </div>

          <span class="scs-lbl">캐릭터 이름</span>
          <input class="scs-input" id="scs-char-name" placeholder="예: 권재혁" />
          <input type="hidden" id="scs-char-id" />

          <span class="scs-lbl">대화 모델 프로필</span>
          <select class="scs-select" id="scs-chat-select"></select>
          <input class="scs-input" id="scs-chat-manual" placeholder="대화 모델 이름 직접 입력" style="display:none;" />

          <span class="scs-lbl">Loom 프리셋 이름 (일부만 적어도 일치)</span>
          <input class="scs-input" id="scs-preset-name" placeholder="예: 유저 사칭" />

          <span class="scs-lbl">요약 전용 연결 프로필</span>
          <select class="scs-select" id="scs-sum-select"></select>
          <input class="scs-input" id="scs-sum-manual" placeholder="요약 모델 이름 직접 입력" style="display:none;" />

          <button type="button" class="scs-btn" id="scs-save-char" style="margin-top:3px;">
            💾 이 캐릭터 설정 저장
          </button>
        </div>

        <div class="scs-box">
          <span style="font-size:12.5px; font-weight:700; color:#e5e7eb;">등록된 캐릭터 목록</span>
          <div id="scs-char-list" style="display:flex; flex-direction:column; gap:6px;"></div>
        </div>

        <div class="scs-box">
          <span style="font-size:12.5px; font-weight:700; color:#d1d5db;">기본값 (미등록 캐릭터 입장 시 자동 복귀)</span>
          <span class="scs-lbl">기본 대화 모델</span>
          <select class="scs-select" id="scs-def-chat"></select>
          <span class="scs-lbl">기본 Loom 프리셋 이름</span>
          <input class="scs-input" id="scs-def-preset" placeholder="예: 커스텀 프리셋 (비워두면 변경 안 함)" />
          <span class="scs-lbl">기본 요약 전용 모델</span>
          <select class="scs-select" id="scs-def-sum"></select>
          <button type="button" class="scs-mini-btn" id="scs-save-def" style="margin-top:3px; padding:7px;">
            기본값 저장
          </button>
        </div>
      </div>
    `;
    document.documentElement.appendChild(overlay);

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) overlay.style.display = "none";
    });
    overlay.querySelector("#scs-close-btn").addEventListener("click", () => {
      overlay.style.display = "none";
    });

    const charNameInput = overlay.querySelector("#scs-char-name");
    const charIdInput = overlay.querySelector("#scs-char-id");
    const chatSelect = overlay.querySelector("#scs-chat-select");
    const chatManual = overlay.querySelector("#scs-chat-manual");
    const presetInput = overlay.querySelector("#scs-preset-name");
    const sumSelect = overlay.querySelector("#scs-sum-select");
    const sumManual = overlay.querySelector("#scs-sum-manual");
    const defChatSelect = overlay.querySelector("#scs-def-chat");
    const defPresetInput = overlay.querySelector("#scs-def-preset");
    const defSumSelect = overlay.querySelector("#scs-def-sum");

    chatSelect.addEventListener("change", () => {
      chatManual.style.display = chatSelect.value === "__MANUAL__" ? "block" : "none";
    });
    sumSelect.addEventListener("change", () => {
      sumManual.style.display = sumSelect.value === "__MANUAL__" ? "block" : "none";
    });

    overlay.querySelector("#scs-fill-cur-char").addEventListener("click", async () => {
      const { charId, charName } = await getCurrentCharacter(false);
      if (!charName && !charId) {
        showToast("채팅방 안에서 눌러주세요.");
        return;
      }
      charIdInput.value = charId || "";
      charNameInput.value = charName || "";
      showToast(`현재 캐릭터 [${charName}] 입력됨`);
    });

    const renderList = () => {
      const box = overlay.querySelector("#scs-char-list");
      const rules = loadRules();
      const entries = Object.entries(rules);
      if (entries.length === 0) {
        box.innerHTML = `<span style="font-size:11.5px; color:#6b7280;">아직 등록된 캐릭터가 없습니다.</span>`;
        return;
      }
      box.innerHTML = "";
      entries.forEach(([key, rule]) => {
        const row = document.createElement("div");
        row.className = "scs-row";
        row.innerHTML = `
          <div style="display:flex; flex-direction:column; gap:2px; min-width:0;">
            <span style="font-weight:700; color:#ddd6fe;">${rule.charName}</span>
            <span style="font-size:11px; color:#9ca3af;">
              요약: ${rule.summaryProfileName || "-"} · 모델: ${rule.chatProfileName || "-"} · 프리셋: ${rule.presetName || "-"}
            </span>
          </div>
          <div style="display:flex; gap:5px; flex-shrink:0;">
            <button type="button" class="scs-run-btn" style="border:none; background:rgba(139,92,246,0.28); color:#ddd6fe; border-radius:6px; padding:4px 8px; font-size:11px; font-weight:700; cursor:pointer;">적용</button>
            <button type="button" class="scs-del-btn" style="border:none; background:rgba(255,255,255,0.08); color:#9ca3af; border-radius:6px; padding:4px 7px; font-size:11px; cursor:pointer;">✕</button>
          </div>
        `;
        row.querySelector(".scs-run-btn").addEventListener("click", async () => {
          overlay.style.display = "none";
          await applyCharacterRule(rule.charName, rule, key);
        });
        row.querySelector(".scs-del-btn").addEventListener("click", () => {
          const cur = loadRules();
          delete cur[key];
          saveRules(cur);
          clearLastApplied();
          renderList();
        });
        box.appendChild(row);
      });
    };

    overlay.querySelector("#scs-save-char").addEventListener("click", () => {
      const charName = charNameInput.value.trim();
      const charId = charIdInput.value.trim();
      if (!charName) {
        showToast("캐릭터 이름을 입력해 주세요.");
        return;
      }

      const chatProfileName = chatSelect.value === "__MANUAL__" ? chatManual.value.trim() : chatSelect.value.trim();
      const presetName = presetInput.value.trim();
      const summaryProfileName = sumSelect.value === "__MANUAL__" ? sumManual.value.trim() : sumSelect.value.trim();

      if (!chatProfileName && !presetName && !summaryProfileName) {
        showToast("대화 모델, 프리셋, 요약 모델 중 하나 이상 지정해 주세요.");
        return;
      }

      const profiles = JSON.parse(localStorage.getItem(CACHE_PROFILES_KEY) || "[]");
      const chatObj = profiles.find((p) => p.name === chatProfileName);
      const sumObj = profiles.find((p) => p.name === summaryProfileName);

      const storeKey = charId || norm(charName);
      const rules = loadRules();
      rules[storeKey] = {
        charId,
        charName,
        chatProfileName,
        chatProfileModel: chatObj?.model || "",
        presetName,
        summaryProfileName,
        summaryProfileModel: sumObj?.model || ""
      };
      saveRules(rules);
      clearLastApplied();
      renderList();
      showToast(`💾 [${charName}] 설정이 저장되었습니다!`);
    });

    overlay.querySelector("#scs-save-def").addEventListener("click", () => {
      const profiles = JSON.parse(localStorage.getItem(CACHE_PROFILES_KEY) || "[]");
      const chatProfileName = defChatSelect.value.trim();
      const summaryProfileName = defSumSelect.value.trim();
      const chatObj = profiles.find((p) => p.name === chatProfileName);
      const sumObj = profiles.find((p) => p.name === summaryProfileName);

      saveDefaultRule({
        chatProfileName,
        chatProfileModel: chatObj?.model || "",
        presetName: defPresetInput.value.trim(),
        summaryProfileName,
        summaryProfileModel: sumObj?.model || ""
      });
      clearLastApplied();
      showToast("💾 미등록 캐릭터 기본값이 저장되었습니다.");
    });

    overlay._refresh = async () => {
      const profiles = await getProfilesSafe();
      const { charId, charName } = await getCurrentCharacter(false);

      const buildOptions = (selectedName, emptyLabel, allowManual = true) => {
        let html = `<option value="">${emptyLabel}</option>`;
        profiles.forEach((p) => {
          const sel = p.name === selectedName ? "selected" : "";
          html += `<option value="${p.name}" ${sel}>${p.name}${p.model ? ` (${p.model})` : ""}</option>`;
        });
        if (allowManual) {
          html += `<option value="__MANUAL__">✏️ 직접 이름 입력하기...</option>`;
        }
        return html;
      };

      charIdInput.value = charId || "";
      charNameInput.value = charName || "";

      const rules = loadRules();
      const existing =
        (charId && rules[charId]) ||
        Object.values(rules).find((r) => charName && norm(r.charName) === norm(charName));

      chatSelect.innerHTML = buildOptions(existing?.chatProfileName || "", "-- 대화 모델 선택 --", true);
      sumSelect.innerHTML = buildOptions(existing?.summaryProfileName || "", "-- 요약 모델 선택 --", true);
      presetInput.value = existing?.presetName || "";

      chatManual.style.display = profiles.length === 0 ? "block" : "none";
      sumManual.style.display = profiles.length === 0 ? "block" : "none";
      if (profiles.length === 0) {
        chatSelect.value = "__MANUAL__";
        sumSelect.value = "__MANUAL__";
      }

      const defRule = loadDefaultRule();
      defChatSelect.innerHTML = buildOptions(defRule?.chatProfileName || "", "-- 변경 안 함 --", false);
      defSumSelect.innerHTML = buildOptions(defRule?.summaryProfileName || "", "-- 변경 안 함 --", false);
      defPresetInput.value = defRule?.presetName || "";

      renderList();
    };
  }

  function openModal() {
    injectStyles();
    ensureModal();
    const overlay = document.getElementById("spindle-cs-overlay");
    if (overlay) {
      overlay.style.display = "flex";
      void overlay._refresh?.();
    }
  }

  function injectIntoExtensionCard() {
    if (document.getElementById("spindle-cs-card-btn")) return;
    const titleLeaf = Array.from(document.querySelectorAll("*")).find((el) => {
      if (el.closest("#spindle-cs-overlay")) return false;
      if (el.children.length > 0) return false;
      return (el.textContent || "").trim() === "Spindle Character Auto Switcher";
    });
    if (!titleLeaf || !titleLeaf.parentElement) return;

    const cardBtn = document.createElement("button");
    cardBtn.id = "spindle-cs-card-btn";
    cardBtn.type = "button";
    cardBtn.textContent = "⚙️ 캐릭터별 설정";
    const handler = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openModal();
    };
    cardBtn.addEventListener("click", handler);
    cardBtn.addEventListener("touchend", handler);
    titleLeaf.parentElement.appendChild(cardBtn);
  }

  function injectIntoTopHeader() {
    injectStyles();
    injectIntoExtensionCard();

    const existingBtn = document.getElementById("spindle-cs-btn");
    if (existingBtn) {
      const er = existingBtn.getBoundingClientRect();
      const parentTxt = (existingBtn.parentElement?.innerText || "").trim();
      const isInsideDrawerTabs = /배경화면|정규식|테마|확장/.test(parentTxt);
      const isInsideMessage = Boolean(existingBtn.closest("article, [data-message-id], [class*='message' i]"));
      if (!isInsideDrawerTabs && !isInsideMessage && er.width > 0 && er.top >= 0 && er.top <= 58) {
        return;
      }
      existingBtn.remove();
    }

    if (!getBottomTextarea()) return;

    const talkBtn = document.getElementById("spindle-lumitalk-btn");
    let anchorNode = null;
    let iconColor = "#9ca3af";

    if (talkBtn && talkBtn.parentElement) {
      anchorNode = talkBtn;
      iconColor = talkBtn.style.color || window.getComputedStyle(talkBtn).color || "#9ca3af";
    } else {
      const topSvgs = Array.from(document.querySelectorAll("svg")).filter((svg) => {
        if (svg.closest("#spindle-cs-btn, #spindle-ml-btn, #spindle-ps-btn, #spindle-cs-overlay, textarea")) return false;
        if (svg.closest("article, [data-message-id], [class*='message' i]")) return false;
        const btnParent = svg.closest("button, [role='button'], a");
        if (btnParent && (btnParent.innerText || "").trim().length > 0) return false;
        const r = svg.getBoundingClientRect();
        return r.width >= 12 && r.width <= 32 && r.height >= 12 && r.height <= 32 && r.top >= 2 && r.top <= 56 && r.left >= window.innerWidth * 0.42;
      });
      if (topSvgs.length < 2) return;

      topSvgs.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      const rightmostY = topSvgs[topSvgs.length - 1].getBoundingClientRect().top;
      const sameRowSvgs = topSvgs.filter((svg) => Math.abs(svg.getBoundingClientRect().top - rightmostY) <= 14);
      if (sameRowSvgs.length < 2) return;

      const firstSvg = sameRowSvgs[0];
      let iconBox = firstSvg;
      while (iconBox.parentElement) {
        const pr = iconBox.parentElement.getBoundingClientRect();
        if (pr.width > 0 && pr.width <= 56 && pr.height > 0 && pr.height <= 56) {
          iconBox = iconBox.parentElement;
        } else {
          break;
        }
      }
      anchorNode = iconBox;
      iconColor = window.getComputedStyle(firstSvg).color || "#9ca3af";
    }

    const parent = anchorNode?.parentElement;
    if (!parent || parent.getBoundingClientRect().height > 72) return;
    if (/배경화면|정규식|테마|확장/.test(parent.innerText || "")) return;

    const btn = document.createElement("button");
    btn.id = "spindle-cs-btn";
    btn.type = "button";
    btn.title = "캐릭터별 대화모델·프리셋·요약 자동 설정";
    btn.style.color = iconColor;
    btn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
           fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>
        <circle cx="9" cy="7" r="4"/>
        <circle cx="19" cy="11" r="2.5"/>
        <path d="M19 6v1.5M19 14.5V16M15.5 8.5l1.3.75M21.2 12.75l1.3.75M22.5 8.5l-1.3.75M16.8 12.75l-1.3.75"/>
      </svg>
    `;

    const openHandler = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openModal();
    };
    btn.addEventListener("click", openHandler);
    btn.addEventListener("touchend", openHandler);

    parent.insertBefore(btn, anchorNode);
  }

  let timer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      injectIntoTopHeader();
      void watchCharacterChange();
    }, 220);
  });

  const pollTimer = setInterval(() => {
    void watchCharacterChange();
  }, 700);

  injectIntoTopHeader();
  observer.observe(document.body, { childList: true, subtree: true });

  window.__spindleCharSwitcherCleanup = () => {
    clearTimeout(timer);
    clearInterval(pollTimer);
    observer.disconnect();
    document.getElementById("spindle-cs-btn")?.remove();
    document.getElementById("spindle-cs-card-btn")?.remove();
    document.getElementById("spindle-cs-overlay")?.remove();
    document.getElementById("spindle-cs-style")?.remove();
    document.getElementById("spindle-cs-toast")?.remove();
  };
}
