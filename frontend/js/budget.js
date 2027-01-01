// --- CONFIG PROFILES CLIENT LOGIC ---

async function checkDriveStatus() {
    try {
        const res = await apiFetch('/api/drive/status');
        const data = await res.json();

        const unauthView = document.getElementById('drive-unauth-view');
        const authView = document.getElementById('drive-auth-view');

        if (data.authenticated) {
            unauthView.classList.add('hidden');
            authView.classList.remove('hidden');
        } else {
            unauthView.classList.remove('hidden');
            authView.classList.add('hidden');
        }

        if (window.location.search.includes('drive_auth=success')) {
            window.history.replaceState({}, document.title, window.location.pathname);
            setSyncStatus("Google Drive Connected!", false);
        }
    } catch (e) {
        console.error("Failed to check drive status", e);
    }
}

// --- DYNAMIC TAX YEAR MANAGEMENT ---
function getAvailableTaxYears() {
    const currentCalYear = new Date().getFullYear();
    const yearsSet = new Set([
        (currentCalYear - 1).toString(),
        currentCalYear.toString(),
        (currentCalYear + 1).toString()
    ]);

    iraLumpSumsData.forEach(item => {
        if (item.taxYear) yearsSet.add(item.taxYear.toString());
    });

    if (ACTIVE_TAX_YEAR) {
        yearsSet.add(ACTIVE_TAX_YEAR.toString());
    }

    return Array.from(yearsSet).sort((a, b) => parseInt(b) - parseInt(a));
}

function populateActiveTaxYearDropdown() {
    const select = document.getElementById('active-tax-year');
    if (!select) return;

    const availableYears = getAvailableTaxYears();
    const prevSelected = select.value || ACTIVE_TAX_YEAR || new Date().getFullYear().toString();

    select.innerHTML = '';
    availableYears.forEach(year => {
        const opt = document.createElement('option');
        opt.value = year;
        opt.textContent = year;
        if (year === prevSelected) opt.selected = true;
        select.appendChild(opt);
    });

    ACTIVE_TAX_YEAR = select.value;
}

function changeTaxYear() {
    ACTIVE_TAX_YEAR = document.getElementById('active-tax-year').value;

    const currentLimits = limitsData[ACTIVE_TAX_YEAR] || { '401k': 24500, 'ira': 7500 };
    document.getElementById('limit-401k').value = currentLimits['401k'];
    document.getElementById('limit-ira').value = currentLimits.ira;

    renderIraLumpSums();
    calculateAndUpdateUI();
}

// --- IDLE AUTO-LOCK STATE ---
let autoLockMinutes = 0;
let idleTimeout = null;

function resetIdleTimer() {
    if (idleTimeout) clearTimeout(idleTimeout);

    // Don't auto-lock if we are already logged out/on auth screen
    const authOverlay = document.getElementById('auth-overlay');
    const isAuthVisible = authOverlay && !authOverlay.classList.contains('hidden');

    if (autoLockMinutes > 0 && !isAuthVisible) {
        idleTimeout = setTimeout(() => {
            // Prevent locking if the app is actively doing a background upload/sync task
            if (!isBackgroundProcessActive && !isUiGloballyLocked) {
                console.log("Inactivity limit reached. Auto-locking...");
                logoutApp();
            } else {
                resetIdleTimer(); // Restart the timer if currently busy
            }
        }, autoLockMinutes * 60 * 1000);
    }
}

function setAutoLockTimer(minutes) {
    autoLockMinutes = parseInt(minutes, 10) || 0;
    resetIdleTimer();
    if (typeof isInitializing !== 'undefined' && !isInitializing && typeof safeToSync !== 'undefined' && safeToSync) {
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

// Attach activity listeners to reset the timer globally
['mousemove', 'mousedown', 'keypress', 'touchmove', 'scroll', 'click'].forEach(evt => {
    document.addEventListener(evt, resetIdleTimer, { passive: true });
});

// --- UI Interactions ---

document.addEventListener('click', (event) => {
    const dataMenu = document.getElementById('data-dropdown');
    const dataBtn = document.getElementById('data-menu-btn');
    if (dataMenu && !dataMenu.classList.contains('hidden') && !dataMenu.contains(event.target) && !dataBtn.contains(event.target)) {
        dataMenu.classList.add('hidden');
    }

    const viewMenu = document.getElementById('view-dropdown');
    const viewBtn = document.getElementById('view-menu-btn');
    if (viewMenu && !viewMenu.classList.contains('hidden') && !viewMenu.contains(event.target) && !viewBtn.contains(event.target)) {
        viewMenu.classList.add('hidden');
    }
});

async function initializeApplication() {
    try {
        const res = await apiFetch('/api/config');
        const data = await res.json();

        if(data.status === 'success' && data.data) {
            const d = data.data;

            ACTIVE_TAX_YEAR = d.activeYear || new Date().getFullYear().toString();
            const yrSelect = document.getElementById('active-tax-year');
            if(yrSelect) yrSelect.value = ACTIVE_TAX_YEAR;

            // Properly maps the newly separated Drive folders
            if(document.getElementById('drive-folder-main')) {
                document.getElementById('drive-folder-main').value = d.driveFolders?.mainFolder || d.driveFolders?.json || '';
            }
            checkDriveStatus();

            if (d.uiPreferences) {
                currentThemeMode = d.uiPreferences.theme || "dark";
                if (typeof setThemeMode === 'function') setThemeMode(currentThemeMode);

                if (d.uiPreferences.accent) {
                    if (typeof setAccentColor === 'function') setAccentColor(d.uiPreferences.accent);
                }

                // Route to preferred tab on initialization and map to localStorage for future loads
                const defTab = d.uiPreferences.defaultTab || 'overview';
                const tabSelect = document.getElementById('default-tab-select');
                if (tabSelect) tabSelect.value = defTab;
                localStorage.setItem('budget_default_tab_preference', defTab);

                // Auto-Lock initialization
                autoLockMinutes = d.uiPreferences.autoLockTimer !== undefined ? parseInt(d.uiPreferences.autoLockTimer) : 0;
                const autoLockSelect = document.getElementById('auto-lock-select');
                if (autoLockSelect) autoLockSelect.value = autoLockMinutes;
                resetIdleTimer();

                if (isInitializing) {
                    switchTab(defTab, null);
                }
            } else {
                if (typeof setThemeMode === 'function') setThemeMode("dark");
            }
            // Inside initializeApplication() in budget.js after mapping d.uiPreferences
            load2FAStatus();

            limitsData = {};
            if (d.limits) {
                if (typeof d.limits['401k'] === 'number') {
                    limitsData[ACTIVE_TAX_YEAR] = {
                        '401k': d.limits['401k'] || 24500,
                        'ira': d.limits.ira || 7500
                    };
                } else {
                    limitsData = d.limits;
                }
            }

            const currentLimits = limitsData[ACTIVE_TAX_YEAR] || { '401k': 24500, 'ira': 7500 };
            document.getElementById('limit-401k').value = currentLimits['401k'];
            document.getElementById('limit-ira').value = currentLimits.ira;

            document.getElementById('yearly-salary').value = d.income?.yearlySalary || 0;
            document.getElementById('stipend').value = d.income?.fixedMonthlyStipend || 0;
            document.getElementById('tax-rate').value = d.income?.taxRate || 0;

            document.getElementById('401k-value').value = d.deductions?.['401k']?.value || 0;
            document.getElementById('401k-type').value = d.deductions?.['401k']?.type || 'percentage';
            document.getElementById('401k-tax-type').value = d.deductions?.['401k']?.taxCategory || 'traditional';

            document.getElementById('ira-value').value = d.deductions?.ira?.value || 0;
            document.getElementById('ira-type').value = d.deductions?.ira?.type || 'flat';
            document.getElementById('ira-tax-type').value = d.deductions?.ira?.taxCategory || 'traditional';
            const loadedIraMatch = d.deductions?.ira?.matchRate ?? d.retirementSettings?.iraMatchRate ?? 0;
            if (document.getElementById('ira-match-rate')) document.getElementById('ira-match-rate').value = loadedIraMatch;

            document.getElementById('savings-value').value = d.deductions?.savings?.value || 0;
            document.getElementById('savings-type').value = d.deductions?.savings?.type || 'percentage';

            expenseData = {
                needs: d.expenses?.needs || [],
                wants: d.expenses?.wants || [],
                debts: d.expenses?.debts || [],
                yearly: d.expenses?.yearly || []
            };

            accountsData = d.accounts || [];
            creditCardsData = d.creditCards || [];
            netWorthHistoryData = d.netWorthHistory || [];
            purchasesData = d.purchases || [];
            savingsGoalsData = Array.isArray(d.savingsGoals) ? d.savingsGoals : [];

            const iraConfig = d.deductions?.ira || {};
            iraLumpSumsData = iraConfig.lumpsums || [];
            monthlyDeductionsData = Array.isArray(d.deductions?.monthlyDeductions) ? d.deductions.monthlyDeductions : [];

            if (d.retirementSettings) {
                const rs = d.retirementSettings;
                if(document.getElementById('ret-current-age')) document.getElementById('ret-current-age').value = rs.currentAge ?? 30;
                if(document.getElementById('ret-target-age')) document.getElementById('ret-target-age').value = rs.retirementAge ?? 65;
                if(document.getElementById('ret-return-rate-401k')) document.getElementById('ret-return-rate-401k').value = rs.annualReturnRate401k ?? 7.0;
                if(document.getElementById('ret-return-rate-ira')) document.getElementById('ret-return-rate-ira').value = rs.annualReturnRateIra ?? 7.0;
                if(document.getElementById('ret-start-401k')) document.getElementById('ret-start-401k').value = rs.current401kBalance ?? 0;
                if(document.getElementById('ret-employer-match-limit')) document.getElementById('ret-employer-match-limit').value = rs.employerMatchLimit ?? 3.0;
                if(document.getElementById('ret-employer-match-rate')) document.getElementById('ret-employer-match-rate').value = rs.employerMatchRate ?? 100;
                if(document.getElementById('401k-match-limit')) document.getElementById('401k-match-limit').value = rs.employerMatchLimit ?? 3.0;
                if(document.getElementById('401k-match-rate')) document.getElementById('401k-match-rate').value = rs.employerMatchRate ?? 100;
                if(document.getElementById('ret-ira-match-rate')) document.getElementById('ret-ira-match-rate').value = rs.iraMatchRate ?? d.deductions?.ira?.matchRate ?? 0;
                if(document.getElementById('ret-start-ira')) document.getElementById('ret-start-ira').value = rs.currentIraBalance ?? 0;
                if(document.getElementById('ret-enable-growth')) document.getElementById('ret-enable-growth').checked = rs.enableSalaryGrowth ?? false;
                if(document.getElementById('ret-salary-growth')) document.getElementById('ret-salary-growth').value = rs.salaryGrowthRate ?? 2.0;
                if(document.getElementById('ret-current-salary')) document.getElementById('ret-current-salary').value = rs.currentSalary || '';
                if(document.getElementById('ret-401k-contrib')) document.getElementById('ret-401k-contrib').value = rs.contrib401k ?? 0;
                if(document.getElementById('ret-401k-type')) document.getElementById('ret-401k-type').value = rs.contrib401kType ?? 'percentage';
                if(document.getElementById('ret-401k-freq')) {
                    document.getElementById('ret-401k-freq').value = rs.contrib401kFreq ?? 'monthly';
                    updateRetFreq('401k');
                }
                if(document.getElementById('ret-ira-contrib')) document.getElementById('ret-ira-contrib').value = rs.contribIra ?? 0;
                if(document.getElementById('ret-ira-type')) document.getElementById('ret-ira-type').value = rs.contribIraType ?? 'flat';
                if(document.getElementById('ret-ira-freq')) {
                    document.getElementById('ret-ira-freq').value = rs.contribIraFreq ?? 'yearly';
                    updateRetFreq('ira');
                }
            }

            let rawAssets = d.physicalAssets || d.physical_assets || [];
            if (!Array.isArray(rawAssets)) rawAssets = [];

            const processItem = (i) => {
                let parsedQty = parseInt(i.quantity);
                if (isNaN(parsedQty) || parsedQty < 1) parsedQty = 1;

                let parsedVal = parseFloat(i.value) || 0;
                let parsedMarket = parseFloat(i.marketPrice) || 0;

                if (parsedMarket === 0 && parsedVal > 0) {
                    parsedMarket = parsedVal / parsedQty;
                }

                return {
                    ...i,
                    components: Array.isArray(i.components) ? i.components : [],
                    accessories: Array.isArray(i.accessories) ? i.accessories : [],
                    driveImageUrls: Array.isArray(i.driveImageUrls) ? i.driveImageUrls : [],
                    basePrice: i.basePrice !== undefined ? parseFloat(i.basePrice) : 0,
                    quantity: parsedQty,
                    marketPrice: parsedMarket,
                    value: parsedVal
                };
            };

            if (rawAssets.length > 0 && rawAssets[0].value !== undefined && rawAssets[0].items === undefined) {
                physicalAssetsData = [{ id: 'cat_' + Date.now().toString(), name: 'General Assets', collapsed: false, subcategories: [], items: rawAssets.map(processItem) }];
            } else {
                physicalAssetsData = rawAssets.map(c => ({
                    ...c,
                    subcategories: (Array.isArray(c.subcategories) ? c.subcategories : []).map(s => ({
                        ...s,
                        items: (Array.isArray(s.items) ? s.items : []).map(processItem)
                    })),
                    items: (Array.isArray(c.items) ? c.items : []).map(processItem)
                }));
            }

            safeToSync = true;
        } else if (data.status === 'not_found') {
            safeToSync = true;
        } else {
            safeToSync = false;
        }
    } catch (error) {
        console.log("No config found, using empty defaults.");
        safeToSync = false;
    }

    populateActiveTaxYearDropdown();

    renderLists();
    renderPurchases();
    renderAccounts();
    renderCreditCards();
    renderPhysicalAssets();
    if (typeof renderSavingsGoals === 'function') renderSavingsGoals();
    if (typeof renderDebtPayoffPlanner === 'function') renderDebtPayoffPlanner();
    if (typeof renderUpcomingRenewals === 'function') renderUpcomingRenewals();
    if (typeof syncSandboxDefaults === 'function') syncSandboxDefaults();

    toggleIraTypeView();
    renderIraLumpSums();
    renderMonthlyDeductions();

    isInitializing = false;
    calculateAndUpdateUI();

    if (!safeToSync) setSyncStatus("Parse Error - Auto-sync disabled", true);
    else setSyncStatus("Ready");

    checkUploadStatus();
    startGlobalMonitor();
}

// --- MONTHLY PAYROLL DEDUCTIONS DOM MANIPULATION ---
function renderMonthlyDeductions() {
    const container = document.getElementById('monthly-deductions-list');
    if (!container) return;
    const savedScroll = captureScrollState();
    container.innerHTML = '';

    const total = monthlyDeductionsData.reduce((s, d) => s + (Math.max(0, parseFloat(d.amount) || 0)), 0);
    const badge = document.getElementById('monthly-deductions-total-badge');
    if (badge) {
        badge.textContent = `-$${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/mo`;
    }

    if (monthlyDeductionsData.length === 0) {
        container.innerHTML = `<div class="text-[11px] text-gray-500 italic py-2 px-3 rounded border border-dashed border-gray-700/50 col-span-full">No monthly deductions yet — click <span class="text-gray-300 not-italic font-semibold">+ Deduction</span> to add health insurance, dental, vision, HSA, etc.</div>`;
        restoreScrollState(savedScroll);
        return;
    }

    monthlyDeductionsData.forEach(item => {
        const isPretax = (item.taxTreatment || 'pretax') === 'pretax';
        const row = document.createElement('div');
        row.className = 'flex items-center gap-2 bg-gray-900/40 px-2.5 py-2 rounded-lg border border-gray-700/50 group min-w-0';
        row.innerHTML = `
            <button type="button" onclick="deleteMonthlyDeduction('${item.id}')" class="delete-action-btn text-gray-600 hover:text-red-400 opacity-75 lg:opacity-0 group-hover:opacity-100 transition px-0.5 flex-shrink-0" title="Remove deduction">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
            </button>
            <input type="text" id="ded-name-${item.id}" value="${escapeHtml(item.name || '')}"
                oninput="updateMonthlyDeduction('${item.id}', 'name', this.value)"
                class="flex-1 min-w-0 bg-transparent font-medium text-sm text-white border-b border-transparent hover:border-gray-600 focus:border-brand-500 outline-none py-0.5 px-1 truncate placeholder-gray-600" placeholder="e.g. Health Insurance">
            <div class="relative w-24 flex-shrink-0">
                <span class="absolute left-2 top-1.5 text-gray-500 text-xs">$</span>
                <input type="number" step="0.01" min="0" value="${item.amount ?? 0}"
                    oninput="updateMonthlyDeduction('${item.id}', 'amount', this.value)"
                    class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-5 pr-1.5 text-sm font-mono text-amber-300 focus:border-brand-500 outline-none" placeholder="0.00" title="Monthly deduction amount">
            </div>
            <select onchange="updateMonthlyDeduction('${item.id}', 'taxTreatment', this.value)"
                class="bg-gray-800 border border-gray-700 rounded py-1 px-2 text-xs font-medium text-gray-200 outline-none cursor-pointer flex-shrink-0"
                title="Pre-Tax reduces taxable income; Post-Tax is deducted after taxes">
                <option value="pretax" ${isPretax ? 'selected' : ''}>Pre-Tax</option>
                <option value="posttax" ${!isPretax ? 'selected' : ''}>Post-Tax</option>
            </select>
        `;
        container.appendChild(row);
    });

    toggleBackgroundLocks(isBackgroundProcessActive);
    restoreScrollState(savedScroll);
}

function addMonthlyDeduction() {
    window.openSection('content-income-contrib', 'icon-income-contrib');
    const newId = 'ded_' + Date.now().toString();
    monthlyDeductionsData.push({ id: newId, name: '', amount: 0, taxTreatment: 'pretax' });
    renderMonthlyDeductions();
    calculateAndUpdateUI();
    requestAnimationFrame(() => {
        const el = document.getElementById(`ded-name-${newId}`);
        if (el) { el.focus(); el.select(); }
    });
}

function updateMonthlyDeduction(id, field, val) {
    const item = monthlyDeductionsData.find(d => d.id === id);
    if (!item) return;
    if (field === 'amount') {
        item.amount = Math.max(0, parseFloat(val) || 0);
        const total = monthlyDeductionsData.reduce((s, d) => s + (Math.max(0, parseFloat(d.amount) || 0)), 0);
        const badge = document.getElementById('monthly-deductions-total-badge');
        if (badge) badge.textContent = `-$${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/mo`;
        calculateAndUpdateUI();
    } else if (field === 'taxTreatment') {
        item.taxTreatment = val;
        calculateAndUpdateUI();
    } else {
        item[field] = val;
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

function deleteMonthlyDeduction(id) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    const idx = monthlyDeductionsData.findIndex(d => d.id === id);
    if (idx === -1) return;
    const removed = monthlyDeductionsData.splice(idx, 1)[0];
    renderMonthlyDeductions();
    calculateAndUpdateUI();
    if (typeof showUndoToast === 'function') {
        showUndoToast(`Removed deduction "${removed.name || 'Deduction'}"`, () => {
            monthlyDeductionsData.splice(Math.min(idx, monthlyDeductionsData.length), 0, removed);
            renderMonthlyDeductions();
            calculateAndUpdateUI();
        });
    }
}

// --- IRA LUMP SUM DOM MANIPULATION ---
function toggleIraTypeView() {
    const type = document.getElementById('ira-type').value;
    const panel = document.getElementById('ira-lumpsum-panel');
    const valInput = document.getElementById('ira-value');

    if (type === 'lumpsum') {
        if(panel) panel.classList.remove('hidden');
        if(valInput) {
            valInput.disabled = true;
            valInput.classList.add('opacity-50');
        }
    } else {
        if(panel) panel.classList.add('hidden');
        if(valInput) {
            valInput.disabled = false;
            valInput.classList.remove('opacity-50');
        }
    }
    if (!isInitializing) calculateAndUpdateUI();
}

function renderIraLumpSums() {
    const list = document.getElementById('ira-lumpsum-list');
    if (!list) return;
    list.innerHTML = '';

    const limit = parseFloat(document.getElementById('limit-ira').value) || 7500;
    const availableYears = getAvailableTaxYears();

    const totalLoggedForYear = iraLumpSumsData
        .filter(item => (item.taxYear || ACTIVE_TAX_YEAR) === ACTIVE_TAX_YEAR)
        .reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);

    const capEl = document.getElementById('ira-lumpsum-cap');
    if (capEl) {
        capEl.textContent = `($${totalLoggedForYear.toLocaleString('en-US', {minimumFractionDigits: 2})} / $${limit.toLocaleString('en-US')} FOR ${ACTIVE_TAX_YEAR})`;
        capEl.className = totalLoggedForYear > limit ? "text-[10px] text-red-400 font-mono font-bold" : "text-[10px] text-gray-400 font-mono";
    }

    iraLumpSumsData.forEach(lump => {
        const row = document.createElement('div');
        row.className = 'flex items-center space-x-1 bg-gray-900/40 p-1.5 rounded border border-gray-700/50 group';

        const yearOptionsHtml = availableYears.map(y =>
            `<option value="${y}" ${(lump.taxYear || ACTIVE_TAX_YEAR) === y ? 'selected' : ''}>${y}</option>`
        ).join('');

        row.innerHTML = `
            <select onchange="updateIraLumpSum('${lump.id}', 'taxYear', this.value)" class="bg-gray-800 border border-gray-600 rounded px-1 py-0.5 text-xs text-indigo-300 focus:border-brand-500 outline-none w-16 cursor-pointer" title="Tax Year">
                ${yearOptionsHtml}
            </select>
            <div class="relative flex items-center w-32 flex-shrink-0">
                <input type="text" value="${escapeHtml(lump.date || '')}" placeholder="YYYY-MM-DD"
                    onchange="commitHybridDate(this, (v) => updateIraLumpSum('${lump.id}', 'date', v))"
                    class="w-full bg-gray-800 border border-gray-600 rounded py-0.5 pl-1.5 pr-6 text-xs text-gray-300 font-mono focus:border-brand-500 outline-none" title="Type date (YYYY-MM-DD or MM/DD/YYYY) or click calendar">
                <input type="date" value="${escapeHtml(lump.date || '')}" tabindex="-1"
                    onchange="syncHybridDateFromPicker(this, (v) => updateIraLumpSum('${lump.id}', 'date', v))"
                    class="sr-only pointer-events-none">
                <button type="button" onclick="openHybridDatePicker(this)" class="absolute right-1 text-gray-400 hover:text-brand-300 p-0.5" title="Open date picker">
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>
                </button>
            </div>
            <div class="relative w-24 flex-shrink-0">
                <span class="absolute left-1.5 top-0.5 text-gray-500 text-xs">$</span>
                <input type="number" value="${lump.amount}" oninput="updateIraLumpSum('${lump.id}', 'amount', this.value)" class="w-full bg-gray-800 border border-transparent focus:border-brand-500 rounded py-0.5 pl-4 pr-1 text-xs text-indigo-300 outline-none font-mono" placeholder="0">
            </div>
            <input type="text" value="${escapeHtml(lump.note || '')}" oninput="updateIraLumpSum('${lump.id}', 'note', this.value)" class="w-full bg-transparent border-none rounded px-1 text-xs text-gray-400 outline-none placeholder-gray-600" placeholder="Note (Optional)">
            <button type="button" onclick="deleteIraLumpSum('${lump.id}')" class="delete-action-btn text-gray-600 hover:text-red-400 opacity-75 lg:opacity-0 group-hover:opacity-100 transition px-1 flex-shrink-0" title="Delete">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
            </button>
        `;
        list.appendChild(row);
    });
    toggleBackgroundLocks(isBackgroundProcessActive);
}

function addIraLumpSum() {
    iraLumpSumsData.unshift({
        id: 'lump_' + Date.now().toString(),
        date: getTodayStr(),
        amount: 0,
        note: "",
        taxYear: ACTIVE_TAX_YEAR
    });
    renderIraLumpSums();
    calculateAndUpdateUI();
}

function updateIraLumpSum(id, field, value) {
    const item = iraLumpSumsData.find(x => x.id === id);
    if (item) {
        item[field] = field === 'amount' ? (parseFloat(value) || 0) : value;
        calculateAndUpdateUI();
    }
}

function deleteIraLumpSum(id) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    showConfirmModal("Delete Deposit", "Are you sure you want to remove this IRA deposit?", () => {
        iraLumpSumsData = iraLumpSumsData.filter(x => x.id !== id);
        renderIraLumpSums();
        calculateAndUpdateUI();
    });
}

function renderPurchaseTotals() {
    const grid = document.getElementById('purchase-monthly-grid');
    const yearSelect = document.getElementById('purchase-year-select');
    const titleSpan = document.getElementById('purchase-totals-title');
    const catContainer = document.getElementById('purchase-category-totals');
    const monthSelect = document.getElementById('purchase-cat-month-select'); // New selector

    if (!grid || !yearSelect || !titleSpan) return;

    let years = new Set();
    const currentYear = new Date().getFullYear().toString();
    years.add(currentYear);

    purchasesData.forEach(p => {
        if (p.orderDate) {
            const parts = p.orderDate.split('-');
            if (parts[0] && parts[0].length === 4) {
                years.add(parts[0]);
            }
        }
    });

    let sortedYears = Array.from(years).sort((a, b) => b - a);
    let selectedYear = yearSelect.value || currentYear;
    if (!sortedYears.includes(selectedYear)) selectedYear = sortedYears[0];

    const currentOptions = Array.from(yearSelect.options).map(o => o.value).join(',');
    if (currentOptions !== sortedYears.join(',')) {
        yearSelect.innerHTML = '';
        sortedYears.forEach(y => {
            const opt = document.createElement('option');
            opt.value = y;
            opt.textContent = y;
            yearSelect.appendChild(opt);
        });
        yearSelect.value = selectedYear;
    } else {
        selectedYear = yearSelect.value;
    }

    let monthlyTotals = new Array(12).fill(0);
    let yearlyTotal = 0;

    // Category Tracking & Selected Time Period
    let catTotals = { need: 0, want: 0, debt: 0, other: 0 };
    const selectedMonth = monthSelect ? monthSelect.value : 'all';

    purchasesData.forEach(p => {
        if (p.orderDate && p.orderDate.startsWith(selectedYear)) {
            const price = parseFloat(p.purchasePrice) || 0;
            const parts = p.orderDate.split('-');

            if (parts.length >= 2) {
                const monthStr = parts[1]; // "01", "02", etc.
                const monthIdx = parseInt(monthStr, 10) - 1;

                // Aggregate monthly/yearly totals for the top grid
                if (monthIdx >= 0 && monthIdx <= 11) {
                    monthlyTotals[monthIdx] += price;
                    yearlyTotal += price;
                }

                // Aggregate category totals based on the selected month filter
                if (selectedMonth === 'all' || selectedMonth === monthStr) {
                    const cat = p.category || 'other';
                    if (catTotals[cat] !== undefined) {
                        catTotals[cat] += price;
                    } else {
                        catTotals.other += price;
                    }
                }
            }
        }
    });

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let gridHtml = '';

    monthNames.forEach((name, idx) => {
        const total = monthlyTotals[idx];
        const hasAmount = total > 0;
        const mm = String(idx + 1).padStart(2, '0');
        const isSelected = selectedMonth === mm;
        const fmtTotal = total.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});

        gridHtml += `
            <button type="button" onclick="selectPurchaseMonth('${mm}')" class="flex flex-col bg-gray-800 rounded p-1.5 border ${isSelected ? 'border-brand-400 ring-1 ring-brand-400/50 bg-brand-500/10' : hasAmount ? 'border-teal-500/50 hover:border-brand-400/60' : 'border-gray-700/50 hover:border-gray-600'} items-center justify-center transition cursor-pointer" title="${isSelected ? 'Click to show all months' : `Filter purchases to ${name} ${selectedYear}`}">
                <span class="text-[10px] uppercase font-bold ${isSelected ? 'text-brand-300' : hasAmount ? 'text-teal-400' : 'text-gray-500'}">${name}</span>
                <span class="text-[11px] font-mono ${hasAmount || isSelected ? 'text-gray-200' : 'text-gray-600'}">$${fmtTotal}</span>
            </button>
        `;
    });

    grid.innerHTML = gridHtml;
    titleSpan.innerHTML = `Monthly Spending <span class="text-gray-500 font-normal normal-case ml-2 tracking-normal">| Total: <span class="font-mono text-teal-400 font-bold">$${yearlyTotal.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span></span>`;

    const purBadge = document.getElementById('inline-purchases-total');
    if (purBadge) {
        purBadge.textContent = `$${yearlyTotal.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}/yr`;
    }

    // Render the Filtered Category Breakdown Ribbon
    if (catContainer) {
        catContainer.innerHTML = `
            <div class="bg-gray-800/80 p-2 rounded border border-green-500/30 flex flex-col items-center justify-center">
                <span class="text-[9px] text-gray-400 uppercase tracking-wider font-bold mb-0.5">Needs</span>
                <span class="text-xs font-mono text-green-400 font-bold">$${catTotals.need.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
            </div>
            <div class="bg-gray-800/80 p-2 rounded border border-yellow-500/30 flex flex-col items-center justify-center">
                <span class="text-[9px] text-gray-400 uppercase tracking-wider font-bold mb-0.5">Wants</span>
                <span class="text-xs font-mono text-yellow-400 font-bold">$${catTotals.want.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
            </div>
            <div class="bg-gray-800/80 p-2 rounded border border-red-500/30 flex flex-col items-center justify-center">
                <span class="text-[9px] text-gray-400 uppercase tracking-wider font-bold mb-0.5">Debts</span>
                <span class="text-xs font-mono text-red-400 font-bold">$${catTotals.debt.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
            </div>
            <div class="bg-gray-800/80 p-2 rounded border border-gray-600/50 flex flex-col items-center justify-center">
                <span class="text-[9px] text-gray-400 uppercase tracking-wider font-bold mb-0.5">Other</span>
                <span class="text-xs font-mono text-gray-300 font-bold">$${catTotals.other.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
            </div>
        `;
    }
    if (typeof renderPurchaseTrendChart === 'function') {
        renderPurchaseTrendChart(selectedYear);
    }
    if (typeof renderPurchaseAnalytics === 'function') {
        renderPurchaseAnalytics(selectedYear, selectedMonth);
    }
}

