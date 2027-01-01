let currentNwRange = 'ALL';

function setNetWorthRange(range) {
    currentNwRange = range || 'ALL';
    document.querySelectorAll('.nw-range-btn').forEach(btn => {
        const active = btn.dataset.nwRange === currentNwRange;
        btn.className = active
            ? 'nw-range-btn text-[10px] px-1.5 py-0.5 rounded font-mono bg-brand-600 text-white transition'
            : 'nw-range-btn text-[10px] px-1.5 py-0.5 rounded font-mono text-gray-400 hover:text-white transition';
    });
    if (currentChartType === 'line') updateNetWorthChart();
}

function setChartType(type) {
    currentChartType = type;
    const lineBtn = document.getElementById('btn-chart-line');
    const doughnutBtn = document.getElementById('btn-chart-doughnut');
    const spendingBtn = document.getElementById('btn-chart-spending');
    const flowBtn = document.getElementById('btn-chart-flow');
    const rangeBar = document.getElementById('nw-history-range-bar');
    const onCls = "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white";
    const offCls = "text-[10px] px-2 py-0.5 rounded font-medium transition text-gray-400 hover:text-white";

    if (lineBtn) lineBtn.className = type === 'line' ? onCls : offCls;
    if (doughnutBtn) doughnutBtn.className = type === 'doughnut' ? onCls : offCls;
    if (spendingBtn) spendingBtn.className = type === 'spending' ? onCls : offCls;
    if (flowBtn) flowBtn.className = type === 'flow' ? onCls : offCls;
    if (rangeBar) rangeBar.classList.toggle('hidden', type !== 'line');
    updateNetWorthChart();
}

