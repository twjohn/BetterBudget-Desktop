async function importLegacyFolder() {
    if (!(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke)) return;
    if (isBackgroundProcessActive || isUiGloballyLocked) { alert("Settings are locked during tasks."); return; }
    setSyncStatus("Selecting legacy folder...");
    try {
        const res = await window.__TAURI__.core.invoke("import_legacy_folder");
        if (res && res.status === "success") {
            setSyncStatus(`Imported ${res.imported} profiles!`);
            await loadConfigProfiles();
            isInitializing = true;
            initializeApplication();
        } else {
            setSyncStatus("Ready");
        }
    } catch (e) {
        setSyncStatus("Import Failed", true);
        alert("Import failed: " + e);
    }
}

async function loadConfigProfiles() {
    try {
        const res = await apiFetch('/api/configs');
        const data = await res.json();
        if (data.status === 'success') {
            const select = document.getElementById('active-config-profile');
            if (select) {
                select.innerHTML = data.profiles.map(p => `<option value="${p}">${p}</option>`).join('');
                if (data.active && data.profiles.includes(data.active)) {
                    select.value = data.active;
                } else if (data.profiles.length > 0) {
                    select.value = data.profiles[0];
                }
            }
        }
    } catch (e) {
        console.error("Failed to load config profiles", e);
    }
}

async function switchBudgetProfile(profileName) {
    if (isBackgroundProcessActive || isUiGloballyLocked) { alert("Cannot switch profiles while tasks are running."); return; }
    if (!profileName) return;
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

async function promptCreateProfile() {
    if (isBackgroundProcessActive || isUiGloballyLocked) { alert("Settings are locked during tasks."); return; }
    const profileName = prompt("Enter a name for the new budget profile (e.g. personal, business, 2026):");
    if (!profileName || !profileName.trim()) return;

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

async function deleteCurrentProfile() {
    if (isBackgroundProcessActive || isUiGloballyLocked) { alert("Settings are locked during tasks."); return; }
    const select = document.getElementById('active-config-profile');
    if (!select) return;
    const activeProfile = select.value;

    if (activeProfile === 'default') {
        alert("Cannot delete the default profile.");
        return;
    }

    if (!confirm(`Are you sure you want to delete profile '${activeProfile}'? This cannot be undone.`)) return;

    setSyncStatus("Deleting profile...");
    try {
        const res = await apiFetch(`/api/configs/${encodeURIComponent(activeProfile)}`, {
            method: 'DELETE'
        });
        const data = await res.json();
        if (data.status === 'success') {
            setSyncStatus("Profile Deleted");
            loadConfigProfiles();
            isInitializing = true;
            initializeApplication();
        } else {
            setSyncStatus("Deletion Failed", true);
        }
    } catch (e) {
        setSyncStatus("Deletion Error", true);
    }
}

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

        // Clean up the URL if we just returned from Google OAuth success redirect
        if (window.location.search.includes('drive_auth=success')) {
            window.history.replaceState({}, document.title, window.location.pathname);
            setSyncStatus("Google Drive Connected!", false);
        }
    } catch (e) {
        console.error("Failed to check drive status", e);
    }
}

async function authenticateDrive() {
    const fileInput = document.getElementById('drive-creds-input');

    if (fileInput.files.length > 0) {
        setSyncStatus("Uploading credentials...");
        const formData = new FormData();
        formData.append("file", fileInput.files[0]);

        await apiFetch('/api/drive/credentials', {
            method: 'POST',
            body: formData
        });
    }

    setSyncStatus("Opening Browser for Google Sign-In...");
    try {
        const res = await apiFetch('/api/drive/auth');
        const data = await res.json();
        if (data.status === 'connected') {
            setSyncStatus("Google Drive Connected!", false);
            checkDriveStatus();
        } else if (data.auth_url) {
            window.location.href = data.auth_url;
        }
    } catch (e) {
        setSyncStatus("Drive Auth Error", true);
        alert("Make sure you have uploaded a valid credentials.json file.");
    }
}

async function saveFolderConfig() {
    if (isBackgroundProcessActive || isUiGloballyLocked) { alert("Settings are locked during tasks."); return; }
    const btn = document.getElementById('btn-save-folders');
    if (!btn) return;

    const originalText = btn.innerHTML;
    const originalClass = btn.className;

    // Provide immediate loading state
    btn.innerHTML = `<svg class="animate-spin h-3.5 w-3.5 inline mr-1" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> Saving...`;
    btn.disabled = true;
    btn.classList.add('opacity-75', 'cursor-not-allowed');

    // Trigger the actual payload push
    await forceSync();

    // Show success
    btn.innerHTML = `<svg class="w-3.5 h-3.5 inline mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg> Saved Successfully!`;
    btn.className = "flex-1 bg-green-600 text-white text-xs py-1.5 rounded transition font-semibold";

    // Revert back after a short delay
    setTimeout(() => {
        btn.innerHTML = originalText;
        btn.className = originalClass;
        btn.disabled = false;
    }, 2500);
}

async function disconnectDrive() {
    if (isBackgroundProcessActive || isUiGloballyLocked) { alert("Settings are locked during tasks."); return; }
    if(!confirm("Are you sure you want to disconnect Google Drive? Backups will fail until re-authenticated.")) return;
    try {
        await apiFetch('/api/drive/disconnect', { method: 'DELETE' });
        checkDriveStatus();

            if (d.uiPreferences) {
                currentThemeMode = d.uiPreferences.theme || "dark";
                if (d.uiPreferences.accent) {
                    setAccentColor(d.uiPreferences.accent);
                }
            }

        setSyncStatus("Drive Disconnected");
    } catch (e) {
        setSyncStatus("Disconnect Failed", true);
    }
}

