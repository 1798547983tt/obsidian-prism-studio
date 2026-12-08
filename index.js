/**
 * Obsidian Prism Studio — All-in-One SillyTavern UI Theme & Studio Extension (v2.1.0)
 *
 * Self-contained single-URL extension (no separate Theme JSON import required):
 *  0. Built-in Dual Themes: Obsidian Prism (Night) + Ivory Vellum (Day), cleanly scoped to body.op-studio-active
 *  1. HD Original Image Upgrader (/thumbnail -> /characters/ & /User Avatars/ with fallback)
 *  2. Auto-Opened Left HD Character Portrait on entering chats (with real name + tags/version)
 *  3. Infinite Recent Chats expansion + XML/tag noise stripping in card excerpts
 *  4. Left-Rail One-Click Day/Night (Obsidian Prism <-> Ivory Vellum) switcher
 *  5. Subtle Winter Snowfall micro-canvas inside #send_form + send sparkle flurry
 *  6. Backdrop click & Escape key dismissal for the Borderless Character Gallery Modal
 */

const EXT_ID = 'obsidian-prism-studio';
const STORAGE_MODE = 'obsidian_prism_studio_mode';
const STORAGE_SNOW = 'obsidian_prism_studio_snow';
const STORAGE_PORTRAIT_COLLAPSED = 'obsidian_prism_studio_portrait_collapsed';