function updateNetWorthChart() {
    const canvas = document.getElementById('netWorthCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const isDark = document.documentElement.classList.contains('dark');
    const gridColor = isDark ? 'rgba(235, 226, 208, 0.07)' : 'rgba(24, 22, 18, 0.08)';
    const tickColor = isDark ? '#9E9689' : '#70685C';
    const tooltipBg = isDark ? '#191815' : '#FDFCF9';
    const tooltipBorder = isDark ? 'rgba(235, 226, 208, 0.16)' : 'rgba(24, 22, 18, 0.15)';
    const tooltipText = isDark ? '#F6F2EA' : '#161512';

    if (netWorthChartInstance) {
        netWorthChartInstance.destroy();
    }

    const rangeBarEl = document.getElementById('nw-history-range-bar');
    if (rangeBarEl) rangeBarEl.classList.toggle('hidden', currentChartType !== 'line');

    if (currentChartType === 'flow') {
        const parseMoneyEl = (id) => {
            const raw = document.getElementById(id)?.textContent || '0';
            const n = parseFloat(raw.replace(/[^0-9.\-]/g, ''));
            return isNaN(n) ? 0 : Math.abs(n);
        };
        const gross = parseMoneyEl('sum-gross') + parseMoneyEl('sum-stipend');
        const taxes = parseMoneyEl('sum-taxes');
        const deductions = parseMoneyEl('sum-monthly-deductions');
        const k401 = parseMoneyEl('sum-401k');
        const net = Math.max(0, gross - taxes - deductions - k401);
        const ira = parseMoneyEl('sum-ira');
        const savings = parseMoneyEl('sum-savings');
        const expenses = parseMoneyEl('sum-expenses');
        const surplusRaw = parseFloat((document.getElementById('sum-remaining')?.textContent || '0').replace(/[^0-9.\-]/g, '')) || 0;

        let cursor = gross;
        const rows = [];
        rows.push({ label: 'Gross + Stipend', range: [0, gross], amount: gross, color: '#E8CE9A', kind: 'in' });
        if (taxes > 0) { rows.push({ label: 'Taxes', range: [Math.max(0, cursor - taxes), cursor], amount: -taxes, color: '#DF7A66', kind: 'out' }); cursor = Math.max(0, cursor - taxes); }
        if (deductions > 0) { rows.push({ label: 'Deductions', range: [Math.max(0, cursor - deductions), cursor], amount: -deductions, color: '#D8B574', kind: 'out' }); cursor = Math.max(0, cursor - deductions); }
        if (k401 > 0) { rows.push({ label: '401(k)', range: [Math.max(0, cursor - k401), cursor], amount: -k401, color: '#82A9CE', kind: 'out' }); cursor = Math.max(0, cursor - k401); }
        rows.push({ label: 'Net Take-Home', range: [0, net], amount: net, color: '#9CA3AF', kind: 'sub' });
        cursor = net;
        if (ira > 0) { rows.push({ label: 'IRA', range: [Math.max(0, cursor - ira), cursor], amount: -ira, color: '#818CF8', kind: 'out' }); cursor = Math.max(0, cursor - ira); }
        if (savings > 0) { rows.push({ label: 'Savings', range: [Math.max(0, cursor - savings), cursor], amount: -savings, color: '#5EEAD4', kind: 'out' }); cursor = Math.max(0, cursor - savings); }
        if (expenses > 0) { rows.push({ label: 'Expenses', range: [Math.max(0, cursor - expenses), cursor], amount: -expenses, color: '#F59E0B', kind: 'out' }); cursor = Math.max(0, cursor - expenses); }
        rows.push({
            label: surplusRaw >= 0 ? 'Monthly Surplus' : 'Monthly Deficit',
            range: surplusRaw >= 0 ? [0, surplusRaw] : [surplusRaw, 0],
            amount: surplusRaw,
            color: surplusRaw >= 0 ? '#6BBF9B' : '#EF4444',
            kind: 'end'
        });

        netWorthChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: rows.map(r => r.label),
                datasets: [{
                    label: 'Monthly Cash Flow',
                    data: rows.map(r => r.range),
                    backgroundColor: rows.map(r => r.color),
                    borderRadius: 4,
                    borderSkipped: false,
                    barPercentage: 0.72
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', axis: 'y', intersect: false },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        mode: 'index',
                        intersect: false,
                        backgroundColor: tooltipBg,
                        titleColor: tooltipText,
                        bodyColor: tooltipText,
                        borderColor: tooltipBorder,
                        borderWidth: 1,
                        callbacks: {
                            label: (c) => {
                                const row = rows[c.dataIndex];
                                if (!row) return '';
                                const sign = row.amount < 0 ? '-' : '';
                                const pct = gross > 0 ? ` (${((Math.abs(row.amount) / gross) * 100).toFixed(1)}% of gross)` : '';
                                return ` ${sign}$${Math.abs(row.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${pct}`;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        grid: { color: gridColor },
                        ticks: { color: tickColor, font: { family: 'JetBrains Mono, monospace', size: 10 }, callback: (v) => '$' + Number(v).toLocaleString() }
                    },
                    y: {
                        grid: { display: false },
                        ticks: { color: tickColor, font: { size: 10 } }
                    }
                }
            }
        });
        return;
    }

    if (currentChartType === 'spending') {
        const sumCat = (arr) => (arr || []).reduce((s, i) => s + (parseFloat(i.amount) || 0), 0);
        const needs = sumCat(expenseData?.needs);
        const wants = sumCat(expenseData?.wants);
        const debts = sumCat(expenseData?.debts);
        const yearlyMo = sumCat(expenseData?.yearly) / 12;
        const nowYm = new Date().toISOString().slice(0, 7);
        const thisMonthPur = (purchasesData || [])
            .filter(p => String(p.orderDate || '').startsWith(nowYm))
            .reduce((s, p) => s + (parseFloat(p.purchasePrice) || 0), 0);

        netWorthChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: ['Needs', 'Wants', 'Debts', 'Yearly/12', 'Purchases (Mo)'],
                datasets: [{
                    label: 'Monthly Spending',
                    data: [needs, wants, debts, yearlyMo, thisMonthPur],
                    backgroundColor: ['#6BBF9B', '#D8B574', '#DF7A66', '#82A9CE', '#A78BFA'],
                    borderRadius: 4,
                    borderWidth: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', axis: 'x', intersect: false },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        mode: 'index',
                        intersect: false,
                        backgroundColor: tooltipBg,
                        titleColor: tooltipText,
                        bodyColor: tooltipText,
                        borderColor: tooltipBorder,
                        borderWidth: 1,
                        callbacks: {
                            label: (c) => `$${(Number(c.parsed.y) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        }
                    }
                },
                scales: {
                    x: { ticks: { color: tickColor, font: { size: 10 } }, grid: { display: false } },
                    y: {
                        ticks: {
                            color: tickColor,
                            font: { size: 10 },
                            callback: (v) => '$' + Number(v).toLocaleString()
                        },
                        grid: { color: gridColor }
                    }
                }
            }
        });
        return;
    }

    if (currentChartType === 'line') {
        let timeline = [...netWorthHistoryData];

        if (timeline.length === 0) {
            const allDates = new Set();
            accountsData.forEach(a => a.history.forEach(h => allDates.add(h.date)));
            const sortedDates = Array.from(allDates).sort();

            const curAssets = physicalAssetsData.reduce((sum, c) => {
                const itemSum = c.items.reduce((s, i) => s + (i.value || 0), 0);
                const subSum = c.subcategories.reduce((s, sc) => s + sc.items.reduce((si, i) => si + (i.value || 0), 0), 0);
                return sum + itemSum + subSum;
            }, 0);
            const curDebt = creditCardsData.reduce((s, c) => s + (c.balance || 0), 0);

            timeline = sortedDates.map(d => {
                let liquidOnDate = 0;
                accountsData.forEach(a => {
                    const snap = a.history.find(h => h.date <= d);
                    if (snap) liquidOnDate += snap.balance;
                });
                return {
                    date: d,
                    netWorth: liquidOnDate + curAssets - curDebt,
                    liquid: liquidOnDate,
                    assets: curAssets,
                    debt: curDebt
                };
            });

            const today = getTodayStr();
            if (!sortedDates.includes(today)) {
                let curLiquid = accountsData.reduce((sum, a) => sum + (a.history.length > 0 ? a.history[0].balance : 0), 0);
                timeline.push({
                    date: today,
                    netWorth: curLiquid + curAssets - curDebt,
                    liquid: curLiquid,
                    assets: curAssets,
                    debt: curDebt
                });
            }
        }

        // Apply selected time-range filter (1M, 3M, 6M, YTD, 1Y, ALL)
        if (timeline.length > 0 && currentNwRange && currentNwRange !== 'ALL') {
            const lastDateStr = timeline[timeline.length - 1].date;
            const lastDt = new Date(lastDateStr + 'T00:00:00');
            if (!isNaN(lastDt.getTime())) {
                let cutoff = new Date(lastDt);
                if (currentNwRange === '1M') cutoff.setMonth(cutoff.getMonth() - 1);
                else if (currentNwRange === '3M') cutoff.setMonth(cutoff.getMonth() - 3);
                else if (currentNwRange === '6M') cutoff.setMonth(cutoff.getMonth() - 6);
                else if (currentNwRange === '1Y') cutoff.setFullYear(cutoff.getFullYear() - 1);
                else if (currentNwRange === 'YTD') cutoff = new Date(lastDt.getFullYear(), 0, 1);
                const cutoffIso = cutoff.toISOString().slice(0, 10);
                const ranged = timeline.filter(t => t.date >= cutoffIso);
                if (ranged.length >= 2) timeline = ranged;
            }
        }

        // Update period delta badge
        const deltaEl = document.getElementById('nw-range-delta');
        if (deltaEl) {
            if (timeline.length >= 2) {
                const startV = Number(timeline[0].netWorth) || 0;
                const endV = Number(timeline[timeline.length - 1].netWorth) || 0;
                const diff = endV - startV;
                const pct = Math.abs(startV) > 0.01 ? ((diff / Math.abs(startV)) * 100) : 0;
                const sign = diff >= 0 ? '+' : '-';
                const rangeTag = currentNwRange === 'ALL' ? 'all time' : currentNwRange;
                deltaEl.textContent = `${sign}$${Math.abs(diff).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${sign}${Math.abs(pct).toFixed(1)}%) · ${rangeTag}`;
                deltaEl.className = `text-[11px] font-mono font-semibold ${diff >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;
            } else {
                deltaEl.textContent = '';
            }
        }

        const labels = timeline.map(t => t.date);
        const dataValues = timeline.map(t => t.netWorth);

        const goldGrad = ctx.createLinearGradient(0, 0, 0, 260);
        goldGrad.addColorStop(0, isDark ? 'rgba(216, 181, 116, 0.24)' : 'rgba(164, 123, 54, 0.22)');
        goldGrad.addColorStop(1, 'rgba(216, 181, 116, 0.0)');

        netWorthChartInstance = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Net Worth',
                    data: dataValues,
                    borderColor: isDark ? '#D8B574' : '#A47B36',
                    backgroundColor: goldGrad,
                    borderWidth: 2,
                    fill: true,
                    tension: 0.28,
                    pointBackgroundColor: isDark ? '#E8CE9A' : '#8A6427',
                    pointBorderWidth: 0,
                    pointRadius: 2.5,
                    pointHoverRadius: 5
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', axis: 'x', intersect: false },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        mode: 'index',
                        intersect: false,
                        backgroundColor: tooltipBg,
                        borderColor: tooltipBorder,
                        borderWidth: 1,
                        titleColor: tickColor,
                        bodyColor: tooltipText,
                        padding: 10,
                        cornerRadius: 4,
                        bodyFont: { family: 'JetBrains Mono, monospace', size: 12 },
                        callbacks: {
                            label: (ctx) => ` $${ctx.parsed.y.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        }
                    }
                },
                scales: {
                    x: {
                        grid: { display: false, drawBorder: false },
                        ticks: { color: tickColor, font: { family: 'JetBrains Mono, monospace', size: 10 } }
                    },
                    y: {
                        border: { display: false },
                        grid: { color: gridColor, drawBorder: false },
                        ticks: {
                            color: tickColor,
                            font: { family: 'JetBrains Mono, monospace', size: 10 },
                            callback: (v) => `$${v.toLocaleString()}`
                        }
                    }
                }
            }
        });
    } else {
        let curLiquid = accountsData.reduce((sum, a) => sum + (a.history.length > 0 ? a.history[0].balance : 0), 0);
        let curDebt = creditCardsData.reduce((sum, c) => sum + (c.balance || 0), 0);

        const rawSlices = [];
        if (curLiquid > 0) {
            rawSlices.push({ label: 'Liquid Cash', value: curLiquid, color: '#3b82f6' });
        }

        const palette = ['#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#14b8a6', '#f97316', '#a855f7'];
        physicalAssetsData.forEach((cat, idx) => {
            const catVal = cat.items.reduce((s, i) => s + (i.value || 0), 0) +
                           cat.subcategories.reduce((s, sc) => s + sc.items.reduce((si, i) => si + (i.value || 0), 0), 0);
            if (catVal > 0) {
                rawSlices.push({ label: cat.name, value: catVal, color: palette[idx % palette.length] });
            }
        });

        rawSlices.sort((a, b) => b.value - a.value);
        const totalPositive = rawSlices.reduce((s, x) => s + x.value, 0) + (curDebt > 0 ? curDebt : 0);

        const finalSlices = [];
        const groupedSmall = [];
        rawSlices.forEach((sl, idx) => {
            const share = totalPositive > 0 ? (sl.value / totalPositive) * 100 : 0;
            if (rawSlices.length > 8 && (share < 2.0 || idx >= 7)) {
                groupedSmall.push(sl);
            } else {
                finalSlices.push(sl);
            }
        });
        if (groupedSmall.length > 0) {
            finalSlices.push({
                label: `Other Small (${groupedSmall.length})`,
                value: groupedSmall.reduce((s, x) => s + x.value, 0),
                color: '#6b7280',
                grouped: groupedSmall
            });
        }
        if (curDebt > 0) {
            finalSlices.push({ label: 'Liabilities', value: curDebt, color: '#ef4444' });
        }

        const labels = finalSlices.map(s => s.label);
        const data = finalSlices.map(s => s.value);
        const colors = finalSlices.map(s => s.color);

        netWorthChartInstance = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: labels,
                datasets: [{
                    data: data,
                    backgroundColor: colors,
                    borderColor: isDark ? '#1f2937' : '#ffffff',
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: { color: tickColor, font: { size: 10 }, boxWidth: 9, padding: 6 }
                    },
                    tooltip: {
                        callbacks: {
                            label: (c) => {
                                const val = Number(c.parsed) || 0;
                                const pct = totalPositive > 0 ? ((val / totalPositive) * 100).toFixed(1) : '0.0';
                                return ` ${c.label}: $${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${pct}%)`;
                            },
                            afterLabel: (c) => {
                                const sl = finalSlices[c.dataIndex];
                                if (!sl || !sl.grouped || sl.grouped.length === 0) return '';
                                return sl.grouped.slice(0, 6).map(g => `  • ${g.label}: $${g.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
                            }
                        }
                    }
                },
                cutout: '65%'
            }
        });
    }
}