function selectPurchaseMonth(mm) {
    const monthSelect = document.getElementById('purchase-cat-month-select');
    if (!monthSelect) return;
    monthSelect.value = (monthSelect.value === mm) ? 'all' : mm;
    renderPurchaseTotals();
    renderPurchases();
    if (typeof renderPurchasesGallery === 'function' && !document.getElementById('bb-purchases-gallery')?.classList.contains('hidden')) {
        renderPurchasesGallery();
    }
}

function captureScrollState() {
    const ids = ['input-container', 'main-content-area', 'overview-content-wrapper'];
    const list = [];
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el && el.scrollTop > 0) list.push({ el, top: el.scrollTop });
    });
    return { list, winY: window.scrollY || 0 };
}

function restoreScrollState(saved) {
    if (!saved) return;
    const apply = () => {
        saved.list.forEach(item => {
            if (item.el) item.el.scrollTop = item.top;
        });
        if (saved.winY > 0) window.scrollTo(0, saved.winY);
    };
    apply();
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(apply);
    }
}

function isPdfAttachmentUrl(url) {
    return /\.pdf(?:\?|$)/i.test(String(url || ''));
}

window.openItemAttachment = async function (url) {
    try {
        if (window.__TAURI__ && window.__TAURI__.core) {
            await window.__TAURI__.core.invoke('open_item_attachment', { imageUrl: url });
        }
    } catch (err) {
        if (typeof showToast === 'function') showToast('Could not open attachment: ' + err, 'error');
    }
};

function renderAttachmentThumb(url, deleteOnClick, borderHoverClass) {
    if (isPdfAttachmentUrl(url)) {
        const fname = decodeURIComponent(String(url).split('/').pop().split('?')[0] || 'document.pdf');
        const shortName = fname.length > 16 ? fname.slice(0, 13) + '…' : fname;
        return `
            <div class="relative group/img inline-flex flex-col items-center justify-center h-24 w-24 rounded shadow-sm border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 cursor-pointer transition p-1.5 text-center" onclick="openItemAttachment('${url}')" title="Open PDF: ${escapeHtml(fname)}">
                <svg class="w-7 h-7 text-rose-400 mb-1 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z"></path></svg>
                <span class="text-[9px] font-bold uppercase tracking-wider text-rose-300 leading-none">PDF</span>
                <span class="text-[9px] font-mono text-gray-300 truncate w-full mt-0.5">${escapeHtml(shortName)}</span>
                <button type="button" onclick="event.stopPropagation(); ${deleteOnClick}" class="delete-action-btn absolute top-1 right-1 bg-red-600 hover:bg-red-700 text-white rounded-full p-1 shadow opacity-0 group-hover/img:opacity-100 transition" title="Remove PDF">
                    <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>
            </div>
        `;
    }
    return `
        <div class="relative group/img inline-block">
            <img data-src="${url}" loading="lazy" decoding="async" onclick="openImageViewer('${url}', { fromEl: this })" class="h-24 w-24 object-cover rounded shadow-sm border border-gray-700/50 cursor-pointer ${borderHoverClass} transition bg-gray-950" title="Click to preview">
            <button onclick="${deleteOnClick}" class="delete-action-btn absolute top-1 right-1 bg-red-600 hover:bg-red-700 text-white rounded-full p-1 shadow opacity-0 group-hover/img:opacity-100 transition" title="Remove Image">
                <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
            </button>
        </div>
    `;
}

function renderPurchases() {
    const container = document.getElementById('purchases-list');
    if(!container) return;
    const savedScroll = captureScrollState();
    container.innerHTML = '';

    const sortMode = document.getElementById('purchase-sort-select') ? document.getElementById('purchase-sort-select').value : 'default';
    const photoFilter = document.getElementById('purchase-photo-filter') ? document.getElementById('purchase-photo-filter').value : 'all';
    const selectedYear = document.getElementById('purchase-year-select')?.value || '';
    const selectedMonth = document.getElementById('purchase-cat-month-select')?.value || 'all';
    const monthFilterPrefix = (selectedMonth !== 'all' && selectedYear) ? `${selectedYear}-${selectedMonth}` : '';

    let filtered = purchasesData.filter(p => {
        if (monthFilterPrefix && !String(p.orderDate || '').startsWith(monthFilterPrefix)) {
            return false;
        }
        if (purchaseSearchQuery) {
            const tagStr = (Array.isArray(p.tags) ? p.tags : []).join(' ').toLowerCase();
            if (
                !String(p.name || '').toLowerCase().includes(purchaseSearchQuery) &&
                !String(p.orderNumber || '').toLowerCase().includes(purchaseSearchQuery) &&
                !tagStr.includes(purchaseSearchQuery)
            ) {
                return false;
            }
        }
        const imgCount = p.imageUrls ? p.imageUrls.length : 0;
        if (photoFilter === 'with' && imgCount === 0) return false;
        if (photoFilter === 'without' && imgCount > 0) return false;
        return true;
    });

    if (monthFilterPrefix) {
        const mNames = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const mLabel = mNames[parseInt(selectedMonth, 10) - 1] || selectedMonth;
        const banner = document.createElement('div');
        banner.className = 'flex items-center justify-between gap-2 px-3 py-1.5 rounded bg-brand-500/10 border border-brand-500/30 text-[11px] text-brand-300';
        banner.innerHTML = `
            <span>Showing <strong>${mLabel} ${selectedYear}</strong> (${filtered.length} purchase${filtered.length === 1 ? '' : 's'})</span>
            <button type="button" onclick="selectPurchaseMonth('${selectedMonth}')" class="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-brand-600/30 hover:bg-brand-600 text-white transition">Show All</button>
        `;
        container.appendChild(banner);
    }

    if (sortMode !== 'default') {
        const parseDateTs = (raw) => {
            const s = String(raw || '').trim();
            if (!s) return null;
            const iso = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
            if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
            const mdy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
            if (mdy) {
                let yr = Number(mdy[3]);
                if (yr < 100) yr += (yr >= 70 ? 1900 : 2000);
                return Date.UTC(yr, Number(mdy[1]) - 1, Number(mdy[2]));
            }
            const t = Date.parse(s);
            return isNaN(t) ? null : t;
        };
        filtered = [...filtered].sort((a, b) => {
            if (sortMode === 'newest' || sortMode === 'oldest') {
                const ta = parseDateTs(a.orderDate);
                const tb = parseDateTs(b.orderDate);
                if (ta === null && tb === null) return 0;
                if (ta === null) return 1;
                if (tb === null) return -1;
                return sortMode === 'newest' ? (tb - ta) : (ta - tb);
            }
            if (sortMode === 'price-desc') return (parseFloat(b.purchasePrice) || 0) - (parseFloat(a.purchasePrice) || 0);
            if (sortMode === 'price-asc') return (parseFloat(a.purchasePrice) || 0) - (parseFloat(b.purchasePrice) || 0);
            if (sortMode === 'name-asc') return String(a.name || '').localeCompare(String(b.name || ''));
            return 0;
        });
    }

    filtered.forEach(p => {
        const imgCount = p.imageUrls ? p.imageUrls.length : 0;
        const pdfCount = p.imageUrls ? p.imageUrls.filter(isPdfAttachmentUrl).length : 0;
        const viewBtnText = imgCount > 0 ? (pdfCount > 0 ? `Files (${imgCount})` : `Images (${imgCount})`) : 'Files';
        const hasImagesClass = imgCount > 0 ? 'flex' : 'hidden';

        let imagesHtml = '';
        if (imgCount > 0) {
            imagesHtml = p.imageUrls.map(url => renderAttachmentThumb(url, `deletePurchaseImage('${p.id}', '${url}')`, 'hover:border-teal-400')).join('');
        }

        const uploadDisabledStr = isBackgroundProcessActive ? 'disabled' : '';
        const uploadCursorClass = isBackgroundProcessActive ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:text-green-400';

        const row = document.createElement('div');
        row.setAttribute('data-pur-id', p.id);
        row.className = 'bg-gray-900/40 p-2.5 rounded-lg border border-gray-700/50 flex flex-col space-y-2.5 group';
        row.innerHTML = `
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between w-full gap-2">
                <!-- Bulk Select, Delete Button & Fluid Item Name -->
                <div class="flex items-center space-x-1.5 flex-1 min-w-0 w-full">
                    <input type="checkbox" class="bb-bulk-cb accent-amber-500 cursor-pointer flex-shrink-0" ${typeof isBulkSelected === 'function' && isBulkSelected('purchase', p.id) ? 'checked' : ''} onchange="toggleBulkSelect('purchase', '${p.id}', this.checked)" title="Select for bulk action" />
                    <button onclick="deletePurchase('${p.id}')" class="delete-action-btn text-gray-600 hover:text-red-400 opacity-75 lg:opacity-0 group-hover:opacity-100 transition px-1 flex-shrink-0" title="Delete">
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                    </button>
                    <input type="text" value="${escapeHtml(p.name)}"
                        oninput="updatePurchaseData('${p.id}', 'name', this.value)"
                        class="bg-transparent font-medium text-white border-b border-transparent hover:border-gray-600 focus:border-brand-500 outline-none text-sm w-full placeholder-gray-600 truncate" placeholder="Item Name">
                </div>

                <!-- Category, Order Number, Date, Price, and Upload -->
                <div class="flex flex-wrap sm:flex-nowrap items-center gap-2 pl-6 sm:pl-0 flex-shrink-0 w-full sm:w-auto mt-1 sm:mt-0">
                    
                    <!-- Top Row on Mobile (Category & Order #) -->
                    <select onchange="updatePurchaseData('${p.id}', 'category', this.value)" class="bg-gray-800 border border-gray-700 rounded py-1 px-1 sm:px-2 text-xs text-gray-300 focus:border-brand-500 outline-none w-[calc(50%-0.25rem)] sm:w-20 cursor-pointer">
                        <option value="need" ${p.category === 'need' ? 'selected' : ''}>Need</option>
                        <option value="want" ${p.category === 'want' ? 'selected' : ''}>Want</option>
                        <option value="debt" ${p.category === 'debt' ? 'selected' : ''}>Debt</option>
                        <option value="other" ${!['need','want','debt'].includes(p.category) ? 'selected' : ''}>Other</option>
                    </select>

                    <input type="text" value="${escapeHtml(p.orderNumber)}"
                        oninput="updatePurchaseData('${p.id}', 'orderNumber', this.value)"
                        class="bg-gray-800 border border-gray-700 rounded py-1 px-2 text-xs text-gray-300 focus:border-brand-500 outline-none w-[calc(50%-0.25rem)] sm:w-24 placeholder-gray-600 font-mono truncate" placeholder="Order #">

                    <!-- Bottom Row on Mobile (Date, Price, Upload Icon) -->
                    <div class="relative flex items-center flex-1 min-w-[7.5rem] sm:w-32 sm:flex-none">
                        <input type="text" id="pur-date-${p.id}" value="${escapeHtml(p.orderDate)}" placeholder="YYYY-MM-DD"
                            onchange="commitHybridDate(this, (v) => updatePurchaseData('${p.id}', 'orderDate', v))"
                            class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-2 pr-6 text-xs text-gray-300 font-mono focus:border-brand-500 outline-none" title="Type date (YYYY-MM-DD or MM/DD/YYYY) or click calendar">
                        <input type="date" value="${escapeHtml(p.orderDate)}" tabindex="-1"
                            onchange="syncHybridDateFromPicker(this, (v) => updatePurchaseData('${p.id}', 'orderDate', v))"
                            class="sr-only pointer-events-none">
                        <button type="button" onclick="openHybridDatePicker(this)" class="absolute right-1.5 text-gray-400 hover:text-brand-300 p-0.5" title="Open date picker">
                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>
                        </button>
                    </div>

                    <div class="relative flex-1 min-w-[5rem] sm:w-28 sm:flex-none flex-shrink-0">
                        <span class="absolute left-1.5 top-1 text-gray-500 text-xs">$</span>
                        <input type="number" id="pur-price-${p.id}" value="${p.purchasePrice}"
                            oninput="updatePurchaseData('${p.id}', 'purchasePrice', this.value)"
                            class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-4 pr-1 text-xs text-teal-400 font-mono focus:border-brand-500 outline-none" placeholder="0.00">
                    </div>
                    ${typeof workHoursBadgeHtml === 'function' ? workHoursBadgeHtml(p.purchasePrice) : ''}

                    <label class="${uploadCursorClass} asset-upload-label text-gray-500 transition px-1 flex-shrink-0" title="Upload Images or PDF Invoices">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path></svg>
                        <input type="file" multiple class="hidden asset-upload-input" accept="image/*,.pdf,application/pdf" onchange="uploadPurchaseImages('${p.id}', this.files)" ${uploadDisabledStr}>
                    </label>
                    <button type="button" onclick="openSplitPurchaseModal('${p.id}')" class="text-[10px] px-1.5 py-0.5 rounded border border-gray-700/70 text-gray-400 hover:text-amber-300 hover:border-amber-400/60 transition whitespace-nowrap flex-shrink-0" title="Split Receipt Across Categories">Split</button>
                    <button type="button" onclick="duplicatePurchase('${p.id}')" class="text-[10px] px-1.5 py-0.5 rounded border border-gray-700/70 text-gray-400 hover:text-white hover:border-gray-500 transition whitespace-nowrap flex-shrink-0" title="Duplicate Purchase">Dup</button>
                    <button type="button" onclick="openConvertPurchaseModal('${p.id}')" class="text-[10px] px-1.5 py-0.5 rounded border border-gray-700/70 text-gray-400 hover:text-brand-300 hover:border-brand-400/60 transition whitespace-nowrap flex-shrink-0" title="Copy to Physical Assets">→ Asset</button>
                </div>
            </div>

            <div class="flex flex-wrap items-center gap-1.5 w-full px-1 pl-6 mt-1">
                ${imgCount > 0 ? `
                <button onclick="togglePurchaseImage('${p.id}')" class="text-[10px] font-semibold text-teal-400 hover:text-teal-300 transition flex items-center mr-1" title="Toggle Images">
                    <svg class="w-3 h-3 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2,2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>
                    ${viewBtnText}
                </button>` : ''}
                ${renderItemTagsHtml(p.tags, 'purchase', p.id)}
            </div>

            <div id="pur-img-container-${p.id}" class="hidden w-full pt-2 mt-2 border-t border-gray-700/50 flex-wrap gap-2 justify-center bg-gray-900/60 rounded pb-2 px-2">
                ${imagesHtml}
            </div>
        `;
        container.appendChild(row);
    });
    toggleBackgroundLocks(isBackgroundProcessActive);
    restoreScrollState(savedScroll);
}

function addPurchase() {
    window.openSection('content-purchases', 'icon-purchases');
    clearSearch('purchase');
    purchasesData.unshift({ id: 'pur_' + Date.now().toString(), name: 'New Item', category: 'other', orderNumber: '', purchasePrice: 0, orderDate: getTodayStr() });
    renderPurchases();
    calculateAndUpdateUI();
}

function updatePurchaseData(id, field, val) {
    const p = purchasesData.find(x => x.id === id);
    if (p) {
        if (field === 'purchasePrice') p[field] = parseFloat(val) || 0;
        else p[field] = val;
        if (field === 'name' || field === 'orderNumber') {
            if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
        } else {
            calculateAndUpdateUI();
        }
    }
}

function deletePurchase(id) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    const idx = purchasesData.findIndex(x => x.id === id);
    if (idx === -1) return;
    const removed = purchasesData.splice(idx, 1)[0];
    renderPurchases();
    calculateAndUpdateUI();
    if (typeof showUndoToast === 'function') {
        showUndoToast(`Deleted purchase "${removed.name || 'Item'}"`, () => {
            purchasesData.splice(Math.min(idx, purchasesData.length), 0, removed);
            renderPurchases();
            calculateAndUpdateUI();
        });
    }
}

// --- CREDIT CARDS & LOANS DOM MANIPULATION ---
const CREDIT_TAG_COLUMNS = [
    { key: 'credit_card', label: 'Credit Card', tagValue: 'Credit Card', headerColor: 'text-rose-400', badgeClass: 'text-rose-300 bg-rose-400/10 border-rose-400/25', addClass: 'text-rose-400 hover:text-rose-300 bg-rose-400/10 hover:bg-rose-400/20' },
    { key: 'store_card', label: 'Store Card', tagValue: 'Store Card', headerColor: 'text-amber-400', badgeClass: 'text-amber-300 bg-amber-400/10 border-amber-400/25', addClass: 'text-amber-400 hover:text-amber-300 bg-amber-400/10 hover:bg-amber-400/20' },
    { key: 'loans', label: 'Loans', tagValue: 'Loans', headerColor: 'text-purple-400', badgeClass: 'text-purple-300 bg-purple-400/10 border-purple-400/25', addClass: 'text-purple-400 hover:text-purple-300 bg-purple-400/10 hover:bg-purple-400/20' }
];

function normalizeCreditTagKey(rawTag) {
    const t = String(rawTag || '').trim().toLowerCase();
    if (t === 'credit card' || t === 'credit_card' || t === 'credit cards') return 'credit_card';
    if (t === 'store card' || t === 'store_card' || t === 'store cards') return 'store_card';
    if (t === 'loan' || t === 'loans') return 'loans';
    return 'untagged';
}

function updateCreditColumnSubtotals() {
    const totals = { credit_card: 0, store_card: 0, loans: 0, untagged: 0 };
    let totalCardBal = 0;
    let totalCardLim = 0;
    creditCardsData.forEach(cc => {
        const key = normalizeCreditTagKey(cc.tag);
        const bal = Number(cc.balance || 0);
        const lim = Number(cc.creditLimit || 0);
        totals[key] += bal;
        if (lim > 0 && key !== 'loans') {
            totalCardBal += Math.max(0, bal);
            totalCardLim += lim;
        }
        const wrapEl = document.getElementById(`cc-util-wrap-${cc.id}`);
        const barEl = document.getElementById(`cc-util-bar-${cc.id}`);
        const lblEl = document.getElementById(`cc-util-lbl-${cc.id}`);
        if (wrapEl) wrapEl.classList.toggle('hidden', lim <= 0 || key === 'loans');
        if (barEl && lblEl && lim > 0) {
            const pct = Math.max(0, (bal / lim) * 100);
            barEl.style.width = `${Math.min(100, pct).toFixed(1)}%`;
            barEl.className = `h-full rounded-full transition-all duration-200 ${pct < 10 ? 'bg-emerald-400' : (pct <= 30 ? 'bg-amber-400' : 'bg-rose-400')}`;
            lblEl.textContent = `${pct.toFixed(1)}% of $${lim.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
        }
    });
    Object.keys(totals).forEach(key => {
        const el = document.getElementById(`cc-col-total-${key}`);
        if (el) {
            el.textContent = `$${totals[key].toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        }
    });
    const utilBadge = document.getElementById('card-util-creditcards');
    if (utilBadge) {
        if (totalCardLim > 0) {
            const pct = (totalCardBal / totalCardLim) * 100;
            const cls = pct < 10
                ? 'text-emerald-300 bg-emerald-400/10 border-emerald-400/25'
                : (pct <= 30 ? 'text-amber-300 bg-amber-400/10 border-amber-400/25' : 'text-rose-300 bg-rose-400/10 border-rose-400/25');
            utilBadge.className = `text-[11px] font-mono font-semibold px-2 py-0.5 rounded border w-fit ${cls}`;
            utilBadge.textContent = `Util: ${pct.toFixed(1)}%`;
        } else {
            utilBadge.className = 'hidden';
        }
    }
}

let activePointerDrag = null;

function startCardPointerDrag(e, kind, id) {
    if (e.button !== 0) return;
    e.preventDefault();
    const cardAttr = kind === 'account' ? 'data-acc-card-id' : 'data-cc-card-id';
    const colAttr = kind === 'account' ? 'data-account-col-tag' : 'data-credit-col-tag';
    const sourceCard = document.querySelector(`[${cardAttr}="${id}"]`);
    if (!sourceCard) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const rect = sourceCard.getBoundingClientRect();
    let ghost = null;
    let started = false;
    let lastColEl = null;

    const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!started && Math.hypot(dx, dy) < 5) return;
        if (!started) {
            started = true;
            sourceCard.classList.add('opacity-40');
            document.body.style.cursor = 'grabbing';
            document.body.style.userSelect = 'none';
            ghost = sourceCard.cloneNode(true);
            ghost.style.position = 'fixed';
            ghost.style.left = `${rect.left}px`;
            ghost.style.top = `${rect.top}px`;
            ghost.style.width = `${rect.width}px`;
            ghost.style.zIndex = '9999';
            ghost.style.pointerEvents = 'none';
            ghost.style.opacity = '0.9';
            ghost.style.boxShadow = '0 14px 36px rgba(0,0,0,0.45)';
            ghost.style.transform = 'scale(1.02)';
            document.body.appendChild(ghost);
        }
        if (ghost) {
            ghost.style.left = `${rect.left + dx}px`;
            ghost.style.top = `${rect.top + dy}px`;
        }
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        const colEl = hit ? hit.closest(`[${colAttr}]`) : null;
        if (lastColEl && lastColEl !== colEl) lastColEl.classList.remove('bb-drag-over');
        if (colEl) colEl.classList.add('bb-drag-over');
        lastColEl = colEl;
    };

    const onUp = (ev) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (ghost) ghost.remove();
        sourceCard.classList.remove('opacity-40');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        if (lastColEl) lastColEl.classList.remove('bb-drag-over');
        activePointerDrag = null;

        if (!started) return;
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        if (!hit) return;
        const targetCard = hit.closest(`[${cardAttr}]`);
        const targetCol = hit.closest(`[${colAttr}]`);
        const targetId = targetCard ? targetCard.getAttribute(cardAttr) : null;
        const targetTag = targetCol ? targetCol.getAttribute(colAttr) : null;
        if (!targetCol && !targetCard) return;

        if (kind === 'account') {
            draggedAccountId = id;
            handleAccountDropOnColumn(targetTag, targetId);
        } else {
            draggedCreditId = id;
            handleCreditDropOnColumn(targetTag, targetId);
        }
    };

    activePointerDrag = { kind, id };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
}

let draggedCreditId = null;

function handleCreditDropOnColumn(targetTag, targetId) {
    if (!draggedCreditId) return;
    const fromIdx = creditCardsData.findIndex(c => c.id === draggedCreditId);
    if (fromIdx === -1) return;
    const [moved] = creditCardsData.splice(fromIdx, 1);
    if (targetTag) moved.tag = targetTag;
    if (targetId && targetId !== draggedCreditId) {
        const toIdx = creditCardsData.findIndex(c => c.id === targetId);
        if (toIdx >= 0) creditCardsData.splice(toIdx, 0, moved);
        else creditCardsData.unshift(moved);
    } else {
        creditCardsData.unshift(moved);
    }
    draggedCreditId = null;
    renderCreditCards();
    if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
}