async function apiFetch(url, options = {}) {
    const sessionId = localStorage.getItem('budget_session_id');
    const headers = { ...options.headers };
    if (sessionId) {
        headers['X-Session-ID'] = sessionId;
    }
    options.headers = headers;

    const res = await fetch(url, options);

    if (res.status === 401) {
        localStorage.removeItem('budget_session_id');
        window.location.reload();
        throw new Error("Unauthorized - Session Expired");
    }
    return res;
}

async function downloadFile(url, filename) {
    if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) {
        setSyncStatus("Saving file...");
        let kind = "all";
        if (url.includes("/export/json")) kind = "json";
        else if (url.includes("/export/spreadsheet")) kind = "csv";
        else if (url.includes("/export/excel")) kind = "excel";
        else if (url.includes("/export/images")) kind = "images";
        try {
            const res = await window.__TAURI__.core.invoke("export_file", {
                kind,
                defaultFilename: filename
            });
            if (res && res.status === "success") {
                setSyncStatus("Export Saved");
                if (typeof showToast === 'function') showToast(`Export saved: ${res.path || filename}`, 'success');
            } else {
                setSyncStatus("Export Cancelled");
            }
        } catch (e) {
            console.error("Export Error", e);
            setSyncStatus("Export Failed", true);
            alert("Failed to export file: " + e);
        }
        return;
    }

    setSyncStatus("Preparing download...");

    let fileType = filename.split('.').pop().toUpperCase();
    if (fileType === 'XLSX') fileType = 'Excel';
    toggleGlobalUiLock(true, "Preparing Download", `Generating and compiling your ${fileType} file...`);

    const sessionId = localStorage.getItem('budget_session_id');
    if (!sessionId) {
        window.location.reload();
        return;
    }

    const downloadUrl = new URL(url, window.location.origin);
    downloadUrl.searchParams.append('session_id', sessionId);

    // Detect iOS devices
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (isIOS) {
        // --- iOS PATH ---
        // Uses direct anchor click without async fetch to prevent Safari from blocking the download
        const a = document.createElement('a');
        a.href = downloadUrl.toString();
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();

        setTimeout(() => {
            setSyncStatus("Download Complete");
            toggleGlobalUiLock(false);
        }, 3500);

        const unlockOnFocus = () => {
            setSyncStatus("Download Complete");
            toggleGlobalUiLock(false);
            window.removeEventListener('focus', unlockOnFocus);
            document.removeEventListener('visibilitychange', unlockVisibilityCheck);
        };
        const unlockVisibilityCheck = () => {
            if (document.visibilityState === 'visible') unlockOnFocus();
        };
        window.addEventListener('focus', unlockOnFocus);
        document.addEventListener('visibilitychange', unlockVisibilityCheck);

    } else {
        // --- PC & ANDROID PATH ---
        // Uses robust async fetch so the screenlock accurately stays active until generation completes
        try {
            const res = await fetch(downloadUrl.toString());

            if (!res.ok) {
                if (res.status === 401) {
                    localStorage.removeItem('budget_session_id');
                    window.location.reload();
                    return;
                }
                throw new Error("Download request rejected");
            }

            const blob = await res.blob();
            const blobUrl = window.URL.createObjectURL(blob);
            const a = document.createElement('a');

            a.href = blobUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(blobUrl);

            setSyncStatus("Download Complete");

        } catch (e) {
            console.error("Download Error", e);
            setSyncStatus("Download Failed", true);
            alert("Failed to download file securely. Please try again.");
        } finally {
            toggleGlobalUiLock(false);
        }
    }
}