function setRetirementChartCategory(cat) {
    retirementCategory = cat;
    const balBtn = document.getElementById('btn-ret-type-balances');
    const conBtn = document.getElementById('btn-ret-type-contribs');

    if (balBtn && conBtn) {
        if (cat === 'balances') {
            balBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white";
            conBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition text-gray-400 hover:text-white";
        } else {
            conBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white";
            balBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition text-gray-400 hover:text-white";
        }
    }
    if (lastRetirementTimeline.length > 0) {
        updateRetirementChart(lastRetirementTimeline);
    }
}

function setRetirementFormat(fmtMode) {
    retirementFormat = fmtMode;
    const chartBtn = document.getElementById('btn-ret-format-chart');
    const tableBtn = document.getElementById('btn-ret-format-table');
    const canvasEl = document.getElementById('retirementChartCanvas');
    const tableEl = document.getElementById('retirementTableView');

    if (chartBtn && tableBtn) {
        chartBtn.className = fmtMode === 'chart' ? "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white" : "text-[10px] px-2 py-0.5 rounded font-medium transition text-gray-400 hover:text-white";
        tableBtn.className = fmtMode === 'table' ? "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white" : "text-[10px] px-2 py-0.5 rounded font-medium transition text-gray-400 hover:text-white";
    }

    if (fmtMode === 'table') {
        if (canvasEl) canvasEl.classList.add('hidden');
        if (tableEl) tableEl.classList.remove('hidden');
        if (lastRetirementTimeline.length > 0) {
            updateRetirementChart(lastRetirementTimeline);
        }
    } else {
        if (canvasEl) canvasEl.classList.remove('hidden');
        if (tableEl) tableEl.classList.add('hidden');
        if (lastRetirementTimeline.length > 0) {
            updateRetirementChart(lastRetirementTimeline);
        }
    }
}