function renderCreditCards() {
    const container = document.getElementById('credit-cards-list');
    if(!container) return;
    const savedScroll = captureScrollState();
    container.innerHTML = '';

    const filtered = creditCardsData.filter(c => {
        if (!ccSearchQuery) return true;
        const nameMatch = String(c.name || '').toLowerCase().includes(ccSearchQuery);
        const tagMatch = String(c.tag || '').toLowerCase().includes(ccSearchQuery);
        return nameMatch || tagMatch;
    });

    const grouped = { credit_card: [], store_card: [], loans: [], untagged: [] };
    filtered.forEach(cc => {
        const key = normalizeCreditTagKey(cc.tag);
        grouped[key].push(cc);
    });

    const columnsToRender = [...CREDIT_TAG_COLUMNS];
    if (grouped.untagged.length > 0) {
        columnsToRender.push({
            key: 'untagged',
            label: 'Untagged',
            tagValue: '',
            headerColor: 'text-gray-400',
            badgeClass: 'text-gray-300 bg-gray-700/40 border-gray-600/40',
            addClass: ''
        });
    }

    const fmtBal = (n) => `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    columnsToRender.forEach(col => {
        const items = grouped[col.key] || [];
        const colTotal = items.reduce((sum, cc) => sum + (Number(cc.balance) || 0), 0);

        const colEl = document.createElement('div');
        colEl.className = 'bb-account-col flex flex-col gap-2 min-w-0 rounded-lg transition';
        colEl.dataset.creditCol = col.key;
        if (col.tagValue) {
            colEl.setAttribute('data-credit-col-tag', col.tagValue);
        }

        const addBtnHtml = col.tagValue
            ? `<button type="button" onclick="addCreditCard('${col.tagValue}')" class="${col.addClass} px-2 py-0.5 rounded text-[11px] font-semibold transition whitespace-nowrap flex-shrink-0">+ Add</button>`
            : `<span class="text-[10px] text-gray-500 italic">Assign a tag</span>`;

        colEl.innerHTML = `
            <div class="flex items-center justify-between gap-2 pb-2 border-b border-gray-700/60">
                <div class="flex flex-col min-w-0 leading-tight">
                    <span class="text-[11px] font-bold uppercase tracking-wider ${col.headerColor}">${col.label}</span>
                    <span id="cc-col-total-${col.key}" class="text-xs font-mono font-semibold text-gray-300 mt-0.5">${fmtBal(colTotal)}</span>
                </div>
                ${addBtnHtml}
            </div>
        `;

        const listWrap = document.createElement('div');
        listWrap.className = 'flex flex-col gap-2';

        if (items.length === 0) {
            listWrap.innerHTML = `<div class="text-[11px] text-gray-500 italic text-center py-4 rounded-lg border border-dashed border-gray-700/50">No ${col.label.toLowerCase()}</div>`;
        } else {
            items.forEach(cc => {
                const curKey = normalizeCreditTagKey(cc.tag);
                const isLoan = curKey === 'loans';
                const lim = Number(cc.creditLimit) || 0;
                const bal = Number(cc.balance) || 0;
                const utilPct = lim > 0 ? Math.max(0, (bal / lim) * 100) : 0;
                const utilBarColor = utilPct < 10 ? 'bg-emerald-400' : (utilPct <= 30 ? 'bg-amber-400' : 'bg-rose-400');

                const tagSelectHtml = `
                    <select onchange="updateCreditCardTag('${cc.id}', this.value)"
                        class="bb-acc-tag-select text-[10px] font-semibold uppercase tracking-wide rounded px-1.5 py-0.5 border cursor-pointer outline-none ${col.badgeClass}"
                        title="Card / loan category tag">
                        ${curKey === 'untagged' ? '<option value="" selected>Untagged</option>' : ''}
                        <option value="Credit Card" ${curKey === 'credit_card' ? 'selected' : ''}>Credit Card</option>
                        <option value="Store Card" ${curKey === 'store_card' ? 'selected' : ''}>Store Card</option>
                        <option value="Loans" ${curKey === 'loans' ? 'selected' : ''}>Loans</option>
                    </select>
                `;

                const utilHtml = !isLoan ? `
                    <div id="cc-util-wrap-${cc.id}" class="${lim > 0 ? '' : 'hidden '}space-y-1 pt-0.5">
                        <div class="flex items-center justify-between text-[10px] text-gray-400">
                            <span>Utilization</span>
                            <span id="cc-util-lbl-${cc.id}" class="font-mono font-semibold text-gray-300">${utilPct.toFixed(1)}% of $${lim.toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
                        </div>
                        <div class="w-full h-1.5 bg-gray-800 rounded-full overflow-hidden">
                            <div id="cc-util-bar-${cc.id}" class="h-full rounded-full transition-all duration-200 ${utilBarColor}" style="width: ${Math.min(100, utilPct).toFixed(1)}%"></div>
                        </div>
                    </div>
                ` : '';

                const row = document.createElement('div');
                row.className = 'bg-gray-900/40 p-2.5 rounded-lg border border-gray-700/50 flex flex-col space-y-2 group min-w-0';
                row.setAttribute('data-cc-card-id', cc.id);

                row.innerHTML = `
                    <div class="flex items-center justify-between gap-2 w-full min-w-0">
                        <div class="flex items-center space-x-1 flex-1 min-w-0">
                            <span onpointerdown="startCardPointerDrag(event, 'credit', '${cc.id}')" class="text-gray-500 hover:text-brand-300 cursor-grab active:cursor-grabbing select-none text-xs leading-none px-1 py-0.5 rounded hover:bg-gray-800/70" title="Drag to reorder or move column">⋮⋮</span>
                            <button onclick="deleteCreditCard('${cc.id}')" class="delete-action-btn text-gray-600 hover:text-rose-400 opacity-75 lg:opacity-0 group-hover:opacity-100 transition px-0.5 flex-shrink-0" title="Delete">
                                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                            </button>
                            <input type="text" id="cc-name-${cc.id}" value="${escapeHtml(cc.name)}"
                                oninput="updateCreditCardName('${cc.id}', this.value)"
                                class="bg-transparent font-medium text-white border-b border-transparent hover:border-gray-600 focus:border-brand-500 outline-none text-sm w-full min-w-0 placeholder-gray-600 truncate" placeholder="Card / Loan Name">
                        </div>
                        ${tagSelectHtml}
                    </div>

                    <div class="grid ${isLoan ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5 w-full border-t border-gray-800/60 pt-2">
                        <div class="relative min-w-0">
                            <span class="absolute left-1.5 top-1 text-gray-500 text-[11px]">$</span>
                            <input type="number" value="${cc.balance}"
                                oninput="updateCreditCardBalance('${cc.id}', this.value)"
                                class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-4 pr-1 text-xs text-rose-400 font-mono focus:border-brand-500 outline-none" placeholder="0.00" title="Current Balance">
                        </div>
                        ${!isLoan ? `
                        <div class="relative min-w-0">
                            <span class="absolute left-1.5 top-1 text-gray-500 text-[10px]">Lim</span>
                            <input type="number" value="${cc.creditLimit || ''}"
                                oninput="updateCreditCardField('${cc.id}', 'creditLimit', this.value)"
                                class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-7 pr-1 text-xs text-gray-300 font-mono focus:border-brand-500 outline-none" placeholder="Limit" title="Credit Limit ($)">
                        </div>` : ''}
                        <div class="relative min-w-0">
                            <input type="number" step="0.01" value="${cc.apr || ''}"
                                oninput="updateCreditCardField('${cc.id}', 'apr', this.value)"
                                class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-1.5 pr-4 text-xs text-gray-300 font-mono focus:border-brand-500 outline-none" placeholder="APR" title="APR %">
                            <span class="absolute right-1.5 top-1 text-gray-500 text-[10px]">%</span>
                        </div>
                        <div class="relative min-w-0">
                            <span class="absolute left-1.5 top-1 text-gray-500 text-[10px]">Min</span>
                            <input type="number" value="${cc.minPayment || ''}"
                                oninput="updateCreditCardField('${cc.id}', 'minPayment', this.value)"
                                class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-8 pr-1 text-xs text-gray-300 font-mono focus:border-brand-500 outline-none" placeholder="auto" title="Minimum Monthly Payment">
                        </div>
                    </div>
                    ${utilHtml}
                `;
                listWrap.appendChild(row);
            });
        }

        colEl.appendChild(listWrap);
        container.appendChild(colEl);
    });

    updateCreditColumnSubtotals();
    toggleBackgroundLocks(isBackgroundProcessActive);
    restoreScrollState(savedScroll);
}

function addCreditCard(defaultTag) {
    window.openSection('content-creditcards', 'icon-creditcards');
    clearSearch('cc');
    const tag = (typeof defaultTag === 'string' && defaultTag.trim()) ? defaultTag.trim() : 'Credit Card';
    const defaultName = tag === 'Loans' ? 'Loan' : tag;
    const newId = 'cc_' + Date.now().toString();
    creditCardsData.unshift({ id: newId, name: defaultName, tag, balance: 0 });
    renderCreditCards();
    calculateAndUpdateUI();
    requestAnimationFrame(() => {
        const nameEl = document.getElementById(`cc-name-${newId}`);
        if (nameEl) { nameEl.focus(); nameEl.select(); }
    });
}

function updateCreditCardTag(id, tag) {
    const cc = creditCardsData.find(c => c.id === id);
    if (cc) {
        cc.tag = tag;
        renderCreditCards();
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

function updateCreditCardName(id, val) {
    const cc = creditCardsData.find(c => c.id === id);
    if (cc) {
        cc.name = val;
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

function updateCreditCardBalance(id, val) {
    const cc = creditCardsData.find(c => c.id === id);
    if (cc) {
        cc.balance = parseFloat(val) || 0;
        calculateAndUpdateUI();
        updateCreditColumnSubtotals();
        if (typeof renderDebtPayoffPlanner === 'function') renderDebtPayoffPlanner();
    }
}

function updateCreditCardField(id, field, val) {
    const cc = creditCardsData.find(c => c.id === id);
    if (cc) {
        cc[field] = parseFloat(val) || 0;
        if (field === 'creditLimit') {
            updateCreditColumnSubtotals();
        }
        if (typeof renderDebtPayoffPlanner === 'function') renderDebtPayoffPlanner();
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

function deleteCreditCard(id) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    const idx = creditCardsData.findIndex(c => c.id === id);
    if (idx === -1) return;
    const removed = creditCardsData.splice(idx, 1)[0];
    renderCreditCards();
    calculateAndUpdateUI();
    if (typeof showUndoToast === 'function') {
        showUndoToast(`Deleted card "${removed.name || 'Card'}"`, () => {
            creditCardsData.splice(Math.min(idx, creditCardsData.length), 0, removed);
            renderCreditCards();
            calculateAndUpdateUI();
        });
    }
}

// --- CPC COMPONENTS & GUN ACCESSORIES LOGIC ---
function addComponent(assetId) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === assetId);
        if (!asset) {
            for (const sub of cat.subcategories) {
                asset = sub.items.find(a => a.id === assetId);
                if (asset) break;
            }
        }
        if (asset) {
            asset.components = asset.components || [];
            asset.components.unshift({ id: 'comp_' + Date.now().toString(), name: 'Part', price: 0 });

            const compTotal = asset.components.reduce((sum, c) => sum + (parseFloat(c.price) || 0), 0);
            asset.value = compTotal * (parseInt(asset.quantity) || 1);

            renderPhysicalAssets();
            calculateAndUpdateUI();
            return;
        }
    }
}

function updateComponentData(assetId, compId, field, val) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === assetId);
        if (!asset) {
            for (const sub of cat.subcategories) {
                asset = sub.items.find(a => a.id === assetId);
                if (asset) break;
            }
        }
        if (asset) {
            const comp = asset.components.find(c => c.id === compId);
            if (comp) {
                if (field === 'price') comp.price = parseFloat(val) || 0;
                else comp.name = val;

                const compTotal = asset.components.reduce((sum, c) => sum + (parseFloat(c.price) || 0), 0);
                asset.value = compTotal * (parseInt(asset.quantity) || 1);

                const valInput = document.getElementById(`asset-val-${assetId}`);
                if (valInput && valInput.hasAttribute('readonly')) valInput.value = asset.value;

                calculateAndUpdateUI();
                return;
            }
        }
    }
}

function deleteComponent(assetId, compId) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    showConfirmModal("Delete Part", "Are you sure you want to remove this part?", () => {
        for (const cat of physicalAssetsData) {
            let asset = cat.items.find(a => a.id === assetId);
            if (!asset) {
                for (const sub of cat.subcategories) {
                    asset = sub.items.find(a => a.id === assetId);
                    if (asset) break;
                }
            }
            if (asset) {
                asset.components = asset.components.filter(c => c.id !== compId);
                const compTotal = asset.components.reduce((sum, c) => sum + (parseFloat(c.price) || 0), 0);
                asset.value = compTotal * (parseInt(asset.quantity) || 1);

                renderPhysicalAssets();
                calculateAndUpdateUI();
                return;
            }
        }
    });
}

function addAccessory(assetId) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === assetId);
        if (!asset) {
            for (const sub of cat.subcategories) {
                asset = sub.items.find(a => a.id === assetId);
                if (asset) break;
            }
        }
        if (asset) {
            asset.accessories = asset.accessories || [];
            asset.accessories.unshift({ id: 'acc_' + Date.now().toString(), name: 'Accessory', price: 0 });

            const accTotal = asset.accessories.reduce((sum, a) => sum + (parseFloat(a.price) || 0), 0);
            asset.value = ((parseFloat(asset.basePrice) || 0) + accTotal) * (parseInt(asset.quantity) || 1);

            renderPhysicalAssets();
            calculateAndUpdateUI();
            return;
        }
    }
}

function updateAccessoryData(assetId, accId, field, val) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === assetId);
        if (!asset) {
            for (const sub of cat.subcategories) {
                asset = sub.items.find(a => a.id === assetId);
                if (asset) break;
            }
        }
        if (asset) {
            const acc = asset.accessories.find(a => a.id === accId);
            if (acc) {
                if (field === 'price') acc.price = parseFloat(val) || 0;
                else acc.name = val;

                const accTotal = asset.accessories.reduce((sum, a) => sum + (parseFloat(a.price) || 0), 0);
                asset.value = ((parseFloat(asset.basePrice) || 0) + accTotal) * (parseInt(asset.quantity) || 1);

                const valInput = document.getElementById(`asset-val-${assetId}`);
                if (valInput && valInput.hasAttribute('readonly')) valInput.value = asset.value;

                const accTotalDisplay = document.getElementById(`acc-total-${assetId}`);
                if (accTotalDisplay) accTotalDisplay.textContent = accTotal.toFixed(2);

                calculateAndUpdateUI();
                return;
            }
        }
    }
}

function deleteAccessory(assetId, accId) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    showConfirmModal("Delete Accessory", "Are you sure you want to remove this accessory?", () => {
        for (const cat of physicalAssetsData) {
            let asset = cat.items.find(a => a.id === assetId);
            if (!asset) {
                for (const sub of cat.subcategories) {
                    asset = sub.items.find(a => a.id === assetId);
                    if (asset) break;
                }
            }
            if (asset) {
                asset.accessories = asset.accessories.filter(a => a.id !== accId);

                const accTotal = asset.accessories.reduce((sum, a) => sum + (parseFloat(a.price) || 0), 0);
                asset.value = ((parseFloat(asset.basePrice) || 0) + accTotal) * (parseInt(asset.quantity) || 1);

                renderPhysicalAssets();
                calculateAndUpdateUI();
                return;
            }
        }
    });
}

function updateGunBasePrice(assetId, val) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === assetId);
        if (!asset) {
            for (const sub of cat.subcategories) {
                asset = sub.items.find(a => a.id === assetId);
                if (asset) break;
            }
        }
        if (asset) {
            asset.basePrice = parseFloat(val) || 0;
            const accTotal = (asset.accessories || []).reduce((sum, a) => sum + (parseFloat(a.price) || 0), 0);
            asset.value = (asset.basePrice + accTotal) * (parseInt(asset.quantity) || 1);

            const valInput = document.getElementById(`asset-val-${assetId}`);
            if (valInput && valInput.hasAttribute('readonly')) valInput.value = asset.value;

            calculateAndUpdateUI();
            return;
        }
    }
}

function updateSerialNumber(assetId, val) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === assetId);
        if (!asset) {
            for (const sub of cat.subcategories) {
                asset = sub.items.find(a => a.id === assetId);
                if (asset) break;
            }
        }
        if (asset) {
            asset.serialNumber = val;
            calculateAndUpdateUI();
            return;
        }
    }
}

function updateAssetQuantity(itemId, val) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === itemId);
        let found = false;

        if (asset) {
            found = true;
        } else {
            for (const sub of cat.subcategories) {
                asset = sub.items.find(a => a.id === itemId);
                if (asset) { found = true; break; }
            }
        }

        if (found && asset) {
            let parsedQty = parseInt(val);
            if (isNaN(parsedQty) || parsedQty < 1) parsedQty = 1;

            let unitPrice = (asset.marketPrice && asset.marketPrice > 0) ? asset.marketPrice : ((parseFloat(asset.value) || 0) / (parseInt(asset.quantity) || 1));

            asset.quantity = parsedQty;

            if (asset.components && asset.components.length > 0) {
                const compTotal = asset.components.reduce((s, c) => s + (parseFloat(c.price) || 0), 0);
                asset.value = compTotal * asset.quantity;
            } else if ((asset.accessories && asset.accessories.length > 0) || (asset.basePrice !== undefined && asset.basePrice > 0)) {
                const accTotal = (asset.accessories || []).reduce((s, a) => s + (parseFloat(a.price) || 0), 0);
                asset.value = ((parseFloat(asset.basePrice) || 0) + accTotal) * asset.quantity;
            } else {
                asset.marketPrice = unitPrice;
                asset.value = unitPrice * asset.quantity;
            }

            const valInput = document.getElementById(`asset-val-${asset.id}`);
            if (valInput && valInput.hasAttribute('readonly')) {
                valInput.value = asset.value;
            }

            calculateAndUpdateUI();
            return;
        }
    }
}

function findPhysicalAssetById(assetId) {
    for (const cat of physicalAssetsData) {
        const direct = (cat.items || []).find(a => a.id === assetId);
        if (direct) return direct;
        for (const sub of (cat.subcategories || [])) {
            const subItem = (sub.items || []).find(a => a.id === assetId);
            if (subItem) return subItem;
        }
    }
    return null;
}

function toggleAssetFeature(assetId, feature) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    const asset = findPhysicalAssetById(assetId);
    if (!asset) return;

    if (feature === 'parts') {
        const currentlyOn = Boolean(asset.enablePartsList || (asset.components && asset.components.length > 0));
        if (currentlyOn) {
            asset.enablePartsList = false;
            asset.components = [];
        } else {
            asset.enablePartsList = true;
            asset.components = asset.components || [];
        }
    } else if (feature === 'accessories') {
        const currentlyOn = Boolean(asset.enableAccessoriesList || (asset.accessories && asset.accessories.length > 0) || (asset.basePrice && asset.basePrice > 0));
        if (currentlyOn) {
            asset.enableAccessoriesList = false;
            asset.accessories = [];
            asset.basePrice = 0;
        } else {
            asset.enableAccessoriesList = true;
            asset.accessories = asset.accessories || [];
            if (!asset.basePrice && asset.value > 0) {
                asset.basePrice = parseFloat(asset.value) || 0;
            }
        }
    } else if (feature === 'card') {
        asset.enableCardDetails = !Boolean(asset.enableCardDetails);
    } else if (feature === 'graded') {
        asset.isGradedCard = !Boolean(asset.isGradedCard);
    } else if (feature === 'serial') {
        const currentlyOn = Boolean(asset.enableSerialNumber || (asset.serialNumber && String(asset.serialNumber).trim() !== ''));
        if (currentlyOn) {
            asset.enableSerialNumber = false;
            asset.serialNumber = '';
        } else {
            asset.enableSerialNumber = true;
        }
    }

    renderPhysicalAssets();
    calculateAndUpdateUI();
}

function buildCardSparklineSvg(history) {
    if (!Array.isArray(history) || history.length < 2) return '';
    const pts = [...history]
        .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
        .slice(-14)
        .map(h => Number(h.price) || 0);
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = max - min || 1;
    const w = 52;
    const h = 16;
    const coords = pts.map((v, i) => {
        const x = (i / (pts.length - 1)) * w;
        const y = h - 2 - ((v - min) / span) * (h - 4);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const up = pts[pts.length - 1] >= pts[0];
    const stroke = up ? '#6BBF9B' : '#DF7A66';
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="inline-block align-middle shrink-0" aria-hidden="true"><polyline fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" points="${coords}" /></svg>`;
}

function recordCardPricePoint(asset, newPrice, dateStr) {
    const price = Number((parseFloat(newPrice) || 0).toFixed(2));
    if (price <= 0) return;
    const today = dateStr || getTodayStr();
    if (!Array.isArray(asset.priceHistory)) asset.priceHistory = [];
    // If this card already had a tracked marketPrice before history existed, preserve it as the previous point
    const prevPrice = Number((parseFloat(asset.marketPrice) || 0).toFixed(2));
    if (asset.priceHistory.length === 0 && prevPrice > 0 && prevPrice !== price) {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        const yest = d.toISOString().slice(0, 10);
        asset.priceHistory.push({ date: yest, price: prevPrice });
    }
    const existing = asset.priceHistory.find(h => h.date === today);
    if (existing) {
        existing.price = price;
    } else {
        asset.priceHistory.push({ date: today, price });
    }
    asset.priceHistory.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

function findAssetByIdAny(assetId) {
    if (typeof physicalAssetsData === 'undefined') return null;
    for (const cat of physicalAssetsData) {
        const direct = (cat.items || []).find(a => a.id === assetId);
        if (direct) return direct;
        for (const sub of (cat.subcategories || [])) {
            const nested = (sub.items || []).find(a => a.id === assetId);
            if (nested) return nested;
        }
    }
    return null;
}

let cardHistoryChartInstance = null;

function ensureCardPriceHistoryModalDom() {
    let ov = document.getElementById('bb-card-hist-overlay');
    if (ov) return ov;
    ov = document.createElement('div');
    ov.id = 'bb-card-hist-overlay';
    ov.className = 'hidden fixed inset-0 z-[275] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
    ov.innerHTML = `
        <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-2xl w-full flex flex-col overflow-hidden" style="max-height: 88vh;">
            <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-gray-700/80 shrink-0">
                <div class="min-w-0">
                    <div class="text-[10px] uppercase tracking-[0.14em] text-emerald-400">Trading Card Price History</div>
                    <h3 id="bb-card-hist-title" class="text-base font-semibold text-white truncate">Card Price History</h3>
                    <div id="bb-card-hist-sub" class="text-[11px] font-mono text-gray-400"></div>
                </div>
                <button type="button" onclick="closeCardPriceHistoryModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
            </div>
            <div class="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
                <div id="bb-card-hist-kpis" class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs"></div>
                <div class="bg-gray-900/70 border border-gray-700/70 rounded-lg p-3 h-52 relative">
                    <canvas id="bb-card-hist-canvas"></canvas>
                </div>
                <div class="flex flex-wrap items-center gap-2 bg-gray-900/60 border border-gray-700/70 rounded-lg p-2.5 text-xs">
                    <span class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">Log Price:</span>
                    <input type="date" id="bb-card-hist-add-date" class="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs font-mono text-white">
                    <div class="relative w-28">
                        <span class="absolute left-2 top-1 text-gray-500 text-xs">$</span>
                        <input type="number" step="0.01" id="bb-card-hist-add-price" placeholder="0.00" class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-5 pr-2 text-xs font-mono text-emerald-300">
                    </div>
                    <button type="button" onclick="addCardPriceHistoryEntry()" class="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition">+ Add</button>
                </div>
                <div id="bb-card-hist-list" class="divide-y divide-gray-800 border border-gray-700/60 rounded-lg overflow-hidden"></div>
            </div>
        </div>
    `;
    ov.addEventListener('click', (e) => {
        if (e.target === ov) window.closeCardPriceHistoryModal();
    });
    document.body.appendChild(ov);
    return ov;
}

window.closeCardPriceHistoryModal = function () {
    const ov = document.getElementById('bb-card-hist-overlay');
    if (ov) ov.classList.add('hidden');
};

window.openCardPriceHistoryModal = function (assetId) {
    const asset = findAssetByIdAny(assetId);
    if (!asset) return;
    if (!Array.isArray(asset.priceHistory)) asset.priceHistory = [];
    if (asset.priceHistory.length === 0 && (parseFloat(asset.marketPrice) || 0) > 0) {
        asset.priceHistory.push({ date: getTodayStr(), price: Number((parseFloat(asset.marketPrice) || 0).toFixed(2)) });
    }
    const ov = ensureCardPriceHistoryModalDom();
    ov.dataset.assetId = assetId;
    document.getElementById('bb-card-hist-title').textContent = asset.name || 'Trading Card';
    const meta = [asset.cardSet, asset.cardNumber ? `#${asset.cardNumber}` : '', asset.condition || asset.grade].filter(Boolean).join(' · ');
    document.getElementById('bb-card-hist-sub').textContent = `${meta ? meta + ' · ' : ''}${asset.priceHistory.length} price point${asset.priceHistory.length === 1 ? '' : 's'}`;
    document.getElementById('bb-card-hist-add-date').value = getTodayStr();
    document.getElementById('bb-card-hist-add-price').value = asset.marketPrice || '';
    renderCardPriceHistoryModalContent(asset);
    ov.classList.remove('hidden');
};

function fmtCardPrice(n) {
    const num = Number(n) || 0;
    const sign = num < 0 ? '-' : '';
    return `${sign}$${Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function renderCardPriceHistoryModalContent(asset) {
    const sortedAsc = [...(asset.priceHistory || [])].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const sortedDesc = [...sortedAsc].reverse();
    const kpiEl = document.getElementById('bb-card-hist-kpis');
    const listEl = document.getElementById('bb-card-hist-list');
    const prices = sortedAsc.map(x => Number(x.price) || 0);
    const curPrice = prices.length ? prices[prices.length - 1] : (parseFloat(asset.marketPrice) || 0);
    const firstPrice = prices.length ? prices[0] : curPrice;
    const minPrice = prices.length ? Math.min(...prices) : curPrice;
    const maxPrice = prices.length ? Math.max(...prices) : curPrice;
    const diff = curPrice - firstPrice;
    const pct = firstPrice > 0 ? (diff / firstPrice) * 100 : 0;
    const diffClass = diff >= 0 ? 'text-emerald-400' : 'text-rose-400';
    const sign = diff >= 0 ? '+' : '';

    if (kpiEl) {
        kpiEl.innerHTML = `
            <div class="bg-gray-900/70 border border-gray-700/70 rounded px-3 py-2">
                <div class="text-[9px] uppercase tracking-wider text-gray-400">Current Unit</div>
                <div class="font-mono font-bold text-white mt-0.5">${fmtCardPrice(curPrice)}</div>
            </div>
            <div class="bg-gray-900/70 border border-gray-700/70 rounded px-3 py-2">
                <div class="text-[9px] uppercase tracking-wider text-gray-400">All-Time Low</div>
                <div class="font-mono font-semibold text-gray-200 mt-0.5">${fmtCardPrice(minPrice)}</div>
            </div>
            <div class="bg-gray-900/70 border border-gray-700/70 rounded px-3 py-2">
                <div class="text-[9px] uppercase tracking-wider text-gray-400">All-Time High</div>
                <div class="font-mono font-semibold text-gray-200 mt-0.5">${fmtCardPrice(maxPrice)}</div>
            </div>
            <div class="bg-gray-900/70 border border-gray-700/70 rounded px-3 py-2">
                <div class="text-[9px] uppercase tracking-wider text-gray-400">Total Change</div>
                <div class="font-mono font-bold ${diffClass} mt-0.5">${sign}${fmtCardPrice(diff)} (${sign}${pct.toFixed(1)}%)</div>
            </div>
        `;
    }

    const canvas = document.getElementById('bb-card-hist-canvas');
    if (canvas && typeof Chart !== 'undefined') {
        try {
            if (cardHistoryChartInstance) {
                cardHistoryChartInstance.destroy();
                cardHistoryChartInstance = null;
            }
            const up = diff >= 0;
            const lineColor = up ? '#6BBF9B' : '#DF7A66';
            cardHistoryChartInstance = new Chart(canvas.getContext('2d'), {
                type: 'line',
                data: {
                    labels: sortedAsc.map(x => x.date),
                    datasets: [{
                        label: 'Unit Market Price',
                        data: prices,
                        borderColor: lineColor,
                        backgroundColor: up ? 'rgba(107, 191, 155, 0.14)' : 'rgba(223, 122, 102, 0.14)',
                        borderWidth: 2,
                        pointRadius: 3.5,
                        pointHoverRadius: 5,
                        tension: 0.25,
                        fill: true
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    interaction: { mode: 'index', axis: 'x', intersect: false },
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            callbacks: {
                                label: (ctx) => ` ${fmtCardPrice(ctx.parsed.y)}`
                            }
                        }
                    },
                    scales: {
                        x: { ticks: { color: '#9ca3af', font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.05)' } },
                        y: { ticks: { color: '#9ca3af', font: { size: 10 }, callback: (v) => '$' + v }, grid: { color: 'rgba(255,255,255,0.06)' } }
                    }
                }
            });
        } catch (err) {
            console.error('Card history chart error:', err);
        }
    }

    if (listEl) {
        if (sortedDesc.length === 0) {
            listEl.innerHTML = `<div class="p-4 text-center text-xs text-gray-500">No price history logged yet.</div>`;
        } else {
            listEl.innerHTML = sortedDesc.map(h => `
                <div class="flex items-center justify-between gap-2 px-3 py-2 bg-gray-900/40 text-xs">
                    <span class="font-mono text-gray-300">${escapeHtml(h.date)}</span>
                    <div class="flex items-center gap-2">
                        <span class="font-mono font-semibold text-emerald-300">${fmtCardPrice(h.price)}</span>
                        <button type="button" onclick="deleteCardPriceHistoryEntry('${asset.id}', '${escapeHtml(h.date)}')" class="text-gray-500 hover:text-rose-400 px-1" title="Remove entry">✕</button>
                    </div>
                </div>
            `).join('');
        }
    }
}

window.addCardPriceHistoryEntry = function () {
    const ov = document.getElementById('bb-card-hist-overlay');
    const asset = ov ? findAssetByIdAny(ov.dataset.assetId) : null;
    if (!asset) return;
    const date = document.getElementById('bb-card-hist-add-date')?.value || getTodayStr();
    const price = parseFloat(document.getElementById('bb-card-hist-add-price')?.value);
    if (isNaN(price) || price < 0) return;
    recordCardPricePoint(asset, price, date);
    // Sync current marketPrice to latest entry
    const latest = [...asset.priceHistory].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0];
    if (latest) {
        asset.marketPrice = latest.price;
        asset.value = Number(((latest.price || 0) * (parseInt(asset.quantity, 10) || 1)).toFixed(2));
    }
    renderCardPriceHistoryModalContent(asset);
    renderPhysicalAssets();
    calculateAndUpdateUI();
};

window.deleteCardPriceHistoryEntry = function (assetId, dateStr) {
    const asset = findAssetByIdAny(assetId);
    if (!asset || !Array.isArray(asset.priceHistory)) return;
    asset.priceHistory = asset.priceHistory.filter(h => h.date !== dateStr);
    renderCardPriceHistoryModalContent(asset);
    renderPhysicalAssets();
    calculateAndUpdateUI();
};

function createAssetItemHtml(asset, isSubcategory = false, isTradingCard = false, isGradedCard = false, isComputersComponents = false, isGunsSubcategory = false) {
    const imgCount = asset.imageUrls ? asset.imageUrls.length : 0;
    const pdfCount = asset.imageUrls ? asset.imageUrls.filter(isPdfAttachmentUrl).length : 0;
    const viewBtnText = imgCount > 0 ? (pdfCount > 0 ? `Files (${imgCount})` : `Images (${imgCount})`) : 'Files';

    let imagesHtml = '';
    if (imgCount > 0) {
        imagesHtml = asset.imageUrls.map(url => renderAttachmentThumb(url, `deleteAssetImage('${asset.id}', '${url}')`, 'hover:border-indigo-400')).join('');
    }

    const subIndentClass = isSubcategory ? 'ml-3 sm:ml-4 border-l-2 border-l-indigo-500/30 pl-2' : '';

    // Explicit toggles with clean data-driven fallback (no magic category/prefix wording)
    const hasPartsList = Boolean(
        asset.enablePartsList ||
        (asset.components && asset.components.length > 0)
    );
    const hasAccessoriesList = Boolean(
        asset.enableAccessoriesList ||
        (asset.accessories && asset.accessories.length > 0)
    );
    const hasSerialNumber = Boolean(
        asset.enableSerialNumber ||
        (asset.serialNumber && String(asset.serialNumber).trim() !== '')
    );
    const hasCardDetails = Boolean(
        asset.enableCardDetails ||
        asset.cardSet || asset.cardNumber || asset.rarity || asset.grade
    );
    const cleanGradeStr = String(asset.grade || '').trim();
    const isRealGrade = cleanGradeStr !== '' && !/^(ungraded|raw|none|n\/a|na|-)$/i.test(cleanGradeStr);
    const showGradedField = Boolean((asset.isGradedCard && isRealGrade) || isRealGrade);

    if (hasPartsList && asset.enablePartsList === undefined) asset.enablePartsList = true;
    if (hasAccessoriesList && asset.enableAccessoriesList === undefined) asset.enableAccessoriesList = true;
    if (hasSerialNumber && asset.enableSerialNumber === undefined) asset.enableSerialNumber = true;
    if (hasCardDetails && asset.enableCardDetails === undefined) asset.enableCardDetails = true;

    let cpcComponentsHtml = '';
    if (hasPartsList) {
        asset.components = asset.components || [];
        let partsHtml = asset.components.map(comp => `
            <div class="flex items-center space-x-1 bg-gray-900/80 p-1 rounded border border-brand-500/20">
                <input type="text" value="${escapeHtml(comp.name)}" oninput="updateComponentData('${asset.id}', '${comp.id}', 'name', this.value)" class="w-full bg-transparent border-none text-[11px] text-gray-300 outline-none" placeholder="Part Name">
                <div class="relative w-24 flex-shrink-0">
                    <span class="absolute left-1.5 top-0.5 text-gray-500 text-[10px]">$</span>
                    <input type="number" step="0.01" value="${comp.price}" oninput="updateComponentData('${asset.id}', '${comp.id}', 'price', this.value)" class="w-full bg-gray-800 border border-gray-700 rounded py-0.5 pl-4 pr-1 text-[11px] text-right text-gray-300 outline-none" placeholder="0">
                </div>
                <button onclick="deleteComponent('${asset.id}', '${comp.id}')" class="delete-action-btn text-gray-500 hover:text-red-400 transition px-1" title="Remove Part">
                    <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>
            </div>
        `).join('');

        cpcComponentsHtml = `
            <div class="mt-2 pt-2 border-t border-gray-700/50 text-[11px] px-1 space-y-1">
                <div class="flex justify-between items-center">
                    <span class="text-indigo-400 font-semibold">Itemized Parts List</span>
                    <button onclick="addComponent('${asset.id}')" class="text-[10px] text-indigo-300 bg-indigo-500/25 hover:bg-indigo-500/40 px-1.5 py-0.5 rounded transition">+ Add Part</button>
                </div>
                <div class="space-y-1">${partsHtml}</div>
            </div>
        `;
    }

    let gunDetailsHtml = '';
    if (hasAccessoriesList) {
        asset.accessories = asset.accessories || [];
        const accTotal = asset.accessories.reduce((sum, a) => sum + (parseFloat(a.price) || 0), 0);
        if (asset.basePrice === undefined) asset.basePrice = 0;

        let accHtml = asset.accessories.map(acc => `
            <div class="flex items-center space-x-1 bg-gray-900/80 p-1 rounded border border-amber-500/20">
                <input type="text" value="${escapeHtml(acc.name)}" oninput="updateAccessoryData('${asset.id}', '${acc.id}', 'name', this.value)" class="w-full bg-transparent border-none text-[11px] text-gray-300 outline-none" placeholder="Accessory Name">
                <div class="relative w-24 flex-shrink-0">
                    <span class="absolute left-1.5 top-0.5 text-gray-500 text-[10px]">$</span>
                    <input type="number" step="0.01" value="${acc.price}" oninput="updateAccessoryData('${asset.id}', '${acc.id}', 'price', this.value)" class="w-full bg-gray-800 border border-gray-700 rounded py-0.5 pl-4 pr-1 text-[11px] text-right text-gray-300 outline-none" placeholder="0">
                </div>
                <button onclick="deleteAccessory('${asset.id}', '${acc.id}')" class="delete-action-btn text-gray-500 hover:text-red-400 transition px-1" title="Remove Accessory">
                    <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>
            </div>
        `).join('');

        gunDetailsHtml = `
            <div class="grid grid-cols-1 md:grid-cols-2 gap-2 mt-2 pt-2 border-t border-gray-700/50 text-[11px] px-1">
                <div class="flex flex-col">
                    <span class="text-gray-500 mb-0.5">Base Price (Editable)</span>
                    <div class="relative">
                        <span class="absolute left-1.5 top-0.5 text-gray-500">$</span>
                        <input type="number" step="0.01" value="${asset.basePrice}" oninput="updateGunBasePrice('${asset.id}', this.value)" class="w-full bg-gray-800 border border-gray-700 focus:border-brand-500 rounded py-0.5 pl-4 pr-1 outline-none text-gray-300" placeholder="0">
                    </div>
                </div>
                <div class="flex flex-col">
                    <span class="text-gray-500 mb-0.5">Accessories Total</span>
                    <div class="relative">
                        <span class="absolute left-1.5 top-0.5 text-gray-500">$</span>
                        <span id="acc-total-${asset.id}" class="w-full bg-gray-800/50 border border-gray-700/50 rounded py-0.5 pl-4 pr-1 block text-amber-400 font-mono">${accTotal.toFixed(2)}</span>
                    </div>
                </div>
            </div>
            <div class="mt-2 pt-2 border-t border-gray-700/50 text-[11px] px-1 space-y-1">
                <div class="flex justify-between items-center">
                    <span class="text-amber-400 font-semibold">Accessory List</span>
                    <button onclick="addAccessory('${asset.id}')" class="text-[10px] text-amber-300 bg-amber-500/25 hover:bg-amber-500/40 px-1.5 py-0.5 rounded transition">+ Add Accessory</button>
                </div>
                <div class="space-y-1">${accHtml}</div>
            </div>
        `;
    }

    let serialNumberHtml = '';
    if (hasSerialNumber) {
        serialNumberHtml = `
            <div class="mt-2 pt-2 border-t border-gray-700/50 text-[11px] px-1 flex items-center gap-2">
                <span class="text-gray-500 whitespace-nowrap">Serial Number</span>
                <input type="text" value="${escapeHtml(asset.serialNumber || '')}" oninput="updateSerialNumber('${asset.id}', this.value)" class="w-full max-w-xs bg-gray-800 border border-gray-700 focus:border-brand-500 rounded px-1.5 py-0.5 outline-none text-gray-300 font-mono" placeholder="Serial #">
            </div>
        `;
    }

    let conditionOrGradeHtml = '';
    if (showGradedField) {
        conditionOrGradeHtml = `
            <div class="flex flex-col">
                <span class="text-gray-500 mb-0.5 flex items-center justify-between">
                    <span>Grade</span>
                    <button type="button" onclick="toggleAssetFeature('${asset.id}', 'graded')" class="text-[9px] text-brand-400 hover:underline">Raw?</button>
                </span>
                <input type="text" value="${escapeHtml(asset.grade || '')}" oninput="updateTradingCardData('${asset.id}', 'grade', this.value)" class="bg-gray-800 border border-gray-700 focus:border-brand-500 rounded px-1.5 py-0.5 outline-none text-gray-300" placeholder="e.g. PSA 10">
            </div>
        `;
    } else if (hasCardDetails) {
        conditionOrGradeHtml = `
            <div class="flex flex-col">
                <span class="text-gray-500 mb-0.5 flex items-center justify-between">
                    <span>Condition</span>
                    <button type="button" onclick="toggleAssetFeature('${asset.id}', 'graded')" class="text-[9px] text-brand-400 hover:underline">Graded?</button>
                </span>
                <input type="text" value="${escapeHtml(asset.condition || '')}" oninput="updateTradingCardData('${asset.id}', 'condition', this.value)" class="bg-gray-800 border border-gray-700 focus:border-brand-500 rounded px-1.5 py-0.5 outline-none text-gray-300" placeholder="Condition">
            </div>
        `;
    }

    let tradingCardHtml = '';
    if (hasCardDetails) {
        tradingCardHtml = `
            <div class="grid grid-cols-2 md:grid-cols-5 gap-2 mt-2 pt-2 border-t border-gray-700/50 text-[11px] px-1">
                <div class="flex flex-col">
                    <span class="text-gray-500 mb-0.5">Set</span>
                    <input type="text" value="${escapeHtml(asset.cardSet || '')}" oninput="updateTradingCardData('${asset.id}', 'cardSet', this.value)" class="bg-gray-800 border border-gray-700 focus:border-brand-500 rounded px-1.5 py-0.5 outline-none text-gray-300" placeholder="Set Name">
                </div>
                <div class="flex flex-col">
                    <span class="text-gray-500 mb-0.5">Card #</span>
                    <input type="text" value="${escapeHtml(asset.cardNumber || '')}" oninput="updateTradingCardData('${asset.id}', 'cardNumber', this.value)" class="bg-gray-800 border border-gray-700 focus:border-brand-500 rounded px-1.5 py-0.5 outline-none text-gray-300" placeholder="Card #">
                </div>
                <div class="flex flex-col">
                    <span class="text-gray-500 mb-0.5">Rarity</span>
                    <input type="text" value="${escapeHtml(asset.rarity || '')}" oninput="updateTradingCardData('${asset.id}', 'rarity', this.value)" class="bg-gray-800 border border-gray-700 focus:border-brand-500 rounded px-1.5 py-0.5 outline-none text-gray-300" placeholder="Rarity">
                </div>
                <div class="flex flex-col">
                    <span class="text-gray-500 mb-0.5">Variance</span>
                    <input type="text" value="${escapeHtml(asset.variance || '')}" oninput="updateTradingCardData('${asset.id}', 'variance', this.value)" class="bg-gray-800 border border-gray-700 focus:border-brand-500 rounded px-1.5 py-0.5 outline-none text-gray-300" placeholder="Holo, Reverse, etc">
                </div>

                ${conditionOrGradeHtml}

                <div class="flex flex-col col-span-2 md:col-span-1">
                    <span class="text-gray-500 mb-0.5 flex items-center justify-between gap-1">
                        <span>Mkt Price (Unit)</span>
                        <button type="button" onclick="openCardPriceHistoryModal('${asset.id}')" class="inline-flex items-center gap-1 text-[9px] font-mono text-emerald-400 hover:text-emerald-300 transition" title="View &amp; log card price history graph">
                            ${buildCardSparklineSvg(asset.priceHistory)}
                            <span class="underline decoration-dotted">Hist${Array.isArray(asset.priceHistory) && asset.priceHistory.length > 0 ? ` (${asset.priceHistory.length})` : ''}</span>
                        </button>
                    </span>
                    <div class="relative">
                        <span class="absolute left-1.5 top-0.5 text-gray-500">$</span>
                        <input type="number" step="0.01" value="${asset.marketPrice || 0}" oninput="updateTradingCardData('${asset.id}', 'marketPrice', this.value)" class="w-full bg-gray-800 border border-gray-700 focus:border-brand-500 rounded py-0.5 pl-4 pr-1 outline-none text-gray-300" placeholder="0">
                    </div>
                </div>
            </div>
        `;
    }

    const isLockedValue = hasCardDetails || hasPartsList || hasAccessoriesList;

    let displayPrice = 0;
    if (isLockedValue) {
        displayPrice = asset.value || 0;
    } else {
        let mPrice = parseFloat(asset.marketPrice);
        if (!isNaN(mPrice) && mPrice > 0) {
            displayPrice = mPrice;
        } else {
            let aVal = parseFloat(asset.value) || 0;
            let aQty = parseInt(asset.quantity) || 1;
            displayPrice = Number((aVal / aQty).toFixed(2));
        }
    }

    const uploadDisabledStr = isBackgroundProcessActive ? 'disabled' : '';
    const uploadCursorClass = isBackgroundProcessActive ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:text-green-400';

    return `
        <div data-asset-id="${asset.id}" class="flex flex-col space-y-1.5 sm:space-y-1 group bg-gray-900/50 p-2 sm:p-1.5 rounded-lg border border-gray-700/50 ${subIndentClass}">
            <!-- Desktop: Single Row | Mobile: Stacked Name & Inputs -->
            <div class="flex flex-col sm:flex-row sm:items-center sm:space-x-1.5 w-full space-y-1.5 sm:space-y-0">
                <div class="flex items-center space-x-1.5 w-full">
                    <button onclick="deletePhysicalAsset('${asset.id}')" class="delete-action-btn text-gray-600 hover:text-red-400 opacity-75 lg:opacity-0 group-hover:opacity-100 transition px-1 flex-shrink-0" title="Delete Item">
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                    </button>

                    <input type="text" value="${escapeHtml(asset.name)}"
                        oninput="updatePhysicalAssetName('${asset.id}', this.value)"
                        class="w-full bg-transparent border-none rounded px-1 py-1 text-xs text-gray-200 outline-none font-medium truncate" placeholder="Item Name">
                </div>

                <div class="flex items-center justify-between sm:justify-end w-full sm:w-auto pl-6 sm:pl-0 gap-2 flex-shrink-0">
                    <div class="flex items-center space-x-2">
                        <div class="relative w-20 flex-shrink-0">
                            <span class="absolute left-1.5 top-1 text-gray-500 text-[10px] uppercase font-bold sm:hidden">Qty</span>
                            <input type="number" value="${asset.quantity || 1}" oninput="updateAssetQuantity('${asset.id}', this.value)" class="w-full bg-gray-800 border-transparent focus:border-brand-500 rounded py-1 pl-2 sm:pl-1 pr-1 text-xs text-gray-300 outline-none transition text-center font-mono" placeholder="1" title="Quantity">
                        </div>

                        <div class="relative w-28 flex-shrink-0">
                            <span class="absolute left-1.5 top-1 text-gray-500 text-xs">$</span>
                            <input type="number" id="asset-val-${asset.id}" 
                                value="${displayPrice}"
                                oninput="${isLockedValue ? '' : `updatePhysicalAssetValue('${asset.id}', this.value)`}"
                                class="w-full ${isLockedValue ? 'bg-gray-800/50 text-gray-400 cursor-not-allowed border-transparent' : 'bg-gray-800 border-transparent focus:border-brand-500 text-gray-300'} rounded py-1 pl-4 pr-1 text-xs outline-none transition font-mono"
                                ${isLockedValue ? 'readonly title="Total Value (Auto-calculated)"' : 'title="Unit Price"'} placeholder="0">
                        </div>
                    </div>

                    <label class="${uploadCursorClass} asset-upload-label text-gray-500 transition px-1.5 flex-shrink-0" title="Upload Images or PDF Invoices">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path></svg>
                        <input type="file" multiple class="hidden asset-upload-input" accept="image/*,.pdf,application/pdf" onchange="uploadAssetImages('${asset.id}', this.files)" ${uploadDisabledStr}>
                    </label>
                </div>
            </div>

            ${tradingCardHtml}
            ${serialNumberHtml}
            ${cpcComponentsHtml}
            ${gunDetailsHtml}

            <div class="flex flex-wrap items-center gap-2 w-full px-1 pl-6 pt-0.5">
                ${imgCount > 0 ? `
                <button id="toggle-img-${asset.id}" onclick="toggleAssetImage('${asset.id}')" class="text-[10px] font-semibold text-indigo-400 hover:text-indigo-300 transition flex items-center" title="Toggle Images">
                    <svg class="w-3 h-3 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2,2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>
                    ${viewBtnText}
                </button>` : ''}
                <button type="button" onclick="toggleAssetFeature('${asset.id}', 'parts')" class="text-[10px] px-1.5 py-0.5 rounded border transition ${hasPartsList ? 'border-brand-400/60 bg-brand-500/15 text-brand-300' : 'border-gray-700/70 text-gray-500 hover:text-gray-200 hover:border-gray-600'}" title="Toggle Itemized Parts List">
                    ${hasPartsList ? '✓ Parts List' : '+ Parts List'}
                </button>
                <button type="button" onclick="toggleAssetFeature('${asset.id}', 'accessories')" class="text-[10px] px-1.5 py-0.5 rounded border transition ${hasAccessoriesList ? 'border-amber-400/60 bg-amber-500/15 text-amber-300' : 'border-gray-700/70 text-gray-500 hover:text-gray-200 hover:border-gray-600'}" title="Toggle Base Price & Accessories">
                    ${hasAccessoriesList ? '✓ Base + Accessories' : '+ Base + Accessories'}
                </button>
                <button type="button" onclick="toggleAssetFeature('${asset.id}', 'serial')" class="text-[10px] px-1.5 py-0.5 rounded border transition ${hasSerialNumber ? 'border-sky-400/60 bg-sky-500/15 text-sky-300' : 'border-gray-700/70 text-gray-500 hover:text-gray-200 hover:border-gray-600'}" title="Toggle Serial Number">
                    ${hasSerialNumber ? '✓ Serial #' : '+ Serial #'}
                </button>
                <button type="button" onclick="toggleAssetFeature('${asset.id}', 'card')" class="text-[10px] px-1.5 py-0.5 rounded border transition ${hasCardDetails ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300' : 'border-gray-700/70 text-gray-500 hover:text-gray-200 hover:border-gray-600'}" title="Toggle Trading Card Metadata">
                    ${hasCardDetails ? '✓ Card Details' : '+ Card Details'}
                </button>
                <label class="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border border-gray-700/70 text-gray-500 hover:text-gray-200 cursor-pointer select-none" title="Select for bulk action">
                    <input type="checkbox" class="bb-bulk-cb accent-amber-500 cursor-pointer" ${typeof isBulkSelected === 'function' && isBulkSelected('asset', asset.id) ? 'checked' : ''} onchange="toggleBulkSelect('asset', '${asset.id}', this.checked)" />
                    <span>Select</span>
                </label>
                <button type="button" onclick="openMoveAssetModal('${asset.id}')" class="text-[10px] px-1.5 py-0.5 rounded border border-gray-700/70 text-gray-500 hover:text-white hover:border-brand-400/60 transition" title="Move item to another category or subcategory">
                    Move
                </button>
                <button type="button" onclick="duplicatePhysicalAsset('${asset.id}')" class="text-[10px] px-1.5 py-0.5 rounded border border-gray-700/70 text-gray-500 hover:text-white hover:border-gray-500 transition" title="Duplicate Asset">
                    Duplicate
                </button>
                ${renderItemTagsHtml(asset.tags, 'asset', asset.id)}
            </div>

            <div id="img-container-${asset.id}" class="hidden w-full pt-2 mt-1 border-t border-gray-700/50 flex-wrap gap-2 justify-center bg-gray-900/60 rounded pb-2 px-2">
                ${imagesHtml}
            </div>
        </div>
    `;
}

function renderPhysicalAssets() {
    const container = document.getElementById('physical-assets-list');
    if (!container) return;
    const savedScroll = captureScrollState();
    container.innerHTML = '';

    const fmt = (num) => `$${num.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;

    const assetSort = document.getElementById('asset-sort-select') ? document.getElementById('asset-sort-select').value : 'default';
    const assetPhotoFilter = document.getElementById('asset-photo-filter') ? document.getElementById('asset-photo-filter').value : 'all';
    const sortAssetList = (list) => {
        if (assetSort === 'default') return list;
        return [...list].sort((a, b) => {
            if (assetSort === 'value-desc') return (parseFloat(b.value) || 0) - (parseFloat(a.value) || 0);
            if (assetSort === 'value-asc') return (parseFloat(a.value) || 0) - (parseFloat(b.value) || 0);
            if (assetSort === 'name-asc') return String(a.name || '').localeCompare(String(b.name || ''));
            return 0;
        });
    };

    physicalAssetsData.forEach(cat => {
        const matchItem = (item) => {
            const imgCount = item.imageUrls ? item.imageUrls.length : 0;
            if (assetPhotoFilter === 'with' && imgCount === 0) return false;
            if (assetPhotoFilter === 'without' && imgCount > 0) return false;
            if (!assetSearchQuery) return true;
            const query = assetSearchQuery;
            if (String(item.name || '').toLowerCase().includes(query)) return true;
            if (item.components && item.components.some(c => String(c.name || '').toLowerCase().includes(query))) return true;
            if (item.accessories && item.accessories.some(a => String(a.name || '').toLowerCase().includes(query))) return true;
            if (item.cardSet && String(item.cardSet).toLowerCase().includes(query)) return true;
            if (item.cardNumber && String(item.cardNumber).toLowerCase().includes(query)) return true;
            if (item.serialNumber && String(item.serialNumber).toLowerCase().includes(query)) return true;
            if (Array.isArray(item.tags) && item.tags.join(' ').toLowerCase().includes(query)) return true;
            return false;
        };

        const hasActiveFilter = Boolean(assetSearchQuery) || assetPhotoFilter !== 'all';
        let catNameMatch = assetSearchQuery && assetPhotoFilter === 'all' && String(cat.name || '').toLowerCase().includes(assetSearchQuery);
        let filteredCatItems = [];
        let filteredSubcats = [];

        if (catNameMatch) {
            filteredCatItems = sortAssetList(cat.items);
            filteredSubcats = cat.subcategories.map(sub => ({ ...sub, items: sortAssetList(sub.items) }));
        } else {
            filteredCatItems = sortAssetList(cat.items.filter(matchItem));

            cat.subcategories.forEach(sub => {
                let subNameMatch = assetSearchQuery && assetPhotoFilter === 'all' && String(sub.name || '').toLowerCase().includes(assetSearchQuery);
                if (subNameMatch) {
                    filteredSubcats.push({ ...sub, items: sortAssetList(sub.items) });
                } else {
                    let fItems = sortAssetList(sub.items.filter(matchItem));
                    if (fItems.length > 0 || !hasActiveFilter) {
                        filteredSubcats.push({ ...sub, items: fItems });
                    }
                }
            });
        }

        if (hasActiveFilter && filteredCatItems.length === 0 && filteredSubcats.length === 0 && !catNameMatch) {
            return;
        }

        const isCollapsed = hasActiveFilter ? false : cat.collapsed;
        const isTradingCardsCategory = String(cat.name || '').trim().toLowerCase() === 'trading cards';
        const parentIsGuns = String(cat.name || '').toLowerCase().includes('guns, accessories');
        const parentIsEntertainment = String(cat.name || '').toLowerCase().includes('entertainment electronics');

        let trueCatTotal = 0;
        cat.items.forEach(a => trueCatTotal += (parseFloat(a.value) || 0));
        cat.subcategories.forEach(s => s.items.forEach(a => trueCatTotal += (parseFloat(a.value) || 0)));

        const catDiv = document.createElement('div');
        catDiv.className = 'flex flex-col border border-gray-700/60 rounded-lg bg-gray-900/20 overflow-hidden';

        const chevronSvg = isCollapsed
            ? `<svg class="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>`
            : `<svg class="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path></svg>`;

        catDiv.innerHTML = `
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between p-2.5 bg-gray-800/60 border-b ${isCollapsed ? 'border-transparent' : 'border-gray-700/60'} gap-2">
                <div class="flex items-center space-x-1.5 min-w-0 flex-1 w-full">
                    <button onclick="toggleAssetCategory('${cat.id}')" class="focus:outline-none hover:bg-gray-700 p-1 rounded transition flex-shrink-0">
                        ${chevronSvg}
                    </button>
                    <input type="text" value="${escapeHtml(cat.name)}" oninput="updateAssetCategory('${cat.id}', this.value)" class="bg-transparent border-none text-sm font-bold text-gray-200 outline-none w-full focus:ring-1 focus:ring-brand-500 rounded px-1 truncate" placeholder="Category Name">
                </div>
                <div class="flex items-center justify-between sm:justify-end w-full sm:w-auto gap-2 pt-1 sm:pt-0 border-t sm:border-t-0 border-gray-700/40">
                    <div class="flex items-center px-2.5 sm:border-r sm:border-gray-700/50 flex-shrink-0">
                        <span id="cat-total-${cat.id}" class="text-xs font-mono text-amber-400 font-bold">${fmt(trueCatTotal)}</span>
                    </div>
                    <div class="flex items-center space-x-1 flex-shrink-0">
                        <button onclick="addPhysicalAsset('${cat.id}')" class="text-[10px] font-semibold text-amber-400 bg-amber-400/10 hover:bg-amber-400/20 px-2 py-1 rounded transition whitespace-nowrap">+ Item</button>
                        <button onclick="addAssetSubCategory('${cat.id}')" class="text-[10px] font-semibold text-indigo-400 bg-indigo-400/10 hover:bg-indigo-400/20 px-2 py-1 rounded transition whitespace-nowrap">+ Sub</button>
                        <button onclick="deleteAssetCategory('${cat.id}')" class="delete-action-btn text-gray-500 hover:text-red-400 transition ml-1 px-1 flex-shrink-0" title="Delete Category">
                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                        </button>
                    </div>
                </div>
            </div>
        `;

        if (!isCollapsed) {
            const itemsContainer = document.createElement('div');
            itemsContainer.className = 'p-2.5 space-y-2 bg-gray-900/10';

            if (filteredCatItems.length === 0 && filteredSubcats.length === 0) {
                itemsContainer.innerHTML = `<div class="text-xs text-gray-500 italic p-2 text-center">No items or sub-categories match your search.</div>`;
            }

            if (filteredCatItems.length > 0) {
                const limitKey = `cat_${cat.id}`;
                window._bbListLimits = window._bbListLimits || {};
                const curLimit = assetSearchQuery ? filteredCatItems.length : (window._bbListLimits[limitKey] || 40);
                const slice = filteredCatItems.slice(0, curLimit);
                let batchHtml = slice.map(asset => createAssetItemHtml(asset, false, isTradingCardsCategory, false, false, false)).join('');
                if (filteredCatItems.length > curLimit) {
                    const rem = filteredCatItems.length - curLimit;
                    const step = Math.min(40, rem);
                    batchHtml += `<div class="flex gap-2">
                        <button type="button" onclick="window._bbListLimits=window._bbListLimits||{};window._bbListLimits['${limitKey}']=${curLimit + 40};renderPhysicalAssets()" class="flex-1 py-1.5 text-xs text-brand-300 hover:text-white bg-gray-800/70 hover:bg-gray-800 border border-gray-700/60 rounded transition">Show ${step} more (${rem} remaining)</button>
                        <button type="button" onclick="window._bbListLimits=window._bbListLimits||{};window._bbListLimits['${limitKey}']=${filteredCatItems.length};renderPhysicalAssets()" class="px-3 py-1.5 text-xs text-gray-400 hover:text-white bg-gray-900 hover:bg-gray-800 border border-gray-700/60 rounded transition">Show All</button>
                    </div>`;
                }
                itemsContainer.insertAdjacentHTML('beforeend', batchHtml);
            }

            filteredSubcats.forEach(subcat => {
                const subCatDiv = document.createElement('div');
                subCatDiv.className = 'flex flex-col border border-gray-700/50 rounded-lg bg-gray-800/30 overflow-hidden mt-2';

                const subIsCollapsed = assetSearchQuery ? false : subcat.collapsed;
                const subName = String(subcat.name || '').trim().toLowerCase();
                const isGradedCardsSubcategory = isTradingCardsCategory && subName === 'graded cards';
                const isComputersComponentsSubcategory = parentIsEntertainment && subName === 'computers and components';
                const isGunsSubcategory = parentIsGuns && subName === 'guns';

                const subChevronSvg = subIsCollapsed
                    ? `<svg class="w-3.5 h-3.5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>`
                    : `<svg class="w-3.5 h-3.5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path></svg>`;

                let csvImportHtml = '';
                if (isTradingCardsCategory) {
                    csvImportHtml = `
                        <label class="cursor-pointer text-[10px] font-semibold text-green-400 bg-green-400/10 hover:bg-green-400/20 px-1.5 py-1 rounded transition whitespace-nowrap" title="Import Collectr CSV">
                            + CSV
                            <input type="file" accept=".csv" class="hidden" onchange="importCollectrCSV('${cat.id}', '${subcat.id}', this)">
                        </label>
                    `;
                }

                let trueSubCatTotal = 0;
                const originalSubCat = cat.subcategories.find(orig => orig.id === subcat.id);
                if (originalSubCat) {
                    originalSubCat.items.forEach(a => trueSubCatTotal += (parseFloat(a.value) || 0));
                }

                subCatDiv.innerHTML = `
                    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between p-2 bg-gray-800/80 border-b ${subIsCollapsed ? 'border-transparent' : 'border-gray-700/50'} gap-2">
                        <div class="flex items-center justify-between sm:justify-start space-x-1 min-w-0 flex-1 w-full">
                            <div class="flex items-center space-x-1 min-w-0 flex-1">
                                <button onclick="toggleAssetSubCategory('${cat.id}', '${subcat.id}')" class="focus:outline-none hover:bg-gray-700 p-0.5 rounded transition flex-shrink-0">
                                    ${subChevronSvg}
                                </button>
                                <input type="text" value="${escapeHtml(subcat.name)}" oninput="updateAssetSubCategory('${cat.id}', '${subcat.id}', this.value)" class="bg-transparent border-none text-xs font-semibold text-gray-300 outline-none w-full focus:ring-1 focus:ring-brand-500 rounded px-1 truncate" placeholder="Sub-category Name">
                            </div>
                            <button onclick="deleteAssetSubCategory('${cat.id}', '${subcat.id}')" class="delete-action-btn text-gray-500 hover:text-red-400 transition px-1 flex-shrink-0" title="Delete Sub-category">
                                <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                            </button>
                        </div>
                        <div class="flex items-center justify-between sm:justify-end w-full sm:w-auto gap-2 pt-1 sm:pt-0 border-t sm:border-t-0 border-gray-700/40">
                            <div class="flex items-center px-2 sm:border-x sm:border-gray-700/50 flex-shrink-0">
                                <span id="subcat-total-${subcat.id}" class="text-[11px] font-mono text-indigo-400 font-bold">${fmt(trueSubCatTotal)}</span>
                            </div>
                            <div class="flex items-center space-x-1 flex-shrink-0">
                                ${csvImportHtml}
                                <button onclick="addPhysicalAsset('${cat.id}', '${subcat.id}')" class="text-[10px] font-semibold text-indigo-400 bg-indigo-400/10 hover:bg-indigo-400/20 px-2 py-1 rounded transition whitespace-nowrap">+ Item</button>
                            </div>
                        </div>
                    </div>
                `;

                if (!subIsCollapsed) {
                    const subItemsContainer = document.createElement('div');
                    subItemsContainer.className = 'p-2 space-y-2 bg-gray-900/20';

                    if (subcat.items.length === 0) {
                        subItemsContainer.innerHTML = `<div class="text-[10px] text-gray-500 italic p-1 text-center">No items here.</div>`;
                    } else {
                        const subLimitKey = `sub_${subcat.id}`;
                        const subShowAll = Boolean(assetSearchQuery || (window._bbExpandedLists && window._bbExpandedLists[subLimitKey]));
                        const subSlice = subShowAll ? subcat.items : subcat.items.slice(0, 60);
                        let subBatchHtml = subSlice.map(asset => createAssetItemHtml(asset, true, isTradingCardsCategory, isGradedCardsSubcategory, isComputersComponentsSubcategory, isGunsSubcategory)).join('');
                        if (!subShowAll && subcat.items.length > 60) {
                            subBatchHtml += `<button type="button" onclick="window._bbExpandedLists=window._bbExpandedLists||{};window._bbExpandedLists['${subLimitKey}']=true;renderPhysicalAssets()" class="w-full py-1.5 text-xs text-brand-300 hover:text-white bg-gray-800/70 hover:bg-gray-800 border border-gray-700/60 rounded transition">Show all ${subcat.items.length} items (${subcat.items.length - 60} more)</button>`;
                        }
                        subItemsContainer.innerHTML = subBatchHtml;
                    }

                    subCatDiv.appendChild(subItemsContainer);
                }

                itemsContainer.appendChild(subCatDiv);
            });

            catDiv.appendChild(itemsContainer);
        }
        container.appendChild(catDiv);
    });
    toggleBackgroundLocks(isBackgroundProcessActive);
    restoreScrollState(savedScroll);
}
function updateTradingCardData(itemId, field, val) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === itemId);
        let found = false;

        if (asset) found = true;

        if (!found) {
            for (const subCat of cat.subcategories) {
                asset = subCat.items.find(a => a.id === itemId);
                if (asset) { found = true; break; }
            }
        }

        if (found && asset) {
            if (field === 'quantity') asset.quantity = parseInt(val) || 1;
            else if (field === 'marketPrice') asset.marketPrice = parseFloat(val) || 0;
            else asset[field] = val;

            if (field === 'quantity' || field === 'marketPrice') {
                asset.value = (asset.quantity || 1) * (asset.marketPrice || 0);
            }

            calculateAndUpdateUI();
            return;
        }
    }
}