const ICONS = {
    sun: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`,
    moon: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
    snow: `<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="2" x2="12" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/><line x1="19.07" y1="4.93" x2="4.93" y2="19.07"/></svg>`,
};

const state = {
    initialized: false,
    dayMode: false,
    snowEnabled: true,
    portraitCollapsed: false,
    currentPortraitSrc: '',
    observers: [],
    cleanups: [],
    rafId: 0,
    snowParticles: [],
    sparkParticles: [],
};

function getContextSafe() {
    try {
        return globalThis.SillyTavern?.getContext?.() || null;
    } catch {
        return null;
    }
}

function addCleanup(fn) {
    state.cleanups.push(fn);
}

function listen(target, event, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler, options);
    addCleanup(() => target.removeEventListener(event, handler, options));
}

function readPref(key, fallback) {
    try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : v;
    } catch {
        return fallback;
    }
}

function writePref(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // Ignore storage quota / private mode failures
    }
}

/* ==========================================================================
   1. HD Original Image Upgrader (Multi-Source Probe + Subpath-Safe + Low-Res Guard)
   ========================================================================== */

function extractAvatarInfo(img) {
    const rawSrc = img.getAttribute('src') || '';
    const card = img.closest('.recentChat, .character_select, .mes');

    // Source 1: Direct data-avatar attribute on .recentChat (exact filename on disk!)
    const dataAvatar = card?.getAttribute('data-avatar');
    if (dataAvatar && dataAvatar !== 'none' && !dataAvatar.includes('..')) {
        return { type: 'avatar', file: dataAvatar };
    }

    // Source 2: Character gallery chid -> SillyTavern.getContext().characters[chid]
    const chid = card?.getAttribute('chid');
    if (chid !== null && chid !== undefined && chid !== '') {
        const ctx = getContextSafe();
        const ch = ctx?.characters?.[Number(chid)];
        if (ch?.avatar && ch.avatar !== 'none') {
            return { type: 'avatar', file: ch.avatar };
        }
    }

    // Source 3: Parse any /thumbnail? or thumbnail? URL
    if (rawSrc && /(?:^|\/)thumbnail\?/i.test(rawSrc)) {
        try {
            const parsed = new URL(rawSrc, document.baseURI);
            const type = parsed.searchParams.get('type');
            const file = parsed.searchParams.get('file');
            if (file && file !== 'none' && !file.includes('..') && !file.includes('/') && !file.includes('\\')) {
                if (type === 'avatar' || type === 'persona') {
                    return { type, file };
                }
            }
        } catch {
            // Fall through
        }
    }

    // Source 4: Fallback lookup by displayed character name on .recentChat
    if (card?.classList.contains('recentChat')) {
        const charName = card.querySelector('.characterName')?.textContent?.trim();
        const ctx = getContextSafe();
        if (charName && Array.isArray(ctx?.characters)) {
            const match = ctx.characters.find((c) => c?.name === charName && c.avatar && c.avatar !== 'none');
            if (match) return { type: 'avatar', file: match.avatar };
        }
    }

    return null;
}

function buildHdCandidates(type, file) {
    const encoded = encodeURIComponent(file);
    const baseFolder = type === 'persona' ? 'User%20Avatars' : 'characters';
    const candidates = [];
    try {
        candidates.push(new URL(`${baseFolder}/${encoded}`, document.baseURI).href);
    } catch {
        // Ignore
    }
    candidates.push(`/${baseFolder}/${encoded}`);
    if (encoded !== file) {
        candidates.push(`${baseFolder}/${file}`);
    }
    return [...new Set(candidates)];
}

function applyImageOrientationMeta(img) {
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    if (!nw || !nh) return;
    img.dataset.opRes = `${nw}x${nh}`;
    const card = img.closest('.recentChat, .character_select');
    if (!card) return;
    const ratio = nw / nh;
    card.dataset.opOrient = ratio > 1.18 ? 'landscape' : 'portrait';
    // Guard genuinely tiny source PNGs (< 260px wide) so they render crisply framed instead of stretched soup
    if (nw < 260) {
        card.dataset.opLowres = '1';
    } else {
        delete card.dataset.opLowres;
    }
}

function probeAndSwapHd(img, candidates, idx = 0) {
    if (idx >= candidates.length) {
        img.dataset.opHd = 'fallback';
        applyImageOrientationMeta(img);
        return;
    }
    const url = candidates[idx];
    const probe = new Image();
    probe.decoding = 'async';
    probe.onload = () => {
        if (!img.isConnected) return;
        // Prefer loaded original whenever it is larger than current or current is a thumbnail
        const curSrc = img.getAttribute('src') || '';
        const isThumb = /(?:^|\/)thumbnail\?/i.test(curSrc);
        if (probe.naturalWidth > (img.naturalWidth || 0) || isThumb) {
            img.dataset.opHd = 'done';
            img.dataset.opHdUrl = url;
            img.src = url;
            img.dataset.opRes = `${probe.naturalWidth}x${probe.naturalHeight}`;
            const card = img.closest('.recentChat, .character_select');
            if (card) {
                card.dataset.opOrient = probe.naturalWidth / (probe.naturalHeight || 1) > 1.18 ? 'landscape' : 'portrait';
                if (probe.naturalWidth < 260) card.dataset.opLowres = '1';
                else delete card.dataset.opLowres;
            }
        } else {
            img.dataset.opHd = 'done';
            applyImageOrientationMeta(img);
        }
    };
    probe.onerror = () => probeAndSwapHd(img, candidates, idx + 1);
    probe.src = url;
}

function upgradeImageNode(img) {
    if (!(img instanceof HTMLImageElement)) return;
    const rawSrc = img.getAttribute('src') || '';
    // Re-check if ST reset src back to a thumbnail? URL
    if (img.dataset.opHd === 'done' && !/(?:^|\/)thumbnail\?/i.test(rawSrc)) {
        if (!img.dataset.opRes && img.complete && img.naturalWidth) applyImageOrientationMeta(img);
        return;
    }
    if (img.dataset.opHd === 'pending' || img.dataset.opHd === 'fallback') return;

    const info = extractAvatarInfo(img);
    if (!info) {
        if (img.complete && img.naturalWidth) applyImageOrientationMeta(img);
        return;
    }

    const candidates = buildHdCandidates(info.type, info.file);
    if (candidates.length === 0) return;

    img.dataset.opThumb = rawSrc;
    img.dataset.opHd = 'pending';
    img.decoding = 'async';
    probeAndSwapHd(img, candidates, 0);
}

function upgradeHdImagesInScope(root = document) {
    const imgs = root.querySelectorAll(
        '.recentChat .avatar img, #rm_print_characters_block .avatar img, #chat .mes .avatar img'
    );
    imgs.forEach(upgradeImageNode);
}

/* ==========================================================================
   2. Infinite Recent Chats & Clean Editorial Excerpt Stripping
   ========================================================================== */

function cleanExcerptText(raw) {
    if (!raw) return '';
    return raw
        .replace(/<(thinking|thought|status|summary|details|style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<\/?[a-zA-Z_][^>\n]{0,80}>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function enhanceWelcomePanel() {
    const panel = document.querySelector('#chat .welcomePanel');
    if (!panel) return;

    // Unhide all rendered recent chats (infinite scrollable bento)
    panel.querySelectorAll('.recentChat.hidden').forEach((card) => {
        card.classList.remove('hidden');
    });

    // Clean raw XML/tag artifacts from card excerpts
    panel.querySelectorAll('.recentChat .chatMessage').forEach((node) => {
        if (node.dataset.opCleaned === '1') return;
        const original = node.textContent || '';
        const cleaned = cleanExcerptText(original);
        if (cleaned && cleaned !== original) {
            node.textContent = cleaned;
        }
        node.dataset.opCleaned = '1';
    });

    // Upgrade cover thumbnails to crisp originals
    upgradeHdImagesInScope(panel);

    // Optional one-click unlimited recent chats setting booster in welcomeShortcuts
    const shortcuts = panel.querySelector('.welcomeShortcuts');
    if (shortcuts && !shortcuts.querySelector('#op-unlock-infinite-chats')) {
        const btn = document.createElement('button');
        btn.id = 'op-unlock-infinite-chats';
        btn.type = 'button';
        btn.className = 'menu_button menu_button_icon op-infinite-btn';
        btn.title = '将 SillyTavern 最近聊天拉取上限设为 200（刷新迎宾页生效）';
        btn.textContent = '∞ 全部历史';
        btn.addEventListener('click', () => {
            let updated = false;
            try {
                for (let i = 0; i < localStorage.length; i++) {
                    const key = localStorage.key(i);
                    if (key && key.endsWith('recentChatsSettings')) {
                        localStorage.setItem(key, JSON.stringify({ maxDisplayed: 200, collapsedDisplayed: 200 }));
                        updated = true;
                    }
                }
                if (!updated) {
                    localStorage.setItem('recentChatsSettings', JSON.stringify({ maxDisplayed: 200, collapsedDisplayed: 200 }));
                }
                btn.textContent = '已设为 200 · 刷新生效';
            } catch {
                btn.textContent = '请在右上 ⚙ 中调大数量';
            }
        });
        shortcuts.appendChild(btn);
    }
}

/* ==========================================================================
   3. Auto-Opened Left HD Character Portrait Showcase
   ========================================================================== */

function ensurePortraitElements() {
    let portrait = document.getElementById('op-auto-portrait');
    if (!portrait) {
        portrait = document.createElement('aside');
        portrait.id = 'op-auto-portrait';
        portrait.setAttribute('aria-label', 'Active Character Portrait');
        portrait.hidden = true;
        portrait.innerHTML = `
            <img class="op-portrait-img" alt="" decoding="async">
            <div class="op-portrait-scrim"></div>
            <div class="op-portrait-meta">
                <div class="op-portrait-name"></div>
                <div class="op-portrait-sub"></div>
            </div>
            <button type="button" class="op-portrait-close" title="收起立绘">收起 ✕</button>
        `;
        portrait.querySelector('.op-portrait-close').addEventListener('click', () => {
            state.portraitCollapsed = true;
            writePref(STORAGE_PORTRAIT_COLLAPSED, '1');
            syncAutoPortrait();
        });
        document.body.appendChild(portrait);
    }

    let restore = document.getElementById('op-portrait-restore');
    if (!restore) {
        restore = document.createElement('button');
        restore.id = 'op-portrait-restore';
        restore.type = 'button';
        restore.hidden = true;
        restore.textContent = '展开立绘';
        restore.addEventListener('click', () => {
            state.portraitCollapsed = false;
            writePref(STORAGE_PORTRAIT_COLLAPSED, '0');
            syncAutoPortrait();
        });
        document.body.appendChild(restore);
    }

    return { portrait, restore };
}

function resolveActiveCharacterInfo() {
    const ctx = getContextSafe();
    if (ctx && Array.isArray(ctx.characters) && ctx.characterId !== undefined && ctx.characterId !== null) {
        const ch = ctx.characters[ctx.characterId];
        if (ch && ch.avatar && ch.avatar !== 'none') {
            const tags = Array.isArray(ch.data?.tags) ? ch.data.tags.filter(Boolean).slice(0, 2).join(' · ') : '';
            const subtitle = tags || ch.data?.character_version || ch.creator || 'CHARACTER PORTRAIT';
            return {
                name: ch.name || 'CHARACTER',
                subtitle: `01 // ${subtitle}`,
                hdSrc: buildHdCandidates('avatar', ch.avatar)[0],
                fallbackSrc: `/thumbnail?type=avatar&file=${encodeURIComponent(ch.avatar)}`,
            };
        }
    }

    // Fallback for group chats or standalone preview DOM
    const botMessages = document.querySelectorAll('#chat .mes[is_user="false"]:not([is_system="true"])');
    const lastBot = botMessages[botMessages.length - 1];
    if (!lastBot) return null;
    const img = lastBot.querySelector('.avatar img');
    const name = lastBot.getAttribute('ch_name') || lastBot.querySelector('.name_text')?.textContent?.trim();
    if (!img || !name) return null;
    const src = img.getAttribute('src') || '';
    const info = extractAvatarInfo(img);
    const hdSrc = info ? buildHdCandidates(info.type, info.file)[0] : src;
    return {
        name,
        subtitle: '01 // CHARACTER PORTRAIT',
        hdSrc,
        fallbackSrc: img.dataset.opThumb || src,
    };
}

