//! Lightweight, dependency-free heuristic spam scorer.
//!
//! This is intentionally simple: it looks at the sender domain, subject and
//! body for common spam signals. It is meant to *reduce* obvious junk in the
//! inbox, not to be a full Bayesian classifier.

use crate::models::FolderRole;

const SPAM_KEYWORDS: &[&str] = &[
    "winner",
    "congratulations",
    "you have been selected",
    "claim your",
    "prize",
    "lottery",
    "free gift",
    "risk-free",
    "100% free",
    "act now",
    "limited time",
    "urgent action",
    "verify your account",
    "confirm your identity",
    "wire transfer",
    "bitcoin",
    "crypto investment",
    "loan offer",
    "viagra",
    "casino",
    "work from home",
    "make money fast",
    "million dollars",
];

const SUSPICIOUS_TLDS: &[&str] = &[
    ".xyz", ".top", ".click", ".loan", ".win", ".gq", ".tk", ".ml", ".cf", ".buzz", ".work",
    ".rest", ".cam", ".surf",
];

fn count_keyword_hits(haystack: &str) -> usize {
    let lower = haystack.to_lowercase();
    SPAM_KEYWORDS.iter().filter(|k| lower.contains(*k)).count()
}

fn domain_of(addr: &str) -> &str {
    addr.rsplit('@').next().unwrap_or("")
}

fn has_suspicious_tld(domain: &str) -> bool {
    let lower = domain.to_lowercase();
    SUSPICIOUS_TLDS.iter().any(|tld| lower.ends_with(tld))
}

fn looks_random_local_part(addr: &str) -> bool {
    let local = addr.split('@').next().unwrap_or("");
    if local.len() < 10 {
        return false;
    }
    let digits = local.chars().filter(|c| c.is_ascii_digit()).count();
    let letters = local.chars().filter(|c| c.is_ascii_alphabetic()).count();
    let ratio_digits = digits as f32 / local.len() as f32;
    // long, mostly-random local parts are a common bulk-mail signal
    ratio_digits > 0.4
        || (letters > 0
            && digits > 0
            && local.chars().filter(|c| c.is_ascii_uppercase()).count() >= 4)
}

/// Returns a simple integer spam score. `is_likely_spam` uses a threshold of 5.
pub fn spam_score(
    account_email: &str,
    from_addr: &str,
    subject: &str,
    body_text: &str,
    body_html: Option<&str>,
) -> i32 {
    let mut score = 0;

    let sender_domain = domain_of(from_addr).to_lowercase();
    let account_domain = domain_of(account_email).to_lowercase();

    // Never flag our own address / domain as spam.
    if from_addr.eq_ignore_ascii_case(account_email) {
        return 0;
    }
    if !account_domain.is_empty() && sender_domain == account_domain {
        return 0;
    }

    if from_addr.eq_ignore_ascii_case("unknown@unknown") || from_addr.is_empty() {
        score += 3;
    }

    if has_suspicious_tld(&sender_domain) {
        score += 3;
    }

    if looks_random_local_part(from_addr) {
        score += 2;
    }

    let subject_hits = count_keyword_hits(subject);
    score += (subject_hits as i32) * 2;

    // ALL CAPS subjects (with some length) are a strong signal.
    let letters: Vec<char> = subject.chars().filter(|c| c.is_alphabetic()).collect();
    if letters.len() >= 8 {
        let upper = letters.iter().filter(|c| c.is_uppercase()).count();
        if upper as f32 / letters.len() as f32 > 0.7 {
            score += 2;
        }
    }

    let exclamations = subject.chars().filter(|c| *c == '!').count();
    if exclamations >= 3 {
        score += 1;
    }

    let body_for_scan = body_html.unwrap_or(body_text);
    let body_hits = count_keyword_hits(body_for_scan);
    score += body_hits.min(4) as i32;

    // Lots of raw links in the HTML body often means bulk marketing.
    if let Some(html) = body_html {
        let link_count = html.to_lowercase().matches("http://").count()
            + html.to_lowercase().matches("https://").count();
        if link_count >= 25 {
            score += 1;
        }
    }

    score
}

pub fn is_likely_spam(
    account_email: &str,
    from_addr: &str,
    subject: &str,
    body_text: &str,
    body_html: Option<&str>,
) -> bool {
    spam_score(account_email, from_addr, subject, body_text, body_html) >= 8
}

/// Convenience helper: returns the destination folder role for a message.
pub fn destination_role(is_spam: bool) -> FolderRole {
    if is_spam {
        FolderRole::Spam
    } else {
        FolderRole::Inbox
    }
}