async function uploadPurchaseImages(id, files) {
    if (isBackgroundProcessActive) {
        alert("Image uploading is disabled while a background task is running.");
        return;
    }
    if (!files || files.length === 0) return;
    setSyncStatus("Uploading images...");

    const formData = new FormData();
    for (let i = 0; i < files.length; i++) {
        formData.append("files", files[i]);
    }

    try {
        const res = await apiFetch(`/api/purchases/${id}/images`, {
            method: 'POST',
            body: formData
        });
        const data = await res.json();

        if (data.status === 'success') {
            const p = purchasesData.find(x => x.id === id);
            if (p) {
                p.imageUrls = p.imageUrls || [];
                p.imageUrls.unshift(...data.image_urls);
                calculateAndUpdateUI();
                renderPurchases();
                setSyncStatus("Images Uploaded");
            }
        }
    } catch (error) {
        console.warn(error);
        setSyncStatus("Upload Failed", true);
    }
}

async function deletePurchaseImage(purchaseId, imageUrl) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    showConfirmModal("Delete Image", "Are you sure you want to permanently remove this image?", async () => {
        setSyncStatus("Removing image...");
        try {
            const res = await apiFetch(`/api/purchases/${purchaseId}/images?image_url=${encodeURIComponent(imageUrl)}`, {
                method: 'DELETE'
            });
            const data = await res.json();

            if (data.status === 'success') {
                const p = purchasesData.find(x => x.id === purchaseId);
                if (p) {
                    p.imageUrls = (p.imageUrls || []).filter(u => u !== imageUrl);
                }
                renderPurchases();
                setSyncStatus("Image Removed");
            } else {
                setSyncStatus("Removal Failed", true);
            }
        } catch (error) {
            console.error("Error removing purchase image:", error);
            setSyncStatus("Removal Failed", true);
        }
    });
}