function setRetirementView(viewMode) {
    currentRetirementView = viewMode;
    const balBtn = document.getElementById('btn-ret-view-balances');
    const conBtn = document.getElementById('btn-ret-view-contribs');
    const tblBtn = document.getElementById('btn-ret-view-table');

    const canvasEl = document.getElementById('retirementChartCanvas');
    const tableEl = document.getElementById('retirementTableView');

    [balBtn, conBtn, tblBtn].forEach(b => {
        if (b) b.className = "text-[10px] px-2 py-0.5 rounded font-medium transition text-gray-400 hover:text-white";
    });

    if (viewMode === 'balances' && balBtn) balBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white";
    if (viewMode === 'contributions' && conBtn) conBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white";
    if (viewMode === 'table' && tblBtn) tblBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white";

    if (viewMode === 'table') {
        if (canvasEl) canvasEl.classList.add('hidden');
        if (tableEl) tableEl.classList.remove('hidden');
    } else {
        if (canvasEl) canvasEl.classList.remove('hidden');
        if (tableEl) tableEl.classList.add('hidden');
        if (lastRetirementTimeline.length > 0) {
            updateRetirementChart(lastRetirementTimeline);
        }
    }
}

function setRetirementChartType(type) {
    retirementChartType = type;
    const balBtn = document.getElementById('btn-ret-chart-balances');
    const conBtn = document.getElementById('btn-ret-chart-contributions');
    if (balBtn && conBtn) {
        if (type === 'balances') {
            balBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white";
            conBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition text-gray-400 hover:text-white";
        } else {
            conBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition bg-brand-600 text-white";
            balBtn.className = "text-[10px] px-2 py-0.5 rounded font-medium transition text-gray-400 hover:text-white";
        }
    }
    if (lastRetirementTimeline.length > 0) {
        updateRetirementChart(lastRetirementTimeline);
    }
}

