use chrono::{Datelike, Local};
use regex::Regex;
use serde::Serialize;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedPdfTransaction {
    pub date: String,
    pub description: String,
    pub amount: f64,
    pub raw_line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfStatementResult {
    pub transactions: Vec<ParsedPdfTransaction>,
    pub detected_year: i32,
    pub spans_year_boundary: bool,
    pub raw_text_preview: String,
    pub raw_lines: Vec<String>,
    pub total_lines: usize,
}

fn month_name_to_num(s: &str) -> Option<u32> {
    match s.to_ascii_lowercase().as_str() {
        "jan" | "january" => Some(1),
        "feb" | "february" => Some(2),
        "mar" | "march" => Some(3),
        "apr" | "april" => Some(4),
        "may" => Some(5),
        "jun" | "june" => Some(6),
        "jul" | "july" => Some(7),
        "aug" | "august" => Some(8),
        "sep" | "sept" | "september" => Some(9),
        "oct" | "october" => Some(10),
        "nov" | "november" => Some(11),
        "dec" | "december" => Some(12),
        _ => None,
    }
}

fn detect_statement_year(text: &str) -> (i32, bool) {
    static RE_YEAR: OnceLock<Regex> = OnceLock::new();
    let re = RE_YEAR.get_or_init(|| Regex::new(r"\b(20[1-3]\d)\b").unwrap());
    let current_year = Local::now().year();
    let head: String = text.chars().take(4000).collect();

    let mut counts: std::collections::HashMap<i32, usize> = std::collections::HashMap::new();
    for cap in re.captures_iter(&head) {
        if let Ok(y) = cap[1].parse::<i32>() {
            // Never pick a future year (e.g., Payment Due Date 01/05/2027 or card expiration)
            if y <= current_year {
                *counts.entry(y).or_insert(0) += 1;
            }
        }
    }
    if counts.is_empty() {
        return (current_year, false);
    }
    // Prefer the most frequent year <= current_year (tie-break: more recent year)
    let best_year = counts
        .iter()
        .max_by_key(|&(y, c)| (*c, *y))
        .map(|(&y, _)| y)
        .unwrap_or(current_year);
    let has_prev = counts.contains_key(&(best_year - 1));
    (best_year, has_prev)
}

fn parse_amount_token(tok: &str) -> Option<f64> {
    let mut s = tok.trim().to_string();
    let mut neg = false;
    if s.starts_with('(') && s.ends_with(')') {
        neg = true;
        s = s[1..s.len() - 1].to_string();
    }
    if s.ends_with('-') {
        neg = true;
        s.pop();
    }
    if s.starts_with('-') {
        neg = true;
        s.remove(0);
    } else if s.starts_with('+') {
        s.remove(0);
    }
    let cleaned = s.replace(['$', ',', ' '], "");
    let val: f64 = cleaned.parse().ok()?;
    if !val.is_finite() {
        return None;
    }
    Some(if neg { -val.abs() } else { val })
}

fn is_summary_noise(desc: &str) -> bool {
    let lower = desc.to_ascii_lowercase();
    const NOISE: &[&str] = &[
        "previous balance",
        "beginning balance",
        "ending balance",
        "new balance",
        "statement balance",
        "minimum payment",
        "total fees",
        "total interest",
        "total purchases",
        "total payments",
        "total credits",
        "total debits",
        "total withdrawals",
        "total deposits",
        "credit limit",
        "available credit",
        "account summary",
        "page ",
    ];
    NOISE.iter().any(|n| lower.contains(n))
}

fn normalize_year(raw_y: &str, default_year: i32, month: u32, spans_year_boundary: bool) -> i32 {
    if !raw_y.is_empty() {
        if let Ok(mut y) = raw_y.parse::<i32>() {
            if y < 100 {
                y += if y >= 70 { 1900 } else { 2000 };
            }
            return y;
        }
    }
    if spans_year_boundary && month == 12 {
        default_year - 1
    } else {
        default_year
    }
}

fn detect_section_kind(line: &str) -> Option<bool> {
    let lower = line.trim().to_ascii_lowercase();
    if lower.is_empty() || lower.len() > 70 {
        return None;
    }
    const CREDIT_HEADERS: &[&str] = &[
        "deposits and other credits",
        "deposits & other credits",
        "deposits and credits",
        "deposits & credits",
        "deposits/credits",
        "payments and credits",
        "payments & credits",
        "payments and other credits",
        "electronic deposits",
        "other credits",
        "additions",
    ];
    if CREDIT_HEADERS.iter().any(|h| lower.contains(h))
        || lower == "deposits"
        || lower == "credits"
        || lower == "payments"
    {
        return Some(true);
    }
    const DEBIT_HEADERS: &[&str] = &[
        "withdrawals and other debits",
        "withdrawals & other debits",
        "withdrawals and debits",
        "withdrawals & debits",
        "checks and other debits",
        "electronic withdrawals",
        "other debits",
        "purchases and adjustments",
        "new charges",
        "subtractions",
    ];
    if DEBIT_HEADERS.iter().any(|h| lower.contains(h))
        || lower == "withdrawals"
        || lower == "debits"
        || lower == "purchases"
        || lower == "checks"
    {
        return Some(false);
    }
    None
}

pub fn parse_statement_text(text: &str) -> PdfStatementResult {
    static RE_NUM_DATE: OnceLock<Regex> = OnceLock::new();
    static RE_MON_DATE: OnceLock<Regex> = OnceLock::new();
    static RE_SECOND_DATE: OnceLock<Regex> = OnceLock::new();
    static RE_AMOUNT: OnceLock<Regex> = OnceLock::new();

    // Start-of-line numeric date: MM/DD or MM/DD/YY or MM/DD/YYYY (allows glued text like 11/30/2026PAYPAL)
    let re_num = RE_NUM_DATE.get_or_init(|| {
        Regex::new(r"^\s*(\d{1,2})[/\-](\d{1,2})(?:[/\-](\d{4}|\d{2}))?(?:\s+|[ \t]*([A-Za-z].*)|(.+))$").unwrap()
    });
    // Start-of-line month-name date: Jan 15(, 2026)
    let re_mon = RE_MON_DATE.get_or_init(|| {
        Regex::new(r"(?i)^\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(\d{4}|\d{2}))?\s*(.+)$").unwrap()
    });
    // Optional posting date right after transaction date (e.g. "12/02  12/03  AMAZON...")
    let re_second_date = RE_SECOND_DATE.get_or_init(|| {
        Regex::new(r"^(?:\d{1,2}[/\-]\d{1,2}(?:[/\-](?:\d{4}|\d{2}))?|(?:(?i)Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*(?:\d{4}|\d{2}))?)\s*(.+)$").unwrap()
    });
    // Currency/decimal amount tokens (allows space-separated or glued '$' before amount)
    let re_amt = RE_AMOUNT.get_or_init(|| {
        Regex::new(r"(?:(?:^|\s)(\(?[+\-]?\$?\d{1,3}(?:,\d{3})*\.\d{2}-?\)?)|(\$\d{1,3}(?:,\d{3})*\.\d{2}-?))(?:\s|$)").unwrap()
    });

    let (detected_year, spans_boundary) = detect_statement_year(text);
    let lines: Vec<&str> = text.lines().collect();
    let mut transactions: Vec<ParsedPdfTransaction> = Vec::new();
    let mut in_credit_section = false;

    for raw_line in &lines {
        let line = raw_line.trim();
        if line.len() < 4 {
            continue;
        }
        if let Some(is_credit) = detect_section_kind(line) {
            in_credit_section = is_credit;
            continue;
        }
        if line.len() < 8 {
            continue;
        }

        let (month, day, year_str, rest) = if let Some(c) = re_num.captures(line) {
            let m: u32 = c[1].parse().unwrap_or(0);
            let d: u32 = c[2].parse().unwrap_or(0);
            let y = c.get(3).map(|m| m.as_str()).unwrap_or("");
            let r = c
                .get(4)
                .or_else(|| c.get(5))
                .map(|m| m.as_str())
                .unwrap_or("")
                .trim();
            (m, d, y, r)
        } else if let Some(c) = re_mon.captures(line) {
            let m = month_name_to_num(&c[1]).unwrap_or(0);
            let d: u32 = c[2].parse().unwrap_or(0);
            let y = c.get(3).map(|m| m.as_str()).unwrap_or("");
            let r = c.get(4).map(|m| m.as_str()).unwrap_or("").trim();
            (m, d, y, r)
        } else {
            continue;
        };

        if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
            continue;
        }

        // Strip optional second (posting) date from the front of `rest`
        let body = if let Some(c2) = re_second_date.captures(rest) {
            c2.get(1).map(|m| m.as_str()).unwrap_or(rest).trim()
        } else {
            rest
        };

        // Find all monetary tokens in `body`
        let matches: Vec<(usize, &str)> = re_amt
            .captures_iter(body)
            .filter_map(|c| {
                let m = c.get(1).or_else(|| c.get(2))?;
                Some((m.start(), m.as_str()))
            })
            .collect();

        if matches.is_empty() {
            continue;
        }

        // If 2+ monetary tokens appear at the end of a checking line (Amount + Running Balance),
        // pick the second-to-last token as the transaction amount; otherwise pick the last token.
        let (amt_pos, amt_tok) = if matches.len() >= 2 {
            matches[matches.len() - 2]
        } else {
            matches[matches.len() - 1]
        };

        let Some(mut amount) = parse_amount_token(amt_tok) else {
            continue;
        };
        if in_credit_section && amount > 0.0 {
            amount = -amount.abs();
        }

        let desc_raw = body[..amt_pos].trim();
        // Collapse repeated whitespace
        let description: String = desc_raw.split_whitespace().collect::<Vec<_>>().join(" ");
        if description.len() < 2 || is_summary_noise(&description) {
            continue;
        }

        let year = normalize_year(year_str, detected_year, month, spans_boundary);
        let date = format!("{year:04}-{month:02}-{day:02}");

        transactions.push(ParsedPdfTransaction {
            date,
            description,
            amount,
            raw_line: line.to_string(),
        });
    }

    let preview: String = text.chars().take(6000).collect();
    let raw_lines: Vec<String> = lines
        .iter()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .take(4000)
        .collect();
    PdfStatementResult {
        transactions,
        detected_year,
        spans_year_boundary: spans_boundary,
        raw_text_preview: preview,
        raw_lines,
        total_lines: lines.len(),
    }
}

