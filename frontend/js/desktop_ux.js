// BetterBudget Desktop UX Enhancements:
// - Ctrl+K Command Palette (navigation, profiles, exports, sync, theme, lock)
// - Non-blocking Editorial Toast Stack
// - Keyboard Esc handling for Image Viewer & Modals
(function () {
    // --- TOAST NOTIFICATIONS ---
    function ensureToastStack() {
        let stack = document.getElementById('bb-toast-stack');
        if (!stack) {
            stack = document.createElement('div');
            stack.id = 'bb-toast-stack';
            document.body.appendChild(stack);
        }
        return stack;
    }

    window.showToast = function (message, type = 'info') {
        const stack = ensureToastStack();
        const el = document.createElement('div');
        el.className = `bb-toast ${type}`;
        el.textContent = message;
        stack.appendChild(el);
        setTimeout(() => {
            el.style.opacity = '0';
            el.style.transition = 'opacity 0.25s ease';
            setTimeout(() => el.remove(), 260);
        }, 3200);
    };

    // 20-step Global Undo Stack + 8-second Undo Toast (Ctrl+Z supported)
    const undoStack = [];
    const MAX_UNDO_STACK = 20;

    window.triggerGlobalUndo = function () {
        while (undoStack.length > 0) {
            const entry = undoStack.pop();
            if (!entry || entry.undone) continue;
            entry.undone = true;
            if (entry.timer) clearTimeout(entry.timer);
            if (entry.el && entry.el.parentNode) entry.el.remove();
            if (typeof entry.undoFn === 'function') entry.undoFn();
            window.showToast(`Undid: ${entry.message}`, 'success');
            return true;
        }
        window.showToast('Nothing to undo', 'info');
        return false;
    };

    window.showUndoToast = function (message, undoFn, onCommitFn = null) {
        const stack = ensureToastStack();
        const el = document.createElement('div');
        el.className = 'bb-toast flex items-center justify-between gap-3';
        const entry = { message, undoFn, onCommitFn, undone: false, el, timer: null };
        undoStack.push(entry);
        if (undoStack.length > MAX_UNDO_STACK) undoStack.shift();

        el.innerHTML = `
            <span class="truncate">${message}</span>
            <button type="button" class="px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider rounded bg-brand-600 hover:bg-brand-500 text-white transition flex-shrink-0" title="Undo (Ctrl+Z)">Undo</button>
        `;
        const btn = el.querySelector('button');
        entry.timer = setTimeout(() => {
            if (!entry.undone) {
                el.style.opacity = '0';
                el.style.transition = 'opacity 0.25s ease';
                setTimeout(() => el.remove(), 260);
                if (typeof onCommitFn === 'function') onCommitFn();
            }
        }, 8000);
        btn.addEventListener('click', () => {
            if (entry.undone) return;
            entry.undone = true;
            clearTimeout(entry.timer);
            el.remove();
            if (typeof undoFn === 'function') undoFn();
            window.showToast('Restored', 'success');
        });
        stack.appendChild(el);
    };

    // --- COMMAND PALETTE ---
    let activeIdx = 0;
    let filteredCmds = [];

    function getCommands() {
        const cmds = [
            { label: 'Overview & Charts', tag: 'View', run: () => typeof switchTab === 'function' && switchTab('overview', 'Overview') },
            { label: 'View All Sections', tag: 'View', run: () => typeof switchTab === 'function' && switchTab('all', 'View All') },
            { label: 'Income & Contributions', tag: 'View', run: () => typeof switchTab === 'function' && switchTab('income-contrib', 'Income & Contrib') },
            { label: 'Expenses', tag: 'View', run: () => typeof switchTab === 'function' && switchTab('expenses', 'Expenses') },
            { label: 'Purchases', tag: 'View', run: () => typeof switchTab === 'function' && switchTab('purchases', 'Purchases') },
            { label: 'Liquid Accounts', tag: 'View', run: () => typeof switchTab === 'function' && switchTab('accounts', 'Accounts') },
            { label: 'Credit Cards & Lines', tag: 'View', run: () => typeof switchTab === 'function' && switchTab('creditcards', 'Credit Cards') },
            { label: 'Physical Assets', tag: 'View', run: () => typeof switchTab === 'function' && switchTab('assets', 'Physical Assets') },
            { label: 'Settings & Backups', tag: 'View', run: () => typeof switchTab === 'function' && switchTab('settings', 'Settings') },
            { label: 'Export Complete Backup (.zip)', tag: 'Export', run: () => typeof downloadFile === 'function' && downloadFile('/api/export/all', 'budget_complete_export.zip') },
            { label: 'Annual Tax-Year & IRS Limit Summary', tag: 'Report', run: () => typeof openAnnualSummaryModal === 'function' && openAnnualSummaryModal() },
            { label: 'Import Bank / Card Statement (CSV or PDF)', tag: 'Import', run: () => typeof openCsvImportModal === 'function' && openCsvImportModal() },
            { label: 'Scan Purchases for Duplicates', tag: 'Cleanup', run: () => typeof openPurchaseDupScanner === 'function' && openPurchaseDupScanner() },
            { label: 'Toggle Privacy / Discreet Mode (Ctrl+Shift+H)', tag: 'Privacy', run: () => typeof togglePrivacyMode === 'function' && togglePrivacyMode() },
            { label: 'Keyboard Shortcuts Cheat Sheet (?)', tag: 'Help', run: () => typeof openShortcutsModal === 'function' && openShortcutsModal() },
            { label: 'Undo Last Action (Ctrl+Z)', tag: 'Action', run: () => window.triggerGlobalUndo() },
            { label: 'Export Excel Workbook (.xlsx)', tag: 'Export', run: () => typeof downloadFile === 'function' && downloadFile('/api/export/excel', 'budget_export.xlsx') },
            { label: 'Export CSV Spreadsheet', tag: 'Export', run: () => typeof downloadFile === 'function' && downloadFile('/api/export/spreadsheet', 'budget_spreadsheet_export.csv') },
            { label: 'Export JSON Config', tag: 'Export', run: () => typeof downloadFile === 'function' && downloadFile('/api/export/json', 'budget_config_backup.json') },
            { label: 'Import Legacy Data Folder', tag: 'Data', run: () => typeof importLegacyFolder === 'function' && importLegacyFolder() },
            { label: 'Photo Drop — Receive Photos Over Wi-Fi', tag: 'Transfer', run: () => typeof openPhoneDropModal === 'function' && openPhoneDropModal() },
            { label: 'Check for App Updates (GitHub)', tag: 'Update', run: () => typeof checkAppUpdates === 'function' && checkAppUpdates(true) },
            { label: 'Run Full Google Drive Sync', tag: 'Cloud', run: () => typeof uploadImagesToDrive === 'function' && uploadImagesToDrive() },
            { label: 'Prune Orphaned Local Images', tag: 'Maint', run: () => typeof apiFetch === 'function' && apiFetch('/api/prune_orphaned_images', { method: 'POST' }) },
            { label: 'Switch to Warm Obsidian (Dark)', tag: 'Theme', run: () => typeof setThemeMode === 'function' && setThemeMode('dark') },
            { label: 'Switch to Archival Paper (Light)', tag: 'Theme', run: () => typeof setThemeMode === 'function' && setThemeMode('light') },
            { label: 'Create New Profile', tag: 'Profile', run: () => typeof promptCreateProfile === 'function' && promptCreateProfile() },
            { label: 'Lock Application', tag: 'Security', run: () => typeof logoutApp === 'function' && logoutApp() }
        ];

        // Dynamically add profile switch shortcuts
        const sel = document.getElementById('active-config-profile');
        if (sel) {
            Array.from(sel.options).forEach(opt => {
                if (opt.value && opt.value !== sel.value) {
                    cmds.push({
                        label: `Switch Profile → ${opt.value}`,
                        tag: 'Profile',
                        run: () => typeof switchBudgetProfile === 'function' && switchBudgetProfile(opt.value)
                    });
                }
            });
        }
        return cmds;
    }

    function ensurePaletteDom() {
        let overlay = document.getElementById('bb-cmd-overlay');
        if (overlay) return overlay;

        overlay = document.createElement('div');
        overlay.id = 'bb-cmd-overlay';
        overlay.className = 'hidden';
        overlay.innerHTML = `
            <div id="bb-cmd-dialog">
                <input id="bb-cmd-input" type="text" placeholder="Search commands, assets, purchases, expenses, serial #s... (Esc to close)" autocomplete="off" />
                <div id="bb-cmd-list"></div>
            </div>
        `;
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closePalette();
        });
        document.body.appendChild(overlay);

        const input = document.getElementById('bb-cmd-input');
        input.addEventListener('input', () => {
            activeIdx = 0;
            renderPaletteList(input.value);
        });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                activeIdx = Math.min(activeIdx + 1, Math.max(0, filteredCmds.length - 1));
                renderPaletteList(input.value);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                activeIdx = Math.max(activeIdx - 1, 0);
                renderPaletteList(input.value);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (filteredCmds[activeIdx]) {
                    const fn = filteredCmds[activeIdx].run;
                    closePalette();
                    fn();
                }
            } else if (e.key === 'Escape') {
                closePalette();
            }
        });
        return overlay;
    }

    function jumpToSearchItem(tab, tabLabel, searchInputId, queryText) {
        if (typeof switchTab === 'function') switchTab(tab, tabLabel);
        const inp = document.getElementById(searchInputId);
        if (inp) {
            inp.value = queryText;
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            setTimeout(() => {
                inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 120);
        }
    }

    function searchLedgerItems(q) {
        if (!q || q.length < 2) return [];
        const hits = [];
        const addHit = (label, tag, run) => { if (hits.length < 12) hits.push({ label, tag, run }); };

        if (typeof expenseData !== 'undefined' && expenseData) {
            ['needs', 'wants', 'debts', 'yearly'].forEach(cat => {
                (expenseData[cat] || []).forEach(it => {
                    if (String(it.name || '').toLowerCase().includes(q)) {
                        addHit(`${it.name} ($${Number(it.amount || 0).toFixed(2)})`, 'Expense', () =>
                            jumpToSearchItem('expenses', 'Expenses', 'expense-search', it.name));
                    }
                });
            });
        }
        if (typeof purchasesData !== 'undefined' && Array.isArray(purchasesData)) {
            purchasesData.forEach(p => {
                if (String(p.name || '').toLowerCase().includes(q) || String(p.orderNumber || '').toLowerCase().includes(q)) {
                    addHit(`${p.name || 'Purchase'} ($${Number(p.purchasePrice || 0).toFixed(2)})`, 'Purchase', () =>
                        jumpToSearchItem('purchases', 'Purchases', 'purchase-search', p.name || p.orderNumber));
                }
            });
        }
        if (typeof accountsData !== 'undefined' && Array.isArray(accountsData)) {
            accountsData.forEach(a => {
                if (String(a.name || '').toLowerCase().includes(q)) {
                    addHit(a.name, 'Account', () =>
                        jumpToSearchItem('accounts', 'Accounts', 'account-search', a.name));
                }
            });
        }
        if (typeof creditCardsData !== 'undefined' && Array.isArray(creditCardsData)) {
            creditCardsData.forEach(c => {
                if (String(c.name || '').toLowerCase().includes(q)) {
                    addHit(`${c.name} ($${Number(c.balance || 0).toFixed(2)})`, 'Credit', () =>
                        jumpToSearchItem('creditcards', 'Credit Cards', 'cc-search', c.name));
                }
            });
        }
        if (typeof physicalAssetsData !== 'undefined' && Array.isArray(physicalAssetsData)) {
            const checkAsset = (it, catName) => {
                const hay = [
                    it.name, it.serialNumber, it.cardSet, it.cardNumber,
                    ...(it.components || []).map(c => c.name),
                    ...(it.accessories || []).map(a => a.name)
                ].filter(Boolean).join(' ').toLowerCase();
                if (hay.includes(q)) {
                    addHit(`${it.name || 'Asset'} · ${catName}`, 'Asset', () =>
                        jumpToSearchItem('assets', 'Physical Assets', 'asset-search', it.name || q));
                }
            };
            physicalAssetsData.forEach(c => {
                (c.items || []).forEach(it => checkAsset(it, c.name || 'Assets'));
                (c.subcategories || []).forEach(s => (s.items || []).forEach(it => checkAsset(it, s.name || c.name || 'Assets')));
            });
        }
        return hits;
    }

    function renderPaletteList(query = '') {
        const q = query.trim().toLowerCase();
        const all = getCommands();
        const cmdMatches = q ? all.filter(c => c.label.toLowerCase().includes(q) || c.tag.toLowerCase().includes(q)) : all;
        const itemMatches = searchLedgerItems(q);
        filteredCmds = [...itemMatches, ...cmdMatches];
        const list = document.getElementById('bb-cmd-list');
        if (!list) return;
        if (filteredCmds.length === 0) {
            list.innerHTML = '<div style="padding:14px 12px;font-size:12px;opacity:0.55;">No matching commands or items.</div>';
            return;
        }
        list.innerHTML = filteredCmds.map((c, i) => `
            <div class="bb-cmd-item ${i === activeIdx ? 'active' : ''}" data-idx="${i}">
                <span class="truncate">${c.label}</span>
                <span class="bb-cmd-tag">${c.tag}</span>
            </div>
        `).join('');
        list.querySelectorAll('.bb-cmd-item').forEach(el => {
            el.addEventListener('click', () => {
                const idx = parseInt(el.getAttribute('data-idx'), 10);
                const fn = filteredCmds[idx] && filteredCmds[idx].run;
                closePalette();
                if (fn) fn();
            });
        });
    }

    function openPalette() {
        const overlay = ensurePaletteDom();
        overlay.classList.remove('hidden');
        const input = document.getElementById('bb-cmd-input');
        input.value = '';
        activeIdx = 0;
        renderPaletteList('');
        setTimeout(() => input.focus(), 20);
    }

    function closePalette() {
        const overlay = document.getElementById('bb-cmd-overlay');
        if (overlay) overlay.classList.add('hidden');
    }

    window.openCommandPalette = openPalette;

    // --- NATIVE FRAMELESS WINDOW CONTROLS ---
    function getTauriWin() {
        try {
            return window.__TAURI__ && window.__TAURI__.window && window.__TAURI__.window.getCurrentWindow
                ? window.__TAURI__.window.getCurrentWindow()
                : null;
        } catch (_) { return null; }
    }
    window.bbWinMinimize = () => { const w = getTauriWin(); if (w) w.minimize(); };
    window.bbWinMaximize = () => { const w = getTauriWin(); if (w) w.toggleMaximize(); };
    window.bbWinClose = () => {
        const doClose = () => {
            const prefs = typeof getAppPrefs === 'function' ? getAppPrefs() : {};
            const snapOnClose = prefs.snapshotOnClose !== false;
            const driveMode = prefs.autoDriveSync || 'close_open';
            const driveConnected = !document.getElementById('drive-auth-view')?.classList.contains('hidden');
            const shouldDriveSync = (driveMode === 'close_open' || driveMode === 'close')
                && driveConnected
                && typeof window.hasUnsyncedDriveChanges === 'function'
                && window.hasUnsyncedDriveChanges();

            const tasks = [];
            if (snapOnClose && window.__TAURI__ && window.__TAURI__.core) {
                tasks.push(window.__TAURI__.core.invoke('create_local_snapshot_now').catch(() => {}));
            }
            if (shouldDriveSync && window.__TAURI__ && window.__TAURI__.core) {
                tasks.push(
                    window.__TAURI__.core.invoke('drive_start_sync')
                        .then(() => { if (typeof window.markDriveSyncedNow === 'function') window.markDriveSyncedNow(); })
                        .catch(() => {})
                );
            }
            Promise.all(tasks).finally(() => { const w = getTauriWin(); if (w) w.close(); });
        };
        if (typeof syncTimeout !== 'undefined' && syncTimeout && typeof forceSync === 'function') {
            clearTimeout(syncTimeout);
            syncTimeout = null;
            forceSync().finally(doClose);
        } else {
            doClose();
        }
    };

    // Listen for System Tray -> "Lock App" menu action
    try {
        if (window.__TAURI__ && window.__TAURI__.event && typeof window.__TAURI__.event.listen === 'function') {
            window.__TAURI__.event.listen('bb-tray-lock', () => {
                if (typeof logoutApp === 'function') logoutApp();
            });
        }
    } catch (_) {}

    // --- ASSET & PURCHASE PHOTO GALLERIES + MULTI-IMAGE ALBUM POPUP + ARROW-KEY LIGHTBOX ---
    let galleryImages = [];
    let lightboxSources = [];
    let currentLightboxIdx = -1;
    let activeAlbumItem = null;

    function toGalleryImgSrc(raw) {
        if (!raw) return '';
        return raw.startsWith('/api/images/') ? `http://bbimg.localhost/${raw.slice('/api/images/'.length)}` : raw;
    }

    function toGalleryThumbSrc(src) {
        return src.startsWith('http://bbimg.localhost/') ? `${src}?thumb=1` : src;
    }

    function escGalleryHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function collectAllAssetPhotos() {
        const out = [];
        if (typeof physicalAssetsData === 'undefined' || !Array.isArray(physicalAssetsData)) return out;
        const pushItem = (catName, item) => {
            const entries = [];
            (Array.isArray(item.imageUrls) ? item.imageUrls : []).forEach((raw, idx) => {
                const src = toGalleryImgSrc(raw);
                if (src) entries.push({ src, rawUrl: raw, isMainItemPhoto: true, label: `Photo ${idx + 1}` });
            });
            (Array.isArray(item.parts) ? item.parts : []).forEach(part => {
                (Array.isArray(part.imageUrls) ? part.imageUrls : []).forEach(raw => {
                    const src = toGalleryImgSrc(raw);
                    if (src) entries.push({ src, rawUrl: raw, isMainItemPhoto: false, label: part.name ? `Part: ${part.name}` : 'Part' });
                });
            });
            (Array.isArray(item.accessories) ? item.accessories : []).forEach(acc => {
                (Array.isArray(acc.imageUrls) ? acc.imageUrls : []).forEach(raw => {
                    const src = toGalleryImgSrc(raw);
                    if (src) entries.push({ src, rawUrl: raw, isMainItemPhoto: false, label: acc.name ? `Accessory: ${acc.name}` : 'Accessory' });
                });
            });
            if (entries.length > 0) {
                out.push({
                    kind: 'asset',
                    itemId: item.id,
                    name: item.name || 'Untitled Asset',
                    category: catName || '',
                    value: Number(item.value) || 0,
                    src: entries[0].src,
                    photos: entries,
                    count: entries.length
                });
            }
        };
        physicalAssetsData.forEach(cat => {
            (cat.items || []).forEach(it => pushItem(cat.name, it));
            (cat.subcategories || []).forEach(sub => (sub.items || []).forEach(it => pushItem(`${cat.name} · ${sub.name}`, it)));
        });
        return out;
    }

    let galleryObserver = null;

    function buildGalleryCardHtml(g, i) {
        const thumbSrc = toGalleryThumbSrc(g.src);
        const safeName = escGalleryHtml(g.name);
        const safeCat = escGalleryHtml(g.category);
        const multiBadge = g.count > 1 ? `
            <span class="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold text-white bg-black/75 backdrop-blur-sm border border-white/20 shadow-md" title="View all ${g.count} photos">
                <svg class="w-3 h-3 text-brand-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>
                ${g.count}
            </span>
        ` : '';
        return `
            <div class="bb-gallery-card" onclick="openGalleryImage(${i})">
                <div class="relative">
                    <img src="${thumbSrc}" class="bb-gallery-thumb" loading="lazy" decoding="async" alt="${safeName}">
                    ${multiBadge}
                </div>
                <div class="p-2.5">
                    <div class="text-xs font-medium text-white truncate">${safeName}</div>
                    <div class="flex items-center justify-between mt-1">
                        <span class="text-[10px] text-gray-400 truncate max-w-[60%]">${safeCat}</span>
                        <span class="font-mono text-[11px] text-brand-300">$${g.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                </div>
            </div>
        `;
    }

    let albumObserver = null;

    function ensureAlbumModalDom() {
        let overlay = document.getElementById('bb-album-overlay');
        if (overlay) return overlay;
        overlay = document.createElement('div');
        overlay.id = 'bb-album-overlay';
        overlay.className = 'hidden fixed inset-0 z-[270] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-5xl w-full flex flex-col overflow-hidden" style="height: 86vh; max-height: 86vh;">
                <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-gray-700/80 shrink-0">
                    <div class="min-w-0">
                        <div class="flex items-center gap-2">
                            <h3 id="bb-album-title" class="text-base font-semibold text-white truncate"></h3>
                            <span id="bb-album-count" class="text-[10px] font-mono font-semibold text-brand-300 bg-brand-500/15 border border-brand-500/30 px-2 py-0.5 rounded-full shrink-0"></span>
                        </div>
                        <div id="bb-album-meta" class="text-[11px] text-gray-400 mt-0.5 truncate"></div>
                    </div>
                    <button type="button" onclick="closeGalleryAlbumModal()" class="text-gray-400 hover:text-white px-2.5 py-1 rounded hover:bg-gray-700/60 text-sm shrink-0" title="Close (Esc)">✕</button>
                </div>
                <div id="bb-album-scroll" class="flex-1 min-h-0 overflow-y-auto p-4">
                    <div id="bb-album-grid" class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 items-start"></div>
                </div>
                <div class="px-5 py-2.5 border-t border-gray-700/70 bg-gray-900/40 flex items-center justify-between text-[11px] text-gray-400 shrink-0">
                    <span>Click any photo to view full size · Use ← / → keys in full-size viewer</span>
                    <button type="button" onclick="closeGalleryAlbumModal()" class="text-gray-300 hover:text-white bg-gray-700/70 hover:bg-gray-700 px-3 py-1 rounded text-xs font-medium transition">Close</button>
                </div>
            </div>
        `;
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) window.closeGalleryAlbumModal();
        });
        document.body.appendChild(overlay);
        return overlay;
    }

    window.openGalleryAlbumModal = function (item) {
        if (!item || !Array.isArray(item.photos) || item.photos.length === 0) return;
        const overlay = ensureAlbumModalDom();
        activeAlbumItem = item;
        if (albumObserver) {
            albumObserver.disconnect();
            albumObserver = null;
        }
        const titleEl = document.getElementById('bb-album-title');
        const countEl = document.getElementById('bb-album-count');
        const metaEl = document.getElementById('bb-album-meta');
        const scrollEl = document.getElementById('bb-album-scroll');
        const gridEl = document.getElementById('bb-album-grid');

        if (titleEl) titleEl.textContent = item.name || 'Photos';
        if (countEl) countEl.textContent = `${item.photos.length} photos`;
        if (metaEl) {
            const valStr = `$${(Number(item.value) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            metaEl.textContent = item.category ? `${item.category} · ${valStr}` : valStr;
        }
        if (scrollEl) scrollEl.scrollTop = 0;
        if (gridEl) {
            gridEl.innerHTML = '';
            const photos = item.photos;
            const BATCH = 32;
            let rendered = 0;

            const appendBatch = () => {
                if (rendered >= photos.length) return;
                const end = Math.min(rendered + BATCH, photos.length);
                let html = '';
                for (let idx = rendered; idx < end; idx++) {
                    const p = photos[idx];
                    const isCover = p.isMainItemPhoto && idx === 0;
                    const coverBtn = p.isMainItemPhoto
                        ? (isCover
                            ? `<span class="text-[9px] font-semibold text-brand-300 px-1.5 py-0.5 rounded bg-brand-500/15 border border-brand-500/30">★ Cover</span>`
                            : `<button type="button" onclick="event.stopPropagation();setAlbumCoverPhoto(${idx})" class="text-[9px] text-gray-300 hover:text-brand-300 px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 border border-gray-700 transition" title="Use as cover thumbnail">Set Cover</button>`)
                        : '';
                    const delBtn = p.isMainItemPhoto
                        ? `<button type="button" onclick="event.stopPropagation();deleteAlbumPhoto(${idx})" class="text-[9px] text-rose-400 hover:text-rose-200 px-1.5 py-0.5 rounded bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800/50 transition" title="Delete photo">Del</button>`
                        : '';
                    html += `
                        <div class="bb-gallery-card group flex flex-col">
                            <div role="button" tabindex="0" onclick="openAlbumPhoto(${idx})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openAlbumPhoto(${idx});}" class="cursor-pointer">
                                <img src="${toGalleryThumbSrc(p.src)}" class="bb-gallery-thumb" loading="lazy" decoding="async" alt="${escGalleryHtml(p.label || item.name)}">
                            </div>
                            <div class="px-2 py-1.5 bg-gray-900/95 border-t border-gray-800 space-y-1.5">
                                <div class="flex items-center justify-between gap-1.5">
                                    <span class="text-[11px] text-gray-200 truncate">${escGalleryHtml(p.label || `Photo ${idx + 1}`)}</span>
                                    <span class="text-[10px] font-mono text-gray-500 shrink-0">${idx + 1}/${photos.length}</span>
                                </div>
                                <div class="flex items-center justify-between gap-1">
                                    <div class="flex items-center gap-1">${coverBtn}</div>
                                    <div class="flex items-center gap-1">
                                        <button type="button" onclick="event.stopPropagation();revealAlbumPhoto(${idx})" class="text-[9px] text-gray-400 hover:text-white px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 border border-gray-700 transition" title="Show file in Explorer">Folder</button>
                                        ${delBtn}
                                    </div>
                                </div>
                            </div>
                        </div>
                    `;
                }
                rendered = end;
                const oldSentinel = gridEl.querySelector('.bb-album-sentinel');
                if (oldSentinel) oldSentinel.remove();
                gridEl.insertAdjacentHTML('beforeend', html);

                if (rendered < photos.length) {
                    const sentinel = document.createElement('div');
                    sentinel.className = 'bb-album-sentinel col-span-full text-center text-[11px] text-gray-500 py-3';
                    sentinel.textContent = `Showing ${rendered} of ${photos.length} photos...`;
                    gridEl.appendChild(sentinel);
                    if (albumObserver) albumObserver.observe(sentinel);
                }
            };

            if (typeof IntersectionObserver !== 'undefined' && scrollEl) {
                albumObserver = new IntersectionObserver((entries) => {
                    if (entries.some(e => e.isIntersecting)) appendBatch();
                }, { root: scrollEl, rootMargin: '300px' });
            }
            appendBatch();
        }
        overlay.classList.remove('hidden');
    };

    window.closeGalleryAlbumModal = function () {
        if (albumObserver) {
            albumObserver.disconnect();
            albumObserver = null;
        }
        const overlay = document.getElementById('bb-album-overlay');
        if (overlay) overlay.classList.add('hidden');
        const gridEl = document.getElementById('bb-album-grid');
        if (gridEl) gridEl.innerHTML = '';
        activeAlbumItem = null;
    };

    window.openAlbumPhoto = function (photoIdx) {
        if (!activeAlbumItem || !activeAlbumItem.photos[photoIdx]) return;
        lightboxSources = activeAlbumItem.photos.map(p => p.src);
        currentLightboxIdx = photoIdx;
        if (typeof openImageViewer === 'function') {
            openImageViewer(lightboxSources[photoIdx], { forceModal: true });
        }
    };

    function findTargetItemForAlbum(album) {
        if (!album || !album.itemId) return null;
        if (album.kind === 'purchase' && typeof purchasesData !== 'undefined') {
            return purchasesData.find(x => x.id === album.itemId) || null;
        }
        if (album.kind === 'asset' && typeof physicalAssetsData !== 'undefined') {
            for (const cat of physicalAssetsData) {
                const direct = (cat.items || []).find(a => a.id === album.itemId);
                if (direct) return direct;
                for (const sub of (cat.subcategories || [])) {
                    const nested = (sub.items || []).find(a => a.id === album.itemId);
                    if (nested) return nested;
                }
            }
        }
        return null;
    }

    window.setAlbumCoverPhoto = function (photoIdx) {
        if (!activeAlbumItem || !activeAlbumItem.photos[photoIdx]) return;
        const p = activeAlbumItem.photos[photoIdx];
        if (!p.isMainItemPhoto || !p.rawUrl) return;
        const target = findTargetItemForAlbum(activeAlbumItem);
        if (!target || !Array.isArray(target.imageUrls)) return;
        const curIdx = target.imageUrls.indexOf(p.rawUrl);
        if (curIdx <= 0) return;
        target.imageUrls.splice(curIdx, 1);
        target.imageUrls.unshift(p.rawUrl);
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();

        const itemId = activeAlbumItem.itemId;
        const kind = activeAlbumItem.kind;
        if (kind === 'purchase') {
            if (typeof renderPurchases === 'function') renderPurchases();
            window.renderPurchasesGallery();
        } else {
            if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
            window.renderAssetsGallery();
        }
        const refreshed = galleryImages.find(g => g.kind === kind && g.itemId === itemId);
        if (refreshed) window.openGalleryAlbumModal(refreshed);
        window.showToast('Updated cover photo', 'success');
    };

    window.revealAlbumPhoto = async function (photoIdx) {
        if (!activeAlbumItem || !activeAlbumItem.photos[photoIdx]) return;
        const p = activeAlbumItem.photos[photoIdx];
        try {
            if (window.__TAURI__ && window.__TAURI__.core) {
                await window.__TAURI__.core.invoke('reveal_item_image', { imageUrl: p.rawUrl || p.src });
            }
        } catch (e) {
            window.showToast('Could not open folder: ' + e, 'error');
        }
    };

    window.deleteAlbumPhoto = function (photoIdx) {
        if (!activeAlbumItem || !activeAlbumItem.photos[photoIdx]) return;
        const p = activeAlbumItem.photos[photoIdx];
        if (!p.isMainItemPhoto || !p.rawUrl) return;
        const kind = activeAlbumItem.kind;
        const itemId = activeAlbumItem.itemId;
        const rawUrl = p.rawUrl;
        const doDelete = async () => {
            try {
                const endpoint = kind === 'purchase'
                    ? `/api/purchases/${itemId}/images?image_url=${encodeURIComponent(rawUrl)}`
                    : `/api/assets/${itemId}/images?image_url=${encodeURIComponent(rawUrl)}`;
                const res = await apiFetch(endpoint, { method: 'DELETE' });
                const data = await res.json();
                if (data.status === 'success') {
                    const target = findTargetItemForAlbum({ kind, itemId });
                    if (target && Array.isArray(target.imageUrls)) {
                        target.imageUrls = target.imageUrls.filter(u => u !== rawUrl);
                    }
                    if (kind === 'purchase') {
                        if (typeof renderPurchases === 'function') renderPurchases();
                        window.renderPurchasesGallery();
                    } else {
                        if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
                        window.renderAssetsGallery();
                    }
                    const refreshed = galleryImages.find(g => g.kind === kind && g.itemId === itemId);
                    if (refreshed && refreshed.photos.length > 0) window.openGalleryAlbumModal(refreshed);
                    else window.closeGalleryAlbumModal();
                    window.showToast('Photo removed', 'success');
                }
            } catch (e) {
                window.showToast('Failed to remove photo: ' + e, 'error');
            }
        };
        if (typeof showConfirmModal === 'function') {
            showConfirmModal('Delete Photo', 'Permanently remove this photo from the item?', doDelete);
        } else {
            doDelete();
        }
    };

    function renderPaginatedGallery(containerEl, photos, emptyMsg) {
        if (galleryObserver) {
            galleryObserver.disconnect();
            galleryObserver = null;
        }
        galleryImages = photos;
        containerEl.innerHTML = '';
        if (photos.length === 0) {
            containerEl.innerHTML = `<div class="col-span-full text-center text-xs text-gray-400 py-10">${emptyMsg}</div>`;
            return;
        }

        const BATCH = 40;
        let rendered = 0;

        const appendBatch = () => {
            if (rendered >= photos.length) return;
            const end = Math.min(rendered + BATCH, photos.length);
            let html = '';
            for (let i = rendered; i < end; i++) {
                html += buildGalleryCardHtml(photos[i], i);
            }
            rendered = end;
            const oldSentinel = containerEl.querySelector('.bb-gallery-sentinel');
            if (oldSentinel) oldSentinel.remove();
            containerEl.insertAdjacentHTML('beforeend', html);

            if (rendered < photos.length) {
                const sentinel = document.createElement('div');
                sentinel.className = 'bb-gallery-sentinel col-span-full text-center text-[11px] text-gray-500 py-3';
                sentinel.textContent = `Showing ${rendered} of ${photos.length} photos...`;
                containerEl.appendChild(sentinel);
                if (galleryObserver) galleryObserver.observe(sentinel);
            }
        };

        if (typeof IntersectionObserver !== 'undefined') {
            galleryObserver = new IntersectionObserver((entries) => {
                if (entries.some(e => e.isIntersecting)) {
                    appendBatch();
                }
            }, { rootMargin: '300px' });
        }
        appendBatch();
    }

    window.renderAssetsGallery = function () {
        const el = document.getElementById('bb-assets-gallery');
        if (!el) return;
        renderPaginatedGallery(
            el,
            collectAllAssetPhotos(),
            'No asset photos yet. Add images to any physical asset to populate the gallery.'
        );
    };

    window.openGalleryImage = function (idx) {
        const item = galleryImages[idx];
        if (!item) return;
        if (item.photos && item.photos.length > 1) {
            window.openGalleryAlbumModal(item);
            return;
        }
        lightboxSources = galleryImages.map(g => g.src);
        currentLightboxIdx = idx;
        if (typeof openImageViewer === 'function') {
            openImageViewer(item.src, { title: item.name, sources: item.photos ? item.photos.map(p => p.src) : [item.src], index: 0 });
        }
    };

    window.setAssetsViewMode = function (mode) {
        const listEl = document.getElementById('physical-assets-list');
        const galEl = document.getElementById('bb-assets-gallery');
        const btnList = document.getElementById('btn-assets-list');
        const btnGal = document.getElementById('btn-assets-gallery');
        if (!listEl || !galEl) return;

        if (mode === 'gallery') {
            listEl.classList.add('hidden');
            galEl.classList.remove('hidden');
            if (btnGal) btnGal.className = 'px-2.5 py-1 text-[11px] font-medium bg-brand-600 text-white transition';
            if (btnList) btnList.className = 'px-2.5 py-1 text-[11px] font-medium text-gray-400 hover:text-white transition';
            window.renderAssetsGallery();
        } else {
            galEl.classList.add('hidden');
            listEl.classList.remove('hidden');
            if (btnList) btnList.className = 'px-2.5 py-1 text-[11px] font-medium bg-brand-600 text-white transition';
            if (btnGal) btnGal.className = 'px-2.5 py-1 text-[11px] font-medium text-gray-400 hover:text-white transition';
        }
    };

    // --- PURCHASES PHOTO GALLERY ---
    function collectAllPurchasePhotos() {
        const out = [];
        if (typeof purchasesData === 'undefined' || !Array.isArray(purchasesData)) return out;
        const selectedYear = document.getElementById('purchase-year-select')?.value || '';
        const selectedMonth = document.getElementById('purchase-cat-month-select')?.value || 'all';
        const monthPrefix = (selectedMonth !== 'all' && selectedYear) ? `${selectedYear}-${selectedMonth}` : '';
        purchasesData.forEach(p => {
            if (monthPrefix && !String(p.orderDate || '').startsWith(monthPrefix)) return;
            const urls = Array.isArray(p.imageUrls) ? p.imageUrls : [];
            const entries = urls
                .map((raw, idx) => ({ src: toGalleryImgSrc(raw), rawUrl: raw, isMainItemPhoto: true, label: `Photo ${idx + 1}` }))
                .filter(e => e.src);
            if (entries.length > 0) {
                const meta = [p.category ? p.category.charAt(0).toUpperCase() + p.category.slice(1) : '', p.orderDate || ''].filter(Boolean).join(' · ');
                out.push({
                    kind: 'purchase',
                    itemId: p.id,
                    name: p.name || 'Untitled Purchase',
                    category: meta,
                    orderDate: p.orderDate || '',
                    value: Number(p.purchasePrice) || 0,
                    src: entries[0].src,
                    photos: entries,
                    count: entries.length
                });
            }
        });
        const sortMode = document.getElementById('purchase-sort-select')?.value || 'default';
        if (sortMode !== 'default') {
            const toTs = (raw) => {
                const s = String(raw || '').trim();
                if (!s) return null;
                const t = Date.parse(s);
                return isNaN(t) ? null : t;
            };
            out.sort((a, b) => {
                if (sortMode === 'newest' || sortMode === 'oldest') {
                    const ta = toTs(a.orderDate), tb = toTs(b.orderDate);
                    if (ta === null && tb === null) return 0;
                    if (ta === null) return 1;
                    if (tb === null) return -1;
                    return sortMode === 'newest' ? (tb - ta) : (ta - tb);
                }
                if (sortMode === 'price-desc') return b.value - a.value;
                if (sortMode === 'price-asc') return a.value - b.value;
                if (sortMode === 'name-asc') return a.name.localeCompare(b.name);
                return 0;
            });
        }
        return out;
    }

    window.renderPurchasesGallery = function () {
        const el = document.getElementById('bb-purchases-gallery');
        if (!el) return;
        renderPaginatedGallery(
            el,
            collectAllPurchasePhotos(),
            'No purchase photos yet. Upload receipt or item images to any purchase to populate the gallery.'
        );
    };

    window.setPurchasesViewMode = function (mode) {
        const listEl = document.getElementById('purchases-list');
        const galEl = document.getElementById('bb-purchases-gallery');
        const btnList = document.getElementById('btn-purchases-list');
        const btnGal = document.getElementById('btn-purchases-gallery');
        if (!listEl || !galEl) return;

        if (mode === 'gallery') {
            listEl.classList.add('hidden');
            galEl.classList.remove('hidden');
            if (btnGal) btnGal.className = 'px-2.5 py-1 text-[11px] font-medium bg-brand-600 text-white transition';
            if (btnList) btnList.className = 'px-2.5 py-1 text-[11px] font-medium text-gray-400 hover:text-white transition';
            window.renderPurchasesGallery();
        } else {
            galEl.classList.add('hidden');
            listEl.classList.remove('hidden');
            if (btnList) btnList.className = 'px-2.5 py-1 text-[11px] font-medium bg-brand-600 text-white transition';
            if (btnGal) btnGal.className = 'px-2.5 py-1 text-[11px] font-medium text-gray-400 hover:text-white transition';
        }
    };

    // Global Keyboard Shortcuts (Ctrl+K, Esc, Left/Right in Lightbox)
    window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            const overlay = document.getElementById('bb-cmd-overlay');
            if (overlay && !overlay.classList.contains('hidden')) closePalette();
            else openPalette();
        } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'n') {
            e.preventDefault();
            if (typeof openQuickAddModal === 'function') openQuickAddModal();
        } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
            const tag = document.activeElement && document.activeElement.tagName;
            if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
                e.preventDefault();
                window.triggerGlobalUndo();
            }
        } else if (e.key === 'Escape') {
            const iv = document.getElementById('image-viewer-overlay');
            if (iv && !iv.classList.contains('hidden')) {
                currentLightboxIdx = -1;
                if (typeof closeImageViewer === 'function') closeImageViewer();
                return;
            }
            const sidePane = document.getElementById('bb-photo-side-pane');
            if (sidePane && !sidePane.classList.contains('hidden')) {
                if (typeof closeImageViewer === 'function') closeImageViewer();
                return;
            }
            const album = document.getElementById('bb-album-overlay');
            if (album && !album.classList.contains('hidden')) {
                window.closeGalleryAlbumModal();
                return;
            }
            const ann = document.getElementById('bb-annual-summary-overlay');
            if (ann && !ann.classList.contains('hidden')) {
                if (typeof closeAnnualSummaryModal === 'function') closeAnnualSummaryModal();
                return;
            }
            const csvm = document.getElementById('bb-csv-import-overlay');
            if (csvm && !csvm.classList.contains('hidden')) {
                if (typeof closeCsvImportModal === 'function') closeCsvImportModal();
                return;
            }
            const dupm = document.getElementById('bb-dup-scanner-overlay');
            if (dupm && !dupm.classList.contains('hidden')) {
                if (typeof closePurchaseDupScanner === 'function') closePurchaseDupScanner();
                return;
            }
            const scm = document.getElementById('bb-shortcuts-overlay');
            if (scm && !scm.classList.contains('hidden')) {
                if (typeof closeShortcutsModal === 'function') closeShortcutsModal();
                return;
            }
            const taxm = document.getElementById('bb-tax-rate-overlay');
            if (taxm && !taxm.classList.contains('hidden')) {
                if (typeof closeTaxRateModal === 'function') closeTaxRateModal();
                return;
            }
            const qam = document.getElementById('bb-quick-add-overlay');
            if (qam && !qam.classList.contains('hidden')) {
                if (typeof closeQuickAddModal === 'function') closeQuickAddModal();
                return;
            }
            const ahm = document.getElementById('bb-acc-history-overlay');
            if (ahm && !ahm.classList.contains('hidden')) {
                if (typeof closeAccountHistoryModal === 'function') closeAccountHistoryModal();
                return;
            }
            const tdm = document.getElementById('bb-tax-docs-overlay');
            if (tdm && !tdm.classList.contains('hidden')) {
                if (typeof closeTaxDocsModal === 'function') closeTaxDocsModal();
                return;
            }
            closePalette();
            currentLightboxIdx = -1;
            if (typeof closePhoneDropModal === 'function') closePhoneDropModal();
            if (typeof closeCloudRestoreModal === 'function') closeCloudRestoreModal();
            if (typeof closeSessionsModal === 'function') closeSessionsModal();
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            const iv = document.getElementById('image-viewer-overlay');
            if (iv && !iv.classList.contains('hidden') && lightboxSources.length > 1 && currentLightboxIdx >= 0) {
                e.preventDefault();
                currentLightboxIdx = (currentLightboxIdx + (e.key === 'ArrowRight' ? 1 : -1) + lightboxSources.length) % lightboxSources.length;
                const img = document.getElementById('image-viewer-img');
                if (img) img.src = lightboxSources[currentLightboxIdx];
                return;
            }
            const sidePane = document.getElementById('bb-photo-side-pane');
            const tag = document.activeElement && document.activeElement.tagName;
            if (sidePane && !sidePane.classList.contains('hidden') && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
                if (typeof stepSidePhotoViewer === 'function') {
                    e.preventDefault();
                    stepSidePhotoViewer(e.key === 'ArrowRight' ? 1 : -1);
                }
            }
        }
    });

    // --- IPHONE LAN PHONE DROP MODAL ---
    let phoneDropInfo = null;

    function fmtBytes(b) {
        if (b < 1024) return `${b} B`;
        if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
        return `${(b / (1024 * 1024)).toFixed(2)} MB`;
    }

    function ensurePhoneDropDom() {
        let overlay = document.getElementById('bb-phonedrop-overlay');
        if (overlay) return overlay;
        overlay = document.createElement('div');
        overlay.id = 'bb-phonedrop-overlay';
        overlay.className = 'hidden fixed inset-0 z-[260] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-2xl w-full p-5 flex flex-col max-h-[88vh]">
                <div class="flex items-center justify-between border-b border-gray-700 pb-3 mb-4">
                    <div>
                        <div class="text-[10px] uppercase tracking-[0.14em] text-brand-300">Local Wi-Fi · Direct Transfer</div>
                        <h2 class="bb-serif text-2xl text-white leading-tight">Photo Drop</h2>
                    </div>
                    <button onclick="closePhoneDropModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-[210px_1fr] gap-5 items-start">
                    <div class="flex flex-col items-center bg-gray-900/80 border border-gray-700/80 rounded p-3">
                        <div class="bg-white p-2 rounded mb-2.5">
                            <img id="pd-qr-img" src="" class="w-44 h-44 object-contain" alt="Scan QR Code to Upload Photos" />
                        </div>
                        <div class="text-[11px] text-gray-300 text-center font-medium">Scan QR Code or Open URL</div>
                        <div id="pd-url-text" class="text-[10px] font-mono text-gray-400 break-all text-center mt-1 select-all"></div>
                    </div>

                    <div class="flex flex-col space-y-3 min-w-0">
                        <div class="bg-gray-900/60 border border-gray-700/70 rounded p-3">
                            <div class="text-[10px] uppercase tracking-wider text-gray-400 mb-1">Save Folder</div>
                            <div id="pd-save-dir" class="text-xs font-mono text-gray-200 truncate mb-2.5"></div>
                            <div class="flex flex-wrap gap-2">
                                <button onclick="pdChooseFolder()" class="px-2.5 py-1 text-xs rounded border border-gray-600 hover:border-brand-400 text-gray-200 hover:text-white transition">Change Folder</button>
                                <button onclick="pdOpenFolder()" class="px-2.5 py-1 text-xs rounded bg-brand-600 hover:bg-brand-500 text-white font-medium transition">Open Folder</button>
                            </div>
                        </div>

                        <div class="text-[11px] text-gray-400 leading-relaxed">
                            Keep your device on the <strong class="text-gray-200">same local network</strong>. If Windows Firewall asks for permission, allow access. Receiver stops automatically when you close this window.
                        </div>

                        <div class="border-t border-gray-700/70 pt-2">
                            <div class="flex items-center justify-between mb-2">
                                <span class="text-[10px] uppercase tracking-wider text-gray-400">Photos in Folder</span>
                                <span id="pd-count" class="text-[11px] font-mono text-brand-300">0 files</span>
                            </div>
                            <div id="pd-received-list" class="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-52 overflow-y-auto pr-1"></div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        overlay.addEventListener('click', (e) => { if (e.target === overlay) closePhoneDropModal(); });
        document.body.appendChild(overlay);
        return overlay;
    }

    function renderPhoneDropInfo(info) {
        phoneDropInfo = info;
        const qr = document.getElementById('pd-qr-img');
        const urlEl = document.getElementById('pd-url-text');
        const dirEl = document.getElementById('pd-save-dir');
        const cntEl = document.getElementById('pd-count');
        const listEl = document.getElementById('pd-received-list');

        if (qr && info.qr_code) qr.src = info.qr_code;
        if (urlEl) urlEl.textContent = info.url || '';
        if (dirEl) dirEl.textContent = info.save_dir || '';
        const settingsDirEl = document.getElementById('settings-pd-dir');
        if (settingsDirEl && info.save_dir) {
            settingsDirEl.textContent = info.save_dir;
            settingsDirEl.title = info.save_dir;
        }
        const files = Array.isArray(info.received) ? info.received : [];
        if (cntEl) cntEl.textContent = `${files.length} file${files.length === 1 ? '' : 's'}`;
        if (listEl) {
            if (files.length === 0) {
                listEl.innerHTML = '<div class="col-span-full text-xs text-gray-500 italic py-4 text-center">Waiting for photos...</div>';
            } else {
                listEl.innerHTML = files.map(f => {
                    const src = `http://bbdrop.localhost/${encodeURIComponent(f.filename)}`;
                    const safeArg = encodeURIComponent(f.filename);
                    return `
                        <div class="relative group bg-gray-900 border border-gray-700/70 rounded overflow-hidden cursor-pointer hover:border-brand-400 transition" onclick="if(typeof openImageViewer==='function') openImageViewer('${src}')">
                            <button type="button" onclick="event.stopPropagation(); pdDeleteFile(decodeURIComponent('${safeArg}'))" class="absolute top-1 right-1 z-10 w-5 h-5 rounded-full bg-black/75 hover:bg-red-600 text-gray-200 hover:text-white text-[11px] flex items-center justify-center opacity-80 group-hover:opacity-100 transition" title="Delete photo from folder">✕</button>
                            <img src="${src}" class="w-full h-20 object-cover bg-gray-950" loading="lazy" />
                            <div class="p-1.5">
                                <div class="text-[10px] text-gray-200 truncate">${f.filename}</div>
                                <div class="flex items-center justify-between mt-1 gap-1">
                                    <span class="text-[9px] font-mono text-gray-400">${fmtBytes(f.size_bytes)}</span>
                                    <button type="button" onclick="event.stopPropagation(); pdOpenAttachModal(decodeURIComponent('${safeArg}'))" class="px-1.5 py-0.5 text-[9px] font-semibold rounded bg-brand-600/80 hover:bg-brand-500 text-white transition" title="Attach to an Asset or Purchase">Attach</button>
                                </div>
                            </div>
                        </div>
                    `;
                }).join('');
            }
        }
    }

    window.openPhoneDropModal = async function () {
        if (!(window.__TAURI__ && window.__TAURI__.core)) return;
        const overlay = ensurePhoneDropDom();
        overlay.classList.remove('hidden');
        try {
            const info = await window.__TAURI__.core.invoke('phone_drop_start');
            renderPhoneDropInfo(info);
        } catch (e) {
            showToast('Failed to start Photo Drop: ' + e, 'error');
        }
    };

    window.closePhoneDropModal = async function () {
        const overlay = document.getElementById('bb-phonedrop-overlay');
        if (!overlay || overlay.classList.contains('hidden')) return;
        overlay.classList.add('hidden');
        if (window.__TAURI__ && window.__TAURI__.core) {
            try { await window.__TAURI__.core.invoke('phone_drop_stop'); } catch (_) {}
        }
    };

    window.pdChooseFolder = async function () {
        if (!(window.__TAURI__ && window.__TAURI__.core)) return;
        const info = await window.__TAURI__.core.invoke('phone_drop_choose_folder');
        renderPhoneDropInfo(info);
        showToast('Save folder updated', 'success');
    };

    window.pdOpenFolder = async function () {
        if (!(window.__TAURI__ && window.__TAURI__.core)) return;
        await window.__TAURI__.core.invoke('phone_drop_open_folder');
    };

    window.pdDeleteFile = async function (filename) {
        if (!(window.__TAURI__ && window.__TAURI__.core)) return;
        try {
            const info = await window.__TAURI__.core.invoke('phone_drop_delete_file', { filename });
            renderPhoneDropInfo(info);
            showToast(`Deleted ${filename}`, 'info');
        } catch (e) {
            showToast('Failed to delete: ' + e, 'error');
        }
    };

    // --- 1-CLICK ATTACH PHOTO DROP IMAGE TO ASSET / PURCHASE ---
    let attachTargetFilename = '';

    function buildAttachTargets() {
        const list = [];
        if (typeof physicalAssetsData !== 'undefined' && Array.isArray(physicalAssetsData)) {
            physicalAssetsData.forEach(cat => {
                (cat.items || []).forEach(it => list.push({
                    kind: 'asset', id: it.id, name: it.name || 'Untitled Asset', sub: `Asset · ${cat.name || ''}`
                }));
                (cat.subcategories || []).forEach(sub => (sub.items || []).forEach(it => list.push({
                    kind: 'asset', id: it.id, name: it.name || 'Untitled Asset', sub: `Asset · ${cat.name || ''} / ${sub.name || ''}`
                })));
            });
        }
        if (typeof purchasesData !== 'undefined' && Array.isArray(purchasesData)) {
            purchasesData.forEach(p => list.push({
                kind: 'purchase', id: p.id, name: p.name || 'Untitled Purchase', sub: `Purchase · ${p.orderDate || p.category || ''}`
            }));
        }
        return list;
    }

    function ensureAttachModalDom() {
        let ov = document.getElementById('bb-attach-overlay');
        if (ov) return ov;
        ov = document.createElement('div');
        ov.id = 'bb-attach-overlay';
        ov.className = 'hidden fixed inset-0 z-[310] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
        ov.innerHTML = `
            <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-md w-full p-4 flex flex-col max-h-[80vh]">
                <div class="flex items-center justify-between border-b border-gray-700 pb-2.5 mb-3">
                    <div>
                        <div class="text-[10px] uppercase tracking-wider text-brand-300">Attach Photo</div>
                        <div id="bb-attach-fname" class="text-xs font-mono text-gray-200 truncate max-w-[290px]"></div>
                    </div>
                    <button onclick="closeAttachModal()" class="text-gray-400 hover:text-white px-2 py-0.5 rounded hover:bg-gray-700/60 text-sm">✕</button>
                </div>
                <input id="bb-attach-search" type="text" placeholder="Search assets or purchases..." class="w-full px-2.5 py-1.5 text-xs text-white mb-2" />
                <label class="flex items-center gap-2 text-[11px] text-gray-300 mb-2.5 cursor-pointer select-none">
                    <input id="bb-attach-remove" type="checkbox" checked class="accent-amber-500" />
                    <span>Remove from Photo Drop folder after attaching</span>
                </label>
                <div id="bb-attach-list" class="overflow-y-auto space-y-1 flex-1 pr-1 min-h-[180px]"></div>
            </div>
        `;
        ov.addEventListener('click', (e) => { if (e.target === ov) closeAttachModal(); });
        document.body.appendChild(ov);
        document.getElementById('bb-attach-search').addEventListener('input', (e) => renderAttachTargets(e.target.value));
        return ov;
    }

    function renderAttachTargets(query = '') {
        const q = query.trim().toLowerCase();
        const all = buildAttachTargets();
        const filtered = (q ? all.filter(t => t.name.toLowerCase().includes(q) || t.sub.toLowerCase().includes(q)) : all).slice(0, 60);
        const listEl = document.getElementById('bb-attach-list');
        if (!listEl) return;
        if (filtered.length === 0) {
            listEl.innerHTML = '<div class="text-xs text-gray-500 text-center py-6">No matching assets or purchases.</div>';
            return;
        }
        listEl.innerHTML = filtered.map(t => `
            <div onclick="pdConfirmAttach('${t.kind}', '${t.id}')" class="p-2 rounded bg-gray-900/60 hover:bg-brand-600/20 border border-gray-700/60 hover:border-brand-400/50 cursor-pointer transition">
                <div class="text-xs font-medium text-white truncate">${t.name}</div>
                <div class="text-[10px] text-gray-400 truncate">${t.sub}</div>
            </div>
        `).join('');
    }

    window.pdOpenAttachModal = function (filename) {
        attachTargetFilename = filename;
        const ov = ensureAttachModalDom();
        document.getElementById('bb-attach-fname').textContent = filename;
        const inp = document.getElementById('bb-attach-search');
        inp.value = '';
        renderAttachTargets('');
        ov.classList.remove('hidden');
        setTimeout(() => inp.focus(), 20);
    };

    window.closeAttachModal = function () {
        const ov = document.getElementById('bb-attach-overlay');
        if (ov) ov.classList.add('hidden');
    };

    window.pdConfirmAttach = async function (kind, itemId) {
        if (!(window.__TAURI__ && window.__TAURI__.core)) return;
        const removeAfter = Boolean(document.getElementById('bb-attach-remove')?.checked);
        try {
            const res = await window.__TAURI__.core.invoke('phone_drop_attach_to_item', {
                filename: attachTargetFilename,
                kind,
                itemId,
                removeAfter
            });
            closeAttachModal();
            if (res && res.photo_drop) renderPhoneDropInfo(res.photo_drop);
            if (res && res.image_url) {
                if (kind === 'purchase' && typeof purchasesData !== 'undefined') {
                    const p = purchasesData.find(x => x.id === itemId);
                    if (p) { p.imageUrls = p.imageUrls || []; p.imageUrls.unshift(res.image_url); }
                    if (typeof renderPurchases === 'function') renderPurchases();
                } else if (kind === 'asset' && typeof findPhysicalAssetById === 'function') {
                    const a = findPhysicalAssetById(itemId);
                    if (a) { a.imageUrls = a.imageUrls || []; a.imageUrls.unshift(res.image_url); }
                    if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
                }
            }
            showToast('Photo attached!', 'success');
        } catch (e) {
            showToast('Attach failed: ' + e, 'error');
        }
    };

    // --- MOVE ASSET BETWEEN CATEGORIES / SUBCATEGORIES ---
    let movingAssetId = null;

    function ensureMoveAssetDom() {
        let ov = document.getElementById('bb-move-asset-overlay');
        if (ov) return ov;
        ov = document.createElement('div');
        ov.id = 'bb-move-asset-overlay';
        ov.className = 'hidden fixed inset-0 z-[310] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
        ov.innerHTML = `
            <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-md w-full p-4 flex flex-col max-h-[80vh]">
                <div class="flex items-center justify-between border-b border-gray-700 pb-2.5 mb-3">
                    <div>
                        <div class="text-[10px] uppercase tracking-wider text-brand-300">Move Physical Asset</div>
                        <div id="bb-move-asset-name" class="text-xs font-medium text-white truncate max-w-[290px]"></div>
                    </div>
                    <button onclick="closeMoveAssetModal()" class="text-gray-400 hover:text-white px-2 py-0.5 rounded hover:bg-gray-700/60 text-sm">✕</button>
                </div>
                <div id="bb-move-dest-list" class="overflow-y-auto space-y-1.5 flex-1 pr-1"></div>
            </div>
        `;
        ov.addEventListener('click', (e) => { if (e.target === ov) closeMoveAssetModal(); });
        document.body.appendChild(ov);
        return ov;
    }

    window.openMoveAssetModal = function (assetId) {
        if (typeof findPhysicalAssetById !== 'function') return;
        const asset = findPhysicalAssetById(assetId);
        if (!asset) return;
        movingAssetId = assetId;
        const ov = ensureMoveAssetDom();
        document.getElementById('bb-move-asset-name').textContent = asset.name || 'Untitled Asset';
        const listEl = document.getElementById('bb-move-dest-list');
        let html = '';
        (physicalAssetsData || []).forEach(cat => {
            html += `<div onclick="confirmMoveAsset('${cat.id}', '')" class="p-2 rounded bg-gray-900/70 hover:bg-brand-600/20 border border-gray-700/60 hover:border-brand-400/50 cursor-pointer text-xs font-semibold text-white transition">${cat.name || 'Category'} <span class="text-[10px] text-gray-400 font-normal">(Root)</span></div>`;
            (cat.subcategories || []).forEach(sub => {
                html += `<div onclick="confirmMoveAsset('${cat.id}', '${sub.id}')" class="ml-4 p-2 rounded bg-gray-900/40 hover:bg-brand-600/20 border border-gray-700/50 hover:border-brand-400/50 cursor-pointer text-xs text-gray-200 transition">↳ ${sub.name || 'Subcategory'}</div>`;
            });
        });
        listEl.innerHTML = html;
        ov.classList.remove('hidden');
    };

    window.closeMoveAssetModal = function () {
        const ov = document.getElementById('bb-move-asset-overlay');
        if (ov) ov.classList.add('hidden');
        movingAssetId = null;
    };

    window.confirmMoveAsset = function (destCatId, destSubId) {
        if (!movingAssetId) return;
        let extracted = null;
        for (const cat of physicalAssetsData) {
            const idx = (cat.items || []).findIndex(a => a.id === movingAssetId);
            if (idx !== -1) { extracted = cat.items.splice(idx, 1)[0]; break; }
            for (const sub of (cat.subcategories || [])) {
                const sidx = (sub.items || []).findIndex(a => a.id === movingAssetId);
                if (sidx !== -1) { extracted = sub.items.splice(sidx, 1)[0]; break; }
            }
            if (extracted) break;
        }
        if (!extracted) return;
        const targetCat = physicalAssetsData.find(c => c.id === destCatId);
        if (!targetCat) return;
        targetCat.collapsed = false;
        if (destSubId) {
            const targetSub = (targetCat.subcategories || []).find(s => s.id === destSubId);
            if (targetSub) {
                targetSub.collapsed = false;
                targetSub.items.unshift(extracted);
            } else {
                targetCat.items.unshift(extracted);
            }
        } else {
            targetCat.items.unshift(extracted);
        }
        closeMoveAssetModal();
        if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
        if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
        showToast(`Moved "${extracted.name || 'Item'}"`, 'success');
    };

    if (window.__TAURI__ && window.__TAURI__.event && window.__TAURI__.event.listen) {
        window.__TAURI__.event.listen('phone-drop-received', async (ev) => {
            const f = ev && ev.payload;
            if (f && f.filename) {
                showToast(`Photo Drop saved: ${f.filename}`, 'success');
            }
            const info = await window.__TAURI__.core.invoke('phone_drop_status');
            renderPhoneDropInfo(info);
        });
    }

    // --- GITHUB RELEASES IN-APP UPDATER ---
    let lastUpdateResult = null;

    function ensureUpdateModalDom() {
        let ov = document.getElementById('bb-update-overlay');
        if (ov) return ov;
        ov = document.createElement('div');
        ov.id = 'bb-update-overlay';
        ov.className = 'hidden fixed inset-0 z-[320] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
        ov.innerHTML = `
            <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-md w-full p-5 flex flex-col">
                <div class="flex items-center justify-between border-b border-gray-700 pb-3 mb-3">
                    <div>
                        <div class="text-[10px] uppercase tracking-[0.14em] text-brand-300">GitHub Releases</div>
                        <h2 id="bb-upd-title" class="bb-serif text-2xl text-white leading-tight">Software Update</h2>
                    </div>
                    <button onclick="closeUpdateModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
                </div>
                <div id="bb-upd-versions" class="text-xs font-mono text-gray-300 mb-3"></div>
                <div id="bb-upd-notes" class="text-xs text-gray-300 bg-gray-900/70 border border-gray-700/70 rounded p-3 max-h-48 overflow-y-auto whitespace-pre-wrap mb-4"></div>
                <div class="flex items-center justify-end gap-2">
                    <button onclick="closeUpdateModal()" class="px-3 py-1.5 text-xs rounded border border-gray-600 text-gray-300 hover:text-white transition">Later</button>
                    <button id="bb-upd-install-btn" onclick="installAppUpdate()" class="px-3.5 py-1.5 text-xs font-semibold rounded bg-brand-600 hover:bg-brand-500 text-white transition">Download & Install</button>
                </div>
            </div>
        `;
        ov.addEventListener('click', (e) => { if (e.target === ov) closeUpdateModal(); });
        document.body.appendChild(ov);
        return ov;
    }

    window.openUpdateModal = function () {
        if (!lastUpdateResult) {
            window.checkAppUpdates(true);
            return;
        }
        const ov = ensureUpdateModalDom();
        document.getElementById('bb-upd-title').textContent = lastUpdateResult.update_available
            ? `Update v${lastUpdateResult.latest_version} Available`
            : 'BetterBudget is Up to Date';
        document.getElementById('bb-upd-versions').textContent =
            `Installed: v${lastUpdateResult.current_version}  →  Latest: v${lastUpdateResult.latest_version}`;
        document.getElementById('bb-upd-notes').textContent =
            lastUpdateResult.release_notes || (lastUpdateResult.update_available ? 'New release ready to install.' : 'You are running the latest release.');
        const btn = document.getElementById('bb-upd-install-btn');
        if (lastUpdateResult.update_available && lastUpdateResult.download_url) {
            btn.classList.remove('hidden');
            btn.disabled = false;
            btn.textContent = 'Download & Install';
        } else {
            btn.classList.add('hidden');
        }
        ov.classList.remove('hidden');
    };

    window.closeUpdateModal = function () {
        const ov = document.getElementById('bb-update-overlay');
        if (ov) ov.classList.add('hidden');
    };

    function setSettingsUpdateUi(state, message, latestVersion = null) {
        const box = document.getElementById('bb-update-status-box');
        const dot = document.getElementById('bb-update-status-dot');
        const text = document.getElementById('bb-update-status-text');
        const checkedAt = document.getElementById('bb-update-checked-at');
        const installBtn = document.getElementById('bb-settings-install-btn');
        if (!text) return;

        text.textContent = message;
        if (checkedAt) {
            checkedAt.textContent = state === 'checking'
                ? ''
                : `Checked ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`;
        }
        if (dot) {
            dot.className = 'w-2 h-2 rounded-full shrink-0 ' + (
                state === 'current' ? 'bg-emerald-500' :
                state === 'available' ? 'bg-amber-400' :
                state === 'error' ? 'bg-red-500' :
                'bg-brand-400 animate-pulse'
            );
        }
        if (box) {
            box.className = 'mb-5 flex flex-wrap items-center justify-between gap-3 text-[11px] rounded-lg px-3.5 py-2.5 border ' + (
                state === 'current' ? 'bg-emerald-500/10 border-emerald-500/30' :
                state === 'available' ? 'bg-amber-500/10 border-amber-500/30' :
                state === 'error' ? 'bg-red-500/10 border-red-500/30' :
                'bg-gray-900/70 border-gray-700/70'
            );
        }
        if (installBtn) {
            if (state === 'available' && latestVersion) {
                installBtn.textContent = `Install v${latestVersion}`;
                installBtn.classList.remove('hidden');
            } else {
                installBtn.classList.add('hidden');
            }
        }
        const tabDot = document.getElementById('stab-update-dot');
        if (tabDot) {
            tabDot.classList.toggle('hidden', state !== 'available');
        }
    }

    window.switchSettingsTab = function (tabName) {
        const tabs = ['general', 'appearance', 'imports', 'security', 'sync'];
        tabs.forEach(t => {
            const panel = document.getElementById(`stab-panel-${t}`);
            const btn = document.getElementById(`stab-btn-${t}`);
            const active = t === tabName;
            if (panel) panel.classList.toggle('hidden', !active);
            if (btn) {
                btn.className = 'settings-subtab-btn px-3 py-1.5 text-xs font-semibold rounded transition ' + (
                    active
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'text-gray-400 hover:text-gray-200 hover:bg-gray-800'
                );
            }
        });
        if (tabName === 'imports') {
            if (typeof loadSettingsPdfTemplates === 'function') loadSettingsPdfTemplates();
            if (typeof renderSettingsCategoryRules === 'function') renderSettingsCategoryRules();
            if (typeof loadTaxDocsInfo === 'function') loadTaxDocsInfo();
        }
        if (tabName === 'sync') {
            if (typeof loadLocalSnapshots === 'function') loadLocalSnapshots();
            if (typeof loadStorageDiagnostics === 'function') loadStorageDiagnostics();
            if (typeof refreshBackupHealth === 'function') refreshBackupHealth(false);
        }
    };

    window.checkAppUpdates = async function (showFeedback = false, fromSettings = false) {
        if (!(window.__TAURI__ && window.__TAURI__.core)) return;
        const checkBtn = document.getElementById('bb-settings-check-btn');
        if (checkBtn) {
            checkBtn.disabled = true;
            checkBtn.textContent = 'Checking...';
        }
        setSettingsUpdateUi('checking', 'Checking GitHub for updates...');
        if (showFeedback && !fromSettings) showToast('Checking GitHub for updates...', 'info');
        try {
            const res = await window.__TAURI__.core.invoke('check_for_updates');
            lastUpdateResult = res;
            const verEl = document.getElementById('bb-app-version-label');
            if (verEl && res.current_version) verEl.textContent = `v${res.current_version}`;
            if (res.update_available) {
                setSettingsUpdateUi(
                    'available',
                    `Update available: v${res.latest_version} (you are on v${res.current_version})`,
                    res.latest_version
                );
            } else {
                setSettingsUpdateUi(
                    'current',
                    `You're on the current version (v${res.current_version})`
                );
            }
            const badge = document.getElementById('bb-update-badge');
            if (badge) {
                if (res.update_available) {
                    badge.textContent = `Update v${res.latest_version}`;
                    badge.classList.remove('hidden');
                } else {
                    badge.classList.add('hidden');
                }
            }
            if (showFeedback) {
                if (res.update_available) {
                    window.openUpdateModal();
                } else if (!fromSettings) {
                    showToast(`You're on the current version (v${res.current_version})`, 'success');
                }
            }
        } catch (e) {
            setSettingsUpdateUi('error', 'Update check failed: ' + e);
            if (showFeedback && !fromSettings) showToast('Update check failed: ' + e, 'error');
        } finally {
            if (checkBtn) {
                checkBtn.disabled = false;
                checkBtn.textContent = 'Check for Updates';
            }
        }
    };

    window.installAppUpdate = async function () {
        if (!lastUpdateResult || !lastUpdateResult.download_url) return;
        const btn = document.getElementById('bb-upd-install-btn');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Downloading & Installing...';
        }
        showToast('Downloading update from GitHub...', 'info');
        try {
            await window.__TAURI__.core.invoke('install_update', {
                downloadUrl: lastUpdateResult.download_url
            });
        } catch (e) {
            showToast('Update failed: ' + e, 'error');
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Download & Install';
            }
        }
    };

    // Restore collapsed icon rail, sidebar tooltips, row density UI & floating Back-to-Top pill
    (function initDesktopChromeEnhancements() {
        const sidebar = document.getElementById('main-sidebar');
        if (sidebar) {
            sidebar.querySelectorAll('.nav-item').forEach((item) => {
                const label = item.querySelector('.item-text-expanded');
                if (label && label.textContent) {
                    item.setAttribute('title', label.textContent.trim());
                }
            });
            if (window.innerWidth >= 1024 && localStorage.getItem('bb_sidebar_collapsed') === '1') {
                sidebar.classList.remove('expanded');
            }
        }
        if (typeof setRowDensity === 'function') {
            setRowDensity(localStorage.getItem('bb_row_density') === 'compact' ? 'compact' : 'comfortable');
        }

        const topBtn = document.createElement('button');
        topBtn.id = 'bb-back-to-top';
        topBtn.type = 'button';
        topBtn.innerHTML = '<span>↑</span><span>Top</span>';
        topBtn.title = 'Scroll back to top';
        document.body.appendChild(topBtn);

        const inputCol = document.getElementById('input-container');
        const mainArea = document.getElementById('main-content-area');
        const updateTopBtn = () => {
            const s1 = inputCol ? inputCol.scrollTop : 0;
            const s2 = mainArea ? mainArea.scrollTop : 0;
            topBtn.classList.toggle('visible', Math.max(s1, s2) > 320);
        };
        if (inputCol) inputCol.addEventListener('scroll', updateTopBtn, { passive: true });
        if (mainArea) mainArea.addEventListener('scroll', updateTopBtn, { passive: true });
        topBtn.addEventListener('click', () => {
            if (inputCol && inputCol.scrollTop > 0) inputCol.scrollTo({ top: 0, behavior: 'smooth' });
            if (mainArea && mainArea.scrollTop > 0) mainArea.scrollTo({ top: 0, behavior: 'smooth' });
        });
    })();

    // Open all external target="_blank" links in the user's system browser
    document.addEventListener('click', (e) => {
        const a = e.target && e.target.closest ? e.target.closest('a[target="_blank"][href]') : null;
        if (!a) return;
        const href = a.getAttribute('href') || '';
        if ((href.startsWith('https://') || href.startsWith('http://')) && window.__TAURI__ && window.__TAURI__.core) {
            e.preventDefault();
            window.__TAURI__.core.invoke('open_external_url', { url: href }).catch((err) => {
                showToast('Could not open link: ' + err, 'error');
            });
        }
    });

    // Populate version label, Photo Drop folder path & run silent startup update check
    setTimeout(async () => {
        if (!(window.__TAURI__ && window.__TAURI__.core)) return;
        try {
            const pdInfo = await window.__TAURI__.core.invoke('phone_drop_status');
            const settingsDirEl = document.getElementById('settings-pd-dir');
            if (settingsDirEl && pdInfo && pdInfo.save_dir) {
                settingsDirEl.textContent = pdInfo.save_dir;
                settingsDirEl.title = pdInfo.save_dir;
            }
        } catch (_) {}
        try {
            const info = await window.__TAURI__.core.invoke('get_app_version');
            const verEl = document.getElementById('bb-app-version-label');
            if (verEl && info && info.version) verEl.textContent = `v${info.version}`;
            window.checkAppUpdates(false);
        } catch (_) {}
    }, 1500);
})();