function syncAutoPortrait() {
    const { portrait, restore } = ensurePortraitElements();
    const isLobby = Boolean(document.querySelector('#chat .welcomePanel'));
    const isDesktop = window.innerWidth > 1000;
    const hasNativeZoom = Boolean(document.querySelector('.zoomed_avatar[forChar]:not([style*="display: none"])'));

    if (isLobby || !isDesktop || hasNativeZoom) {
        portrait.hidden = true;
        portrait.classList.add('op-collapsed');
        restore.hidden = true;
        return;
    }

    const info = resolveActiveCharacterInfo();
    if (!info) {
        portrait.hidden = true;
        portrait.classList.add('op-collapsed');
        restore.hidden = true;
        return;
    }

    const imgEl = portrait.querySelector('.op-portrait-img');
    const nameEl = portrait.querySelector('.op-portrait-name');
    const subEl = portrait.querySelector('.op-portrait-sub');

    nameEl.textContent = info.name;
    subEl.textContent = info.subtitle;

    if (state.currentPortraitSrc !== info.hdSrc) {
        state.currentPortraitSrc = info.hdSrc;
        imgEl.onerror = () => {
            if (info.fallbackSrc && imgEl.src !== info.fallbackSrc) {
                imgEl.src = info.fallbackSrc;
            }
        };
        imgEl.src = info.hdSrc;
        imgEl.alt = info.name;
    }

    portrait.hidden = false;
    if (state.portraitCollapsed) {
        portrait.classList.add('op-collapsed');
        restore.hidden = false;
    } else {
        portrait.classList.remove('op-collapsed');
        restore.hidden = true;
    }
}

