// BetterBudget Power Features — Retirement Sandbox, Debt Payoff Planner,
// Savings Goals, Upcoming Renewals, Insurance Report, Purchase-to-Asset,
// Bulk Actions, Pinnable Overview Pane, Keyboard Polish & Local Snapshots.
(function () {
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const DEFAULT_PREFS = {
        currencySymbol: '$',
        wholeDollars: false,
        dateFormat: 'YYYY-MM-DD',
        inflationRate: 2.5,
        swrRate: 4.0,
        payFreq: 'bi-weekly',
        workHoursBasis: 'gross',
        workHoursPerWeek: 40,
        autoDriveSync: 'close_open',
        snapshotOnClose: true,
        snapshotRetention: 5,
        categoryRules: [],
        importHistory: []
    };

    window.getAppPrefs = function () {
        try {
            const raw = localStorage.getItem('bb_app_prefs_v1');
            if (raw) {
                const parsed = { ...DEFAULT_PREFS, ...JSON.parse(raw) };
                if (parsed.autoDriveSync === true) parsed.autoDriveSync = 'close_open';
                if (parsed.autoDriveSync === false) parsed.autoDriveSync = 'manual';
                return parsed;
            }
        } catch (_) {}
        return { ...DEFAULT_PREFS };
    };

    const fmt = (n) => {
        const p = window.getAppPrefs();
        const num = Number(n) || 0;
        const frac = p.wholeDollars ? 0 : 2;
        return `${p.currencySymbol}${num.toLocaleString('en-US', { minimumFractionDigits: frac, maximumFractionDigits: frac })}`;
    };
    const fmt0 = (n) => {
        const p = window.getAppPrefs();
        return `${p.currencySymbol}${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
    };
    window.formatAppCurrency = fmt;
    window.formatAppDate = function (isoStr) {
        const s = String(isoStr || '').trim();
        const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return s;
        const df = window.getAppPrefs().dateFormat;
        if (df === 'MM/DD/YYYY') return `${m[2]}/${m[3]}/${m[1]}`;
        if (df === 'DD/MM/YYYY') return `${m[3]}/${m[2]}/${m[1]}`;
        return s;
    };

    // =========================================================================
    // 1. INTERACTIVE RETIREMENT "WHAT-IF" SANDBOX
    // =========================================================================
    function freqPeriods(freq) {
        if (freq === 'weekly') return 52;
        if (freq === 'biweekly') return 26;
        if (freq === 'yearly') return 1;
        return 12;
    }

    function simulateRetirementDetailed(opts) {
        const years = Math.max(0, Math.min(60, opts.targetAge - opts.curAge));
        const r401 = Math.max(0, opts.rate401) / 100;
        const rIra = Math.max(0, opts.rateIra) / 100;
        const p401 = freqPeriods(opts.freq401);
        const pIra = freqPeriods(opts.freqIra);
        const pr401 = r401 / p401;
        const prIra = rIra / pIra;

        let bal401 = Math.max(0, opts.start401);
        let balIra = Math.max(0, opts.startIra);
        let balExtra = 0;
        let salary = Math.max(0, opts.salary);
        const growth = opts.enableGrowth ? (Math.max(0, opts.salaryGrowth) / 100) : 0;

        for (let y = 0; y < years; y++) {
            // 401k periodic compounding with IRS cap + employer match
            const empAnnualRaw = opts.type401 === 'percentage'
                ? salary * (opts.contrib401 / 100)
                : opts.contrib401 * p401;
            const empAnnual = Math.min(empAnnualRaw, opts.limit401 > 0 ? opts.limit401 : Infinity);
            const matchEligiblePct = opts.type401 === 'percentage'
                ? Math.min(opts.contrib401, opts.matchLimit)
                : (salary > 0 ? Math.min((empAnnual / salary) * 100, opts.matchLimit) : 0);
            const matchAnnual = salary * (matchEligiblePct / 100) * (opts.matchRate / 100);
            const per401 = (empAnnual + matchAnnual) / p401;
            for (let k = 0; k < p401; k++) {
                bal401 = bal401 * (1 + pr401) + per401;
            }

            // IRA periodic compounding with IRS cap
            const iraAnnualRaw = opts.typeIra === 'percentage'
                ? salary * (opts.contribIra / 100)
                : opts.contribIra * pIra;
            const iraAnnual = Math.min(iraAnnualRaw, opts.limitIra > 0 ? opts.limitIra : Infinity);
            const perIra = iraAnnual / pIra;
            for (let k = 0; k < pIra; k++) {
                balIra = balIra * (1 + prIra) + perIra;
            }

            // Extra monthly savings from sandbox slider (compounded monthly at scenario rate)
            const mRate = r401 / 12;
            for (let m = 0; m < 12; m++) {
                balExtra = balExtra * (1 + mRate) + Math.max(0, opts.extraMonthly);
            }

            if (growth > 0) salary *= (1 + growth);
        }

        const nominal = bal401 + balIra + balExtra;
        const infl = 1 + ((Number(window.getAppPrefs().inflationRate) || 2.5) / 100);
        return opts.realDollars ? (nominal / Math.pow(infl, years)) : nominal;
    }

    window.resetRetirementSandbox = function () {
        const extraEl = document.getElementById('sb-extra-monthly');
        const ageEl = document.getElementById('sb-target-age');
        const rateEl = document.getElementById('sb-return-rate');
        const realEl = document.getElementById('sb-real-dollars');
        if (extraEl) extraEl.value = 0;
        if (ageEl) { delete ageEl.dataset.touched; }
        if (rateEl) { delete rateEl.dataset.touched; }
        if (realEl) realEl.checked = false;
        window.syncSandboxDefaults();
    };

    window.updateRetirementSandbox = function () {
        const extraEl = document.getElementById('sb-extra-monthly');
        const ageEl = document.getElementById('sb-target-age');
        const rateEl = document.getElementById('sb-return-rate');
        const realEl = document.getElementById('sb-real-dollars');
        const outEl = document.getElementById('sb-output');
        const baseSummaryEl = document.getElementById('sb-baseline-summary');
        if (!extraEl || !ageEl || !rateEl || !outEl) return;

        const curAge = parseInt(document.getElementById('ret-current-age')?.value) || 30;
        const baseTargetAge = parseInt(document.getElementById('ret-target-age')?.value) || 65;
        const baseRate401 = parseFloat(document.getElementById('ret-return-rate-401k')?.value) || 7.0;
        const baseRateIra = parseFloat(document.getElementById('ret-return-rate-ira')?.value) || 7.0;
        const start401 = parseFloat(document.getElementById('ret-start-401k')?.value) || 0;
        const startIra = parseFloat(document.getElementById('ret-start-ira')?.value) || 0;
        const salary = parseFloat(document.getElementById('ret-current-salary')?.value)
            || parseFloat(document.getElementById('yearly-salary')?.value) || 0;

        const baseOpts = {
            curAge,
            targetAge: baseTargetAge,
            rate401: baseRate401,
            rateIra: baseRateIra,
            start401,
            startIra,
            salary,
            contrib401: parseFloat(document.getElementById('ret-401k-contrib')?.value) || 0,
            type401: document.getElementById('ret-401k-type')?.value || 'percentage',
            freq401: document.getElementById('ret-401k-freq')?.value || 'monthly',
            contribIra: parseFloat(document.getElementById('ret-ira-contrib')?.value) || 0,
            typeIra: document.getElementById('ret-ira-type')?.value || 'flat',
            freqIra: document.getElementById('ret-ira-freq')?.value || 'yearly',
            matchLimit: parseFloat(document.getElementById('ret-employer-match-limit')?.value) || 0,
            matchRate: parseFloat(document.getElementById('ret-employer-match-rate')?.value) || 0,
            enableGrowth: Boolean(document.getElementById('ret-enable-growth')?.checked),
            salaryGrowth: parseFloat(document.getElementById('ret-salary-growth')?.value) || 0,
            limit401: parseFloat(document.getElementById('limit-401k')?.value) || 24500,
            limitIra: parseFloat(document.getElementById('limit-ira')?.value) || 7500,
            extraMonthly: 0,
            realDollars: false
        };

        const extraMonthly = parseFloat(extraEl.value) || 0;
        const targetAge = parseInt(ageEl.value) || baseTargetAge;
        const rate = parseFloat(rateEl.value) || baseRate401;
        const realDollars = Boolean(realEl && realEl.checked);

        const setLbl = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
        setLbl('sb-extra-val', `+${fmt0(extraMonthly)}`);
        setLbl('sb-age-val', `${targetAge} (${Math.max(0, targetAge - curAge)}y)`);
        setLbl('sb-rate-val', `${rate.toFixed(1)}%`);

        // Read the authoritative Rust Total Nest Egg if available so baseline matches 100%
        const liveNestText = document.getElementById('proj-val-total')?.textContent || '';
        const liveNestVal = parseFloat(liveNestText.replace(/[^0-9.-]/g, ''));

        const prefs = window.getAppPrefs();
        const inflRate = Number(prefs.inflationRate) || 2.5;
        const swrRate = Number(prefs.swrRate) || 4.0;
        const inflBase = 1 + (inflRate / 100);

        const simBaseNominal = simulateRetirementDetailed(baseOpts);
        const simBase = realDollars ? (simBaseNominal / Math.pow(inflBase, Math.max(0, baseTargetAge - curAge))) : simBaseNominal;
        const simScen = simulateRetirementDetailed({
            ...baseOpts,
            targetAge,
            rate401: rate,
            rateIra: rate,
            extraMonthly,
            realDollars
        });

        const isAtBaseline = extraMonthly === 0 && targetAge === baseTargetAge && Math.abs(rate - baseRate401) < 0.05 && Math.abs(rate - baseRateIra) < 0.05;
        const anchorBase = (!isNaN(liveNestVal) && liveNestVal > 0)
            ? (realDollars ? liveNestVal / Math.pow(inflBase, Math.max(0, baseTargetAge - curAge)) : liveNestVal)
            : simBase;
        const delta = isAtBaseline ? 0 : (simScen - simBase);
        const displayFv = Math.max(0, anchorBase + delta);
        const safeMonthly = (displayFv * (swrRate / 100)) / 12;

        if (baseSummaryEl) {
            baseSummaryEl.textContent = `Anchored to your Retirement Plan above (${fmt0(start401 + startIra)} starting balance · Age ${curAge} → ${baseTargetAge} · ${baseRate401}% return = ${fmt0(anchorBase)}${realDollars ? " in today's $" : ''})`;
        }

        outEl.innerHTML = `
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div class="bg-gray-900/70 border border-gray-700/60 rounded p-2">
                    <div class="text-[9px] uppercase tracking-wider text-gray-400">What-If Nest Egg</div>
                    <div class="text-sm font-mono font-bold text-brand-300 mt-0.5">${fmt0(displayFv)}</div>
                    <div class="text-[9px] text-gray-500 mt-0.5">At Age ${targetAge} (${realDollars ? "today's purchasing power" : "future dollars"})</div>
                </div>
                <div class="bg-gray-900/70 border border-gray-700/60 rounded p-2">
                    <div class="text-[9px] uppercase tracking-wider text-gray-400">Change vs. Plan</div>
                    <div class="text-sm font-mono font-bold ${delta > 0 ? 'text-emerald-400' : (delta < 0 ? 'text-rose-400' : 'text-gray-300')} mt-0.5">${delta >= 0 ? '+' : ''}${fmt0(delta)}</div>
                    <div class="text-[9px] text-gray-500 mt-0.5">vs. ${fmt0(anchorBase)} current plan</div>
                </div>
                <div class="bg-gray-900/70 border border-gray-700/60 rounded p-2">
                    <div class="text-[9px] uppercase tracking-wider text-gray-400">Est. Monthly Income</div>
                    <div class="text-sm font-mono font-bold text-gray-200 mt-0.5">${fmt0(safeMonthly)}/mo</div>
                    <div class="text-[9px] text-gray-500 mt-0.5">${swrRate.toFixed(1)}% annual safe withdrawal ÷ 12</div>
                </div>
            </div>
        `;
    };

    window.syncSandboxDefaults = function () {
        const baseAge = parseInt(document.getElementById('ret-target-age')?.value) || 65;
        const baseRate = parseFloat(document.getElementById('ret-return-rate-401k')?.value) || 7.0;
        const ageEl = document.getElementById('sb-target-age');
        const rateEl = document.getElementById('sb-return-rate');
        if (ageEl && !ageEl.dataset.touched) ageEl.value = Math.min(75, Math.max(50, baseAge));
        if (rateEl && !rateEl.dataset.touched) rateEl.value = Math.min(12, Math.max(3, baseRate));
        window.updateRetirementSandbox();
    };

    // =========================================================================
    // 2. DEBT PAYOFF PLANNER (AVALANCHE VS. SNOWBALL)
    // =========================================================================
    function simulateDebtStrategy(cards, extraMonthly, strategy) {
        let debts = cards
            .map(c => ({
                name: c.name || 'Line',
                bal: Math.max(0, parseFloat(c.balance) || 0),
                apr: Math.max(0, parseFloat(c.apr) || 0),
                min: Math.max(0, parseFloat(c.minPayment) || 0)
            }))
            .filter(d => d.bal > 0.01);

        if (debts.length === 0) return { months: 0, totalInterest: 0, paidOff: true };

        // Default min payment to 2% of balance ($25 floor) if user left it blank
        debts.forEach(d => {
            if (d.min <= 0) d.min = Math.max(25, Math.round(d.bal * 0.02));
        });

        let months = 0;
        let totalInterest = 0;
        const maxMonths = 360;

        while (months < maxMonths && debts.some(d => d.bal > 0.01)) {
            months++;
            // Accrue monthly interest
            debts.forEach(d => {
                if (d.bal > 0) {
                    const interest = d.bal * (d.apr / 100 / 12);
                    d.bal += interest;
                    totalInterest += interest;
                }
            });

            // Pay minimums first
            let pool = Math.max(0, extraMonthly);
            debts.forEach(d => {
                if (d.bal > 0) {
                    const pay = Math.min(d.bal, d.min);
                    d.bal -= pay;
                    if (pay < d.min) pool += (d.min - pay);
                } else {
                    pool += d.min;
                }
            });

            // Direct remaining pool according to strategy
            const active = debts.filter(d => d.bal > 0.01);
            active.sort((a, b) => strategy === 'avalanche' ? (b.apr - a.apr) : (a.bal - b.bal));
            for (const d of active) {
                if (pool <= 0.01) break;
                const pay = Math.min(d.bal, pool);
                d.bal -= pay;
                pool -= pay;
            }
        }
        return { months, totalInterest, paidOff: !debts.some(d => d.bal > 0.01) };
    }

    function formatMonthsEta(months) {
        if (months <= 0) return 'Debt Free';
        const d = new Date();
        d.setMonth(d.getMonth() + months);
        const yrs = Math.floor(months / 12);
        const rem = months % 12;
        const span = yrs > 0 ? `${yrs}y ${rem}m` : `${rem}m`;
        return `${MONTHS[d.getMonth()]} ${d.getFullYear()} (${span})`;
    }

    window.renderDebtPayoffPlanner = function () {
        const box = document.getElementById('bb-debt-planner-body');
        if (!box) return;
        const cards = (typeof creditCardsData !== 'undefined' && Array.isArray(creditCardsData)) ? creditCardsData : [];
        const totalBal = cards.reduce((s, c) => s + (parseFloat(c.balance) || 0), 0);
        if (totalBal <= 0.01) {
            box.innerHTML = '<div class="text-xs text-emerald-400 py-1">Zero credit balance — you are debt-free!</div>';
            return;
        }
        const extra = parseFloat(document.getElementById('bb-debt-extra')?.value) || 0;
        const av = simulateDebtStrategy(cards, extra, 'avalanche');
        const sb = simulateDebtStrategy(cards, extra, 'snowball');
        const baseAv = simulateDebtStrategy(cards, 0, 'avalanche');
        const savedVsMin = Math.max(0, baseAv.totalInterest - av.totalInterest);

        box.innerHTML = `
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div class="bg-gray-900/70 border border-brand-500/30 rounded p-2.5">
                    <div class="flex items-center justify-between">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-brand-300">Avalanche (Highest APR)</span>
                        <span class="text-[10px] font-mono text-gray-400">${av.paidOff ? formatMonthsEta(av.months) : '30+ yrs'}</span>
                    </div>
                    <div class="text-xs font-mono text-gray-200 mt-1">Total Interest: <b class="text-rose-400">${fmt(av.totalInterest)}</b></div>
                </div>
                <div class="bg-gray-900/70 border border-gray-700/70 rounded p-2.5">
                    <div class="flex items-center justify-between">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-cyan-300">Snowball (Lowest Bal)</span>
                        <span class="text-[10px] font-mono text-gray-400">${sb.paidOff ? formatMonthsEta(sb.months) : '30+ yrs'}</span>
                    </div>
                    <div class="text-xs font-mono text-gray-200 mt-1">Total Interest: <b class="text-rose-400">${fmt(sb.totalInterest)}</b></div>
                </div>
            </div>
            ${extra > 0 ? `<div class="text-[11px] text-emerald-400 mt-2 font-mono">Adding +${fmt(extra)}/mo saves <b>${fmt(savedVsMin)}</b> in interest and finishes ${Math.max(0, baseAv.months - av.months)} months sooner.</div>` : ''}
        `;
    };

    // =========================================================================
    // 3. SAVINGS GOALS / SINKING FUNDS
    // =========================================================================
    window.renderSavingsGoals = function () {
        const list = document.getElementById('bb-savings-goals-list');
        if (!list) return;
        const goals = (typeof savingsGoalsData !== 'undefined' && Array.isArray(savingsGoalsData)) ? savingsGoalsData : [];
        if (goals.length === 0) {
            list.innerHTML = '<div class="text-xs text-gray-500 italic py-2">No savings goals yet. Click "+ Goal" to track an emergency fund, travel, or major purchase.</div>';
            return;
        }
        list.innerHTML = goals.map(g => {
            const cur = Math.max(0, parseFloat(g.currentAmount) || 0);
            const tgt = Math.max(0, parseFloat(g.targetAmount) || 0);
            const mo = Math.max(0, parseFloat(g.monthlyContribution) || 0);
            const pct = tgt > 0 ? Math.min(100, Math.round((cur / tgt) * 100)) : 0;
            const rem = Math.max(0, tgt - cur);
            let eta = rem <= 0 && tgt > 0 ? 'Funded!' : (mo > 0 ? formatMonthsEta(Math.ceil(rem / mo)) : 'Set monthly $');
            return `
                <div class="bg-gray-900/50 border border-gray-700/60 rounded-lg p-2.5 space-y-2 group">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="flex items-center gap-1.5 flex-1 min-w-[140px]">
                            <button type="button" onclick="deleteSavingsGoal('${g.id}')" class="text-gray-600 hover:text-red-400 text-xs px-1" title="Delete Goal">✕</button>
                            <input type="text" value="${escapeHtml(g.name)}" oninput="updateSavingsGoal('${g.id}', 'name', this.value)" class="bg-transparent text-xs font-semibold text-white outline-none w-full border-b border-transparent focus:border-brand-500" placeholder="Goal Name" />
                        </div>
                        <div class="flex flex-wrap items-center gap-2 text-xs font-mono">
                            <label class="flex items-center gap-1 text-[10px] text-gray-400">Saved $
                                <input type="number" value="${cur}" oninput="updateSavingsGoal('${g.id}', 'currentAmount', this.value)" class="w-20 bg-gray-800 border border-gray-700 rounded px-1.5 py-0.5 text-xs text-emerald-400 outline-none" />
                            </label>
                            <label class="flex items-center gap-1 text-[10px] text-gray-400">Target $
                                <input type="number" value="${tgt}" oninput="updateSavingsGoal('${g.id}', 'targetAmount', this.value)" class="w-20 bg-gray-800 border border-gray-700 rounded px-1.5 py-0.5 text-xs text-white outline-none" />
                            </label>
                            <label class="flex items-center gap-1 text-[10px] text-gray-400">Mo $
                                <input type="number" value="${mo}" oninput="updateSavingsGoal('${g.id}', 'monthlyContribution', this.value)" class="w-16 bg-gray-800 border border-gray-700 rounded px-1.5 py-0.5 text-xs text-brand-300 outline-none" />
                            </label>
                        </div>
                    </div>
                    <div class="flex items-center gap-2.5">
                        <div class="flex-1 h-1.5 bg-gray-800 rounded-full overflow-hidden">
                            <div class="h-full bg-brand-500 transition-all duration-300" style="width:${pct}%"></div>
                        </div>
                        <span class="text-[10px] font-mono text-gray-300 shrink-0">${pct}% · ${eta}</span>
                    </div>
                </div>
            `;
        }).join('');
    };

    window.addSavingsGoal = function () {
        if (typeof savingsGoalsData === 'undefined') window.savingsGoalsData = [];
        savingsGoalsData.unshift({
            id: 'goal_' + Date.now(),
            name: 'New Goal',
            targetAmount: 1000,
            currentAmount: 0,
            monthlyContribution: 100
        });
        window.renderSavingsGoals();
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    };

    window.updateSavingsGoal = function (id, field, val) {
        const g = (savingsGoalsData || []).find(x => x.id === id);
        if (!g) return;
        g[field] = field === 'name' ? val : (parseFloat(val) || 0);
        if (field !== 'name') window.renderSavingsGoals();
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    };

    window.deleteSavingsGoal = function (id) {
        const idx = (savingsGoalsData || []).findIndex(x => x.id === id);
        if (idx === -1) return;
        const removed = savingsGoalsData.splice(idx, 1)[0];
        window.renderSavingsGoals();
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
        if (typeof showUndoToast === 'function') {
            showUndoToast(`Deleted goal "${removed.name}"`, () => {
                savingsGoalsData.splice(Math.min(idx, savingsGoalsData.length), 0, removed);
                window.renderSavingsGoals();
                if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
            });
        }
    };

    // =========================================================================
    // 4. UPCOMING BILLS & RENEWAL CALENDAR (NEXT 30 DAYS)
    // =========================================================================
    window.renderUpcomingRenewals = function () {
        const strip = document.getElementById('bb-upcoming-renewals');
        if (!strip || typeof expenseData === 'undefined') return;
        const now = new Date();
        const todayDay = now.getDate();
        const todayMonth = now.getMonth() + 1;
        const daysInMonth = new Date(now.getFullYear(), todayMonth, 0).getDate();
        const upcoming = [];

        ['needs', 'wants', 'debts'].forEach(cat => {
            (expenseData[cat] || []).forEach(it => {
                const d = parseInt(it.dueDay);
                if (!d || d < 1 || d > 31) return;
                const diff = d >= todayDay ? (d - todayDay) : (daysInMonth - todayDay + d);
                if (diff <= 30) {
                    upcoming.push({
                        name: it.name || 'Bill',
                        amount: parseFloat(it.amount) || 0,
                        daysAway: diff,
                        tag: diff === 0 ? 'Due Today' : `In ${diff}d (Day ${d})`,
                        kind: 'monthly'
                    });
                }
            });
        });

        (expenseData.yearly || []).forEach(it => {
            const m = parseInt(it.renewalMonth);
            if (!m || m < 1 || m > 12) return;
            const target = new Date(now.getFullYear(), m - 1, 1);
            if (target < new Date(now.getFullYear(), now.getMonth(), 1)) {
                target.setFullYear(now.getFullYear() + 1);
            }
            const diff = Math.round((target - now) / 86400000);
            if (diff <= 45) {
                upcoming.push({
                    name: it.name || 'Yearly Renewal',
                    amount: parseFloat(it.amount) || 0,
                    daysAway: Math.max(0, diff),
                    tag: `${MONTHS[m - 1]} Renewal`,
                    kind: 'yearly'
                });
            }
        });

        if (upcoming.length === 0) {
            strip.classList.add('hidden');
            return;
        }
        upcoming.sort((a, b) => a.daysAway - b.daysAway);
        const total = upcoming.reduce((s, u) => s + u.amount, 0);
        strip.classList.remove('hidden');
        strip.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <span class="text-[10px] font-bold uppercase tracking-wider text-brand-300">Upcoming Bills & Renewals (${upcoming.length})</span>
                <span class="text-[11px] font-mono font-bold text-gray-200">${fmt(total)}</span>
            </div>
            <div class="flex flex-wrap gap-1.5">
                ${upcoming.slice(0, 8).map(u => `
                    <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-gray-900 border ${u.kind === 'yearly' ? 'border-cyan-500/40 text-cyan-300' : 'border-gray-700 text-gray-300'} text-[10px]">
                        <span class="font-medium">${escapeHtml(u.name)}</span>
                        <span class="font-mono text-gray-400">${fmt(u.amount)}</span>
                        <span class="text-[9px] text-brand-300">· ${u.tag}</span>
                    </span>
                `).join('')}
            </div>
        `;
    };

    // =========================================================================
    // 5. INSURANCE INVENTORY REPORT EXPORT
    // =========================================================================
    window.exportInsuranceReport = async function () {
        if (!(window.__TAURI__ && window.__TAURI__.core)) return;
        showToast('Generating Insurance Inventory Report...', 'info');
        try {
            const res = await window.__TAURI__.core.invoke('export_insurance_report');
            if (res && res.status === 'success') {
                showToast('Insurance Report saved & opened for Print/PDF', 'success');
            }
        } catch (e) {
            showToast('Report export failed: ' + e, 'error');
        }
    };

    // =========================================================================
    // 6. CONVERT PURCHASE -> PHYSICAL ASSET
    // =========================================================================
    let convertPurchaseId = null;

    function ensureConvertModal() {
        let ov = document.getElementById('bb-convert-pur-overlay');
        if (ov) return ov;
        ov = document.createElement('div');
        ov.id = 'bb-convert-pur-overlay';
        ov.className = 'hidden fixed inset-0 z-[310] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
        ov.innerHTML = `
            <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-md w-full p-5 space-y-3">
                <div class="flex items-center justify-between border-b border-gray-700 pb-2.5">
                    <div>
                        <div class="text-[10px] uppercase tracking-wider text-brand-300">Purchase → Physical Asset</div>
                        <h3 id="bb-cp-name" class="text-sm font-semibold text-white truncate max-w-[300px]"></h3>
                    </div>
                    <button onclick="closeConvertPurchaseModal()" class="text-gray-400 hover:text-white px-2 py-0.5 rounded text-sm">✕</button>
                </div>
                <div>
                    <label class="text-[10px] uppercase tracking-wider text-gray-400 block mb-1">Destination Category</label>
                    <select id="bb-cp-dest" class="w-full bg-gray-900 border border-gray-700 rounded px-2.5 py-1.5 text-xs text-white outline-none"></select>
                </div>
                <p class="text-[11px] text-gray-400">Copies the item name, purchase price, and attached photos into Physical Assets (keeps your original purchase record intact).</p>
                <div class="flex justify-end gap-2 pt-1">
                    <button onclick="closeConvertPurchaseModal()" class="px-3 py-1.5 text-xs rounded border border-gray-600 text-gray-300 hover:text-white">Cancel</button>
                    <button onclick="confirmConvertPurchase()" class="px-3.5 py-1.5 text-xs font-semibold rounded bg-brand-600 hover:bg-brand-500 text-white">Copy to Assets</button>
                </div>
            </div>
        `;
        ov.addEventListener('click', (e) => { if (e.target === ov) closeConvertPurchaseModal(); });
        document.body.appendChild(ov);
        return ov;
    }

    window.openConvertPurchaseModal = function (purchaseId) {
        const p = (purchasesData || []).find(x => x.id === purchaseId);
        if (!p) return;
        convertPurchaseId = purchaseId;
        const ov = ensureConvertModal();
        document.getElementById('bb-cp-name').textContent = p.name || 'Untitled Purchase';
        const sel = document.getElementById('bb-cp-dest');
        const opts = [];
        (physicalAssetsData || []).forEach(cat => {
            opts.push(`<option value="${cat.id}|">${escapeHtml(cat.name || 'Category')}</option>`);
            (cat.subcategories || []).forEach(sub => {
                opts.push(`<option value="${cat.id}|${sub.id}">${escapeHtml(cat.name || 'Category')} / ${escapeHtml(sub.name || 'Subcategory')}</option>`);
            });
        });
        if (opts.length === 0) {
            showToast('Create a Physical Asset category first', 'error');
            return;
        }
        sel.innerHTML = opts.join('');
        ov.classList.remove('hidden');
    };

    window.closeConvertPurchaseModal = function () {
        const ov = document.getElementById('bb-convert-pur-overlay');
        if (ov) ov.classList.add('hidden');
        convertPurchaseId = null;
    };

    window.confirmConvertPurchase = function () {
        if (!convertPurchaseId) return;
        const p = (purchasesData || []).find(x => x.id === convertPurchaseId);
        const sel = document.getElementById('bb-cp-dest');
        if (!p || !sel) return;
        const [catId, subId] = sel.value.split('|');
        const cat = (physicalAssetsData || []).find(c => c.id === catId);
        if (!cat) return;
        const newAsset = {
            id: 'ast_' + Date.now().toString(36),
            name: p.name || 'Asset',
            value: parseFloat(p.purchasePrice) || 0,
            imageUrls: Array.isArray(p.imageUrls) ? [...p.imageUrls] : [],
            driveImageUrls: Array.isArray(p.driveImageUrls) ? [...p.driveImageUrls] : [],
            quantity: 1,
            marketPrice: 0,
            components: [],
            accessories: [],
            basePrice: 0,
            serialNumber: ''
        };
        cat.collapsed = false;
        if (subId) {
            const sub = (cat.subcategories || []).find(s => s.id === subId);
            if (sub) { sub.collapsed = false; sub.items.unshift(newAsset); }
            else cat.items.unshift(newAsset);
        } else {
            cat.items.unshift(newAsset);
        }
        window.closeConvertPurchaseModal();
        if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
        if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
        showToast(`Copied "${newAsset.name}" to Physical Assets`, 'success');
    };

    // =========================================================================
    // 7. BULK ACTIONS ON PHYSICAL ASSETS & PURCHASES
    // =========================================================================
    const bulkSelected = { asset: new Set(), purchase: new Set() };

    function ensureBulkBar() {
        let bar = document.getElementById('bb-bulk-bar');
        if (bar) return bar;
        bar = document.createElement('div');
        bar.id = 'bb-bulk-bar';
        bar.className = 'hidden fixed bottom-5 left-1/2 -translate-x-1/2 z-[120] bg-gray-900 border border-brand-500/50 rounded-full shadow-2xl px-4 py-2 flex items-center gap-3 text-xs';
        document.body.appendChild(bar);
        return bar;
    }

    window.toggleBulkSelect = function (kind, id, checked) {
        const other = kind === 'asset' ? 'purchase' : 'asset';
        bulkSelected[other].clear();
        if (checked) bulkSelected[kind].add(id);
        else bulkSelected[kind].delete(id);
        renderBulkBar();
    };

    window.isBulkSelected = function (kind, id) {
        return bulkSelected[kind] && bulkSelected[kind].has(id);
    };

    window.clearBulkSelection = function () {
        bulkSelected.asset.clear();
        bulkSelected.purchase.clear();
        document.querySelectorAll('.bb-bulk-cb').forEach(cb => { cb.checked = false; });
        renderBulkBar();
    };

    function renderBulkBar() {
        const bar = ensureBulkBar();
        const kind = bulkSelected.asset.size > 0 ? 'asset' : (bulkSelected.purchase.size > 0 ? 'purchase' : null);
        if (!kind) {
            bar.classList.add('hidden');
            return;
        }
        const count = bulkSelected[kind].size;
        bar.classList.remove('hidden');
        bar.innerHTML = `
            <span class="font-mono font-bold text-brand-300">${count} ${kind}${count === 1 ? '' : 's'} selected</span>
            ${kind === 'asset' ? `<button onclick="bulkMoveSelectedAssets()" class="px-2.5 py-1 rounded bg-brand-600 hover:bg-brand-500 text-white font-semibold">Move</button>` : ''}
            <button onclick="bulkExportSelected('${kind}')" class="px-2.5 py-1 rounded bg-gray-800 hover:bg-gray-700 border border-gray-600 text-gray-200">Export JSON</button>
            <button onclick="bulkDeleteSelected('${kind}')" class="px-2.5 py-1 rounded bg-red-900/50 hover:bg-red-800 border border-red-700 text-red-200 font-semibold">Delete</button>
            <button onclick="clearBulkSelection()" class="text-gray-400 hover:text-white px-1">✕</button>
        `;
    }

    window.bulkExportSelected = function (kind) {
        const ids = bulkSelected[kind];
        const items = [];
        if (kind === 'purchase') {
            (purchasesData || []).forEach(p => { if (ids.has(p.id)) items.push(p); });
        } else {
            (physicalAssetsData || []).forEach(c => {
                (c.items || []).forEach(a => { if (ids.has(a.id)) items.push({ category: c.name, ...a }); });
                (c.subcategories || []).forEach(s => (s.items || []).forEach(a => { if (ids.has(a.id)) items.push({ category: c.name, subcategory: s.name, ...a }); }));
            });
        }
        const blob = new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `betterbudget_selected_${kind}s.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast(`Exported ${items.length} ${kind}(s)`, 'success');
    };

    window.bulkMoveSelectedAssets = function () {
        const ids = Array.from(bulkSelected.asset);
        if (ids.length === 0) return;
        const cats = (physicalAssetsData || []).map((c, i) => `${i + 1}. ${c.name}`).join('\n');
        const pick = prompt(`Move ${ids.length} selected asset(s) to which category number?\n\n${cats}`);
        const idx = parseInt(pick) - 1;
        if (isNaN(idx) || !physicalAssetsData[idx]) return;
        const dest = physicalAssetsData[idx];
        const moved = [];
        physicalAssetsData.forEach(c => {
            c.items = (c.items || []).filter(a => {
                if (ids.includes(a.id)) { moved.push(a); return false; }
                return true;
            });
            (c.subcategories || []).forEach(s => {
                s.items = (s.items || []).filter(a => {
                    if (ids.includes(a.id)) { moved.push(a); return false; }
                    return true;
                });
            });
        });
        dest.collapsed = false;
        dest.items = [...moved, ...(dest.items || [])];
        window.clearBulkSelection();
        if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
        if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
        showToast(`Moved ${moved.length} asset(s) to "${dest.name}"`, 'success');
    };

    window.bulkDeleteSelected = function (kind) {
        const ids = new Set(bulkSelected[kind]);
        if (ids.size === 0) return;
        if (kind === 'purchase') {
            const snapshot = [...purchasesData];
            purchasesData = purchasesData.filter(p => !ids.has(p.id));
            window.clearBulkSelection();
            if (typeof renderPurchases === 'function') renderPurchases();
            if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
            if (typeof showUndoToast === 'function') {
                showUndoToast(`Deleted ${ids.size} purchase(s)`, () => {
                    purchasesData = snapshot;
                    if (typeof renderPurchases === 'function') renderPurchases();
                    if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
                });
            }
        } else {
            const snapshot = JSON.parse(JSON.stringify(physicalAssetsData));
            physicalAssetsData.forEach(c => {
                c.items = (c.items || []).filter(a => !ids.has(a.id));
                (c.subcategories || []).forEach(s => {
                    s.items = (s.items || []).filter(a => !ids.has(a.id));
                });
            });
            window.clearBulkSelection();
            if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
            if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
            if (typeof showUndoToast === 'function') {
                showUndoToast(`Deleted ${ids.size} asset(s)`, () => {
                    physicalAssetsData = snapshot;
                    if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
                    if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
                });
            }
        }
    };

    // =========================================================================
    // 8. PINNABLE / COLLAPSIBLE RIGHT OVERVIEW PANE IN VIEW ALL (Ctrl+\)
    // =========================================================================
    window.toggleOverviewPane = function (forceState = null) {
        const cur = document.documentElement.getAttribute('data-overview-hidden') === '1';
        const next = forceState !== null ? Boolean(forceState) : !cur;
        if (next) document.documentElement.setAttribute('data-overview-hidden', '1');
        else document.documentElement.removeAttribute('data-overview-hidden');
        localStorage.setItem('bb_overview_hidden', next ? '1' : '0');
        const btn = document.getElementById('bb-toggle-overview-btn');
        if (btn) btn.classList.toggle('text-brand-400', !next);
    };

    // =========================================================================
    // 9. LOCAL SNAPSHOT HISTORY (SETTINGS -> SYNC & BACKUP)
    // =========================================================================
    window.loadLocalSnapshots = async function () {
        const list = document.getElementById('bb-local-snapshots-list');
        if (!list || !(window.__TAURI__ && window.__TAURI__.core)) return;
        try {
            const res = await window.__TAURI__.core.invoke('list_local_snapshots');
            const snaps = (res && Array.isArray(res.snapshots)) ? res.snapshots : [];
            if (snaps.length === 0) {
                list.innerHTML = '<div class="text-[11px] text-gray-500 italic">Automatic local snapshots are recorded as you make edits (up to 5 retained).</div>';
                return;
            }
            list.innerHTML = snaps.map(s => `
                <div class="flex items-center justify-between gap-2 bg-gray-900/70 border border-gray-700/70 rounded px-2.5 py-1.5 text-[11px]">
                    <div class="min-w-0">
                        <div class="font-mono text-gray-200 truncate">${s.timestamp}</div>
                        <div class="text-[10px] text-gray-500 font-mono">${(s.size / 1024).toFixed(1)} KB</div>
                    </div>
                    <button type="button" onclick="restoreLocalSnapshot('${encodeURIComponent(s.filename)}')" class="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/30 text-[10px] font-semibold transition shrink-0">Restore</button>
                </div>
            `).join('');
        } catch (_) {}
    };

    window.restoreLocalSnapshot = function (encodedName) {
        const filename = decodeURIComponent(encodedName);
        if (typeof showConfirmModal === 'function') {
            showConfirmModal('Restore Local Snapshot', `Restore "${filename}"? Your current state will be backed up first.`, async () => {
                try {
                    await window.__TAURI__.core.invoke('restore_local_snapshot', { filename });
                    showToast('Snapshot restored — reloading profile...', 'success');
                    isInitializing = true;
                    if (typeof initializeApplication === 'function') initializeApplication();
                } catch (e) {
                    showToast('Restore failed: ' + e, 'error');
                }
            });
        }
    };

    // =========================================================================
    // 10. KEYBOARD POLISH (Ctrl+F, Ctrl+\, Enter-to-Next) & INIT
    // =========================================================================
    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
            e.preventDefault();
            window.toggleOverviewPane();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
            const activeTab = document.documentElement.getAttribute('data-active-tab') || 'all';
            const map = {
                expenses: 'expense-search',
                purchases: 'purchase-search',
                accounts: 'account-search',
                creditcards: 'cc-search',
                assets: 'asset-search',
                all: 'expense-search'
            };
            const targetId = map[activeTab];
            const el = targetId && document.getElementById(targetId);
            if (el) {
                e.preventDefault();
                el.focus();
                el.select();
            }
        } else if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT' && !e.target.closest('#auth-overlay')) {
            if (e.target.closest('#section-expenses, #section-creditcards, #section-accounts')) {
                e.target.blur();
            }
        }
    });

    // =========================================================================
    // 11. NET WORTH MOMENTUM PILL & BUDGET VS. ACTUAL BAR
    // =========================================================================
    window.renderNetWorthMomentum = function (currentNw) {
        const el = document.getElementById('hero-nw-delta');
        if (!el || typeof netWorthHistoryData === 'undefined' || !Array.isArray(netWorthHistoryData)) return;
        const sorted = [...netWorthHistoryData].filter(s => s && s.date).sort((a, b) => String(a.date).localeCompare(String(b.date)));
        if (sorted.length < 2) {
            el.classList.add('hidden');
            return;
        }
        const cur = Number(currentNw) || Number(sorted[sorted.length - 1].netWorth) || 0;
        const prior = sorted[sorted.length - 2];
        const priorVal = Number(prior.netWorth) || 0;
        const diff = cur - priorVal;
        const pct = priorVal !== 0 ? (diff / Math.abs(priorVal)) * 100 : 0;
        const up = diff >= 0;
        el.className = `inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-0.5 rounded-full border whitespace-nowrap ${
            up
                ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25'
                : 'text-rose-400 bg-rose-500/10 border-rose-500/25'
        }`;
        el.textContent = `${up ? '+' : '-'}${fmt(Math.abs(diff))} (${up ? '+' : ''}${pct.toFixed(1)}%) vs. ${prior.date}`;
    };

    window.renderBudgetVsActual = function () {
        const el = document.getElementById('bb-budget-vs-actual');
        if (!el || typeof expenseData === 'undefined' || typeof purchasesData === 'undefined') return;
        const sumExp = (arr) => (arr || []).reduce((s, i) => s + (parseFloat(i.amount) || 0), 0);
        const planned = sumExp(expenseData.needs) + sumExp(expenseData.wants) + sumExp(expenseData.debts);
        const nowYm = new Date().toISOString().slice(0, 7);
        const actual = (purchasesData || [])
            .filter(p => String(p.orderDate || '').startsWith(nowYm))
            .reduce((s, p) => s + (parseFloat(p.purchasePrice) || 0), 0);
        const pct = planned > 0 ? Math.min(100, Math.round((actual / planned) * 100)) : 0;
        const over = planned > 0 && actual > planned;
        el.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-2 text-[10px] mb-1">
                <span class="font-bold uppercase tracking-wider text-gray-400">This Month Purchases vs. Planned Monthly Budget</span>
                <span class="font-mono ${over ? 'text-rose-400 font-bold' : 'text-gray-300'}">${fmt(actual)} / ${fmt(planned)} (${pct}%)</span>
            </div>
            <div class="w-full h-1.5 bg-gray-800 rounded-full overflow-hidden">
                <div class="h-full transition-all duration-300 ${over ? 'bg-rose-500' : 'bg-brand-500'}" style="width:${pct}%"></div>
            </div>
        `;
    };

    // =========================================================================
    // 12. DRAG-AND-DROP PHOTO ATTACHMENT ONTO PURCHASE & ASSET ROWS
    // =========================================================================
    function wireRowPhotoDrop(containerId, attrName, uploadFnName) {
        const container = document.getElementById(containerId);
        if (!container) return;
        container.addEventListener('dragover', (e) => {
            const row = e.target && e.target.closest ? e.target.closest(`[${attrName}]`) : null;
            if (!row) return;
            e.preventDefault();
            row.classList.add('bb-drop-target');
        });
        container.addEventListener('dragleave', (e) => {
            const row = e.target && e.target.closest ? e.target.closest(`[${attrName}]`) : null;
            if (row) row.classList.remove('bb-drop-target');
        });
        container.addEventListener('drop', (e) => {
            const row = e.target && e.target.closest ? e.target.closest(`[${attrName}]`) : null;
            if (!row) return;
            e.preventDefault();
            row.classList.remove('bb-drop-target');
            const files = e.dataTransfer && e.dataTransfer.files;
            const id = row.getAttribute(attrName);
            if (id && files && files.length > 0 && typeof window[uploadFnName] === 'function') {
                window[uploadFnName](id, files);
            }
        });
    }

    // =========================================================================
    // 13. AUTO-FOCUS NEWLY ADDED ROW INPUTS
    // =========================================================================
    function wrapAutoFocus(fnName, containerSelector) {
        const orig = window[fnName];
        if (typeof orig !== 'function' || orig._bbWrapped) return;
        const wrapped = function (...args) {
            const res = orig.apply(this, args);
            setTimeout(() => {
                const list = typeof containerSelector === 'function'
                    ? document.querySelector(containerSelector(...args))
                    : document.querySelector(containerSelector);
                const firstInput = list && list.querySelector('input[type="text"]');
                if (firstInput) {
                    firstInput.focus();
                    firstInput.select();
                }
            }, 30);
            return res;
        };
        wrapped._bbWrapped = true;
        window[fnName] = wrapped;
    }

    // =========================================================================
    // 13. ANNUAL TAX-YEAR & IRS CONTRIBUTION LIMIT SUMMARY (#2)
    // =========================================================================
    function parseMoneyText(id, partIndex = 0) {
        const el = document.getElementById(id);
        if (!el) return 0;
        const txt = String(el.textContent || '');
        const parts = txt.split('/');
        const target = parts[partIndex] !== undefined ? parts[partIndex] : txt;
        const num = parseFloat(target.replace(/[^0-9.-]/g, ''));
        return isNaN(num) ? 0 : num;
    }

    window.openAnnualSummaryModal = function () {
        let overlay = document.getElementById('bb-annual-summary-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'bb-annual-summary-overlay';
            overlay.className = 'hidden fixed inset-0 z-[275] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
            overlay.innerHTML = `
                <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-3xl w-full flex flex-col overflow-hidden" style="max-height: 88vh;">
                    <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-gray-700/80 shrink-0">
                        <div>
                            <div class="text-[10px] uppercase tracking-[0.14em] text-brand-300">Tax-Year Overview</div>
                            <h3 class="text-base font-semibold text-white">Annual Financial & IRS Limit Summary</h3>
                        </div>
                        <div class="flex items-center gap-2">
                            <select id="bb-annual-year-select" onchange="renderAnnualSummary(this.value)" class="bg-gray-900 border border-gray-700 rounded px-2.5 py-1 text-xs text-white font-mono outline-none focus:border-brand-500 cursor-pointer"></select>
                            <button type="button" onclick="closeAnnualSummaryModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
                        </div>
                    </div>
                    <div id="bb-annual-summary-body" class="flex-1 min-h-0 overflow-y-auto p-5 space-y-5"></div>
                </div>
            `;
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) window.closeAnnualSummaryModal();
            });
            document.body.appendChild(overlay);
        }

        const years = new Set();
        const curYear = String(new Date().getFullYear());
        years.add(curYear);
        const taxYearEl = document.getElementById('tax-year');
        if (taxYearEl && taxYearEl.value) years.add(String(taxYearEl.value));
        (typeof purchasesData !== 'undefined' ? purchasesData : []).forEach(p => {
            const y = String(p.orderDate || '').slice(0, 4);
            if (/^\d{4}$/.test(y)) years.add(y);
        });
        (typeof netWorthHistoryData !== 'undefined' ? netWorthHistoryData : []).forEach(s => {
            const y = String(s.date || '').slice(0, 4);
            if (/^\d{4}$/.test(y)) years.add(y);
        });

        const sortedYears = [...years].sort((a, b) => b.localeCompare(a));
        const sel = document.getElementById('bb-annual-year-select');
        const defaultYear = (taxYearEl && taxYearEl.value) || curYear;
        if (sel) {
            sel.innerHTML = sortedYears.map(y => `<option value="${y}" ${y === defaultYear ? 'selected' : ''}>${y}</option>`).join('');
        }
        window.renderAnnualSummary(sel ? sel.value : defaultYear);
        overlay.classList.remove('hidden');
    };

    window.closeAnnualSummaryModal = function () {
        const overlay = document.getElementById('bb-annual-summary-overlay');
        if (overlay) overlay.classList.add('hidden');
    };

    window.renderAnnualSummary = function (year) {
        const body = document.getElementById('bb-annual-summary-body');
        if (!body) return;
        const y = String(year || new Date().getFullYear());

        const salary = parseFloat(document.getElementById('salary')?.value) || 0;
        const stipend = (parseFloat(document.getElementById('stipend')?.value) || 0) * 12;
        const grossAnnual = salary + stipend;
        const taxRate = parseFloat(document.getElementById('tax-rate')?.value) || 0;
        const annualTax = Math.abs(parseMoneyText('quick-annual-tax', 0));
        const annual401k = Math.abs(parseMoneyText('quick-401k-contrib', 1));
        const annualIra = Math.abs(parseMoneyText('quick-ira-contrib', 1));
        const annualSavings = Math.abs(parseMoneyText('quick-savings-contrib', 1));
        const limit401k = parseFloat(document.getElementById('limit-401k')?.value) || 24500;
        const limitIra = parseFloat(document.getElementById('limit-ira')?.value) || 7500;
        const yearlySurplus = parseMoneyText('sum-yearly-surplus', 0);

        const pct401k = limit401k > 0 ? Math.min(100, (annual401k / limit401k) * 100) : 0;
        const rem401k = Math.max(0, limit401k - annual401k);
        const pctIra = limitIra > 0 ? Math.min(100, (annualIra / limitIra) * 100) : 0;
        const remIra = Math.max(0, limitIra - annualIra);

        // Purchases for selected year
        const yrPurchases = (typeof purchasesData !== 'undefined' ? purchasesData : [])
            .filter(p => String(p.orderDate || '').startsWith(y));
        const catTotals = { need: 0, want: 0, debt: 0, other: 0 };
        yrPurchases.forEach(p => {
            const c = ['need', 'want', 'debt'].includes(p.category) ? p.category : 'other';
            catTotals[c] += parseFloat(p.purchasePrice) || 0;
        });
        const totalPurchases = catTotals.need + catTotals.want + catTotals.debt + catTotals.other;

        // Net Worth change in selected year
        const yrSnaps = (typeof netWorthHistoryData !== 'undefined' ? netWorthHistoryData : [])
            .filter(s => s && String(s.date || '').startsWith(y))
            .sort((a, b) => String(a.date).localeCompare(String(b.date)));
        let nwBlock = `<div class="text-xs text-gray-500">Not enough Net Worth snapshots recorded in ${y} yet.</div>`;
        if (yrSnaps.length >= 2) {
            const first = yrSnaps[0];
            const last = yrSnaps[yrSnaps.length - 1];
            const diff = (Number(last.netWorth) || 0) - (Number(first.netWorth) || 0);
            const pct = first.netWorth ? (diff / Math.abs(first.netWorth)) * 100 : 0;
            const up = diff >= 0;
            nwBlock = `
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div class="bg-gray-900/60 border border-gray-700/60 rounded p-3">
                        <div class="text-[10px] uppercase tracking-wider text-gray-400">Start (${first.date})</div>
                        <div class="font-mono text-sm font-bold text-gray-200 mt-1">${fmt(first.netWorth)}</div>
                    </div>
                    <div class="bg-gray-900/60 border border-gray-700/60 rounded p-3">
                        <div class="text-[10px] uppercase tracking-wider text-gray-400">Latest (${last.date})</div>
                        <div class="font-mono text-sm font-bold text-white mt-1">${fmt(last.netWorth)}</div>
                    </div>
                    <div class="bg-gray-900/60 border border-gray-700/60 rounded p-3">
                        <div class="text-[10px] uppercase tracking-wider text-gray-400">${y} Change</div>
                        <div class="font-mono text-sm font-bold ${up ? 'text-emerald-400' : 'text-rose-400'} mt-1">${up ? '+' : '-'}${fmt(Math.abs(diff))} (${up ? '+' : ''}${pct.toFixed(1)}%)</div>
                    </div>
                </div>
            `;
        }

        const catBar = (label, amt, colorClass) => {
            const pct = totalPurchases > 0 ? Math.round((amt / totalPurchases) * 100) : 0;
            return `
                <div class="space-y-1">
                    <div class="flex justify-between text-[11px]">
                        <span class="text-gray-300 font-medium">${label}</span>
                        <span class="font-mono text-gray-200">${fmt(amt)} <span class="text-gray-500">(${pct}%)</span></span>
                    </div>
                    <div class="w-full h-1.5 bg-gray-900 rounded-full overflow-hidden">
                        <div class="h-full ${colorClass}" style="width:${pct}%"></div>
                    </div>
                </div>
            `;
        };

        body.innerHTML = `
            <!-- Income & Tax Snapshot -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div class="bg-gray-900/60 border border-gray-700/70 rounded p-3">
                    <div class="text-[10px] uppercase tracking-wider text-gray-400">Gross Annual Income</div>
                    <div class="font-mono text-base font-bold text-white mt-1">${fmt(grossAnnual)}</div>
                </div>
                <div class="bg-gray-900/60 border border-gray-700/70 rounded p-3">
                    <div class="text-[10px] uppercase tracking-wider text-gray-400">Est. Annual Taxes (${taxRate.toFixed(1)}%)</div>
                    <div class="font-mono text-base font-bold text-rose-400 mt-1">-${fmt(annualTax)}</div>
                </div>
                <div class="bg-gray-900/60 border border-gray-700/70 rounded p-3">
                    <div class="text-[10px] uppercase tracking-wider text-gray-400">Annual Savings</div>
                    <div class="font-mono text-base font-bold text-sky-400 mt-1">${fmt(annualSavings)}</div>
                </div>
                <div class="bg-gray-900/60 border border-gray-700/70 rounded p-3">
                    <div class="text-[10px] uppercase tracking-wider text-gray-400">Projected Year Surplus</div>
                    <div class="font-mono text-base font-bold ${yearlySurplus >= 0 ? 'text-emerald-400' : 'text-rose-400'} mt-1">${fmt(yearlySurplus)}</div>
                </div>
            </div>

            <!-- IRS Contribution Limit Progress Bars -->
            <div class="bg-gray-900/50 border border-gray-700/70 rounded-lg p-4 space-y-3.5">
                <div class="text-[11px] font-bold uppercase tracking-wider text-brand-300">IRS Retirement Contribution Limits</div>
                <div class="space-y-1.5">
                    <div class="flex flex-wrap justify-between text-xs gap-2">
                        <span class="font-semibold text-gray-200">401(k) Annual Contribution</span>
                        <span class="font-mono text-gray-200">${fmt(annual401k)} / ${fmt(limit401k)} <span class="text-brand-300">(${pct401k.toFixed(1)}%)</span></span>
                    </div>
                    <div class="w-full h-2.5 bg-gray-950 rounded-full overflow-hidden border border-gray-700/60">
                        <div class="h-full ${pct401k >= 100 ? 'bg-emerald-500' : 'bg-brand-500'} transition-all" style="width:${pct401k}%"></div>
                    </div>
                    <div class="text-[10px] text-gray-400">${rem401k > 0 ? `${fmt(rem401k)} remaining until annual IRS limit` : 'Annual 401(k) IRS limit reached!'}</div>
                </div>
                <div class="space-y-1.5 pt-2 border-t border-gray-800">
                    <div class="flex flex-wrap justify-between text-xs gap-2">
                        <span class="font-semibold text-gray-200">IRA Annual Contribution</span>
                        <span class="font-mono text-gray-200">${fmt(annualIra)} / ${fmt(limitIra)} <span class="text-brand-300">(${pctIra.toFixed(1)}%)</span></span>
                    </div>
                    <div class="w-full h-2.5 bg-gray-950 rounded-full overflow-hidden border border-gray-700/60">
                        <div class="h-full ${pctIra >= 100 ? 'bg-emerald-500' : 'bg-sky-500'} transition-all" style="width:${pctIra}%"></div>
                    </div>
                    <div class="text-[10px] text-gray-400">${remIra > 0 ? `${fmt(remIra)} remaining until annual IRS limit` : 'Annual IRA IRS limit reached!'}</div>
                </div>
            </div>

            <!-- Yearly Purchases Breakdown -->
            <div class="bg-gray-900/50 border border-gray-700/70 rounded-lg p-4 space-y-3">
                <div class="flex items-center justify-between">
                    <span class="text-[11px] font-bold uppercase tracking-wider text-gray-300">${y} Tracked Purchases (${yrPurchases.length} items)</span>
                    <span class="font-mono text-sm font-bold text-teal-400">${fmt(totalPurchases)}</span>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    ${catBar('Needs', catTotals.need, 'bg-amber-400')}
                    ${catBar('Wants', catTotals.want, 'bg-purple-400')}
                    ${catBar('Debt', catTotals.debt, 'bg-rose-400')}
                    ${catBar('Other', catTotals.other, 'bg-teal-400')}
                </div>
            </div>

            <!-- Year-over-Year Net Worth -->
            <div class="bg-gray-900/50 border border-gray-700/70 rounded-lg p-4 space-y-2.5">
                <div class="text-[11px] font-bold uppercase tracking-wider text-gray-300">${y} Net Worth Progression</div>
                ${nwBlock}
            </div>
        `;
    };

    // =========================================================================
    // 14. BANK / CREDIT CARD STATEMENT IMPORTER (CSV & PDF + SAVED FORMATS) (#3)
    // =========================================================================
    let csvImportState = {
        mode: 'csv',
        headers: [],
        rows: [],
        pdfAutoRows: [],
        pdfRows: [],
        pdfRawLines: [],
        pdfRawText: '',
        pdfFileName: '',
        currentFileName: '',
        currentFileHash: '',
        detectedYear: new Date().getFullYear(),
        spansYearBoundary: false,
        templates: [],
        activeTemplateId: '',
        selected: new Set(),
        rowCategories: {},
        rowAutoMeta: {}
    };

    function parseCsvText(text) {
        const clean = String(text || '').replace(/^\uFEFF/, '');
        const rows = [];
        let row = [];
        let field = '';
        let inQuotes = false;
        for (let i = 0; i < clean.length; i++) {
            const ch = clean[i];
            if (inQuotes) {
                if (ch === '"' && clean[i + 1] === '"') {
                    field += '"';
                    i++;
                } else if (ch === '"') {
                    inQuotes = false;
                } else {
                    field += ch;
                }
            } else {
                if (ch === '"') {
                    inQuotes = true;
                } else if (ch === ',') {
                    row.push(field.trim());
                    field = '';
                } else if (ch === '\r') {
                    // skip
                } else if (ch === '\n') {
                    row.push(field.trim());
                    if (row.some(c => c !== '')) rows.push(row);
                    row = [];
                    field = '';
                } else {
                    field += ch;
                }
            }
        }
        row.push(field.trim());
        if (row.some(c => c !== '')) rows.push(row);
        return rows;
    }

    function normalizeCsvDate(raw) {
        const s = String(raw || '').trim();
        if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
        const mdy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
        if (mdy) {
            let yr = mdy[3];
            if (yr.length === 2) yr = (Number(yr) >= 70 ? '19' : '20') + yr;
            return `${yr}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
        }
        const d = new Date(s);
        if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
        return typeof getTodayStr === 'function' ? getTodayStr() : new Date().toISOString().slice(0, 10);
    }

    function parseCsvAmount(raw) {
        let s = String(raw || '').trim();
        const parenNeg = s.startsWith('(') && s.endsWith(')');
        const trailNeg = /-$/.test(s) || /\bCR$/i.test(s);
        s = s.replace(/\bCR$/i, '').replace(/-$/, '').replace(/[$,()\s]/g, '');
        const n = parseFloat(s);
        if (isNaN(n)) return 0;
        return (parenNeg || trailNeg) ? -Math.abs(n) : n;
    }

    function isLikelyCreditOrDeposit(name) {
        return /\b(payroll|direct\s+dep(?:osit)?|payment\s*-?\s*thank\s*you|autopay|online\s+payment|credit\s+memo|interest\s+paid|dividend)\b/i.test(String(name || ''));
    }

    window.openCsvImportModal = function () {
        let overlay = document.getElementById('bb-csv-import-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'bb-csv-import-overlay';
            overlay.className = 'hidden fixed inset-0 z-[275] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
            overlay.innerHTML = `
                <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-4xl w-full flex flex-col overflow-hidden" style="max-height: 88vh;">
                    <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-gray-700/80 shrink-0">
                        <div>
                            <div class="text-[10px] uppercase tracking-[0.14em] text-teal-400">Purchase Tracker</div>
                            <h3 class="text-base font-semibold text-white">Import Bank / Credit Card Statement (CSV or PDF)</h3>
                        </div>
                        <div class="flex items-center gap-2">
                            <button type="button" id="bb-import-history-btn" onclick="toggleImportHistoryPanel()" class="text-[11px] font-semibold text-gray-300 hover:text-white bg-gray-900 hover:bg-gray-700 border border-gray-700 px-2.5 py-1 rounded transition">Import History (0)</button>
                            <button type="button" onclick="closeCsvImportModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
                        </div>
                    </div>
                    <div class="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
                        <div id="bb-import-history-panel" class="hidden bg-gray-900/75 border border-gray-700/80 rounded-lg p-3 space-y-2 text-xs">
                            <div class="flex items-center justify-between border-b border-gray-800 pb-1.5">
                                <span class="text-[11px] font-bold uppercase tracking-wider text-gray-300">Previously Imported Statements</span>
                                <button type="button" onclick="toggleImportHistoryPanel(false)" class="text-gray-400 hover:text-white text-[11px]">Hide</button>
                            </div>
                            <div id="bb-import-history-list" class="max-h-44 overflow-y-auto space-y-1.5"></div>
                        </div>
                        <div id="bb-already-imported-banner" class="hidden flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded bg-amber-500/15 border border-amber-500/40 text-xs text-amber-200"></div>
                        <div id="bb-csv-dropzone" class="border-2 border-dashed border-gray-600 hover:border-brand-400 rounded-lg p-6 text-center cursor-pointer transition bg-gray-900/50">
                            <div class="text-xs font-semibold text-gray-200">Drop a bank or credit card .csv or .pdf statement here, or click to browse</div>
                            <div class="text-[11px] text-gray-500 mt-1">100% local &amp; offline — supports Chase, Amex, Capital One, Discover, Citi, Bank of America, and standard CSV/PDF statements</div>
                            <input type="file" id="bb-csv-file-input" accept=".csv,.pdf,text/csv,application/pdf" class="hidden">
                        </div>

                        <div id="bb-csv-mapping" class="hidden space-y-3">
                            <div id="bb-pdf-info-bar" class="hidden space-y-2.5 bg-gray-900/60 p-3 rounded border border-gray-700/70 text-xs">
                                <div class="flex flex-wrap items-center justify-between gap-2">
                                    <div class="flex flex-wrap items-center gap-2.5">
                                        <span id="bb-pdf-status-badge" class="font-semibold text-brand-300">PDF Parsed</span>
                                        <span id="bb-pdf-match-pill" class="hidden text-[10px] font-semibold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-full"></span>
                                    </div>
                                    <div class="flex flex-wrap items-center gap-2">
                                        <select id="bb-pdf-tpl-select" onchange="selectPdfTemplate(this.value)" class="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white cursor-pointer" title="Saved bank PDF formats">
                                            <option value="">Format: Auto-Detect</option>
                                        </select>
                                        <button type="button" id="bb-pdf-tpl-del-btn" onclick="deleteSelectedPdfTemplate()" class="hidden text-[11px] text-rose-400 hover:text-rose-200 px-2 py-1 rounded bg-rose-950/40 border border-rose-800/50 transition" title="Delete selected saved format">Delete Format</button>
                                        <button type="button" onclick="togglePdfMapperPanel()" class="text-[11px] font-semibold text-brand-300 hover:text-white bg-brand-600/20 hover:bg-brand-600 px-2.5 py-1 rounded border border-brand-500/30 transition">Map / Train Format</button>
                                    </div>
                                </div>
                                <div class="flex flex-wrap items-center gap-3 pt-2 border-t border-gray-800">
                                    <label class="inline-flex items-center gap-1.5 text-gray-300">
                                        <span class="text-[10px] uppercase text-gray-400">Statement Year</span>
                                        <input type="number" id="bb-pdf-year-override" onchange="reparsePdfAndPreview()" class="w-20 bg-gray-800 border border-gray-700 rounded px-2 py-0.5 text-xs font-mono text-white">
                                    </label>
                                    <label class="inline-flex items-center gap-1.5 text-gray-300">
                                        <span class="text-[10px] uppercase text-gray-400">Default Category</span>
                                        <select id="bb-pdf-default-cat" onchange="applyDefaultCsvCategory(this.value)" class="bg-gray-800 border border-gray-700 rounded px-2 py-0.5 text-xs text-white">
                                            <option value="need">Need</option>
                                            <option value="want">Want</option>
                                            <option value="debt">Debt</option>
                                            <option value="other" selected>Other</option>
                                        </select>
                                    </label>
                                </div>
                            </div>

                            <!-- Interactive Manual PDF Format Mapper -->
                            <div id="bb-pdf-mapper" class="hidden bg-gray-900/80 border border-brand-500/40 rounded-lg p-3.5 space-y-3 text-xs">
                                <div class="flex items-center justify-between gap-2 border-b border-gray-800 pb-2">
                                    <div>
                                        <span class="font-bold text-brand-300 uppercase tracking-wider text-[11px]">Manual PDF Format Mapper</span>
                                        <span class="text-[11px] text-gray-400 ml-2">Adjust rules below to live-preview, then save so future PDFs from this bank auto-match.</span>
                                    </div>
                                    <button type="button" onclick="togglePdfMapperPanel(false)" class="text-gray-400 hover:text-white text-xs px-1.5 py-0.5 rounded hover:bg-gray-800">Hide</button>
                                </div>
                                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                    <div>
                                        <label class="text-[10px] uppercase text-gray-400 block mb-1">Bank / Format Name</label>
                                        <input type="text" id="bb-map-name" placeholder="e.g. Local Bank Checking" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white">
                                    </div>
                                    <div class="sm:col-span-2">
                                        <label class="text-[10px] uppercase text-gray-400 block mb-1">Auto-Match Fingerprint (comma-separated words from header)</label>
                                        <input type="text" id="bb-map-keywords" placeholder="e.g. First National Bank, Checking Statement" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white font-mono">
                                    </div>
                                </div>
                                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div>
                                        <label class="text-[10px] uppercase text-gray-400 block mb-1">Row Layout</label>
                                        <select id="bb-map-layout" onchange="applyLivePdfMapper()" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white">
                                            <option value="single">Single-line (Date at start of line)</option>
                                            <option value="multiline">Multi-line (Group wrapped lines from Date to next Date)</option>
                                            <option value="anywhere">Flexible (Date anywhere on the line)</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label class="text-[10px] uppercase text-gray-400 block mb-1">Which Dollar Amount to Import</label>
                                        <select id="bb-map-amount-pick" onchange="applyLivePdfMapper()" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white">
                                            <option value="auto">Auto (2nd-to-last if 2+ amounts, else last)</option>
                                            <option value="last">Last amount on row</option>
                                            <option value="second_last">2nd-to-last (skip running balance column)</option>
                                            <option value="first">First amount on row</option>
                                        </select>
                                    </div>
                                </div>
                                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                    <div>
                                        <label class="text-[10px] uppercase text-gray-400 block mb-1">Start After Text (Optional)</label>
                                        <input type="text" id="bb-map-start" oninput="applyLivePdfMapper()" placeholder="e.g. Account Activity" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white font-mono">
                                    </div>
                                    <div>
                                        <label class="text-[10px] uppercase text-gray-400 block mb-1">Stop Before Text (Optional)</label>
                                        <input type="text" id="bb-map-end" oninput="applyLivePdfMapper()" placeholder="e.g. Daily Balance" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white font-mono">
                                    </div>
                                    <div>
                                        <label class="text-[10px] uppercase text-gray-400 block mb-1">Ignore Lines Containing (Optional)</label>
                                        <input type="text" id="bb-map-ignore" oninput="applyLivePdfMapper()" placeholder="e.g. Interest, Fee Waiver" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white font-mono">
                                    </div>
                                </div>

                                <!-- Extracted Raw Lines Picker -->
                                <div class="space-y-1.5">
                                    <div class="flex flex-wrap items-center justify-between gap-2">
                                        <span class="text-[10px] uppercase tracking-wider text-gray-400">Extracted PDF Lines (click helpers to set Fingerprint / Start / Stop)</span>
                                        <input type="text" id="bb-map-line-filter" oninput="renderPdfRawLinesPicker()" placeholder="Filter PDF lines..." class="bg-gray-950 border border-gray-700 rounded px-2 py-0.5 text-[11px] text-gray-200 w-44">
                                    </div>
                                    <div id="bb-pdf-lines-list" class="max-h-44 overflow-y-auto bg-gray-950 border border-gray-800 rounded divide-y divide-gray-900 font-mono text-[10px]"></div>
                                </div>

                                <div class="flex items-center justify-end gap-2 pt-1">
                                    <button type="button" onclick="saveCurrentPdfTemplate()" class="px-3 py-1.5 rounded bg-brand-600 hover:bg-brand-500 text-xs text-white font-semibold transition shadow-sm">Save Format &amp; Remember for This Bank</button>
                                </div>
                            </div>

                            <div id="bb-csv-col-wrap" class="grid grid-cols-1 sm:grid-cols-4 gap-2.5 bg-gray-900/60 p-3 rounded border border-gray-700/70">
                                <div>
                                    <label class="text-[10px] uppercase text-gray-400 block mb-1">Date Column</label>
                                    <select id="bb-csv-col-date" onchange="renderCsvPreview()" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white"></select>
                                </div>
                                <div>
                                    <label class="text-[10px] uppercase text-gray-400 block mb-1">Description Column</label>
                                    <select id="bb-csv-col-desc" onchange="renderCsvPreview()" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white"></select>
                                </div>
                                <div>
                                    <label class="text-[10px] uppercase text-gray-400 block mb-1">Amount Column</label>
                                    <select id="bb-csv-col-amt" onchange="renderCsvPreview()" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white"></select>
                                </div>
                                <div>
                                    <label class="text-[10px] uppercase text-gray-400 block mb-1">Default Category</label>
                                    <select id="bb-csv-default-cat" onchange="applyDefaultCsvCategory(this.value)" class="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white">
                                        <option value="need">Need</option>
                                        <option value="want">Want</option>
                                        <option value="debt">Debt</option>
                                        <option value="other" selected>Other</option>
                                    </select>
                                </div>
                            </div>
                            <div class="flex flex-wrap items-center justify-between gap-3 text-xs text-gray-300">
                                <div class="flex flex-wrap items-center gap-4">
                                    <label class="inline-flex items-center gap-1.5 cursor-pointer">
                                        <input type="checkbox" id="bb-csv-invert" onchange="renderCsvPreview()" class="accent-amber-500">
                                        <span>Invert sign (negative = purchase)</span>
                                    </label>
                                    <label class="inline-flex items-center gap-1.5 cursor-pointer">
                                        <input type="checkbox" id="bb-csv-skip-credits" checked onchange="renderCsvPreview()" class="accent-amber-500">
                                        <span>Skip credits / payments (&le; $0)</span>
                                    </label>
                                </div>
                                <div class="flex items-center gap-2">
                                    <button type="button" onclick="toggleCatRulesPanel()" class="text-[11px] font-semibold text-brand-300 hover:text-white bg-brand-600/20 hover:bg-brand-600 px-2 py-0.5 rounded border border-brand-500/30 transition" title="Configure Merchant → Category auto-categorization rules">✦ Auto-Rules</button>
                                    <span class="text-gray-600">·</span>
                                    <button type="button" onclick="toggleAllCsvRows(true)" class="text-[11px] text-brand-300 hover:underline">Select All</button>
                                    <span class="text-gray-600">·</span>
                                    <button type="button" onclick="toggleAllCsvRows(false)" class="text-[11px] text-gray-400 hover:underline">None</button>
                                </div>
                            </div>
                            <div id="bb-cat-rules-panel" class="hidden bg-gray-900/80 border border-brand-500/40 rounded-lg p-3 space-y-2.5 text-xs">
                                <div class="flex items-center justify-between border-b border-gray-800 pb-1.5">
                                    <div>
                                        <span class="font-bold text-brand-300 uppercase tracking-wider text-[11px]">Merchant Auto-Categorization Rules</span>
                                        <span class="text-[10px] text-gray-400 ml-2">Also auto-learns from your existing Purchase Tracker history.</span>
                                    </div>
                                    <div class="flex items-center gap-2">
                                        <button type="button" onclick="addStarterCategoryRules()" class="text-[10px] px-2 py-0.5 rounded bg-brand-600/20 hover:bg-brand-600/35 text-brand-300 border border-brand-500/30 font-semibold transition">+ Starter Presets</button>
                                        <button type="button" onclick="toggleCatRulesPanel(false)" class="text-gray-400 hover:text-white text-xs px-1.5 py-0.5 rounded hover:bg-gray-800">Hide</button>
                                    </div>
                                </div>
                                <div class="grid grid-cols-1 sm:grid-cols-[1fr_110px_120px_auto] gap-2 items-center">
                                    <input type="text" id="bb-rule-keyword" placeholder="Keyword (e.g. DOORDASH, STEAM, GROCER)" class="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white font-mono">
                                    <select id="bb-rule-category" class="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white">
                                        <option value="need">Need</option>
                                        <option value="want" selected>Want</option>
                                        <option value="debt">Debt</option>
                                        <option value="other">Other</option>
                                    </select>
                                    <input type="text" id="bb-rule-tag" placeholder="#tag (optional)" class="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-white font-mono">
                                    <button type="button" onclick="addCategoryRuleFromModal()" class="px-3 py-1 rounded bg-brand-600 hover:bg-brand-500 text-xs text-white font-semibold whitespace-nowrap">+ Add Rule</button>
                                </div>
                                <div id="bb-cat-rules-list" class="flex flex-wrap gap-1.5"></div>
                            </div>
                            <div id="bb-csv-dup-banner" class="hidden flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded bg-amber-500/10 border border-amber-500/35 text-xs text-amber-300"></div>
                            <div class="border border-gray-700/70 rounded overflow-hidden">
                                <div class="max-h-72 overflow-y-auto">
                                    <table class="w-full text-left text-xs">
                                        <thead class="bg-gray-900 text-[10px] uppercase text-gray-400 sticky top-0">
                                            <tr>
                                                <th class="p-2 w-8"></th>
                                                <th class="p-2 w-28">Date</th>
                                                <th class="p-2">Description</th>
                                                <th class="p-2 w-36">Category</th>
                                                <th class="p-2 w-28 text-right">Amount</th>
                                            </tr>
                                        </thead>
                                        <tbody id="bb-csv-preview-body" class="divide-y divide-gray-800"></tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="px-5 py-3 border-t border-gray-700/70 bg-gray-900/40 flex flex-wrap items-center justify-between gap-3 shrink-0">
                        <div class="flex flex-wrap items-center gap-3">
                            <span id="bb-csv-summary" class="text-xs text-gray-400 font-mono">No file loaded</span>
                            <label class="inline-flex items-center gap-1.5 text-[11px] text-gray-300 cursor-pointer select-none" title="Automatically save keyword rules for merchants you categorize manually">
                                <input type="checkbox" id="bb-csv-auto-learn-rules" checked class="accent-amber-500 cursor-pointer">
                                <span>Remember manual rules</span>
                            </label>
                        </div>
                        <div class="flex items-center gap-2">
                            <button type="button" onclick="closeCsvImportModal()" class="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-200 font-medium">Cancel</button>
                            <button type="button" id="bb-csv-import-btn" onclick="commitCsvImport()" disabled class="px-3.5 py-1.5 rounded bg-teal-600 hover:bg-teal-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs text-white font-semibold transition">Import Selected</button>
                        </div>
                    </div>
                </div>
            `;
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) window.closeCsvImportModal();
            });
            document.body.appendChild(overlay);

            const dz = document.getElementById('bb-csv-dropzone');
            const fi = document.getElementById('bb-csv-file-input');
            const handleFile = async (file) => {
                if (!file) return;
                csvImportState.currentFileName = file.name || 'statement';
                csvImportState.currentFileHash = await computeFileSha256(file);
                checkAlreadyImportedFile(csvImportState.currentFileName, csvImportState.currentFileHash);
                const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
                if (isPdf) {
                    await loadPdfIntoImporter(file);
                } else {
                    const reader = new FileReader();
                    reader.onload = () => loadCsvIntoImporter(String(reader.result || ''));
                    reader.readAsText(file);
                }
            };
            dz.addEventListener('click', () => fi.click());
            fi.addEventListener('change', () => { if (fi.files && fi.files[0]) handleFile(fi.files[0]); fi.value = ''; });
            dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('border-brand-400'); });
            dz.addEventListener('dragleave', () => dz.classList.remove('border-brand-400'));
            dz.addEventListener('drop', (e) => {
                e.preventDefault();
                dz.classList.remove('border-brand-400');
                if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
            });
        }
        updateImportHistoryUI();
        overlay.classList.remove('hidden');
    };

    async function computeFileSha256(file) {
        try {
            const buf = await file.arrayBuffer();
            if (window.crypto && window.crypto.subtle) {
                const hashBuf = await window.crypto.subtle.digest('SHA-256', buf);
                return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
            }
        } catch (_) {}
        return `${file.name || ''}:${file.size || 0}`;
    }

    function getImportHistory() {
        const p = window.getAppPrefs();
        return Array.isArray(p.importHistory) ? p.importHistory : [];
    }

    async function saveImportHistory(list) {
        const p = window.getAppPrefs();
        p.importHistory = list.slice(0, 100);
        localStorage.setItem('bb_app_prefs_v1', JSON.stringify(p));
        try {
            if (window.__TAURI__ && window.__TAURI__.core) {
                await window.__TAURI__.core.invoke('save_app_settings', { settings: p });
            }
        } catch (_) {}
        updateImportHistoryUI();
    }

    function updateImportHistoryUI() {
        const hist = getImportHistory();
        const btn = document.getElementById('bb-import-history-btn');
        if (btn) btn.textContent = `Import History (${hist.length})`;
        const listEl = document.getElementById('bb-import-history-list');
        if (!listEl) return;
        if (hist.length === 0) {
            listEl.innerHTML = `<div class="text-[11px] text-gray-500 py-2 text-center">No statements imported yet.</div>`;
            return;
        }
        listEl.innerHTML = hist.map(h => `
            <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-gray-950/70 border border-gray-800">
                <div class="min-w-0 flex items-center gap-2">
                    <span class="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase shrink-0 ${h.fileType === 'pdf' ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30' : 'bg-teal-500/15 text-teal-300 border border-teal-500/30'}">${escapeHtml(h.fileType || 'csv')}</span>
                    <div class="min-w-0">
                        <div class="text-gray-200 font-medium truncate" title="${escapeHtml(h.fileName)}">${escapeHtml(h.fileName)}</div>
                        <div class="text-[10px] font-mono text-gray-500">${escapeHtml(h.importedAt || '')} · ${h.rowCount || 0} item${h.rowCount === 1 ? '' : 's'} · ${fmt(h.totalAmount || 0)}</div>
                    </div>
                </div>
                <button type="button" onclick="removeImportHistoryEntry('${escapeHtml(h.id)}')" class="text-gray-500 hover:text-rose-400 px-1 text-xs shrink-0" title="Remove from history log">×</button>
            </div>
        `).join('');
    }

    window.toggleImportHistoryPanel = function (forceState) {
        const panel = document.getElementById('bb-import-history-panel');
        if (!panel) return;
        const show = typeof forceState === 'boolean' ? forceState : panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !show);
        if (show) updateImportHistoryUI();
    };

    window.removeImportHistoryEntry = async function (id) {
        const next = getImportHistory().filter(h => h.id !== id);
        await saveImportHistory(next);
    };

    function checkAlreadyImportedFile(fileName, fileHash) {
        const banner = document.getElementById('bb-already-imported-banner');
        if (!banner) return;
        const hist = getImportHistory();
        const exactMatch = fileHash ? hist.find(h => h.fileHash && h.fileHash === fileHash) : null;
        const nameMatch = !exactMatch && fileName ? hist.find(h => String(h.fileName || '').toLowerCase() === fileName.toLowerCase()) : null;
        const match = exactMatch || nameMatch;
        if (match) {
            const reason = exactMatch ? 'exact file match' : 'same filename';
            banner.innerHTML = `
                <span>⚠ <strong>Already Imported (${reason}):</strong> "${escapeHtml(match.fileName)}" was imported on <span class="font-mono">${escapeHtml(match.importedAt)}</span> (${match.rowCount} item${match.rowCount === 1 ? '' : 's'} · ${fmt(match.totalAmount)}).</span>
            `;
            banner.classList.remove('hidden');
        } else {
            banner.classList.add('hidden');
        }
    }

    window.closeCsvImportModal = function () {
        const overlay = document.getElementById('bb-csv-import-overlay');
        if (overlay) overlay.classList.add('hidden');
    };

    const PDF_MONTHS = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };

    function matchDateInLine(line, anywhere = false) {
        const prefix = anywhere ? '(?:^|\\s)' : '^\\s*';
        const boundary = '(?=\\s|[A-Za-z$]|$)';
        const reYmd = new RegExp(`${prefix}(\\d{4})[\\/\\-](\\d{1,2})[\\/\\-](\\d{1,2})${boundary}`);
        const mYmd = line.match(reYmd);
        if (mYmd) {
            const y = parseInt(mYmd[1], 10), m = parseInt(mYmd[2], 10), d = parseInt(mYmd[3], 10);
            if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return { y, m, d, index: mYmd.index, end: mYmd.index + mYmd[0].length };
        }
        const reNum = new RegExp(`${prefix}(\\d{1,2})[\\/\\-](\\d{1,2})(?:[\\/\\-](\\d{4}|\\d{2}))?${boundary}`);
        const mNum = line.match(reNum);
        if (mNum) {
            const m = parseInt(mNum[1], 10), d = parseInt(mNum[2], 10);
            let y = mNum[3] ? parseInt(mNum[3], 10) : null;
            if (y !== null && y < 100) y += (y >= 70 ? 1900 : 2000);
            if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return { y, m, d, index: mNum.index, end: mNum.index + mNum[0].length };
        }
        const reMon = new RegExp(`${prefix}(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?\\s+(\\d{1,2})(?:,?\\s*(\\d{4}|\\d{2}))?${boundary}`, 'i');
        const mMon = line.match(reMon);
        if (mMon) {
            const m = PDF_MONTHS[mMon[1].toLowerCase()] || 0;
            const d = parseInt(mMon[2], 10);
            let y = mMon[3] ? parseInt(mMon[3], 10) : null;
            if (y !== null && y < 100) y += (y >= 70 ? 1900 : 2000);
            if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return { y, m, d, index: mMon.index, end: mMon.index + mMon[0].length };
        }
        const reDayMon = new RegExp(`${prefix}(\\d{1,2})\\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?(?:,?\\s*(\\d{4}|\\d{2}))?${boundary}`, 'i');
        const mDm = line.match(reDayMon);
        if (mDm) {
            const d = parseInt(mDm[1], 10);
            const m = PDF_MONTHS[mDm[2].toLowerCase()] || 0;
            let y = mDm[3] ? parseInt(mDm[3], 10) : null;
            if (y !== null && y < 100) y += (y >= 70 ? 1900 : 2000);
            if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return { y, m, d, index: mDm.index, end: mDm.index + mDm[0].length };
        }
        return null;
    }

    function parsePdfAmountStr(tok) {
        let s = String(tok || '').trim();
        let neg = false;
        if (s.startsWith('(') && s.endsWith(')')) { neg = true; s = s.slice(1, -1); }
        if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
        if (s.startsWith('-')) { neg = true; s = s.slice(1); }
        else if (s.startsWith('+')) { s = s.slice(1); }
        const val = parseFloat(s.replace(/[$,\s]/g, ''));
        if (isNaN(val)) return null;
        return neg ? -Math.abs(val) : val;
    }

    function parsePdfLinesWithRule(rawLines, rule, defaultYear, spansBoundary) {
        const startM = String(rule.startMarker || '').trim().toLowerCase();
        const endM = String(rule.endMarker || '').trim().toLowerCase();
        const ignoreList = String(rule.ignoreKeywords || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        const layout = rule.layout || 'single';
        const amountPick = rule.amountPick || 'auto';

        let activeLines = rawLines;
        if (startM) {
            const si = activeLines.findIndex(l => l.toLowerCase().includes(startM));
            if (si >= 0) activeLines = activeLines.slice(si + 1);
        }
        if (endM) {
            const ei = activeLines.findIndex(l => l.toLowerCase().includes(endM));
            if (ei >= 0) activeLines = activeLines.slice(0, ei);
        }

        let blocks = [];
        if (layout === 'multiline') {
            let cur = '';
            activeLines.forEach(l => {
                if (matchDateInLine(l, false)) {
                    if (cur) blocks.push(cur);
                    cur = l;
                } else if (cur) {
                    cur += ' ' + l;
                }
            });
            if (cur) blocks.push(cur);
        } else {
            blocks = activeLines;
        }

        const reAmt = /(?:^|\s|(?=\$))(\(?[+\-]?\$?\d{1,3}(?:,\d{3})*\.\d{2}-?\)?)(?=\s|$)/g;
        const out = [];
        blocks.forEach(block => {
            const lower = block.toLowerCase();
            if (ignoreList.some(k => lower.includes(k))) return;
            const dm = matchDateInLine(block, layout === 'anywhere');
            if (!dm) return;

            const afterDate = block.slice(dm.end).trim();
            // Strip optional second (posting) date right after first date
            const secondDm = matchDateInLine(afterDate, false);
            const body = secondDm ? afterDate.slice(secondDm.end).trim() : afterDate;

            const amts = [];
            let m;
            reAmt.lastIndex = 0;
            while ((m = reAmt.exec(body)) !== null) {
                amts.push({ index: m.index, tok: m[1] });
            }
            if (amts.length === 0) return;

            let chosen = amts[amts.length - 1];
            if (amountPick === 'first') chosen = amts[0];
            else if (amountPick === 'second_last' && amts.length >= 2) chosen = amts[amts.length - 2];
            else if (amountPick === 'auto' && amts.length >= 2) chosen = amts[amts.length - 2];

            const amount = parsePdfAmountStr(chosen.tok);
            if (amount === null) return;

            const descBefore = body.slice(0, chosen.index).trim();
            const prefixBeforeDate = layout === 'anywhere' && dm.index > 0 ? block.slice(0, dm.index).trim() : '';
            const description = [prefixBeforeDate, descBefore].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
            if (description.length < 2) return;

            const yr = dm.y || ((spansBoundary && dm.m === 12) ? (defaultYear - 1) : defaultYear);
            const date = `${String(yr).padStart(4, '0')}-${String(dm.m).padStart(2, '0')}-${String(dm.d).padStart(2, '0')}`;
            out.push({ date, description, amount, rawLine: block });
        });
        return out;
    }

    async function loadSavedPdfTemplates() {
        try {
            const res = await window.__TAURI__.core.invoke('list_pdf_templates');
            csvImportState.templates = Array.isArray(res.templates) ? res.templates : [];
        } catch (_) {
            csvImportState.templates = [];
        }
        renderPdfTemplateSelect();
    }

    function renderPdfTemplateSelect() {
        const sel = document.getElementById('bb-pdf-tpl-select');
        const delBtn = document.getElementById('bb-pdf-tpl-del-btn');
        if (!sel) return;
        sel.innerHTML = `<option value="">Format: Auto-Detect</option>` + csvImportState.templates
            .map(t => `<option value="${escapeHtml(t.id)}" ${t.id === csvImportState.activeTemplateId ? 'selected' : ''}>Saved: ${escapeHtml(t.name)}</option>`)
            .join('');
        if (delBtn) delBtn.classList.toggle('hidden', !csvImportState.activeTemplateId);
    }

    function populateMapperFromTemplate(tpl) {
        if (!tpl) {
            const guessFp = (csvImportState.pdfRawLines || [])
                .slice(0, 15)
                .find(l => l.length >= 5 && l.length <= 60 && !/^\d/.test(l)) || '';
            document.getElementById('bb-map-name').value = '';
            document.getElementById('bb-map-keywords').value = guessFp;
            document.getElementById('bb-map-layout').value = 'single';
            document.getElementById('bb-map-amount-pick').value = 'auto';
            document.getElementById('bb-map-start').value = '';
            document.getElementById('bb-map-end').value = '';
            document.getElementById('bb-map-ignore').value = '';
            return;
        }
        document.getElementById('bb-map-name').value = tpl.name || '';
        document.getElementById('bb-map-keywords').value = tpl.matchKeywords || '';
        document.getElementById('bb-map-layout').value = tpl.layout || 'single';
        document.getElementById('bb-map-amount-pick').value = tpl.amountPick || 'auto';
        document.getElementById('bb-map-start').value = tpl.startMarker || '';
        document.getElementById('bb-map-end').value = tpl.endMarker || '';
        document.getElementById('bb-map-ignore').value = tpl.ignoreKeywords || '';
        if (typeof tpl.invertSign === 'boolean') document.getElementById('bb-csv-invert').checked = tpl.invertSign;
        if (typeof tpl.skipCredits === 'boolean') document.getElementById('bb-csv-skip-credits').checked = tpl.skipCredits;
        if (tpl.defaultCategory) {
            document.getElementById('bb-csv-default-cat').value = tpl.defaultCategory;
            const pdfCat = document.getElementById('bb-pdf-default-cat');
            if (pdfCat) pdfCat.value = tpl.defaultCategory;
        }
    }

    function readMapperRuleFromDom() {
        return {
            name: (document.getElementById('bb-map-name')?.value || '').trim(),
            matchKeywords: (document.getElementById('bb-map-keywords')?.value || '').trim(),
            layout: document.getElementById('bb-map-layout')?.value || 'single',
            amountPick: document.getElementById('bb-map-amount-pick')?.value || 'auto',
            startMarker: (document.getElementById('bb-map-start')?.value || '').trim(),
            endMarker: (document.getElementById('bb-map-end')?.value || '').trim(),
            ignoreKeywords: (document.getElementById('bb-map-ignore')?.value || '').trim(),
            invertSign: !!document.getElementById('bb-csv-invert')?.checked,
            skipCredits: !!document.getElementById('bb-csv-skip-credits')?.checked,
            defaultCategory: document.getElementById('bb-csv-default-cat')?.value || 'other'
        };
    }

    window.togglePdfMapperPanel = function (forceState) {
        const panel = document.getElementById('bb-pdf-mapper');
        if (!panel) return;
        const show = typeof forceState === 'boolean' ? forceState : panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !show);
        if (show) window.renderPdfRawLinesPicker();
    };

    window.renderPdfRawLinesPicker = function () {
        const listEl = document.getElementById('bb-pdf-lines-list');
        if (!listEl) return;
        const q = (document.getElementById('bb-map-line-filter')?.value || '').trim().toLowerCase();
        const lines = csvImportState.pdfRawLines || [];
        const filtered = lines
            .map((text, idx) => ({ idx: idx + 1, text }))
            .filter(item => !q || item.text.toLowerCase().includes(q))
            .slice(0, 250);
        listEl.innerHTML = filtered.map(item => `
            <div class="flex items-center justify-between gap-2 px-2 py-1 hover:bg-gray-900">
                <div class="truncate text-gray-300" title="${escapeHtml(item.text)}"><span class="text-gray-600 mr-2">${item.idx}.</span>${escapeHtml(item.text)}</div>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" onclick="pickPdfLineHelper('fp', ${item.idx - 1})" class="px-1.5 py-0.5 rounded bg-gray-800 hover:bg-brand-600/30 text-gray-400 hover:text-brand-300" title="Use as Bank Fingerprint">ID</button>
                    <button type="button" onclick="pickPdfLineHelper('start', ${item.idx - 1})" class="px-1.5 py-0.5 rounded bg-gray-800 hover:bg-emerald-600/30 text-gray-400 hover:text-emerald-300" title="Start scanning after this line">Start</button>
                    <button type="button" onclick="pickPdfLineHelper('end', ${item.idx - 1})" class="px-1.5 py-0.5 rounded bg-gray-800 hover:bg-rose-600/30 text-gray-400 hover:text-rose-300" title="Stop scanning before this line">Stop</button>
                </div>
            </div>
        `).join('') || '<div class="p-3 text-center text-gray-500">No matching lines.</div>';
    };

    window.pickPdfLineHelper = function (kind, lineIdx) {
        const txt = (csvImportState.pdfRawLines || [])[lineIdx] || '';
        const snippet = txt.slice(0, 60).trim();
        if (!snippet) return;
        if (kind === 'fp') {
            const el = document.getElementById('bb-map-keywords');
            if (el) el.value = el.value ? `${el.value}, ${snippet}` : snippet;
        } else if (kind === 'start') {
            const el = document.getElementById('bb-map-start');
            if (el) el.value = snippet;
            window.applyLivePdfMapper();
        } else if (kind === 'end') {
            const el = document.getElementById('bb-map-end');
            if (el) el.value = snippet;
            window.applyLivePdfMapper();
        }
    };

    window.applyLivePdfMapper = function () {
        if (csvImportState.mode !== 'pdf') return;
        const rule = readMapperRuleFromDom();
        const txns = parsePdfLinesWithRule(
            csvImportState.pdfRawLines,
            rule,
            csvImportState.detectedYear,
            csvImportState.spansYearBoundary
        );
        csvImportState.pdfRows = txns;
        csvImportState.selected = new Set(txns.map((_, i) => i));
        csvImportState.rowCategories = {};
        csvImportState.rowAutoMeta = {};
        applyAutoCategorizationToImport();
        deselectDuplicateCsvRows();
        const badge = document.getElementById('bb-pdf-status-badge');
        if (badge) badge.textContent = `${csvImportState.pdfFileName} · ${txns.length} transaction${txns.length === 1 ? '' : 's'} detected`;
        window.renderCsvPreview();
    };

    window.reparsePdfAndPreview = function () {
        window.renderCsvPreview();
    };

    window.selectPdfTemplate = function (tplId) {
        csvImportState.activeTemplateId = tplId || '';
        const delBtn = document.getElementById('bb-pdf-tpl-del-btn');
        if (delBtn) delBtn.classList.toggle('hidden', !csvImportState.activeTemplateId);
        const matchPill = document.getElementById('bb-pdf-match-pill');
        if (!tplId) {
            csvImportState.pdfRows = csvImportState.pdfAutoRows;
            csvImportState.selected = new Set(csvImportState.pdfRows.map((_, i) => i));
            if (matchPill) matchPill.classList.add('hidden');
            populateMapperFromTemplate(null);
            const badge = document.getElementById('bb-pdf-status-badge');
            if (badge) badge.textContent = `${csvImportState.pdfFileName} · ${csvImportState.pdfRows.length} transaction${csvImportState.pdfRows.length === 1 ? '' : 's'} detected`;
            window.renderCsvPreview();
            return;
        }
        const tpl = csvImportState.templates.find(t => t.id === tplId);
        if (!tpl) return;
        populateMapperFromTemplate(tpl);
        if (matchPill) {
            matchPill.textContent = `Using format: ${tpl.name}`;
            matchPill.classList.remove('hidden');
        }
        window.applyLivePdfMapper();
    };

    window.saveCurrentPdfTemplate = async function () {
        const rule = readMapperRuleFromDom();
        if (!rule.name) {
            if (typeof showToast === 'function') showToast('Please enter a Bank / Format Name first.', 'error');
            document.getElementById('bb-map-name')?.focus();
            return;
        }
        const existing = csvImportState.templates.find(t => t.id === csvImportState.activeTemplateId);
        const tpl = {
            id: existing ? existing.id : `pdftpl_${Date.now()}`,
            ...rule
        };
        try {
            const res = await window.__TAURI__.core.invoke('save_pdf_template', { template: tpl });
            csvImportState.templates = Array.isArray(res.templates) ? res.templates : csvImportState.templates;
            csvImportState.activeTemplateId = tpl.id;
            renderPdfTemplateSelect();
            const matchPill = document.getElementById('bb-pdf-match-pill');
            if (matchPill) {
                matchPill.textContent = `Saved format: ${tpl.name}`;
                matchPill.classList.remove('hidden');
            }
            window.applyLivePdfMapper();
            if (typeof showToast === 'function') showToast(`Saved PDF format "${tpl.name}" — future statements will auto-match!`, 'success');
        } catch (err) {
            if (typeof showToast === 'function') showToast('Failed to save format: ' + err, 'error');
        }
    };

    window.deleteSelectedPdfTemplate = async function () {
        if (!csvImportState.activeTemplateId) return;
        try {
            const res = await window.__TAURI__.core.invoke('delete_pdf_template', { id: csvImportState.activeTemplateId });
            csvImportState.templates = Array.isArray(res.templates) ? res.templates : [];
            csvImportState.activeTemplateId = '';
            renderPdfTemplateSelect();
            window.selectPdfTemplate('');
            if (typeof showToast === 'function') showToast('Deleted saved PDF format', 'success');
        } catch (err) {
            if (typeof showToast === 'function') showToast('Failed to delete format: ' + err, 'error');
        }
    };

    async function loadPdfIntoImporter(file) {
        const summary = document.getElementById('bb-csv-summary');
        if (summary) summary.textContent = `Parsing PDF "${file.name}"...`;
        try {
            await loadSavedPdfTemplates();
            const buf = await file.arrayBuffer();
            const bytes = Array.from(new Uint8Array(buf));
            const res = await window.__TAURI__.core.invoke('parse_pdf_statement', { bytes });
            const autoTxns = Array.isArray(res.transactions) ? res.transactions : [];
            csvImportState.mode = 'pdf';
            csvImportState.pdfFileName = file.name;
            csvImportState.pdfAutoRows = autoTxns;
            csvImportState.pdfRows = autoTxns;
            csvImportState.pdfRawLines = Array.isArray(res.rawLines) ? res.rawLines : [];
            csvImportState.pdfRawText = res.rawTextPreview || '';
            csvImportState.detectedYear = res.detectedYear || new Date().getFullYear();
            csvImportState.spansYearBoundary = !!res.spansYearBoundary;
            csvImportState.activeTemplateId = '';
            csvImportState.rowCategories = {};

            document.getElementById('bb-csv-col-wrap')?.classList.add('hidden');
            document.getElementById('bb-pdf-info-bar')?.classList.remove('hidden');
            document.getElementById('bb-csv-mapping').classList.remove('hidden');
            const yrInp = document.getElementById('bb-pdf-year-override');
            if (yrInp) yrInp.value = String(csvImportState.detectedYear);

            // Check if any saved bank template fingerprints match this PDF
            const fullTextLower = csvImportState.pdfRawLines.join('\n').toLowerCase();
            const matchedTpl = csvImportState.templates.find(tpl => {
                const kws = String(tpl.matchKeywords || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
                return kws.length > 0 && kws.every(k => fullTextLower.includes(k));
            });

            if (matchedTpl) {
                csvImportState.activeTemplateId = matchedTpl.id;
                renderPdfTemplateSelect();
                populateMapperFromTemplate(matchedTpl);
                window.applyLivePdfMapper();
                const matchPill = document.getElementById('bb-pdf-match-pill');
                if (matchPill) {
                    matchPill.textContent = `✓ Auto-matched: ${matchedTpl.name}`;
                    matchPill.classList.remove('hidden');
                }
                window.togglePdfMapperPanel(false);
                if (typeof showToast === 'function') showToast(`Auto-matched saved format "${matchedTpl.name}"`, 'success');
            } else {
                renderPdfTemplateSelect();
                populateMapperFromTemplate(null);
                const matchPill = document.getElementById('bb-pdf-match-pill');
                if (matchPill) matchPill.classList.add('hidden');
                csvImportState.selected = new Set(autoTxns.map((_, i) => i));
                const badge = document.getElementById('bb-pdf-status-badge');
                if (badge) badge.textContent = `${file.name} · ${autoTxns.length} transaction${autoTxns.length === 1 ? '' : 's'} detected`;

                let negCount = 0;
                let posCount = 0;
                autoTxns.slice(0, 50).forEach(t => {
                    if (t.amount < 0) negCount++;
                    else if (t.amount > 0) posCount++;
                });
                document.getElementById('bb-csv-invert').checked = negCount > posCount;
                applyAutoCategorizationToImport();
                deselectDuplicateCsvRows();
                window.renderCsvPreview();

                if (autoTxns.length === 0) {
                    window.togglePdfMapperPanel(true);
                    if (typeof showToast === 'function') {
                        showToast('Nothing auto-detected — use the Manual Format Mapper below and save it for this bank.', 'info');
                    }
                } else {
                    window.togglePdfMapperPanel(false);
                }
            }
        } catch (err) {
            if (summary) summary.textContent = 'PDF parse failed';
            if (typeof showToast === 'function') showToast('PDF parse error: ' + err, 'error');
        }
    }

    function loadCsvIntoImporter(text) {
        const parsed = parseCsvText(text);
        if (parsed.length < 2) {
            if (typeof showToast === 'function') showToast('CSV appears empty or has no data rows.', 'error');
            return;
        }
        csvImportState.mode = 'csv';
        csvImportState.headers = parsed[0];
        csvImportState.rows = parsed.slice(1);
        csvImportState.selected = new Set(csvImportState.rows.map((_, i) => i));
        csvImportState.rowCategories = {};

        document.getElementById('bb-csv-col-wrap')?.classList.remove('hidden');
        document.getElementById('bb-pdf-info-bar')?.classList.add('hidden');
        document.getElementById('bb-pdf-mapper')?.classList.add('hidden');

        const opts = csvImportState.headers.map((h, i) => `<option value="${i}">${escapeHtml(h || `Column ${i + 1}`)}</option>`).join('');
        const dateSel = document.getElementById('bb-csv-col-date');
        const descSel = document.getElementById('bb-csv-col-desc');
        const amtSel = document.getElementById('bb-csv-col-amt');
        dateSel.innerHTML = opts;
        descSel.innerHTML = opts;
        amtSel.innerHTML = opts;

        const findCol = (re, fallback) => {
            const idx = csvImportState.headers.findIndex(h => re.test(String(h || '')));
            return idx >= 0 ? idx : Math.min(fallback, csvImportState.headers.length - 1);
        };
        dateSel.value = String(findCol(/date|posted|trans/i, 0));
        descSel.value = String(findCol(/desc|merchant|payee|name|memo|detail/i, 1));
        amtSel.value = String(findCol(/amount|debit|price|total|value/i, Math.min(2, csvImportState.headers.length - 1)));

        // Auto-detect if most amounts are negative (like Chase / checking CSVs)
        const amtIdx = Number(amtSel.value);
        let negCount = 0;
        let posCount = 0;
        csvImportState.rows.slice(0, 50).forEach(r => {
            const v = parseCsvAmount(r[amtIdx]);
            if (v < 0) negCount++;
            else if (v > 0) posCount++;
        });
        document.getElementById('bb-csv-invert').checked = negCount > posCount;
        document.getElementById('bb-csv-mapping').classList.remove('hidden');
        applyAutoCategorizationToImport();
        deselectDuplicateCsvRows();
        window.renderCsvPreview();
    }

    function getMappedCsvRows() {
        const invert = !!document.getElementById('bb-csv-invert')?.checked;
        const skipCredits = !!document.getElementById('bb-csv-skip-credits')?.checked;

        if (csvImportState.mode === 'pdf') {
            const overrideYear = parseInt(document.getElementById('bb-pdf-year-override')?.value, 10);
            const yearShift = (!isNaN(overrideYear) && overrideYear >= 1990 && overrideYear <= 2099)
                ? (overrideYear - csvImportState.detectedYear)
                : 0;
            return csvImportState.pdfRows.map((t, idx) => {
                let amt = Number(t.amount) || 0;
                if (invert) amt = -amt;
                let date = t.date;
                if (yearShift !== 0 && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
                    const y = parseInt(date.slice(0, 4), 10) + yearShift;
                    date = `${String(y).padStart(4, '0')}${date.slice(4)}`;
                }
                const desc = String(t.description || 'Imported Purchase').trim() || 'Imported Purchase';
                return {
                    idx,
                    date,
                    name: desc,
                    amount: Number(amt.toFixed(2)),
                    skipped: skipCredits && (amt <= 0 || isLikelyCreditOrDeposit(desc))
                };
            });
        }

        const dIdx = Number(document.getElementById('bb-csv-col-date')?.value || 0);
        const mIdx = Number(document.getElementById('bb-csv-col-desc')?.value || 0);
        const aIdx = Number(document.getElementById('bb-csv-col-amt')?.value || 0);

        return csvImportState.rows.map((r, idx) => {
            let amt = parseCsvAmount(r[aIdx]);
            if (invert) amt = -amt;
            const desc = String(r[mIdx] || 'Imported Purchase').trim() || 'Imported Purchase';
            return {
                idx,
                date: normalizeCsvDate(r[dIdx]),
                name: desc,
                amount: Number(amt.toFixed(2)),
                skipped: skipCredits && (amt <= 0 || isLikelyCreditOrDeposit(desc))
            };
        });
    }

    window.applyDefaultCsvCategory = function (val) {
        const c1 = document.getElementById('bb-csv-default-cat');
        const c2 = document.getElementById('bb-pdf-default-cat');
        if (c1) c1.value = val;
        if (c2) c2.value = val;
        window.renderCsvPreview();
    };

    function extractRuleKeyword(name) {
        let cleaned = String(name || '')
            .replace(/^(?:tst\*|sq\s*\*|sp\s*\*|pos\s+debit\s+|debit\s+card\s+purchase\s+|ach\s+|paypal\s*\*)/i, '')
            .replace(/#\s*\d+/g, ' ')
            .replace(/\b\d{3,}\b/g, ' ')
            .replace(/[^a-zA-Z0-9\s&'-]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        const words = cleaned.split(' ').filter(w => w.length >= 2);
        return words.slice(0, 2).join(' ').toUpperCase();
    }

    window.setCsvRowCategory = function (idx, val) {
        csvImportState.rowCategories[idx] = val;
        csvImportState.rowAutoMeta[idx] = { ...(csvImportState.rowAutoMeta[idx] || {}), manual: true };

        // Propagate to other rows in the same statement with the same merchant key
        const mapped = getMappedCsvRows();
        const current = mapped.find(m => m.idx === idx);
        if (current) {
            const mk = normalizeMerchantKey(current.name);
            if (mk.length >= 4) {
                let propagated = 0;
                mapped.forEach(other => {
                    if (other.idx === idx || csvImportState.rowAutoMeta[other.idx]?.manual) return;
                    if (normalizeMerchantKey(other.name) === mk) {
                        csvImportState.rowCategories[other.idx] = val;
                        csvImportState.rowAutoMeta[other.idx] = { source: 'Matched same merchant', tag: '' };
                        propagated++;
                    }
                });
                if (propagated > 0) {
                    window.renderCsvPreview();
                    if (typeof showToast === 'function') {
                        showToast(`Applied "${val}" to ${propagated + 1} matching rows`, 'info');
                    }
                }
            }
        }
    };

    window.saveRuleFromImportRow = async function (idx) {
        const mapped = getMappedCsvRows();
        const row = mapped.find(m => m.idx === idx);
        if (!row) return;
        const defaultCat = document.getElementById('bb-csv-default-cat')?.value || 'other';
        const category = csvImportState.rowCategories[idx] || defaultCat;
        const keyword = extractRuleKeyword(row.name);
        if (!keyword || keyword.length < 3) {
            if (typeof showToast === 'function') showToast('Could not extract a merchant keyword from this row.', 'info');
            return;
        }
        const rules = getCategoryRules().filter(r => String(r.keyword || '').toLowerCase() !== keyword.toLowerCase());
        rules.push({ keyword, category, tag: '' });
        await saveCategoryRules(rules);
        renderCategoryRulesList();
        renderSettingsCategoryRules();
        applyAutoCategorizationToImport();
        window.renderCsvPreview();
        if (typeof showToast === 'function') showToast(`Saved rule "${keyword}" → ${category}`, 'success');
    };

    const STARTER_CATEGORY_RULES = [
        { keyword: 'COSTCO', category: 'need', tag: '#groceries' },
        { keyword: 'TRADER JOE', category: 'need', tag: '#groceries' },
        { keyword: 'KROGER', category: 'need', tag: '#groceries' },
        { keyword: 'WHOLE FOODS', category: 'need', tag: '#groceries' },
        { keyword: 'WALMART', category: 'need', tag: '' },
        { keyword: 'SHELL', category: 'need', tag: '#fuel' },
        { keyword: 'EXXON', category: 'need', tag: '#fuel' },
        { keyword: 'CHEVRON', category: 'need', tag: '#fuel' },
        { keyword: 'CVS', category: 'need', tag: '#pharmacy' },
        { keyword: 'WALGREENS', category: 'need', tag: '#pharmacy' },
        { keyword: 'STARBUCKS', category: 'want', tag: '#coffee' },
        { keyword: 'DOORDASH', category: 'want', tag: '#dining' },
        { keyword: 'UBER EATS', category: 'want', tag: '#dining' },
        { keyword: 'NETFLIX', category: 'want', tag: '#streaming' },
        { keyword: 'SPOTIFY', category: 'want', tag: '#streaming' },
        { keyword: 'STEAM', category: 'want', tag: '#gaming' },
    ];

    window.addStarterCategoryRules = async function () {
        const existing = getCategoryRules();
        const existingSet = new Set(existing.map(r => String(r.keyword || '').toLowerCase()));
        let added = 0;
        const merged = [...existing];
        STARTER_CATEGORY_RULES.forEach(rule => {
            if (!existingSet.has(rule.keyword.toLowerCase())) {
                merged.push({ ...rule });
                existingSet.add(rule.keyword.toLowerCase());
                added++;
            }
        });
        await saveCategoryRules(merged);
        renderCategoryRulesList();
        renderSettingsCategoryRules();
        if (csvImportState.mode) {
            applyAutoCategorizationToImport();
            window.renderCsvPreview();
        }
        if (typeof showToast === 'function') {
            showToast(added > 0 ? `Added ${added} starter merchant rules` : 'All starter rules are already present', added > 0 ? 'success' : 'info');
        }
    };

    window.renderSettingsCategoryRules = function () {
        const el = document.getElementById('bb-settings-cat-rules-list');
        if (!el) return;
        const rules = getCategoryRules();
        if (rules.length === 0) {
            el.innerHTML = `<span class="text-[11px] text-gray-500">No merchant rules yet. Add one above or click + Starter Presets.</span>`;
            return;
        }
        el.innerHTML = rules.map((r, i) => `
            <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-gray-900 border border-gray-700 text-[11px] text-gray-200">
                <span class="font-mono text-brand-300">${escapeHtml(r.keyword)}</span>
                <span class="text-gray-500">→</span>
                <span class="capitalize">${escapeHtml(r.category)}</span>
                ${r.tag ? `<span class="font-mono text-[10px] text-teal-400">${escapeHtml(r.tag)}</span>` : ''}
                <button type="button" onclick="deleteCategoryRule(${i})" class="text-gray-500 hover:text-rose-400 pl-0.5" title="Remove rule">×</button>
            </span>
        `).join('');
    };

    window.addCategoryRuleFromSettings = async function () {
        const kwEl = document.getElementById('bb-settings-rule-keyword');
        const catEl = document.getElementById('bb-settings-rule-category');
        const keyword = (kwEl?.value || '').trim().toUpperCase();
        if (!keyword) return;
        const category = catEl?.value || 'want';
        const rules = getCategoryRules().filter(r => String(r.keyword || '').toLowerCase() !== keyword.toLowerCase());
        rules.push({ keyword, category, tag: '' });
        await saveCategoryRules(rules);
        if (kwEl) kwEl.value = '';
        renderCategoryRulesList();
        renderSettingsCategoryRules();
        if (typeof showToast === 'function') showToast(`Saved rule "${keyword}" → ${category}`, 'success');
    };

    function getCategoryRules() {
        const p = window.getAppPrefs();
        return Array.isArray(p.categoryRules) ? p.categoryRules : [];
    }

    async function saveCategoryRules(rules) {
        const p = window.getAppPrefs();
        p.categoryRules = rules;
        localStorage.setItem('bb_app_prefs_v1', JSON.stringify(p));
        try {
            if (window.__TAURI__ && window.__TAURI__.core) {
                await window.__TAURI__.core.invoke('save_app_settings', { settings: p });
            }
        } catch (_) {}
    }

    function normalizeMerchantKey(name) {
        return String(name || '')
            .toLowerCase()
            .replace(/[^a-z\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .split(' ')
            .filter(w => w.length >= 3)
            .slice(0, 3)
            .join(' ');
    }

    function applyAutoCategorizationToImport() {
        const rules = getCategoryRules();
        // Build learned merchant -> category map from existing purchases (preferring non-'other')
        const learned = new Map();
        if (typeof purchasesData !== 'undefined' && Array.isArray(purchasesData)) {
            purchasesData.forEach(p => {
                if (!p || !p.name || !p.category || p.category === 'other') return;
                const mk = normalizeMerchantKey(p.name);
                if (mk.length >= 4 && !learned.has(mk)) {
                    learned.set(mk, p.category);
                }
            });
        }
        const mapped = getMappedCsvRows();
        mapped.forEach(m => {
            if (csvImportState.rowAutoMeta[m.idx]?.manual) return;
            const lower = String(m.name || '').toLowerCase();
            // 1. Custom keyword rules take highest priority
            const rule = rules.find(r => r && r.keyword && lower.includes(String(r.keyword).toLowerCase()));
            if (rule) {
                csvImportState.rowCategories[m.idx] = rule.category || 'other';
                csvImportState.rowAutoMeta[m.idx] = { source: `Rule: ${rule.keyword}`, tag: rule.tag || '' };
                return;
            }
            // 2. Auto-learned from previous Purchase Tracker history
            const mk = normalizeMerchantKey(m.name);
            if (mk.length >= 4 && learned.has(mk)) {
                csvImportState.rowCategories[m.idx] = learned.get(mk);
                csvImportState.rowAutoMeta[m.idx] = { source: 'Learned from history', tag: '' };
            }
        });
    }

    window.toggleCatRulesPanel = function (forceState) {
        const panel = document.getElementById('bb-cat-rules-panel');
        if (!panel) return;
        const show = typeof forceState === 'boolean' ? forceState : panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !show);
        if (show) renderCategoryRulesList();
    };

    function renderCategoryRulesList() {
        const listEl = document.getElementById('bb-cat-rules-list');
        if (!listEl) return;
        const rules = getCategoryRules();
        if (rules.length === 0) {
            listEl.innerHTML = `<span class="text-[11px] text-gray-500">No custom keyword rules yet. Add one above (e.g. DOORDASH → Want).</span>`;
            return;
        }
        listEl.innerHTML = rules.map((r, i) => `
            <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-gray-800 border border-gray-700 text-[11px] text-gray-200">
                <span class="font-mono text-brand-300">${escapeHtml(r.keyword)}</span>
                <span class="text-gray-500">→</span>
                <span class="capitalize">${escapeHtml(r.category)}</span>
                ${r.tag ? `<span class="font-mono text-[10px] text-teal-400">${escapeHtml(r.tag)}</span>` : ''}
                <button type="button" onclick="deleteCategoryRule(${i})" class="text-gray-500 hover:text-rose-400 pl-0.5" title="Remove rule">×</button>
            </span>
        `).join('');
    }

    window.addCategoryRuleFromModal = async function () {
        const kwEl = document.getElementById('bb-rule-keyword');
        const catEl = document.getElementById('bb-rule-category');
        const tagEl = document.getElementById('bb-rule-tag');
        const keyword = (kwEl?.value || '').trim();
        if (!keyword) return;
        const category = catEl?.value || 'want';
        let tag = (tagEl?.value || '').trim().replace(/^#+/, '').toLowerCase();
        tag = tag ? `#${tag}` : '';
        const rules = getCategoryRules().filter(r => String(r.keyword || '').toLowerCase() !== keyword.toLowerCase());
        rules.push({ keyword, category, tag });
        await saveCategoryRules(rules);
        if (kwEl) kwEl.value = '';
        if (tagEl) tagEl.value = '';
        renderCategoryRulesList();
        renderSettingsCategoryRules();
        applyAutoCategorizationToImport();
        window.renderCsvPreview();
        if (typeof showToast === 'function') showToast(`Saved rule "${keyword}" → ${category}`, 'success');
    };

    window.deleteCategoryRule = async function (idx) {
        const rules = getCategoryRules();
        rules.splice(idx, 1);
        await saveCategoryRules(rules);
        renderCategoryRulesList();
        renderSettingsCategoryRules();
        csvImportState.rowCategories = {};
        csvImportState.rowAutoMeta = {};
        applyAutoCategorizationToImport();
        window.renderCsvPreview();
    };

    function buildExistingPurchaseDupMap() {
        const map = new Map();
        if (typeof purchasesData === 'undefined' || !Array.isArray(purchasesData)) return map;
        purchasesData.forEach(p => {
            if (!p || !p.orderDate) return;
            const d = normalizeCsvDate(p.orderDate);
            const amt = Math.abs(parseFloat(p.purchasePrice) || 0).toFixed(2);
            const key = `${d}|${amt}`;
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(p.name || 'Existing Purchase');
        });
        return map;
    }

    function deselectDuplicateCsvRows() {
        const dupMap = buildExistingPurchaseDupMap();
        if (dupMap.size === 0) return;
        const mapped = getMappedCsvRows();
        mapped.forEach(m => {
            const key = `${m.date}|${Math.abs(m.amount).toFixed(2)}`;
            if (dupMap.has(key)) csvImportState.selected.delete(m.idx);
        });
    }

    window.uncheckDuplicateCsvRows = function () {
        deselectDuplicateCsvRows();
        window.renderCsvPreview();
    };

    window.renderCsvPreview = function () {
        const tbody = document.getElementById('bb-csv-preview-body');
        const summary = document.getElementById('bb-csv-summary');
        const btn = document.getElementById('bb-csv-import-btn');
        const dupBanner = document.getElementById('bb-csv-dup-banner');
        if (!tbody) return;
        const defaultCat = document.getElementById('bb-csv-default-cat')?.value || 'other';
        const dupMap = buildExistingPurchaseDupMap();
        const mapped = getMappedCsvRows();
        const visible = mapped.filter(m => !m.skipped);
        let selCount = 0;
        let selSum = 0;
        let dupCount = 0;
        let checkedDupCount = 0;
        let autoCount = 0;

        tbody.innerHTML = visible.map(m => {
            const checked = csvImportState.selected.has(m.idx);
            const rowCat = csvImportState.rowCategories[m.idx] || defaultCat;
            const key = `${m.date}|${Math.abs(m.amount).toFixed(2)}`;
            const matches = dupMap.get(key) || [];
            const isDup = matches.length > 0;
            if (isDup) {
                dupCount++;
                if (checked) checkedDupCount++;
            }
            if (checked) { selCount++; selSum += Math.abs(m.amount); }
            const dupTip = isDup ? `Already recorded on ${m.date} for ${fmt(Math.abs(m.amount))}: ${matches.slice(0, 3).join(', ')}` : '';
            const dupBadge = isDup
                ? `<span class="inline-flex items-center gap-1 ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0" title="${escapeHtml(dupTip)}">⚠ Duplicate</span>`
                : '';
            const autoMeta = csvImportState.rowAutoMeta[m.idx];
            if (autoMeta && !autoMeta.manual) autoCount++;
            const autoPill = (autoMeta && !autoMeta.manual)
                ? `<span class="text-[9px] text-brand-300 ml-1 shrink-0" title="${escapeHtml(autoMeta.source)}">✦</span>`
                : '';
            const ruleBtn = `<button type="button" onclick="saveRuleFromImportRow(${m.idx})" class="ml-1 px-1 py-0.5 rounded text-[10px] text-gray-500 hover:text-amber-300 hover:bg-gray-800 shrink-0 transition" title="Save keyword rule for this merchant">★</button>`;
            const splitBtn = `<button type="button" onclick="openSplitImportRowModal(${m.idx})" class="ml-0.5 px-1 py-0.5 rounded text-[10px] text-gray-500 hover:text-teal-300 hover:bg-gray-800 shrink-0 transition" title="Split this transaction across categories">✂</button>`;
            return `
                <tr class="${isDup ? 'bg-amber-500/10 hover:bg-amber-500/15' : 'hover:bg-gray-900/60'}">
                    <td class="p-2"><input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleCsvRow(${m.idx}, this.checked)" class="accent-amber-500 cursor-pointer"></td>
                    <td class="p-2 font-mono text-gray-400 whitespace-nowrap">${escapeHtml(m.date)}</td>
                    <td class="p-2 text-gray-200 max-w-xs">
                        <div class="flex items-center min-w-0">
                            <span class="truncate" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</span>
                            ${dupBadge}
                        </div>
                    </td>
                    <td class="p-2">
                        <div class="flex items-center">
                            <select onchange="setCsvRowCategory(${m.idx}, this.value)" class="w-full bg-gray-800 border border-gray-700 rounded px-1.5 py-0.5 text-[11px] text-gray-200 outline-none focus:border-brand-500 cursor-pointer">
                                <option value="need" ${rowCat === 'need' ? 'selected' : ''}>Need</option>
                                <option value="want" ${rowCat === 'want' ? 'selected' : ''}>Want</option>
                                <option value="debt" ${rowCat === 'debt' ? 'selected' : ''}>Debt</option>
                                <option value="other" ${rowCat === 'other' ? 'selected' : ''}>Other</option>
                            </select>
                            ${autoPill}${ruleBtn}${splitBtn}
                        </div>
                    </td>
                    <td class="p-2 font-mono text-right whitespace-nowrap ${m.amount < 0 ? 'text-emerald-400' : 'text-teal-400'}">${fmt(m.amount)}</td>
                </tr>
            `;
        }).join('') || '<tr><td colspan="5" class="p-6 text-center text-gray-500">No matching rows. Try toggling "Invert sign".</td></tr>';

        if (dupBanner) {
            if (dupCount > 0) {
                dupBanner.classList.remove('hidden');
                dupBanner.innerHTML = `
                    <span>⚠ <strong>${dupCount}</strong> row${dupCount === 1 ? '' : 's'} match an existing purchase with the exact same date &amp; amount${checkedDupCount > 0 ? ` (${checkedDupCount} currently checked)` : ' (unchecked automatically)'}.</span>
                    ${checkedDupCount > 0 ? `<button type="button" onclick="uncheckDuplicateCsvRows()" class="px-2 py-0.5 rounded bg-amber-500/25 hover:bg-amber-500/40 text-amber-200 border border-amber-500/40 text-[11px] font-semibold transition">Uncheck Duplicates</button>` : ''}
                `;
            } else {
                dupBanner.classList.add('hidden');
            }
        }

        const autoSuffix = autoCount > 0 ? ` · ✦ ${autoCount} auto-categorized` : '';
        if (summary) summary.textContent = `${selCount} of ${visible.length} rows selected${autoSuffix} · Total ${fmt(selSum)}`;
        if (btn) {
            btn.disabled = selCount === 0;
            btn.textContent = `Import ${selCount} Purchase${selCount === 1 ? '' : 's'}`;
        }
    };

    window.toggleCsvRow = function (idx, checked) {
        if (checked) csvImportState.selected.add(idx);
        else csvImportState.selected.delete(idx);
        window.renderCsvPreview();
    };

    window.toggleAllCsvRows = function (selectAll) {
        const len = csvImportState.mode === 'pdf' ? csvImportState.pdfRows.length : csvImportState.rows.length;
        if (selectAll) csvImportState.selected = new Set(Array.from({ length: len }, (_, i) => i));
        else csvImportState.selected.clear();
        window.renderCsvPreview();
    };

    window.commitCsvImport = function () {
        if (typeof purchasesData === 'undefined') return;
        const defaultCat = document.getElementById('bb-csv-default-cat')?.value || 'other';
        const rememberRules = Boolean(document.getElementById('bb-csv-auto-learn-rules')?.checked);
        const srcTag = csvImportState.mode === 'pdf' ? '#pdf-import' : '#csv-import';
        const srcLabel = csvImportState.mode === 'pdf' ? 'PDF' : 'CSV';
        const selectedMapped = getMappedCsvRows().filter(m => !m.skipped && csvImportState.selected.has(m.idx));
        const toAdd = selectedMapped.map((m, i) => {
            const tags = [srcTag];
            const ruleTag = csvImportState.rowAutoMeta[m.idx]?.tag;
            if (ruleTag && !tags.includes(ruleTag)) tags.push(ruleTag);
            return {
                id: `pur_${Date.now()}_${i}`,
                name: m.name,
                category: csvImportState.rowCategories[m.idx] || defaultCat,
                orderNumber: '',
                purchasePrice: Math.abs(m.amount),
                orderDate: m.date,
                imageUrls: [],
                tags
            };
        });
        if (toAdd.length === 0) return;

        // Auto-save persistent keyword rules for manually categorized rows
        if (rememberRules) {
            const rules = [...getCategoryRules()];
            let learnedCount = 0;
            selectedMapped.forEach(m => {
                if (!csvImportState.rowAutoMeta[m.idx]?.manual) return;
                const cat = csvImportState.rowCategories[m.idx];
                if (!cat || cat === 'other') return;
                const kw = extractRuleKeyword(m.name);
                if (!kw || kw.length < 3) return;
                const existingIdx = rules.findIndex(r => String(r.keyword || '').toLowerCase() === kw.toLowerCase());
                if (existingIdx >= 0) {
                    rules[existingIdx] = { ...rules[existingIdx], category: cat };
                } else {
                    rules.push({ keyword: kw, category: cat, tag: '' });
                    learnedCount++;
                }
            });
            if (learnedCount > 0 || selectedMapped.some(m => csvImportState.rowAutoMeta[m.idx]?.manual)) {
                saveCategoryRules(rules).then(() => renderSettingsCategoryRules());
            }
        }
        const addedIds = new Set(toAdd.map(x => x.id));
        const totalImported = toAdd.reduce((s, x) => s + (Number(x.purchasePrice) || 0), 0);
        const histEntry = {
            id: `imp_${Date.now()}`,
            fileName: csvImportState.currentFileName || (csvImportState.mode === 'pdf' ? 'statement.pdf' : 'statement.csv'),
            fileType: csvImportState.mode,
            fileHash: csvImportState.currentFileHash || '',
            importedAt: new Date().toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
            rowCount: toAdd.length,
            totalAmount: Number(totalImported.toFixed(2))
        };
        saveImportHistory([histEntry, ...getImportHistory()]);

        purchasesData.unshift(...toAdd);
        window.closeCsvImportModal();
        if (typeof renderPurchases === 'function') renderPurchases();
        if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
        if (typeof showUndoToast === 'function') {
            showUndoToast(`Imported ${toAdd.length} purchase(s) from ${srcLabel}`, () => {
                for (let i = purchasesData.length - 1; i >= 0; i--) {
                    if (addedIds.has(purchasesData[i].id)) purchasesData.splice(i, 1);
                }
                saveImportHistory(getImportHistory().filter(h => h.id !== histEntry.id));
                if (typeof renderPurchases === 'function') renderPurchases();
                if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
            });
        }
    };

    // =========================================================================
    // 15. DUPLICATE ITEMS & CUSTOM #TAGS (#8)
    // =========================================================================
    function findTagTarget(kind, id, extraCat) {
        if (kind === 'expense' && typeof expenseData !== 'undefined' && expenseData[extraCat]) {
            return expenseData[extraCat].find(x => x.id === id) || null;
        }
        if (kind === 'purchase' && typeof purchasesData !== 'undefined') {
            return purchasesData.find(x => x.id === id) || null;
        }
        if (kind === 'asset' && typeof physicalAssetsData !== 'undefined') {
            for (const cat of physicalAssetsData) {
                const direct = (cat.items || []).find(a => a.id === id);
                if (direct) return direct;
                for (const sub of (cat.subcategories || [])) {
                    const nested = (sub.items || []).find(a => a.id === id);
                    if (nested) return nested;
                }
            }
        }
        return null;
    }

    function rerenderByKind(kind) {
        if (kind === 'expense' && typeof renderLists === 'function') renderLists();
        else if (kind === 'purchase' && typeof renderPurchases === 'function') renderPurchases();
        else if (kind === 'asset' && typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
    }

    window.renderItemTagsHtml = function (tags, kind, id, extraCat = '', showAddBtn = true) {
        const list = Array.isArray(tags) ? tags : [];
        const safeCat = String(extraCat || '').replace(/'/g, '');
        const chips = list.map(t => {
            const safeTag = escapeHtml(t);
            const jsTag = String(t).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
            return `<span class="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-brand-500/15 border border-brand-500/30 text-brand-300">
                <button type="button" onclick="filterByTag('${kind}', '${jsTag}')" class="hover:text-white transition" title="Filter by ${safeTag}">${safeTag}</button>
                <button type="button" onclick="removeItemTag('${kind}', '${id}', '${jsTag}', '${safeCat}')" class="text-brand-300/60 hover:text-rose-300 pl-0.5 leading-none" title="Remove tag">×</button>
            </span>`;
        }).join('');
        const addBtn = showAddBtn
            ? `<button type="button" onclick="openTagPrompt('${kind}', '${id}', '${safeCat}')" class="text-[10px] px-1.5 py-0.5 rounded border border-gray-700/70 text-gray-500 hover:text-brand-300 hover:border-brand-400/50 transition" title="Add #tag">+ #tag</button>`
            : '';
        return `${chips}${addBtn}`;
    };

    window.filterByTag = function (kind, tag) {
        const inputId = kind === 'expense' ? 'expense-search' : kind === 'purchase' ? 'purchase-search' : 'asset-search';
        const fn = kind === 'expense' ? window.handleExpenseSearch : kind === 'purchase' ? window.handlePurchaseSearch : window.handleAssetSearch;
        const inp = document.getElementById(inputId);
        if (!inp) return;
        const nextVal = inp.value.trim().toLowerCase() === tag.toLowerCase() ? '' : tag;
        inp.value = nextVal;
        if (typeof fn === 'function') fn(nextVal);
    };

    window.removeItemTag = function (kind, id, tag, extraCat = '') {
        const item = findTagTarget(kind, id, extraCat);
        if (!item || !Array.isArray(item.tags)) return;
        item.tags = item.tags.filter(t => t !== tag);
        rerenderByKind(kind);
        if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
    };

    let tagPromptCtx = null;
    window.openTagPrompt = function (kind, id, extraCat = '') {
        const item = findTagTarget(kind, id, extraCat);
        if (!item) return;
        tagPromptCtx = { kind, id, extraCat };
        let overlay = document.getElementById('bb-tag-prompt-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'bb-tag-prompt-overlay';
            overlay.className = 'hidden fixed inset-0 z-[280] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4';
            overlay.innerHTML = `
                <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-sm w-full p-4 space-y-3">
                    <div class="flex items-center justify-between">
                        <h3 class="text-sm font-semibold text-white">Add #Tags</h3>
                        <button type="button" onclick="closeTagPrompt()" class="text-gray-400 hover:text-white text-xs px-1.5 py-0.5 rounded hover:bg-gray-700">✕</button>
                    </div>
                    <input type="text" id="bb-tag-input" placeholder="e.g. insured, tax-deductible, graded" class="w-full bg-gray-900 border border-gray-700 rounded px-2.5 py-1.5 text-xs text-white font-mono outline-none focus:border-brand-500">
                    <div class="flex flex-wrap gap-1.5">
                        ${['#insured', '#tax-deductible', '#business', '#graded', '#warranty', '#wishlist'].map(t => `<button type="button" onclick="quickAddTagChip('${t}')" class="text-[10px] font-mono px-2 py-0.5 rounded bg-gray-900 hover:bg-brand-600/30 border border-gray-700 hover:border-brand-400/50 text-gray-300 transition">${t}</button>`).join('')}
                    </div>
                    <div class="flex justify-end gap-2 pt-1">
                        <button type="button" onclick="closeTagPrompt()" class="px-2.5 py-1 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-200">Cancel</button>
                        <button type="button" onclick="commitTagPrompt()" class="px-3 py-1 rounded bg-brand-600 hover:bg-brand-500 text-xs text-white font-semibold">Add</button>
                    </div>
                </div>
            `;
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) window.closeTagPrompt();
            });
            document.body.appendChild(overlay);
            const inp = document.getElementById('bb-tag-input');
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); window.commitTagPrompt(); }
                if (e.key === 'Escape') { e.preventDefault(); window.closeTagPrompt(); }
            });
        }
        const inp = document.getElementById('bb-tag-input');
        if (inp) inp.value = '';
        overlay.classList.remove('hidden');
        setTimeout(() => { if (inp) inp.focus(); }, 30);
    };

    window.closeTagPrompt = function () {
        const overlay = document.getElementById('bb-tag-prompt-overlay');
        if (overlay) overlay.classList.add('hidden');
        tagPromptCtx = null;
    };

    window.quickAddTagChip = function (tag) {
        const inp = document.getElementById('bb-tag-input');
        if (!inp) return;
        const parts = inp.value.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
        if (!parts.includes(tag)) parts.push(tag);
        inp.value = parts.join(', ');
        inp.focus();
    };

    window.commitTagPrompt = function () {
        if (!tagPromptCtx) return;
        const inp = document.getElementById('bb-tag-input');
        const raw = inp ? inp.value : '';
        const item = findTagTarget(tagPromptCtx.kind, tagPromptCtx.id, tagPromptCtx.extraCat);
        if (item && raw.trim()) {
            if (!Array.isArray(item.tags)) item.tags = [];
            raw.split(/[,\s]+/)
                .map(s => s.trim().replace(/^#+/, '').toLowerCase())
                .filter(Boolean)
                .forEach(token => {
                    const formatted = `#${token}`;
                    if (!item.tags.includes(formatted)) item.tags.push(formatted);
                });
            rerenderByKind(tagPromptCtx.kind);
            if (typeof scheduleBackgroundSync === 'function') scheduleBackgroundSync();
        }
        window.closeTagPrompt();
    };

    window.duplicateExpenseItem = function (category, id) {
        if (typeof expenseData === 'undefined' || !expenseData[category]) return;
        const list = expenseData[category];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return;
        const clone = JSON.parse(JSON.stringify(list[idx]));
        clone.id = 'exp_' + Date.now().toString();
        clone.name = `${clone.name || 'Item'} (Copy)`;
        list.splice(idx + 1, 0, clone);
        if (typeof renderLists === 'function') renderLists();
        if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
        if (typeof showUndoToast === 'function') {
            showUndoToast(`Duplicated "${list[idx].name || 'Expense'}"`, () => {
                const ci = list.findIndex(x => x.id === clone.id);
                if (ci >= 0) list.splice(ci, 1);
                if (typeof renderLists === 'function') renderLists();
                if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
            });
        }
    };

    window.duplicatePurchase = function (id) {
        if (typeof purchasesData === 'undefined') return;
        const idx = purchasesData.findIndex(x => x.id === id);
        if (idx === -1) return;
        const clone = JSON.parse(JSON.stringify(purchasesData[idx]));
        clone.id = 'pur_' + Date.now().toString();
        clone.name = `${clone.name || 'Item'} (Copy)`;
        clone.imageUrls = [];
        clone.driveImageUrls = [];
        purchasesData.splice(idx + 1, 0, clone);
        if (typeof renderPurchases === 'function') renderPurchases();
        if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
        if (typeof showUndoToast === 'function') {
            showUndoToast(`Duplicated purchase "${purchasesData[idx].name || 'Item'}"`, () => {
                const ci = purchasesData.findIndex(x => x.id === clone.id);
                if (ci >= 0) purchasesData.splice(ci, 1);
                if (typeof renderPurchases === 'function') renderPurchases();
                if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
            });
        }
    };

    window.duplicatePhysicalAsset = function (itemId) {
        if (typeof physicalAssetsData === 'undefined') return;
        let targetList = null;
        let idx = -1;
        for (const cat of physicalAssetsData) {
            const i = (cat.items || []).findIndex(a => a.id === itemId);
            if (i >= 0) { targetList = cat.items; idx = i; break; }
            for (const sub of (cat.subcategories || [])) {
                const si = (sub.items || []).findIndex(a => a.id === itemId);
                if (si >= 0) { targetList = sub.items; idx = si; break; }
            }
            if (targetList) break;
        }
        if (!targetList || idx === -1) return;
        const orig = targetList[idx];
        const clone = JSON.parse(JSON.stringify(orig));
        clone.id = 'ast_' + Date.now().toString();
        clone.name = `${clone.name || 'Asset'} (Copy)`;
        clone.imageUrls = [];
        clone.driveImageUrls = [];
        if (Array.isArray(clone.components)) clone.components.forEach((c, i) => { c.id = `comp_${Date.now()}_${i}`; });
        if (Array.isArray(clone.accessories)) clone.accessories.forEach((a, i) => { a.id = `acc_${Date.now()}_${i}`; });
        targetList.splice(idx + 1, 0, clone);
        if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
        if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
        if (typeof showUndoToast === 'function') {
            showUndoToast(`Duplicated asset "${orig.name || 'Asset'}"`, () => {
                const ci = targetList.findIndex(a => a.id === clone.id);
                if (ci >= 0) targetList.splice(ci, 1);
                if (typeof renderPhysicalAssets === 'function') renderPhysicalAssets();
                if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
            });
        }
    };

    // =========================================================================
    // 16. HYBRID MANUAL + PICKER DATE INPUT HELPERS
    // =========================================================================
    window.normalizeManualDate = function (raw) {
        const s = String(raw || '').trim();
        if (!s) return '';
        const iso = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
        if (iso) {
            const m = Number(iso[2]), d = Number(iso[3]);
            if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
                return `${iso[1]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            }
        }
        const mdy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
        if (mdy) {
            let yr = Number(mdy[3]);
            if (yr < 100) yr += (yr >= 70 ? 1900 : 2000);
            const m = Number(mdy[1]), d = Number(mdy[2]);
            if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
                return `${String(yr).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            }
        }
        const parsed = new Date(s);
        if (!isNaN(parsed.getTime()) && parsed.getFullYear() >= 1900 && parsed.getFullYear() <= 2100) {
            return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
        }
        return null;
    };

    window.commitHybridDate = function (textEl, onValid) {
        if (!textEl) return;
        const normalized = window.normalizeManualDate(textEl.value);
        if (normalized === null) {
            if (typeof showToast === 'function') showToast('Enter a valid date (e.g. 2026-12-01 or 12/01/2026)', 'error');
            const picker = textEl.parentElement?.querySelector('input[type="date"]');
            if (picker && picker.value) textEl.value = picker.value;
            return;
        }
        textEl.value = normalized;
        const picker = textEl.parentElement?.querySelector('input[type="date"]');
        if (picker) picker.value = normalized;
        if (typeof onValid === 'function') onValid(normalized);
    };

    window.openHybridDatePicker = function (btn) {
        const wrap = btn && btn.parentElement;
        if (!wrap) return;
        const textEl = wrap.querySelector('input[type="text"]');
        const picker = wrap.querySelector('input[type="date"]');
        if (!picker) return;
        if (textEl) {
            const norm = window.normalizeManualDate(textEl.value);
            if (norm) picker.value = norm;
        }
        if (typeof picker.showPicker === 'function') {
            try { picker.showPicker(); return; } catch (_) {}
        }
        picker.focus();
        picker.click();
    };

    window.syncHybridDateFromPicker = function (pickerEl, onValid) {
        if (!pickerEl) return;
        const val = pickerEl.value || '';
        const textEl = pickerEl.parentElement?.querySelector('input[type="text"]');
        if (textEl) textEl.value = val;
        if (typeof onValid === 'function') onValid(val);
    };

    // =========================================================================
    // 17. APP PREFERENCES, STORAGE DIAGNOSTICS & SAVED PDF FORMATS MANAGER
    // =========================================================================
    function fmtBytesSize(bytes) {
        const b = Number(bytes) || 0;
        if (b < 1024) return `${b} B`;
        if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
        if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
        return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }

    function populatePrefsUI(p) {
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
        const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
        setVal('pref-currency-symbol', p.currencySymbol);
        setVal('pref-whole-dollars', p.wholeDollars ? '1' : '0');
        setVal('pref-date-format', p.dateFormat);
        setVal('pref-inflation-rate', p.inflationRate);
        setVal('pref-swr-rate', p.swrRate);
        setVal('pref-pay-freq', p.payFreq);
        setVal('pref-work-hours-basis', p.workHoursBasis || 'gross');
        setVal('pref-work-hours-week', p.workHoursPerWeek || 40);
        setVal('pref-auto-drive-sync', p.autoDriveSync);
        setChk('pref-snapshot-on-close', p.snapshotOnClose);
        setVal('pref-snapshot-retention', p.snapshotRetention);
    }

    window.loadAppPreferences = async function () {
        let p = window.getAppPrefs();
        try {
            if (window.__TAURI__ && window.__TAURI__.core) {
                const disk = await window.__TAURI__.core.invoke('get_app_settings');
                if (disk && typeof disk === 'object' && Object.keys(disk).length > 0) {
                    p = { ...p, ...disk };
                    localStorage.setItem('bb_app_prefs_v1', JSON.stringify(p));
        if (!p.autoDriveSync && typeof window.cancelPendingAutoDriveSync === 'function') {
            window.cancelPendingAutoDriveSync();
        }
                }
            }
        } catch (_) {}
        populatePrefsUI(p);
        renderSettingsCategoryRules();
        if (typeof window.loadLaunchAtStartupPref === 'function') {
            await window.loadLaunchAtStartupPref();
        }
    };

    window.loadLaunchAtStartupPref = async function () {
        try {
            if (!window.__TAURI__ || !window.__TAURI__.core) return;
            const res = await window.__TAURI__.core.invoke('get_launch_at_startup');
            const chk = document.getElementById('pref-launch-at-startup');
            const minChk = document.getElementById('pref-start-minimized');
            const minWrap = document.getElementById('pref-start-minimized-wrap');
            if (chk) chk.checked = Boolean(res && res.enabled);
            if (minChk) {
                minChk.checked = res && typeof res.startMinimized === 'boolean' ? res.startMinimized : true;
                minChk.disabled = !(res && res.enabled);
            }
            if (minWrap) minWrap.classList.toggle('opacity-50', !(res && res.enabled));
        } catch (_) {}
    };

    window.saveLaunchAtStartupPref = async function () {
        const chk = document.getElementById('pref-launch-at-startup');
        const minChk = document.getElementById('pref-start-minimized');
        const minWrap = document.getElementById('pref-start-minimized-wrap');
        const enabled = Boolean(chk && chk.checked);
        const startMinimized = Boolean(minChk ? minChk.checked : true);
        if (minChk) minChk.disabled = !enabled;
        if (minWrap) minWrap.classList.toggle('opacity-50', !enabled);
        try {
            if (!window.__TAURI__ || !window.__TAURI__.core) return;
            await window.__TAURI__.core.invoke('set_launch_at_startup', {
                enabled,
                startMinimized
            });
            if (typeof showToast === 'function') {
                showToast(
                    enabled
                        ? (startMinimized ? 'BetterBudget will start minimized to tray on Windows login' : 'BetterBudget will launch on Windows login')
                        : 'Removed BetterBudget from Windows startup',
                    'success'
                );
            }
        } catch (err) {
            if (typeof showToast === 'function') showToast('Startup setting error: ' + err, 'error');
        }
    };

    window.saveAppPreferencesFromUI = async function () {
        const p = {
            currencySymbol: document.getElementById('pref-currency-symbol')?.value || '$',
            wholeDollars: document.getElementById('pref-whole-dollars')?.value === '1',
            dateFormat: document.getElementById('pref-date-format')?.value || 'YYYY-MM-DD',
            inflationRate: Math.max(0, Math.min(15, parseFloat(document.getElementById('pref-inflation-rate')?.value) || 2.5)),
            swrRate: Math.max(1, Math.min(10, parseFloat(document.getElementById('pref-swr-rate')?.value) || 4.0)),
            payFreq: document.getElementById('pref-pay-freq')?.value || 'bi-weekly',
            workHoursBasis: document.getElementById('pref-work-hours-basis')?.value === 'net' ? 'net' : 'gross',
            workHoursPerWeek: Math.max(1, Math.min(100, parseFloat(document.getElementById('pref-work-hours-week')?.value) || 40)),
            autoDriveSync: document.getElementById('pref-auto-drive-sync')?.value || 'close_open',
            snapshotOnClose: Boolean(document.getElementById('pref-snapshot-on-close')?.checked),
            snapshotRetention: parseInt(document.getElementById('pref-snapshot-retention')?.value, 10) || 5,
            categoryRules: getCategoryRules(),
            importHistory: getImportHistory(),
            overviewLayout: getOverviewLayout()
        };
        localStorage.setItem('bb_app_prefs_v1', JSON.stringify(p));
        try {
            if (window.__TAURI__ && window.__TAURI__.core) {
                await window.__TAURI__.core.invoke('save_app_settings', { settings: p });
            }
        } catch (_) {}
        if (typeof window.updateRetirementSandbox === 'function') window.updateRetirementSandbox();
        if (typeof window.renderDebtPayoffPlanner === 'function') window.renderDebtPayoffPlanner();
        if (typeof window.renderSavingsGoals === 'function') window.renderSavingsGoals();
        if (typeof window.renderBudgetVsActual === 'function') window.renderBudgetVsActual();
        if (workHoursLensOn) {
            if (typeof renderPurchases === 'function') renderPurchases();
            if (typeof renderLists === 'function') renderLists();
        }
        if (typeof showToast === 'function') showToast('Preferences saved', 'success');
    };

    window.createSnapshotNow = async function () {
        try {
            await window.__TAURI__.core.invoke('create_local_snapshot_now');
            if (typeof window.loadLocalSnapshots === 'function') await window.loadLocalSnapshots();
            if (typeof window.loadStorageDiagnostics === 'function') await window.loadStorageDiagnostics();
            if (typeof showToast === 'function') showToast('Local snapshot created', 'success');
        } catch (e) {
            if (typeof showToast === 'function') showToast('Snapshot failed: ' + e, 'error');
        }
    };

    window.loadStorageDiagnostics = async function () {
        const body = document.getElementById('bb-storage-diag-body');
        if (!body || !(window.__TAURI__ && window.__TAURI__.core)) return;
        try {
            const d = await window.__TAURI__.core.invoke('get_storage_diagnostics');
            body.innerHTML = `
                <div class="bg-gray-900/70 border border-gray-700/60 rounded p-2">
                    <div class="text-[10px] uppercase text-gray-400">Profile Data</div>
                    <div class="font-mono text-xs text-white font-semibold mt-0.5">${fmtBytesSize(d.jsonBytes)} <span class="text-gray-500 font-normal">(${d.jsonCount})</span></div>
                </div>
                <div class="bg-gray-900/70 border border-gray-700/60 rounded p-2">
                    <div class="text-[10px] uppercase text-gray-400">Original Photos</div>
                    <div class="font-mono text-xs text-white font-semibold mt-0.5">${fmtBytesSize(d.photoBytes)} <span class="text-gray-500 font-normal">(${d.photoCount})</span></div>
                </div>
                <div class="bg-gray-900/70 border border-gray-700/60 rounded p-2">
                    <div class="text-[10px] uppercase text-gray-400">.thumbs Cache</div>
                    <div class="font-mono text-xs text-brand-300 font-semibold mt-0.5">${fmtBytesSize(d.thumbBytes)} <span class="text-gray-500 font-normal">(${d.thumbCount})</span></div>
                </div>
                <div class="bg-gray-900/70 border border-gray-700/60 rounded p-2">
                    <div class="text-[10px] uppercase text-gray-400">Auto-Snapshots</div>
                    <div class="font-mono text-xs text-gray-200 font-semibold mt-0.5">${fmtBytesSize(d.snapshotBytes)} <span class="text-gray-500 font-normal">(${d.snapshotCount})</span></div>
                </div>
                <div class="col-span-2 flex items-center justify-between px-2 py-1.5 rounded bg-gray-950/60 border border-gray-800 text-[11px]">
                    <span class="text-gray-400 truncate max-w-[65%]" title="${escapeHtml(d.dataDir || '')}">${escapeHtml(d.dataDir || '')}</span>
                    <span class="font-mono font-bold text-white shrink-0">Total: ${fmtBytesSize(d.totalBytes)}</span>
                </div>
            `;
        } catch (e) {
            body.innerHTML = `<div class="col-span-2 text-xs text-rose-400">Failed to read storage info: ${escapeHtml(String(e))}</div>`;
        }
    };

    window.openAppDataFolder = async function () {
        try {
            await window.__TAURI__.core.invoke('open_data_folder');
        } catch (e) {
            if (typeof showToast === 'function') showToast('Could not open folder: ' + e, 'error');
        }
    };

    window.clearThumbCache = async function () {
        try {
            const res = await window.__TAURI__.core.invoke('clear_thumbnail_cache');
            await window.loadStorageDiagnostics();
            if (typeof showToast === 'function') showToast(`Cleared ${res.removedFiles || 0} cached thumbnails (${fmtBytesSize(res.freedBytes)})`, 'success');
        } catch (e) {
            if (typeof showToast === 'function') showToast('Clear failed: ' + e, 'error');
        }
    };

    window.rebuildThumbCache = async function () {
        try {
            const res = await window.__TAURI__.core.invoke('rebuild_thumbnail_cache');
            if (typeof showToast === 'function') {
                showToast(res.queued > 0 ? `Rebuilding ${res.queued} missing thumbnails in background...` : 'Thumbnail cache is already up to date', 'success');
            }
            setTimeout(() => window.loadStorageDiagnostics(), 3000);
        } catch (e) {
            if (typeof showToast === 'function') showToast('Rebuild failed: ' + e, 'error');
        }
    };

    window.loadSettingsPdfTemplates = async function () {
        const el = document.getElementById('bb-settings-pdf-templates-list');
        if (!el || !(window.__TAURI__ && window.__TAURI__.core)) return;
        try {
            const res = await window.__TAURI__.core.invoke('list_pdf_templates');
            const list = Array.isArray(res.templates) ? res.templates : [];
            if (list.length === 0) {
                el.innerHTML = `<div class="text-[11px] text-gray-500 py-1">No saved bank PDF formats yet. Save one from Purchase Tracker → Import CSV / PDF.</div>`;
                return;
            }
            el.innerHTML = list.map(t => `
                <div class="flex items-center justify-between gap-2 px-2.5 py-2 rounded bg-gray-900/70 border border-gray-700/60">
                    <div class="min-w-0">
                        <div class="text-xs font-semibold text-white truncate">${escapeHtml(t.name || 'Unnamed Format')}</div>
                        <div class="text-[10px] font-mono text-gray-400 truncate">Match: ${escapeHtml(t.matchKeywords || '—')} · ${escapeHtml(t.layout || 'single')}</div>
                    </div>
                    <button type="button" onclick="deleteSettingsPdfTemplate('${escapeHtml(t.id)}')" class="text-[10px] px-2 py-1 rounded bg-red-900/20 hover:bg-red-900/50 text-red-400 border border-red-800/50 shrink-0 transition">Delete</button>
                </div>
            `).join('');
        } catch (e) {
            el.innerHTML = `<div class="text-xs text-rose-400">Failed to load templates</div>`;
        }
    };

    window.deleteSettingsPdfTemplate = async function (id) {
        try {
            await window.__TAURI__.core.invoke('delete_pdf_template', { id });
            await window.loadSettingsPdfTemplates();
            if (typeof showToast === 'function') showToast('Deleted saved PDF format', 'success');
        } catch (e) {
            if (typeof showToast === 'function') showToast('Delete failed: ' + e, 'error');
        }
    };

    // =========================================================================
    // 18. EXISTING PURCHASE DUPLICATE SCANNER (#2) & 12-MONTH TREND CHART (#3)
    // =========================================================================
    let dupScanSelectedIds = new Set();

    window.openPurchaseDupScanner = function () {
        let overlay = document.getElementById('bb-dup-scanner-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'bb-dup-scanner-overlay';
            overlay.className = 'hidden fixed inset-0 z-[275] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
            overlay.innerHTML = `
                <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-3xl w-full flex flex-col overflow-hidden" style="max-height: 86vh;">
                    <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-gray-700/80 shrink-0">
                        <div>
                            <div class="text-[10px] uppercase tracking-[0.14em] text-amber-400">Ledger Cleanup</div>
                            <h3 class="text-base font-semibold text-white">Duplicate Purchase &amp; Expense Scanner</h3>
                        </div>
                        <div class="flex items-center gap-3">
                            <label class="inline-flex items-center gap-1.5 text-[11px] text-gray-300 cursor-pointer select-none" title="Match purchases with exact same amount within ±2 days">
                                <input type="checkbox" id="bb-dup-fuzzy-days" checked onchange="renderPurchaseDupScanner()" class="accent-amber-500 cursor-pointer">
                                <span>±2 days tolerance</span>
                            </label>
                            <button type="button" onclick="closePurchaseDupScanner()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
                        </div>
                    </div>
                    <div id="bb-dup-scanner-body" class="flex-1 min-h-0 overflow-y-auto p-5 space-y-3"></div>
                    <div class="px-5 py-3 border-t border-gray-700/70 bg-gray-900/40 flex items-center justify-between gap-3 shrink-0">
                        <span id="bb-dup-scanner-summary" class="text-xs font-mono text-gray-400">Scanning...</span>
                        <div class="flex items-center gap-2">
                            <button type="button" onclick="closePurchaseDupScanner()" class="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-200 font-medium">Close</button>
                            <button type="button" id="bb-dup-delete-btn" onclick="deleteSelectedScannedDuplicates()" disabled class="px-3.5 py-1.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs text-white font-semibold transition">Delete Selected</button>
                        </div>
                    </div>
                </div>
            `;
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) window.closePurchaseDupScanner();
            });
            document.body.appendChild(overlay);
        }
        renderPurchaseDupScanner();
        overlay.classList.remove('hidden');
    };

    window.closePurchaseDupScanner = function () {
        const overlay = document.getElementById('bb-dup-scanner-overlay');
        if (overlay) overlay.classList.add('hidden');
    };

    let dupScanSelectedExpenseKeys = new Set();

    function parseIsoDayNum(dateStr) {
        const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return null;
        return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
    }

    window.renderPurchaseDupScanner = function () {
        const body = document.getElementById('bb-dup-scanner-body');
        const summary = document.getElementById('bb-dup-scanner-summary');
        const btn = document.getElementById('bb-dup-delete-btn');
        if (!body || typeof purchasesData === 'undefined') return;

        const fuzzyDays = document.getElementById('bb-dup-fuzzy-days')
            ? Boolean(document.getElementById('bb-dup-fuzzy-days').checked)
            : true;

        // 1. Purchase duplicates (exact date+amount OR within ±2 days with exact same amount)
        const byAmt = new Map();
        purchasesData.forEach(p => {
            if (!p || !p.orderDate) return;
            const d = normalizeCsvDate(p.orderDate);
            const amtNum = Math.abs(parseFloat(p.purchasePrice) || 0);
            if (amtNum <= 0) return;
            const amtKey = amtNum.toFixed(2);
            if (!byAmt.has(amtKey)) byAmt.set(amtKey, []);
            byAmt.get(amtKey).push({ p, date: d, dayNum: parseIsoDayNum(d), amount: amtNum });
        });

        const dupGroups = [];
        const maxGap = fuzzyDays ? 2 : 0;
        byAmt.forEach(list => {
            if (list.length < 2) return;
            list.sort((a, b) => (a.dayNum || 0) - (b.dayNum || 0));
            let cur = [list[0]];
            for (let i = 1; i < list.length; i++) {
                const prev = cur[cur.length - 1];
                const sameOrNear = (prev.dayNum !== null && list[i].dayNum !== null)
                    ? Math.abs(list[i].dayNum - prev.dayNum) <= maxGap
                    : prev.date === list[i].date;
                if (sameOrNear) {
                    cur.push(list[i]);
                } else {
                    if (cur.length > 1) {
                        dupGroups.push({
                            kind: 'purchase',
                            date: cur[0].date === cur[cur.length - 1].date ? cur[0].date : `${cur[0].date} .. ${cur[cur.length - 1].date}`,
                            sortDate: cur[cur.length - 1].date,
                            amount: cur[0].amount,
                            items: cur.map(x => x.p)
                        });
                    }
                    cur = [list[i]];
                }
            }
            if (cur.length > 1) {
                dupGroups.push({
                    kind: 'purchase',
                    date: cur[0].date === cur[cur.length - 1].date ? cur[0].date : `${cur[0].date} .. ${cur[cur.length - 1].date}`,
                    sortDate: cur[cur.length - 1].date,
                    amount: cur[0].amount,
                    items: cur.map(x => x.p)
                });
            }
        });
        dupGroups.sort((a, b) => b.sortDate.localeCompare(a.sortDate));

        // 2. Monthly & Yearly Expense duplicates (same normalized name + amount)
        const expDupGroups = [];
        if (typeof expenseData !== 'undefined' && expenseData) {
            const expMap = new Map();
            ['needs', 'wants', 'debts', 'yearly'].forEach(cat => {
                (Array.isArray(expenseData[cat]) ? expenseData[cat] : []).forEach(item => {
                    const nm = String(item.name || '').trim().toLowerCase();
                    const amt = Math.abs(parseFloat(item.amount) || 0).toFixed(2);
                    if (!nm) return;
                    const key = `${cat}|${nm}|${amt}`;
                    if (!expMap.has(key)) expMap.set(key, { cat, name: item.name, amount: parseFloat(amt), items: [] });
                    expMap.get(key).items.push({ ...item, _cat: cat });
                });
            });
            expMap.forEach(g => {
                if (g.items.length > 1) expDupGroups.push(g);
            });
        }

        dupScanSelectedIds = new Set();
        dupScanSelectedExpenseKeys = new Set();

        const totalGroups = dupGroups.length + expDupGroups.length;
        if (totalGroups === 0) {
            body.innerHTML = `<div class="text-center py-10 text-sm text-emerald-400">✓ No duplicate purchases or recurring expenses found${fuzzyDays ? ' (checked ±2 days window)' : ''}.</div>`;
            if (summary) summary.textContent = '0 duplicate groups found';
            if (btn) { btn.disabled = true; btn.textContent = 'Delete Selected'; }
            return;
        }

        const richness = (p) => (p.imageUrls?.length || 0) * 10 + (p.orderNumber ? 3 : 0) + (p.category && p.category !== 'other' ? 2 : 0);
        dupGroups.forEach(g => {
            g.items.sort((a, b) => richness(b) - richness(a));
            g.items.slice(1).forEach(p => dupScanSelectedIds.add(p.id));
        });
        expDupGroups.forEach(g => {
            g.items.slice(1).forEach(it => dupScanSelectedExpenseKeys.add(`${it._cat}::${it.id}`));
        });

        const purchaseHtml = dupGroups.map(g => `
            <div class="bg-gray-900/60 border border-amber-500/30 rounded-lg overflow-hidden" data-dup-group="1">
                <div class="flex items-center justify-between px-3 py-2 bg-amber-500/10 border-b border-amber-500/20 text-xs">
                    <span class="font-mono font-bold text-amber-300">Purchase · ${escapeHtml(g.date)} · ${fmt(g.amount)}</span>
                    <span class="text-[10px] uppercase tracking-wider text-amber-300/80">${g.items.length} matching records</span>
                </div>
                <div class="divide-y divide-gray-800">
                    ${g.items.map((p, idx) => {
                        const checked = dupScanSelectedIds.has(p.id);
                        const meta = [
                            p.orderDate || '',
                            p.category ? p.category.toUpperCase() : '',
                            p.orderNumber ? `#${p.orderNumber}` : '',
                            (p.imageUrls && p.imageUrls.length) ? `${p.imageUrls.length} file(s)` : '',
                            (p.tags && p.tags.length) ? p.tags.join(' ') : ''
                        ].filter(Boolean).join(' · ');
                        return `
                            <label class="flex items-center justify-between gap-3 px-3 py-2 hover:bg-gray-900 cursor-pointer text-xs">
                                <div class="flex items-center gap-2.5 min-w-0">
                                    <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleDupScanRow('${escapeHtml(p.id)}', this.checked)" class="accent-rose-500 cursor-pointer shrink-0">
                                    <div class="min-w-0">
                                        <div class="text-gray-200 font-medium truncate">${escapeHtml(p.name || 'Untitled')} ${idx === 0 ? '<span class="text-[9px] text-emerald-400 font-semibold ml-1">(Keep)</span>' : ''}</div>
                                        ${meta ? `<div class="text-[10px] font-mono text-gray-500 truncate">${escapeHtml(meta)}</div>` : ''}
                                    </div>
                                </div>
                                <span class="font-mono text-teal-400 shrink-0">${fmt(p.purchasePrice)}</span>
                            </label>
                        `;
                    }).join('')}
                </div>
            </div>
        `).join('');

        const expenseHtml = expDupGroups.map(g => `
            <div class="bg-gray-900/60 border border-sky-500/30 rounded-lg overflow-hidden" data-dup-group="1">
                <div class="flex items-center justify-between px-3 py-2 bg-sky-500/10 border-b border-sky-500/20 text-xs">
                    <span class="font-mono font-bold text-sky-300">Expense (${escapeHtml(g.cat)}) · ${escapeHtml(g.name)} · ${fmt(g.amount)}</span>
                    <span class="text-[10px] uppercase tracking-wider text-sky-300/80">${g.items.length} duplicates</span>
                </div>
                <div class="divide-y divide-gray-800">
                    ${g.items.map((it, idx) => {
                        const k = `${it._cat}::${it.id}`;
                        const checked = dupScanSelectedExpenseKeys.has(k);
                        return `
                            <label class="flex items-center justify-between gap-3 px-3 py-2 hover:bg-gray-900 cursor-pointer text-xs">
                                <div class="flex items-center gap-2.5 min-w-0">
                                    <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleDupScanExpenseRow('${escapeHtml(k)}', this.checked)" class="accent-rose-500 cursor-pointer shrink-0">
                                    <span class="text-gray-200 font-medium truncate">${escapeHtml(it.name || 'Untitled')} ${idx === 0 ? '<span class="text-[9px] text-emerald-400 font-semibold ml-1">(Keep)</span>' : ''}</span>
                                </div>
                                <span class="font-mono text-orange-400 shrink-0">${fmt(it.amount)}</span>
                            </label>
                        `;
                    }).join('')}
                </div>
            </div>
        `).join('');

        body.innerHTML = purchaseHtml + expenseHtml;
        updateDupScannerFooter(totalGroups);
    };

    function updateDupScannerFooter(groupCount) {
        const summary = document.getElementById('bb-dup-scanner-summary');
        const btn = document.getElementById('bb-dup-delete-btn');
        const count = dupScanSelectedIds.size + dupScanSelectedExpenseKeys.size;
        if (summary) summary.textContent = `${groupCount} duplicate group${groupCount === 1 ? '' : 's'} · ${count} selected to delete`;
        if (btn) {
            btn.disabled = count === 0;
            btn.textContent = `Delete ${count} Duplicate${count === 1 ? '' : 's'}`;
        }
    }

    window.toggleDupScanRow = function (id, checked) {
        if (checked) dupScanSelectedIds.add(id);
        else dupScanSelectedIds.delete(id);
        const groups = document.querySelectorAll('#bb-dup-scanner-body > [data-dup-group]').length;
        updateDupScannerFooter(groups);
    };

    window.toggleDupScanExpenseRow = function (key, checked) {
        if (checked) dupScanSelectedExpenseKeys.add(key);
        else dupScanSelectedExpenseKeys.delete(key);
        const groups = document.querySelectorAll('#bb-dup-scanner-body > [data-dup-group]').length;
        updateDupScannerFooter(groups);
    };

    window.deleteSelectedScannedDuplicates = function () {
        if (dupScanSelectedIds.size === 0 && dupScanSelectedExpenseKeys.size === 0) return;
        const pIds = new Set(dupScanSelectedIds);
        const eKeys = new Set(dupScanSelectedExpenseKeys);
        const removedPurchases = [];
        const removedExpenses = [];

        if (typeof purchasesData !== 'undefined' && pIds.size > 0) {
            for (let i = purchasesData.length - 1; i >= 0; i--) {
                if (pIds.has(purchasesData[i].id)) {
                    removedPurchases.push({ idx: i, item: purchasesData.splice(i, 1)[0] });
                }
            }
        }
        if (typeof expenseData !== 'undefined' && eKeys.size > 0) {
            ['needs', 'wants', 'debts', 'yearly'].forEach(cat => {
                const arr = expenseData[cat];
                if (!Array.isArray(arr)) return;
                for (let i = arr.length - 1; i >= 0; i--) {
                    if (eKeys.has(`${cat}::${arr[i].id}`)) {
                        removedExpenses.push({ cat, idx: i, item: arr.splice(i, 1)[0] });
                    }
                }
            });
        }
        window.closePurchaseDupScanner();
        if (typeof renderPurchases === 'function') renderPurchases();
        if (typeof renderLists === 'function') renderLists();
        if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
        const totalRemoved = removedPurchases.length + removedExpenses.length;
        if (typeof showUndoToast === 'function' && totalRemoved > 0) {
            showUndoToast(`Removed ${totalRemoved} duplicate item(s)`, () => {
                removedPurchases.reverse().forEach(r => purchasesData.splice(Math.min(r.idx, purchasesData.length), 0, r.item));
                removedExpenses.reverse().forEach(r => expenseData[r.cat].splice(Math.min(r.idx, expenseData[r.cat].length), 0, r.item));
                if (typeof renderPurchases === 'function') renderPurchases();
                if (typeof renderLists === 'function') renderLists();
                if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
            });
        }
    };

    // --- 12-MONTH STACKED SPENDING TREND CHART ---
    let purchaseTrendChartInstance = null;

    window.setPurchaseMonthlyView = function (mode) {
        const gridEl = document.getElementById('purchase-monthly-grid');
        const chartWrap = document.getElementById('purchase-trend-chart-wrap');
        const analyticsWrap = document.getElementById('purchase-analytics-wrap');
        const btnGrid = document.getElementById('btn-pur-monthly-grid');
        const btnChart = document.getElementById('btn-pur-monthly-chart');
        const btnAnalytics = document.getElementById('btn-pur-monthly-analytics');
        if (!gridEl || !chartWrap) return;
        const isGrid = mode === 'grid';
        const isChart = mode === 'chart';
        const isAnalytics = mode === 'analytics';
        gridEl.classList.toggle('hidden', !isGrid);
        chartWrap.classList.toggle('hidden', !isChart);
        if (analyticsWrap) analyticsWrap.classList.toggle('hidden', !isAnalytics);
        if (btnGrid) btnGrid.className = `px-2 py-0.5 text-[10px] font-semibold transition ${isGrid ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'}`;
        if (btnChart) btnChart.className = `px-2 py-0.5 text-[10px] font-semibold transition ${isChart ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'}`;
        if (btnAnalytics) btnAnalytics.className = `px-2 py-0.5 text-[10px] font-semibold transition ${isAnalytics ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'}`;
        const yr = document.getElementById('purchase-year-select')?.value || String(new Date().getFullYear());
        const mo = document.getElementById('purchase-cat-month-select')?.value || 'all';
        if (isChart) window.renderPurchaseTrendChart(yr);
        if (isAnalytics) window.renderPurchaseAnalytics(yr, mo);
    };

    function canonicalMerchantLabel(rawName) {
        const s = String(rawName || '').trim();
        if (!s) return { label: 'Untitled', filterKey: '' };
        const lower = s.toLowerCase();
        const known = [
            ['amazon', 'Amazon'],
            ['amzn', 'Amazon'],
            ['paypal', 'PayPal'],
            ['doordash', 'DoorDash'],
            ['uber eats', 'Uber Eats'],
            ['ubereats', 'Uber Eats'],
            ['steam', 'Steam'],
            ['walmart', 'Walmart'],
            ['target', 'Target'],
            ['costco', 'Costco'],
            ['apple.com', 'Apple'],
            ['spotify', 'Spotify'],
            ['netflix', 'Netflix'],
            ['starbucks', 'Starbucks'],
            ['chick-fil-a', 'Chick-fil-A'],
            ['mcdonald', "McDonald's"],
            ['best buy', 'Best Buy'],
            ['home depot', 'Home Depot'],
            ['lowe', "Lowe's"]
        ];
        for (const [needle, pretty] of known) {
            if (lower.includes(needle)) return { label: pretty, filterKey: needle };
        }
        // Strip trailing transaction codes / numbers / asterisks for cleaner grouping
        const cleaned = s
            .replace(/\*[A-Za-z0-9]+/g, '')
            .replace(/#\d+/g, '')
            .replace(/\s+\d{4,}$/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        const words = cleaned.split(' ').slice(0, 3).join(' ');
        const label = words || s;
        return { label, filterKey: label.toLowerCase() };
    }

    window.filterPurchaseByAnalytics = function (query) {
        const inp = document.getElementById('purchase-search');
        if (!inp) return;
        const nextVal = inp.value.trim().toLowerCase() === String(query || '').toLowerCase() ? '' : query;
        inp.value = nextVal;
        if (typeof handlePurchaseSearch === 'function') handlePurchaseSearch(nextVal);
    };

    window.renderPurchaseAnalytics = function (year, month) {
        const wrap = document.getElementById('purchase-analytics-wrap');
        const merchEl = document.getElementById('purchase-top-merchants');
        const tagEl = document.getElementById('purchase-tag-totals');
        const periodEl = document.getElementById('purchase-analytics-period');
        if (!wrap || !merchEl || !tagEl || wrap.classList.contains('hidden')) return;

        const y = String(year || document.getElementById('purchase-year-select')?.value || new Date().getFullYear());
        const m = String(month || document.getElementById('purchase-cat-month-select')?.value || 'all');
        const prefix = m !== 'all' ? `${y}-${m}` : y;
        if (periodEl) {
            const mLabel = m !== 'all' ? `${MONTHS[parseInt(m, 10) - 1] || m} ${y}` : `${y} (Full Year)`;
            periodEl.textContent = mLabel;
        }

        const list = (typeof purchasesData !== 'undefined' ? purchasesData : [])
            .filter(p => p && p.orderDate && String(p.orderDate).startsWith(prefix));

        const grandTotal = list.reduce((s, p) => s + (parseFloat(p.purchasePrice) || 0), 0);

        // 1. Top Merchants
        const merchMap = new Map();
        list.forEach(p => {
            const { label, filterKey } = canonicalMerchantLabel(p.name);
            const mapKey = label.toLowerCase();
            if (!merchMap.has(mapKey)) merchMap.set(mapKey, { label, filterKey, count: 0, total: 0 });
            const entry = merchMap.get(mapKey);
            entry.count++;
            entry.total += parseFloat(p.purchasePrice) || 0;
        });
        const topMerch = [...merchMap.values()].sort((a, b) => b.total - a.total).slice(0, 15);
        if (topMerch.length === 0) {
            merchEl.innerHTML = `<div class="text-[11px] text-gray-500 py-4 text-center">No purchases in this period.</div>`;
        } else {
            const maxM = topMerch[0].total || 1;
            merchEl.innerHTML = topMerch.map(item => {
                const pctBar = Math.max(4, Math.round((item.total / maxM) * 100));
                const pctShare = grandTotal > 0 ? ((item.total / grandTotal) * 100).toFixed(1) : '0.0';
                const jsKey = String(item.filterKey || item.label).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
                return `
                    <button type="button" onclick="filterPurchaseByAnalytics('${jsKey}')" class="w-full text-left group hover:bg-gray-800/70 rounded px-1.5 py-1 transition">
                        <div class="flex items-center justify-between gap-2 text-[11px]">
                            <span class="text-gray-200 group-hover:text-brand-300 font-medium truncate">${escapeHtml(item.label)} <span class="text-[10px] text-gray-500 font-normal">(${item.count})</span></span>
                            <span class="font-mono text-teal-400 shrink-0">${fmt(item.total)} <span class="text-[10px] text-gray-500">${pctShare}%</span></span>
                        </div>
                        <div class="w-full h-1 bg-gray-950 rounded-full overflow-hidden mt-1">
                            <div class="h-full bg-teal-400/80" style="width:${pctBar}%"></div>
                        </div>
                    </button>
                `;
            }).join('');
        }

        // 2. Totals by #Tag
        const tagMap = new Map();
        let untaggedCount = 0;
        let untaggedTotal = 0;
        list.forEach(p => {
            const price = parseFloat(p.purchasePrice) || 0;
            const tags = Array.isArray(p.tags) ? p.tags.filter(Boolean) : [];
            if (tags.length === 0) {
                untaggedCount++;
                untaggedTotal += price;
            } else {
                tags.forEach(t => {
                    const key = String(t).toLowerCase();
                    if (!tagMap.has(key)) tagMap.set(key, { tag: t, count: 0, total: 0 });
                    const entry = tagMap.get(key);
                    entry.count++;
                    entry.total += price;
                });
            }
        });
        const sortedTags = [...tagMap.values()].sort((a, b) => b.total - a.total);
        if (sortedTags.length === 0 && untaggedCount === 0) {
            tagEl.innerHTML = `<div class="text-[11px] text-gray-500 py-4 text-center">No tagged purchases in this period.</div>`;
        } else {
            const maxT = Math.max(sortedTags[0]?.total || 0, untaggedTotal, 1);
            let html = sortedTags.map(item => {
                const pctBar = Math.max(4, Math.round((item.total / maxT) * 100));
                const pctShare = grandTotal > 0 ? ((item.total / grandTotal) * 100).toFixed(1) : '0.0';
                const jsTag = String(item.tag).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
                return `
                    <button type="button" onclick="filterPurchaseByAnalytics('${jsTag}')" class="w-full text-left group hover:bg-gray-800/70 rounded px-1.5 py-1 transition">
                        <div class="flex items-center justify-between gap-2 text-[11px]">
                            <span class="font-mono text-brand-300 group-hover:text-white truncate">${escapeHtml(item.tag)} <span class="text-[10px] text-gray-500 font-sans">(${item.count})</span></span>
                            <span class="font-mono text-gray-200 shrink-0">${fmt(item.total)} <span class="text-[10px] text-gray-500">${pctShare}%</span></span>
                        </div>
                        <div class="w-full h-1 bg-gray-950 rounded-full overflow-hidden mt-1">
                            <div class="h-full bg-brand-400/80" style="width:${pctBar}%"></div>
                        </div>
                    </button>
                `;
            }).join('');
            if (untaggedCount > 0) {
                const pctShare = grandTotal > 0 ? ((untaggedTotal / grandTotal) * 100).toFixed(1) : '0.0';
                html += `
                    <div class="px-1.5 pt-1.5 mt-1 border-t border-gray-800 flex items-center justify-between text-[10px] text-gray-500">
                        <span>Untagged (${untaggedCount})</span>
                        <span class="font-mono">${fmt(untaggedTotal)} (${pctShare}%)</span>
                    </div>
                `;
            }
            tagEl.innerHTML = html;
        }
    };

    window.renderPurchaseTrendChart = function (year) {
        const wrap = document.getElementById('purchase-trend-chart-wrap');
        const canvas = document.getElementById('purchase-trend-canvas');
        const yoyEl = document.getElementById('purchase-yoy-badge');
        if (!wrap || !canvas || wrap.classList.contains('hidden') || typeof Chart === 'undefined') return;
        const y = String(year || new Date().getFullYear());
        const prevY = String(Number(y) - 1);

        const buckets = {
            need: new Array(12).fill(0),
            want: new Array(12).fill(0),
            debt: new Array(12).fill(0),
            other: new Array(12).fill(0)
        };
        let curTotal = 0;
        let prevTotal = 0;
        (typeof purchasesData !== 'undefined' ? purchasesData : []).forEach(p => {
            if (!p || !p.orderDate) return;
            const price = parseFloat(p.purchasePrice) || 0;
            if (p.orderDate.startsWith(y)) {
                const mIdx = parseInt(p.orderDate.slice(5, 7), 10) - 1;
                if (mIdx >= 0 && mIdx <= 11) {
                    const cat = ['need', 'want', 'debt'].includes(p.category) ? p.category : 'other';
                    buckets[cat][mIdx] += price;
                    curTotal += price;
                }
            } else if (p.orderDate.startsWith(prevY)) {
                prevTotal += price;
            }
        });

        if (yoyEl) {
            if (prevTotal > 0) {
                const diff = curTotal - prevTotal;
                const pct = (diff / prevTotal) * 100;
                const cls = diff <= 0 ? 'text-emerald-400' : 'text-rose-400';
                yoyEl.innerHTML = `${y}: <strong class="text-white">${fmt0(curTotal)}</strong> vs ${prevY}: ${fmt0(prevTotal)} <span class="${cls}">(${diff >= 0 ? '+' : ''}${pct.toFixed(1)}%)</span>`;
            } else {
                yoyEl.innerHTML = `${y} Total: <strong class="text-white">${fmt0(curTotal)}</strong>`;
            }
        }

        if (purchaseTrendChartInstance) {
            purchaseTrendChartInstance.destroy();
            purchaseTrendChartInstance = null;
        }
        const ctx = canvas.getContext('2d');
        purchaseTrendChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: MONTHS,
                datasets: [
                    { label: 'Needs', data: buckets.need, backgroundColor: '#6BBF9B', borderRadius: 2 },
                    { label: 'Wants', data: buckets.want, backgroundColor: '#D8B574', borderRadius: 2 },
                    { label: 'Debts', data: buckets.debt, backgroundColor: '#DF7A66', borderRadius: 2 },
                    { label: 'Other', data: buckets.other, backgroundColor: '#82A9CE', borderRadius: 2 }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: {
                    mode: 'index',
                    intersect: false
                },
                onClick: (_evt, elements) => {
                    if (elements && elements.length > 0 && typeof selectPurchaseMonth === 'function') {
                        const mm = String(elements[0].index + 1).padStart(2, '0');
                        selectPurchaseMonth(mm);
                    }
                },
                plugins: {
                    legend: {
                        display: true,
                        position: 'bottom',
                        labels: { color: '#9ca3af', boxWidth: 10, font: { size: 10 } }
                    },
                    tooltip: {
                        mode: 'index',
                        intersect: false,
                        callbacks: {
                            label: (c) => `${c.dataset.label}: ${fmt(c.parsed.y)}`,
                            footer: (items) => {
                                const sum = items.reduce((acc, it) => acc + (Number(it.parsed?.y) || 0), 0);
                                return `Total: ${fmt(sum)}`;
                            }
                        }
                    }
                },
                scales: {
                    x: { stacked: true, ticks: { color: '#9ca3af', font: { size: 10 } }, grid: { display: false } },
                    y: { stacked: true, ticks: { color: '#9ca3af', font: { size: 10 }, callback: (v) => fmt0(v) }, grid: { color: 'rgba(255,255,255,0.06)' } }
                }
            }
        });
    };

    // =========================================================================
    // 19. V0.7.0 UI/UX POLISH: RESIZABLE SPLIT, JUMP TILES, PRIVACY, SHORTCUTS
    // =========================================================================
    function initSplitResizer() {
        const resizer = document.getElementById('bb-split-resizer');
        const grid = document.getElementById('main-grid');
        if (!resizer || !grid) return;

        const saved = parseFloat(localStorage.getItem('bb_split_pct'));
        if (!isNaN(saved) && saved >= 35 && saved <= 72) {
            document.documentElement.style.setProperty('--bb-split-left', `${saved}%`);
        }

        let dragging = false;
        resizer.addEventListener('mousedown', (e) => {
            e.preventDefault();
            dragging = true;
            document.body.classList.add('bb-resizing');
        });
        window.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const rect = grid.getBoundingClientRect();
            if (rect.width <= 0) return;
            const pct = Math.max(35, Math.min(72, ((e.clientX - rect.left) / rect.width) * 100));
            document.documentElement.style.setProperty('--bb-split-left', `${pct.toFixed(1)}%`);
            localStorage.setItem('bb_split_pct', pct.toFixed(1));
        });
        window.addEventListener('mouseup', () => {
            if (!dragging) return;
            dragging = false;
            document.body.classList.remove('bb-resizing');
        });
        resizer.addEventListener('dblclick', () => {
            document.documentElement.style.setProperty('--bb-split-left', '58.3%');
            localStorage.removeItem('bb_split_pct');
            if (typeof showToast === 'function') showToast('Split width reset to default', 'info');
        });
    }

    window.jumpToSnapshotSection = function (sectionKey) {
        const map = {
            expenses: { tab: 'expenses', label: 'Expenses', content: 'content-expenses', icon: 'icon-expenses', card: 'section-expenses' },
            accounts: { tab: 'accounts', label: 'Accounts', content: 'content-accounts', icon: 'icon-accounts', card: 'section-accounts' },
            creditcards: { tab: 'creditcards', label: 'Credit Cards & Loans', content: 'content-creditcards', icon: 'icon-creditcards', card: 'section-creditcards' },
            assets: { tab: 'assets', label: 'Physical Assets', content: 'content-assets', icon: 'icon-assets', card: 'section-assets' }
        };
        const info = map[sectionKey];
        if (!info) return;
        const activeTab = document.documentElement.getAttribute('data-active-tab') || 'all';
        if (activeTab !== 'all' && activeTab !== info.tab && typeof switchTab === 'function') {
            switchTab(info.tab, info.label);
        }
        if (typeof window.openSection === 'function') {
            window.openSection(info.content, info.icon);
        }
        const cardEl = document.getElementById(info.card);
        if (cardEl) {
            setTimeout(() => cardEl.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
        }
    };

    window.toggleAllViewSections = function () {
        const pairs = [
            ['content-income-contrib', 'icon-income-contrib'],
            ['content-expenses', 'icon-expenses'],
            ['content-purchases', 'icon-purchases'],
            ['content-accounts', 'icon-accounts'],
            ['content-creditcards', 'icon-creditcards'],
            ['content-assets', 'icon-assets']
        ];
        const anyCollapsed = pairs.some(([cid]) => {
            const el = document.getElementById(cid);
            return el && el.classList.contains('hidden');
        });
        pairs.forEach(([cid, iid]) => {
            const el = document.getElementById(cid);
            if (!el) return;
            const isHidden = el.classList.contains('hidden');
            if (anyCollapsed && isHidden && typeof toggleSection === 'function') {
                toggleSection(cid, iid);
            } else if (!anyCollapsed && !isHidden && typeof toggleSection === 'function') {
                toggleSection(cid, iid);
            }
        });
        const btn = document.getElementById('bb-expand-all-btn');
        if (btn) btn.textContent = anyCollapsed ? 'Collapse All' : 'Expand All';
    };

    window.togglePrivacyMode = function (forceState) {
        const cur = document.documentElement.getAttribute('data-privacy') === '1';
        const next = typeof forceState === 'boolean' ? forceState : !cur;
        document.documentElement.setAttribute('data-privacy', next ? '1' : '0');
        localStorage.setItem('bb_privacy_mode', next ? '1' : '0');
        const btn = document.getElementById('bb-privacy-btn');
        if (btn) {
            btn.classList.toggle('text-brand-400', next);
            btn.classList.toggle('text-gray-400', !next);
            btn.title = next
                ? 'Privacy Mode ON — Click or press Ctrl+Shift+H to reveal balances'
                : 'Privacy / Discreet Mode — Blur Balances (Ctrl+Shift+H)';
        }
        if (typeof forceState !== 'boolean' && typeof showToast === 'function') {
            showToast(next ? 'Privacy Mode enabled (balances blurred)' : 'Privacy Mode disabled', 'info');
        }
    };

    window.openShortcutsModal = function () {
        let overlay = document.getElementById('bb-shortcuts-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'bb-shortcuts-overlay';
            overlay.className = 'hidden fixed inset-0 z-[280] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
            const rows = [
                ['Ctrl + K', 'Open Command Palette & Global Search'],
                ['Ctrl + F', 'Focus Active Section Search Bar'],
                ['Ctrl + Z', 'Undo Last Delete / Import / Duplicate (20-step stack)'],
                ['Ctrl + \\', 'Toggle Overview Split Pane in View All'],
                ['Ctrl + Shift + H', 'Toggle Privacy / Discreet Mode (Blur Balances)'],
                ['?  or  Ctrl + /', 'Open Keyboard Shortcuts Cheat Sheet'],
                ['← / →', 'Previous / Next Photo in Full-Screen Lightbox'],
                ['Double-Click $', 'Select entire numeric value for instant overwrite'],
                ['Enter', 'Commit & blur inline ledger fields'],
                ['Esc', 'Close active modal, lightbox, or palette']
            ];
            overlay.innerHTML = `
                <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-lg w-full overflow-hidden">
                    <div class="flex items-center justify-between px-5 py-3.5 border-b border-gray-700/80">
                        <div>
                            <div class="text-[10px] uppercase tracking-[0.14em] text-brand-300">Desktop Productivity</div>
                            <h3 class="text-base font-semibold text-white">Keyboard Shortcuts</h3>
                        </div>
                        <button type="button" onclick="closeShortcutsModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
                    </div>
                    <div class="p-4 divide-y divide-gray-800 text-xs">
                        ${rows.map(([k, desc]) => `
                            <div class="flex items-center justify-between gap-4 py-2">
                                <span class="text-gray-300">${desc}</span>
                                <kbd class="px-2 py-0.5 rounded bg-gray-900 border border-gray-700 font-mono text-[10px] text-brand-300 whitespace-nowrap">${k}</kbd>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) window.closeShortcutsModal();
            });
            document.body.appendChild(overlay);
        }
        overlay.classList.remove('hidden');
    };

    window.closeShortcutsModal = function () {
        const overlay = document.getElementById('bb-shortcuts-overlay');
        if (overlay) overlay.classList.add('hidden');
    };

    window.applyZeroValueMuting = function () {
        const ids = [
            'sum-ira', 'sum-savings', 'sum-stipend',
            'quick-ira-contrib', 'quick-savings-contrib',
            'banner-credit', 'banner-yearly'
        ];
        ids.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            const txt = String(el.textContent || '');
            const nums = txt.match(/[\d,.]+/g) || [];
            const allZero = nums.length > 0 && nums.every(n => parseFloat(n.replace(/,/g, '')) === 0);
            el.classList.toggle('bb-zero-muted', allZero);
        });
    };

    // Inline numeric polish: double-click selects all; Enter blurs in Purchases & Assets
    document.addEventListener('dblclick', (e) => {
        if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'number') {
            try { e.target.select(); } catch (_) {}
        }
    });
    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
            e.preventDefault();
            window.togglePrivacyMode();
        } else if (
            ((e.ctrlKey || e.metaKey) && e.key === '/') ||
            (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey)
        ) {
            const tag = document.activeElement && document.activeElement.tagName;
            if (e.key === '?' && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')) return;
            e.preventDefault();
            const ov = document.getElementById('bb-shortcuts-overlay');
            if (ov && !ov.classList.contains('hidden')) window.closeShortcutsModal();
            else window.openShortcutsModal();
        } else if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT') {
            if (e.target.closest('#section-purchases, #section-assets')) {
                e.target.blur();
            }
        }
    });

    // =========================================================================
    // 22. HOURS OF WORK COST LENS (#33)
    // =========================================================================
    let workHoursLensOn = localStorage.getItem('bb_work_hours_lens') === '1';

    window.getNetHourlyRate = function () {
        const p = window.getAppPrefs();
        const isNet = p.workHoursBasis === 'net';
        const annualHours = Math.max(1, (parseFloat(p.workHoursPerWeek) || 40)) * 52;
        const yrElId = isNet ? 'year-net' : 'year-gross';
        const moElId = isNet ? 'sum-net' : 'sum-gross';
        const yrText = document.getElementById(yrElId)?.textContent || '';
        const yrVal = parseFloat(yrText.replace(/[^0-9.\-]/g, ''));
        if (yrVal && yrVal > 0) return yrVal / annualHours;
        const moText = document.getElementById(moElId)?.textContent || '';
        const moVal = parseFloat(moText.replace(/[^0-9.\-]/g, ''));
        if (moVal && moVal > 0) return (moVal * 12) / annualHours;
        return 0;
    };

    window.workHoursBadgeHtml = function (amount) {
        if (!workHoursLensOn) return '';
        const amt = Math.abs(parseFloat(amount) || 0);
        const rate = window.getNetHourlyRate();
        if (!amt || !rate || rate <= 0) return '';
        const p = window.getAppPrefs();
        const basisLabel = p.workHoursBasis === 'net' ? 'net take-home' : 'gross pre-tax';
        const hrs = amt / rate;
        const label = hrs >= 100 ? `${Math.round(hrs)}h` : `${hrs.toFixed(1)}h`;
        return `<span class="bb-work-hrs-badge text-[10px] font-mono text-amber-300/90 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 rounded whitespace-nowrap shrink-0" title="≈ ${hrs.toFixed(2)} hours of ${basisLabel} pay (@ ${fmt(rate)}/hr)">⏱ ${label}</span>`;
    };

    window.toggleWorkHoursLens = function (forceState) {
        workHoursLensOn = typeof forceState === 'boolean' ? forceState : !workHoursLensOn;
        localStorage.setItem('bb_work_hours_lens', workHoursLensOn ? '1' : '0');
        const btn = document.getElementById('bb-work-hours-btn');
        if (btn) {
            btn.classList.toggle('text-amber-300', workHoursLensOn);
            btn.classList.toggle('bg-amber-500/15', workHoursLensOn);
            btn.classList.toggle('text-gray-400', !workHoursLensOn);
        }
        if (typeof renderPurchases === 'function') renderPurchases();
        if (typeof renderLists === 'function') renderLists();
        if (typeof forceState !== 'boolean' && typeof showToast === 'function') {
            const rate = window.getNetHourlyRate();
            const p = window.getAppPrefs();
            const basisShort = p.workHoursBasis === 'net' ? 'net' : 'gross';
            showToast(
                workHoursLensOn
                    ? (rate > 0 ? `Hours of Work lens ON (${fmt(rate)}/hr ${basisShort})` : 'Hours of Work lens ON (enter salary in Income to calculate)')
                    : 'Hours of Work lens OFF',
                'info'
            );
        }
    };

    // =========================================================================
    // 23. SPLIT TRANSACTIONS — PURCHASE TRACKER & PDF/CSV IMPORTER (#15)
    // =========================================================================
    let splitModalCtx = null;

    function ensureSplitModalDom() {
        let overlay = document.getElementById('bb-split-txn-overlay');
        if (overlay) return overlay;
        overlay = document.createElement('div');
        overlay.id = 'bb-split-txn-overlay';
        overlay.className = 'hidden fixed inset-0 z-[280] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-xl w-full flex flex-col overflow-hidden">
                <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-gray-700/80">
                    <div>
                        <div class="text-[10px] uppercase tracking-[0.14em] text-amber-400">Split Receipt</div>
                        <h3 id="bb-split-title" class="text-base font-semibold text-white">Split Transaction</h3>
                    </div>
                    <button type="button" onclick="closeSplitTransactionModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
                </div>
                <div class="p-5 space-y-3">
                    <div class="flex items-center justify-between text-xs bg-gray-900/60 border border-gray-700/70 rounded px-3 py-2">
                        <span class="text-gray-400">Original Total: <strong id="bb-split-orig-total" class="font-mono text-white">$0.00</strong></span>
                        <span id="bb-split-remaining" class="font-mono font-semibold text-emerald-400">$0.00 remaining</span>
                    </div>
                    <div id="bb-split-rows" class="space-y-2 max-h-64 overflow-y-auto"></div>
                    <button type="button" onclick="addSplitModalRow()" class="text-xs text-brand-300 hover:text-white bg-brand-600/20 hover:bg-brand-600/35 border border-brand-500/30 px-2.5 py-1 rounded font-semibold transition">+ Add Split Line</button>
                </div>
                <div class="px-5 py-3 border-t border-gray-700/70 bg-gray-900/40 flex items-center justify-end gap-2">
                    <button type="button" onclick="closeSplitTransactionModal()" class="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-200 font-medium">Cancel</button>
                    <button type="button" id="bb-split-save-btn" onclick="commitSplitTransaction()" class="px-3.5 py-1.5 rounded bg-teal-600 hover:bg-teal-500 text-xs text-white font-semibold transition">Apply Split</button>
                </div>
            </div>
        `;
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) window.closeSplitTransactionModal();
        });
        document.body.appendChild(overlay);
        return overlay;
    }

    function renderSplitModalRows() {
        const container = document.getElementById('bb-split-rows');
        if (!container || !splitModalCtx) return;
        container.innerHTML = splitModalCtx.parts.map((part, i) => `
            <div class="grid grid-cols-[1fr_92px_96px_auto] gap-2 items-center">
                <input type="text" value="${escapeHtml(part.name)}" oninput="updateSplitModalPart(${i}, 'name', this.value)" class="bg-gray-900 border border-gray-700 rounded px-2 py-1 text-xs text-white outline-none focus:border-brand-500" placeholder="Split label">
                <select onchange="updateSplitModalPart(${i}, 'category', this.value)" class="bg-gray-900 border border-gray-700 rounded px-1.5 py-1 text-xs text-gray-200 outline-none focus:border-brand-500">
                    <option value="need" ${part.category === 'need' ? 'selected' : ''}>Need</option>
                    <option value="want" ${part.category === 'want' ? 'selected' : ''}>Want</option>
                    <option value="debt" ${part.category === 'debt' ? 'selected' : ''}>Debt</option>
                    <option value="other" ${part.category === 'other' ? 'selected' : ''}>Other</option>
                </select>
                <div class="relative">
                    <span class="absolute left-2 top-1 text-gray-500 text-xs">$</span>
                    <input type="number" step="0.01" value="${part.amount}" oninput="updateSplitModalPart(${i}, 'amount', this.value)" class="w-full bg-gray-900 border border-gray-700 rounded py-1 pl-5 pr-1.5 text-xs text-right font-mono text-teal-400 outline-none focus:border-brand-500">
                </div>
                <button type="button" onclick="removeSplitModalRow(${i})" ${splitModalCtx.parts.length <= 2 ? 'disabled' : ''} class="px-1.5 py-1 text-gray-500 hover:text-rose-400 disabled:opacity-30 text-xs">✕</button>
            </div>
        `).join('');
        updateSplitModalRemaining();
    }

    function updateSplitModalRemaining() {
        if (!splitModalCtx) return;
        const allocated = splitModalCtx.parts.reduce((s, p) => s + (Math.abs(parseFloat(p.amount) || 0)), 0);
        const rem = Number((splitModalCtx.total - allocated).toFixed(2));
        const remEl = document.getElementById('bb-split-remaining');
        const btn = document.getElementById('bb-split-save-btn');
        if (remEl) {
            if (Math.abs(rem) < 0.01) {
                remEl.textContent = '✓ Balanced ($0.00 left)';
                remEl.className = 'font-mono font-semibold text-emerald-400';
            } else if (rem > 0) {
                remEl.textContent = `${fmt(rem)} unallocated`;
                remEl.className = 'font-mono font-semibold text-amber-300';
            } else {
                remEl.textContent = `${fmt(Math.abs(rem))} over total`;
                remEl.className = 'font-mono font-semibold text-rose-400';
            }
        }
        if (btn) btn.disabled = Math.abs(rem) >= 0.01;
    }

    window.updateSplitModalPart = function (idx, field, val) {
        if (!splitModalCtx || !splitModalCtx.parts[idx]) return;
        if (field === 'amount') splitModalCtx.parts[idx].amount = parseFloat(val) || 0;
        else splitModalCtx.parts[idx][field] = val;
        updateSplitModalRemaining();
    };

    window.addSplitModalRow = function () {
        if (!splitModalCtx) return;
        const allocated = splitModalCtx.parts.reduce((s, p) => s + (Math.abs(parseFloat(p.amount) || 0)), 0);
        const rem = Math.max(0, Number((splitModalCtx.total - allocated).toFixed(2)));
        splitModalCtx.parts.push({ name: `${splitModalCtx.baseName} (Part ${splitModalCtx.parts.length + 1})`, category: 'want', amount: rem });
        renderSplitModalRows();
    };

    window.removeSplitModalRow = function (idx) {
        if (!splitModalCtx || splitModalCtx.parts.length <= 2) return;
        splitModalCtx.parts.splice(idx, 1);
        renderSplitModalRows();
    };

    window.closeSplitTransactionModal = function () {
        const ov = document.getElementById('bb-split-txn-overlay');
        if (ov) ov.classList.add('hidden');
        splitModalCtx = null;
    };

    function openSplitModalCommon(ctx) {
        const ov = ensureSplitModalDom();
        const half = Number((ctx.total / 2).toFixed(2));
        const otherHalf = Number((ctx.total - half).toFixed(2));
        splitModalCtx = {
            ...ctx,
            parts: [
                { name: `${ctx.baseName} (Need)`, category: 'need', amount: half },
                { name: `${ctx.baseName} (Want)`, category: 'want', amount: otherHalf }
            ]
        };
        document.getElementById('bb-split-title').textContent = `Split "${ctx.baseName}"`;
        document.getElementById('bb-split-orig-total').textContent = fmt(ctx.total);
        renderSplitModalRows();
        ov.classList.remove('hidden');
    }

    window.openSplitPurchaseModal = function (id) {
        if (typeof purchasesData === 'undefined') return;
        const p = purchasesData.find(x => x.id === id);
        if (!p) return;
        const total = Math.abs(parseFloat(p.purchasePrice) || 0);
        if (total <= 0) {
            if (typeof showToast === 'function') showToast('Enter a non-zero price before splitting.', 'info');
            return;
        }
        openSplitModalCommon({ mode: 'purchase', id: p.id, baseName: p.name || 'Purchase', total });
    };

    window.openSplitImportRowModal = function (idx) {
        const mapped = getMappedCsvRows();
        const row = mapped.find(m => m.idx === idx);
        if (!row) return;
        const total = Math.abs(Number(row.amount) || 0);
        if (total <= 0) return;
        openSplitModalCommon({ mode: 'import', idx, baseName: row.name, total, origSign: row.amount < 0 ? -1 : 1, date: row.date });
    };

    window.commitSplitTransaction = function () {
        if (!splitModalCtx) return;
        const validParts = splitModalCtx.parts.filter(p => (Math.abs(parseFloat(p.amount) || 0)) > 0);
        if (validParts.length < 2) return;

        if (splitModalCtx.mode === 'purchase' && typeof purchasesData !== 'undefined') {
            const pIdx = purchasesData.findIndex(x => x.id === splitModalCtx.id);
            if (pIdx === -1) return;
            const orig = purchasesData[pIdx];
            const baseTags = Array.isArray(orig.tags) ? [...orig.tags] : [];
            if (!baseTags.includes('#split')) baseTags.push('#split');
            const replacements = validParts.map((part, i) => ({
                ...orig,
                id: `pur_${Date.now()}_${i}`,
                name: part.name.trim() || orig.name,
                category: part.category || 'other',
                purchasePrice: Number(Math.abs(parseFloat(part.amount) || 0).toFixed(2)),
                imageUrls: i === 0 ? [...(orig.imageUrls || [])] : [],
                tags: [...baseTags]
            }));
            purchasesData.splice(pIdx, 1, ...replacements);
            window.closeSplitTransactionModal();
            if (typeof renderPurchases === 'function') renderPurchases();
            if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
            if (typeof showUndoToast === 'function') {
                showUndoToast(`Split into ${replacements.length} purchases`, () => {
                    const firstIdx = purchasesData.findIndex(x => x.id === replacements[0].id);
                    if (firstIdx >= 0) purchasesData.splice(firstIdx, replacements.length, orig);
                    if (typeof renderPurchases === 'function') renderPurchases();
                    if (typeof calculateAndUpdateUI === 'function') calculateAndUpdateUI();
                });
            }
        } else if (splitModalCtx.mode === 'import') {
            const invert = !!document.getElementById('bb-csv-invert')?.checked;
            const rawSign = invert ? -splitModalCtx.origSign : splitModalCtx.origSign;
            const idx = splitModalCtx.idx;
            if (csvImportState.mode === 'pdf') {
                const orig = csvImportState.pdfRows[idx];
                if (!orig) return;
                const newRows = validParts.map(part => ({
                    ...orig,
                    description: part.name.trim() || orig.description,
                    amount: Number((Math.abs(parseFloat(part.amount) || 0) * rawSign).toFixed(2))
                }));
                csvImportState.pdfRows.splice(idx, 1, ...newRows);
                csvImportState.selected = new Set(csvImportState.pdfRows.map((_, i) => i));
                validParts.forEach((part, offset) => {
                    csvImportState.rowCategories[idx + offset] = part.category || 'other';
                    csvImportState.rowAutoMeta[idx + offset] = { manual: true, source: 'Split' };
                });
            } else {
                const orig = csvImportState.rows[idx];
                if (!orig) return;
                const mIdx = Number(document.getElementById('bb-csv-col-desc')?.value || 0);
                const aIdx = Number(document.getElementById('bb-csv-col-amt')?.value || 0);
                const newRows = validParts.map(part => {
                    const copy = [...orig];
                    copy[mIdx] = part.name.trim() || orig[mIdx];
                    copy[aIdx] = String(Number((Math.abs(parseFloat(part.amount) || 0) * rawSign).toFixed(2)));
                    return copy;
                });
                csvImportState.rows.splice(idx, 1, ...newRows);
                csvImportState.selected = new Set(csvImportState.rows.map((_, i) => i));
                validParts.forEach((part, offset) => {
                    csvImportState.rowCategories[idx + offset] = part.category || 'other';
                    csvImportState.rowAutoMeta[idx + offset] = { manual: true, source: 'Split' };
                });
            }
            window.closeSplitTransactionModal();
            window.renderCsvPreview();
            if (typeof showToast === 'function') showToast(`Split row into ${validParts.length} lines`, 'success');
        }
    };

    // =========================================================================
    // 24. PASSWORD-PROTECTED AES-256 ENCRYPTED BACKUP MODAL (#19)
    // =========================================================================
    let encBackupMode = 'export';

    window.openEncryptedBackupModal = function (mode) {
        encBackupMode = mode === 'restore' ? 'restore' : 'export';
        let overlay = document.getElementById('bb-enc-backup-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'bb-enc-backup-overlay';
            overlay.className = 'hidden fixed inset-0 z-[285] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
            overlay.innerHTML = `
                <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-md w-full overflow-hidden">
                    <div class="flex items-center justify-between px-5 py-3.5 border-b border-gray-700/80">
                        <div>
                            <div class="text-[10px] uppercase tracking-[0.14em] text-amber-400">AES-256-GCM + Argon2id</div>
                            <h3 id="bb-enc-title" class="text-base font-semibold text-white">Encrypted Backup</h3>
                        </div>
                        <button type="button" onclick="closeEncryptedBackupModal()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
                    </div>
                    <div class="p-5 space-y-3 text-xs">
                        <p id="bb-enc-desc" class="text-gray-400 leading-relaxed"></p>
                        <div>
                            <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Backup Passphrase (min 6 chars)</label>
                            <input type="password" id="bb-enc-pass" class="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-xs text-white outline-none focus:border-amber-500" placeholder="Enter passphrase...">
                        </div>
                        <div id="bb-enc-confirm-wrap">
                            <label class="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block mb-1">Confirm Passphrase</label>
                            <input type="password" id="bb-enc-pass-confirm" class="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-xs text-white outline-none focus:border-amber-500" placeholder="Re-enter passphrase...">
                        </div>
                        <div id="bb-enc-error" class="hidden text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded px-2.5 py-1.5"></div>
                    </div>
                    <div class="px-5 py-3 border-t border-gray-700/70 bg-gray-900/40 flex items-center justify-end gap-2">
                        <button type="button" onclick="closeEncryptedBackupModal()" class="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-200 font-medium">Cancel</button>
                        <button type="button" id="bb-enc-submit-btn" onclick="submitEncryptedBackupModal()" class="px-3.5 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-xs text-white font-semibold transition">Continue</button>
                    </div>
                </div>
            `;
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) window.closeEncryptedBackupModal();
            });
            document.body.appendChild(overlay);
        }
        const isExport = encBackupMode === 'export';
        document.getElementById('bb-enc-title').textContent = isExport ? 'Export Encrypted Backup (.bbenc)' : 'Restore Encrypted Backup (.bbenc)';
        document.getElementById('bb-enc-desc').textContent = isExport
            ? 'Encrypts your entire profile (JSON + photos + PDFs) with AES-256-GCM. Store safely on a USB drive or cloud folder — without this passphrase it cannot be opened.'
            : 'Enter the passphrase used when creating your .bbenc backup, then choose the file to decrypt and restore into the active profile.';
        document.getElementById('bb-enc-confirm-wrap').classList.toggle('hidden', !isExport);
        document.getElementById('bb-enc-submit-btn').textContent = isExport ? 'Choose Save Location...' : 'Choose .bbenc File...';
        document.getElementById('bb-enc-pass').value = '';
        document.getElementById('bb-enc-pass-confirm').value = '';
        const errEl = document.getElementById('bb-enc-error');
        errEl.classList.add('hidden');
        errEl.textContent = '';
        overlay.classList.remove('hidden');
        setTimeout(() => document.getElementById('bb-enc-pass')?.focus(), 30);
    };

    window.closeEncryptedBackupModal = function () {
        const ov = document.getElementById('bb-enc-backup-overlay');
        if (ov) ov.classList.add('hidden');
    };

    window.submitEncryptedBackupModal = async function () {
        const pass = document.getElementById('bb-enc-pass')?.value || '';
        const confirmPass = document.getElementById('bb-enc-pass-confirm')?.value || '';
        const errEl = document.getElementById('bb-enc-error');
        const showErr = (msg) => { errEl.textContent = msg; errEl.classList.remove('hidden'); };

        if (pass.length < 6) return showErr('Passphrase must be at least 6 characters long.');
        if (encBackupMode === 'export' && pass !== confirmPass) return showErr('Passphrases do not match.');

        errEl.classList.add('hidden');
        try {
            if (encBackupMode === 'export') {
                const res = await window.__TAURI__.core.invoke('export_encrypted_backup', { passphrase: pass });
                if (res && res.status === 'cancelled') return;
                window.closeEncryptedBackupModal();
                window.refreshBackupHealth(false);
                if (typeof showToast === 'function') showToast('Encrypted .bbenc backup saved!', 'success');
            } else {
                const res = await window.__TAURI__.core.invoke('restore_encrypted_backup', { passphrase: pass });
                if (res && res.status === 'cancelled') return;
                window.closeEncryptedBackupModal();
                if (typeof showToast === 'function') showToast('Encrypted backup restored! Reloading...', 'success');
                if (typeof forceReload === 'function') forceReload();
            }
        } catch (err) {
            showErr(String(err));
        }
    };

    // =========================================================================
    // 25. CUSTOMIZABLE OVERVIEW DASHBOARD LAYOUT (#37)
    // =========================================================================
    const DEFAULT_OVERVIEW_LAYOUT = [
        { id: 'hero', label: 'Net Worth Hero & Cash-Flow Bar', visible: true },
        { id: 'ledger', label: 'Cash Flow Statement & Balance Sheet', visible: true },
        { id: 'retirement', label: 'Retirement Projections', visible: true }
    ];

    function getOverviewLayout() {
        const p = window.getAppPrefs();
        if (Array.isArray(p.overviewLayout) && p.overviewLayout.length > 0) {
            const byId = new Map(p.overviewLayout.map(x => [x.id, x]));
            const merged = p.overviewLayout
                .filter(x => DEFAULT_OVERVIEW_LAYOUT.some(d => d.id === x.id))
                .map(x => {
                    const def = DEFAULT_OVERVIEW_LAYOUT.find(d => d.id === x.id);
                    return { id: x.id, label: def.label, visible: x.visible !== false };
                });
            DEFAULT_OVERVIEW_LAYOUT.forEach(d => {
                if (!byId.has(d.id)) merged.push({ ...d });
            });
            return merged;
        }
        return DEFAULT_OVERVIEW_LAYOUT.map(d => ({ ...d }));
    }

    async function saveOverviewLayout(layout) {
        const p = window.getAppPrefs();
        p.overviewLayout = layout;
        localStorage.setItem('bb_app_prefs_v1', JSON.stringify(p));
        try {
            if (window.__TAURI__ && window.__TAURI__.core) {
                await window.__TAURI__.core.invoke('save_app_settings', { settings: p });
            }
        } catch (_) {}
        window.applyOverviewLayout();
    }

    window.applyOverviewLayout = function () {
        const layout = getOverviewLayout();
        layout.forEach((item, idx) => {
            const el = document.querySelector(`#overview-content-wrapper > [data-ov-widget="${item.id}"]`);
            if (!el) return;
            el.style.order = String(idx + 1);
            el.classList.toggle('hidden', !item.visible);
        });
    };

    window.openOverviewCustomizer = function () {
        let overlay = document.getElementById('bb-ov-customizer-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'bb-ov-customizer-overlay';
            overlay.className = 'hidden fixed inset-0 z-[280] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
            overlay.innerHTML = `
                <div class="bg-gray-800 border border-gray-700 rounded-lg shadow-2xl max-w-md w-full overflow-hidden">
                    <div class="flex items-center justify-between px-5 py-3.5 border-b border-gray-700/80">
                        <div>
                            <div class="text-[10px] uppercase tracking-[0.14em] text-brand-400">Overview Dashboard</div>
                            <h3 class="text-base font-semibold text-white">Customize Widgets &amp; Order</h3>
                        </div>
                        <button type="button" onclick="closeOverviewCustomizer()" class="text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-700/60 text-sm">✕</button>
                    </div>
                    <div id="bb-ov-customizer-list" class="p-5 space-y-2 text-xs"></div>
                    <div class="px-5 py-3 border-t border-gray-700/70 bg-gray-900/40 flex items-center justify-between">
                        <button type="button" onclick="resetOverviewLayout()" class="text-xs text-gray-400 hover:text-white transition">Reset Default</button>
                        <button type="button" onclick="closeOverviewCustomizer()" class="px-3.5 py-1.5 rounded bg-brand-600 hover:bg-brand-500 text-xs text-white font-semibold transition">Done</button>
                    </div>
                </div>
            `;
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) window.closeOverviewCustomizer();
            });
            document.body.appendChild(overlay);
        }
        renderOverviewCustomizerList();
        overlay.classList.remove('hidden');
    };

    window.closeOverviewCustomizer = function () {
        const ov = document.getElementById('bb-ov-customizer-overlay');
        if (ov) ov.classList.add('hidden');
    };

    function renderOverviewCustomizerList() {
        const listEl = document.getElementById('bb-ov-customizer-list');
        if (!listEl) return;
        const layout = getOverviewLayout();
        listEl.innerHTML = layout.map((item, i) => `
            <div class="flex items-center justify-between gap-2 bg-gray-900/70 border border-gray-700/70 rounded px-3 py-2">
                <label class="flex items-center gap-2.5 cursor-pointer flex-1 min-w-0">
                    <input type="checkbox" ${item.visible ? 'checked' : ''} onchange="toggleOverviewWidget('${item.id}', this.checked)" class="accent-amber-500 cursor-pointer">
                    <span class="text-gray-200 font-medium truncate">${escapeHtml(item.label)}</span>
                </label>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" onclick="moveOverviewWidget('${item.id}', -1)" ${i === 0 ? 'disabled' : ''} class="px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-30 text-gray-300 border border-gray-700">↑</button>
                    <button type="button" onclick="moveOverviewWidget('${item.id}', 1)" ${i === layout.length - 1 ? 'disabled' : ''} class="px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-30 text-gray-300 border border-gray-700">↓</button>
                </div>
            </div>
        `).join('');
    }

    window.toggleOverviewWidget = async function (id, visible) {
        const layout = getOverviewLayout().map(x => x.id === id ? { ...x, visible } : x);
        await saveOverviewLayout(layout);
        renderOverviewCustomizerList();
    };

    window.moveOverviewWidget = async function (id, dir) {
        const layout = getOverviewLayout();
        const idx = layout.findIndex(x => x.id === id);
        const target = idx + dir;
        if (idx < 0 || target < 0 || target >= layout.length) return;
        [layout[idx], layout[target]] = [layout[target], layout[idx]];
        await saveOverviewLayout(layout);
        renderOverviewCustomizerList();
    };

    window.resetOverviewLayout = async function () {
        await saveOverviewLayout(DEFAULT_OVERVIEW_LAYOUT.map(d => ({ ...d })));
        renderOverviewCustomizerList();
        if (typeof showToast === 'function') showToast('Overview layout reset to default', 'info');
    };

    // =========================================================================
    // 26. BACKUP HEALTH & INTEGRITY MONITOR (#40)
    // =========================================================================
    function fmtRelativeIso(isoStr) {
        if (!isoStr) return 'Never';
        const ts = Date.parse(isoStr);
        if (isNaN(ts)) return isoStr;
        const hrs = (Date.now() - ts) / 3600000;
        if (hrs < 1) return 'Just now';
        if (hrs < 24) return `${Math.round(hrs)}h ago`;
        const days = Math.floor(hrs / 24);
        return `${days}d ago`;
    }

    window.refreshBackupHealth = async function (showDoneToast = false) {
        const pill = document.getElementById('bb-health-pill');
        const body = document.getElementById('bb-backup-health-body');
        if (!body) return;
        try {
            if (!window.__TAURI__ || !window.__TAURI__.core) return;
            const h = await window.__TAURI__.core.invoke('get_backup_health');
            if (pill) {
                if (h.overallStatus === 'healthy') {
                    pill.textContent = 'Healthy';
                    pill.className = 'text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35';
                } else if (h.overallStatus === 'warning') {
                    pill.textContent = 'Warning';
                    pill.className = 'text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35';
                } else {
                    pill.textContent = 'Needs Attention';
                    pill.className = 'text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/35';
                }
            }
            const snapText = h.latestSnapshotName
                ? `${h.latestSnapshotAgeHours < 1 ? 'Just now' : h.latestSnapshotAgeHours < 24 ? `${Math.round(h.latestSnapshotAgeHours)}h ago` : `${Math.floor(h.latestSnapshotAgeHours / 24)}d ago`} (${h.snapshotCount} saved, ${h.latestSnapshotValid ? 'JSON OK' : 'Invalid'})`
                : 'None yet';
            const driveText = h.driveConnected ? fmtRelativeIso(h.lastDriveSyncAt) : 'Not connected';
            const attachText = h.missingAttachmentCount > 0
                ? `<span class="text-rose-400 font-semibold">⚠ ${h.missingAttachmentCount} missing of ${h.totalAttachmentRefs}</span>`
                : `<span class="text-emerald-400">${h.totalAttachmentRefs} verified</span>`;
            const issuesHtml = Array.isArray(h.issues) && h.issues.length > 0
                ? `<div class="pt-1.5 mt-1.5 border-t border-gray-700/60 space-y-1">${h.issues.map(msg => `<div class="text-[11px] text-amber-300">• ${escapeHtml(msg)}</div>`).join('')}</div>`
                : '';

            body.innerHTML = `
                <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                    <span class="text-gray-400">Active Profile JSON</span><span class="font-mono text-right ${h.configValid ? 'text-emerald-400' : 'text-rose-400'}">${h.configValid ? '✓ Valid' : '✗ Error'}</span>
                    <span class="text-gray-400">Latest Local Snapshot</span><span class="font-mono text-right text-gray-200">${escapeHtml(snapText)}</span>
                    <span class="text-gray-400">Google Drive Sync</span><span class="font-mono text-right text-gray-200">${escapeHtml(driveText)}</span>
                    <span class="text-gray-400">Last ZIP Export</span><span class="font-mono text-right text-gray-200">${escapeHtml(fmtRelativeIso(h.lastZipExportAt))}</span>
                    <span class="text-gray-400">Last Encrypted (.bbenc)</span><span class="font-mono text-right text-gray-200">${escapeHtml(fmtRelativeIso(h.lastEncryptedExportAt))}</span>
                    <span class="text-gray-400">Photos &amp; PDFs</span><span class="font-mono text-right">${attachText}</span>
                </div>
                ${issuesHtml}
            `;
            if (showDoneToast && typeof showToast === 'function') {
                showToast(h.overallStatus === 'healthy' ? 'Backup integrity check passed!' : 'Integrity check complete — review warnings in Backup Health', h.overallStatus === 'healthy' ? 'success' : 'info');
            }
        } catch (err) {
            body.innerHTML = `<span class="text-rose-400 text-[11px]">Health check failed: ${escapeHtml(String(err))}</span>`;
        }
    };

    // Restore overview pane toggle & initial snapshot list
    setTimeout(() => {
        initSplitResizer();
        if (localStorage.getItem('bb_privacy_mode') === '1') {
            window.togglePrivacyMode(true);
        }
        if (localStorage.getItem('bb_work_hours_lens') === '1') {
            window.toggleWorkHoursLens(true);
        }
        window.applyOverviewLayout();
        window.applyZeroValueMuting();
        window.loadAppPreferences();
        if (localStorage.getItem('bb_overview_hidden') === '1') {
            window.toggleOverviewPane(true);
        }
        window.loadLocalSnapshots();
        window.refreshBackupHealth(false);
        window.loadStorageDiagnostics();
        window.loadSettingsPdfTemplates();
        window.syncSandboxDefaults();
        window.renderDebtPayoffPlanner();
        window.renderSavingsGoals();
        window.renderUpcomingRenewals();
        window.renderBudgetVsActual();
        wireRowPhotoDrop('purchases-list', 'data-pur-id', 'uploadPurchaseImages');
        wireRowPhotoDrop('physical-assets-list', 'data-asset-id', 'uploadAssetImages');
        wrapAutoFocus('addItem', (cat) => `#${cat}-list`);
        wrapAutoFocus('addPurchase', '#purchases-list');
    }, 1200);
})();