async function unlockWithWindowsHello() {
    const errEl = document.getElementById('auth-error');
    const btn = document.getElementById('auth-winhello-btn');
    if (errEl) errEl.classList.add('hidden');
    if (btn) { btn.disabled = true; btn.textContent = 'Waiting for Windows Security...'; }
    try {
        if (!window.__TAURI__ || !window.__TAURI__.core) {
            throw new Error('Windows Hello requires the desktop app.');
        }
        const data = await window.__TAURI__.core.invoke('auth_unlock_windows_hello');
        if (data && data.session_id) localStorage.setItem('budget_session_id', data.session_id);
        document.getElementById('auth-overlay')?.classList.add('hidden');
        if (errEl) errEl.classList.add('hidden');
        if (document.activeElement) document.activeElement.blur();
        window.scrollTo({ top: 0, behavior: 'instant' });
        initializeApplication();
    } catch (e) {
        if (errEl) {
            errEl.textContent = String(e || 'Windows verification cancelled.');
            errEl.classList.remove('hidden');
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Unlock with Windows Hello / PIN'; }
    }
}

function toggleLegacyPasswordLogin() {
    const form = document.getElementById('auth-form');
    if (form) {
        form.classList.toggle('hidden');
        if (!form.classList.contains('hidden')) {
            document.getElementById('auth-password')?.focus();
        }
    }
}

async function checkAuthentication() {
    const sessionId = localStorage.getItem('budget_session_id');
    if (sessionId) {
        try {
            const res = await fetch('/api/auth/validate', { headers: { 'X-Session-ID': sessionId } });
            const data = await res.json();
            if (data.valid) {
                document.getElementById('auth-overlay').classList.add('hidden');
                window.scrollTo({ top: 0, behavior: 'instant' });
                initializeApplication();
                return;
            } else {
                localStorage.removeItem('budget_session_id');
            }
        } catch(e) {
            console.error("Session validation failed", e);
        }
    }

    try {
        const res = await fetch('/api/auth/status');
        const data = await res.json();

        const overlay = document.getElementById('auth-overlay');
        const form = document.getElementById('auth-form');
        const fallbackBtn = document.getElementById('auth-fallback-toggle');
        const title = document.getElementById('auth-title');
        const subtitle = document.getElementById('auth-subtitle');

        overlay.classList.remove('hidden');
        if (form) form.classList.add('hidden');
        if (fallbackBtn) fallbackBtn.classList.toggle('hidden', !data.has_legacy_password);
        if (title) title.textContent = "Unlock BetterBudget";
        if (subtitle) subtitle.textContent = "Verify with Windows Hello, PIN, or Windows password.";
        authNeedsSetup = false;

        // Auto-prompt Windows Hello directly in front of the app
        setTimeout(() => unlockWithWindowsHello(), 150);
    } catch (e) {
        console.error("Auth status error", e);
    }
}

async function submitAuth(e, forcedCode = null) {
    if(e) e.preventDefault();
    const pwdInput = document.getElementById('auth-password');
    const errEl = document.getElementById('auth-error');
    const password = pwdInput.value;

    const endpoint = authNeedsSetup ? '/api/auth/setup' : '/api/auth/verify';
    const payload = { password };
    if (forcedCode) payload.totp_code = forcedCode;

    try {
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await res.json();

        if (res.ok) {
            if (data.session_id) localStorage.setItem('budget_session_id', data.session_id);
            document.getElementById('auth-overlay').classList.add('hidden');
            pwdInput.value = '';
            errEl.classList.add('hidden');
            document.activeElement.blur();
            window.scrollTo({ top: 0, behavior: 'instant' });
            initializeApplication();
        } else if (res.status === 403 && data.detail === "2fa_required") {
            const totpCode = await promptFor2FA("Login");
            if (totpCode) {
                await submitAuth(null, totpCode);
            }
        } else if (res.status === 400 && data.detail === "Invalid 2FA code.") {
            alert("Invalid 2FA code. Please try again.");
            const totpCode = await promptFor2FA("Login");
            if (totpCode) {
                await submitAuth(null, totpCode);
            }
        } else {
            errEl.textContent = data.detail || "Authentication failed.";
            errEl.classList.remove('hidden');
        }
    } catch (error) {
        errEl.textContent = "Network error. Make sure backend is running.";
        errEl.classList.remove('hidden');
    }
}

async function logoutApp() {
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

async function openSessionsModal() {
    try {
        const res = await apiFetch('/api/auth/sessions');
        const data = await res.json();

        renderSessions(data.sessions, true);
        document.getElementById('sessions-overlay').classList.remove('hidden');

        if (!sessionsPollingInterval) {
            sessionsPollingInterval = setInterval(async () => {
                try {
                    const pollRes = await apiFetch('/api/auth/sessions');
                    const pollData = await pollRes.json();
                    renderSessions(pollData.sessions);
                } catch (e) {
                }
            }, 3000);
        }
    } catch (e) {
        console.error("Failed to load sessions", e);
    }
}

function closeSessionsModal() {
    document.getElementById('sessions-overlay').classList.add('hidden');

    if (sessionsPollingInterval) {
        clearInterval(sessionsPollingInterval);
        sessionsPollingInterval = null;
    }
}

function renderSessions(sessions, forceRender = false) {
    const newJson = JSON.stringify(sessions);
    if (!forceRender && newJson === currentSessionsJson) return;
    currentSessionsJson = newJson;

    const list = document.getElementById('sessions-list');
    list.innerHTML = '';

    sessions.forEach(s => {
        const createdDate = new Date(s.created_at * 1000).toLocaleString();
        const expDate = new Date(s.expires_at * 1000).toLocaleString();

        const row = document.createElement('div');
        row.className = `p-3.5 rounded-xl border ${s.is_current ? 'border-green-500/50 bg-green-900/10' : 'border-gray-700 bg-gray-800/50'} flex flex-col space-y-2.5`;

        row.innerHTML = `
            <div class="flex flex-col space-y-1">
                <span class="text-xs font-mono font-semibold text-gray-200 break-all">
                    ${s.user_agent}
                    ${s.is_current ? '<span class="text-[9px] bg-green-500/20 text-green-400 px-1.5 py-0.5 rounded ml-2 uppercase tracking-widest font-bold">This Device</span>' : ''}
                </span>
                <span class="text-[11px] text-gray-400">Logged In: ${createdDate}</span>
                <span class="text-[11px] text-gray-400">Expires: ${expDate}</span>
            </div>
            ${!s.is_current ? `<div class="pt-2 border-t border-gray-700/60 flex justify-end"><button onclick="revokeSession('${s.id}')" class="w-full sm:w-auto text-[10px] font-bold uppercase tracking-wider bg-red-600/10 hover:bg-red-600 text-red-400 hover:text-white border border-red-500/30 px-3 py-1.5 rounded transition">Revoke Access</button></div>` : ''}
        `;
        list.appendChild(row);
    });
}

async function revokeSession(id) {
    try {
        const res = await apiFetch(`/api/auth/sessions/${id}`, { method: 'DELETE' });
        if (res.ok) {
            const refreshRes = await apiFetch('/api/auth/sessions');
            const data = await refreshRes.json();
            renderSessions(data.sessions, true);
        }
    } catch (e) {
        console.error("Failed to revoke session", e);
    }
}

let lastFinancialFingerprint = null;
let driveOpenCheckDone = false;

function driveSyncHashKey() {
    const prof = (typeof activeProfile !== 'undefined' && activeProfile) ? activeProfile : 'Personal';
    return `bb_last_drive_hash_${prof}`;
}

window.hasUnsyncedDriveChanges = function () {
    if (!lastFinancialFingerprint) return false;
    const saved = localStorage.getItem(driveSyncHashKey());
    return saved !== null && saved !== lastFinancialFingerprint;
};

window.markDriveSyncedNow = function () {
    if (lastFinancialFingerprint) {
        localStorage.setItem(driveSyncHashKey(), lastFinancialFingerprint);
    }
};

function scheduleBackgroundSync() {
    clearTimeout(syncTimeout);
    const dot = document.getElementById('sync-indicator');
    const lbl = document.getElementById('sync-status');
    if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse transition-all duration-300';
    if (lbl) { lbl.textContent = 'Unsaved...'; lbl.className = 'text-[11px] font-medium text-amber-400'; }
    syncTimeout = setTimeout(() => {
        forceSync();
    }, 850);
}

async function forceSync() {
    setSyncStatus("Syncing...");

    const getVal = (id) => parseFloat(document.getElementById(id)?.value) || 0;
    const getStr = (id) => document.getElementById(id)?.value || "";

    if (!limitsData[ACTIVE_TAX_YEAR]) {
        limitsData[ACTIVE_TAX_YEAR] = { '401k': 24500, 'ira': 7500 };
    }
    limitsData[ACTIVE_TAX_YEAR]['401k'] = getVal('limit-401k');
    limitsData[ACTIVE_TAX_YEAR].ira = getVal('limit-ira');

    const payload = {
        activeYear: ACTIVE_TAX_YEAR,

        uiPreferences: {
            theme: currentThemeMode,
            accent: currentAccentColor,
            defaultTab: document.getElementById('default-tab-select') ? document.getElementById('default-tab-select').value : 'overview',
            autoLockTimer: document.getElementById('auto-lock-select') ? parseInt(document.getElementById('auto-lock-select').value) : 0
        },
        // Change the driveFolders object inside forceSync()
        driveFolders: {
            mainFolder: getStr('drive-folder-main'),
            json: getStr('drive-folder-json'), 
            csv: getStr('drive-folder-csv'),
            images: getStr('drive-folder-images'),
            sheets: getStr('drive-folder-sheets')
        },
        income: {
            yearlySalary: getVal('yearly-salary'),
            fixedMonthlyStipend: getVal('stipend'),
            taxRate: getVal('tax-rate')
        },
        deductions: {
            "401k": { type: getStr('401k-type'), value: getVal('401k-value'), taxCategory: getStr('401k-tax-type') },
            ira: { type: getStr('ira-type'), value: getVal('ira-value'), taxCategory: getStr('ira-tax-type'), matchRate: getVal('ira-match-rate'), lumpsums: iraLumpSumsData },
            savings: { type: getStr('savings-type'), value: getVal('savings-value') },
            monthlyDeductions: monthlyDeductionsData
        },
        expenses: expenseData,
        limits: limitsData,
        accounts: accountsData,
        creditCards: creditCardsData,
        physicalAssets: physicalAssetsData,
        netWorthHistory: netWorthHistoryData,
        purchases: purchasesData,
        savingsGoals: savingsGoalsData,
        retirementSettings: {
            currentAge: parseInt(document.getElementById('ret-current-age')?.value) || 30,
            retirementAge: parseInt(document.getElementById('ret-target-age')?.value) || 65,
            annualReturnRate401k: parseFloat(document.getElementById('ret-return-rate-401k')?.value) || 7.0,
            annualReturnRateIra: parseFloat(document.getElementById('ret-return-rate-ira')?.value) || 7.0,
            current401kBalance: parseFloat(document.getElementById('ret-start-401k')?.value) || 0,
            currentIraBalance: parseFloat(document.getElementById('ret-start-ira')?.value) || 0,
            employerMatchLimit: parseFloat(document.getElementById('ret-employer-match-limit')?.value) || 0,
            employerMatchRate: parseFloat(document.getElementById('ret-employer-match-rate')?.value) || 0,
            iraMatchRate: parseFloat(document.getElementById('ret-ira-match-rate')?.value) || 0,
            enableSalaryGrowth: document.getElementById('ret-enable-growth')?.checked || false,
            salaryGrowthRate: parseFloat(document.getElementById('ret-salary-growth')?.value) || 2.0,
            currentSalary: parseFloat(document.getElementById('ret-current-salary')?.value) || 0,
            contrib401k: parseFloat(document.getElementById('ret-401k-contrib')?.value) || 0,
            contrib401kType: document.getElementById('ret-401k-type')?.value || 'percentage',
            contrib401kFreq: document.getElementById('ret-401k-freq')?.value || 'monthly',
            contribIra: parseFloat(document.getElementById('ret-ira-contrib')?.value) || 0,
            contribIraType: document.getElementById('ret-ira-type')?.value || 'flat',
            contribIraFreq: document.getElementById('ret-ira-freq')?.value || 'yearly'
        }
    };

    try {
        const response = await apiFetch('/api/calculate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) throw new Error("Backend reject");
        setSyncStatus("Synced");

        const finFp = JSON.stringify({
            income: payload.income,
            deductions: payload.deductions,
            expenses: payload.expenses,
            limits: payload.limits,
            accounts: payload.accounts,
            creditCards: payload.creditCards,
            physicalAssets: payload.physicalAssets,
            purchases: payload.purchases,
            savingsGoals: payload.savingsGoals,
            retirementSettings: payload.retirementSettings
        });
        lastFinancialFingerprint = finFp;
        const hashKey = driveSyncHashKey();
        const prevSyncedHash = localStorage.getItem(hashKey);
        if (prevSyncedHash === null) {
            // Establish initial baseline without forcing an immediate upload
            localStorage.setItem(hashKey, finFp);
        } else if (!driveOpenCheckDone) {
            driveOpenCheckDone = true;
            const mode = typeof getAppPrefs === 'function' ? getAppPrefs().autoDriveSync : 'close_open';
            const driveConnected = !document.getElementById('drive-auth-view')?.classList.contains('hidden');
            if (mode === 'close_open' && prevSyncedHash !== finFp && driveConnected && window.__TAURI__ && window.__TAURI__.core) {
                window.__TAURI__.core.invoke('drive_start_sync').then(() => {
                    localStorage.setItem(hashKey, finFp);
                }).catch(() => {});
            }
        }

        const data = await response.json();
        if (data.status === 'success' && data.calculations) {
            const c = data.calculations;
            const fmt = (num) => {
                const n = Number(num) || 0;
                const sign = n < 0 ? '-' : '';
                return `${sign}$${Math.abs(n).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
            };
            const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

            // Authoritative Rust Decimal values (Single Source of Truth)
            setText('sum-gross', fmt(c.gross_monthly));
            setText('sum-stipend', `+${fmt(c.stipend)}`);
            setText('sum-taxes', `-${fmt(c.taxes)}`);
            setText('sum-401k', `-${fmt(c.deduction_401k_monthly)}`);
            const dedTot = Number(c.monthly_deductions_total) || 0;
            setText('sum-monthly-deductions', `-${fmt(dedTot)}`);
            setText('year-monthly-deductions', `-${fmt(dedTot * 12)}/yr`);
            setText('quick-deductions', `-${fmt(dedTot)} / -${fmt(dedTot * 12)}`);
            setText('condensed-deductions', `-${fmt(dedTot)} / -${fmt(dedTot * 12)}`);
            setText('sum-net', fmt(c.net_income));
            setText('sum-ira', `-${fmt(c.ira_monthly_cash_flow)}`);
            setText('sum-savings', `-${fmt(c.savings_monthly)}`);
            setText('sum-expenses', `-${fmt(c.total_expenses)}`);
            setText('sum-remaining', fmt(c.remaining_balance));
            setText('sum-yearly-remaining', fmt(c.yearly_remaining_balance));
            setText('sum-accounts-subtotal', fmt(c.total_liquid));
            setText('sum-creditcards-subtotal', fmt(c.total_debt));
            setText('sum-assets-subtotal', fmt(c.total_assets));
            setText('sum-net-worth', fmt(c.net_worth));

            // Editorial Hero Ledger Strip & Cash-Flow Allocation Bar
            setText('hero-net-worth', fmt(c.net_worth));
            setText('hero-liquid', fmt(c.total_liquid));
            setText('hero-assets', fmt(c.total_assets));
            setText('hero-debt', fmt(c.total_debt));
            setText('hero-surplus', fmt(c.remaining_balance));

            const grossTot = Math.max(0.01, (Number(c.total_gross_monthly) || 0));
            const taxesV = Math.max(0, Number(c.taxes) || 0);
            const retV = Math.max(0, (Number(c.deduction_401k_monthly) || 0) + (Number(c.ira_monthly_cash_flow) || 0));
            const savV = Math.max(0, Number(c.savings_monthly) || 0);
            const expV = Math.max(0, (Number(c.total_expenses) || 0) + (Number(c.monthly_deductions_total) || 0));
            const remV = Math.max(0, Number(c.remaining_balance) || 0);
            const segTot = Math.max(0.01, taxesV + retV + savV + expV + remV);
            const setW = (id, pctId, v) => {
                const pct = (v / segTot) * 100;
                const el = document.getElementById(id);
                if (el) el.style.width = `${pct.toFixed(1)}%`;
                const pel = document.getElementById(pctId);
                if (pel) pel.textContent = `${pct.toFixed(1)}%`;
            };
            setW('bar-seg-taxes', 'pct-taxes', taxesV);
            setW('bar-seg-ret', 'pct-ret', retV);
            setW('bar-seg-sav', 'pct-sav', savV);
            setW('bar-seg-exp', 'pct-exp', expV);
            setW('bar-seg-rem', 'pct-rem', remV);
            const savedPct = Math.min(100, Math.round(((retV + savV + remV) / grossTot) * 100));
            setText('hero-savings-rate', `${savedPct}% Saved / Invested`);

            if (typeof updateRetirementSandbox === 'function') updateRetirementSandbox();
            if (typeof renderDebtPayoffPlanner === 'function') renderDebtPayoffPlanner();
            if (typeof renderUpcomingRenewals === 'function') renderUpcomingRenewals();
            if (typeof renderNetWorthMomentum === 'function') renderNetWorthMomentum(c.net_worth);
            if (typeof renderBudgetVsActual === 'function') renderBudgetVsActual();
            if (typeof applyZeroValueMuting === 'function') applyZeroValueMuting();

            if (c.retirement_projections) {
                const proj = c.retirement_projections;
                setText('proj-val-401k', fmt(proj.fv_401k));
                setText('proj-val-ira', fmt(proj.fv_ira));
                setText('proj-val-total', fmt(proj.total_nest_egg));
                if (Array.isArray(proj.timeline) && proj.timeline.length > 0 && typeof updateRetirementChart === 'function') {
                    updateRetirementChart(proj.timeline);
                }
            }
        }
    } catch (error) {
        console.warn(error);
        setSyncStatus("Offline", true);
    }
}

async function uploadBackupToDrive() {
    setSyncStatus("Initiating JSON backup...");
    toggleGlobalUiLock(true);
    try {
        const res = await apiFetch('/api/export/drive/backup', { method: 'POST' });
        const data = await res.json();
        if (data.status === 'started') {
            checkUploadStatus();
        } else {
            toggleGlobalUiLock(false);
            setSyncStatus(data.message || "Upload Already Running", true);
        }
    } catch (e) {
        toggleGlobalUiLock(false);
        setSyncStatus("Drive Error", true);
    }
}

async function uploadSpreadsheetToDrive() {
    setSyncStatus("Initiating CSV upload...");
    toggleGlobalUiLock(true);
    try {
        const res = await apiFetch('/api/export/drive/spreadsheet', { method: 'POST' });
        const data = await res.json();
        if (data.status === 'started') {
            checkUploadStatus();
        } else {
            toggleGlobalUiLock(false);
            setSyncStatus(data.message || "Upload Already Running", true);
        }
    } catch (e) {
        toggleGlobalUiLock(false);
        setSyncStatus("Drive Error", true);
    }
}

async function uploadSheetsToDrive() {
    setSyncStatus("Initiating Sheet upload...");
    toggleGlobalUiLock(true);
    try {
        const res = await apiFetch('/api/export/drive/sheets', { method: 'POST' });
        const data = await res.json();
        if (data.status === 'started') {
            checkUploadStatus();
        } else {
            toggleGlobalUiLock(false);
            setSyncStatus(data.message || "Upload Already Running", true);
        }
    } catch (e) {
        toggleGlobalUiLock(false);
        setSyncStatus("Drive Error", true);
    }
}

async function uploadImagesToDrive() {
    setSyncStatus("Initiating background upload...");
    try {
        const res = await apiFetch('/api/export/drive/images', { method: 'POST' });
        const data = await res.json();
        if (data.status === 'started') {
            checkUploadStatus();
        } else {
            setSyncStatus("Upload Already Running", true);
        }
    } catch (e) {
        setSyncStatus("Drive Error", true);
    }
}

function startGlobalMonitor() {
    // In Tauri desktop mode, progress is pushed natively via the 'sync-progress' event (no polling needed)
    if (window.__TAURI__ && window.__TAURI__.event && window.__TAURI__.event.listen) {
        return;
    }
    if (!globalSyncMonitor) {
        globalSyncMonitor = setInterval(async () => {
            if (!uploadPollingInterval && !isShowingCompletion) {
                try {
                    const res = await apiFetch('/api/upload/status');
                    const state = await res.json();

                    if (state.is_active) {
                        checkUploadStatus();
                    }
                } catch (e) {
                }
            }
        }, 1000);
    }
}

async function checkUploadStatus(pushedState = null) {
    try {
        let state = pushedState;
        if (!state) {
            const res = await apiFetch('/api/upload/status');
            state = await res.json();
        }
        const isTauriEventDriven = !!(window.__TAURI__ && window.__TAURI__.event && window.__TAURI__.event.listen);

        const wrapper = document.getElementById('progress-wrapper');
        const msg = document.getElementById('progress-message');
        const bar = document.getElementById('progress-bar');
        const text = document.getElementById('progress-text');
        const titleEl = document.getElementById('progress-title');
        const spinner = document.getElementById('progress-spinner');
        const spinnerMini = document.getElementById('progress-minimized-spinner');
        const pctBadge = document.getElementById('progress-minimized-pct');

        if (state.is_active) {
            if (!isBackgroundProcessActive) isProgressMinimized = false;
            isBackgroundProcessActive = true;

            // Dynamically lock or unlock screen based on backend task stage
            if (state.lock_ui) {
                toggleGlobalUiLock(true);
                toggleBackgroundLocks(true);
            } else {
                toggleGlobalUiLock(false);
                toggleBackgroundLocks(true);
            }

            if (!bar.classList.contains('bg-amber-500')) {
                bar.classList.remove('bg-green-500', 'bg-red-500');
                bar.classList.add('bg-amber-500');
                if (spinnerMini) {
                    spinnerMini.classList.remove('text-green-500', 'text-red-500');
                    spinnerMini.classList.add('text-amber-500');
                }
            }

            wrapper.classList.remove('hidden');
            updateProgressVisibility();

            if (spinner) spinner.classList.add('animate-spin');
            if (spinnerMini) spinnerMini.classList.add('animate-spin');

            msg.textContent = state.message;
            if (titleEl && state.title) titleEl.textContent = state.title;

            const btn = document.getElementById('cancel-task-btn');
            if (btn) {
                if (state.cancellable) {
                    btn.classList.remove('hidden');
                    btn.disabled = false;
                } else {
                    btn.classList.add('hidden');
                }
            }

            let pct = 0;
            if (state.total > 0) {
                pct = (state.current / state.total) * 100;
            } else if (state.total === 1) {
                pct = 100;
            }
            bar.style.width = `${pct}%`;
            text.textContent = state.total > 1 ? `${state.current} / ${state.total}` : `Processing...`;

            if (pctBadge && state.total > 1) {
                pctBadge.textContent = `${Math.round(pct)}%`;
                pctBadge.classList.remove('hidden');
            } else if (pctBadge) {
                pctBadge.classList.add('hidden');
            }

            if (!uploadPollingInterval && !isTauriEventDriven) {
                uploadPollingInterval = setInterval(checkUploadStatus, 1500);
            }
        } else {
            if (uploadPollingInterval || (isTauriEventDriven && isBackgroundProcessActive)) {
                if (uploadPollingInterval) {
                    clearInterval(uploadPollingInterval);
                    uploadPollingInterval = null;
                }

                isShowingCompletion = true;

                if (spinner) spinner.classList.remove('animate-spin');
                if (spinnerMini) spinnerMini.classList.remove('animate-spin');

                msg.textContent = state.message;
                bar.style.width = state.error ? '100%' : '100%';

                if (state.error) {
                    bar.classList.replace('bg-amber-500', 'bg-red-500');
                    if (spinnerMini) spinnerMini.classList.replace('text-amber-500', 'text-red-500');
                } else {
                    bar.classList.replace('bg-amber-500', 'bg-green-500');
                    if (spinnerMini) spinnerMini.classList.replace('text-amber-500', 'text-green-500');
                }

                setTimeout(() => {
                    wrapper.classList.add('hidden');
                    bar.classList.remove('bg-green-500', 'bg-red-500');
                    bar.classList.add('bg-amber-500');
                    if (spinnerMini) {
                        spinnerMini.classList.remove('text-green-500', 'text-red-500');
                        spinnerMini.classList.add('text-amber-500');
                    }

                    bar.style.width = '0%';
                    if (pctBadge) pctBadge.classList.add('hidden');

                    setSyncStatus(state.error ? "Task Error" : "Task Complete", state.error);

                    isShowingCompletion = false;

                    if (isBackgroundProcessActive) {
                        isBackgroundProcessActive = false;
                        toggleGlobalUiLock(false);
                        toggleBackgroundLocks(false);
                    }

                    if (!state.error && (state.message.includes("Image Upload") || state.message.includes("Pruned"))) {
                        isInitializing = true;
                        initializeApplication();
                    }
                }, 3000);
            } else if (!wrapper.classList.contains('hidden') && !isShowingCompletion) {
                wrapper.classList.add('hidden');
                if (isBackgroundProcessActive) {
                    isBackgroundProcessActive = false;
                    toggleGlobalUiLock(false);
                    toggleBackgroundLocks(false);
                }
            }
        }
    } catch (e) {
        console.warn("Status check failed", e);
    }
}

async function cancelBackgroundTask() {
    try {
        const btn = document.getElementById('cancel-task-btn');
        if (btn) btn.disabled = true;

        document.getElementById('progress-message').textContent = "Cancelling request...";

        await apiFetch('/api/upload/cancel', { method: 'POST' });
    } catch (e) {
        console.error("Failed to cancel background task:", e);
    }
}

// --- RESTORE LOGIC ---

async function handleLocalRestore(input) {
    const file = input.files[0];
    if (!file) return;
    if (!confirm("Are you sure you want to restore from this local ZIP?")) { input.value = ''; return; }

    let totpCode = null;
    if (is2FAEnabled) {
        totpCode = await promptFor2FA("Restore Backup");
        if (!totpCode) { input.value = ''; return; }
    }

    toggleGlobalUiLock(true, "Restoring Local Backup", "Extracting JSON config...");
    const formData = new FormData();
    formData.append("file", file);

    const headers = {};
    if (totpCode) headers['X-TOTP-Code'] = totpCode;

    try {
        const res = await apiFetch('/api/restore/local', {
            method: 'POST',
            headers: headers,
            body: formData
        });
        const data = await res.json();
        if (data.status === 'success') window.location.reload();
        else { toggleGlobalUiLock(false); alert(data.message || "Failed."); }
    } catch (e) {
        toggleGlobalUiLock(false); alert("Error uploading backup.");
    }
    input.value = '';
}

async function openCloudRestoreModal() {
    document.getElementById('cloud-restore-overlay').classList.remove('hidden');
    const listContainer = document.getElementById('cloud-backups-list');
    listContainer.innerHTML = '<div class="flex items-center justify-center h-full text-gray-500 text-sm italic">Loading backups...</div>';

    try {
        const res = await apiFetch('/api/drive/backups');
        const data = await res.json();

        if (data.status === 'success') {
            listContainer.innerHTML = '';
            if (data.backups.length === 0) {
                listContainer.innerHTML = '<div class="text-sm text-gray-400 p-4 text-center">No backups found for this profile.</div>';
                return;
            }

            data.backups.forEach(backup => {
                const rawDate = backup.name.replace("Backup - ", "");
                const prettyDate = rawDate.replace("_", " at ").replace(/-/g, "/").replace(/\/(\d{2})\/(\d{2})$/, ":$1:$2"); // Rough formatting hack

                const row = document.createElement('div');
                row.className = 'bg-gray-900/50 p-3 rounded-lg border border-gray-700/50 flex items-center justify-between hover:bg-gray-800 transition';
                row.innerHTML = `
                    <div class="flex flex-col">
                        <span class="text-xs font-bold text-gray-200">${backup.name}</span>
                        <span class="text-[10px] text-gray-500">Drive ID: ${backup.id}</span>
                    </div>
                    <button onclick="confirmCloudRestore('${backup.id}', '${backup.name}')" class="bg-cyan-600/20 hover:bg-cyan-600 text-cyan-400 hover:text-white border border-cyan-500/30 px-3 py-1.5 rounded text-xs font-bold transition whitespace-nowrap">
                        Restore
                    </button>
                `;
                listContainer.appendChild(row);
            });
        } else {
            listContainer.innerHTML = `<div class="text-sm text-red-400 p-4 text-center">${data.message}</div>`;
        }
    } catch (e) {
        listContainer.innerHTML = '<div class="text-sm text-red-400 p-4 text-center">Network error loading backups.</div>';
    }
}

function closeCloudRestoreModal() {
    document.getElementById('cloud-restore-overlay').classList.add('hidden');
}

async function confirmCloudRestore(folderId, folderName) {
    if (!confirm(`Are you sure you want to restore from ${folderName}?`)) return;
    closeCloudRestoreModal();

    let totpCode = null;
    if (is2FAEnabled) {
        totpCode = await promptFor2FA("Restore Cloud Backup");
        if (!totpCode) return;
    }

    toggleGlobalUiLock(true, "Restoring Cloud Backup", "Downloading config...");
    try {
        const res = await apiFetch('/api/drive/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ backup_folder_id: folderId, totp_code: totpCode })
        });
        const data = await res.json();
        if (data.status === 'success') window.location.reload();
        else { toggleGlobalUiLock(false); alert(data.message || "Failed."); }
    } catch (e) {
        toggleGlobalUiLock(false); alert("Error communicating with Drive.");
    }
}
// --- PASSWORD MANAGEMENT LOGIC ---
async function changeMasterPassword() {
    if (isBackgroundProcessActive || isUiGloballyLocked) { alert("Settings are locked."); return; }

    const currentPw = document.getElementById('cp-current').value;
    const newPw = document.getElementById('cp-new').value;

    if (!currentPw || !newPw) { alert("Please enter both passwords."); return; }
    if (currentPw === newPw) { alert("New password must be different."); return; }
    if (!confirm("Change master password? All other sessions will be logged out.")) return;

    let totpCode = null;
    if (is2FAEnabled) {
        totpCode = await promptFor2FA("Change Password");
        if (!totpCode) return; // Cancelled
    }

    setSyncStatus("Updating password...");
    try {
        const res = await apiFetch('/api/auth/change_password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ current_password: currentPw, new_password: newPw, totp_code: totpCode })
        });
        const data = await res.json();

        if (data.status === 'success') {
            setSyncStatus("Password Updated");
            document.getElementById('cp-current').value = '';
            document.getElementById('cp-new').value = '';
            alert("Success! Password changed.");
        } else {
            setSyncStatus("Change Failed", true);
            alert(data.detail || "Failed to change password.");
        }
    } catch (e) {
        setSyncStatus("Password Error", true);
        alert("Error: Incorrect password or 2FA code.");
    }
}
// Add at the top or bottom of api.js
function promptFor2FA(actionTitle) {
    return new Promise((resolve) => {
        const overlay = document.getElementById('totp-overlay');
        const input = document.getElementById('totp-input');
        const title = document.getElementById('totp-action-title');
        const form = document.getElementById('totp-form');

        title.textContent = `2FA Required: ${actionTitle}`;
        input.value = '';
        overlay.classList.remove('hidden');
        input.focus();

        form.onsubmit = (e) => {
            e.preventDefault();
            overlay.classList.add('hidden');
            resolve(input.value);
        };

        document.getElementById('totp-cancel-btn').onclick = () => {
            overlay.classList.add('hidden');
            resolve(null);
        };
    });
}

async function load2FAStatus() {
    try {
        // Appended a timestamp cache-buster to ensure the browser never caches a stale state
        const res = await apiFetch(`/api/auth/2fa/status?t=${Date.now()}`);
        const data = await res.json();
        is2FAEnabled = data.totp_enabled;

        const text = document.getElementById('2fa-status-text');
        const dot = document.getElementById('2fa-indicator');
        const btn = document.getElementById('btn-toggle-2fa');

        if (is2FAEnabled) {
            text.textContent = "2FA is Enabled";
            dot.className = "w-2.5 h-2.5 rounded-full bg-green-500 mr-2 shadow-[0_0_5px_#22c55e]";
            btn.textContent = "Disable 2FA";
            btn.onclick = disable2FA;
            btn.className = "bg-red-900/30 hover:bg-red-900/50 text-red-400 border border-red-800/50 text-xs font-bold py-1.5 px-3 rounded transition shadow-sm";
        } else {
            text.textContent = "2FA is Disabled";
            dot.className = "w-2.5 h-2.5 rounded-full bg-red-500 mr-2 shadow-[0_0_5px_#ef4444]";
            btn.textContent = "Enable 2FA";
            btn.onclick = initiate2FASetup;
            btn.className = "bg-gray-700 hover:bg-gray-600 text-white text-xs font-bold py-1.5 px-3 rounded transition shadow-sm";
        }
    } catch(e) {
        console.error("Failed to load 2FA status", e);
    }
}

async function initiate2FASetup() {
    try {
        const res = await apiFetch('/api/auth/2fa/setup');
        const data = await res.json();

        // Open the modal instead of the inline view
        document.getElementById('2fa-setup-overlay').classList.remove('hidden');
        document.getElementById('2fa-qr-code').src = data.qr_code;
        document.getElementById('2fa-secret-key').textContent = data.secret;

        const codeInput = document.getElementById('2fa-setup-code');
        codeInput.value = '';
        setTimeout(() => codeInput.focus(), 100); // Focus input for quick typing
    } catch(e) {
        alert("Failed to initiate 2FA setup.");
    }
}

function cancel2FASetup() {
    // Hide the modal
    document.getElementById('2fa-setup-overlay').classList.add('hidden');
}

async function confirm2FASetup() {
    const code = document.getElementById('2fa-setup-code').value;
    if (!code) return;

    try {
        const res = await apiFetch('/api/auth/2fa/enable', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ totp_code: code })
        });

        if (res.ok) {
            alert("2FA has been successfully enabled!");
            cancel2FASetup();
            load2FAStatus();
        } else {
            alert("Invalid code. Please try again.");
        }
    } catch(e) {
        alert("Verification failed.");
    }
}

async function disable2FA() {
    const code = await promptFor2FA("Disable 2FA");
    if (!code) return;

    try {
        const res = await apiFetch('/api/auth/2fa/disable', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ totp_code: code })
        });

        if (res.ok) {
            alert("2FA has been disabled.");
            load2FAStatus();
        } else {
            alert("Invalid code. 2FA was not disabled.");
        }
    } catch(e) {
        alert("Failed to disable 2FA.");
    }
}