/* ==========================================================================
   4. Left Rail Studio Dock — Day/Night Switcher & Winter Snowfall Toggle
   ========================================================================== */

function applyThemeMode(isDay) {
    state.dayMode = Boolean(isDay);
    document.body.classList.toggle('op-theme-day', state.dayMode);
    writePref(STORAGE_MODE, state.dayMode ? 'day' : 'night');
    const btn = document.getElementById('op-toggle-theme');
    if (btn) {
        btn.innerHTML = state.dayMode ? ICONS.moon : ICONS.sun;
        btn.title = state.dayMode ? '切换夜间模式 · Obsidian Prism (黑曜石棱镜)' : '切换日间模式 · Ivory Vellum (象牙暖笺)';
        btn.classList.toggle('op-active', state.dayMode);
    }
}

function applySnowMode(enabled) {
    state.snowEnabled = Boolean(enabled);
    document.body.classList.toggle('op-snow-off', !state.snowEnabled);
    writePref(STORAGE_SNOW, state.snowEnabled ? '1' : '0');
    const btn = document.getElementById('op-toggle-snow');
    if (btn) {
        btn.classList.toggle('op-active', state.snowEnabled);
        btn.title = state.snowEnabled ? '关闭输入栏冬日微雪' : '开启输入栏冬日微雪';
    }
    if (state.snowEnabled) {
        startSnowLoop();
    } else {
        stopSnowLoop();
    }
}

