use chrono::Local;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashMap;
use uuid::Uuid;

pub fn today_iso() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

pub fn current_year_str() -> String {
    Local::now().format("%Y").to_string()
}

pub fn new_id(prefix: &str) -> String {
    let short = &Uuid::new_v4().simple().to_string()[..8];
    if prefix.is_empty() {
        short.to_string()
    } else {
        format!("{prefix}_{short}")
    }
}

/// Deserializes a Decimal from a JSON number, string, or null (defaulting to 0).
fn de_decimal_or_zero<'de, D>(deserializer: D) -> Result<Decimal, D::Error>
where
    D: Deserializer<'de>,
{
    let opt = Option::<serde_json::Value>::deserialize(deserializer)?;
    match opt {
        None | Some(serde_json::Value::Null) => Ok(Decimal::ZERO),
        Some(serde_json::Value::Number(n)) => {
            if let Some(i) = n.as_i64() {
                Ok(Decimal::from(i))
            } else if let Some(u) = n.as_u64() {
                Ok(Decimal::from(u))
            } else if let Some(f) = n.as_f64() {
                Ok(Decimal::try_from(f).unwrap_or(Decimal::ZERO))
            } else {
                Ok(Decimal::ZERO)
            }
        }
        Some(serde_json::Value::String(s)) => {
            Ok(s.trim().parse::<Decimal>().unwrap_or(Decimal::ZERO))
        }
        _ => Ok(Decimal::ZERO),
    }
}

fn de_string_or_empty<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let opt = Option::<String>::deserialize(deserializer)?;
    Ok(opt.unwrap_or_default())
}

fn de_u32_or_one<'de, D>(deserializer: D) -> Result<u32, D::Error>
where
    D: Deserializer<'de>,
{
    let opt = Option::<u32>::deserialize(deserializer)?;
    Ok(opt.unwrap_or(1))
}

fn default_one_u32() -> u32 {
    1
}

fn default_401k_limit() -> Decimal {
    dec!(24500)
}

fn default_ira_limit() -> Decimal {
    dec!(7500)
}

fn default_dark() -> String {
    "dark".to_string()
}

fn default_accent() -> String {
    "#6366f1".to_string()
}

fn default_tab() -> String {
    "overview".to_string()
}

fn default_percentage() -> String {
    "percentage".to_string()
}

fn default_flat() -> String {
    "flat".to_string()
}

fn default_traditional() -> String {
    "traditional".to_string()
}

fn default_other() -> String {
    "other".to_string()
}

fn default_monthly() -> String {
    "monthly".to_string()
}

fn default_yearly() -> String {
    "yearly".to_string()
}

fn default_age_30() -> i32 {
    30
}

fn default_age_65() -> i32 {
    65
}

fn default_return_rate() -> Decimal {
    dec!(7)
}

fn default_match_limit() -> Decimal {
    dec!(3)
}

fn default_match_rate() -> Decimal {
    dec!(100)
}