function updatePhysicalAssetName(itemId, nameVal) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === itemId);
        if (!asset) {
            for (const sub of cat.subcategories) {
                asset = sub.items.find(a => a.id === itemId);
                if (asset) break;
            }
        }
        if (asset) {
            asset.name = nameVal;
            if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
            return;
        }
    }
}

function updatePhysicalAssetValue(itemId, val) {
    for (const cat of physicalAssetsData) {
        let asset = cat.items.find(a => a.id === itemId);
        let found = false;

        if (asset) {
            found = true;
        } else {
            for (const sub of cat.subcategories) {
                asset = sub.items.find(a => a.id === itemId);
                if (asset) { found = true; break; }
            }
        }
        if (found && asset) {
            asset.marketPrice = parseFloat(val) || 0;
            asset.value = asset.marketPrice * (asset.quantity || 1);
            calculateAndUpdateUI();
            return;
        }
    }
}

function bulkDeleteImages(urls) {
    if (!urls || urls.length === 0) return;
    apiFetch('/api/cleanup_images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrls: urls })
    }).catch(console.error);
}

async function pruneOrphanedImages() {
    if (!confirm("Are you sure you want to scan for and delete all orphaned images?")) return;
    setSyncStatus("Initiating image prune...");
    try {
        const res = await apiFetch('/api/prune_orphaned_images', { method: 'POST' });
        const data = await res.json();

        if (data.status === 'started') {
            checkUploadStatus();
        } else {
            setSyncStatus(data.message || "Task Already Running", true);
        }
    } catch (error) {
        console.error("Prune error:", error);
        setSyncStatus("Prune Failed", true);
    }
}

async function deleteAssetImage(assetId, imageUrl) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    showConfirmModal("Delete Image", "Are you sure you want to permanently remove this image?", async () => {
        setSyncStatus("Removing image...");
        try {
            const res = await apiFetch(`/api/assets/${assetId}/images?image_url=${encodeURIComponent(imageUrl)}`, {
                method: 'DELETE'
            });
            const data = await res.json();

            if (data.status === 'success') {
                for (const cat of physicalAssetsData) {
                    let asset = cat.items.find(a => a.id === assetId);
                    if (!asset) {
                        for (const sub of cat.subcategories) {
                            asset = sub.items.find(a => a.id === assetId);
                            if (asset) break;
                        }
                    }
                    if (asset) {
                        asset.imageUrls = (asset.imageUrls || []).filter(u => u !== imageUrl);
                        break;
                    }
                }
                renderPhysicalAssets();
                setSyncStatus("Image Removed");
            } else {
                setSyncStatus("Removal Failed", true);
            }
        } catch (error) {
            console.error("Error removing image:", error);
            setSyncStatus("Removal Failed", true);
        }
    });
}

async function importCollectrCSV(catId, subCatId, inputElem) {
    const file = inputElem.files[0];
    if (!file) return;
    if (isBackgroundProcessActive) {
        alert("Action disabled while background processes are running.");
        return;
    }
    setSyncStatus("Importing CSV...");

    const formData = new FormData();
    formData.append("file", file);

    try {
        const res = await apiFetch(`/api/parse_csv`, {
            method: 'POST',
            body: formData
        });
        const data = await res.json();

        if (data.status === 'success' && data.items) {
            const cat = physicalAssetsData.find(c => c.id === catId);
            if (cat) {
                const subCat = cat.subcategories.find(s => s.id === subCatId);
                if (subCat) {

                    data.items.forEach(newItem => {
                        const baseKey = (item) => [
                            String(item.cardSet || "").trim().toLowerCase(),
                            String(item.cardNumber || "").trim().toLowerCase(),
                            String(item.rarity || "").trim().toLowerCase(),
                            String(item.variance || "").trim().toLowerCase()
                        ].join("|");
                        const makeKey = (item) => [
                            baseKey(item),
                            String(item.condition || item.grade || "").trim().toLowerCase()
                        ].join("|");

                        const newKey = makeKey(newItem);
                        let matchedExistingItem = subCat.items.find(existing => makeKey(existing) === newKey);
                        // Also match existing card missing condition/grade (or stuck on "Ungraded") to backfill Card Condition
                        if (!matchedExistingItem) {
                            const newBase = baseKey(newItem);
                            matchedExistingItem = subCat.items.find(existing => {
                                if (baseKey(existing) !== newBase) return false;
                                const exCond = String(existing.condition || "").trim();
                                const exGrade = String(existing.grade || "").trim();
                                return !exCond && (!exGrade || /^(ungraded|raw|none|n\/a|na|-)$/i.test(exGrade));
                            });
                        }

                        if (matchedExistingItem) {
                            recordCardPricePoint(matchedExistingItem, newItem.marketPrice || newItem.value || 0);
                            matchedExistingItem.quantity = newItem.quantity || 1;
                            matchedExistingItem.marketPrice = newItem.marketPrice || 0;
                            matchedExistingItem.value = newItem.value || 0;
                            if (newItem.condition) matchedExistingItem.condition = newItem.condition;
                            if (newItem.grade) {
                                matchedExistingItem.grade = newItem.grade;
                                matchedExistingItem.isGradedCard = true;
                            } else if (/^(ungraded|raw|none|n\/a|na|-)$/i.test(String(matchedExistingItem.grade || "").trim())) {
                                matchedExistingItem.grade = "";
                                matchedExistingItem.isGradedCard = false;
                            }
                        } else {
                            if (!Array.isArray(newItem.priceHistory) || newItem.priceHistory.length === 0) {
                                recordCardPricePoint(newItem, newItem.marketPrice || newItem.value || 0);
                            }
                            subCat.items.unshift(newItem);
                        }
                    });

                    subCat.collapsed = false;
                    calculateAndUpdateUI();
                    renderPhysicalAssets();
                }
            }
            setSyncStatus("CSV Imported");
        } else {
            setSyncStatus("CSV Import Failed", true);
            alert("Import Error: " + (data.message || "Unknown error processing CSV headers."));
        }
    } catch (error) {
        console.error("CSV Parse Error:", error);
        setSyncStatus("CSV Import Failed", true);
        alert("Network or Server error while importing the CSV file.");
    }
    inputElem.value = '';
}

function addAssetCategory() {
    window.openSection('content-assets', 'icon-assets');
    clearSearch('asset');
    physicalAssetsData.unshift({ id: 'cat_' + Date.now().toString(), name: 'New Category', collapsed: false, subcategories: [], items: [] });
    renderPhysicalAssets();
    calculateAndUpdateUI();
}

function updateAssetCategory(catId, value) {
    const cat = physicalAssetsData.find(c => c.id === catId);
    if (cat) {
        cat.name = value;
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

function deleteAssetCategory(catId) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    showConfirmModal("Delete Category", "Are you sure you want to delete this category? All items inside will be permanently lost.", () => {
        const cat = physicalAssetsData.find(c => c.id === catId);
        if (cat) {
            let urlsToTrash = [];
            cat.items.forEach(a => { if (a.imageUrls) urlsToTrash.push(...a.imageUrls); });
            cat.subcategories.forEach(s => {
                s.items.forEach(a => { if (a.imageUrls) urlsToTrash.push(...a.imageUrls); });
            });
            bulkDeleteImages(urlsToTrash);
        }

        physicalAssetsData = physicalAssetsData.filter(c => c.id !== catId);
        renderPhysicalAssets();
        calculateAndUpdateUI();
    });
}

function toggleAssetCategory(catId) {
    const cat = physicalAssetsData.find(c => c.id === catId);
    if (cat) {
        cat.collapsed = !cat.collapsed;
        renderPhysicalAssets();
    }
}

function addAssetSubCategory(catId) {
    clearSearch('asset');
    const cat = physicalAssetsData.find(c => c.id === catId);
    if (cat) {
        cat.subcategories.unshift({ id: 'sub_' + Date.now().toString(), name: 'New Sub-Category', collapsed: false, items: [] });
        cat.collapsed = false;
        renderPhysicalAssets();
        calculateAndUpdateUI();
    }
}

function updateAssetSubCategory(catId, subCatId, value) {
    const cat = physicalAssetsData.find(c => c.id === catId);
    if (cat) {
        const subCat = cat.subcategories.find(s => s.id === subCatId);
        if (subCat) {
            subCat.name = value;
            calculateAndUpdateUI();
        }
    }
}

function deleteAssetSubCategory(catId, subCatId) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    showConfirmModal("Delete Sub-Category", "Are you sure you want to delete this sub-category? All items inside will be permanently lost.", () => {
        const cat = physicalAssetsData.find(c => c.id === catId);
        if (cat) {
            const subCat = cat.subcategories.find(s => s.id === subCatId);
            if (subCat) {
                let urlsToTrash = [];
                subCat.items.forEach(a => { if (a.imageUrls) urlsToTrash.push(...a.imageUrls); });
                bulkDeleteImages(urlsToTrash);
            }

            cat.subcategories = cat.subcategories.filter(s => s.id !== subCatId);
            renderPhysicalAssets();
            calculateAndUpdateUI();
        }
    });
}

function toggleAssetSubCategory(catId, subCatId) {
    const cat = physicalAssetsData.find(c => c.id === catId);
    if (cat) {
        const subCat = cat.subcategories.find(s => s.id === subCatId);
        if (subCat) {
            subCat.collapsed = !subCat.collapsed;
            renderPhysicalAssets();
        }
    }
}

function addPhysicalAsset(catId, subCatId = null) {
    clearSearch('asset');
    const cat = physicalAssetsData.find(c => c.id === catId);
    if (cat) {
        if (subCatId) {
            const subCat = cat.subcategories.find(s => s.id === subCatId);
            if (subCat) {
                subCat.items.unshift({ id: 'ast_' + Date.now().toString(), name: 'Item', value: 0, imageUrls: [], driveImageUrls: [], components: [], accessories: [], serialNumber: '', basePrice: 0, quantity: 1, marketPrice: 0 });
                subCat.collapsed = false;
            }
        } else {
            cat.items.unshift({ id: 'ast_' + Date.now().toString(), name: 'Item', value: 0, imageUrls: [], driveImageUrls: [], components: [], accessories: [], serialNumber: '', basePrice: 0, quantity: 1, marketPrice: 0 });
            cat.collapsed = false;
        }
        renderPhysicalAssets();
        calculateAndUpdateUI();
    }
}

function deletePhysicalAsset(itemId) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    for (const cat of physicalAssetsData) {
        let idx = cat.items.findIndex(a => a.id === itemId);
        if (idx !== -1) {
            const asset = cat.items.splice(idx, 1)[0];
            renderPhysicalAssets();
            calculateAndUpdateUI();
            if (typeof showUndoToast === 'function') {
                showUndoToast(
                    `Deleted "${asset.name || 'Asset'}"`,
                    () => {
                        cat.items.splice(Math.min(idx, cat.items.length), 0, asset);
                        renderPhysicalAssets();
                        calculateAndUpdateUI();
                    },
                    () => {
                        if (asset.imageUrls && asset.imageUrls.length > 0) bulkDeleteImages(asset.imageUrls);
                    }
                );
            } else if (asset.imageUrls && asset.imageUrls.length > 0) {
                bulkDeleteImages(asset.imageUrls);
            }
            return;
        }
        for (const subCat of cat.subcategories) {
            idx = subCat.items.findIndex(a => a.id === itemId);
            if (idx !== -1) {
                const asset = subCat.items.splice(idx, 1)[0];
                renderPhysicalAssets();
                calculateAndUpdateUI();
                if (typeof showUndoToast === 'function') {
                    showUndoToast(
                        `Deleted "${asset.name || 'Asset'}"`,
                        () => {
                            subCat.items.splice(Math.min(idx, subCat.items.length), 0, asset);
                            renderPhysicalAssets();
                            calculateAndUpdateUI();
                        },
                        () => {
                            if (asset.imageUrls && asset.imageUrls.length > 0) bulkDeleteImages(asset.imageUrls);
                        }
                    );
                } else if (asset.imageUrls && asset.imageUrls.length > 0) {
                    bulkDeleteImages(asset.imageUrls);
                }
                return;
            }
        }
    }
}

async function uploadAssetImages(id, files) {
    if (isBackgroundProcessActive) {
        alert("Image uploading is disabled while a background task is running.");
        return;
    }
    if (!files || files.length === 0) return;
    setSyncStatus("Uploading images...");

    const formData = new FormData();
    for (let i = 0; i < files.length; i++) {
        formData.append("files", files[i]);
    }

    try {
        const res = await apiFetch(`/api/assets/${id}/images`, {
            method: 'POST',
            body: formData
        });
        const data = await res.json();

        if (data.status === 'success') {
            let found = false;
            for (const cat of physicalAssetsData) {
                let asset = cat.items.find(a => a.id === id);
                if (asset) {
                    asset.imageUrls = asset.imageUrls || [];
                    asset.imageUrls.unshift(...data.image_urls);
                    found = true;
                    break;
                }
                for (const sub of cat.subcategories) {
                    let subAsset = sub.items.find(a => a.id === id);
                    if (subAsset) {
                        subAsset.imageUrls = subAsset.imageUrls || [];
                        subAsset.imageUrls.unshift(...data.image_urls);
                        found = true;
                        break;
                    }
                }
                if (found) break;
            }

            if (found) {
                calculateAndUpdateUI();
                renderPhysicalAssets();
                setSyncStatus("Images Uploaded");
            }
        }
    } catch (error) {
        console.warn(error);
        setSyncStatus("Upload Failed", true);
    }
}



const ACCOUNT_TAG_COLUMNS = [
    { key: 'checking', label: 'Checking', tagValue: 'Checking', headerColor: 'text-sky-400', badgeClass: 'text-sky-300 bg-sky-400/10 border-sky-400/25', addClass: 'text-sky-400 hover:text-sky-300 bg-sky-400/10 hover:bg-sky-400/20' },
    { key: 'savings', label: 'Savings', tagValue: 'Savings', headerColor: 'text-emerald-400', badgeClass: 'text-emerald-300 bg-emerald-400/10 border-emerald-400/25', addClass: 'text-emerald-400 hover:text-emerald-300 bg-emerald-400/10 hover:bg-emerald-400/20' },
    { key: 'retirement', label: 'Retirement & Investment', tagValue: 'Retirement & Investment', headerColor: 'text-amber-400', badgeClass: 'text-amber-300 bg-amber-400/10 border-amber-400/25', addClass: 'text-amber-400 hover:text-amber-300 bg-amber-400/10 hover:bg-amber-400/20' }
];

function normalizeAccountTagKey(rawTag) {
    const t = String(rawTag || '').trim().toLowerCase();
    if (t === 'checking' || t === 'savings') return t;
    if (t === 'retirement' || t === 'retirement & investment' || t === 'investment' || t === 'investments') return 'retirement';
    return 'untagged';
}

let draggedAccountId = null;

function handleAccountDropOnColumn(targetTag, targetId) {
    if (!draggedAccountId) return;
    const fromIdx = accountsData.findIndex(a => a.id === draggedAccountId);
    if (fromIdx === -1) return;
    const [moved] = accountsData.splice(fromIdx, 1);
    if (targetTag) moved.tag = targetTag;
    if (targetId && targetId !== draggedAccountId) {
        const toIdx = accountsData.findIndex(a => a.id === targetId);
        if (toIdx >= 0) accountsData.splice(toIdx, 0, moved);
        else accountsData.unshift(moved);
    } else {
        accountsData.unshift(moved);
    }
    draggedAccountId = null;
    renderAccounts();
    if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
}