function updateRetirementChart(timelineData) {
    lastRetirementTimeline = timelineData;
    const canvas = document.getElementById('retirementChartCanvas');
    const balTbl = document.getElementById('table-view-balances');
    const conTbl = document.getElementById('table-view-contribs');
    const balBody = document.getElementById('retirementTableBalancesBody');
    const conBody = document.getElementById('retirementTableContribsBody');

    if (!canvas || !balBody || !conBody) return;

    const isDark = document.documentElement.classList.contains('dark');
    const gridColor = isDark ? 'rgba(235, 226, 208, 0.07)' : 'rgba(24, 22, 18, 0.08)';
    const tickColor = isDark ? '#9E9689' : '#70685C';
    const tooltipBg = isDark ? '#191815' : '#FDFCF9';
    const tooltipBorder = isDark ? 'rgba(235, 226, 208, 0.16)' : 'rgba(24, 22, 18, 0.15)';
    const tooltipText = isDark ? '#F6F2EA' : '#161512';

    const fmt = (num) => `$${num.toLocaleString('en-US', {minimumFractionDigits: 0, maximumFractionDigits: 0})}`;

    // 1. Populate Balances Table View
    balBody.innerHTML = timelineData.map(t => `
        <tr class="hover:bg-gray-800/40 transition">
            <td class="p-1.5 font-bold text-gray-200">Age ${t.age}</td>
            <td class="p-1.5 text-right text-blue-400">${fmt(t.balance_401k)}</td>
            <td class="p-1.5 text-right text-emerald-400">${fmt(t.balance_ira)}</td>
            <td class="p-1.5 text-right font-bold text-white">${fmt(t.total)}</td>
        </tr>
    `).join('');

    // 2. Populate Contributions Breakdown Table View
    conBody.innerHTML = timelineData.map(t => `
        <tr class="hover:bg-gray-800/40 transition">
            <td class="p-1.5 font-bold text-gray-200">Age ${t.age}</td>
            <td class="p-1.5 text-right text-blue-400">${fmt(t.employee_401k)}</td>
            <td class="p-1.5 text-right text-amber-400">${fmt(t.employer_401k)}</td>
            <td class="p-1.5 text-right text-purple-400">${fmt(t.ira_contrib)}</td>
            <td class="p-1.5 text-right text-pink-400">${fmt(t.ira_match || 0)}</td>
            <td class="p-1.5 text-right text-emerald-400">${fmt(t.returns_401k)}</td>
            <td class="p-1.5 text-right text-teal-400">${fmt(t.returns_ira)}</td>
        </tr>
    `).join('');

    // Toggle Table Sub-views if Table mode is active
    if (retirementFormat === 'table') {
        if (retirementCategory === 'balances') {
            if(balTbl) balTbl.classList.remove('hidden');
            if(conTbl) conTbl.classList.add('hidden');
        } else {
            if(balTbl) balTbl.classList.add('hidden');
            if(conTbl) conTbl.classList.remove('hidden');
        }
        return;
    }

    // 3. Populate Chart.js View
    const ctx = canvas.getContext('2d');
    if (retirementChartInstance) {
        retirementChartInstance.destroy();
    }

    const labels = timelineData.map(t => `Age ${t.age}`);
    let datasets = [];

    if (retirementCategory === 'balances') {
        datasets = [
            {
                label: '401(k)',
                data: timelineData.map(t => t.balance_401k),
                borderColor: '#D8B574',
                backgroundColor: 'rgba(216, 181, 116, 0.16)',
                borderWidth: 2, fill: true, tension: 0.28, pointRadius: 0, pointHoverRadius: 4
            },
            {
                label: 'IRA',
                data: timelineData.map(t => t.balance_ira),
                borderColor: '#6BBF9B',
                backgroundColor: 'rgba(107, 191, 155, 0.16)',
                borderWidth: 2, fill: true, tension: 0.28, pointRadius: 0, pointHoverRadius: 4
            }
        ];
    } else {
        datasets = [
            {
                label: 'Employee 401(k)',
                data: timelineData.map(t => t.employee_401k),
                borderColor: '#82A9CE',
                backgroundColor: 'rgba(130, 169, 206, 0.35)',
                borderWidth: 1.5, fill: true, tension: 0.28, pointRadius: 0, pointHoverRadius: 4
            },
            {
                label: 'Employer Match',
                data: timelineData.map(t => t.employer_401k),
                borderColor: '#D8B574',
                backgroundColor: 'rgba(216, 181, 116, 0.35)',
                borderWidth: 1.5, fill: true, tension: 0.28, pointRadius: 0, pointHoverRadius: 4
            },
            {
                label: 'IRA Contribs',
                data: timelineData.map(t => t.ira_contrib),
                borderColor: '#B49CD9',
                backgroundColor: 'rgba(180, 156, 217, 0.35)',
                borderWidth: 1.5, fill: true, tension: 0.28, pointRadius: 0, pointHoverRadius: 4
            },
            {
                label: 'IRA Match',
                data: timelineData.map(t => t.ira_match || 0),
                borderColor: '#E58BB5',
                backgroundColor: 'rgba(229, 139, 181, 0.35)',
                borderWidth: 1.5, fill: true, tension: 0.28, pointRadius: 0, pointHoverRadius: 4
            },
            {
                label: '401(k) Returns',
                data: timelineData.map(t => t.returns_401k),
                borderColor: '#6BBF9B',
                backgroundColor: 'rgba(107, 191, 155, 0.35)',
                borderWidth: 1.5, fill: true, tension: 0.28, pointRadius: 0, pointHoverRadius: 4
            },
            {
                label: 'IRA Returns',
                data: timelineData.map(t => t.returns_ira),
                borderColor: '#DF7A66',
                backgroundColor: 'rgba(223, 122, 102, 0.35)',
                borderWidth: 1.5, fill: true, tension: 0.28, pointRadius: 0, pointHoverRadius: 4
            }
        ];
    }

    retirementChartInstance = new Chart(ctx, {
        type: 'line',
        data: { labels: labels, datasets: datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { display: true, position: 'bottom', labels: { color: tickColor, boxWidth: 10, font: { size: 9 } } },
                tooltip: {
                    callbacks: {
                        label: (ctx) => ` ${ctx.dataset.label}: $${ctx.parsed.y.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
                    }
                }
            },
            scales: {
                x: { grid: { color: gridColor, drawBorder: false }, ticks: { color: tickColor, font: { size: 9 }, maxTicksLimit: 8 } },
                y: { stacked: true, grid: { color: gridColor, drawBorder: false }, ticks: { color: tickColor, font: { size: 10 }, callback: (v) => `$${(v >= 1000000 ? (v/1000000).toFixed(1) + 'M' : (v >= 1000 ? (v/1000).toFixed(0) + 'k' : v))}` } }
            }
        }
    });
}