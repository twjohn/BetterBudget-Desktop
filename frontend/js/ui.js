function getHexColor(val) {
    const presets = {
        'indigo': '#6366f1',
        'emerald': '#10b981',
        'rose': '#f43f5e',
        'amber': '#f59e0b',
        'violet': '#8b5cf6'
    };
    return presets[val] || val || '#6366f1';
}

function setAccentColor(val) {
    let hex = getHexColor(val);

    currentAccentColor = hex;
    localStorage.setItem('budget_accent_preference', val);

    const picker = document.getElementById('accent-color-picker');
    const label = document.getElementById('accent-hex-label');
    if (picker) picker.value = hex;
    if (label) label.textContent = hex;

    const rgb = hexToRgb(hex);

    const adjust = (c, percent) => Math.min(255, Math.max(0, Math.round(c + (percent * 255))));

    const r500 = rgb.r, g500 = rgb.g, b500 = rgb.b;
    const r600 = adjust(rgb.r, -0.12), g600 = adjust(rgb.g, -0.12), b600 = adjust(rgb.b, -0.12);
    const r400 = adjust(rgb.r, 0.15), g400 = adjust(rgb.g, 0.15), b400 = adjust(rgb.b, 0.15);
    const r300 = adjust(rgb.r, 0.30), g300 = adjust(rgb.g, 0.30), b300 = adjust(rgb.b, 0.30);

    const root = document.documentElement;
    root.style.setProperty('--c-brand-300', `${r300} ${g300} ${b300}`);
    root.style.setProperty('--c-brand-400', `${r400} ${g400} ${b400}`);
    root.style.setProperty('--c-brand-500', `${r500} ${g500} ${b500}`);
    root.style.setProperty('--c-brand-600', `${r600} ${g600} ${b600}`);

    const activeTab = document.querySelector('.nav-item[data-active="true"]') || document.querySelector('.nav-btn[data-active="true"]');
    const activeTabName = activeTab ? activeTab.getAttribute('data-tab') : 'all';
    switchTab(activeTabName, null);

    if (typeof isInitializing !== 'undefined' && !isInitializing && typeof safeToSync !== 'undefined' && safeToSync) {
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

const BB_THEME_CATALOG = {
    'dark':        { isDark: true,  accent: '#c49c58' },
    'nordic':      { isDark: true,  accent: '#6faed1' },
    'forest':      { isDark: true,  accent: '#52b788' },
    'midnight':    { isDark: true,  accent: '#a78bfa' },
    'terminal':    { isDark: true,  accent: '#f59e0b' },
    'light':       { isDark: false, accent: '#a47b36' },
    'matcha':      { isDark: false, accent: '#2f7a57' },
    'slate-light': { isDark: false, accent: '#3b6fd8' }
};

function setThemeMode(mode, applyDefaultAccent = false) {
    if (!mode || (mode !== 'system' && !BB_THEME_CATALOG[mode])) {
        mode = 'dark';
    }
    currentThemeMode = mode;
    localStorage.setItem('budget_theme_preference', mode);

    const root = document.documentElement;

    if (window.themeMediaQueryListener) {
        window.matchMedia('(prefers-color-scheme: dark)').removeEventListener('change', window.themeMediaQueryListener);
    }

    const applyTheme = (themeKey, isDark) => {
        root.setAttribute('data-theme', themeKey);
        if (isDark) root.classList.add('dark');
        else root.classList.remove('dark');

        const activeTab = document.querySelector('.nav-item[data-active="true"]') || document.querySelector('.nav-btn[data-active="true"]');
        const activeTabName = activeTab ? activeTab.getAttribute('data-tab') : 'all';
        switchTab(activeTabName, null);

        if (typeof updateNetWorthChart === 'function') updateNetWorthChart();
        if (typeof updateRetirementChart === 'function' && typeof lastRetirementTimeline !== 'undefined' && lastRetirementTimeline.length > 0) {
            updateRetirementChart(lastRetirementTimeline);
        }
    };

    if (mode === 'system') {
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        applyTheme(prefersDark ? 'dark' : 'light', prefersDark);

        window.themeMediaQueryListener = (e) => {
            if (currentThemeMode === 'system') applyTheme(e.matches ? 'dark' : 'light', e.matches);
        };
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', window.themeMediaQueryListener);
    } else {
        const meta = BB_THEME_CATALOG[mode];
        applyTheme(mode, meta.isDark);
        if (applyDefaultAccent && meta.accent) {
            setAccentColor(meta.accent);
        }
    }

    document.querySelectorAll('.bb-theme-card').forEach((card) => {
        const isActive = card.getAttribute('data-theme-choice') === mode;
        card.classList.toggle('border-brand-500', isActive);
        card.classList.toggle('ring-1', isActive);
        card.classList.toggle('ring-brand-500', isActive);
        card.classList.toggle('border-gray-700', !isActive);
    });

    if (typeof isInitializing !== 'undefined' && !isInitializing && typeof safeToSync !== 'undefined' && safeToSync) {
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

function escapeHtml(unsafe) {
    return (unsafe || "").toString()
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function showConfirmModal(title, message, callback) {
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-message').textContent = message;
    confirmActionCallback = callback;
    document.getElementById('confirm-overlay').classList.remove('hidden');
}

function closeConfirmModal() {
    document.getElementById('confirm-overlay').classList.add('hidden');
    confirmActionCallback = null;
}

function handleConfirmYes() {
    if (confirmActionCallback) {
        confirmActionCallback();
    }
    closeConfirmModal();
}

function handleExpenseSearch(val) {
    if (val.trim() !== '') window.openSection('content-expenses', 'icon-expenses');
    clearTimeout(searchTimeouts.expense);
    searchTimeouts.expense = setTimeout(() => {
        expenseSearchQuery = val.toLowerCase().trim();
        requestAnimationFrame(() => renderLists());
    }, 150);
}

function handlePurchaseSearch(val) {
    if (val.trim() !== '') window.openSection('content-purchases', 'icon-purchases');
    clearTimeout(searchTimeouts.purchase);
    searchTimeouts.purchase = setTimeout(() => {
        purchaseSearchQuery = val.toLowerCase().trim();
        requestAnimationFrame(() => renderPurchases());
    }, 150);
}

function handleAccountSearch(val) {
    if (val.trim() !== '') window.openSection('content-accounts', 'icon-accounts');
    clearTimeout(searchTimeouts.account);
    searchTimeouts.account = setTimeout(() => {
        accountSearchQuery = val.toLowerCase().trim();
        requestAnimationFrame(() => renderAccounts());
    }, 150);
}

function handleCcSearch(val) {
    if (val.trim() !== '') window.openSection('content-creditcards', 'icon-creditcards');
    clearTimeout(searchTimeouts.cc);
    searchTimeouts.cc = setTimeout(() => {
        ccSearchQuery = val.toLowerCase().trim();
        requestAnimationFrame(() => renderCreditCards());
    }, 150);
}

function handleAssetSearch(val) {
    if (val.trim() !== '') window.openSection('content-assets', 'icon-assets');
    clearTimeout(searchTimeouts.asset);
    setSyncStatus("Searching...", false);

    searchTimeouts.asset = setTimeout(() => {
        assetSearchQuery = val.toLowerCase().trim();
        requestAnimationFrame(() => {
            renderPhysicalAssets();
            setSyncStatus("Ready");
        });
    }, 180);
}

function clearSearch(type) {
    if (type === 'expense') { expenseSearchQuery = ""; const el = document.getElementById('expense-search'); if(el) el.value = ""; clearTimeout(searchTimeouts.expense); }
    if (type === 'purchase') { purchaseSearchQuery = ""; const el = document.getElementById('purchase-search'); if(el) el.value = ""; clearTimeout(searchTimeouts.purchase); }
    if (type === 'account') { accountSearchQuery = ""; const el = document.getElementById('account-search'); if(el) el.value = ""; clearTimeout(searchTimeouts.account); }
    if (type === 'cc') { ccSearchQuery = ""; const el = document.getElementById('cc-search'); if(el) el.value = ""; clearTimeout(searchTimeouts.cc); }
    if (type === 'asset') { assetSearchQuery = ""; const el = document.getElementById('asset-search'); if(el) el.value = ""; clearTimeout(searchTimeouts.asset); }
}

let sidePhotoSources = [];
let sidePhotoIndex = -1;
let sidePhotoTitle = 'Photo Preview';

function normalizeFullPhotoSrc(raw) {
    if (!raw) return '';
    let s = String(raw);
    if (s.startsWith('/api/images/')) {
        s = `http://bbimg.localhost/${s.slice('/api/images/'.length)}`;
    }
    return s.replace(/([?&])thumb=1(&|$)/, (_, p1, p2) => (p2 ? p1 : '')).replace(/\?$/, '');
}

function updateSidePhotoViewerUI() {
    const img = document.getElementById('bb-side-photo-img');
    const titleEl = document.getElementById('bb-side-photo-title');
    const counterEl = document.getElementById('bb-side-photo-counter');
    const prevBtn = document.getElementById('bb-side-photo-prev');
    const nextBtn = document.getElementById('bb-side-photo-next');
    if (img && sidePhotoIndex >= 0 && sidePhotoSources[sidePhotoIndex]) {
        img.src = normalizeFullPhotoSrc(sidePhotoSources[sidePhotoIndex]);
    }
    if (titleEl) titleEl.textContent = sidePhotoTitle || 'Photo Preview';
    const hasMulti = sidePhotoSources.length > 1;
    if (counterEl) {
        counterEl.textContent = `${sidePhotoIndex + 1} / ${sidePhotoSources.length}`;
        counterEl.classList.toggle('hidden', !hasMulti);
    }
    if (prevBtn) prevBtn.classList.toggle('hidden', !hasMulti);
    if (nextBtn) nextBtn.classList.toggle('hidden', !hasMulti);
}

function stepSidePhotoViewer(delta) {
    if (sidePhotoSources.length <= 1 || sidePhotoIndex < 0) return;
    sidePhotoIndex = (sidePhotoIndex + delta + sidePhotoSources.length) % sidePhotoSources.length;
    updateSidePhotoViewerUI();
}

function expandSidePhotoToModal() {
    const sideImg = document.getElementById('bb-side-photo-img');
    const url = (sidePhotoIndex >= 0 && sidePhotoSources[sidePhotoIndex]) || (sideImg ? sideImg.src : '');
    if (!url) return;
    openImageViewer(url, { forceModal: true });
}

function openImageViewer(url, opts) {
    const options = opts || {};
    const albumOpen = (() => {
        const alb = document.getElementById('bb-album-overlay');
        return alb && !alb.classList.contains('hidden');
    })();
    const useSidePane = !options.forceModal && !albumOpen && window.innerWidth >= 1280;

    if (useSidePane) {
        const pane = document.getElementById('bb-photo-side-pane');
        const img = document.getElementById('bb-side-photo-img');
        if (pane && img) {
            let sources = [];
            let idx = 0;
            let title = options.title || 'Photo Preview';

            if (Array.isArray(options.sources) && options.sources.length > 0) {
                sources = options.sources;
                idx = Math.max(0, options.index ?? sources.indexOf(url));
            } else if (options.fromEl) {
                const container = options.fromEl.closest('[id^="images-"], [id^="pur-images-"]') || options.fromEl.parentElement?.parentElement;
                if (container) {
                    const imgs = Array.from(container.querySelectorAll('img'));
                    sources = imgs.map(el => el.getAttribute('src') || el.getAttribute('data-src') || '').filter(Boolean);
                    const clickedSrc = options.fromEl.getAttribute('src') || options.fromEl.getAttribute('data-src') || url;
                    idx = sources.indexOf(clickedSrc);
                    if (idx < 0) idx = sources.indexOf(url);
                }
                const row = options.fromEl.closest('[data-asset-id], [data-pur-id], .group');
                const nameInput = row ? row.querySelector('input[type="text"]') : null;
                if (nameInput && nameInput.value && nameInput.value.trim()) {
                    title = nameInput.value.trim();
                }
            }

            if (sources.length === 0) {
                sources = [url];
                idx = 0;
            }
            sidePhotoSources = sources;
            sidePhotoIndex = Math.max(0, idx);
            sidePhotoTitle = title;

            updateSidePhotoViewerUI();
            pane.classList.remove('hidden');
            document.documentElement.classList.add('bb-photo-pane-open');
            return;
        }
    }

    const overlay = document.getElementById('image-viewer-overlay');
    const img = document.getElementById('image-viewer-img');
    if (overlay && img) {
        img.src = url;
        overlay.classList.remove('hidden');
    }
}

function closeImageViewer() {
    const overlay = document.getElementById('image-viewer-overlay');
    const img = document.getElementById('image-viewer-img');
    if (overlay && !overlay.classList.contains('hidden')) {
        overlay.classList.add('hidden');
        if (img) img.removeAttribute('src');
        return;
    }
    const pane = document.getElementById('bb-photo-side-pane');
    const sideImg = document.getElementById('bb-side-photo-img');
    if (pane && !pane.classList.contains('hidden')) {
        pane.classList.add('hidden');
        if (sideImg) sideImg.removeAttribute('src');
        document.documentElement.classList.remove('bb-photo-pane-open');
        sidePhotoSources = [];
        sidePhotoIndex = -1;
    }
}

function toggleDataMenu(event) {
    event.stopPropagation();
    const menu = document.getElementById('data-dropdown');
    menu.classList.toggle('hidden');

    const vd = document.getElementById('view-dropdown'); if(vd) vd.classList.add('hidden');
}

function toggleViewMenu(event) {
    event.stopPropagation();
    const menu = document.getElementById('view-dropdown');
    menu.classList.toggle('hidden');

    const dd = document.getElementById('data-dropdown'); if(dd) dd.classList.add('hidden');
}

function switchTab(tabName, displayName) {
    if (tabName !== 'assets' && tabName !== 'purchases' && tabName !== 'all') {
        const pane = document.getElementById('bb-photo-side-pane');
        if (pane && !pane.classList.contains('hidden')) closeImageViewer();
    }
    const prevTab = document.documentElement.getAttribute('data-active-tab');
    document.documentElement.setAttribute('data-active-tab', tabName || 'all');
    if (tabName === 'settings' && prevTab !== 'settings' && typeof checkAppUpdates === 'function') {
        checkAppUpdates(false, true);
    }
    const sections = document.querySelectorAll('.tab-section');
    const allTabButtons = document.querySelectorAll('[data-tab]');
    const summaryBanner = document.getElementById('top-summary-banner');

    const leftColumn = document.getElementById('left-main-column');
    const rightSidebar = document.getElementById('right-overview-sidebar');
    const overviewContent = document.getElementById('overview-content-wrapper');
    const inputContainer = document.getElementById('input-container');
    const mainMobileContainer = document.getElementById('main-content-area');

    // 1. FORCE DOM HIERARCHY RESET
    if (overviewContent && rightSidebar && overviewContent.parentElement !== rightSidebar) {
        rightSidebar.appendChild(overviewContent);
    }

    // 2. NUKE ALL INLINE STYLES & RESET BASE CLASSES
    if (leftColumn) {
        leftColumn.removeAttribute('style');
        leftColumn.className = 'flex flex-col lg:h-full lg:overflow-hidden space-y-3 min-w-0 transition-all duration-300';
    }
    if (rightSidebar) {
        rightSidebar.removeAttribute('style');
        rightSidebar.className = 'flex flex-col pb-6 lg:pb-0 lg:h-full lg:overflow-hidden transition-all duration-300';
    }
    if (summaryBanner) {
        summaryBanner.removeAttribute('style');
    }

    // 3. APPLY PURE TAILWIND GRID CLASSES
    if (tabName === 'all') {
        if (summaryBanner) summaryBanner.classList.remove('hidden');
        if (leftColumn) leftColumn.classList.add('lg:col-span-7');
        if (rightSidebar) rightSidebar.classList.add('lg:col-span-5');

        sections.forEach(sec => {
            if (sec.id === 'section-settings') sec.classList.add('hidden');
            else sec.classList.remove('hidden');
        });
    } else if (tabName === 'overview') {
        if (summaryBanner) summaryBanner.classList.add('hidden');

        if (leftColumn) leftColumn.classList.add('hidden', 'lg:hidden');
        if (rightSidebar) rightSidebar.classList.add('lg:col-span-12');

        sections.forEach(sec => sec.classList.add('hidden'));
    } else {
        if (summaryBanner) summaryBanner.classList.add('hidden');

        if (rightSidebar) rightSidebar.classList.add('hidden', 'lg:hidden');
        if (leftColumn) leftColumn.classList.add('lg:col-span-12');

        sections.forEach(sec => sec.classList.add('hidden'));
        const target = document.getElementById(`section-${tabName}`);
        if (target) target.classList.remove('hidden');
    }

    // Clean viewport reset unconditionally
    if (inputContainer) inputContainer.scrollTop = 0;
    if (overviewContent) overviewContent.scrollTop = 0;
    if (mainMobileContainer) mainMobileContainer.scrollTop = 0;

    try {
        if (typeof window !== 'undefined' && window.event && window.event.type === 'click') {
            window.scrollTo({ top: 0, behavior: 'instant' });
        }
    } catch (e) {}

    // Fire background tasks on a slight delay so DOM has time to render
    if (tabName === 'settings') {
        setTimeout(() => {
            if (typeof loadConfigProfiles === 'function') loadConfigProfiles();
            if (typeof loadInlineSessions === 'function') loadInlineSessions();
        }, 150);
    }

    if (displayName) {
        const viewText = document.getElementById('current-view-text');
        if (viewText) viewText.textContent = displayName;
    }

    // THE ABSOLUTE NUCLEAR INLINE STYLE FIX FOR COLORS
    const hexColor = getHexColor(typeof currentAccentColor !== 'undefined' ? currentAccentColor : 'indigo');

    allTabButtons.forEach(btn => {
        const isSelected = btn.getAttribute('data-tab') === tabName;

        btn.classList.remove(
            'bg-gray-800', 'bg-gray-700', 'bg-gray-200', 'bg-brand-600',
            'text-gray-900', 'text-[#ffffff]', 'text-white',
            'shadow-sm', 'shadow-md', 'dark:hover:bg-gray-800', 'active-nav-tab'
        );

        if (isSelected) {
            btn.setAttribute('data-active', 'true');
            btn.style.setProperty('background-color', hexColor, 'important');
            btn.style.setProperty('color', '#ffffff', 'important');
            btn.style.setProperty('box-shadow', '0 4px 6px -1px rgba(0, 0, 0, 0.1)', 'important');
            btn.classList.remove('text-gray-400', 'hover:bg-gray-800', 'hover:bg-gray-700');

            btn.querySelectorAll('svg, span').forEach(el => {
                el.style.setProperty('color', '#ffffff', 'important');
            });
        } else {
            btn.setAttribute('data-active', 'false');
            btn.style.removeProperty('background-color');
            btn.style.removeProperty('color');
            btn.style.removeProperty('box-shadow');

            if (btn.classList.contains('nav-item')) {
                btn.classList.add('text-gray-400', 'hover:bg-gray-800');
            } else {
                btn.classList.add('text-gray-400');
            }

            btn.querySelectorAll('svg, span').forEach(el => {
                el.style.removeProperty('color');
            });
        }
    });

    const viewMenu = document.getElementById('view-dropdown');
    if (viewMenu) viewMenu.classList.add('hidden');

    if (window.innerWidth < 1024) {
        const sidebar = document.getElementById('main-sidebar');
        const backdrop = document.getElementById('sidebar-backdrop');
        if (sidebar) sidebar.classList.remove('mobile-open');
        if (backdrop) backdrop.classList.add('hidden');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => {
        const savedTab = localStorage.getItem('budget_default_tab_preference') || 'all';
        switchTab(savedTab, null);
    }, 50);
});

function setDefaultTab(tabId) {
    localStorage.setItem('budget_default_tab_preference', tabId);
    if (typeof isInitializing !== 'undefined' && !isInitializing && typeof safeToSync !== 'undefined' && safeToSync) {
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

function forceReload() {
    const icon = document.getElementById('refresh-icon');
    if (icon) icon.classList.add('animate-spin');

    setSyncStatus("Reloading application...");
    isInitializing = true;

    setTimeout(() => {
        const currentUrl = new URL(window.location.href);
        currentUrl.searchParams.set('reload', Date.now());
        window.location.href = currentUrl.toString();
    }, 300);
}

function toggleProgressTile() {
    isProgressMinimized = !isProgressMinimized;
    updateProgressVisibility();
}

function updateProgressVisibility() {
    const minBtn = document.getElementById('progress-minimized');
    const fullTile = document.getElementById('progress-tile');

    if (!minBtn || !fullTile) return;

    if (isProgressMinimized) {
        fullTile.classList.remove('scale-100', 'opacity-100', 'pointer-events-auto');
        fullTile.classList.add('scale-95', 'opacity-0', 'pointer-events-none');
        minBtn.classList.remove('scale-0', 'opacity-0', 'pointer-events-none');
        minBtn.classList.add('scale-100', 'opacity-100', 'pointer-events-auto');
    } else {
        fullTile.classList.remove('scale-95', 'opacity-0', 'pointer-events-none');
        fullTile.classList.add('scale-100', 'opacity-100', 'pointer-events-auto');
        minBtn.classList.remove('scale-100', 'opacity-100', 'pointer-events-auto');
        minBtn.classList.add('scale-0', 'opacity-0', 'pointer-events-none');
    }
}

function toggleGlobalUiLock(lock, title = "Processing Google Drive Requests", msg = "Modifying core records to Google Drive...") {
    isUiGloballyLocked = lock;
    const overlay = document.getElementById('global-lock-overlay');
    const titleEl = document.getElementById('global-lock-title');
    const msgEl = document.getElementById('global-lock-msg');

    if (overlay) {
        if (lock) {
            if (titleEl) titleEl.textContent = title;
            if (msgEl) msgEl.textContent = msg;

            if (document.activeElement && typeof document.activeElement.blur === 'function') {
                document.activeElement.blur();
            }
            overlay.classList.remove('hidden');
        } else {
            overlay.classList.add('hidden');
        }
    }
}

function toggleBackgroundLocks(disable) {
    document.querySelectorAll('.asset-upload-input').forEach(input => { input.disabled = disable; });
    document.querySelectorAll('.asset-upload-label').forEach(label => {
        if (disable) {
            label.classList.add('opacity-50', 'cursor-not-allowed');
            label.classList.remove('cursor-pointer', 'hover:text-green-400');
        } else {
            label.classList.remove('opacity-50', 'cursor-not-allowed');
            label.classList.add('cursor-pointer', 'hover:text-green-400');
        }
    });
    document.querySelectorAll('.delete-action-btn').forEach(btn => {
        btn.disabled = disable;
        if (disable) btn.classList.add('!opacity-50', '!cursor-not-allowed');
        else btn.classList.remove('!opacity-50', '!cursor-not-allowed');
    });

    const settingsElements = document.querySelectorAll('#section-settings input, #section-settings select, #section-settings button, #data-dropdown button, #active-tax-year');
    settingsElements.forEach(el => {
        el.disabled = disable;
        if (disable) el.classList.add('opacity-50', 'cursor-not-allowed');
        else el.classList.remove('opacity-50', 'cursor-not-allowed');
    });
}

function setSyncStatus(status, isError = false) {
    const textEl = document.getElementById('sync-status');
    const dotEl = document.getElementById('sync-indicator');

    if (textEl) {
        textEl.textContent = status;
        textEl.className = `text-[11px] font-medium ${isError ? 'text-red-400' : 'text-green-400'}`;
    }

    if (dotEl) {
        if (isError) {
            dotEl.className = `w-2 h-2 rounded-full bg-red-500 shadow-[0_0_5px_#ef4444] transition-all duration-300`;
        } else if (status.includes('Syncing') || status.includes('Uploading') || status.includes('Zipping') || status.includes('Reloading') || status.includes('Pruning') || status.includes('Initiating') || status.includes('Searching')) {
            dotEl.className = `w-2 h-2 rounded-full bg-yellow-400 shadow-[0_0_5px_#facc15] animate-pulse transition-all duration-300`;
        } else {
            dotEl.className = `w-2 h-2 rounded-full bg-green-500 shadow-[0_0_5px_#22c55e] transition-all duration-300`;
        }
    }

    if (status === 'Synced' || status === 'Ready' || status.includes('Complete') || status.includes('Uploaded') || status.includes('Removed') || status.includes('Imported') || status.includes('Reloaded') || status.includes('Pruned')) {
        setTimeout(() => {
            if (textEl && textEl.textContent === status) {
                textEl.textContent = 'Ready';
                textEl.className = 'text-[11px] font-medium text-gray-500';
            }
            if (dotEl) dotEl.className = 'w-2 h-2 rounded-full bg-gray-500 shadow-none transition-all duration-300';
        }, 3000);
    }
}

function bbHydrateContainerImages(container, show) {
    if (!container) return;
    container.querySelectorAll('img[data-src]').forEach((img) => {
        if (show) {
            const raw = img.getAttribute('data-src') || '';
            if (raw.startsWith('/api/images/')) {
                const fname = raw.slice('/api/images/'.length);
                img.setAttribute('src', `http://bbimg.localhost/${fname}?thumb=1`);
            } else if (raw) {
                img.setAttribute('src', raw);
            }
        } else {
            img.removeAttribute('src');
        }
    });
}

function togglePurchaseImage(id) {
    const container = document.getElementById(`pur-img-container-${id}`);
    if (container && container.classList.contains('hidden')) {
        bbHydrateContainerImages(container, true);
        container.classList.remove('hidden');
        container.classList.add('flex');
    } else if (container) {
        container.classList.add('hidden');
        container.classList.remove('flex');
        bbHydrateContainerImages(container, false);
    }
}

function toggleSidebar() {
    const sidebar = document.getElementById('main-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (sidebar) {
        if (window.innerWidth < 1024) {
            const isOpen = sidebar.classList.contains('mobile-open');
            if (isOpen) {
                sidebar.classList.remove('mobile-open');
                if (backdrop) backdrop.classList.add('hidden');
            } else {
                sidebar.classList.add('mobile-open');
                if (backdrop) backdrop.classList.remove('hidden');
            }
        } else {
            sidebar.classList.toggle('expanded');
            localStorage.setItem('bb_sidebar_collapsed', sidebar.classList.contains('expanded') ? '0' : '1');
        }
    }
}

function setRowDensity(mode) {
    const isCompact = mode === 'compact';
    if (isCompact) {
        document.documentElement.setAttribute('data-density', 'compact');
    } else {
        document.documentElement.removeAttribute('data-density');
    }
    localStorage.setItem('bb_row_density', isCompact ? 'compact' : 'comfortable');

    const comfBtn = document.getElementById('density-btn-comfortable');
    const compBtn = document.getElementById('density-btn-compact');
    const onCls = 'flex-1 px-2 py-1 text-[11px] font-semibold rounded transition bg-brand-600 text-white';
    const offCls = 'flex-1 px-2 py-1 text-[11px] font-semibold rounded transition text-gray-400 hover:text-gray-200';
    if (comfBtn) comfBtn.className = isCompact ? offCls : onCls;
    if (compBtn) compBtn.className = isCompact ? onCls : offCls;
}

function toggleAssetImage(id) {
    const container = document.getElementById(`img-container-${id}`);
    if (container && container.classList.contains('hidden')) {
        bbHydrateContainerImages(container, true);
        container.classList.remove('hidden');
        container.classList.add('flex');
    } else if (container) {
        container.classList.add('hidden');
        container.classList.remove('flex');
        bbHydrateContainerImages(container, false);
    }
}

function updateRetFreq(account) {
    const freqEl = document.getElementById(`ret-${account}-freq`);
    const typeEl = document.getElementById(`ret-${account}-type`);
    if (freqEl && typeEl) {
        if (freqEl.value === 'yearly') {
            typeEl.value = 'flat';
            typeEl.disabled = true;
            typeEl.classList.add('opacity-50', 'cursor-not-allowed');
        } else {
            typeEl.disabled = false;
            typeEl.classList.remove('opacity-50', 'cursor-not-allowed');
        }
    }
}