function buildAccountSparklineSvg(history) {
    if (!Array.isArray(history) || history.length < 2) return '';
    // history is sorted newest-first; reverse for chronological left-to-right
    const pts = [...history].slice(0, 14).reverse().map(h => Number(h.balance) || 0);
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = max - min || 1;
    const w = 52;
    const h = 16;
    const coords = pts.map((v, i) => {
        const x = (i / (pts.length - 1)) * w;
        const y = h - 2 - ((v - min) / span) * (h - 4);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const up = pts[pts.length - 1] >= pts[0];
    const stroke = up ? '#6BBF9B' : '#DF7A66';
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="shrink-0 opacity-85" title="Balance trend (${pts.length} logs)"><polyline fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${coords}" /></svg>`;
}

function ensureAccountHistoryModalDom() {
    let ov = document.getElementById('bb-acc-history-overlay');
    if (ov) return ov;
    ov = document.createElement('div');
    ov.id = 'bb-acc-history-overlay';
    ov.className = 'hidden fixed inset-0 z-[290] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
    ov.innerHTML = `
        <div class="bg-gray-800 border border-gray-700 rounded-xl shadow-2xl max-w-md w-full max-h-[80vh] flex flex-col overflow-hidden">
            <div class="flex items-center justify-between px-4 py-3 border-b border-gray-700/80">
                <div>
                    <h3 id="bb-acc-hist-title" class="text-sm font-semibold text-white">Account History</h3>
                    <p id="bb-acc-hist-sub" class="text-[11px] text-gray-400"></p>
                </div>
                <button type="button" onclick="closeAccountHistoryModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
            </div>
            <div id="bb-acc-hist-list" class="flex-1 min-h-0 overflow-y-auto p-3 space-y-1.5"></div>
            <div class="px-4 py-2.5 border-t border-gray-700/80 bg-gray-900/40 flex justify-end">
                <button type="button" onclick="closeAccountHistoryModal()" class="px-3 py-1 rounded text-xs font-medium text-gray-300 hover:text-white bg-gray-700/70 hover:bg-gray-700 transition">Done</button>
            </div>
        </div>
    `;
    ov.addEventListener('click', (e) => { if (e.target === ov) closeAccountHistoryModal(); });
    document.body.appendChild(ov);
    return ov;
}

window.openAccountHistoryModal = function (accId) {
    const acc = accountsData.find(a => a.id === accId);
    if (!acc) return;
    const ov = ensureAccountHistoryModalDom();
    ov.dataset.accId = accId;
    document.getElementById('bb-acc-hist-title').textContent = `${acc.name || 'Account'} — Balance History`;
    document.getElementById('bb-acc-hist-sub').textContent = `${(acc.history || []).length} logged entries`;
    renderAccountHistoryModalList(acc);
    ov.classList.remove('hidden');
};

function renderAccountHistoryModalList(acc) {
    const list = document.getElementById('bb-acc-hist-list');
    if (!list) return;
    acc.history.sort((a, b) => new Date(b.date) - new Date(a.date));
    if (acc.history.length === 0) {
        list.innerHTML = `<div class="text-xs text-gray-500 italic text-center py-6">No balance entries logged yet.</div>`;
        return;
    }
    list.innerHTML = acc.history.map((h, idx) => `
        <div class="flex items-center gap-2 bg-gray-900/60 px-2.5 py-1.5 rounded border border-gray-700/50">
            <input type="text" value="${escapeHtml(h.date)}" onchange="updateAccountHistoryEntry('${acc.id}', ${idx}, 'date', this.value)"
                class="w-28 bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs font-mono text-gray-200 outline-none focus:border-brand-500">
            <div class="relative flex-1">
                <span class="absolute left-2 top-1 text-gray-500 text-xs">$</span>
                <input type="number" step="0.01" value="${h.balance}" onchange="updateAccountHistoryEntry('${acc.id}', ${idx}, 'balance', this.value)"
                    class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-5 pr-2 text-xs font-mono text-white outline-none focus:border-brand-500">
            </div>
            <button type="button" onclick="deleteAccountHistoryEntry('${acc.id}', ${idx})" class="text-gray-500 hover:text-rose-400 px-1 text-xs" title="Delete entry">✕</button>
        </div>
    `).join('');
}

window.updateAccountHistoryEntry = function (accId, idx, field, val) {
    const acc = accountsData.find(a => a.id === accId);
    if (!acc || !acc.history[idx]) return;
    if (field === 'balance') acc.history[idx].balance = parseFloat(val) || 0;
    else acc.history[idx].date = String(val || '').trim();
    renderAccountHistoryModalList(acc);
    renderAccounts();
    calculateAndUpdateUI();
};

window.deleteAccountHistoryEntry = function (accId, idx) {
    const acc = accountsData.find(a => a.id === accId);
    if (!acc || !acc.history[idx]) return;
    acc.history.splice(idx, 1);
    document.getElementById('bb-acc-hist-sub').textContent = `${acc.history.length} logged entries`;
    renderAccountHistoryModalList(acc);
    renderAccounts();
    calculateAndUpdateUI();
};

window.closeAccountHistoryModal = function () {
    const ov = document.getElementById('bb-acc-history-overlay');
    if (ov) ov.classList.add('hidden');
};

function renderAccounts() {
    const container = document.getElementById('accounts-list');
    if(!container) return;
    const savedScroll = captureScrollState();
    container.innerHTML = '';

    const taxDocCount = accountsData.filter(a => a.expectTaxDoc).length;
    const taxBadge = document.getElementById('accounts-tax-doc-badge');
    if (taxBadge) {
        taxBadge.classList.toggle('hidden', taxDocCount === 0);
        taxBadge.textContent = `Tax Docs: ${taxDocCount}`;
    }

    const filtered = accountsData.filter(a => {
        if (!accountSearchQuery) return true;
        const nameMatch = String(a.name || '').toLowerCase().includes(accountSearchQuery);
        const tagMatch = String(a.tag || '').toLowerCase().includes(accountSearchQuery);
        const taxMatch = a.expectTaxDoc && (`tax doc ${a.taxDocYear || ''}`.toLowerCase().includes(accountSearchQuery));
        return nameMatch || tagMatch || taxMatch;
    });

    const grouped = { checking: [], savings: [], retirement: [], untagged: [] };
    filtered.forEach(acc => {
        acc.history = Array.isArray(acc.history) ? acc.history : [];
        acc.history.sort((a, b) => new Date(b.date) - new Date(a.date));
        const key = normalizeAccountTagKey(acc.tag);
        grouped[key].push(acc);
    });

    const columnsToRender = [...ACCOUNT_TAG_COLUMNS];
    if (grouped.untagged.length > 0) {
        columnsToRender.push({
            key: 'untagged',
            label: 'Untagged',
            tagValue: '',
            headerColor: 'text-gray-400',
            badgeClass: 'text-gray-300 bg-gray-700/40 border-gray-600/40',
            addClass: ''
        });
    }

    const today = getTodayStr();
    const fmtBal = (n) => `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    columnsToRender.forEach(col => {
        const items = grouped[col.key] || [];
        const colTotal = items.reduce((sum, acc) => {
            const latest = acc.history.length > 0 ? Number(acc.history[0].balance || 0) : 0;
            return sum + (isNaN(latest) ? 0 : latest);
        }, 0);

        const colEl = document.createElement('div');
        colEl.className = 'bb-account-col flex flex-col gap-2 min-w-0 rounded-lg transition';
        colEl.dataset.accountCol = col.key;
        if (col.tagValue) {
            colEl.setAttribute('data-account-col-tag', col.tagValue);
        }

        const addBtnHtml = col.tagValue
            ? `<button type="button" onclick="addAccount('${col.tagValue}')" class="${col.addClass} px-2 py-0.5 rounded text-[11px] font-semibold transition whitespace-nowrap flex-shrink-0">+ Add</button>`
            : `<span class="text-[10px] text-gray-500 italic">Assign a tag</span>`;

        colEl.innerHTML = `
            <div class="flex items-center justify-between gap-2 pb-2 border-b border-gray-700/60">
                <div class="flex flex-col min-w-0 leading-tight">
                    <span class="text-[11px] font-bold uppercase tracking-wider ${col.headerColor}">${col.label}</span>
                    <span class="text-xs font-mono font-semibold text-gray-300 mt-0.5">${fmtBal(colTotal)}</span>
                </div>
                ${addBtnHtml}
            </div>
        `;

        const listWrap = document.createElement('div');
        listWrap.className = 'flex flex-col gap-2';

        if (items.length === 0) {
            listWrap.innerHTML = `<div class="text-[11px] text-gray-500 italic text-center py-4 rounded-lg border border-dashed border-gray-700/50">No ${col.label.toLowerCase()} accounts</div>`;
        } else {
            items.forEach(acc => {
                const current = acc.history.length > 0 ? acc.history[0] : null;
                const previous = acc.history.length > 1 ? acc.history[1] : null;

                const balFmt = current ? fmtBal(current.balance) : '$0.00';
                const dateStr = current ? `Logged: ${current.date}` : 'No history yet';

                let deltaHtml = '';
                if (current && previous) {
                    const delta = current.balance - previous.balance;
                    const isPos = delta >= 0;
                    const val = Math.abs(delta).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                    deltaHtml = `<span class="text-[10px] font-mono font-semibold ${isPos ? 'text-green-400' : 'text-red-400'}">${isPos ? '+' : '-'}$${val}</span>`;
                }

                const curKey = normalizeAccountTagKey(acc.tag);
                const tagSelectHtml = `
                    <select onchange="updateAccountTag('${acc.id}', this.value)"
                        class="bb-acc-tag-select text-[10px] font-semibold uppercase tracking-wide rounded px-1.5 py-0.5 border cursor-pointer outline-none ${col.badgeClass}"
                        title="Account category tag">
                        ${curKey === 'untagged' ? '<option value="" selected>Untagged</option>' : ''}
                        <option value="Checking" ${curKey === 'checking' ? 'selected' : ''}>Checking</option>
                        <option value="Savings" ${curKey === 'savings' ? 'selected' : ''}>Savings</option>
                        <option value="Retirement & Investment" ${curKey === 'retirement' ? 'selected' : ''}>Retire / Inv</option>
                    </select>
                `;

                const defaultTaxYear = (typeof ACTIVE_TAX_YEAR !== 'undefined' && ACTIVE_TAX_YEAR) ? String(ACTIVE_TAX_YEAR) : String(new Date().getFullYear());
                const curTaxYear = acc.taxDocYear ? String(acc.taxDocYear) : defaultTaxYear;
                const baseYr = parseInt(defaultTaxYear, 10) || new Date().getFullYear();
                const taxYears = Array.from(new Set([baseYr - 2, baseYr - 1, baseYr, baseYr + 1, baseYr + 2, parseInt(curTaxYear, 10) || baseYr].map(String))).sort();
                const taxDocHtml = acc.expectTaxDoc
                    ? `<div class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border border-amber-400/35 bg-amber-400/10 text-amber-300 text-[10px] font-semibold">
                            <span title="Expecting tax document">Tax Doc</span>
                            <select onchange="updateAccountTaxDocYear('${acc.id}', this.value)"
                                class="bb-acc-tag-select text-[10px] font-mono font-bold text-amber-200 rounded px-1 py-0 border border-amber-400/30 cursor-pointer outline-none"
                                title="Tax document year">
                                ${taxYears.map(yr => `<option value="${yr}" ${yr === curTaxYear ? 'selected' : ''}>${yr}</option>`).join('')}
                            </select>
                            <button type="button" onclick="toggleAccountTaxDoc('${acc.id}')" class="text-amber-300/70 hover:text-white leading-none px-0.5" title="Remove tax doc tag">×</button>
                       </div>`
                    : `<button type="button" onclick="toggleAccountTaxDoc('${acc.id}')"
                            class="text-[10px] font-medium text-gray-500 hover:text-amber-300 border border-dashed border-gray-700 hover:border-amber-400/40 rounded px-1.5 py-0.5 transition"
                            title="Tag this account as expecting a tax document (1099, 5498, etc.)">+ Tax Doc</button>`;

                const sparkSvg = buildAccountSparklineSvg(acc.history);
                const histBtnHtml = acc.history.length > 0
                    ? `<button type="button" onclick="openAccountHistoryModal('${acc.id}')" class="text-[10px] font-mono text-gray-400 hover:text-brand-300 underline decoration-dotted underline-offset-2 transition" title="View or edit balance history (${acc.history.length} entries)">${dateStr} (${acc.history.length})</button>`
                    : `<span class="text-gray-500 font-mono truncate">${dateStr}</span>`;

                const row = document.createElement('div');
                row.className = 'bg-gray-900/40 p-2.5 rounded-lg border border-gray-700/50 flex flex-col space-y-2 group min-w-0';
                row.setAttribute('data-acc-card-id', acc.id);

                row.innerHTML = `
                    <div class="flex items-center justify-between gap-2 w-full min-w-0">
                        <div class="flex items-center space-x-1 min-w-0 flex-1">
                            <span onpointerdown="startCardPointerDrag(event, 'account', '${acc.id}')" class="text-gray-500 hover:text-brand-300 cursor-grab active:cursor-grabbing select-none text-xs leading-none px-1 py-0.5 rounded hover:bg-gray-800/70" title="Drag to reorder or move column">⋮⋮</span>
                            <button onclick="deleteAccount('${acc.id}')" class="delete-action-btn text-gray-600 hover:text-red-400 opacity-75 lg:opacity-0 group-hover:opacity-100 transition px-0.5 flex-shrink-0" title="Delete account">
                                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                            </button>
                            <input type="text" id="acc-name-${acc.id}" value="${escapeHtml(acc.name)}"
                                oninput="updateAccountName('${acc.id}', this.value)"
                                class="bg-transparent font-medium text-white border-b border-transparent hover:border-gray-600 focus:border-brand-500 outline-none text-sm w-full min-w-0 placeholder-gray-600 truncate" placeholder="Account Name">
                        </div>
                        <div class="flex items-center gap-2 flex-shrink-0">
                            ${sparkSvg}
                            <div class="flex flex-col items-end">
                                <span class="font-mono text-gray-100 text-sm font-semibold">${balFmt}</span>
                                ${deltaHtml}
                            </div>
                        </div>
                    </div>

                    <div class="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-gray-400">
                        <div class="flex flex-wrap items-center gap-1.5">
                            ${tagSelectHtml}
                            ${taxDocHtml}
                        </div>
                        ${histBtnHtml}
                    </div>

                    <div class="flex items-center gap-1 w-full border-t border-gray-800/60 pt-2">
                        <div class="relative flex items-center flex-1 min-w-0">
                            <input type="text" id="acc-date-${acc.id}" value="${today}" placeholder="YYYY-MM-DD"
                                onchange="commitHybridDate(this)"
                                class="w-full min-w-0 bg-gray-800 border border-gray-700 rounded py-1 pl-1.5 pr-5 text-[11px] text-gray-300 font-mono focus:border-brand-500 outline-none" title="Type date (YYYY-MM-DD or MM/DD/YYYY) or click calendar">
                            <input type="date" value="${today}" tabindex="-1"
                                onchange="syncHybridDateFromPicker(this)"
                                class="sr-only pointer-events-none">
                            <button type="button" onclick="openHybridDatePicker(this)" class="absolute right-1 text-gray-400 hover:text-brand-300 p-0.5" title="Open date picker">
                                <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>
                            </button>
                        </div>
                        <div class="relative w-20 flex-shrink-0">
                            <span class="absolute left-1.5 top-1 text-gray-500 text-[11px]">$</span>
                            <input type="number" id="acc-bal-${acc.id}" class="w-full bg-gray-800 border border-gray-700 rounded py-1 pl-4 pr-1 text-[11px] text-gray-300 focus:border-brand-500 outline-none font-mono" placeholder="Bal">
                        </div>
                        <button onclick="logAccountBalance('${acc.id}')" class="bg-brand-600/20 hover:bg-brand-600/40 text-purple-400 border border-purple-500/30 px-2 py-1 rounded text-[11px] font-semibold transition whitespace-nowrap flex-shrink-0">Log</button>
                    </div>
                `;
                listWrap.appendChild(row);
            });
        }

        colEl.appendChild(listWrap);
        container.appendChild(colEl);
    });

    toggleBackgroundLocks(isBackgroundProcessActive);
    restoreScrollState(savedScroll);
}

function addAccount(defaultTag) {
    window.openSection('content-accounts', 'icon-accounts');
    clearSearch('account');
    const tag = (typeof defaultTag === 'string' && defaultTag.trim()) ? defaultTag.trim() : 'Checking';
    const newId = Date.now().toString();
    accountsData.unshift({ id: newId, name: 'Account', tag, history: [] });
    renderAccounts();
    calculateAndUpdateUI();
    requestAnimationFrame(() => {
        const nameEl = document.getElementById(`acc-name-${newId}`);
        if (nameEl) { nameEl.focus(); nameEl.select(); }
    });
}

function updateAccountTag(id, tag) {
    const acc = accountsData.find(a => a.id === id);
    if (acc) {
        acc.tag = tag;
        renderAccounts();
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

function toggleAccountTaxDoc(id) {
    const acc = accountsData.find(a => a.id === id);
    if (!acc) return;
    acc.expectTaxDoc = !acc.expectTaxDoc;
    if (acc.expectTaxDoc && !acc.taxDocYear) {
        acc.taxDocYear = (typeof ACTIVE_TAX_YEAR !== 'undefined' && ACTIVE_TAX_YEAR) ? String(ACTIVE_TAX_YEAR) : String(new Date().getFullYear());
    }
    renderAccounts();
    if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
}

function updateAccountTaxDocYear(id, year) {
    const acc = accountsData.find(a => a.id === id);
    if (!acc) return;
    acc.expectTaxDoc = true;
    acc.taxDocYear = String(year || '');
    renderAccounts();
    if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
}

function toggleAccountTaxDocFilter() {
    const input = document.getElementById('account-search');
    if (!input) return;
    if (accountSearchQuery === 'tax doc') {
        input.value = '';
        handleAccountSearch('');
    } else {
        window.openSection('content-accounts', 'icon-accounts');
        input.value = 'tax doc';
        handleAccountSearch('tax doc');
    }
}

function updateAccountName(id, name) {
    const acc = accountsData.find(a => a.id === id);
    if(acc) {
        acc.name = name;
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    }
}

function logAccountBalance(id) {
    const dateVal = document.getElementById(`acc-date-${id}`).value;
    const balVal = parseFloat(document.getElementById(`acc-bal-${id}`).value);

    if (dateVal && !isNaN(balVal)) {
        const acc = accountsData.find(a => a.id === id);
        if (acc) {
            const existing = acc.history.find(h => h.date === dateVal);
            if (existing) {
                existing.balance = balVal;
            } else {
                acc.history.push({ date: dateVal, balance: balVal });
            }
            document.getElementById(`acc-bal-${id}`).value = '';
            renderAccounts();
            calculateAndUpdateUI();
        }
    }
}

function deleteAccount(id) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    const idx = accountsData.findIndex(a => a.id === id);
    if (idx === -1) return;
    const removed = accountsData.splice(idx, 1)[0];
    renderAccounts();
    calculateAndUpdateUI();
    if (typeof showUndoToast === 'function') {
        showUndoToast(`Deleted account "${removed.name || 'Account'}"`, () => {
            accountsData.splice(Math.min(idx, accountsData.length), 0, removed);
            renderAccounts();
            calculateAndUpdateUI();
        });
    }
}

function renderLists() {
    const savedScroll = captureScrollState();
    ['needs', 'wants', 'debts', 'yearly'].forEach(category => {
        const container = document.getElementById(`${category}-list`);
        if(!container) return;
        container.innerHTML = '';

        const filtered = expenseData[category].filter(item => {
            if (!expenseSearchQuery) return true;
            const tagStr = (Array.isArray(item.tags) ? item.tags : []).join(' ').toLowerCase();
            return String(item.name || '').toLowerCase().includes(expenseSearchQuery) || tagStr.includes(expenseSearchQuery);
        });

        if (filtered.length === 0) {
            const emptyMsg = expenseSearchQuery
                ? 'No matching expenses.'
                : (category === 'debts' ? 'No monthly debts — nice!' : 'No items yet. Click + Add above.');
            container.innerHTML = `<div class="text-[11px] text-gray-500/80 italic py-3 px-2 text-center border border-dashed border-gray-800 rounded">${emptyMsg}</div>`;
            return;
        }

        filtered.forEach(item => {
            const hasTags = Array.isArray(item.tags) && item.tags.length > 0;
            const row = document.createElement('div');
            row.className = 'flex flex-col group bg-gray-900/40 rounded p-1 border border-transparent hover:border-gray-700/50';
            row.innerHTML = `
                <div class="flex items-center gap-1 min-w-0">
                    <div class="flex items-center gap-0.5 flex-shrink-0">
                        <button onclick="deleteItem('${category}', '${item.id}')" class="delete-action-btn text-gray-600 hover:text-red-400 opacity-75 lg:opacity-0 group-hover:opacity-100 transition p-0.5 flex-shrink-0" title="Delete">
                            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                        </button>
                        <button type="button" onclick="duplicateExpenseItem('${category}', '${item.id}')" class="text-gray-600 hover:text-brand-300 opacity-75 lg:opacity-0 group-hover:opacity-100 transition p-0.5 flex-shrink-0" title="Duplicate">
                            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg>
                        </button>
                        <button type="button" onclick="openTagPrompt('expense', '${item.id}', '${category}')" class="text-[10px] font-mono text-gray-600 hover:text-brand-300 opacity-75 lg:opacity-0 group-hover:opacity-100 transition px-0.5 flex-shrink-0" title="Add #tag">#</button>
                    </div>

                    <input type="text" value="${escapeHtml(item.name)}" title="${escapeHtml(item.name)}"
                        oninput="updateItem('${category}', '${item.id}', 'name', this.value)"
                        class="flex-1 min-w-[90px] bg-transparent border-none rounded px-1 text-xs text-gray-200 outline-none placeholder-gray-600" placeholder="Item">

                    ${category === 'yearly'
                        ? `<select onchange="updateItem('${category}', '${item.id}', 'renewalMonth', this.value)" class="bg-transparent text-[10px] text-gray-500 hover:text-gray-200 outline-none cursor-pointer flex-shrink-0 w-11" title="Renewal Month">
                            <option value="">Mo</option>
                            ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m, idx) => `<option value="${idx+1}" ${Number(item.renewalMonth) === idx+1 ? 'selected' : ''}>${m}</option>`).join('')}
                           </select>`
                        : `<input type="number" min="1" max="31" value="${item.dueDay || ''}" onchange="updateItem('${category}', '${item.id}', 'dueDay', this.value)" class="w-8 bg-transparent text-[10px] text-center text-gray-500 hover:text-gray-200 font-mono outline-none flex-shrink-0" placeholder="Day" title="Monthly Due Day (1-31)">`
                    }

                    <div class="relative w-20 flex-shrink-0">
                        <span class="absolute left-1.5 top-0.5 text-gray-500 text-xs">$</span>
                        <input type="number" step="0.01" value="${item.amount}"
                            oninput="updateItem('${category}', '${item.id}', 'amount', this.value)"
                            class="w-full bg-gray-800 border border-transparent focus:border-brand-500 rounded py-0.5 pl-4 pr-1 text-xs text-right text-gray-300 outline-none" placeholder="0">
                    </div>
                    ${typeof workHoursBadgeHtml === 'function' ? workHoursBadgeHtml(item.amount) : ''}
                </div>
                ${hasTags ? `<div class="flex flex-wrap items-center gap-1 pl-6 pt-1">${renderItemTagsHtml(item.tags, 'expense', item.id, category, false)}</div>` : ''}
            `;
            container.appendChild(row);
        });
    });
    toggleBackgroundLocks(isBackgroundProcessActive);
    restoreScrollState(savedScroll);
}

function updateItem(category, id, field, value) {
    const item = expenseData[category].find(i => i.id === id);
    if (item) {
        if (field === 'amount') {
            item[field] = parseFloat(value) || 0;
            calculateAndUpdateUI();
        } else if (field === 'dueDay' || field === 'renewalMonth') {
            const parsed = parseInt(value);
            item[field] = (!isNaN(parsed) && parsed > 0) ? parsed : null;
            if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
        } else {
            item[field] = value;
            if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
        }
        if (typeof renderUpcomingRenewals === 'function') renderUpcomingRenewals();
    }
}

function addItem(category) {
    window.openSection('content-expenses', 'icon-expenses');
    clearSearch('expense');
    expenseData[category].unshift({ id: Date.now().toString(), name: 'Item', amount: 0 });
    renderLists();
    calculateAndUpdateUI();
}

function deleteItem(category, id) {
    if (isBackgroundProcessActive) { alert("Action disabled while background processes are running."); return; }
    const list = expenseData[category];
    if (!list) return;
    const idx = list.findIndex(item => item.id === id);
    if (idx === -1) return;
    const removed = list.splice(idx, 1)[0];
    renderLists();
    calculateAndUpdateUI();
    if (typeof showUndoToast === 'function') {
        showUndoToast(`Deleted "${removed.name || 'Expense'}"`, () => {
            list.splice(Math.min(idx, list.length), 0, removed);
            renderLists();
            calculateAndUpdateUI();
        });
    }
}



function calculateAndUpdateUI() {
    if (!isInitializing) setSyncStatus("Typing...");

    const fmt = (num) => `$${num.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    const getVal = (id) => parseFloat(document.getElementById(id)?.value) || 0;
    const getStr = (id) => document.getElementById(id)?.value || "";

    const yearlySalary = getVal('yearly-salary');
    const stipend = getVal('stipend');

    let taxRate = getVal('tax-rate');
    if (taxRate > 100) {
        taxRate = 100;
        document.getElementById('tax-rate').value = 100;
    }

    const limit401k = getVal('limit-401k');
    const limitIra = getVal('limit-ira');

    const grossMonthly = yearlySalary / 12;
    const totalGrossMonthly = grossMonthly + stipend;

    let val401k = getVal('401k-value');
    let deduction401k = 0;
    if (getStr('401k-type') === "percentage") {
        if (val401k > 100) {
            val401k = 100;
            document.getElementById('401k-value').value = 100;
        }
        deduction401k = grossMonthly * (val401k / 100);
    } else {
        if (val401k > grossMonthly) {
            val401k = parseFloat(grossMonthly.toFixed(2));
            if (document.getElementById('401k-value').value != val401k) document.getElementById('401k-value').value = val401k;
        }
        deduction401k = val401k;
    }

    let valIra = getVal('ira-value');
    let iraType = getStr('ira-type');

    let iraDeduction = 0;
    let annualIra = 0;
    let rawAnnualIra = 0;

    let maxIraDollar = Math.max(0, grossMonthly - deduction401k);
    let maxIraPercent = grossMonthly > 0 ? (maxIraDollar / grossMonthly) * 100 : 0;

    if (iraType === "lumpsum") {
        rawAnnualIra = iraLumpSumsData
            .filter(item => (item.taxYear || ACTIVE_TAX_YEAR) === ACTIVE_TAX_YEAR)
            .reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
        annualIra = Math.min(rawAnnualIra, limitIra);

        iraDeduction = 0;

        const row = document.getElementById('ira-monthly-row');
        if (row) row.classList.add('hidden');

        const finRow = document.getElementById('ira-financial-row');
        if (finRow) finRow.classList.remove('hidden');

        const finLump = document.getElementById('financial-ira-lumpsum');
        if (finLump) finLump.textContent = `-${fmt(rawAnnualIra)}`;

    } else {
        if (iraType === "percentage") {
            if (valIra > maxIraPercent) {
                valIra = parseFloat(maxIraPercent.toFixed(2));
                if (document.getElementById('ira-value').value != valIra) document.getElementById('ira-value').value = valIra;
            }
            iraDeduction = grossMonthly * (valIra / 100);
        } else {
            if (valIra > maxIraDollar) {
                valIra = parseFloat(maxIraDollar.toFixed(2));
                if (document.getElementById('ira-value').value != valIra) document.getElementById('ira-value').value = valIra;
            }
            iraDeduction = valIra;
        }
        rawAnnualIra = iraDeduction * 12;
        annualIra = Math.min(rawAnnualIra, limitIra);

        const row = document.getElementById('ira-monthly-row');
        if (row) row.classList.remove('hidden');

        const finRow = document.getElementById('ira-financial-row');
        if (finRow) finRow.classList.add('hidden');
    }

    const taxCategory401k = getStr('401k-tax-type');
    const taxCategoryIra = getStr('ira-tax-type');

    let pretaxMonthlyDeductions = 0;
    let totalMonthlyDeductions = 0;
    (monthlyDeductionsData || []).forEach(d => {
        const amt = Math.max(0, parseFloat(d.amount) || 0);
        totalMonthlyDeductions += amt;
        if ((d.taxTreatment || 'pretax') === 'pretax') {
            pretaxMonthlyDeductions += amt;
        }
    });

    let taxableIncome = grossMonthly;
    if (taxCategory401k === "traditional") taxableIncome -= deduction401k;
    if (taxCategoryIra === "traditional") taxableIncome -= (annualIra / 12);
    taxableIncome -= pretaxMonthlyDeductions;
    taxableIncome = Math.max(0, taxableIncome);

    const taxes = taxableIncome * (taxRate / 100);

    const baselineNetIncome = Math.max(0, totalGrossMonthly - deduction401k - totalMonthlyDeductions - taxes);
    let valSavings = getVal('savings-value');
    let savingsDeduction = 0;
    let maxSavingsDollar = Math.max(0, baselineNetIncome - iraDeduction);
    let maxSavingsPercent = baselineNetIncome > 0 ? (maxSavingsDollar / baselineNetIncome) * 100 : 0;

    if (getStr('savings-type') === "percentage") {
        if (valSavings > maxSavingsPercent) {
            valSavings = parseFloat(maxSavingsPercent.toFixed(2));
            if (document.getElementById('savings-value').value != valSavings) document.getElementById('savings-value').value = valSavings;
        }
        savingsDeduction = baselineNetIncome * (valSavings / 100);
    } else {
        if (valSavings > maxSavingsDollar) {
            valSavings = parseFloat(maxSavingsDollar.toFixed(2));
            if (document.getElementById('savings-value').value != valSavings) document.getElementById('savings-value').value = valSavings;
        }
        savingsDeduction = valSavings;
    }

    const calcTotal = (list) => list.reduce((sum, item) => sum + item.amount, 0);
    const totalExpenses = calcTotal(expenseData.needs) + calcTotal(expenseData.wants) + calcTotal(expenseData.debts);
    const totalYearlyExpenses = calcTotal(expenseData.yearly);

    const baselineRemainingBalance = baselineNetIncome - iraDeduction - savingsDeduction - totalExpenses;

    const annual401k = deduction401k * 12;

    let excess401k = Math.max(0, annual401k - limit401k);
    let excessIra = Math.max(0, rawAnnualIra - limitIra);

    let excess401kTaxed = excess401k;
    if (taxCategory401k === "traditional") {
        excess401kTaxed = excess401k * (1 - (taxRate / 100));
    }

    let excessIraTaxed = excessIra;
    if (taxCategoryIra === "traditional") {
        excessIraTaxed = excessIra * (1 - (taxRate / 100));
    }

    let yearlyRemaining = (baselineRemainingBalance * 12) + excess401kTaxed;
    if (iraType === "lumpsum") {
        yearlyRemaining -= rawAnnualIra;
    } else {
        yearlyRemaining += excessIraTaxed;
    }

    yearlyRemaining -= totalYearlyExpenses;

    const cappedYearly401k = Math.min(annual401k, limit401k);
    const cappedYearlyIra = Math.min(annualIra, limitIra);

    let totalAccounts = 0;
    accountsData.forEach(acc => {
        if(acc.history.length > 0) {
            acc.history.sort((a, b) => new Date(b.date) - new Date(a.date));
            totalAccounts += acc.history[0].balance;
        }
    });

    let totalCreditCards = 0;
    creditCardsData.forEach(cc => {
        totalCreditCards += (cc.balance || 0);
    });

    let totalAssets = 0;
    physicalAssetsData.forEach(cat => {
        let catTotal = 0;

        cat.items.forEach(asset => {
            totalAssets += parseFloat(asset.value) || 0;
            catTotal += parseFloat(asset.value) || 0;
        });

        cat.subcategories.forEach(subcat => {
            let subCatTotal = 0;
            subcat.items.forEach(asset => {
                totalAssets += parseFloat(asset.value) || 0;
                subCatTotal += parseFloat(asset.value) || 0;
            });
            catTotal += subCatTotal;

            const subCatEl = document.getElementById(`subcat-total-${subcat.id}`);
            if (subCatEl) subCatEl.textContent = fmt(subCatTotal);
        });

        const catEl = document.getElementById(`cat-total-${cat.id}`);
        if (catEl) catEl.textContent = fmt(catTotal);
    });

    const totalNetWorth = totalAccounts + totalAssets - totalCreditCards;

    // --- DOM UPDATES ---
    document.getElementById('sum-gross').textContent = fmt(grossMonthly);
    document.getElementById('sum-stipend').textContent = `+${fmt(stipend)}`;
    document.getElementById('sum-taxes').textContent = `-${fmt(taxes)}`;
    document.getElementById('sum-401k').textContent = `-${fmt(deduction401k)}`;
    const sumDedEl = document.getElementById('sum-monthly-deductions');
    if (sumDedEl) sumDedEl.textContent = `-${fmt(totalMonthlyDeductions)}`;
    const yearDedEl = document.getElementById('year-monthly-deductions');
    if (yearDedEl) yearDedEl.textContent = `-${fmt(totalMonthlyDeductions * 12)}/yr`;
    const dedBadgeEl = document.getElementById('monthly-deductions-total-badge');
    if (dedBadgeEl) dedBadgeEl.textContent = `-${fmt(totalMonthlyDeductions)}/mo`;
    document.getElementById('sum-net').textContent = fmt(baselineNetIncome);
    document.getElementById('sum-ira').textContent = `-${fmt(iraDeduction)}`;
    document.getElementById('sum-savings').textContent = `-${fmt(savingsDeduction)}`;
    document.getElementById('sum-expenses').textContent = `-${fmt(totalExpenses)}`;

    const yearYearlyExpensesEl = document.getElementById('year-yearly-expenses');
    if (yearYearlyExpensesEl) {
        yearYearlyExpensesEl.textContent = `-${fmt(totalYearlyExpenses)}/yr`;
    }

    const remEl = document.getElementById('sum-remaining');
    remEl.textContent = fmt(baselineRemainingBalance);
    remEl.className = `text-sm font-bold tracking-tight ${baselineRemainingBalance < 0 ? 'text-red-400' : 'text-white'}`;

    document.getElementById('year-gross').textContent = `${fmt(grossMonthly * 12)}/yr`;
    document.getElementById('year-stipend').textContent = `+${fmt(stipend * 12)}/yr`;
    document.getElementById('year-taxes').textContent = `-${fmt(taxes * 12)}/yr`;
    document.getElementById('year-401k').textContent = `-${fmt(cappedYearly401k)}/yr`;
    document.getElementById('year-net').textContent = `${fmt(baselineNetIncome * 12)}/yr`;

    if (iraType === "lumpsum") {
        document.getElementById('year-ira').textContent = `-${fmt(rawAnnualIra)}/yr`;
    } else {
        document.getElementById('year-ira').textContent = `-${fmt(cappedYearlyIra)}/yr`;
    }

    document.getElementById('year-savings').textContent = `${fmt(savingsDeduction * 12)}/yr`;
    document.getElementById('year-expenses').textContent = `-${fmt(totalExpenses * 12)}/yr`;

    const yearlyBal = document.getElementById('sum-yearly-remaining');
    yearlyBal.textContent = fmt(yearlyRemaining);
    yearlyBal.className = `text-sm font-bold tracking-tight ${yearlyRemaining < 0 ? 'text-red-400' : 'text-indigo-400'}`;

    document.getElementById('sum-accounts-subtotal').textContent = fmt(totalAccounts);
    document.getElementById('sum-creditcards-subtotal').textContent = fmt(totalCreditCards);
    document.getElementById('sum-assets-subtotal').textContent = fmt(totalAssets);

    const netWorthBal = document.getElementById('sum-net-worth');
    netWorthBal.textContent = fmt(totalNetWorth);
    netWorthBal.className = `text-xs font-bold tracking-tight ${totalNetWorth < 0 ? 'text-red-400' : 'text-purple-400'}`;

    const rolloverAlert = document.getElementById('rollover-alert');
    if (excess401k > 0 || excessIra > 0) {
        rolloverAlert.classList.remove('hidden');
        document.getElementById('excess-401k-val').textContent = fmt(excess401k);
        document.getElementById('excess-ira-val').textContent = fmt(excessIra);
    } else {
        rolloverAlert.classList.add('hidden');
    }
    // --- QUICK CALCULATION WIDGET UPDATES ---
    const updateQuickCalc = (prefix) => {
        const qGross = document.getElementById(prefix + '-gross-monthly');
        const qTax = document.getElementById(prefix + '-annual-tax');
        const qDed = document.getElementById(prefix + '-deductions');
        const q401k = document.getElementById(prefix + '-401k-contrib');
        const qIra = document.getElementById(prefix + '-ira-contrib');
        const qSav = document.getElementById(prefix + '-savings-contrib');

        if (qGross) qGross.textContent = fmt(grossMonthly);
        if (qTax) qTax.textContent = `-${fmt(taxes * 12)}`;
        if (qDed) qDed.textContent = `-${fmt(totalMonthlyDeductions)} / -${fmt(totalMonthlyDeductions * 12)}`;
        if (q401k) q401k.textContent = `${fmt(deduction401k)} / ${fmt(cappedYearly401k)}`;
        if (qIra) {
            let iraMonthlyDisplay = iraType === 'lumpsum' ? 0 : iraDeduction;
            let iraAnnualDisplay = iraType === 'lumpsum' ? rawAnnualIra : cappedYearlyIra;
            qIra.textContent = `${fmt(iraMonthlyDisplay)} / ${fmt(iraAnnualDisplay)}`;
        }
        if (qSav) qSav.textContent = `${fmt(savingsDeduction)} / ${fmt(savingsDeduction * 12)}`;
    };

    updateQuickCalc('quick');
    updateQuickCalc('condensed');

    // --- CARD HEADER TOTALS UPDATES ---
    const needsSum = calcTotal(expenseData.needs);
    const wantsSum = calcTotal(expenseData.wants);
    const debtsSum = calcTotal(expenseData.debts);
    const yearlySum = calcTotal(expenseData.yearly);

    if (document.getElementById('subtotal-needs')) document.getElementById('subtotal-needs').textContent = fmt(needsSum);
if (document.getElementById('subtotal-wants')) document.getElementById('subtotal-wants').textContent = fmt(wantsSum);
if (document.getElementById('subtotal-debts')) document.getElementById('subtotal-debts').textContent = fmt(debtsSum);
if (document.getElementById('subtotal-yearly')) document.getElementById('subtotal-yearly').textContent = `${fmt(yearlySum)}/yr`;

if (document.getElementById('card-total-expenses')) document.getElementById('card-total-expenses').textContent = `${fmt(totalExpenses)}/mo`;
if (document.getElementById('inline-monthly-expenses')) document.getElementById('inline-monthly-expenses').textContent = `${fmt(totalExpenses)}/mo`;
if (document.getElementById('inline-yearly-expenses')) document.getElementById('inline-yearly-expenses').textContent = `${fmt(totalYearlyExpenses)}/yr`;

if (document.getElementById('card-total-accounts')) document.getElementById('card-total-accounts').textContent = fmt(totalAccounts);
if (document.getElementById('card-total-creditcards')) document.getElementById('card-total-creditcards').textContent = fmt(totalCreditCards);
if (document.getElementById('card-total-assets')) document.getElementById('card-total-assets').textContent = fmt(totalAssets);

    if (document.getElementById('card-total-accounts')) document.getElementById('card-total-accounts').textContent = fmt(totalAccounts);
    if (document.getElementById('card-total-creditcards')) document.getElementById('card-total-creditcards').textContent = fmt(totalCreditCards);
    if (document.getElementById('card-total-assets')) document.getElementById('card-total-assets').textContent = fmt(totalAssets);

    // --- TOP SECTION SNAPSHOT BANNER UPDATES ---

    if (document.getElementById('banner-expenses')) document.getElementById('banner-expenses').textContent = `${fmt(totalExpenses)}/mo`;
    if (document.getElementById('banner-yearly')) document.getElementById('banner-yearly').textContent = `${fmt(yearlySum)}/yr`;
    if (document.getElementById('banner-accounts')) document.getElementById('banner-accounts').textContent = fmt(totalAccounts);
    if (document.getElementById('banner-credit')) document.getElementById('banner-credit').textContent = fmt(totalCreditCards);
    if (document.getElementById('banner-assets')) document.getElementById('banner-assets').textContent = fmt(totalAssets);
    if (typeof renderAllTagFilterChips === 'function') renderAllTagFilterChips();

    // --- RETIREMENT PROJECTIONS (Instant Frontend Calculation) ---
    const retCurrentAge = parseInt(document.getElementById('ret-current-age')?.value) || 30;
    const retTargetAge = parseInt(document.getElementById('ret-target-age')?.value) || 65;
    const retReturnRate401k = parseFloat(document.getElementById('ret-return-rate-401k')?.value) || 7.0;
    const retReturnRateIra = parseFloat(document.getElementById('ret-return-rate-ira')?.value) || 7.0;
    const retStart401k = parseFloat(document.getElementById('ret-start-401k')?.value) || 0;
    const retStartIra = parseFloat(document.getElementById('ret-start-ira')?.value) || 0;

    let retEmpMatchLimitEl = document.getElementById('ret-employer-match-limit');
    let retEmployerMatchLimit = parseFloat(retEmpMatchLimitEl?.value) || 0;
    if (retEmployerMatchLimit > 100) {
        retEmployerMatchLimit = 100;
        if (retEmpMatchLimitEl) retEmpMatchLimitEl.value = 100;
    }
    const retEmployerMatchRate = parseFloat(document.getElementById('ret-employer-match-rate')?.value) || 0;
    const retIraMatchRate = Math.max(0, parseFloat(document.getElementById('ret-ira-match-rate')?.value) || 0);

    // Update live annual 401k & IRA match badges (Income & Cash Flow Statement)
    const empMatchRatePct = Math.max(0, parseFloat(document.getElementById('401k-match-rate')?.value ?? retEmployerMatchRate) || 0);
    const empMatchLimitPct = Math.min(100, Math.max(0, parseFloat(document.getElementById('401k-match-limit')?.value ?? retEmployerMatchLimit) || 0));
    const annual401kEligible = Math.min(deduction401k * 12.0, limit401k);
    const annual401kMatchCap = (grossMonthly * 12.0) * (empMatchLimitPct / 100.0);
    const annual401kMatchVal = Math.min(annual401kEligible, annual401kMatchCap) * (empMatchRatePct / 100.0);
    const k401MatchBadge = document.getElementById('401k-match-annual-badge');
    if (k401MatchBadge) {
        k401MatchBadge.textContent = `+${fmt(annual401kMatchVal)}/yr`;
        k401MatchBadge.classList.toggle('hidden', annual401kMatchVal <= 0);
    }
    const year401kMatchEl = document.getElementById('year-401k-match');
    if (year401kMatchEl) {
        year401kMatchEl.textContent = `+${fmt(annual401kMatchVal)}/yr match`;
        year401kMatchEl.classList.toggle('hidden', annual401kMatchVal <= 0);
    }

    const iraMatchInputPct = Math.max(0, parseFloat(document.getElementById('ira-match-rate')?.value) || 0);
    const iraEligibleAnnual = Math.min(rawAnnualIra, limitIra);
    const iraMatchAnnualVal = iraEligibleAnnual * (iraMatchInputPct / 100.0);
    const iraMatchBadge = document.getElementById('ira-match-annual-badge');
    if (iraMatchBadge) {
        iraMatchBadge.textContent = `+${fmt(iraMatchAnnualVal)}/yr`;
        iraMatchBadge.classList.toggle('hidden', iraMatchAnnualVal <= 0);
    }
    const yearIraMatchEl = document.getElementById('year-ira-match');
    if (yearIraMatchEl) {
        yearIraMatchEl.textContent = `+${fmt(iraMatchAnnualVal)}/yr match`;
        yearIraMatchEl.classList.toggle('hidden', iraMatchAnnualVal <= 0);
    }

    const retEnableGrowth = document.getElementById('ret-enable-growth')?.checked || false;
    const retSalaryGrowth = parseFloat(document.getElementById('ret-salary-growth')?.value) || 2.0;

    let retCurrentSalary = parseFloat(document.getElementById('ret-current-salary')?.value) || 0;
    let baseSalary = (retCurrentSalary === 0) ? (grossMonthly * 12.0) : retCurrentSalary;

    let ret401kContribEl = document.getElementById('ret-401k-contrib');
    let ret401kContrib = parseFloat(ret401kContribEl?.value) || 0;
    const ret401kType = document.getElementById('ret-401k-type')?.value || 'percentage';
    const ret401kFreq = document.getElementById('ret-401k-freq')?.value || 'monthly';

    let retIraContribEl = document.getElementById('ret-ira-contrib');
    let retIraContrib = parseFloat(retIraContribEl?.value) || 0;
    const retIraType = document.getElementById('ret-ira-type')?.value || 'flat';
    const retIraFreq = document.getElementById('ret-ira-freq')?.value || 'yearly';

    const getPeriods = (f) => {
        if (f === 'weekly') return 52;
        if (f === 'biweekly') return 26;
        if (f === 'yearly') return 1;
        return 12;
    };

    const p401k = getPeriods(ret401kFreq);
    const pIra = getPeriods(retIraFreq);

    // UI Validations
    if (ret401kType === 'percentage' && ret401kContrib > 100) {
        ret401kContrib = 100;
        if (ret401kContribEl) ret401kContribEl.value = 100;
    } else if (ret401kType === 'flat') {
        let max401kFlat = parseFloat((baseSalary / p401k).toFixed(2));
        if (ret401kContrib > max401kFlat) {
            ret401kContrib = max401kFlat;
            if (ret401kContribEl) ret401kContribEl.value = max401kFlat;
        }
    }

    if (retIraType === 'percentage' && retIraContrib > 100) {
        retIraContrib = 100;
        if (retIraContribEl) retIraContribEl.value = 100;
    } else if (retIraType === 'flat') {
        let maxIraFlat = parseFloat((baseSalary / pIra).toFixed(2));
        if (retIraContrib > maxIraFlat) {
            retIraContrib = maxIraFlat;
            if (retIraContribEl) retIraContribEl.value = maxIraFlat;
        }
    }

    const getAnnualAmount = (contrib, type, freq) => {
        let p = getPeriods(freq);
        if (type === 'percentage') {
            return (baseSalary * (Math.min(contrib, 100) / 100.0));
        } else {
            return contrib * p;
        }
    };

    let annual401kTotal = getAnnualAmount(ret401kContrib, ret401kType, ret401kFreq);
    let annualIraTotal = getAnnualAmount(retIraContrib, retIraType, retIraFreq);

    if (annual401kTotal + annualIraTotal > baseSalary) {
        let allowedIraAnnual = Math.max(0, baseSalary - annual401kTotal);
        if (retIraType === 'percentage') {
            retIraContrib = baseSalary > 0 ? (allowedIraAnnual / baseSalary) * 100 : 0;
            if (retIraContribEl) retIraContribEl.value = parseFloat(retIraContrib.toFixed(2));
        } else {
            retIraContrib = parseFloat((allowedIraAnnual / pIra).toFixed(2));
            if (retIraContribEl) retIraContribEl.value = retIraContrib;
        }
    }

    // Show from starting age up to target age - 1 (inclusive of starting year)
    const yearsToGrow = Math.max(0, (retTargetAge - 1) - retCurrentAge);
    const annualReturnDec401k = retReturnRate401k / 100.0;
    const annualReturnDecIra = retReturnRateIra / 100.0;

    let fv401k = retStart401k;
    let fvIra = retStartIra;

    let cum401kEmployee = retStart401k;
    let cum401kEmployer = 0.0;
    let cumIra = retStartIra;
    let cumIraMatch = 0.0;

    let currentSalaryProj = baseSalary;
    const growthRate = retEnableGrowth ? (retSalaryGrowth / 100.0) : 0.0;

    const r401k = p401k > 0 ? annualReturnDec401k / p401k : 0;
    const rIra = pIra > 0 ? annualReturnDecIra / pIra : 0;

    let instantTimeline = [];

    for (let yr = 0; yr <= yearsToGrow; yr++) {
        let gross401kInterval = currentSalaryProj / p401k;
        let annualMatchLimit = currentSalaryProj * (retEmployerMatchLimit / 100.0);
        let intervalMatchLimit = annualMatchLimit / p401k;

        // Reset the IRS allowed limits at the start of each year
        let remaining401kLimit = limit401k;
        let remainingIraLimit = limitIra;

        for (let i = 0; i < p401k; i++) {
            let m401k = (ret401kType === "percentage")
                ? gross401kInterval * (Math.min(ret401kContrib, 100) / 100.0)
                : Math.min(ret401kContrib, gross401kInterval);

            // Cap the contribution to whatever is left in the annual limit
            m401k = Math.min(m401k, remaining401kLimit);
            remaining401kLimit -= m401k;

            let mMatch = Math.min(m401k, intervalMatchLimit) * (retEmployerMatchRate / 100.0);

            cum401kEmployee += m401k;
            cum401kEmployer += mMatch;
            fv401k = (fv401k + m401k + mMatch) * (1 + r401k);
        }

        let grossIraInterval = currentSalaryProj / pIra;
        let yearIraContrib = 0.0;
        for (let i = 0; i < pIra; i++) {
            let mIra = (retIraType === "percentage")
                ? grossIraInterval * (Math.min(retIraContrib, 100) / 100.0)
                : Math.min(retIraContrib, grossIraInterval);

            // Cap the contribution to whatever is left in the annual limit
            mIra = Math.min(mIra, remainingIraLimit);
            remainingIraLimit -= mIra;

            yearIraContrib += mIra;
            cumIra += mIra;
            fvIra = (fvIra + mIra) * (1 + rIra);
        }
        // Per-year IRA contribution match (does not count against IRS annual limit)
        let yearIraMatch = yearIraContrib * (retIraMatchRate / 100.0);
        cumIraMatch += yearIraMatch;
        fvIra += yearIraMatch;

        let totalBal = fv401k + fvIra;
        let returns401k = Math.max(0, fv401k - cum401kEmployee - cum401kEmployer);
        let returnsIra = Math.max(0, fvIra - cumIra - cumIraMatch);

        instantTimeline.push({
            age: retCurrentAge + yr,
            balance_401k: fv401k,
            balance_ira: fvIra,
            total: totalBal,
            employee_401k: cum401kEmployee,
            employer_401k: cum401kEmployer,
            ira_contrib: cumIra,
            ira_match: cumIraMatch,
            returns_401k: returns401k,
            returns_ira: returnsIra
        });

        currentSalaryProj *= (1 + growthRate);
    }

    const el401 = document.getElementById('proj-val-401k');
    const elIra = document.getElementById('proj-val-ira');
    const elTot = document.getElementById('proj-val-total');

    if (el401) el401.textContent = fmt(fv401k);
    if (elIra) elIra.textContent = fmt(fvIra);
    if (elTot) elTot.textContent = fmt(fv401k + fvIra);

    updateRetirementChart(instantTimeline);

    renderPurchaseTotals();
    updateNetWorthChart();

    if (!isInitializing && safeToSync) {
        scheduleBackgroundSync();
    }
}

window.syncIraMatchRate = function (sourceId) {
    const src = document.getElementById(sourceId);
    if (!src) return;
    const otherId = sourceId === 'ira-match-rate' ? 'ret-ira-match-rate' : 'ira-match-rate';
    const other = document.getElementById(otherId);
    if (other) other.value = src.value;
    calculateAndUpdateUI();
};

window.sync401kMatchInputs = function (sourceId) {
    const src = document.getElementById(sourceId);
    if (!src) return;
    const pairs = {
        '401k-match-rate': 'ret-employer-match-rate',
        'ret-employer-match-rate': '401k-match-rate',
        '401k-match-limit': 'ret-employer-match-limit',
        'ret-employer-match-limit': '401k-match-limit'
    };
    const otherId = pairs[sourceId];
    const other = otherId ? document.getElementById(otherId) : null;
    if (other) other.value = src.value;
    calculateAndUpdateUI();
};

// --- GLOBAL INPUT EVENT LISTENER ---
// Replaces the old `#input-container` listener so inputs in the right sidebar (Retirement Projections) also trigger reactive updates instantly.
document.addEventListener('input', (e) => {
    // Ignore preview-only sandboxes, bulk checkboxes, and modal search inputs
    if (e.target && (
        (e.target.classList && e.target.classList.contains('bb-bulk-cb')) ||
        (e.target.closest && e.target.closest('#bb-ret-sandbox, #bb-debt-planner, #bb-savings-goals-card, #bb-cmd-overlay, #bb-attach-overlay, #bb-convert-pur-overlay'))
    )) return;

    // Ignore input events from specific elements that handle their own states
    if(e.target.id && (
        e.target.id.startsWith('acc-date') ||
        e.target.id.startsWith('acc-bal') ||
        e.target.id.startsWith('pur-date') ||
        e.target.id.startsWith('cc-') ||
        e.target.id.endsWith('-search') ||
        e.target.id === 'auth-password' ||
        e.target.id.startsWith('cp-')
    )) return;

    // Ignore file uploads & text-only inputs (each text input schedules its own lightweight background sync)
    if (e.target.type === 'file' || e.target.type === 'text') return;

    if (e.target.id === 'tax-rate' && e.target.value > 100) e.target.value = 100;

    if (e.target.id === 'limit-401k' || e.target.id === 'limit-ira') {
        if (!limitsData[ACTIVE_TAX_YEAR]) {
            limitsData[ACTIVE_TAX_YEAR] = { '401k': 24500, 'ira': 7500 };
        }
        limitsData[ACTIVE_TAX_YEAR]['401k'] = parseFloat(document.getElementById('limit-401k').value) || 0;
        limitsData[ACTIVE_TAX_YEAR].ira = parseFloat(document.getElementById('limit-ira').value) || 0;
    }

    const fields = ['401k', 'ira', 'savings'];
    const activeId = e.target.id || '';

    if (fields.some(f => activeId === `${f}-value` || activeId === `${f}-type`)) {
        let activeValEl = null;

        if (activeId.endsWith('-value') && document.getElementById(activeId.replace('-value', '-type')).value === 'percentage') {
            activeValEl = e.target;
        } else if (activeId.endsWith('-type') && e.target.value === 'percentage') {
            activeValEl = document.getElementById(activeId.replace('-type', '-value'));
        }

        if (activeValEl) {
            let otherSum = 0;
            fields.forEach(f => {
                const valEl = document.getElementById(`${f}-value`);
                const typeEl = document.getElementById(`${f}-type`);
                if (typeEl && typeEl.value === 'percentage' && valEl && valEl.id !== activeValEl.id) {
                    otherSum += (parseFloat(valEl.value) || 0);
                }
            });

            let currentVal = parseFloat(activeValEl.value) || 0;
            if (otherSum + currentVal > 100) {
                activeValEl.value = Math.max(0, 100 - otherSum);
            }
        }
    }

    calculateAndUpdateUI();
});

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', checkAuthentication);
} else {
    checkAuthentication();
}

window.toggleSection = function(contentId, iconId) {
    const content = document.getElementById(contentId);
    const icon = document.getElementById(iconId);
    const summary = document.getElementById(contentId + '-summary');
    const shortName = contentId.replace('content-', '');
    const headerTotals = document.getElementById('header-totals-' + shortName);
    if (!content || !icon) return;

    if (content.classList.contains('hidden')) {
        content.classList.remove('hidden');
        icon.classList.remove('-rotate-90');
        if (summary) summary.classList.add('hidden');
        if (headerTotals) headerTotals.classList.add('hidden');
    } else {
        content.classList.add('hidden');
        icon.classList.add('-rotate-90');
        if (summary) summary.classList.remove('hidden');
        if (headerTotals) headerTotals.classList.remove('hidden');
    }
};

window.openSection = function(contentId, iconId) {
    const content = document.getElementById(contentId);
    const icon = document.getElementById(iconId);
    const summary = document.getElementById(contentId + '-summary');
    if (!content || !icon) return;

    if (content.classList.contains('hidden')) {
        content.classList.remove('hidden');
        icon.classList.remove('-rotate-90');
        if (summary) summary.classList.add('hidden');
    }
};

// --- LOGOUT REWRITE FIX ---
async function logoutApp() {
    // Flush any pending data syncs before destroying the session
    if (typeof syncTimeout !== 'undefined' && syncTimeout) {
        clearTimeout(syncTimeout);
        if (typeof forceSync === 'function') {
            setSyncStatus("Saving changes...");
            await forceSync();
        }
    }

    const sessionId = localStorage.getItem('budget_session_id');
    if (sessionId) {
        try {
            await fetch(`/api/auth/sessions/${sessionId}`, {
                method: 'DELETE',
                headers: { 'X-Session-ID': sessionId }
            });
        } catch(e) {}
    }
    localStorage.removeItem('budget_session_id');
    window.location.reload();
}

// --- PROFILE SWITCH FIX ---
async function switchBudgetProfile(profileName) {
    if (isBackgroundProcessActive || isUiGloballyLocked) { alert("Cannot switch profiles while tasks are running."); return; }
    if (!profileName) return;

    if (typeof syncTimeout !== 'undefined' && syncTimeout) {
        clearTimeout(syncTimeout);
        if (typeof forceSync === 'function') await forceSync();
    }

    setSyncStatus("Switching profile...");
    try {
        const res = await apiFetch('/api/configs/switch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ profile: profileName })
        });
        const data = await res.json();
        if (data.status === 'success') {
            setSyncStatus("Profile Switched");
            isInitializing = true;
            initializeApplication();
        } else {
            setSyncStatus("Switch Failed", true);
        }
    } catch (e) {
        setSyncStatus("Switch Error", true);
    }
}

// --- PROFILE CREATE FIX ---
async function promptCreateProfile() {
    if (isBackgroundProcessActive || isUiGloballyLocked) { alert("Settings are locked during tasks."); return; }
    const profileName = prompt("Enter a name for the new budget profile (e.g. personal, business, 2026):");
    if (!profileName || !profileName.trim()) return;

    if (typeof syncTimeout !== 'undefined' && syncTimeout) {
        clearTimeout(syncTimeout);
        if (typeof forceSync === 'function') await forceSync();
    }

    setSyncStatus("Creating profile...");
    try {
        const res = await apiFetch('/api/configs/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ profile: profileName.trim() })
        });
        const data = await res.json();
        if (data.status === 'success') {
            setSyncStatus("Profile Created");
            loadConfigProfiles();
            isInitializing = true;
            initializeApplication();
        } else {
            alert(data.detail || "Failed to create profile.");
            setSyncStatus("Creation Failed", true);
        }
    } catch (e) {
        setSyncStatus("Creation Error", true);
    }
}