pub fn parse_pdf_bytes(bytes: &[u8]) -> Result<PdfStatementResult, String> {
    if bytes.is_empty() {
        return Err("PDF file is empty.".into());
    }
    let extracted = std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(bytes))
        .map_err(|_| "PDF parser encountered an unsupported or malformed PDF structure.".to_string())?
        .map_err(|e| format!("Failed to extract text from PDF: {e}"))?;

    if extracted.trim().is_empty() {
        return Err(
            "No selectable text found in this PDF. It may be a scanned image PDF rather than a digital statement."
                .into(),
        );
    }

    Ok(parse_statement_text(&extracted))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_chase_and_capone_formats() {
        let sample = r#"
Statement Period: 12/15/2025 - 01/14/2026
Previous Balance $1,200.00
12/18  WHOLE FOODS MARKET #102  $84.23
12/29  12/30  AMAZON.COM*AB12CD  45.99
Jan 04  NETFLIX.COM  15.49
01/08/26  TARGET 000123  -12.50
01/10  CHECKING DEBIT COFFEE SHOP  -6.75  1,420.10
New Balance $1,333.21
"#;
        let res = parse_statement_text(sample);
        assert_eq!(res.detected_year, 2026);
        assert_eq!(res.transactions.len(), 5);
        assert_eq!(res.transactions[0].date, "2025-12-18");
        assert_eq!(res.transactions[0].description, "WHOLE FOODS MARKET #102");
        assert!((res.transactions[0].amount - 84.23).abs() < 0.001);

        assert_eq!(res.transactions[1].date, "2025-12-29");
        assert_eq!(res.transactions[1].description, "AMAZON.COM*AB12CD");
        assert!((res.transactions[1].amount - 45.99).abs() < 0.001);

        assert_eq!(res.transactions[2].date, "2026-01-04");
        assert_eq!(res.transactions[2].description, "NETFLIX.COM");
        assert!((res.transactions[2].amount - 15.49).abs() < 0.001);

        assert_eq!(res.transactions[3].date, "2026-01-08");
        assert!((res.transactions[3].amount - (-12.50)).abs() < 0.001);

        // Checking line with running balance picks transaction amount (-6.75), not balance (1420.10)
        assert_eq!(res.transactions[4].date, "2026-01-10");
        assert!((res.transactions[4].amount - (-6.75)).abs() < 0.001);
    }

    #[test]
    fn test_glued_pdf_columns_no_space_after_date() {
        let sample = r#"
Other Debits
11/30/2026PAYPAL INST XFER EXAMPLE_USER_A $40.00
12/02/2026PAYPAL INST XFER EXAMPLE_USER_B $1,100.00
12/07/2026PAYPAL INST XFER EXAMPLE_USER_C$40.00
"#;
        let res = parse_statement_text(sample);
        assert_eq!(res.transactions.len(), 3);
        assert_eq!(res.transactions[0].date, "2026-11-30");
        assert_eq!(res.transactions[0].description, "PAYPAL INST XFER EXAMPLE_USER_A");
        assert!((res.transactions[0].amount - 40.00).abs() < 0.001);
        assert_eq!(res.transactions[1].date, "2026-12-02");
        assert!((res.transactions[1].amount - 1100.00).abs() < 0.001);
        assert_eq!(res.transactions[2].description, "PAYPAL INST XFER EXAMPLE_USER_C");
        assert!((res.transactions[2].amount - 40.00).abs() < 0.001);
    }

    #[test]
    fn test_ignores_future_due_date_year() {
        let sample = r#"
Statement Period: 11/10/2026 - 12/09/2026
Payment Due Date: 01/05/2027
11/18  AMAZON MKTPL*TEST0001  $77.14
12/01  AMAZON MKTPL*TEST0002  $10.03
"#;
        let res = parse_statement_text(sample);
        assert_eq!(res.detected_year, 2026);
        assert_eq!(res.transactions.len(), 2);
        assert_eq!(res.transactions[0].date, "2026-11-18");
        assert_eq!(res.transactions[1].date, "2026-12-01");
    }

    #[test]
    fn test_credit_section_amounts_signed_negative() {
        let sample = r#"
Statement Period: 11/01/2026 - 11/30/2026
Deposits and Other Credits
11/15  EXAMPLE EMPLOYER PAYROLL  500.00
Withdrawals and Other Debits
11/18  EXAMPLE GROCERY STORE  45.25
"#;
        let res = parse_statement_text(sample);
        assert_eq!(res.transactions.len(), 2);
        assert_eq!(res.transactions[0].amount, -500.00);
        assert_eq!(res.transactions[1].amount, 45.25);
    }
}