function mountRailExtras() {
    const rail = document.getElementById('top-settings-holder');
    if (!rail || document.getElementById('op-rail-extras')) return;

    const dock = document.createElement('div');
    dock.id = 'op-rail-extras';

    const themeBtn = document.createElement('button');
    themeBtn.id = 'op-toggle-theme';
    themeBtn.type = 'button';
    themeBtn.className = 'op-rail-btn';
    themeBtn.addEventListener('click', () => applyThemeMode(!state.dayMode));

    const snowBtn = document.createElement('button');
    snowBtn.id = 'op-toggle-snow';
    snowBtn.type = 'button';
    snowBtn.className = 'op-rail-btn';
    snowBtn.innerHTML = ICONS.snow;
    snowBtn.addEventListener('click', () => applySnowMode(!state.snowEnabled));

    dock.append(themeBtn, snowBtn);
    rail.appendChild(dock);

    applyThemeMode(state.dayMode);
    applySnowMode(state.snowEnabled);
}

/* ==========================================================================
   5. Borderless Character Gallery Modal Backdrop + Esc Dismissal
   ========================================================================== */

function ensureGalleryBackdrop() {
    let backdrop = document.getElementById('op-gallery-backdrop');
    if (!backdrop) {
        backdrop = document.createElement('div');
        backdrop.id = 'op-gallery-backdrop';
        backdrop.addEventListener('click', () => {
            const rightPanel = document.getElementById('right-nav-panel');
            if (rightPanel && rightPanel.classList.contains('openDrawer')) {
                document.getElementById('rightNavDrawerIcon')?.click();
            }
        });
        document.body.appendChild(backdrop);
    }
    return backdrop;
}

function syncGalleryBackdrop() {
    const backdrop = ensureGalleryBackdrop();
    const rightPanel = document.getElementById('right-nav-panel');
    const open = Boolean(rightPanel && rightPanel.classList.contains('openDrawer') && window.innerWidth > 1000);
    backdrop.classList.toggle('op-visible', open);
    if (open) {
        upgradeHdImagesInScope(rightPanel);
    }
}

/* ==========================================================================
   6. Winter Christmas Snowfall Micro-Canvas Inside #send_form
   ========================================================================== */

function prefersReducedMotion() {
    return (
        document.body.classList.contains('reduced-motion') ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );
}

function ensureSnowCanvas() {
    const sendForm = document.getElementById('send_form');
    if (!sendForm) return null;
    let canvas = document.getElementById('op-snow-canvas');
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = 'op-snow-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        sendForm.prepend(canvas);
        document.body.classList.add('op-canvas-snow');
    }
    return canvas;
}

function resizeSnowCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
    }
    return { w, h, dpr };
}

function seedSnowParticles(w, h) {
    const count = Math.min(28, Math.max(14, Math.floor(w / 42)));
    const arr = [];
    for (let i = 0; i < count; i++) {
        arr.push({
            x: Math.random() * w,
            y: Math.random() * h,
            r: 0.8 + Math.random() * 1.45,
            vy: 0.16 + Math.random() * 0.34,
            vx: (Math.random() - 0.35) * 0.22,
            phase: Math.random() * Math.PI * 2,
            alpha: 0.28 + Math.random() * 0.56,
            tint: i % 3,
        });
    }
    state.snowParticles = arr;
}