fn default_salary_growth() -> Decimal {
    dec!(2)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct IncomeData {
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub yearly_salary: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub fixed_monthly_stipend: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub tax_rate: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContributionData {
    #[serde(rename = "type", default = "default_flat")]
    pub contrib_type: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub value: Decimal,
}

impl Default for ContributionData {
    fn default() -> Self {
        Self {
            contrib_type: "flat".to_string(),
            value: Decimal::ZERO,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IraLumpSumItem {
    #[serde(default = "default_lump_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub date: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub amount: Decimal,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub note: String,
    #[serde(default = "current_year_str")]
    pub tax_year: String,
}

fn default_lump_id() -> String {
    new_id("ira")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetirementData {
    #[serde(rename = "type", default = "default_percentage")]
    pub contrib_type: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub value: Decimal,
    #[serde(default = "default_traditional")]
    pub tax_category: String,
    #[serde(default)]
    pub lumpsums: Vec<IraLumpSumItem>,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub match_rate: Decimal,
}

impl Default for RetirementData {
    fn default() -> Self {
        Self {
            contrib_type: "percentage".to_string(),
            value: Decimal::ZERO,
            tax_category: "traditional".to_string(),
            lumpsums: Vec::new(),
            match_rate: Decimal::ZERO,
        }
    }
}

fn default_ded_id() -> String {
    new_id("ded")
}

fn default_pretax() -> String {
    "pretax".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthlyDeductionItem {
    #[serde(default = "default_ded_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub amount: Decimal,
    #[serde(default = "default_pretax")]
    pub tax_treatment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeductionsData {
    #[serde(rename = "401k", default)]
    pub retirement_401k: RetirementData,
    #[serde(default)]
    pub ira: RetirementData,
    #[serde(default)]
    pub savings: ContributionData,
    #[serde(default)]
    pub monthly_deductions: Vec<MonthlyDeductionItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseItem {
    #[serde(default = "default_exp_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub amount: Decimal,
    #[serde(default)]
    pub due_day: Option<u32>,
    #[serde(default)]
    pub renewal_month: Option<u32>,
    #[serde(default)]
    pub tags: Vec<String>,
}

fn default_exp_id() -> String {
    new_id("exp")
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExpensesData {
    #[serde(default)]
    pub needs: Vec<ExpenseItem>,
    #[serde(default)]
    pub wants: Vec<ExpenseItem>,
    #[serde(default)]
    pub debts: Vec<ExpenseItem>,
    #[serde(default)]
    pub yearly: Vec<ExpenseItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LimitItem {
    #[serde(
        rename = "401k",
        default = "default_401k_limit",
        deserialize_with = "de_decimal_or_zero"
    )]
    pub retirement_401k: Decimal,
    #[serde(
        default = "default_ira_limit",
        deserialize_with = "de_decimal_or_zero"
    )]
    pub ira: Decimal,
}

impl Default for LimitItem {
    fn default() -> Self {
        Self {
            retirement_401k: default_401k_limit(),
            ira: default_ira_limit(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountHistory {
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub date: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub balance: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountItem {
    #[serde(default = "default_acc_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub tag: String,
    #[serde(default)]
    pub expect_tax_doc: bool,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub tax_doc_year: String,
    #[serde(default)]
    pub history: Vec<AccountHistory>,
}

fn default_acc_id() -> String {
    new_id("acc")
}

impl AccountItem {
    #[allow(dead_code)]
    pub fn latest_balance(&self) -> Decimal {
        self.history
            .iter()
            .max_by(|a, b| a.date.cmp(&b.date))
            .map(|h| h.balance)
            .unwrap_or(Decimal::ZERO)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditCardItem {
    #[serde(default = "default_cc_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub tag: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub balance: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub credit_limit: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub apr: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub min_payment: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavingsGoal {
    #[serde(default = "default_goal_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub target_amount: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub current_amount: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub monthly_contribution: Decimal,
}

fn default_goal_id() -> String {
    new_id("goal")
}

fn default_cc_id() -> String {
    new_id("cc")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PcComponentItem {
    #[serde(default = "default_comp_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub price: Decimal,
}

fn default_comp_id() -> String {
    new_id("cmp")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardPriceHistoryEntry {
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub date: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub price: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhysicalAssetItem {
    #[serde(default = "default_ast_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub value: Decimal,
    #[serde(default)]
    pub image_urls: Vec<String>,
    #[serde(default)]
    pub drive_image_urls: Vec<String>,
    #[serde(default)]
    pub card_set: Option<String>,
    #[serde(default)]
    pub card_number: Option<String>,
    #[serde(default)]
    pub rarity: Option<String>,
    #[serde(default)]
    pub variance: Option<String>,
    #[serde(default)]
    pub condition: Option<String>,
    #[serde(default)]
    pub grade: Option<String>,
    #[serde(default = "default_one_u32", deserialize_with = "de_u32_or_one")]
    pub quantity: u32,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub market_price: Decimal,
    #[serde(default)]
    pub components: Vec<PcComponentItem>,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub serial_number: String,
    #[serde(default)]
    pub accessories: Vec<PcComponentItem>,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub base_price: Decimal,
    #[serde(default)]
    pub enable_parts_list: bool,
    #[serde(default)]
    pub enable_accessories_list: bool,
    #[serde(default)]
    pub enable_card_details: bool,
    #[serde(default)]
    pub is_graded_card: bool,
    #[serde(default)]
    pub enable_serial_number: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub price_history: Vec<CardPriceHistoryEntry>,
}

fn default_ast_id() -> String {
    new_id("ast")
}

impl Default for PhysicalAssetItem {
    fn default() -> Self {
        Self {
            id: default_ast_id(),
            name: String::new(),
            value: Decimal::ZERO,
            image_urls: Vec::new(),
            drive_image_urls: Vec::new(),
            card_set: None,
            card_number: None,
            rarity: None,
            variance: None,
            condition: None,
            grade: None,
            quantity: 1,
            market_price: Decimal::ZERO,
            components: Vec::new(),
            serial_number: String::new(),
            accessories: Vec::new(),
            base_price: Decimal::ZERO,
            enable_parts_list: false,
            enable_accessories_list: false,
            enable_card_details: false,
            is_graded_card: false,
            enable_serial_number: false,
            tags: Vec::new(),
            price_history: Vec::new(),
        }
    }
}

impl PhysicalAssetItem {
    /// Recomputes `value` when the item is a PC build (has components),
    /// firearm (has base_price or accessories), or trading card (has market_price > 0 & card metadata).
    #[allow(dead_code)]
    pub fn sync_derived_value(&mut self) {
        if !self.components.is_empty() {
            self.value = self.components.iter().map(|c| c.price).sum();
        } else if !self.accessories.is_empty() || self.base_price > Decimal::ZERO {
            let acc_sum: Decimal = self.accessories.iter().map(|a| a.price).sum();
            self.value = self.base_price + acc_sum;
        } else if self.market_price > Decimal::ZERO && self.quantity > 0 {
            self.value = self.market_price * Decimal::from(self.quantity);
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhysicalAssetSubCategory {
    #[serde(default = "default_sub_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default)]
    pub collapsed: bool,
    #[serde(default)]
    pub items: Vec<PhysicalAssetItem>,
}

fn default_sub_id() -> String {
    new_id("sub")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhysicalAssetCategory {
    #[serde(default = "default_cat_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default)]
    pub collapsed: bool,
    #[serde(default)]
    pub items: Vec<PhysicalAssetItem>,
    #[serde(default)]
    pub subcategories: Vec<PhysicalAssetSubCategory>,
}

fn default_cat_id() -> String {
    new_id("cat")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetWorthSnapshot {
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub date: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub net_worth: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub liquid: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub assets: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub debt: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseItem {
    #[serde(default = "default_pur_id")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub name: String,
    #[serde(default = "default_other", deserialize_with = "de_string_or_empty")]
    pub category: String,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub order_number: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub purchase_price: Decimal,
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub order_date: String,
    #[serde(default)]
    pub image_urls: Vec<String>,
    #[serde(default)]
    pub drive_image_urls: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

fn default_pur_id() -> String {
    new_id("pur")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetirementProjectionSettings {
    #[serde(default = "default_age_30")]
    pub current_age: i32,
    #[serde(default = "default_age_65")]
    pub retirement_age: i32,
    #[serde(
        default = "default_return_rate",
        deserialize_with = "de_decimal_or_zero"
    )]
    pub annual_return_rate_401k: Decimal,
    #[serde(
        default = "default_return_rate",
        deserialize_with = "de_decimal_or_zero"
    )]
    pub annual_return_rate_ira: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub current_401k_balance: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub current_ira_balance: Decimal,
    #[serde(
        default = "default_match_limit",
        deserialize_with = "de_decimal_or_zero"
    )]
    pub employer_match_limit: Decimal,
    #[serde(
        default = "default_match_rate",
        deserialize_with = "de_decimal_or_zero"
    )]
    pub employer_match_rate: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub ira_match_rate: Decimal,
    #[serde(default)]
    pub enable_salary_growth: bool,
    #[serde(
        default = "default_salary_growth",
        deserialize_with = "de_decimal_or_zero"
    )]
    pub salary_growth_rate: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub current_salary: Decimal,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub contrib_401k: Decimal,
    #[serde(default = "default_percentage")]
    pub contrib_401k_type: String,
    #[serde(default = "default_monthly")]
    pub contrib_401k_freq: String,
    #[serde(default, deserialize_with = "de_decimal_or_zero")]
    pub contrib_ira: Decimal,
    #[serde(default = "default_flat")]
    pub contrib_ira_type: String,
    #[serde(default = "default_yearly")]
    pub contrib_ira_freq: String,
}

impl Default for RetirementProjectionSettings {
    fn default() -> Self {
        Self {
            current_age: 30,
            retirement_age: 65,
            annual_return_rate_401k: dec!(7),
            annual_return_rate_ira: dec!(7),
            current_401k_balance: Decimal::ZERO,
            current_ira_balance: Decimal::ZERO,
            employer_match_limit: dec!(3),
            employer_match_rate: dec!(100),
            ira_match_rate: Decimal::ZERO,
            enable_salary_growth: false,
            salary_growth_rate: dec!(2),
            current_salary: Decimal::ZERO,
            contrib_401k: Decimal::ZERO,
            contrib_401k_type: "percentage".to_string(),
            contrib_401k_freq: "monthly".to_string(),
            contrib_ira: Decimal::ZERO,
            contrib_ira_type: "flat".to_string(),
            contrib_ira_freq: "yearly".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiPreferences {
    #[serde(default = "default_dark")]
    pub theme: String,
    #[serde(default = "default_accent")]
    pub accent: String,
    #[serde(default = "default_tab")]
    pub default_tab: String,
    #[serde(default)]
    pub auto_lock_timer: u32,
}

impl Default for UiPreferences {
    fn default() -> Self {
        Self {
            theme: default_dark(),
            accent: default_accent(),
            default_tab: default_tab(),
            auto_lock_timer: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DriveFolders {
    #[serde(default, deserialize_with = "de_string_or_empty")]
    pub main_folder: String,
    #[serde(rename = "json", default, deserialize_with = "de_string_or_empty")]
    pub json_folder: String,
    #[serde(rename = "csv", default, deserialize_with = "de_string_or_empty")]
    pub csv_folder: String,
    #[serde(rename = "images", default, deserialize_with = "de_string_or_empty")]
    pub images_folder: String,
    #[serde(rename = "sheets", default, deserialize_with = "de_string_or_empty")]
    pub sheets_folder: String,
}

impl DriveFolders {
    pub fn effective_folder_id(&self, fallback_key: &str) -> Option<&str> {
        let main = self.main_folder.trim();
        if !main.is_empty() {
            return Some(main);
        }
        let fb = match fallback_key {
            "json" => self.json_folder.trim(),
            "csv" => self.csv_folder.trim(),
            "images" => self.images_folder.trim(),
            "sheets" => self.sheets_folder.trim(),
            _ => "",
        };
        if fb.is_empty() {
            None
        } else {
            Some(fb)
        }
    }
}

/// Supports both per-year `HashMap<String, LimitItem>` and legacy flat `{ "401k": 24500, "ira": 7500 }`.
fn de_limits_compat<'de, D>(deserializer: D) -> Result<HashMap<String, LimitItem>, D::Error>
where
    D: Deserializer<'de>,
{
    let val = Option::<serde_json::Value>::deserialize(deserializer)?;
    let Some(serde_json::Value::Object(map)) = val else {
        return Ok(HashMap::new());
    };

    // Detect legacy flat format: top-level key "401k" is a number, not an object
    if let Some(v) = map.get("401k") {
        if !v.is_object() {
            let item: LimitItem =
                serde_json::from_value(serde_json::Value::Object(map)).unwrap_or_default();
            let mut out = HashMap::new();
            out.insert(current_year_str(), item);
            return Ok(out);
        }
    }

    let mut out = HashMap::new();
    for (year, v) in map {
        if let Ok(item) = serde_json::from_value::<LimitItem>(v) {
            out.insert(year, item);
        }
    }
    Ok(out)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetConfig {
    #[serde(default)]
    pub ui_preferences: UiPreferences,
    #[serde(default)]
    pub drive_folders: DriveFolders,
    #[serde(default = "current_year_str")]
    pub active_year: String,
    #[serde(default)]
    pub income: IncomeData,
    #[serde(default)]
    pub deductions: DeductionsData,
    #[serde(default)]
    pub expenses: ExpensesData,
    #[serde(default, deserialize_with = "de_limits_compat")]
    pub limits: HashMap<String, LimitItem>,
    #[serde(default)]
    pub accounts: Vec<AccountItem>,
    #[serde(default)]
    pub credit_cards: Vec<CreditCardItem>,
    #[serde(default, alias = "physical_assets")]
    pub physical_assets: Vec<PhysicalAssetCategory>,
    #[serde(default)]
    pub net_worth_history: Vec<NetWorthSnapshot>,
    #[serde(default)]
    pub purchases: Vec<PurchaseItem>,
    #[serde(default)]
    pub savings_goals: Vec<SavingsGoal>,
    #[serde(default)]
    pub retirement_settings: RetirementProjectionSettings,
}

impl Default for BudgetConfig {
    fn default() -> Self {
        let yr = current_year_str();
        let mut limits = HashMap::new();
        limits.insert(yr.clone(), LimitItem::default());
        Self {
            ui_preferences: UiPreferences::default(),
            drive_folders: DriveFolders::default(),
            active_year: yr,
            income: IncomeData::default(),
            deductions: DeductionsData::default(),
            expenses: ExpensesData::default(),
            limits,
            accounts: Vec::new(),
            credit_cards: Vec::new(),
            physical_assets: Vec::new(),
            net_worth_history: Vec::new(),
            purchases: Vec::new(),
            savings_goals: Vec::new(),
            retirement_settings: RetirementProjectionSettings::default(),
        }
    }
}
