use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxRateRequest {
    pub tax_year: String,
    pub yearly_salary: f64,
    #[serde(default)]
    pub pretax_annual: f64,
    #[serde(default = "default_filing_status")]
    pub filing_status: String,
    #[serde(default = "default_state")]
    pub state_code: String,
    #[serde(default = "default_true")]
    pub include_fica: bool,
    #[serde(default)]
    pub local_tax_rate: f64,
}

fn default_filing_status() -> String {
    "single".to_string()
}

fn default_state() -> String {
    "NONE".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxRateEstimate {
    pub requested_year: String,
    pub tax_year_used: String,
    pub is_exact_year: bool,
    pub irs_source: String,
    pub filing_status: String,
    pub standard_deduction: f64,
    pub federal_taxable_income: f64,
    pub federal_tax: f64,
    pub federal_effective_rate: f64,
    pub federal_marginal_rate: f64,
    pub fica_social_security: f64,
    pub fica_medicare: f64,
    pub fica_total: f64,
    pub fica_effective_rate: f64,
    pub ss_wage_base: f64,
    pub state_code: String,
    pub state_name: String,
    pub state_note: String,
    pub state_tax: f64,
    pub state_effective_rate: f64,
    pub local_tax: f64,
    pub local_effective_rate: f64,
    pub total_annual_tax: f64,
    /// Effective rate relative to (yearly_salary - pretax_annual), matching BetterBudget's tax-rate formula.
    pub combined_effective_rate: f64,
    pub supported_years: Vec<String>,
}

struct FederalYearTable {
    year: &'static str,
    irs_source: &'static str,
    ss_wage_base: f64,
    std_single: f64,
    std_mfj: f64,
    std_hoh: f64,
    std_mfs: f64,
    single: &'static [(f64, f64)],
    mfj: &'static [(f64, f64)],
    hoh: &'static [(f64, f64)],
    mfs: &'static [(f64, f64)],
}

const FED_2024: FederalYearTable = FederalYearTable {
    year: "2024",
    irs_source: "IRS Rev. Proc. 2023-34 (Tax Year 2024)",
    ss_wage_base: 168_600.0,
    std_single: 14_600.0,
    std_mfj: 29_200.0,
    std_hoh: 21_900.0,
    std_mfs: 14_600.0,
    single: &[
        (11_600.0, 0.10),
        (47_150.0, 0.12),
        (100_525.0, 0.22),
        (191_950.0, 0.24),
        (243_725.0, 0.32),
        (609_350.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
    mfj: &[
        (23_200.0, 0.10),
        (94_300.0, 0.12),
        (201_050.0, 0.22),
        (383_900.0, 0.24),
        (487_450.0, 0.32),
        (731_200.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
    hoh: &[
        (16_550.0, 0.10),
        (63_100.0, 0.12),
        (100_500.0, 0.22),
        (191_950.0, 0.24),
        (243_700.0, 0.32),
        (609_350.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
    mfs: &[
        (11_600.0, 0.10),
        (47_150.0, 0.12),
        (100_525.0, 0.22),
        (191_950.0, 0.24),
        (243_725.0, 0.32),
        (365_600.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
};

const FED_2025: FederalYearTable = FederalYearTable {
    year: "2025",
    irs_source: "IRS Rev. Proc. 2024-40 (Tax Year 2025)",
    ss_wage_base: 176_100.0,
    std_single: 15_750.0,
    std_mfj: 31_500.0,
    std_hoh: 23_625.0,
    std_mfs: 15_750.0,
    single: &[
        (11_925.0, 0.10),
        (48_475.0, 0.12),
        (103_350.0, 0.22),
        (197_300.0, 0.24),
        (250_525.0, 0.32),
        (626_350.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
    mfj: &[
        (23_850.0, 0.10),
        (96_950.0, 0.12),
        (206_700.0, 0.22),
        (394_600.0, 0.24),
        (501_050.0, 0.32),
        (751_600.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
    hoh: &[
        (17_000.0, 0.10),
        (64_850.0, 0.12),
        (103_350.0, 0.22),
        (197_300.0, 0.24),
        (250_500.0, 0.32),
        (626_350.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
    mfs: &[
        (11_925.0, 0.10),
        (48_475.0, 0.12),
        (103_350.0, 0.22),
        (197_300.0, 0.24),
        (250_525.0, 0.32),
        (375_800.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
};

const FED_2026: FederalYearTable = FederalYearTable {
    year: "2026",
    irs_source: "IRS Rev. Proc. 2025-32 (Tax Year 2026)",
    ss_wage_base: 184_500.0,
    std_single: 16_100.0,
    std_mfj: 32_200.0,
    std_hoh: 24_150.0,
    std_mfs: 16_100.0,
    single: &[
        (12_400.0, 0.10),
        (50_400.0, 0.12),
        (105_700.0, 0.22),
        (201_775.0, 0.24),
        (256_225.0, 0.32),
        (640_600.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
    mfj: &[
        (24_800.0, 0.10),
        (100_800.0, 0.12),
        (211_400.0, 0.22),
        (403_550.0, 0.24),
        (512_450.0, 0.32),
        (768_700.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
    hoh: &[
        (17_700.0, 0.10),
        (67_450.0, 0.12),
        (105_700.0, 0.22),
        (201_750.0, 0.24),
        (256_200.0, 0.32),
        (640_600.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
    mfs: &[
        (12_400.0, 0.10),
        (50_400.0, 0.12),
        (105_700.0, 0.22),
        (201_775.0, 0.24),
        (256_225.0, 0.32),
        (384_350.0, 0.35),
        (f64::INFINITY, 0.37),
    ],
};

fn pick_federal_table(year: &str) -> (&'static FederalYearTable, bool) {
    match year.trim() {
        "2024" => (&FED_2024, true),
        "2025" => (&FED_2025, true),
        "2026" => (&FED_2026, true),
        other => {
            let y = other.parse::<i32>().unwrap_or(2026);
            if y < 2024 {
                (&FED_2024, false)
            } else {
                (&FED_2026, false)
            }
        }
    }
}

fn calc_progressive(taxable: f64, brackets: &[(f64, f64)]) -> (f64, f64) {
    if taxable <= 0.0 {
        return (0.0, brackets.first().map(|b| b.1 * 100.0).unwrap_or(10.0));
    }
    let mut tax = 0.0;
    let mut prev = 0.0;
    let mut marginal = 10.0;
    for &(upper, rate) in brackets {
        if taxable > prev {
            let slice = taxable.min(upper) - prev;
            tax += slice * rate;
            marginal = rate * 100.0;
            prev = upper;
        } else {
            break;
        }
    }
    (tax, marginal)
}

/// Returns (state_name, state_note, estimated_annual_state_tax)
fn estimate_state_tax(state_code: &str, agi: f64, federal_taxable: f64, year: &str) -> (&'static str, String, f64) {
    let code = state_code.trim().to_uppercase();
    let taxable = federal_taxable.max(0.0);
    let gross_adj = agi.max(0.0);
    let is_2024 = year == "2024";
    let is_2025 = year == "2025";

    // Helper for flat-rate states (rate applied to adjusted taxable wages)
    let flat = |name: &'static str, pct: f64| -> (&'static str, String, f64) {
        (name, format!("Flat {pct:.2}%"), taxable * (pct / 100.0))
    };
    // Helper for graduated states (progressive blend between min and top marginal rates)
    let grad = |name: &'static str, min_pct: f64, max_pct: f64, pivot: f64| -> (&'static str, String, f64) {
        let ratio = (taxable / pivot.max(1.0)).clamp(0.0, 1.0);
        let eff_pct = min_pct + (max_pct - min_pct) * ratio.powf(0.65);
        (
            name,
            format!("Graduated {min_pct:.2}%–{max_pct:.2}% (est.)"),
            taxable * (eff_pct / 100.0),
        )
    };

    match code.as_str() {
        "NONE" | "" => ("Federal Only", "No state tax applied".to_string(), 0.0),
        "AK" => ("Alaska", "No state income tax".to_string(), 0.0),
        "FL" => ("Florida", "No state income tax".to_string(), 0.0),
        "NV" => ("Nevada", "No state income tax".to_string(), 0.0),
        "NH" => ("New Hampshire", "No wage income tax".to_string(), 0.0),
        "SD" => ("South Dakota", "No state income tax".to_string(), 0.0),
        "TN" => ("Tennessee", "No state income tax".to_string(), 0.0),
        "TX" => ("Texas", "No state income tax".to_string(), 0.0),
        "WA" => ("Washington", "No wage income tax".to_string(), 0.0),
        "WY" => ("Wyoming", "No state income tax".to_string(), 0.0),

        // Flat-rate states (year-aware where recent statutory drops occurred)
        "AZ" => flat("Arizona", 2.50),
        "CO" => flat("Colorado", if is_2024 { 4.25 } else { 4.40 }),
        "GA" => flat("Georgia", if is_2024 { 5.39 } else if is_2025 { 5.19 } else { 5.19 }),
        "ID" => flat("Idaho", if is_2024 { 5.695 } else { 5.30 }),
        "IL" => ("Illinois", "Flat 4.95%".to_string(), (gross_adj - 2_775.0).max(0.0) * 0.0495),
        "IN" => flat("Indiana", if is_2024 { 3.05 } else if is_2025 { 3.00 } else { 2.95 }),
        "IA" => flat("Iowa", if is_2024 { 5.00 } else { 3.80 }),
        "KY" => flat("Kentucky", if is_2024 || is_2025 { 4.00 } else { 3.50 }),
        "LA" => flat("Louisiana", if is_2024 { 3.50 } else { 3.00 }),
        "MA" => ("Massachusetts", "Flat 5.00% (+4% > $1M)".to_string(), taxable * 0.05 + (taxable - 1_000_000.0).max(0.0) * 0.04),
        "MI" => ("Michigan", "Flat 4.25%".to_string(), (gross_adj - 5_600.0).max(0.0) * 0.0425),
        "MS" => flat("Mississippi", if is_2024 { 4.70 } else if is_2025 { 4.40 } else { 4.00 }),
        "NC" => flat("North Carolina", if is_2024 { 4.50 } else if is_2025 { 4.25 } else { 3.99 }),
        "PA" => ("Pennsylvania", "Flat 3.07% (gross)".to_string(), gross_adj * 0.0307),
        "UT" => ("Utah", if is_2024 { "Flat 4.55%".to_string() } else { "Flat 4.45%".to_string() }, gross_adj * if is_2024 { 0.0455 } else { 0.0445 }),

        // Graduated-rate states + DC
        "AL" => grad("Alabama", 2.00, 5.00, 50_000.0),
        "AR" => grad("Arkansas", 2.00, 3.90, 80_000.0),
        "CA" => grad("California", 1.00, 12.30, 350_000.0),
        "CT" => grad("Connecticut", 2.00, 6.99, 250_000.0),
        "DE" => grad("Delaware", 2.20, 6.60, 100_000.0),
        "DC" => grad("District of Columbia", 4.00, 10.75, 300_000.0),
        "HI" => grad("Hawaii", 1.40, 11.00, 220_000.0),
        "KS" => grad("Kansas", 3.10, 5.58, 90_000.0),
        "ME" => grad("Maine", 5.80, 7.15, 110_000.0),
        "MD" => grad("Maryland", 2.00, 5.75, 150_000.0),
        "MN" => grad("Minnesota", 5.35, 9.85, 220_000.0),
        "MO" => grad("Missouri", 2.00, 4.70, 80_000.0),
        "MT" => grad("Montana", 4.70, 5.90, 90_000.0),
        "NE" => grad("Nebraska", 2.46, 5.20, 100_000.0),
        "NJ" => grad("New Jersey", 1.40, 10.75, 350_000.0),
        "NM" => grad("New Mexico", 1.90, 5.90, 180_000.0),
        "NY" => grad("New York", 4.00, 10.90, 350_000.0),
        "ND" => grad("North Dakota", 1.10, 2.50, 220_000.0),
        "OH" => grad("Ohio", 0.00, 3.50, 120_000.0),
        "OK" => grad("Oklahoma", 0.25, 4.75, 75_000.0),
        "OR" => grad("Oregon", 4.75, 9.90, 160_000.0),
        "RI" => grad("Rhode Island", 3.75, 5.99, 180_000.0),
        "SC" => grad("South Carolina", 0.00, 6.20, 90_000.0),
        "VT" => grad("Vermont", 3.35, 8.75, 220_000.0),
        "VA" => grad("Virginia", 2.00, 5.75, 90_000.0),
        "WV" => grad("West Virginia", 2.36, 5.12, 95_000.0),
        "WI" => grad("Wisconsin", 3.50, 7.65, 240_000.0),
        _ => ("Custom / Unknown", "No state tax applied".to_string(), 0.0),
    }
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

pub fn estimate_tax_rates(req: &TaxRateRequest) -> TaxRateEstimate {
    let salary = req.yearly_salary.max(0.0);
    let pretax = req.pretax_annual.clamp(0.0, salary);
    let agi = (salary - pretax).max(0.0);

    let (table, is_exact_year) = pick_federal_table(&req.tax_year);
    let status = req.filing_status.trim().to_lowercase();
    let (std_ded, brackets, addl_med_thresh) = match status.as_str() {
        "mfj" => (table.std_mfj, table.mfj, 250_000.0),
        "hoh" => (table.std_hoh, table.hoh, 200_000.0),
        "mfs" => (table.std_mfs, table.mfs, 125_000.0),
        _ => (table.std_single, table.single, 200_000.0),
    };

    let fed_taxable = (agi - std_ded).max(0.0);
    let (fed_tax, fed_marginal) = calc_progressive(fed_taxable, brackets);

    // FICA applies to gross wages (Social Security capped at wage base; Medicare uncapped + 0.9% over threshold)
    let (fica_ss, fica_med) = if req.include_fica && salary > 0.0 {
        let ss = salary.min(table.ss_wage_base) * 0.062;
        let med = salary * 0.0145 + (salary - addl_med_thresh).max(0.0) * 0.009;
        (ss, med)
    } else {
        (0.0, 0.0)
    };
    let fica_total = fica_ss + fica_med;

    let (state_name, state_note, state_tax) =
        estimate_state_tax(&req.state_code, agi, fed_taxable, table.year);

    let local_pct = req.local_tax_rate.clamp(0.0, 20.0);
    let local_tax = agi * (local_pct / 100.0);

    let total_tax = fed_tax + fica_total + state_tax + local_tax;
    let denom = if agi > 0.0 { agi } else { salary };
    let pct_of = |amt: f64| if denom > 0.0 { round3((amt / denom) * 100.0) } else { 0.0 };

    TaxRateEstimate {
        requested_year: req.tax_year.clone(),
        tax_year_used: table.year.to_string(),
        is_exact_year,
        irs_source: table.irs_source.to_string(),
        filing_status: status,
        standard_deduction: round2(std_ded),
        federal_taxable_income: round2(fed_taxable),
        federal_tax: round2(fed_tax),
        federal_effective_rate: pct_of(fed_tax),
        federal_marginal_rate: fed_marginal,
        fica_social_security: round2(fica_ss),
        fica_medicare: round2(fica_med),
        fica_total: round2(fica_total),
        fica_effective_rate: pct_of(fica_total),
        ss_wage_base: table.ss_wage_base,
        state_code: req.state_code.trim().to_uppercase(),
        state_name: state_name.to_string(),
        state_note,
        state_tax: round2(state_tax),
        state_effective_rate: pct_of(state_tax),
        local_tax: round2(local_tax),
        local_effective_rate: round3(local_pct),
        total_annual_tax: round2(total_tax),
        combined_effective_rate: pct_of(total_tax),
        supported_years: vec!["2024".into(), "2025".into(), "2026".into()],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_2026_single_federal_and_fica() {
        let req = TaxRateRequest {
            tax_year: "2026".into(),
            yearly_salary: 66_500.0,
            pretax_annual: 0.0,
            filing_status: "single".into(),
            state_code: "TX".into(),
            include_fica: true,
            local_tax_rate: 0.0,
        };
        let est = estimate_tax_rates(&req);
        assert!(est.is_exact_year);
        assert_eq!(est.standard_deduction, 16_100.0);
        assert_eq!(est.federal_taxable_income, 50_400.0);
        // 12,400 * 10% + (50,400 - 12,400) * 12% = 1,240 + 4,560 = 5,800
        assert_eq!(est.federal_tax, 5_800.0);
        assert_eq!(est.federal_marginal_rate, 12.0);
        assert_eq!(est.state_tax, 0.0);
        assert_eq!(est.fica_total, round2(66_500.0 * 0.0765));
    }

    #[test]
    fn test_2025_ss_wage_cap_and_flat_state() {
        let req = TaxRateRequest {
            tax_year: "2025".into(),
            yearly_salary: 200_000.0,
            pretax_annual: 10_000.0,
            filing_status: "mfj".into(),
            state_code: "UT".into(),
            include_fica: true,
            local_tax_rate: 0.0,
        };
        let est = estimate_tax_rates(&req);
        assert!(est.is_exact_year);
        assert_eq!(est.ss_wage_base, 176_100.0);
        assert_eq!(est.fica_social_security, round2(176_100.0 * 0.062));
        assert!(est.state_tax > 0.0);
    }
}