function triggerSendSparkle() {
    if (!state.snowEnabled || prefersReducedMotion()) return;
    const canvas = document.getElementById('op-snow-canvas');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const originX = rect.width - 42;
    const originY = rect.height * 0.52;
    for (let i = 0; i < 8; i++) {
        const angle = Math.PI + (Math.random() - 0.5) * 1.9;
        const speed = 0.7 + Math.random() * 1.4;
        state.sparkParticles.push({
            x: originX,
            y: originY,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 0.3,
            life: 1,
            r: 1.1 + Math.random() * 1.4,
        });
    }
}

function stopSnowLoop() {
    if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
    }
}

function startSnowLoop() {
    stopSnowLoop();
    if (!state.snowEnabled || prefersReducedMotion()) return;
    const canvas = ensureSnowCanvas();
    if (!canvas) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    let { w, h, dpr } = resizeSnowCanvas(canvas);
    if (state.snowParticles.length === 0) seedSnowParticles(w, h);

    let lastTick = 0;
    const frame = (ts) => {
        if (!state.snowEnabled || prefersReducedMotion()) {
            stopSnowLoop();
            return;
        }
        state.rafId = requestAnimationFrame(frame);
        if (document.hidden || ts - lastTick < 32) return; // ~30fps featherweight cap
        lastTick = ts;

        const dims = resizeSnowCanvas(canvas);
        if (Math.abs(dims.w - w) > 20 || Math.abs(dims.h - h) > 12) {
            w = dims.w;
            h = dims.h;
            dpr = dims.dpr;
            seedSnowParticles(w, h);
        } else {
            w = dims.w;
            h = dims.h;
            dpr = dims.dpr;
        }

        ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx2d.clearRect(0, 0, w, h);

        const isDay = state.dayMode;
        const nightPalette = ['rgba(255,255,255,', 'rgba(155,235,255,', 'rgba(255,238,196,'];
        const dayPalette = ['rgba(201,100,66,', 'rgba(196,132,53,', 'rgba(128,112,96,'];
        const palette = isDay ? dayPalette : nightPalette;

        for (const p of state.snowParticles) {
            p.phase += 0.025;
            p.y += p.vy;
            p.x += p.vx + Math.sin(p.phase) * 0.16;
            if (p.y > h + 3) {
                p.y = -3;
                p.x = Math.random() * w;
            }
            if (p.x > w + 4) p.x = -4;
            if (p.x < -4) p.x = w + 4;

            const a = isDay ? p.alpha * 0.42 : p.alpha * 0.78;
            ctx2d.beginPath();
            ctx2d.fillStyle = `${palette[p.tint]}${a.toFixed(2)})`;
            ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx2d.fill();
        }

        // Send flurry sparkles
        for (let i = state.sparkParticles.length - 1; i >= 0; i--) {
            const sp = state.sparkParticles[i];
            sp.x += sp.vx;
            sp.y += sp.vy;
            sp.life -= 0.035;
            if (sp.life <= 0) {
                state.sparkParticles.splice(i, 1);
                continue;
            }
            ctx2d.beginPath();
            ctx2d.fillStyle = isDay
                ? `rgba(201,100,66,${(sp.life * 0.75).toFixed(2)})`
                : `rgba(255,242,206,${(sp.life * 0.92).toFixed(2)})`;
            ctx2d.arc(sp.x, sp.y, sp.r * sp.life, 0, Math.PI * 2);
            ctx2d.fill();
        }
    };
    state.rafId = requestAnimationFrame(frame);
}

/* ==========================================================================
   7. Lifecycle Bootstrap & Idempotent Cleanup
   ========================================================================== */

let scheduledSync = 0;
function scheduleRefresh() {
    if (scheduledSync) return;
    scheduledSync = requestAnimationFrame(() => {
        scheduledSync = 0;
        upgradeHdImagesInScope(document);
        enhanceWelcomePanel();
        syncAutoPortrait();
        syncGalleryBackdrop();
    });
}

