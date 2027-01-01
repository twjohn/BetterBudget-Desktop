use crate::models::{BudgetConfig, LimitItem, NetWorthSnapshot};
use rust_decimal::prelude::*;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};

fn round2(val: Decimal) -> Decimal {
    val.round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectionPoint {
    pub age: i32,
    pub balance_401k: Decimal,
    pub balance_ira: Decimal,
    pub total: Decimal,
    pub employee_401k: Decimal,
    pub employer_401k: Decimal,
    pub ira_contrib: Decimal,
    pub ira_match: Decimal,
    pub returns_401k: Decimal,
    pub returns_ira: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RetirementProjectionResult {
    pub fv_401k: Decimal,
    pub fv_ira: Decimal,
    pub total_nest_egg: Decimal,
    pub years_to_grow: i32,
    pub timeline: Vec<ProjectionPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BudgetCalculations {
    pub gross_monthly: Decimal,
    pub stipend: Decimal,
    pub total_gross_monthly: Decimal,
    pub deduction_401k_monthly: Decimal,
    pub annual_401k: Decimal,
    pub pretax_deductions_monthly: Decimal,
    pub monthly_deductions_total: Decimal,
    pub ira_monthly_cash_flow: Decimal,
    pub raw_annual_ira: Decimal,
    pub ira_match_annual: Decimal,
    pub taxable_income_monthly: Decimal,
    pub taxes: Decimal,
    pub net_income: Decimal,
    pub savings_monthly: Decimal,
    pub needs_total: Decimal,
    pub wants_total: Decimal,
    pub debts_total: Decimal,
    pub total_expenses: Decimal,
    pub yearly_expenses_total: Decimal,
    pub remaining_balance: Decimal,
    pub excess_401k: Decimal,
    pub excess_401k_taxed: Decimal,
    pub excess_ira: Decimal,
    pub excess_ira_taxed: Decimal,
    pub yearly_remaining_balance: Decimal,
    pub total_liquid: Decimal,
    pub total_assets: Decimal,
    pub total_debt: Decimal,
    pub net_worth: Decimal,
    pub retirement: RetirementProjectionResult,
}

fn periods_per_year(freq: &str) -> u32 {
    match freq {
        "weekly" => 52,
        "biweekly" => 26,
        "yearly" => 1,
        _ => 12,
    }
}

/// Pure, deterministic calculation engine (Single Source of Truth).
/// Also normalizes clamped input values and updates today's Net Worth snapshot on `config`.
pub fn calculate_budget(config: &mut BudgetConfig, today_date: &str) -> BudgetCalculations {
    let twelve = dec!(12);
    let hundred = dec!(100);

    let gross_monthly = config.income.yearly_salary / twelve;
    let stipend = config.income.fixed_monthly_stipend;
    let total_gross_monthly = gross_monthly + stipend;

    let active_limits = config
        .limits
        .get(&config.active_year)
        .cloned()
        .unwrap_or_default();

    // --- 401(k) ---
    let mut val_401k = config.deductions.retirement_401k.value.max(Decimal::ZERO);
    let is_401k_pct = config.deductions.retirement_401k.contrib_type == "percentage";
    let deduction_401k = if is_401k_pct {
        val_401k = val_401k.min(hundred);
        config.deductions.retirement_401k.value = val_401k;
        gross_monthly * (val_401k / hundred)
    } else {
        val_401k = val_401k.min(gross_monthly.max(Decimal::ZERO));
        config.deductions.retirement_401k.value = val_401k;
        val_401k
    };

    // --- IRA ---
    let mut val_ira = config.deductions.ira.value.max(Decimal::ZERO);
    let ira_type = config.deductions.ira.contrib_type.clone();
    let max_ira_dollar = (gross_monthly - deduction_401k).max(Decimal::ZERO);
    let max_ira_percent = if gross_monthly > Decimal::ZERO {
        (max_ira_dollar / gross_monthly) * hundred
    } else {
        Decimal::ZERO
    };

    let (raw_annual_ira, annual_ira_tax_limit, ira_monthly_cash_flow) = match ira_type.as_str() {
        "lumpsum" => {
            let raw: Decimal = config
                .deductions
                .ira
                .lumpsums
                .iter()
                .filter(|item| item.tax_year == config.active_year)
                .map(|item| item.amount.max(Decimal::ZERO))
                .sum();
            let capped = raw.min(active_limits.ira);
            (raw, capped, Decimal::ZERO)
        }
        "percentage" => {
            val_ira = val_ira.min(max_ira_percent);
            config.deductions.ira.value = round2(val_ira);
            let monthly = gross_monthly * (val_ira / hundred);
            let raw = monthly * twelve;
            (raw, raw.min(active_limits.ira), monthly)
        }
        _ => {
            val_ira = val_ira.min(max_ira_dollar);
            config.deductions.ira.value = round2(val_ira);
            let monthly = val_ira;
            let raw = monthly * twelve;
            (raw, raw.min(active_limits.ira), monthly)
        }
    };

    let ira_match_rate_pct = config.deductions.ira.match_rate.max(Decimal::ZERO);
    let ira_match_annual = annual_ira_tax_limit * (ira_match_rate_pct / hundred);

    // --- Monthly Payroll Deductions (Pre-Tax & Post-Tax) ---
    let mut pretax_deductions_monthly = Decimal::ZERO;
    let mut posttax_deductions_monthly = Decimal::ZERO;
    for item in &config.deductions.monthly_deductions {
        let amt = item.amount.max(Decimal::ZERO);
        if item.tax_treatment == "pretax" {
            pretax_deductions_monthly += amt;
        } else {
            posttax_deductions_monthly += amt;
        }
    }
    let monthly_deductions_total = pretax_deductions_monthly + posttax_deductions_monthly;

    // --- Taxable Income & Taxes ---
    let mut taxable_income = gross_monthly;
    if config.deductions.retirement_401k.tax_category == "traditional" {
        taxable_income -= deduction_401k;
    }
    if config.deductions.ira.tax_category == "traditional" {
        taxable_income -= annual_ira_tax_limit / twelve;
    }
    taxable_income -= pretax_deductions_monthly;
    taxable_income = taxable_income.max(Decimal::ZERO);

    let tax_rate = config.income.tax_rate.clamp(Decimal::ZERO, hundred);
    let taxes = taxable_income * (tax_rate / hundred);

    let net_income =
        (total_gross_monthly - deduction_401k - monthly_deductions_total - taxes).max(Decimal::ZERO);

    // --- Savings ---
    let mut val_savings = config.deductions.savings.value.max(Decimal::ZERO);
    let max_savings_dollar = (net_income - ira_monthly_cash_flow).max(Decimal::ZERO);
    let max_savings_percent = if net_income > Decimal::ZERO {
        (max_savings_dollar / net_income) * hundred
    } else {
        Decimal::ZERO
    };

    let savings_deduction = if config.deductions.savings.contrib_type == "percentage" {
        val_savings = val_savings.min(max_savings_percent);
        config.deductions.savings.value = round2(val_savings);
        net_income * (val_savings / hundred)
    } else {
        val_savings = val_savings.min(max_savings_dollar);
        config.deductions.savings.value = round2(val_savings);
        val_savings
    };

    // --- Expenses ---
    let needs_total: Decimal = config.expenses.needs.iter().map(|i| i.amount).sum();
    let wants_total: Decimal = config.expenses.wants.iter().map(|i| i.amount).sum();
    let debts_total: Decimal = config.expenses.debts.iter().map(|i| i.amount).sum();
    let total_expenses = needs_total + wants_total + debts_total;
    let yearly_expenses_total: Decimal = config.expenses.yearly.iter().map(|i| i.amount).sum();

    let remaining_balance = net_income - ira_monthly_cash_flow - savings_deduction - total_expenses;

    // --- Annual Excess Contribution Rollovers ---
    let annual_401k = deduction_401k * twelve;
    let excess_401k = (annual_401k - active_limits.retirement_401k).max(Decimal::ZERO);
    let excess_ira = (raw_annual_ira - active_limits.ira).max(Decimal::ZERO);

    let after_tax_mult = Decimal::ONE - (tax_rate / hundred);
    let excess_401k_taxed = if config.deductions.retirement_401k.tax_category == "traditional" {
        excess_401k * after_tax_mult
    } else {
        excess_401k
    };
    let excess_ira_taxed = if config.deductions.ira.tax_category == "traditional" {
        excess_ira * after_tax_mult
    } else {
        excess_ira
    };

    let mut yearly_remaining_balance = (remaining_balance * twelve) + excess_401k_taxed;
    if ira_type == "lumpsum" {
        yearly_remaining_balance -= raw_annual_ira;
    } else {
        yearly_remaining_balance += excess_ira_taxed;
    }
    yearly_remaining_balance -= yearly_expenses_total;

    // --- Net Worth ---
    let mut total_liquid = Decimal::ZERO;
    for acc in &mut config.accounts {
        if !acc.history.is_empty() {
            acc.history.sort_by(|a, b| b.date.cmp(&a.date));
            total_liquid += acc.history[0].balance;
        }
    }

    let total_debt: Decimal = config.credit_cards.iter().map(|cc| cc.balance).sum();

    let mut total_assets = Decimal::ZERO;
    for cat in &config.physical_assets {
        for item in &cat.items {
            total_assets += item.value;
        }
        for sub in &cat.subcategories {
            for item in &sub.items {
                total_assets += item.value;
            }
        }
    }

    let net_worth = total_liquid + total_assets - total_debt;

    if !today_date.is_empty() {
        if let Some(snap) = config
            .net_worth_history
            .iter_mut()
            .find(|s| s.date == today_date)
        {
            snap.net_worth = round2(net_worth);
            snap.liquid = round2(total_liquid);
            snap.assets = round2(total_assets);
            snap.debt = round2(total_debt);
        } else {
            config.net_worth_history.push(NetWorthSnapshot {
                date: today_date.to_string(),
                net_worth: round2(net_worth),
                liquid: round2(total_liquid),
                assets: round2(total_assets),
                debt: round2(total_debt),
            });
        }
        config.net_worth_history.sort_by(|a, b| a.date.cmp(&b.date));
    }

    // --- Retirement Projections ---
    let retirement = calculate_retirement_projection(config, &active_limits, gross_monthly);

    BudgetCalculations {
        gross_monthly: round2(gross_monthly),
        stipend: round2(stipend),
        total_gross_monthly: round2(total_gross_monthly),
        deduction_401k_monthly: round2(deduction_401k),
        annual_401k: round2(annual_401k),
        pretax_deductions_monthly: round2(pretax_deductions_monthly),
        monthly_deductions_total: round2(monthly_deductions_total),
        ira_monthly_cash_flow: round2(ira_monthly_cash_flow),
        raw_annual_ira: round2(raw_annual_ira),
        ira_match_annual: round2(ira_match_annual),
        taxable_income_monthly: round2(taxable_income),
        taxes: round2(taxes),
        net_income: round2(net_income),
        savings_monthly: round2(savings_deduction),
        needs_total: round2(needs_total),
        wants_total: round2(wants_total),
        debts_total: round2(debts_total),
        total_expenses: round2(total_expenses),
        yearly_expenses_total: round2(yearly_expenses_total),
        remaining_balance: round2(remaining_balance),
        excess_401k: round2(excess_401k),
        excess_401k_taxed: round2(excess_401k_taxed),
        excess_ira: round2(excess_ira),
        excess_ira_taxed: round2(excess_ira_taxed),
        yearly_remaining_balance: round2(yearly_remaining_balance),
        total_liquid: round2(total_liquid),
        total_assets: round2(total_assets),
        total_debt: round2(total_debt),
        net_worth: round2(net_worth),
        retirement,
    }
}

/// Unified retirement projection convention (matching legacy `main.py`):
/// - Starts timeline at `current_age` with initial balances and 0 cumulative contributions.
/// - Loops `0..years_to_grow` (`max(0, retirement_age - current_age)`), resetting IRS limits each year.
/// - Uses full-precision `f64` inside periodic compounding loops and rounds to 2 decimals only at timeline output.
pub fn calculate_retirement_projection(
    config: &mut BudgetConfig,
    active_limits: &LimitItem,
    gross_monthly: Decimal,
) -> RetirementProjectionResult {
    let rs = &mut config.retirement_settings;
    let years_to_grow = (rs.retirement_age - rs.current_age).max(0);

    let start_401k = rs.current_401k_balance.to_f64().unwrap_or(0.0);
    let start_ira = rs.current_ira_balance.to_f64().unwrap_or(0.0);
    let mut fv_401k = start_401k;
    let mut fv_ira = start_ira;

    let mut cum_401k_employee = 0.0_f64;
    let mut cum_401k_employer = 0.0_f64;
    let mut cum_ira = 0.0_f64;

    let salary_from_income = (gross_monthly * dec!(12)).to_f64().unwrap_or(0.0);
    let rs_salary = rs.current_salary.to_f64().unwrap_or(0.0);
    let start_salary = if rs_salary > 0.0 {
        rs_salary
    } else {
        salary_from_income
    };
    let mut current_salary_proj = start_salary;

    let salary_growth = if rs.enable_salary_growth {
        rs.salary_growth_rate.to_f64().unwrap_or(0.0) / 100.0
    } else {
        0.0
    };

    let p_401k = periods_per_year(&rs.contrib_401k_freq);
    let p_ira = periods_per_year(&rs.contrib_ira_freq);

    let r_401k = (rs.annual_return_rate_401k.to_f64().unwrap_or(0.0) / 100.0) / (p_401k as f64);
    let r_ira = (rs.annual_return_rate_ira.to_f64().unwrap_or(0.0) / 100.0) / (p_ira as f64);

    // Combined annual salary cap validation
    let get_annual_val = |contrib: f64, c_type: &str, p: u32, sal: f64| -> f64 {
        if c_type == "percentage" {
            sal * (contrib.clamp(0.0, 100.0) / 100.0)
        } else {
            contrib.max(0.0) * (p as f64)
        }
    };

    let contrib_401k_val = rs.contrib_401k.to_f64().unwrap_or(0.0).max(0.0);
    let mut contrib_ira_val = rs.contrib_ira.to_f64().unwrap_or(0.0).max(0.0);

    let annual_401k_check =
        get_annual_val(contrib_401k_val, &rs.contrib_401k_type, p_401k, start_salary);
    let annual_ira_check =
        get_annual_val(contrib_ira_val, &rs.contrib_ira_type, p_ira, start_salary);

    if start_salary > 0.0 && annual_401k_check + annual_ira_check > start_salary {
        let max_allowed_ira = (start_salary - annual_401k_check).max(0.0);
        if rs.contrib_ira_type == "percentage" {
            contrib_ira_val = (max_allowed_ira / start_salary) * 100.0;
        } else {
            contrib_ira_val = max_allowed_ira / (p_ira as f64);
        }
        rs.contrib_ira = round2(Decimal::try_from(contrib_ira_val).unwrap_or(Decimal::ZERO));
    }

    let limit_401k = active_limits.retirement_401k.to_f64().unwrap_or(24500.0);
    let limit_ira = active_limits.ira.to_f64().unwrap_or(7500.0);
    let match_limit_pct = rs
        .employer_match_limit
        .to_f64()
        .unwrap_or(0.0)
        .clamp(0.0, 100.0);
    let match_rate_pct = rs.employer_match_rate.to_f64().unwrap_or(0.0).max(0.0);
    let ira_match_rate_pct = rs.ira_match_rate.to_f64().unwrap_or(0.0).max(0.0);
    let mut cum_ira_match = 0.0_f64;

    let to_dec2 = |v: f64| -> Decimal {
        round2(Decimal::try_from(v).unwrap_or(Decimal::ZERO))
    };

    let mut timeline = Vec::with_capacity((years_to_grow + 1) as usize);
    timeline.push(ProjectionPoint {
        age: rs.current_age,
        balance_401k: to_dec2(fv_401k),
        balance_ira: to_dec2(fv_ira),
        total: to_dec2(fv_401k + fv_ira),
        employee_401k: Decimal::ZERO,
        employer_401k: Decimal::ZERO,
        ira_contrib: Decimal::ZERO,
        ira_match: Decimal::ZERO,
        returns_401k: Decimal::ZERO,
        returns_ira: Decimal::ZERO,
    });

    for yr in 0..years_to_grow {
        let gross_401k_interval = current_salary_proj / (p_401k as f64);
        let annual_match_limit = current_salary_proj * (match_limit_pct / 100.0);
        let interval_match_limit = annual_match_limit / (p_401k as f64);

        let mut remaining_401k_limit = limit_401k;
        let mut remaining_ira_limit = limit_ira;

        for _ in 0..p_401k {
            let mut c_401k = if rs.contrib_401k_type == "percentage" {
                gross_401k_interval * (contrib_401k_val.min(100.0) / 100.0)
            } else {
                contrib_401k_val.min(gross_401k_interval)
            };
            c_401k = c_401k.min(remaining_401k_limit).max(0.0);
            remaining_401k_limit -= c_401k;

            let c_match = c_401k.min(interval_match_limit) * (match_rate_pct / 100.0);

            cum_401k_employee += c_401k;
            cum_401k_employer += c_match;
            fv_401k = (fv_401k + c_401k + c_match) * (1.0 + r_401k);
        }

        let gross_ira_interval = current_salary_proj / (p_ira as f64);
        let mut year_ira_contrib = 0.0_f64;
        for _ in 0..p_ira {
            let mut c_ira = if rs.contrib_ira_type == "percentage" {
                gross_ira_interval * (contrib_ira_val.min(100.0) / 100.0)
            } else {
                contrib_ira_val.min(gross_ira_interval)
            };
            c_ira = c_ira.min(remaining_ira_limit).max(0.0);
            remaining_ira_limit -= c_ira;

            year_ira_contrib += c_ira;
            cum_ira += c_ira;
            fv_ira = (fv_ira + c_ira) * (1.0 + r_ira);
        }
        // Per-year IRA contribution match (does not count against IRS annual IRA limit)
        let year_ira_match = year_ira_contrib * (ira_match_rate_pct / 100.0);
        cum_ira_match += year_ira_match;
        fv_ira += year_ira_match;

        current_salary_proj *= 1.0 + salary_growth;

        let returns_401k =
            (fv_401k - start_401k - cum_401k_employee - cum_401k_employer).max(0.0);
        let returns_ira = (fv_ira - start_ira - cum_ira - cum_ira_match).max(0.0);

        timeline.push(ProjectionPoint {
            age: rs.current_age + yr + 1,
            balance_401k: to_dec2(fv_401k),
            balance_ira: to_dec2(fv_ira),
            total: to_dec2(fv_401k + fv_ira),
            employee_401k: to_dec2(cum_401k_employee),
            employer_401k: to_dec2(cum_401k_employer),
            ira_contrib: to_dec2(cum_ira),
            ira_match: to_dec2(cum_ira_match),
            returns_401k: to_dec2(returns_401k),
            returns_ira: to_dec2(returns_ira),
        });
    }

    RetirementProjectionResult {
        fv_401k: to_dec2(fv_401k),
        fv_ira: to_dec2(fv_ira),
        total_nest_egg: to_dec2(fv_401k + fv_ira),
        years_to_grow,
        timeline,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ExpenseItem, IraLumpSumItem};

    #[test]
    fn test_traditional_vs_roth_excess_rollover() {
        let mut cfg = BudgetConfig {
            active_year: "2026".to_string(),
            ..Default::default()
        };
        cfg.limits.insert(
            "2026".to_string(),
            LimitItem {
                retirement_401k: dec!(24500),
                ira: dec!(7500),
            },
        );
        cfg.income.yearly_salary = dec!(120000); // $10,000/mo
        cfg.income.tax_rate = dec!(20);
        // 30% 401k = $3,000/mo = $36,000/yr -> $11,500 excess
        cfg.deductions.retirement_401k.contrib_type = "percentage".to_string();
        cfg.deductions.retirement_401k.value = dec!(30);
        cfg.deductions.retirement_401k.tax_category = "traditional".to_string();

        // $1,000/mo IRA = $12,000/yr -> $4,500 excess (Roth)
        cfg.deductions.ira.contrib_type = "flat".to_string();
        cfg.deductions.ira.value = dec!(1000);
        cfg.deductions.ira.tax_category = "roth".to_string();

        let res = calculate_budget(&mut cfg, "2026-10-05");
        assert_eq!(res.gross_monthly, dec!(10000.00));
        assert_eq!(res.deduction_401k_monthly, dec!(3000.00));
        assert_eq!(res.excess_401k, dec!(11500.00));
        // Traditional excess is taxed at 20%: 11500 * 0.8 = 9200
        assert_eq!(res.excess_401k_taxed, dec!(9200.00));
        assert_eq!(res.excess_ira, dec!(4500.00));
        // Roth excess is already post-tax: 4500
        assert_eq!(res.excess_ira_taxed, dec!(4500.00));
    }

    #[test]
    fn test_ira_lumpsum_filters_by_active_year() {
        let mut cfg = BudgetConfig {
            active_year: "2026".to_string(),
            ..Default::default()
        };
        cfg.income.yearly_salary = dec!(60000);
        cfg.income.tax_rate = dec!(10);
        cfg.deductions.ira.contrib_type = "lumpsum".to_string();
        cfg.deductions.ira.tax_category = "traditional".to_string();
        cfg.deductions.ira.lumpsums = vec![
            IraLumpSumItem {
                id: "1".into(),
                date: "2025-04-01".into(),
                amount: dec!(7000),
                note: "2025".into(),
                tax_year: "2025".into(),
            },
            IraLumpSumItem {
                id: "2".into(),
                date: "2026-01-15".into(),
                amount: dec!(6000),
                note: "2026".into(),
                tax_year: "2026".into(),
            },
        ];

        let res = calculate_budget(&mut cfg, "2026-10-05");
        assert_eq!(res.raw_annual_ira, dec!(6000.00));
        assert_eq!(res.ira_monthly_cash_flow, dec!(0.00));
        // Monthly taxable = 5000 - (6000/12) = 4500 -> tax = 450
        assert_eq!(res.taxes, dec!(450.00));
        // Yearly remaining subtracts raw_annual_ira
        assert_eq!(res.yearly_remaining_balance, (res.remaining_balance * dec!(12)) - dec!(6000));
    }

    #[test]
    fn test_combined_retirement_salary_cap_and_growth() {
        let mut cfg = BudgetConfig {
            active_year: "2026".to_string(),
            ..Default::default()
        };
        cfg.income.yearly_salary = dec!(100000);
        cfg.retirement_settings.current_age = 30;
        cfg.retirement_settings.retirement_age = 35;
        cfg.retirement_settings.current_salary = dec!(100000);
        cfg.retirement_settings.contrib_401k_type = "percentage".into();
        cfg.retirement_settings.contrib_401k = dec!(80);
        cfg.retirement_settings.contrib_ira_type = "percentage".into();
        cfg.retirement_settings.contrib_ira = dec!(50); // 80 + 50 > 100 -> clamped to 20%
        cfg.retirement_settings.employer_match_limit = dec!(3);
        cfg.retirement_settings.employer_match_rate = dec!(100);
        cfg.retirement_settings.enable_salary_growth = true;
        cfg.retirement_settings.salary_growth_rate = dec!(3);

        let res = calculate_budget(&mut cfg, "2026-10-05");
        assert_eq!(cfg.retirement_settings.contrib_ira, dec!(20.00));
        assert_eq!(res.retirement.years_to_grow, 5);
        assert_eq!(res.retirement.timeline.len(), 6);
        assert!(res.retirement.total_nest_egg > dec!(100000));
    }

    #[test]
    fn test_legacy_flat_limits_deserialization() {
        let json = r#"{
            "activeYear": "2026",
            "limits": { "401k": 23000, "ira": 7000 },
            "income": { "yearlySalary": 84000, "fixedMonthlyStipend": 500, "taxRate": 15 },
            "expenses": { "needs": [{ "id": "e1", "name": "Rent", "amount": 2000 }] }
        }"#;
        let mut cfg: BudgetConfig = serde_json::from_str(json).expect("legacy json should parse");
        let cur_yr = chrono::Local::now().format("%Y").to_string();
        assert_eq!(cfg.limits.get(&cur_yr).unwrap().retirement_401k, dec!(23000));
        let res = calculate_budget(&mut cfg, "2026-10-05");
        assert_eq!(res.gross_monthly, dec!(7000.00));
        assert_eq!(res.needs_total, dec!(2000.00));
    }

    #[test]
    fn test_zero_salary_and_yearly_expenses() {
        let mut cfg = BudgetConfig::default();
        cfg.expenses.yearly.push(ExpenseItem {
            id: "y1".into(),
            name: "Car Insurance".into(),
            amount: dec!(1200),
            due_day: None,
            renewal_month: Some(10),
            tags: Vec::new(),
        });
        let res = calculate_budget(&mut cfg, "2026-10-05");
        assert_eq!(res.gross_monthly, dec!(0.00));
        assert_eq!(res.yearly_remaining_balance, dec!(-1200.00));
    }

    #[test]
    fn test_monthly_deductions_pretax_vs_posttax() {
        use crate::models::MonthlyDeductionItem;
        let mut cfg = BudgetConfig {
            active_year: "2026".to_string(),
            ..Default::default()
        };
        cfg.income.yearly_salary = dec!(60000); // $5,000/mo
        cfg.income.tax_rate = dec!(20);
        cfg.deductions.monthly_deductions = vec![
            MonthlyDeductionItem {
                id: "d1".into(),
                name: "Health Insurance".into(),
                amount: dec!(200),
                tax_treatment: "pretax".into(),
            },
            MonthlyDeductionItem {
                id: "d2".into(),
                name: "Life Insurance".into(),
                amount: dec!(50),
                tax_treatment: "posttax".into(),
            },
        ];

        let res = calculate_budget(&mut cfg, "2026-10-05");
        assert_eq!(res.pretax_deductions_monthly, dec!(200.00));
        assert_eq!(res.monthly_deductions_total, dec!(250.00));
        // Taxable = 5000 - 200 (pretax only) = 4800 -> tax = 20% = 960
        assert_eq!(res.taxable_income_monthly, dec!(4800.00));
        assert_eq!(res.taxes, dec!(960.00));
        // Net = 5000 - 250 (total deductions) - 960 (taxes) = 3790
        assert_eq!(res.net_income, dec!(3790.00));
        assert_eq!(res.remaining_balance, dec!(3790.00));
    }

    #[test]
    fn test_ira_annual_contribution_match() {
        let mut cfg = BudgetConfig {
            active_year: "2026".into(),
            ..Default::default()
        };
        cfg.income.yearly_salary = dec!(80000);
        cfg.income.tax_rate = dec!(20);
        cfg.deductions.ira.contrib_type = "flat".into();
        cfg.deductions.ira.value = dec!(625); // $7,500/yr
        cfg.deductions.ira.match_rate = dec!(3); // 3% annual IRA match = $225/yr
        cfg.retirement_settings.current_age = 30;
        cfg.retirement_settings.retirement_age = 32; // 2 years
        cfg.retirement_settings.annual_return_rate_ira = dec!(0); // 0% return for exact verification
        cfg.retirement_settings.contrib_ira = dec!(7500);
        cfg.retirement_settings.contrib_ira_type = "flat".into();
        cfg.retirement_settings.contrib_ira_freq = "yearly".into();
        cfg.retirement_settings.ira_match_rate = dec!(3);

        let res = calculate_budget(&mut cfg, "2026-10-05");
        assert_eq!(res.ira_match_annual, dec!(225.00));
        // Over 2 years at 0% return: 2 * (7500 + 225) = 15450
        assert_eq!(res.retirement.fv_ira, dec!(15450.00));
        let last = res.retirement.timeline.last().unwrap();
        assert_eq!(last.ira_contrib, dec!(15000.00));
        assert_eq!(last.ira_match, dec!(450.00));
    }
}