// --- ACTIVE SESSIONS INLINE & MODAL LOGIC ---

async function loadInlineSessions() {
    const list = document.getElementById('inline-sessions-list');
    if (!list) return;

    list.innerHTML = '<div class="text-xs text-gray-500 italic p-2 text-center border border-gray-700/50 rounded bg-gray-900/40">Loading sessions...</div>';

    try {
        const res = await apiFetch('/api/auth/sessions');
        const data = await res.json();
        renderSessionsList(data.sessions, 'inline-sessions-list');
    } catch (e) {
        console.error("Failed to load inline sessions", e);
        list.innerHTML = '<div class="text-xs text-red-400 p-2 text-center border border-red-900/50 rounded bg-gray-900/40">Failed to load sessions.</div>';
    }
}

function renderSessionsList(sessions, containerId) {
    const list = document.getElementById(containerId);
    if (!list) return;

    list.innerHTML = '';

    sessions.forEach(s => {
        const createdDate = new Date(s.created_at * 1000).toLocaleString();
        const expDate = new Date(s.expires_at * 1000).toLocaleString();

        const row = document.createElement('div');
        row.className = `p-3 rounded-xl border ${s.is_current ? 'border-brand-500/50 bg-brand-500/10' : 'border-gray-700 bg-gray-900/30'} flex flex-col space-y-2`;

        row.innerHTML = `
            <div class="flex flex-col space-y-1">
                <span class="text-xs font-mono font-semibold text-gray-200 break-all leading-relaxed">
                    ${s.user_agent}
                    ${s.is_current ? '<span class="text-[9px] bg-brand-500/20 text-brand-400 px-1.5 py-0.5 rounded ml-1 uppercase tracking-widest font-bold inline-block">This Device</span>' : ''}
                </span>
                <span class="text-[11px] text-gray-400">Logged In: ${createdDate}</span>
                <span class="text-[11px] text-gray-400">Expires: ${expDate}</span>
            </div>
            ${!s.is_current ? `<div class="pt-2 border-t border-gray-700/60 flex justify-end"><button onclick="revokeSession('${s.id}')" class="w-full sm:w-auto text-[10px] font-bold uppercase tracking-wider bg-red-600/10 hover:bg-red-600 text-red-400 hover:text-white border border-red-500/30 px-3 py-1.5 rounded transition">Revoke Access</button></div>` : ''}
        `;
        list.appendChild(row);
    });
}

function renderSessions(sessions, forceRender = false) {
    const newJson = JSON.stringify(sessions);
    if (!forceRender && newJson === currentSessionsJson) return;
    currentSessionsJson = newJson;
    renderSessionsList(sessions, 'sessions-list');
}

async function revokeSession(id) {
    try {
        const res = await apiFetch(`/api/auth/sessions/${id}`, { method: 'DELETE' });
        if (res.ok) {
            // Refresh modal if it is open
            const overlay = document.getElementById('sessions-overlay');
            if (overlay && !overlay.classList.contains('hidden')) {
                const refreshRes = await apiFetch('/api/auth/sessions');
                const data = await refreshRes.json();
                renderSessions(data.sessions, true);
            }

            // Refresh inline list if settings are open
            const settingsSection = document.getElementById('section-settings');
            if (settingsSection && !settingsSection.classList.contains('hidden')) {
                loadInlineSessions();
            }
        }
    } catch (e) {
        console.error("Failed to revoke session", e);
    }
}


// --- TAX RATE RETRIEVER MODAL (PER TAX YEAR, RUST-POWERED) ---
const BB_US_STATES = [
    ['NONE', 'Federal Only (No State Tax)'],
    ['AL', 'Alabama'], ['AK', 'Alaska (0%)'], ['AZ', 'Arizona'], ['AR', 'Arkansas'],
    ['CA', 'California'], ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'],
    ['DC', 'District of Columbia'], ['FL', 'Florida (0%)'], ['GA', 'Georgia'], ['HI', 'Hawaii'],
    ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'],
    ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'],
    ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'],
    ['MS', 'Mississippi'], ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'],
    ['NV', 'Nevada (0%)'], ['NH', 'New Hampshire (0%)'], ['NJ', 'New Jersey'], ['NM', 'New Mexico'],
    ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'],
    ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'],
    ['SC', 'South Carolina'], ['SD', 'South Dakota (0%)'], ['TN', 'Tennessee (0%)'], ['TX', 'Texas (0%)'],
    ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington (0%)'],
    ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming (0%)']
];

let lastRetrievedTaxEstimate = null;

function loadTaxEstimatorPrefs() {
    try {
        const raw = localStorage.getItem('bb_tax_estimator_prefs');
        if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { filingStatus: 'single', stateCode: 'NONE', includeFica: true, localTaxRate: 0 };
}

function saveTaxEstimatorPrefs(prefs) {
    try { localStorage.setItem('bb_tax_estimator_prefs', JSON.stringify(prefs)); } catch (_) {}
}

function computeCurrentAnnualPretax() {
    const salary = parseFloat(document.getElementById('yearly-salary')?.value) || 0;
    const grossMo = salary / 12;
    let pretaxMonthly = 0;

    // Traditional 401(k)
    const val401k = Math.max(0, parseFloat(document.getElementById('401k-value')?.value) || 0);
    if (document.getElementById('401k-tax-type')?.value === 'traditional') {
        const isPct = document.getElementById('401k-type')?.value === 'percentage';
        pretaxMonthly += isPct ? grossMo * (val401k / 100) : Math.min(val401k, grossMo);
    }

    // Traditional IRA
    const iraType = document.getElementById('ira-type')?.value || 'flat';
    if (document.getElementById('ira-tax-type')?.value === 'traditional') {
        if (iraType === 'lumpsum') {
            const yr = String(document.getElementById('active-tax-year')?.value || ACTIVE_TAX_YEAR || '2026');
            const rawSum = (iraLumpSumsData || []).filter(x => String(x.taxYear) === yr).reduce((s, x) => s + (parseFloat(x.amount) || 0), 0);
            const cap = parseFloat(document.getElementById('limit-ira')?.value) || 7500;
            pretaxMonthly += Math.min(rawSum, cap) / 12;
        } else {
            const valIra = Math.max(0, parseFloat(document.getElementById('ira-value')?.value) || 0);
            const mo = iraType === 'percentage' ? grossMo * (valIra / 100) : valIra;
            const cap = parseFloat(document.getElementById('limit-ira')?.value) || 7500;
            pretaxMonthly += Math.min(mo * 12, cap) / 12;
        }
    }

    // Pre-Tax Monthly Deductions
    (monthlyDeductionsData || []).forEach(d => {
        if ((d.taxTreatment || 'pretax') === 'pretax') {
            pretaxMonthly += Math.max(0, parseFloat(d.amount) || 0);
        }
    });

    return Math.min(salary, pretaxMonthly * 12);
}

function ensureTaxRateModalDom() {
    let overlay = document.getElementById('bb-tax-rate-overlay');
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'bb-tax-rate-overlay';
    overlay.className = 'hidden fixed inset-0 z-[290] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
    const stateOpts = BB_US_STATES.map(([code, name]) => `<option value="${code}">${name}</option>`).join('');
    overlay.innerHTML = `
        <div class="bg-gray-800 border border-gray-700 rounded-xl shadow-2xl max-w-lg w-full overflow-hidden flex flex-col">
            <div class="flex items-center justify-between px-5 py-3.5 border-b border-gray-700/80">
                <div>
                    <h3 class="text-base font-semibold text-white">Retrieve Tax Rates</h3>
                    <p id="bb-tax-source-label" class="text-[11px] text-gray-400 mt-0.5">Official IRS Federal, FICA & State Tables</p>
                </div>
                <button type="button" onclick="closeTaxRateModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm" title="Close (Esc)">✕</button>
            </div>
            <div class="p-5 space-y-4">
                <div class="grid grid-cols-2 gap-3">
                    <div>
                        <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Tax Year</label>
                        <select id="bb-tax-year" onchange="refreshTaxRateEstimate()" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2 text-xs text-white font-mono outline-none cursor-pointer">
                            <option value="2024">2024</option>
                            <option value="2025">2025</option>
                            <option value="2026">2026</option>
                        </select>
                    </div>
                    <div>
                        <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Filing Status</label>
                        <select id="bb-tax-status" onchange="refreshTaxRateEstimate()" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2 text-xs text-white outline-none cursor-pointer">
                            <option value="single">Single</option>
                            <option value="mfj">Married Filing Jointly</option>
                            <option value="hoh">Head of Household</option>
                            <option value="mfs">Married Filing Separately</option>
                        </select>
                    </div>
                </div>

                <div class="grid grid-cols-2 gap-3">
                    <div>
                        <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">State</label>
                        <select id="bb-tax-state" onchange="refreshTaxRateEstimate()" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2 text-xs text-white outline-none cursor-pointer">
                            ${stateOpts}
                        </select>
                    </div>
                    <div>
                        <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Local / City Tax (%)</label>
                        <input type="number" id="bb-tax-local" step="0.01" min="0" max="20" value="0" oninput="refreshTaxRateEstimate()" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2 text-xs font-mono text-white outline-none">
                    </div>
                </div>

                <label class="flex items-center gap-2 text-xs text-gray-300 cursor-pointer select-none">
                    <input type="checkbox" id="bb-tax-fica" checked onchange="refreshTaxRateEstimate()" class="rounded border-gray-600 bg-gray-900 text-brand-500">
                    <span>Include FICA payroll taxes (Social Security 6.2% + Medicare 1.45%)</span>
                </label>

                <div id="bb-tax-breakdown" class="bg-gray-900/70 border border-gray-700/70 rounded-lg p-3.5 space-y-2 text-xs">
                    <div class="text-gray-400 text-center py-2">Calculating tax rates...</div>
                </div>
            </div>
            <div class="px-5 py-3 border-t border-gray-700/80 bg-gray-900/40 flex items-center justify-end gap-2">
                <button type="button" onclick="closeTaxRateModal()" class="px-3 py-1.5 rounded text-xs font-medium text-gray-300 hover:text-white bg-gray-700/70 hover:bg-gray-700 transition">Cancel</button>
                <button type="button" id="bb-tax-apply-btn" onclick="applyRetrievedTaxRate()" class="px-3.5 py-1.5 rounded text-xs font-semibold text-white bg-brand-600 hover:bg-brand-500 transition shadow">Apply Rate</button>
            </div>
        </div>
    `;
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeTaxRateModal();
    });
    document.body.appendChild(overlay);
    return overlay;
}

window.openTaxRateModal = function () {
    const overlay = ensureTaxRateModalDom();
    const prefs = loadTaxEstimatorPrefs();
    const activeYr = String(document.getElementById('active-tax-year')?.value || ACTIVE_TAX_YEAR || '2026');
    const yrSel = document.getElementById('bb-tax-year');
    if (yrSel) {
        if (!Array.from(yrSel.options).some(o => o.value === activeYr)) {
            const opt = document.createElement('option');
            opt.value = activeYr;
            opt.textContent = activeYr;
            yrSel.appendChild(opt);
        }
        yrSel.value = activeYr;
    }
    const stSel = document.getElementById('bb-tax-status');
    if (stSel) stSel.value = prefs.filingStatus || 'single';
    const stateSel = document.getElementById('bb-tax-state');
    if (stateSel) stateSel.value = prefs.stateCode || 'NONE';
    const ficaChk = document.getElementById('bb-tax-fica');
    if (ficaChk) ficaChk.checked = prefs.includeFica !== false;
    const localInp = document.getElementById('bb-tax-local');
    if (localInp) localInp.value = prefs.localTaxRate ?? 0;

    overlay.classList.remove('hidden');
    refreshTaxRateEstimate();
};

window.closeTaxRateModal = function () {
    const overlay = document.getElementById('bb-tax-rate-overlay');
    if (overlay) overlay.classList.add('hidden');
};

window.refreshTaxRateEstimate = async function () {
    const taxYear = document.getElementById('bb-tax-year')?.value || '2026';
    const filingStatus = document.getElementById('bb-tax-status')?.value || 'single';
    const stateCode = document.getElementById('bb-tax-state')?.value || 'NONE';
    const includeFica = document.getElementById('bb-tax-fica')?.checked ?? true;
    const localTaxRate = parseFloat(document.getElementById('bb-tax-local')?.value) || 0;
    const yearlySalary = parseFloat(document.getElementById('yearly-salary')?.value) || 0;
    const pretaxAnnual = computeCurrentAnnualPretax();

    saveTaxEstimatorPrefs({ filingStatus, stateCode, includeFica, localTaxRate });

    const breakdownEl = document.getElementById('bb-tax-breakdown');
    const sourceEl = document.getElementById('bb-tax-source-label');
    const applyBtn = document.getElementById('bb-tax-apply-btn');

    try {
        if (!window.__TAURI__ || !window.__TAURI__.core) {
            throw new Error('Desktop backend unavailable');
        }
        const est = await window.__TAURI__.core.invoke('estimate_tax_rate_cmd', {
            request: {
                taxYear,
                yearlySalary,
                pretaxAnnual,
                filingStatus,
                stateCode,
                includeFica,
                localTaxRate
            }
        });
        lastRetrievedTaxEstimate = est;
        const fmt$ = (n) => `$${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

        if (sourceEl) {
            sourceEl.textContent = est.isExactYear
                ? est.irsSource
                : `Using ${est.irsSource} (closest available for ${est.requestedYear})`;
        }

        if (breakdownEl) {
            const noteLine = !est.isExactYear
                ? `<div class="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1">No published IRS table for ${est.requestedYear} yet — showing ${est.taxYearUsed} rates.</div>`
                : '';
            breakdownEl.innerHTML = `
                ${noteLine}
                <div class="flex justify-between text-gray-400">
                    <span>Salary / Pre-Tax / Std. Deduction</span>
                    <span class="font-mono text-gray-200">${fmt$(yearlySalary)} / -${fmt$(pretaxAnnual)} / -${fmt$(est.standardDeduction)}</span>
                </div>
                <div class="h-px bg-gray-800"></div>
                <div class="flex justify-between">
                    <span class="text-gray-300">Federal Income Tax <span class="text-[10px] text-gray-500">(${est.federalMarginalRate}% bracket)</span></span>
                    <span class="font-mono text-red-300">${fmt$(est.federalTax)} <span class="text-gray-500">(${est.federalEffectiveRate.toFixed(2)}%)</span></span>
                </div>
                <div class="flex justify-between">
                    <span class="text-gray-300">FICA <span class="text-[10px] text-gray-500">(SS cap ${fmt$(est.ssWageBase)})</span></span>
                    <span class="font-mono text-amber-300">${fmt$(est.ficaTotal)} <span class="text-gray-500">(${est.ficaEffectiveRate.toFixed(2)}%)</span></span>
                </div>
                <div class="flex justify-between">
                    <span class="text-gray-300">${est.stateName} <span class="text-[10px] text-gray-500">(${est.stateNote})</span></span>
                    <span class="font-mono text-sky-300">${fmt$(est.stateTax)} <span class="text-gray-500">(${est.stateEffectiveRate.toFixed(2)}%)</span></span>
                </div>
                ${est.localTax > 0 ? `
                <div class="flex justify-between">
                    <span class="text-gray-300">Local / City Tax</span>
                    <span class="font-mono text-purple-300">${fmt$(est.localTax)} <span class="text-gray-500">(${est.localEffectiveRate.toFixed(2)}%)</span></span>
                </div>` : ''}
                <div class="pt-2 border-t border-gray-700/80 flex items-center justify-between">
                    <div>
                        <div class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">Combined Effective Rate</div>
                        <div class="text-[11px] text-gray-400">Est. Annual Tax: <span class="font-mono text-white font-semibold">${fmt$(est.totalAnnualTax)}</span></div>
                    </div>
                    <div class="text-xl font-mono font-bold text-brand-300">${est.combinedEffectiveRate.toFixed(3)}%</div>
                </div>
            `;
        }
        if (applyBtn) {
            applyBtn.textContent = `Apply ${est.combinedEffectiveRate.toFixed(3)}% to Tax Rate`;
        }
    } catch (err) {
        if (breakdownEl) {
            breakdownEl.innerHTML = `<div class="text-red-400 text-xs">Failed to compute tax rates: ${escapeHtml(String(err))}</div>`;
        }
    }
};

window.applyRetrievedTaxRate = function () {
    if (!lastRetrievedTaxEstimate) return;
    const taxInput = document.getElementById('tax-rate');
    if (taxInput) {
        taxInput.value = lastRetrievedTaxEstimate.combinedEffectiveRate.toFixed(3);
    }
    const yrSel = document.getElementById('bb-tax-year');
    const activeYrEl = document.getElementById('active-tax-year');
    if (yrSel && activeYrEl && activeYrEl.value !== yrSel.value && Array.from(activeYrEl.options).some(o => o.value === yrSel.value)) {
        activeYrEl.value = yrSel.value;
        if (typeof changeTaxYear === 'function') changeTaxYear();
    }
    calculateAndUpdateUI();
    closeTaxRateModal();
    if (typeof showToast === 'function') {
        showToast(`Applied ${lastRetrievedTaxEstimate.combinedEffectiveRate.toFixed(3)}% (${lastRetrievedTaxEstimate.taxYearUsed} rates)`, 'success');
    }
};


// --- 1-CLICK TAG FILTER CHIPS (EXPENSES, PURCHASES, ASSETS) ---
function renderTagChipBar(containerId, countsMap, activeQuery, onSelectFnName) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const entries = Object.entries(countsMap).sort((a, b) => b[1] - a[1]).slice(0, 12);
    if (entries.length === 0) {
        el.classList.add('hidden');
        el.innerHTML = '';
        return;
    }
    el.classList.remove('hidden');
    const cur = String(activeQuery || '').trim().toLowerCase();
    const allActive = !cur;
    let html = `<button type="button" onclick="${onSelectFnName}('')" class="px-2 py-0.5 rounded-full text-[10px] font-semibold border transition ${allActive ? 'bg-brand-600 text-white border-brand-500' : 'bg-gray-900/70 text-gray-400 border-gray-700 hover:text-white'}">All</button>`;
    entries.forEach(([tag, count]) => {
        const cleanTag = tag.replace(/^#/, '');
        const isActive = cur === cleanTag.toLowerCase() || cur === `#${cleanTag.toLowerCase()}`;
        const safeArg = cleanTag.replace(/'/g, "\\'");
        html += `<button type="button" onclick="${onSelectFnName}('${isActive ? '' : safeArg}')" class="px-2 py-0.5 rounded-full text-[10px] font-medium border transition ${isActive ? 'bg-brand-600 text-white border-brand-500' : 'bg-gray-900/70 text-gray-300 border-gray-700/80 hover:border-brand-400/60 hover:text-white'}">#${escapeHtml(cleanTag)} <span class="opacity-65 font-mono">${count}</span></button>`;
    });
    el.innerHTML = html;
}