function initRuntime() {
    if (state.initialized) return;
    state.initialized = true;

    // Activate self-contained bundled theme scope (reverted cleanly on disable/clean)
    document.body.classList.add('op-studio-active');

    state.dayMode = readPref(STORAGE_MODE, 'night') === 'day';
    state.snowEnabled = readPref(STORAGE_SNOW, '1') !== '0';
    state.portraitCollapsed = readPref(STORAGE_PORTRAIT_COLLAPSED, '0') === '1';

    mountRailExtras();
    ensureGalleryBackdrop();
    scheduleRefresh();

    // Observe chat & character panel mutations (including src resets) for live HD upgrades
    const chatEl = document.getElementById('chat');
    if (chatEl) {
        const chatObs = new MutationObserver(() => scheduleRefresh());
        chatObs.observe(chatEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
        state.observers.push(chatObs);
    }

    const rightPanel = document.getElementById('right-nav-panel');
    if (rightPanel) {
        const panelObs = new MutationObserver(() => {
            syncGalleryBackdrop();
            upgradeHdImagesInScope(rightPanel);
        });
        panelObs.observe(rightPanel, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
        state.observers.push(panelObs);
    }

    // Bind ST official eventSource hooks when present
    const ctx = getContextSafe();
    if (ctx?.eventSource && ctx?.event_types) {
        const onChatOrChar = () => scheduleRefresh();
        const events = [
            ctx.event_types.CHAT_CHANGED,
            ctx.event_types.CHARACTER_EDITED,
            ctx.event_types.CHARACTER_MESSAGE_RENDERED,
            ctx.event_types.APP_READY,
        ].filter(Boolean);
        for (const ev of events) {
            ctx.eventSource.on(ev, onChatOrChar);
            addCleanup(() => ctx.eventSource.removeListener?.(ev, onChatOrChar));
        }
    }

    // Window resize, Esc to dismiss character gallery, and send sparkle triggers
    listen(window, 'resize', () => scheduleRefresh(), { passive: true });
    listen(document, 'keydown', (e) => {
        if (e.key === 'Escape') {
            const rp = document.getElementById('right-nav-panel');
            if (rp && rp.classList.contains('openDrawer')) {
                document.getElementById('rightNavDrawerIcon')?.click();
            }
        }
    });

    const sendBtn = document.getElementById('send_but');
    const textarea = document.getElementById('send_textarea');
    listen(sendBtn, 'click', () => triggerSendSparkle());
    listen(textarea, 'keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) triggerSendSparkle();
    });

    if (state.snowEnabled) startSnowLoop();
}

export function destroy() {
    stopSnowLoop();
    if (scheduledSync) {
        cancelAnimationFrame(scheduledSync);
        scheduledSync = 0;
    }
    while (state.observers.length) {
        try {
            state.observers.pop().disconnect();
        } catch {
            // Ignore
        }
    }
    while (state.cleanups.length) {
        try {
            state.cleanups.pop()();
        } catch {
            // Ignore
        }
    }
    ['op-auto-portrait', 'op-portrait-restore', 'op-rail-extras', 'op-snow-canvas', 'op-gallery-backdrop'].forEach(
        (id) => document.getElementById(id)?.remove()
    );
    document.body.classList.remove('op-studio-active', 'op-theme-day', 'op-canvas-snow', 'op-snow-off');
    state.currentPortraitSrc = '';
    state.initialized = false;
}

// Official ST v1.17+ Manifest Lifecycle Hooks
export function onActivate() {
    // Keep synchronous load phase lightweight; defer DOM mount to ready state
}

export function onEnable() {
    initRuntime();
}

export function onDisable() {
    destroy();
}

export function onClean() {
    destroy();
}

// Auto-bootstrap cleanly on DOM ready for both ST 1.17+ and older hosts
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => initRuntime(), { once: true });
    } else {
        initRuntime();
    }
}

export { EXT_ID };