window.renderAllTagFilterChips = function () {
    const expCounts = {};
    ['needs', 'wants', 'debts', 'yearly'].forEach(cat => {
        (expenseData?.[cat] || []).forEach(it => {
            (Array.isArray(it.tags) ? it.tags : []).forEach(t => {
                const k = String(t || '').trim();
                if (k) expCounts[k] = (expCounts[k] || 0) + 1;
            });
        });
    });
    renderTagChipBar('expense-tag-chips', expCounts, expenseSearchQuery, 'selectExpenseTagChip');

    const purCounts = {};
    (purchasesData || []).forEach(p => {
        (Array.isArray(p.tags) ? p.tags : []).forEach(t => {
            const k = String(t || '').trim();
            if (k) purCounts[k] = (purCounts[k] || 0) + 1;
        });
    });
    renderTagChipBar('purchase-tag-chips', purCounts, purchaseSearchQuery, 'selectPurchaseTagChip');

    const assetCounts = {};
    (physicalAssetsData || []).forEach(cat => {
        const scan = (items) => (items || []).forEach(it => {
            (Array.isArray(it.tags) ? it.tags : []).forEach(t => {
                const k = String(t || '').trim();
                if (k) assetCounts[k] = (assetCounts[k] || 0) + 1;
            });
        });
        scan(cat.items);
        (cat.subcategories || []).forEach(sc => scan(sc.items));
    });
    renderTagChipBar('asset-tag-chips', assetCounts, assetSearchQuery, 'selectAssetTagChip');
};

window.selectExpenseTagChip = function (tag) {
    const inp = document.getElementById('expense-search');
    if (inp) inp.value = tag;
    handleExpenseSearch(tag);
    setTimeout(renderAllTagFilterChips, 50);
};

window.selectPurchaseTagChip = function (tag) {
    const inp = document.getElementById('purchase-search');
    if (inp) inp.value = tag;
    handlePurchaseSearch(tag);
    setTimeout(renderAllTagFilterChips, 50);
};

window.selectAssetTagChip = function (tag) {
    const inp = document.getElementById('asset-search');
    if (inp) inp.value = tag;
    handleAssetSearch(tag);
    setTimeout(renderAllTagFilterChips, 50);
};

// --- QUICK-ADD MODAL FROM ANYWHERE (Ctrl+N) ---
let quickAddActiveTab = 'purchase';

function ensureQuickAddModalDom() {
    let ov = document.getElementById('bb-quick-add-overlay');
    if (ov) return ov;
    ov = document.createElement('div');
    ov.id = 'bb-quick-add-overlay';
    ov.className = 'hidden fixed inset-0 z-[295] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
    ov.innerHTML = `
        <div class="bg-gray-800 border border-gray-700 rounded-xl shadow-2xl max-w-md w-full overflow-hidden flex flex-col">
            <div class="flex items-center justify-between px-5 py-3 border-b border-gray-700/80">
                <div class="flex items-center gap-2">
                    <span class="text-sm font-semibold text-white">Quick Add</span>
                    <span class="text-[10px] font-mono text-gray-400 bg-gray-900 border border-gray-700 px-1.5 py-0.5 rounded">Ctrl+N</span>
                </div>
                <button type="button" onclick="closeQuickAddModal()" class="text-gray-400 hover:text-white px-2 py-0.5 rounded hover:bg-gray-700/60 text-sm">✕</button>
            </div>
            <div class="px-5 pt-3">
                <div class="grid grid-cols-3 gap-1 bg-gray-900 p-1 rounded-lg border border-gray-700/70">
                    <button type="button" data-qa-tab="purchase" onclick="switchQuickAddTab('purchase')" class="qa-tab-btn py-1.5 rounded text-xs font-semibold bg-brand-600 text-white transition">Purchase</button>
                    <button type="button" data-qa-tab="balance" onclick="switchQuickAddTab('balance')" class="qa-tab-btn py-1.5 rounded text-xs font-semibold text-gray-400 hover:text-white transition">Account Bal</button>
                    <button type="button" data-qa-tab="expense" onclick="switchQuickAddTab('expense')" class="qa-tab-btn py-1.5 rounded text-xs font-semibold text-gray-400 hover:text-white transition">Expense</button>
                </div>
            </div>
            <form id="bb-quick-add-form" onsubmit="submitQuickAddForm(event)" class="p-5 space-y-3">
                <div id="qa-panel-purchase" class="space-y-3">
                    <div>
                        <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Item / Merchant</label>
                        <input type="text" id="qa-pur-name" placeholder="e.g. Grocery Run" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2.5 text-sm text-white outline-none focus:border-brand-500">
                    </div>
                    <div class="grid grid-cols-2 gap-2.5">
                        <div>
                            <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Amount ($)</label>
                            <input type="number" step="0.01" id="qa-pur-price" placeholder="0.00" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2.5 text-sm font-mono text-white outline-none focus:border-brand-500">
                        </div>
                        <div>
                            <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Category</label>
                            <select id="qa-pur-cat" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2 text-xs text-white outline-none cursor-pointer">
                                <option value="need">Need</option>
                                <option value="want">Want</option>
                                <option value="other" selected>Other</option>
                            </select>
                        </div>
                    </div>
                    <div>
                        <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Date</label>
                        <input type="date" id="qa-pur-date" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2.5 text-xs font-mono text-white outline-none focus:border-brand-500">
                    </div>
                </div>

                <div id="qa-panel-balance" class="hidden space-y-3">
                    <div>
                        <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Account</label>
                        <select id="qa-bal-account" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2 text-xs text-white outline-none cursor-pointer"></select>
                    </div>
                    <div class="grid grid-cols-2 gap-2.5">
                        <div>
                            <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">New Balance ($)</label>
                            <input type="number" step="0.01" id="qa-bal-amount" placeholder="0.00" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2.5 text-sm font-mono text-white outline-none focus:border-brand-500">
                        </div>
                        <div>
                            <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Date</label>
                            <input type="date" id="qa-bal-date" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2 text-xs font-mono text-white outline-none focus:border-brand-500">
                        </div>
                    </div>
                </div>

                <div id="qa-panel-expense" class="hidden space-y-3">
                    <div>
                        <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Expense Name</label>
                        <input type="text" id="qa-exp-name" placeholder="e.g. Streaming Service" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2.5 text-sm text-white outline-none focus:border-brand-500">
                    </div>
                    <div class="grid grid-cols-2 gap-2.5">
                        <div>
                            <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Amount ($)</label>
                            <input type="number" step="0.01" id="qa-exp-amount" placeholder="0.00" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2.5 text-sm font-mono text-white outline-none focus:border-brand-500">
                        </div>
                        <div>
                            <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Bucket</label>
                            <select id="qa-exp-cat" class="w-full bg-gray-900 border border-gray-700 rounded py-1.5 px-2 text-xs text-white outline-none cursor-pointer">
                                <option value="needs">Monthly Need</option>
                                <option value="wants">Monthly Want</option>
                                <option value="debts">Monthly Debt</option>
                                <option value="yearly">One-Time Yearly</option>
                            </select>
                        </div>
                    </div>
                </div>

                <div class="pt-2 flex justify-end gap-2 border-t border-gray-700/70">
                    <button type="button" onclick="closeQuickAddModal()" class="px-3 py-1.5 rounded text-xs font-medium text-gray-300 hover:text-white bg-gray-700/70 hover:bg-gray-700 transition">Cancel</button>
                    <button type="submit" class="px-4 py-1.5 rounded text-xs font-semibold text-white bg-brand-600 hover:bg-brand-500 transition shadow">Add Entry</button>
                </div>
            </form>
        </div>
    `;
    ov.addEventListener('click', (e) => { if (e.target === ov) closeQuickAddModal(); });
    document.body.appendChild(ov);
    return ov;
}

window.switchQuickAddTab = function (tab) {
    quickAddActiveTab = tab;
    document.querySelectorAll('.qa-tab-btn').forEach(btn => {
        const active = btn.dataset.qaTab === tab;
        btn.className = active
            ? 'qa-tab-btn py-1.5 rounded text-xs font-semibold bg-brand-600 text-white transition'
            : 'qa-tab-btn py-1.5 rounded text-xs font-semibold text-gray-400 hover:text-white transition';
    });
    ['purchase', 'balance', 'expense'].forEach(t => {
        const p = document.getElementById(`qa-panel-${t}`);
        if (p) p.classList.toggle('hidden', t !== tab);
    });
    if (tab === 'purchase') document.getElementById('qa-pur-name')?.focus();
    else if (tab === 'balance') document.getElementById('qa-bal-amount')?.focus();
    else if (tab === 'expense') document.getElementById('qa-exp-name')?.focus();
};

window.openQuickAddModal = function (initialTab) {
    const ov = ensureQuickAddModalDom();
    const today = getTodayStr();
    const pDate = document.getElementById('qa-pur-date');
    const bDate = document.getElementById('qa-bal-date');
    if (pDate) pDate.value = today;
    if (bDate) bDate.value = today;

    const accSel = document.getElementById('qa-bal-account');
    if (accSel) {
        accSel.innerHTML = (accountsData || []).length > 0
            ? accountsData.map(a => `<option value="${a.id}">${escapeHtml(a.name || 'Account')}${a.tag ? ` (${escapeHtml(a.tag)})` : ''}</option>`).join('')
            : '<option value="">No accounts yet</option>';
    }

    ov.classList.remove('hidden');
    switchQuickAddTab(initialTab || quickAddActiveTab || 'purchase');
};

window.closeQuickAddModal = function () {
    const ov = document.getElementById('bb-quick-add-overlay');
    if (ov) ov.classList.add('hidden');
};

window.submitQuickAddForm = function (e) {
    e.preventDefault();
    if (quickAddActiveTab === 'purchase') {
        const name = (document.getElementById('qa-pur-name')?.value || '').trim();
        const price = parseFloat(document.getElementById('qa-pur-price')?.value) || 0;
        const category = document.getElementById('qa-pur-cat')?.value || 'other';
        const orderDate = document.getElementById('qa-pur-date')?.value || getTodayStr();
        if (!name) return;
        purchasesData.unshift({ id: 'pur_' + Date.now().toString(), name, category, orderNumber: '', purchasePrice: price, orderDate, tags: [] });
        document.getElementById('qa-pur-name').value = '';
        document.getElementById('qa-pur-price').value = '';
        renderPurchases();
        calculateAndUpdateUI();
        closeQuickAddModal();
        if (typeof showToast === 'function') showToast(`Added purchase "${name}"`, 'success');
    } else if (quickAddActiveTab === 'balance') {
        const accId = document.getElementById('qa-bal-account')?.value;
        const bal = parseFloat(document.getElementById('qa-bal-amount')?.value);
        const dt = document.getElementById('qa-bal-date')?.value || getTodayStr();
        const acc = accountsData.find(a => a.id === accId);
        if (!acc || isNaN(bal)) return;
        acc.history = Array.isArray(acc.history) ? acc.history : [];
        const existing = acc.history.find(h => h.date === dt);
        if (existing) existing.balance = bal;
        else acc.history.push({ date: dt, balance: bal });
        document.getElementById('qa-bal-amount').value = '';
        renderAccounts();
        calculateAndUpdateUI();
        closeQuickAddModal();
        if (typeof showToast === 'function') showToast(`Logged $${bal.toLocaleString('en-US', { minimumFractionDigits: 2 })} for ${acc.name}`, 'success');
    } else if (quickAddActiveTab === 'expense') {
        const name = (document.getElementById('qa-exp-name')?.value || '').trim();
        const amount = parseFloat(document.getElementById('qa-exp-amount')?.value) || 0;
        const cat = document.getElementById('qa-exp-cat')?.value || 'needs';
        if (!name) return;
        expenseData[cat].push({ id: 'exp_' + Date.now().toString(), name, amount, tags: [] });
        document.getElementById('qa-exp-name').value = '';
        document.getElementById('qa-exp-amount').value = '';
        renderLists();
        calculateAndUpdateUI();
        closeQuickAddModal();
        if (typeof showToast === 'function') showToast(`Added expense "${name}"`, 'success');
    }
};


// --- TAX DOCUMENTS VAULT MODAL & DIRECTORY MANAGEMENT ---
let taxDocsActiveYear = '2026';

function fmtTaxDocBytes(b) {
    const n = Number(b) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

window.refreshSettingsTaxDocsDir = async function () {
    const el = document.getElementById('settings-tax-docs-dir');
    if (!el || !window.__TAURI__ || !window.__TAURI__.core) return;
    try {
        const info = await window.__TAURI__.core.invoke('tax_docs_get_info', { year: null });
        el.textContent = info && info.dir ? info.dir : 'Not configured yet — click Choose Folder';
    } catch (_) {}
};

function ensureTaxDocsModalDom() {
    let ov = document.getElementById('bb-tax-docs-overlay');
    if (ov) return ov;
    ov = document.createElement('div');
    ov.id = 'bb-tax-docs-overlay';
    ov.className = 'hidden fixed inset-0 z-[295] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
    ov.innerHTML = `
        <div class="bg-gray-800 border border-gray-700 rounded-xl shadow-2xl max-w-2xl w-full flex flex-col overflow-hidden" style="max-height: 85vh;">
            <div class="flex items-center justify-between px-5 py-3.5 border-b border-gray-700/80 shrink-0">
                <div>
                    <h3 class="text-base font-semibold text-white">Tax Documents Vault</h3>
                    <p class="text-[11px] text-gray-400 mt-0.5">Point to your local tax folder & place W-2s, 1099s, and 5498s by year</p>
                </div>
                <button type="button" onclick="closeTaxDocsModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm" title="Close (Esc)">✕</button>
            </div>

            <div id="bb-tax-docs-unlocked-view" class="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
                <div id="bb-tax-docs-cloud-warn" class="hidden text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2"></div>
                <!-- Linked Directory Bar -->
                <div class="bg-gray-900/70 border border-gray-700/70 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div class="min-w-0">
                        <div class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">Linked Directory</div>
                        <div id="bb-tax-docs-dir-label" class="text-xs font-mono text-gray-200 truncate mt-0.5">Not configured yet</div>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                        <button type="button" onclick="taxDocsChooseFolder()" class="px-2.5 py-1.5 rounded text-xs font-semibold bg-amber-600/80 hover:bg-amber-500 text-white transition">Choose Folder</button>
                        <button type="button" id="bb-tax-docs-open-dir-btn" onclick="taxDocsOpenFolder(taxDocsActiveYear)" class="px-2.5 py-1.5 rounded text-xs font-semibold bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 transition">Open in Explorer</button>
                    </div>
                </div>

                <!-- Year Selector & Add Documents Row -->
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                        <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">Tax Year:</label>
                        <select id="bb-tax-docs-year-sel" onchange="setTaxDocsYear(this.value)" class="bg-gray-900 border border-gray-700 rounded py-1 px-2 text-xs font-mono text-amber-300 outline-none cursor-pointer">
                            <option value="2024">2024</option>
                            <option value="2025">2025</option>
                            <option value="2026">2026</option>
                            <option value="2027">2027</option>
                            <option value="ALL">All Years</option>
                        </select>
                    </div>
                    <button type="button" id="bb-tax-docs-add-btn" onclick="taxDocsAddFiles()" class="px-3 py-1.5 rounded text-xs font-semibold bg-brand-600 hover:bg-brand-500 text-white transition shadow-sm">+ Place Documents</button>
                </div>

                <!-- Expected Tax Docs from Account Balances -->
                <div id="bb-tax-docs-expected" class="hidden bg-amber-500/10 border border-amber-500/25 rounded-lg p-3 space-y-1.5"></div>

                <!-- Drag-and-Drop Zone -->
                <div id="bb-tax-docs-dropzone"
                    ondragover="event.preventDefault(); this.classList.add('bb-drag-over');"
                    ondragleave="this.classList.remove('bb-drag-over');"
                    ondrop="taxDocsHandleDrop(event)"
                    class="border border-dashed border-gray-700 rounded-lg p-4 text-center text-xs text-gray-400 hover:border-amber-400/50 transition cursor-pointer"
                    onclick="taxDocsAddFiles()">
                    Drop tax documents (PDF, PNG, JPG, CSV, XLSX) here or click <span class="text-amber-300 font-semibold">+ Place Documents</span> to copy them into your tax year folder.
                </div>

                <!-- Files List -->
                <div class="space-y-2">
                    <div class="flex items-center justify-between text-[10px] uppercase tracking-wider text-gray-400 font-semibold">
                        <span>Stored Documents</span>
                        <span id="bb-tax-docs-count" class="font-mono">0 files</span>
                    </div>
                    <div id="bb-tax-docs-list" class="space-y-1.5"></div>
                </div>
            </div>

            <div class="px-5 py-2.5 border-t border-gray-700/80 bg-gray-900/40 flex justify-end shrink-0">
                <button type="button" onclick="closeTaxDocsModal()" class="px-3.5 py-1.5 rounded text-xs font-medium text-gray-300 hover:text-white bg-gray-700/70 hover:bg-gray-700 transition">Close</button>
            </div>
        </div>
    `;
    ov.addEventListener('click', (e) => { if (e.target === ov) closeTaxDocsModal(); });
    document.body.appendChild(ov);
    return ov;
}

function renderTaxDocsExpectedChecklist(year) {
    const box = document.getElementById('bb-tax-docs-expected');
    if (!box) return;
    const expected = (accountsData || []).filter(a => {
        if (!a.expectTaxDoc) return false;
        if (year === 'ALL') return true;
        return String(a.taxDocYear || ACTIVE_TAX_YEAR || '') === String(year);
    });
    if (expected.length === 0) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    box.classList.remove('hidden');
    const chips = expected.map(a => `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-gray-900/80 border border-amber-400/30 text-[11px] text-amber-200">${escapeHtml(a.name || 'Account')}${year === 'ALL' && a.taxDocYear ? ` <span class="font-mono text-[10px] text-amber-400">(${escapeHtml(a.taxDocYear)})</span>` : ''}</span>`).join('');
    box.innerHTML = `
        <div class="text-[10px] uppercase tracking-wider font-bold text-amber-300">Expected Tax Docs (${year === 'ALL' ? 'All Years' : year}) — from Account Balances</div>
        <div class="flex flex-wrap gap-1.5">${chips}</div>
    `;
}

function renderTaxDocsModalInfo(info) {
    const cloudWarn = document.getElementById('bb-tax-docs-cloud-warn');
    if (cloudWarn) {
        if (info && info.cloudWarning) {
            cloudWarn.textContent = `Heads up: ${info.cloudWarning}`;
            cloudWarn.classList.remove('hidden');
        } else {
            cloudWarn.classList.add('hidden');
        }
    }

    const dirLabel = document.getElementById('bb-tax-docs-dir-label');
    const openBtn = document.getElementById('bb-tax-docs-open-dir-btn');
    const addBtn = document.getElementById('bb-tax-docs-add-btn');
    const dropzone = document.getElementById('bb-tax-docs-dropzone');
    const listEl = document.getElementById('bb-tax-docs-list');
    const countEl = document.getElementById('bb-tax-docs-count');
    const settingsDir = document.getElementById('settings-tax-docs-dir');

    const hasDir = Boolean(info && info.dir);
    if (dirLabel) dirLabel.textContent = hasDir ? info.dir : 'No directory selected — click Choose Folder to link one';
    if (settingsDir) settingsDir.textContent = hasDir ? info.dir : 'Not configured yet — click Choose Folder';
    if (openBtn) openBtn.disabled = !hasDir;
    if (addBtn) addBtn.disabled = !hasDir;
    if (dropzone) dropzone.classList.toggle('hidden', !hasDir);

    renderTaxDocsExpectedChecklist(taxDocsActiveYear);

    const files = (info && Array.isArray(info.files)) ? info.files : [];
    if (countEl) countEl.textContent = `${files.length} file${files.length === 1 ? '' : 's'}`;
    if (!listEl) return;

    if (!hasDir) {
        listEl.innerHTML = `<div class="text-xs text-gray-500 italic text-center py-6">Select a local folder above to view and store your tax documents.</div>`;
        return;
    }
    if (files.length === 0) {
        listEl.innerHTML = `<div class="text-xs text-gray-500 italic text-center py-6">No documents found for ${taxDocsActiveYear === 'ALL' ? 'any year' : taxDocsActiveYear}. Click <span class="text-amber-300 not-italic font-semibold">+ Place Documents</span> to add files.</div>`;
        return;
    }

    listEl.innerHTML = files.map(f => {
        const dt = f.modifiedMs ? new Date(f.modifiedMs).toISOString().slice(0, 10) : '';
        const safePath = String(f.fullPath || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        return `
            <div class="flex items-center justify-between gap-2 bg-gray-900/60 hover:bg-gray-900 px-3 py-2 rounded-lg border border-gray-700/50 transition">
                <div class="flex items-center gap-2.5 min-w-0 flex-1">
                    <span class="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">${escapeHtml(f.ext || 'FILE')}</span>
                    <div class="min-w-0">
                        <div class="text-xs font-medium text-white truncate" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
                        <div class="text-[10px] font-mono text-gray-400">${escapeHtml(f.year || '')} · ${fmtTaxDocBytes(f.sizeBytes)}${dt ? ` · ${dt}` : ''}</div>
                    </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" onclick="taxDocsOpenFile('${safePath}')" class="px-2 py-1 rounded text-[11px] font-semibold bg-gray-800 hover:bg-brand-600 text-gray-200 hover:text-white border border-gray-700 transition">Open</button>
                    <button type="button" onclick="taxDocsDeleteFile('${safePath}', '${escapeHtml(f.name).replace(/'/g, "\\'")}')" class="px-2 py-1 rounded text-[11px] font-semibold bg-rose-950/40 hover:bg-rose-700 text-rose-300 hover:text-white border border-rose-800/50 transition">Del</button>
                </div>
            </div>
        `;
    }).join('');
}

window.openTaxDocsModal = async function (yearOverride) {
    const ov = ensureTaxDocsModalDom();
    const activeYr = yearOverride || String(document.getElementById('active-tax-year')?.value || ACTIVE_TAX_YEAR || '2026');
    taxDocsActiveYear = activeYr;
    const sel = document.getElementById('bb-tax-docs-year-sel');
    if (sel) {
        if (!Array.from(sel.options).some(o => o.value === activeYr)) {
            const opt = document.createElement('option');
            opt.value = activeYr;
            opt.textContent = activeYr;
            sel.insertBefore(opt, sel.lastElementChild);
        }
        sel.value = activeYr;
    }
    ov.classList.remove('hidden');
    await refreshTaxDocsModal();
};

window.closeTaxDocsModal = function () {
    const ov = document.getElementById('bb-tax-docs-overlay');
    if (ov) ov.classList.add('hidden');
};

window.setTaxDocsYear = async function (yr) {
    taxDocsActiveYear = yr || '2026';
    await refreshTaxDocsModal();
};

async function refreshTaxDocsModal() {
    if (!window.__TAURI__ || !window.__TAURI__.core) return null;
    try {
        const yearParam = taxDocsActiveYear === 'ALL' ? null : taxDocsActiveYear;
        const info = await window.__TAURI__.core.invoke('tax_docs_get_info', { year: yearParam });
        renderTaxDocsModalInfo(info);
        return info;
    } catch (e) {
        if (typeof showToast === 'function') showToast(`Tax Vault error: ${e}`, 'error');
        return null;
    }
}

window.taxDocsChooseFolder = async function () {
    if (!window.__TAURI__ || !window.__TAURI__.core) return;
    try {
        const yearParam = taxDocsActiveYear === 'ALL' ? null : taxDocsActiveYear;
        const info = await window.__TAURI__.core.invoke('tax_docs_choose_folder', { year: yearParam });
        renderTaxDocsModalInfo(info);
        if (info && info.dir && typeof showToast === 'function') {
            showToast('Tax Documents directory updated', 'success');
        }
    } catch (e) {
        if (typeof showToast === 'function') showToast(`Could not set folder: ${e}`, 'error');
    }
};

window.taxDocsOpenFolder = async function (yr) {
    if (!window.__TAURI__ || !window.__TAURI__.core) return;
    try {
        const yearParam = (yr && yr !== 'ALL') ? String(yr) : null;
        await window.__TAURI__.core.invoke('tax_docs_open_folder', { year: yearParam });
    } catch (e) {
        if (typeof showToast === 'function') showToast(String(e), 'error');
    }
};

window.taxDocsAddFiles = async function () {
    if (!window.__TAURI__ || !window.__TAURI__.core) return;
    try {
        const targetYr = taxDocsActiveYear === 'ALL'
            ? String(document.getElementById('active-tax-year')?.value || ACTIVE_TAX_YEAR || '2026')
            : taxDocsActiveYear;
        const res = await window.__TAURI__.core.invoke('tax_docs_add_files', { year: targetYr });
        if (res && res.info) renderTaxDocsModalInfo(res.info);
        if (res && res.added > 0 && typeof showToast === 'function') {
            showToast(`Placed ${res.added} document${res.added === 1 ? '' : 's'} into ${targetYr}/`, 'success');
        }
    } catch (e) {
        if (typeof showToast === 'function') showToast(String(e), 'error');
    }
};

window.taxDocsHandleDrop = async function (e) {
    e.preventDefault();
    const dz = document.getElementById('bb-tax-docs-dropzone');
    if (dz) dz.classList.remove('bb-drag-over');
    if (!window.__TAURI__ || !window.__TAURI__.core) return;
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length === 0) return;
    const targetYr = taxDocsActiveYear === 'ALL'
        ? String(document.getElementById('active-tax-year')?.value || ACTIVE_TAX_YEAR || '2026')
        : taxDocsActiveYear;
    let added = 0;
    let lastInfo = null;
    for (const file of files) {
        try {
            const buf = await file.arrayBuffer();
            const res = await window.__TAURI__.core.invoke('tax_docs_upload_bytes', {
                year: targetYr,
                filename: file.name,
                bytes: Array.from(new Uint8Array(buf))
            });
            if (res && res.info) lastInfo = res.info;
            added++;
        } catch (err) {
            if (typeof showToast === 'function') showToast(`Failed to place ${file.name}: ${err}`, 'error');
        }
    }
    if (lastInfo) renderTaxDocsModalInfo(lastInfo);
    if (added > 0 && typeof showToast === 'function') {
        showToast(`Placed ${added} document${added === 1 ? '' : 's'} into ${targetYr}/`, 'success');
    }
};

window.taxDocsOpenFile = async function (fullPath) {
    if (!window.__TAURI__ || !window.__TAURI__.core) return;
    try {
        await window.__TAURI__.core.invoke('tax_docs_open_file', { fullPath });
    } catch (e) {
        if (typeof showToast === 'function') showToast(String(e), 'error');
    }
};

window.taxDocsDeleteFile = async function (fullPath, name) {
    if (!window.__TAURI__ || !window.__TAURI__.core) return;
    if (!confirm(`Delete "${name}" from your Tax Documents directory?`)) return;
    try {
        const yearParam = taxDocsActiveYear === 'ALL' ? null : taxDocsActiveYear;
        const info = await window.__TAURI__.core.invoke('tax_docs_delete_file', { fullPath, year: yearParam });
        renderTaxDocsModalInfo(info);
        if (typeof showToast === 'function') showToast(`Deleted "${name}"`, 'success');
    } catch (e) {
        if (typeof showToast === 'function') showToast(String(e), 'error');
    }
};

setTimeout(() => {
    if (typeof refreshSettingsTaxDocsDir === 'function') refreshSettingsTaxDocsDir();
}, 1500);
