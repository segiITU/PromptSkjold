use regex::Regex;
use std::sync::LazyLock;

use crate::types::{DetectionSource, EntityType, PiiSpan};

/// A compiled regex recognizer for a specific PII type.
struct Recognizer {
    pattern: &'static LazyLock<Regex>,
    entity_type: EntityType,
    base_score: f64,
}

// --- Compiled regex patterns (compiled once, reused across calls) ---

// Letters are Unicode so Danish local parts and domains ("søren@firma.dk",
// "mads@æble.dk") are found; the old ASCII-only classes missed them completely
// because \b never holds between "ø" and the next letter.
static EMAIL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b[\p{L}\p{N}._%+\-]+@[\p{L}\p{N}.\-]+\.\p{L}{2,}\b").unwrap()
});

// An address written out to dodge filters: "mette (at) gmail (dot) com", "mette [at] gmail.com",
// "mette(snabel-a)firma.dk". Only the bracketed forms; a bare "at" is too common in English.
static EMAIL_OBFUSCATED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)\b[\p{L}\p{N}._%+\-]+[ \t\x{a0}]*[(\[][ \t\x{a0}]*(?:at|snabel-a)[ \t\x{a0}]*[)\]][ \t\x{a0}]*",
        r"[\p{L}\p{N}\-]+(?:(?:[ \t\x{a0}]*[(\[][ \t\x{a0}]*(?:dot|punktum|prik)[ \t\x{a0}]*[)\]][ \t\x{a0}]*|\.)[\p{L}\p{N}\-]+)*",
        r"(?:[ \t\x{a0}]*[(\[][ \t\x{a0}]*(?:dot|punktum|prik)[ \t\x{a0}]*[)\]][ \t\x{a0}]*|\.)\p{L}{2,}\b",
    ))
    .unwrap()
});

static PHONE_RE: LazyLock<Regex> = LazyLock::new(|| {
    // Phones need structural cues so bare digit runs (years, IDs) don't match.
    // Separators never include newlines, so digits on adjacent lines don't pair up.
    Regex::new(concat!(
        r"(?:",
        // International with leading +: +49 30 12 34 56 78, +1-212-555-1234, +442012345678,
        // (+45) 12 34 56 78. Up to six digit groups; `trim_international` then enforces the
        // digit count (7-15, exactly 8 national digits for +45) so a trailing "2024" is not
        // swallowed and "+1000" is not a phone.
        r"(?:\(\+\d{1,3}\)|\+\d{1,3})[ \t\x{a0}\-.]?\(?\d{1,4}\)?(?:[ \t\x{a0}\-.]?\d{1,4}){1,5}\b",
        // Parenthesized area code: (212) 555-1234, (030) 1234567
        r"|\(\d{2,5}\)[ \t\x{a0}\-.]?\d{2,4}[ \t\x{a0}\-.]?\d{2,9}",
        // Danish layout, four pairs separated by spaces: 20 34 56 78 (first digit 2-9 like the
        // Danish rules; listed before the three-group rule so all four pairs are taken).
        r"|\b[2-9]\d(?:[ \t\x{a0}]\d{2}){3}\b",
        // Three groups separated by space/dash/dot: 212-555-1234
        r"|\b\d{2,4}[ \t\x{a0}\-.]\d{2,4}[ \t\x{a0}\-.]\d{2,9}\b",
        // Two groups, second one long: 030 12345678
        r"|\b\d{2,5}[ \t\x{a0}\-.]\d{6,12}\b",
        r")"
    ))
    .unwrap()
});

static SSN_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b\d{3}-\d{2}-\d{4}\b").unwrap());

// Danish CPR (DDMMYY-SSSS): separator required (dash, space or dot); the bare form needs context. Dashes
// include the non-breaking hyphen, en and em dash and the minus sign that Word and PDFs put in.
static CPR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])\d{2}[ \t\x{a0}\-.\x{2010}-\x{2015}\x{2212}]\d{4}\b").unwrap()
});

// CPR written with a dotted or slashed date (DD.MM.YY-SSSS, DD/MM/YYYY-SSSS). Only a dash may join the date and
// the serial, so a date followed by a time or another number ("01.02.24 1430") is not taken for one.
static CPR_DOTTED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(?:0[1-9]|[12]\d|3[01])(?:\.(?:0[1-9]|1[0-2])\.|/(?:0[1-9]|1[0-2])/)(?:19|20)?\d{2}[\-\x{2010}-\x{2015}\x{2212}]\d{4}\b").unwrap()
});

// CPR wrapped onto two lines ("010190\n-1234", "010190-\n1234"). A single line break with a dash on either side
// of it; without the dash, two numbers on separate lines are left alone.
static CPR_WRAPPED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"\b(?:0[1-9]|[12]\d|3[01])",
        r"(?:(?:0[1-9]|1[0-2])\d{2}|\.(?:0[1-9]|1[0-2])\.(?:19|20)?\d{2}|/(?:0[1-9]|1[0-2])/(?:19|20)?\d{2})",
        r"(?:[ \t\x{a0}]*\r?\n[ \t\x{a0}]*[\-\x{2010}-\x{2015}\x{2212}]|[\-\x{2010}-\x{2015}\x{2212}][ \t\x{a0}]*\r?\n)",
        r"[ \t\x{a0}]*\d{4}\b"
    ))
    .unwrap()
});

static CPR_BARE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])\d{6}\b").unwrap()
});

// Danish phone: 8 digits starting 2-9 (Danish subscriber numbers never start with 0 or 1),
// optional +45 / 0045 prefix. A number like "+45 12 34 56 78" is therefore not a Danish
// number; the generic international rule (PHONE_RE) still reports it at its lower score.
static DK_PHONE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?:",
        r"(?:\+|\b00)45[ \t\x{a0}.\-]?[2-9]\d(?:[ \t\x{a0}.\-]?\d{2}){3}\b",
        r"|\b[2-9]\d(?:[ \t\x{a0}.\-]\d{2}){3}\b",
        r")"
    ))
    .unwrap()
});

// Bare 8-digit Danish phone (2-9 first digit). The base score (BARE_PHONE_SCORE = 0.36) must stay
// below both the Rust threshold (0.5) AND the extension's PHONE threshold at the default slider
// (0.40, sensitivity-resolver.ts), otherwise an order number would be flagged without any
// keyword. With a phone keyword on the same line within the window (context.rs adds 0.15) it
// reaches 0.51 and is kept.
const BARE_PHONE_SCORE: f64 = 0.36;
static DK_PHONE_BARE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b[2-9]\d{7}\b").unwrap());

// Danish bank account: 4-digit registration number + 6-10 digit account.
static DK_BANK_ACCOUNT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b\d{4}[ \t\x{a0}\-]\d{6,10}\b").unwrap());

static CREDIT_CARD_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(?:\d{4}[ \t\x{a0}\-]?){3}\d{4}\b").unwrap());

static IP_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b")
        .unwrap()
});

// IPv6: the full eight groups, or a form shortened with "::" (fe80::1, 2001:db8::8a2e:370:7334).
// `checksum::validate_ip_value` then asks for a digit and at least two groups, so "f64::MAX" and
// "abc::def" in program code are not taken for addresses.
static IPV6_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)(?:",
        r"\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b",
        r"|\b(?:[0-9a-f]{1,4}:){1,7}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5}\b)?",
        r"|::(?:[0-9a-f]{1,4}:){1,5}[0-9a-f]{1,4}\b",
        r")"
    ))
    .unwrap()
});

static IBAN_RE: LazyLock<Regex> = LazyLock::new(|| {
    // Lowercase too ("dk5000400440116243"); the mod-97 check keeps ordinary words out.
    Regex::new(r"(?i)\b[A-Z]{2}\d{2}[ \t\x{a0}]?[\dA-Z]{4}[ \t\x{a0}]?(?:[\dA-Z]{4}[ \t\x{a0}]?){1,7}[\dA-Z]{1,4}\b")
        .unwrap()
});

static DATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?:",
        // DD/MM/YYYY or MM/DD/YYYY or YYYY-MM-DD
        r"\b\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}\b",
        r"|\b\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}\b",
        // Month DD, YYYY
        r"|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[ \t]+\d{1,2},?[ \t]+\d{4}\b",
        // Day first with the month written out, Danish or English: 14. maj 1982, 3 okt. 2024, 14 May 1982
        r"|\b\d{1,2}\.?[ \t]+(?i:jan(?:\.|uar|uary)?|feb(?:\.|ruar|ruary)?|mar(?:\.|ts|ch)?|apr(?:\.|il)?|ma[jy]|jun(?:\.|i|e)?|jul(?:\.|i|y)?|aug(?:\.|ust)?|sep(?:\.|t\.?|tember)?|o[kc]t(?:\.|ober)?|nov(?:\.|ember)?|dec(?:\.|ember)?),?[ \t]+\d{4}\b",
        r")"
    ))
    .unwrap()
});

// --- Secrets / credentials (reported as PASSWORD) ---
//
// Prefix-based provider tokens are near-certain; keyword assignments and
// credentials embedded in URLs report only the secret value (capture group).

struct SecretRecognizer {
    pattern: &'static LazyLock<Regex>,
    base_score: f64,
    /// Capture group holding the secret (0 = whole match).
    group: usize,
}

static SECRET_TOKEN_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"\b(?:",
        // AWS access key ids
        r"(?:AKIA|ASIA)[0-9A-Z]{16}",
        // GitHub tokens
        r"|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,}",
        // OpenAI / Anthropic style keys
        r"|sk-(?:proj-|ant-[a-z0-9]+-)?[A-Za-z0-9_\-]{20,}",
        // Stripe
        r"|[spr]k_(?:live|test)_[A-Za-z0-9]{16,}",
        // Slack
        r"|xox[abprs]-[A-Za-z0-9\-]{10,}",
        // Google API keys
        r"|AIza[0-9A-Za-z_\-]{35}",
        // JSON web tokens
        r"|eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}",
        r")\b"
    ))
    .unwrap()
});

static PRIVATE_KEY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----").unwrap()
});

// scheme://user:PASSWORD@host
static URL_CREDENTIAL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"://[^\s:@/]+:([^\s@/]{3,})@").unwrap());

// password = x | "password": "x" | adgangskode er x | my password for the system is x
static SECRET_KEYWORD_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r#"(?i)(?:^|[^A-Za-z0-9])(?:password(?:et)?|passwd|pwd|passcode|secret|api[_-]?key|access[_-]?key|auth[_-]?token|token|adgangskode(?:n)?|kodeord(?:et)?|pinkode(?:n)?|sikkerhedstoken(?:et)?|sikkerhedskode(?:n)?|wifi-?kode(?:n)?)["']?"#,
        r#"(?:[ \t]*[:=][ \t]*|(?:[ \t]+[^\s"':=]+){0,3}?[ \t]+(?:er|is|var|was)[ \t]+)"#,
        r#"["']?([^\s"',;)\]]{4,})"#
    ))
    .unwrap()
});

// kodeord til X | adgangskoden som X: connector words that are not an assignment.
// A plain word after "til" ("kodeord til systemet") is rejected by validate_secret_value.
static SECRET_CONNECTOR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r#"(?i)(?:^|[^A-Za-z0-9])(?:password(?:et)?|passwd|pwd|passcode|secret|api[_-]?key|access[_-]?key|auth[_-]?token|token|adgangskode(?:n)?|kodeord(?:et)?|pinkode(?:n)?|sikkerhedstoken(?:et)?|sikkerhedskode(?:n)?|wifi-?kode(?:n)?)["']?"#,
        r#"[ \t]+(?:til|som)[ \t]+["']?([^\s"',;)\]]{4,})"#
    ))
    .unwrap()
});

// adgangskoden "X" | og brugte "X" | password 'X': a quoted single-token value shortly after the keyword.
static SECRET_QUOTED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r#"(?i)(?:^|[^A-Za-z0-9])(?:password(?:et)?|passwd|pwd|passcode|secret|api[_-]?key|access[_-]?key|auth[_-]?token|token|adgangskode(?:n)?|kodeord(?:et)?|pinkode(?:n)?|sikkerhedstoken(?:et)?|sikkerhedskode(?:n)?|wifi-?kode(?:n)?)"#,
        r#"(?:[ \t]+[^\s"':=]+){0,3}?[ \t]+["']([^\s"',;)\]]{4,})["']"#
    ))
    .unwrap()
});

// Adgangskoden Køkkenhave#82 stod på en post-it | password Summer2024! was reused: the value follows the
// keyword directly, with no "er"/":" in between. Only the definite or plain keyword (no "token"/"secret",
// which are common nouns) and only values that pass validate_secret_value (length, digit or symbol).
static SECRET_BARE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r#"(?i)(?:^|[^A-Za-z0-9_-])(?:password(?:et)?|passwd|adgangskode(?:n)?|kodeord(?:et)?|pinkode(?:n)?|wifi-?kode(?:n)?)"#,
        r#"[ \t]+([^\s"',;)\]=]{5,}[^\s"',;)\].=])"#
    ))
    .unwrap()
});

const SECRET_RECOGNIZERS: &[SecretRecognizer] = &[
    SecretRecognizer { pattern: &SECRET_TOKEN_RE, base_score: 0.95, group: 0 },
    SecretRecognizer { pattern: &PRIVATE_KEY_RE, base_score: 0.98, group: 0 },
    SecretRecognizer { pattern: &URL_CREDENTIAL_RE, base_score: 0.99, group: 1 },
    SecretRecognizer { pattern: &SECRET_KEYWORD_RE, base_score: 0.85, group: 1 },
    SecretRecognizer { pattern: &SECRET_CONNECTOR_RE, base_score: 0.8, group: 1 },
    SecretRecognizer { pattern: &SECRET_QUOTED_RE, base_score: 0.8, group: 1 },
    SecretRecognizer { pattern: &SECRET_BARE_RE, base_score: 0.75, group: 1 },
];

// --- Keyword-anchored identifiers (only the value after the keyword is reported) ---
//
// These have no checksum and look like ordinary words/numbers on their own, so
// each needs its label ("pasnummer", "født", "løn") next to the value.

struct ContextualRecognizer {
    pattern: &'static LazyLock<Regex>,
    entity_type: EntityType,
    base_score: f64,
    /// Rejects values that follow the keyword in ordinary prose.
    validate: fn(&str) -> bool,
}

// pasnummer: 123456789 | passport no. X1234567 | kørekortnummer 12345678
static ID_DOCUMENT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i:\b(?:pasnummer|pasnr\.?|pas[ \t]*\([ \t]*nr\.?|pas|passport(?:[ \t_]+(?:no\.?|number|nr\.?))?|kørekortnummer|kørekortnr\.?|kørekort(?:[ \t]+nr\.?)?|(?:driver'?s?|driving)[ \t_]+licen[sc]e(?:[ \t_]+(?:no\.?|number|nr\.?))?))",
        r#"["']?(?:[ \t]*[:=#][ \t]*["']?|[ \t]+(?:er|is)[ \t]+|[ \t]+)"#,
        // 6-12 letters/digits, or digits in groups ("21 04 56 789", "1234 5678")
        r"\b([A-Z0-9]{6,12}|\d{2,4}(?:[ \t]\d{2,4}){1,4})\b"
    ))
    .unwrap()
});

// født 14. maj 1982 | fødselsdato: 14/05/1982 | date of birth: 1982-05-14 | DOB 05/14/82
static BIRTH_DATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)\b(?:fødselsdato(?:en)?|fødselsdag(?:en)?|sin[ \t]+fødsel|født(?:[ \t]+(?:den|d\.))?|f\.|date[ \t_]+of[ \t_]+birth|birth[ \t_]*date|born(?:[ \t]+on)?|dob|d\.o\.b)",
        r#"["']?(?:[ \t]*[:=][ \t]*["']?|(?:[ \t]+(?:er|var|som|is|was))?(?:[ \t]+(?:den|d\.))?[ \t]+)"#,
        r"(",
        r"\d{1,2}[./-]\d{1,2}[./-]\d{2,4}",
        r"|\d{4}-\d{2}-\d{2}",
        r"|\d{1,2}\.?[ \t]+(?:jan(?:uar|uary)?|feb(?:ruar|ruary)?|mar(?:ts|ch)?|apr(?:il)?|ma[jy]|jun[ie]?|jul[iy]?|aug(?:ust)?|sep(?:t(?:ember)?)?|o[ck]t(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?[ \t]+\d{4}",
        r"|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun[e]?|jul[y]?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?[ \t]+\d{1,2}(?:st|nd|rd|th)?,?[ \t]+\d{4}",
        r")"
    ))
    .unwrap()
});

// fødested: Aarhus | født i Odense | born in Aalborg | place of birth: Viborg
static BIRTHPLACE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i:\b(?:fødested|født[ \t]+i|born[ \t]+in|place[ \t]+of[ \t]+birth|birthplace))",
        r"(?:[ \t]*[:=][ \t]*|[ \t]+)",
        r"(\p{Lu}[\p{L}\-]+(?:[ \t]+\p{Lu}[\p{L}\-]+)?)"
    ))
    .unwrap()
});

// Role words shared by the job-title recognizers (suffix match, so Danish
// compounds like "webudvikler" and "afdelingsleder" hit).
macro_rules! role_words {
    () => {
        concat!(
            r"manager|director|engineer|developer|programmer|nurse|teacher|doctor|physician|surgeon|lawyer|attorney|accountant|consultant|analyst|specialist|administrator|officer|assistant|designer|architect|scientist|technician|electrician|mechanic|plumber|carpenter|cashier|clerk|secretary|therapist|psychologist|pharmacist|dentist|paramedic|ceo|cfo|cto|coo|president|founder|",
            r"leder|direktør|ingeniør|udvikler|programmør|sygeplejerske|lærer|læge|kirurg|advokat|jurist|revisor|bogholder|konsulent|analytiker|specialist|administrator|medarbejder|sekretær|rådgiver|pædagog|psykolog|apotekeren|tandlæge|tømrer|elektriker|murer|smed|mekaniker|kasserer|sælger|politibetjent|chef|direktion|formand|partner",
        )
    };
}

// Job title after a label or "works as": the title must end in a known role
// word, otherwise "works as expected" would be a title.
static JOB_TITLE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)\b(?:stilling|jobtitel|titel|title|job[ \t_]*title|position|occupation|profession|works[ \t]+as(?:[ \t]+an?)?|worked[ \t]+as(?:[ \t]+an?)?|employed[ \t]+as(?:[ \t]+an?)?|arbejder[ \t]+som|ansat[ \t]+som|er[ \t]+ansat[ \t]+som|som[ \t]+er|who[ \t]+is(?:[ \t]+an?)?)",
        r#"["']?(?:[ \t]*[:=][ \t]*["']?|[ \t]+)"#,
        r"((?:[\p{L}\-/&]+[ \t]+){0,3}[\p{L}\-]*(?:",
        role_words!(),
        r")\b)"
    ))
    .unwrap()
});

// løn: 45.000 kr | min årsløn er 600.000 DKK | gæld på 2 millioner kr | salary: $85,000
static FINANCIAL_INFO_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)\b(?:månedsløn|årsløn|bruttoløn|nettoløn|løn|indkomst|årsindkomst|gæld|formue|restskat|salary|annual[ \t]+salary|income|net[ \t]+worth|debt)",
        r"(?:[ \t]+\d{4})?",
        r#"(?:["']?[ \t]*[:=][ \t]*["']?|(?:[ \t]+\p{L}+){0,3}?[ \t]+(?:er|på|is|of|was|at|about)[ \t]+|[ \t]+)"#,
        r"(?:(?:ca\.?|approx\.?|around|about|omkring)[ \t]+)?",
        r"((?:kr\.?|dkk|usd|eur|gbp|nok|sek|chf|€|\$|£)?[ \t]*(?:\d{1,3}(?:[., \x{a0}]\d{3})+|\d+)(?:[.,]\d{1,2})?(?:[ \t]*(?:mio\.?|millioner|million|k)\b)?(?:[ \t]*(?:kr\.?|dkk|usd|eur|gbp|nok|sek|chf|€|\$|£|,-))?)"
    ))
    .unwrap()
});

// "Aviaja Petersen er webudvikler i DI" | "Lars is a senior nurse at Rigshospitalet":
// a capitalised word, "is", then a known role word, optionally "at <Workplace>".
static IS_ROLE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"\b(\p{Lu}[\p{L}\-]+)[ \t]+(?i:er|var|is|was)[ \t]+(?i:(?:en|et|a|an)[ \t]+)?",
        r"((?i:(?:[\p{L}\-]+[ \t]+){0,2}[\p{L}\-]*(?:",
        role_words!(),
        r")\b))",
        r"(?:[ \t]+(?i:hos|i|ved|på|at|for|in)[ \t]+(\p{Lu}[\p{L}&\-]*(?:[ \t]+\p{Lu}[\p{L}&\-]*){0,3}))?"
    ))
    .unwrap()
});

// "arbejder hos Novo Nordisk" | "works at Maersk" | "ansat i DI"
static WORKPLACE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i:\b(?:arbejder|ansat|beskæftiget)[ \t]+(?:hos|for|i|ved|på)|(?:works|worked|employed)[ \t]+(?:at|for|by))",
        r"[ \t]+(\p{Lu}[\p{L}&\-]*(?:[ \t]+\p{Lu}[\p{L}&\-]*){0,3})"
    ))
    .unwrap()
});

// Arbejdsgiver: LEGO A/S | "employer": "Danske Bank" | Firma: Nordlys Consulting ApS
static LABELLED_WORKPLACE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i:\b(?:arbejdsgiver|employer|arbejdssted|workplace|firma|company))",
        r#"["']?[ \t]*[:=][ \t]*["']?"#,
        r"(\p{Lu}[\p{L}&/\-]*(?:[ \t]+\p{Lu}[\p{L}&/\-]*){0,3})"
    ))
    .unwrap()
});

// "tjener ca. 40.000 kr/md" | "earned $85,000": the currency is mandatory so
// "earned 5000 points" is left alone.
static EARNINGS_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i:\b(?:tjener|tjente|earn|earns|earned))[ \t]+(?i:(?:ca\.?|approx\.?|around|about|omkring)[ \t]+)?",
        r"((?:(?i:kr\.?|dkk|usd|eur)[ \t]*|[€$£])(?:\d{1,3}(?:[., \x{a0}]\d{3})+|\d+)(?:[.,]\d{1,2})?(?i:[ \t]*(?:mio\.?|millioner|million|k)\b)?",
        r"|(?:\d{1,3}(?:[., \x{a0}]\d{3})+|\d+)(?:[.,]\d{1,2})?(?i:[ \t]*(?:mio\.?|millioner|million|k)\b)?[ \t]*(?i:kr\.?|dkk|usd|eur)\b|(?:\d{1,3}(?:[., \x{a0}]\d{3})+|\d+)[ \t]*[€$£])"
    ))
    .unwrap()
});

// "Lars Nielsen, afdelingsleder ..." | "Sofie Madsen — psykolog" | "Mette S. | CFO |":
// a name, a separator, then a role word ending at a delimiter.
static APPOSITIVE_ROLE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"\b\p{Lu}[\p{L}\-]*\.?[ \t]*(?:,|—|–|\||[ \t]-[ \t])[ \t]*",
        r"((?i:(?:[\p{L}\-]+[ \t]+){0,2}[\p{L}\-]*(?:",
        role_words!(),
        r")))(?:[ \t]*(?:,|\||\.|—|–|;)|[ \t]+(?i:hos|i|ved|på|at|for|in)[ \t]|[ \t]*(?:\r?\n|$))"
    ))
    .unwrap()
});

// "Our CTO Anna Lund" | "direktør Peter Holm": a title in front of a full name.
static ROLE_BEFORE_NAME_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"\b(CEO|CTO|CFO|COO|CIO|CMO|[Dd]irektør|[Dd]irector|[Cc]hef|[Mm]anager)[ \t]+\p{Lu}[\p{L}\-]+[ \t]+\p{Lu}[\p{L}\-]+",
    )
    .unwrap()
});

/// Words that open sentences and questions: "Hvad er en udvikler?" is not a person.
const NOT_A_NAME: &[&str] = &[
    "hvad", "hvem", "hvilken", "hvilke", "hvor", "hvordan", "hvorfor", "det", "dette", "der", "den",
    "her", "han", "hun", "de", "vi", "jeg", "du", "man", "what", "who", "which", "how", "it", "this",
    "that", "there", "he", "she", "they", "i", "we", "you",
];

// user=karenb | bruger: hj_nielsen | login = tpedersen | uid: mads.k92
static USERNAME_ASSIGNED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i:\b(?:user(?:name)?|user[ _]?id|uid|login(?:[ _]?name)?|logon|brugernavn|loginnavn|bruger(?:id|navn)?)",
        r#"["']?[ \t]*[:=][ \t]*["']?)"#,
        r"([A-Za-z0-9][A-Za-z0-9._-]{2,39})\b"
    ))
    .unwrap()
});

// brugernavn hj_nielsen | username is mlarsen | som brugernavn karenb
static USERNAME_WORDED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i:\b(?:brugernavn|loginnavn|user[ _]?name|login[ _]?name)(?:[ \t]+(?:er|is|=))?[ \t]+)",
        r"([A-Za-z0-9][A-Za-z0-9._-]{2,39})\b"
    ))
    .unwrap()
});

// C:\Users\mlarsen_dev\work | /home/karenb/ | /Users/lene/
static USERNAME_HOME_PATH_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i:(?:[A-Z]:\\Users\\|/Users/|/home/))([A-Za-z0-9][A-Za-z0-9._-]{2,39})[\\/]").unwrap()
});

// "tilføj mig @lone_h" | "@lenelund_dk" (a handle needs an underscore or digit, so @Override, @media and
// @app.route are left alone); the whole handle including the @ is reported.
static USERNAME_HANDLE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:^|[^\w@./\\-])(@[A-Za-z][A-Za-z0-9_]{2,29})\b").unwrap()
});

// Danish bank account written with its labels: "Reg. 5678 konto 9876543210",
// "reg.nr. 5678, kontonr. 9876543210", "Regnr: 5678 og konto nr. 9876543210". Both keywords are
// required, so a plain digit pair, a tab pair, a CPR or an order number never matches. The whole
// "5678 konto 9876543210" is reported as one BANK_ACCOUNT span.
static BANK_REG_KONTO_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)\b(?:registreringsnummer|reg\.?[ \t]*nr\.?|regnr\.?|reg\.?)[ \t:.\-]*",
        r"(\d{4}(?:[ \t,;:.\-]*(?:og[ \t]+)?)(?:konto(?:[ \t]*nr\.?|nummer)?)[ \t:.\-]*\d{6,10})\b"
    ))
    .unwrap()
});

// The reversed order: "konto 9876543210 reg 5678" (again both keywords are required).
static BANK_KONTO_REG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)\bkonto(?:[ \t]*nr\.?|nummer)?[ \t:.\-]*",
        r"(\d{6,10}[ \t,;]*(?:og[ \t]+)?(?:registreringsnummer|reg\.?[ \t]*nr\.?|regnr\.?|reg\.?)[ \t:.\-]*\d{4})\b"
    ))
    .unwrap()
});

/// The account number the extension itself writes when it replaces an account ("reg 1234 konto
/// 1234567xxx") must not be reported again when replaced text goes back through the check.
fn not_the_extensions_own_account(value: &str) -> bool {
    let compact: String = value.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
    let own = |s: &str| {
        let s = s.strip_prefix("reg.").or_else(|| s.strip_prefix("reg")).unwrap_or(s);
        let rest = match s.strip_prefix("1234") {
            Some(r) => r,
            None => return false,
        };
        // "konto", "kontonr.", "konto nr.:" ... : skip the label, keep the digits.
        let rest = rest.trim_start_matches(|c: char| !c.is_ascii_digit());
        rest.len() == 10 && rest.starts_with("1234567") && rest.chars().all(|c| c.is_ascii_digit())
    };
    !own(&compact)
}

const CONTEXTUAL_RECOGNIZERS: &[ContextualRecognizer] = &[
    ContextualRecognizer {
        pattern: &BANK_REG_KONTO_RE,
        entity_type: EntityType::BankAccount,
        base_score: 0.85,
        validate: not_the_extensions_own_account,
    },
    ContextualRecognizer {
        pattern: &BANK_KONTO_REG_RE,
        entity_type: EntityType::BankAccount,
        base_score: 0.85,
        validate: not_the_extensions_own_account,
    },
    ContextualRecognizer {
        pattern: &USERNAME_ASSIGNED_RE,
        entity_type: EntityType::Username,
        base_score: 0.80,
        validate: crate::checksum::validate_username_value,
    },
    ContextualRecognizer {
        pattern: &USERNAME_WORDED_RE,
        entity_type: EntityType::Username,
        base_score: 0.80,
        validate: crate::checksum::validate_username_value,
    },
    ContextualRecognizer {
        pattern: &USERNAME_HOME_PATH_RE,
        entity_type: EntityType::Username,
        base_score: 0.75,
        validate: crate::checksum::validate_username_value,
    },
    ContextualRecognizer {
        pattern: &USERNAME_HANDLE_RE,
        entity_type: EntityType::Username,
        base_score: 0.75,
        validate: crate::checksum::validate_handle_value,
    },
    ContextualRecognizer {
        pattern: &ID_DOCUMENT_RE,
        entity_type: EntityType::IdDocument,
        base_score: 0.90,
        validate: crate::checksum::validate_id_document_value,
    },
    ContextualRecognizer {
        pattern: &BIRTH_DATE_RE,
        entity_type: EntityType::BirthDate,
        base_score: 0.85,
        validate: |_| true,
    },
    ContextualRecognizer {
        pattern: &BIRTHPLACE_RE,
        entity_type: EntityType::Location,
        base_score: 0.75,
        validate: crate::checksum::validate_birthplace_value,
    },
    ContextualRecognizer {
        pattern: &JOB_TITLE_RE,
        entity_type: EntityType::JobTitle,
        base_score: 0.70,
        validate: |_| true,
    },
    ContextualRecognizer {
        pattern: &WORKPLACE_RE,
        entity_type: EntityType::Organization,
        base_score: 0.75,
        validate: crate::checksum::validate_birthplace_value,
    },
    ContextualRecognizer {
        pattern: &LABELLED_WORKPLACE_RE,
        entity_type: EntityType::Organization,
        base_score: 0.75,
        validate: |_| true,
    },
    ContextualRecognizer {
        pattern: &APPOSITIVE_ROLE_RE,
        entity_type: EntityType::JobTitle,
        base_score: 0.65,
        // "Lars, leder du efter ..." uses the verb "leder", not the title.
        validate: |role| !role.eq_ignore_ascii_case("leder"),
    },
    ContextualRecognizer {
        pattern: &ROLE_BEFORE_NAME_RE,
        entity_type: EntityType::JobTitle,
        base_score: 0.70,
        validate: |_| true,
    },
    ContextualRecognizer {
        pattern: &EARNINGS_RE,
        entity_type: EntityType::FinancialInfo,
        base_score: 0.70,
        validate: crate::checksum::validate_amount_value,
    },
    ContextualRecognizer {
        pattern: &FINANCIAL_INFO_RE,
        entity_type: EntityType::FinancialInfo,
        base_score: 0.70,
        validate: crate::checksum::validate_amount_value,
    },
];

const RECOGNIZERS: &[Recognizer] = &[
    Recognizer {
        pattern: &EMAIL_RE,
        entity_type: EntityType::Email,
        base_score: 0.95,
    },
    Recognizer {
        pattern: &EMAIL_OBFUSCATED_RE,
        entity_type: EntityType::Email,
        base_score: 0.85,
    },
    Recognizer {
        pattern: &PHONE_RE,
        entity_type: EntityType::Phone,
        base_score: 0.70,
    },
    Recognizer {
        pattern: &SSN_RE,
        entity_type: EntityType::Ssn,
        base_score: 0.80,
    },
    Recognizer {
        pattern: &CPR_RE,
        entity_type: EntityType::Cpr,
        base_score: 0.85,
    },
    Recognizer {
        pattern: &CPR_DOTTED_RE,
        entity_type: EntityType::Cpr,
        base_score: 0.85,
    },
    Recognizer {
        pattern: &CPR_WRAPPED_RE,
        entity_type: EntityType::Cpr,
        base_score: 0.85,
    },
    Recognizer {
        pattern: &CPR_BARE_RE,
        entity_type: EntityType::Cpr,
        base_score: 0.40,
    },
    Recognizer {
        pattern: &DK_PHONE_RE,
        entity_type: EntityType::Phone,
        base_score: 0.80,
    },
    Recognizer {
        pattern: &DK_PHONE_BARE_RE,
        entity_type: EntityType::Phone,
        base_score: BARE_PHONE_SCORE,
    },
    Recognizer {
        pattern: &DK_BANK_ACCOUNT_RE,
        entity_type: EntityType::BankAccount,
        base_score: 0.40,
    },
    Recognizer {
        pattern: &CREDIT_CARD_RE,
        entity_type: EntityType::CreditCard,
        base_score: 0.75,
    },
    Recognizer {
        pattern: &IP_RE,
        entity_type: EntityType::IpAddress,
        base_score: 0.85,
    },
    Recognizer {
        pattern: &IPV6_RE,
        entity_type: EntityType::IpAddress,
        base_score: 0.85,
    },
    Recognizer {
        pattern: &IBAN_RE,
        entity_type: EntityType::Iban,
        base_score: 0.80,
    },
    Recognizer {
        pattern: &DATE_RE,
        entity_type: EntityType::Date,
        base_score: 0.60,
    },
];

fn is_full_match(pattern: &Regex, text: &str) -> bool {
    pattern
        .find(text)
        .is_some_and(|mat| mat.start() == 0 && mat.end() == text.len())
}

/// A phone match carrying an explicit international prefix ("+45 ...", "(+49) ...",
/// "0045 ..."): the prefix is a strong cue, so it outranks unprefixed fragments of
/// the same number ("45 12 34 56" inside "+45 12 34 56 78").
fn is_explicit_international(text: &str) -> bool {
    text.starts_with('+') || text.starts_with("(+") || text.starts_with("0045")
}

/// Bounds a "+<country code> ..." match to a plausible phone number and returns how many
/// bytes of `text` to keep (None = not a phone number).
///
/// The regex may swallow a neighbouring number ("+45 12 34 56 78 2024"), so digits are
/// capped at 15 (E.164) and, for +45, at 2 + 8 digits; the match is cut back to the last
/// group boundary. Fewer than 7 digits ("+1000", "+2024") is not a phone number.
fn trim_international(text: &str) -> Option<usize> {
    let after_plus = text.strip_prefix("(+").or_else(|| text.strip_prefix('+'))?;
    let limit = if after_plus.starts_with("45") { 10 } else { 15 };
    let mut digits = 0usize;
    let mut last_boundary: Option<usize> = None;
    let mut keep = text.len();
    for (i, c) in text.char_indices() {
        if c.is_ascii_digit() {
            digits += 1;
            if digits > limit {
                // Over-long: cut at the separator before the offending group; a single
                // over-long digit run has no such separator and is rejected.
                keep = last_boundary?;
                break;
            }
        } else {
            last_boundary = Some(i);
        }
    }
    let kept = text[..keep].trim_end_matches(|c: char| !c.is_ascii_digit());
    let kept_digits = kept.chars().filter(|c| c.is_ascii_digit()).count();
    if kept_digits < 7 {
        return None;
    }
    Some(kept.len())
}

// --- Phone false-positive guards (amounts, ids, dates, glued tokens) ---
//
// Measured on 1,244 real municipal-document passages: most false "phone" marks were amounts
// grouped in threes ("28.887.000"), numbers glued to ids or dates, and case/document numbers.

/// "28.887.000", "359 730 631": every group after the first is exactly three digits.
static AMOUNT_GROUPED_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\d{1,3}(?:[. \x{a0}]\d{3})+$").unwrap());

/// Fragments of dates and periods: "27-08-2026", "08-2026", "2025-2037", "2025-37".
static DATEISH_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"\b(?:0?[1-9]|[12]\d|3[01])[\-./](?:0?[1-9]|1[0-2])[\-./](?:19|20)?\d{2}\b",
        r"|\b(?:0?[1-9]|1[0-2])[\-./](?:19|20)\d{2}\b",
        r"|\b(?:19|20)\d{2}[\-\x{2013}](?:19|20)?\d{2}\b"
    ))
    .unwrap()
});

/// "2027 2028 2029 2030": a row of years.
static YEAR_LIST_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:(?:19|20)\d{2}[ \t\x{a0}]+){2,}(?:19|20)\d{2}$").unwrap());

/// Currency/unit right after the number: "12 345 678 kr", "4 mio.", "25 %".
static UNIT_AFTER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[ \t\x{a0}]{0,2}(?:(?i:kr|dkk|mio|mia|tkr|eur|euro|pct|procent)\b|[%\x{20ac}$])").unwrap()
});

/// Currency right before the number: "kr. 12 345 678", "DKK 123 456 789", "€ 123 456 789".
static UNIT_BEFORE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:(?i:kr|dkk|eur|euro)\.?|[\x{20ac}$])[ \t\x{a0}]{0,2}$").unwrap()
});

/// Id words directly before a number: "Sagsnr. 12", "J.nr.:", "Dok-ID", "bilag", "CVR", "ref." ...
static ID_WORD_BEFORE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)(?:^|[^\p{L}])(?:sags?(?:nr|id|nummer)?|j\.?[ ]?nr|jnr|journal(?:nr|nummer)?",
        r"|dok(?:ument)?(?:[ \-]?(?:id|nr|nummer))?|bilag|id|nr|matr(?:ikel)?(?:[ .]?nr)?",
        r"|cvr(?:[ \-]?nr)?|ref|ean|ordre(?:nr)?|fakturanr|fakturanummer|l\x{f8}benr|p-?nr)",
        r"\.?[ \t\x{a0}:#\-]{0,3}$"
    ))
    .unwrap()
});

/// A phone word directly before the number ("Tlf.", "Telefon nr.", "Mobil:"): outranks an id word
/// such as the "nr." in "Tlf.nr.".
static PHONE_CUE_DIRECT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)(?:^|[^\p{L}])(?:tlf|tel|telefon|telefonnr|tlfnr|mobil|mobilnr|fax|phone|mobile|cell|ring|ringe|kontakt)",
        r"\.?[ \t\x{a0}\-]*(?:nr\.?|nummer)?[ \t\x{a0}:\-]{0,3}$"
    ))
    .unwrap()
});

/// A phone cue within the 30 characters before a bare 8-digit number.
static PHONE_CUE_NEAR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)(?:^|[^\p{L}])(?:(?:tlf|tel|telefon|mobil)(?:[ \-]?nr|nummer)?|fax|phone|mobile|cell|call|dial|reach|ring|ringe|kontakt)\b",
        r"|\+45|\b0045"
    ))
    .unwrap()
});

/// Up to `max_chars` characters before `start`, not crossing a line break.
fn before_on_line(text: &str, start: usize, max_chars: usize) -> &str {
    let head = &text[..start];
    let line_start = head.rfind('\n').map_or(0, |i| i + 1);
    let line = &head[line_start..];
    match line.char_indices().rev().nth(max_chars.saturating_sub(1)) {
        Some((i, _)) if line.chars().count() > max_chars => &line[i..],
        _ => line,
    }
}

/// True when a phone-shaped match is really an amount, an id, a date fragment or a piece of a longer
/// token. `bare` marks the unprefixed 8-digit rule, which also needs a phone cue before it.
fn phone_match_is_noise(text: &str, start: usize, end: usize, bare: bool) -> bool {
    let m = &text[start..end];
    if is_explicit_international(m) {
        return false; // "+45 ..." / "0045 ..." carries its own cue
    }
    let before = before_on_line(text, start, 30);
    let after_all = &text[end..];
    let after_line = after_all.split('\n').next().unwrap_or("");

    // A phone word directly before the number ("Tlf.", "Mobil:") outranks the adjacency guards below, so
    // "tlf. 50930610/20304050" and "tlf. 50930610,20304050" keep both numbers.
    let cue_direct = PHONE_CUE_DIRECT_RE.is_match(before);

    // 1. amounts: groups of three, decimal comma, currency/unit next to the number
    if AMOUNT_GROUPED_RE.is_match(m) || YEAR_LIST_RE.is_match(m) {
        return true;
    }
    if UNIT_AFTER_RE.is_match(after_line) || UNIT_BEFORE_RE.is_match(before) {
        return true;
    }
    let mut prev = text[..start].chars().rev();
    let (p1, p2) = (prev.next(), prev.next());
    let mut next = after_all.chars();
    let (n1, n2) = (next.next(), next.next());
    let digit = |c: Option<char>| c.is_some_and(|c| c.is_ascii_digit());
    let alnum = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric());
    if !cue_direct && ((n1 == Some(',') && digit(n2)) || (p1 == Some(',') && digit(p2))) {
        return true; // decimal comma: "2,08 243 27"
    }
    // 4. inside a longer token: digit string continues over "." or ",", glued with / _ -
    if !cue_direct
        && (((p1 == Some('.') || p1 == Some(',')) && digit(p2)) || ((n1 == Some('.') || n1 == Some(',')) && digit(n2)))
    {
        return true;
    }
    if !cue_direct && matches!(p1, Some('/') | Some('_') | Some('-')) && alnum(p2) {
        return true;
    }
    if !cue_direct && (matches!(n1, Some('/') | Some('_')) || (n1 == Some('-') && alnum(n2))) {
        return true;
    }
    // 3. ids: "Sagsnr.", "J.nr.", "Dok-ID", "CVR", "ref." right before (a direct phone word wins)
    if !cue_direct && ID_WORD_BEFORE_RE.is_match(before) {
        return true;
    }
    if !cue_direct {
        // dates and year ranges inside the match; hyphenated id shapes such as 03-020-020
        if DATEISH_RE.is_match(m) {
            return true;
        }
        let groups: Vec<&str> = m.split(|c: char| !c.is_ascii_digit()).filter(|g| !g.is_empty()).collect();
        if m.contains('-')
            && groups.len() == 3
            && groups.iter().all(|g| g.len() <= 3)
            && groups.iter().map(|g| g.len()).sum::<usize>() <= 9
        {
            return true;
        }
    }
    // 2. a bare 8-digit number needs a phone cue within ~30 characters before it
    if bare && !PHONE_CUE_NEAR_RE.is_match(before) {
        return true;
    }
    false
}

/// The same noise test for a PHONE span reported by the model (byte offsets into `text`): fewer than
/// six digits is not a phone number, and amounts, ids, date fragments and glued tokens are rejected
/// exactly as for the pattern rules.
pub fn phone_span_is_noise(text: &str, start: usize, end: usize) -> bool {
    if start >= end || end > text.len() || !text.is_char_boundary(start) || !text.is_char_boundary(end) {
        return false;
    }
    let digits = text[start..end].chars().filter(|c| c.is_ascii_digit()).count();
    digits < 6 || phone_match_is_noise(text, start, end, false)
}

/// Run all regex recognizers against the input text.
/// Returns candidate PII spans with their type and base confidence score.
// Danish CVR number: any eight digits, also written as four pairs, right after a keyword (cvr., CVR:, CVR-nr.,
// cvr nr, CVR-nummer, virksomhedsnummer/-nr., SE-nr.) on the same line, with at most a short connector ("er",
// "nr.", ":") in between. The keyword is what makes it a CVR number; a valid mod-11 check digit only raises
// the score. Only used when the user switched CVR on.
const CVR_SCORE: f64 = 0.85;
const CVR_CHECKED_SCORE: f64 = 0.95;
static CVR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        // "se" on its own is the verb "see", so SE only counts with "nr"/"nummer"
        r"(?i)\b(?:(?:cvr|virksomheds(?:nummer|nr))\b(?:[ .\-]?(?:nr|nummer)\b)?|se[ .\-]?(?:nr|nummer)\b)\.?",
        r"(?:[ \t\x{a0}:]+(?:er|is|no\.?|nummer|number)?)*[ \t\x{a0}:]*",
        r"(?:dk[ \-]?)?(\d{8}|\d{2}(?:[ \x{a0}]\d{2}){3})\b"
    ))
    .unwrap()
});

/// CVR numbers with their keyword (the span is the number only).
pub fn detect_cvr(text: &str) -> Vec<PiiSpan> {
    CVR_RE
        .captures_iter(text)
        .filter_map(|caps| caps.get(1))
        .filter(|m| !text[m.end()..].starts_with(|c: char| c.is_ascii_digit()))
        .map(|m| {
            let score = if crate::checksum::cvr_check_digit_ok(m.as_str()) { CVR_CHECKED_SCORE } else { CVR_SCORE };
            PiiSpan::new(m.start(), m.end(), EntityType::Cvr, score, m.as_str().to_string(), DetectionSource::Regex)
        })
        .filter(crate::checksum::validate)
        .collect()
}

pub fn detect_regex(text: &str) -> Vec<PiiSpan> {
    let mut spans = Vec::new();

    for recognizer in RECOGNIZERS {
        for mat in recognizer.pattern.find_iter(text) {
            if recognizer.entity_type == EntityType::Phone && is_full_match(&DATE_RE, mat.as_str())
            {
                continue;
            }

            // "1234-1234567890" is a Danish reg+account number, not a phone. An explicit
            // "0045 12345678" has the same digit layout but the 0045 prefix says phone.
            if recognizer.entity_type == EntityType::Phone
                && !mat.as_str().starts_with("0045")
                && is_full_match(&DK_BANK_ACCOUNT_RE, mat.as_str())
            {
                continue;
            }

            if recognizer.entity_type == EntityType::Phone
                && phone_match_is_noise(
                    text,
                    mat.start(),
                    mat.end(),
                    std::ptr::eq(recognizer.pattern, &DK_PHONE_BARE_RE),
                )
            {
                continue;
            }

            let mut end = mat.end();
            if recognizer.entity_type == EntityType::Phone
                && (mat.as_str().starts_with('+') || mat.as_str().starts_with("(+"))
            {
                match trim_international(mat.as_str()) {
                    Some(len) => end = mat.start() + len,
                    None => continue,
                }
            }

            spans.push(PiiSpan::new(
                mat.start(),
                end,
                recognizer.entity_type,
                recognizer.base_score,
                text[mat.start()..end].to_string(),
                DetectionSource::Regex,
            ));
        }
    }

    // Unprefixed phone fragments inside an explicit "+45 ..." / "0045 ..." number are
    // pieces of it, not separate phones; without this the higher-scoring fragment wins
    // the merge and the "+" and trailing digits stay in the text.
    let explicit: Vec<(usize, usize)> = spans
        .iter()
        .filter(|s| s.entity_type == EntityType::Phone && is_explicit_international(&s.text))
        .map(|s| (s.start, s.end))
        .collect();
    if !explicit.is_empty() {
        spans.retain(|s| {
            s.entity_type != EntityType::Phone
                || is_explicit_international(&s.text)
                || !explicit.iter().any(|&(a, b)| s.start < b && a < s.end)
        });
    }

    for recognizer in SECRET_RECOGNIZERS {
        for caps in recognizer.pattern.captures_iter(text) {
            let Some(mat) = caps.get(recognizer.group) else {
                continue;
            };
            let span = PiiSpan::new(
                mat.start(),
                mat.end(),
                EntityType::Password,
                recognizer.base_score,
                mat.as_str().to_string(),
                DetectionSource::Regex,
            );
            // Values assigned to a keyword must look like a secret, not a word.
            // Credentials embedded in a URL (scheme://user:PASSWORD@host) are certain
            // by position, so a plain-letter password is still reported.
            if recognizer.group != 0
                && !std::ptr::eq(recognizer.pattern, &URL_CREDENTIAL_RE)
                && !crate::checksum::validate_secret_value(&span.text)
            {
                continue;
            }
            spans.push(span);
        }
    }

    for recognizer in CONTEXTUAL_RECOGNIZERS {
        for caps in recognizer.pattern.captures_iter(text) {
            let Some(mat) = caps.get(1) else {
                continue;
            };
            if !(recognizer.validate)(mat.as_str()) {
                continue;
            }
            spans.push(PiiSpan::new(
                mat.start(),
                mat.end(),
                recognizer.entity_type,
                recognizer.base_score,
                mat.as_str().to_string(),
                DetectionSource::Regex,
            ));
        }
    }

    for caps in IS_ROLE_RE.captures_iter(text) {
        let name = caps.get(1).map_or("", |m| m.as_str());
        if NOT_A_NAME.contains(&name.to_lowercase().as_str()) {
            continue;
        }
        if let Some(role) = caps.get(2) {
            spans.push(PiiSpan::new(
                role.start(),
                role.end(),
                EntityType::JobTitle,
                0.70,
                role.as_str().to_string(),
                DetectionSource::Regex,
            ));
        }
        if let Some(place) = caps.get(3) {
            if crate::checksum::validate_birthplace_value(place.as_str()) {
                spans.push(PiiSpan::new(
                    place.start(),
                    place.end(),
                    EntityType::Organization,
                    0.75,
                    place.as_str().to_string(),
                    DetectionSource::Regex,
                ));
            }
        }
    }

    spans
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_email_detection() {
        let spans = detect_regex("Contact me at john.doe@example.com please");
        assert_eq!(spans.len(), 1);
        assert_eq!(spans[0].entity_type, EntityType::Email);
        assert_eq!(spans[0].text, "john.doe@example.com");
    }

    #[test]
    fn test_multiple_emails() {
        let spans = detect_regex("Send to a@b.com and c@d.org");
        let emails: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Email)
            .collect();
        assert_eq!(emails.len(), 2);
    }

    #[test]
    fn test_phone_us_format() {
        let spans = detect_regex("Call 212-555-1234");
        let phones: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Phone)
            .collect();
        assert!(phones.len() >= 1);
        assert!(phones[0].text.contains("212"));
    }

    #[test]
    fn test_phone_international() {
        let spans = detect_regex("Call +49 30 12345678");
        let phones: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Phone)
            .collect();
        assert!(phones.len() >= 1);
    }

    #[test]
    fn test_german_numeric_date_is_not_phone() {
        let spans = detect_regex("Geburtsdatum 15.01.1990");
        let phones: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Phone)
            .collect();
        let dates: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Date)
            .collect();

        assert!(phones.is_empty());
        assert_eq!(dates.len(), 1);
        assert_eq!(dates[0].text, "15.01.1990");
    }

    #[test]
    fn test_year_numbers_are_not_phones() {
        let texts = [
            "Born in 1990",
            "Released in 2023",
            "between 2020 and 2024",
            "page 12345",
            "order 1234567",
        ];
        for text in texts {
            let phones: Vec<_> = detect_regex(text)
                .into_iter()
                .filter(|s| s.entity_type == EntityType::Phone)
                .collect();
            assert!(phones.is_empty(), "expected no phones in {text:?}, got {phones:?}");
        }
    }

    #[test]
    fn test_ssn() {
        let spans = detect_regex("SSN: 123-45-6789");
        let ssns: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Ssn)
            .collect();
        assert_eq!(ssns.len(), 1);
        assert_eq!(ssns[0].text, "123-45-6789");
    }

    #[test]
    fn test_credit_card() {
        let spans = detect_regex("Card: 4111-1111-1111-1111");
        let ccs: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::CreditCard)
            .collect();
        assert_eq!(ccs.len(), 1);
    }

    #[test]
    fn test_credit_card_spaces() {
        let spans = detect_regex("Card: 4111 1111 1111 1111");
        let ccs: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::CreditCard)
            .collect();
        assert_eq!(ccs.len(), 1);
    }

    #[test]
    fn test_ip_address() {
        let spans = detect_regex("Server at 192.168.1.1 is down");
        let ips: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::IpAddress)
            .collect();
        assert_eq!(ips.len(), 1);
        assert_eq!(ips[0].text, "192.168.1.1");
    }

    fn texts_of(text: &str, entity_type: EntityType) -> Vec<String> {
        detect_regex(text)
            .into_iter()
            .filter(|s| s.entity_type == entity_type && crate::checksum::validate(s))
            .map(|s| s.text)
            .collect()
    }

    #[test]
    fn test_ipv6_addresses() {
        for (text, want) in [
            ("Serveren svarer på 2001:0db8:85a3:0000:0000:8a2e:0370:7334 i dag", "2001:0db8:85a3:0000:0000:8a2e:0370:7334"),
            ("link-local fe80::1 er sat", "fe80::1"),
            ("adressen 2001:db8::8a2e:370:7334 bruges", "2001:db8::8a2e:370:7334"),
            ("prefix 2001:db8:: er reserveret", "2001:db8::"),
        ] {
            assert_eq!(texts_of(text, EntityType::IpAddress), vec![want.to_string()], "{text}");
        }
    }

    #[test]
    fn test_ipv6_lookalikes_in_code_and_times_are_not_addresses() {
        for text in [
            "let x = f64::MAX;",
            "use abc::def;",
            "kl. 12:30:45 i dag",
            "MAC aa:bb:cc:dd:ee:ff",
            "std::string navn",
        ] {
            assert!(texts_of(text, EntityType::IpAddress).is_empty(), "{text}");
        }
    }

    #[test]
    fn test_cpr_with_typographic_dashes_and_dotted_dates() {
        for (text, want) in [
            ("CPR 010190\u{2011}1234 tak", "010190\u{2011}1234"),
            ("CPR 010190\u{2013}1234 tak", "010190\u{2013}1234"),
            ("CPR 010190\u{2212}1234 tak", "010190\u{2212}1234"),
            ("CPR-nummer: 01.01.90-1234", "01.01.90-1234"),
            ("cpr 01.01.1990-1234", "01.01.1990-1234"),
            ("cpr 01.01.90\u{2013}1234", "01.01.90\u{2013}1234"),
        ] {
            assert_eq!(texts_of(text, EntityType::Cpr), vec![want.to_string()], "{text}");
        }
        // A dotted date followed by a time is not a CPR number, nor is an impossible date.
        assert!(texts_of("Mødet 01.02.24 1430 i salen", EntityType::Cpr).is_empty());
        assert!(texts_of("cpr 31.02.90-1234", EntityType::Cpr).is_empty());
        assert_eq!(texts_of("cpr: 01/01/90-1234", EntityType::Cpr), vec!["01/01/90-1234".to_string()]);
        assert_eq!(texts_of("cpr 01/01/1990-1234", EntityType::Cpr), vec!["01/01/1990-1234".to_string()]);
        // Mixed separators are not a date.
        assert!(texts_of("cpr 01/01.90-1234", EntityType::Cpr).is_empty());
    }

    #[test]
    fn test_cpr_split_across_a_line_break() {
        for (text, want) in [
            ("CPR:\n010190\n-1234 tak", "010190\n-1234"),
            ("010190\n- 1234", "010190\n- 1234"),
            ("Kunde 010190-\n1234 ringede", "010190-\n1234"),
            ("010190 \r\n\u{2013} 1234", "010190 \r\n\u{2013} 1234"),
            ("cpr 01.01.90\n-1234", "01.01.90\n-1234"),
        ] {
            assert_eq!(texts_of(text, EntityType::Cpr), vec![want.to_string()], "{text:?}");
        }
        // The same date rules apply as on one line.
        assert!(texts_of("310290\n-1234", EntityType::Cpr).is_empty());
        // Without a dash, two numbers on separate lines are not joined into a CPR number.
        assert!(texts_of("010190\n1234", EntityType::Cpr).is_empty());
        // Nor across a blank line.
        assert!(texts_of("010190\n\n-1234", EntityType::Cpr).is_empty());
    }

    #[test]
    fn test_written_out_email() {
        for (text, want) in [
            ("skriv til mette (at) gmail (dot) com tak", "mette (at) gmail (dot) com"),
            ("mail: mette.hansen[at]firma.dk", "mette.hansen[at]firma.dk"),
            ("Mette (AT) Firma (DOT) DK", "Mette (AT) Firma (DOT) DK"),
            ("mette(snabel-a)firma.dk", "mette(snabel-a)firma.dk"),
        ] {
            assert_eq!(texts_of(text, EntityType::Email), vec![want.to_string()], "{text}");
        }
        // A bare "at" and a bracket with no domain after it are not addresses.
        assert!(texts_of("meet me at home dot com", EntityType::Email).is_empty());
        assert!(texts_of("prisen (at) betale", EntityType::Email).is_empty());
    }

    #[test]
    fn test_lowercase_iban() {
        assert_eq!(texts_of("iban dk5000400440116243 tak", EntityType::Iban), vec!["dk5000400440116243".to_string()]);
        assert_eq!(texts_of("iban dk50 0040 0440 1162 43", EntityType::Iban), vec!["dk50 0040 0440 1162 43".to_string()]);
        // Right shape, wrong checksum.
        assert!(texts_of("ab12cdefghijklmnop", EntityType::Iban).is_empty());
    }

    #[test]
    fn test_cpr_with_dot_separator() {
        assert_eq!(texts_of("CPR 120166.5152 er oplyst", EntityType::Cpr), vec!["120166.5152".to_string()]);
        // Not a calendar date, so not a CPR number.
        assert!(texts_of("beløb 451366.5152 kr", EntityType::Cpr).is_empty());
    }

    #[test]
    fn test_written_dates_danish_and_english() {
        for (text, want) in [
            ("mødet den 14. maj 1982 blev aflyst", "14. maj 1982"),
            ("frist 3 okt. 2024 kl. 12", "3 okt. 2024"),
            ("signed 14 May 1982 in Odense", "14 May 1982"),
            ("den 1. september 2023", "1. september 2023"),
        ] {
            assert_eq!(texts_of(text, EntityType::Date), vec![want.to_string()], "{text}");
        }
        // A number followed by an ordinary word and a year is not a date.
        assert!(texts_of("12 mand 2024 blev sendt", EntityType::Date).is_empty());
    }

    #[test]
    fn test_ip_address_invalid_octets() {
        // 999.999.999.999 should not match the IP pattern
        let spans = detect_regex("Address 999.999.999.999");
        let ips: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::IpAddress)
            .collect();
        assert_eq!(ips.len(), 0);
    }

    #[test]
    fn test_iban() {
        let spans = detect_regex("IBAN: DE89370400440532013000");
        let ibans: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Iban)
            .collect();
        assert_eq!(ibans.len(), 1);
    }

    #[test]
    fn test_date_iso() {
        let spans = detect_regex("Born on 1990-01-15");
        let dates: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Date)
            .collect();
        assert!(dates.len() >= 1);
    }

    #[test]
    fn test_date_written() {
        let spans = detect_regex("Born on January 15, 2024");
        let dates: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Date)
            .collect();
        assert!(dates.len() >= 1);
    }

    #[test]
    fn test_no_pii() {
        let spans = detect_regex("What is the weather today?");
        assert!(spans.is_empty());
    }

    #[test]
    fn test_empty_input() {
        let spans = detect_regex("");
        assert!(spans.is_empty());
    }

    #[test]
    fn test_mixed_pii() {
        let text = "Hi, my name is David and my email is david@corp.com. Call me at 212-555-1234.";
        let spans = detect_regex(text);
        let types: Vec<_> = spans.iter().map(|s| s.entity_type).collect();
        assert!(types.contains(&EntityType::Email));
        assert!(types.contains(&EntityType::Phone));
    }

    #[test]
    fn test_partial_email_no_match() {
        let spans = detect_regex("not-an-email@");
        let emails: Vec<_> = spans
            .iter()
            .filter(|s| s.entity_type == EntityType::Email)
            .collect();
        assert_eq!(emails.len(), 0);
    }
}
#[cfg(test)]
mod contextual_tests {
    use super::*;

    fn find(text: &str, ty: EntityType) -> Vec<String> {
        detect_regex(text)
            .into_iter()
            .filter(|s| s.entity_type == ty)
            .map(|s| s.text)
            .collect()
    }

    #[test]
    fn id_documents_need_keyword_and_a_digit() {
        assert_eq!(find("Mit pasnummer er 123456789 tak", EntityType::IdDocument), vec!["123456789"]);
        assert_eq!(find("Passport no: X1234567", EntityType::IdDocument), vec!["X1234567"]);
        assert_eq!(find("Kørekortnummer: 12345678", EntityType::IdDocument), vec!["12345678"]);
        assert_eq!(find("driver's license number D1234567", EntityType::IdDocument), vec!["D1234567"]);
        assert!(find("Passport CONTROL is closed", EntityType::IdDocument).is_empty());
        assert!(find("123456789 alone", EntityType::IdDocument).is_empty());
    }

    #[test]
    fn birth_dates_and_places() {
        assert_eq!(find("Jeg er født 14. maj 1982 i Aarhus", EntityType::BirthDate), vec!["14. maj 1982"]);
        assert_eq!(find("Fødselsdato: 14/05/1982", EntityType::BirthDate), vec!["14/05/1982"]);
        assert_eq!(find("Date of birth: 1982-05-14", EntityType::BirthDate), vec!["1982-05-14"]);
        assert_eq!(find("DOB May 14, 1982", EntityType::BirthDate), vec!["May 14, 1982"]);
        assert!(find("Mødet er den 14/05/1982", EntityType::BirthDate).is_empty());
        assert_eq!(find("Min fødselsdato er 22-11-1979", EntityType::BirthDate), vec!["22-11-1979"]);
        assert_eq!(find("hans fødselsdato var 1979-11-05", EntityType::BirthDate), vec!["1979-11-05"]);
        assert_eq!(find("Hendes fødselsdag er den 3. marts 1985", EntityType::BirthDate), vec!["3. marts 1985"]);
        assert_eq!(find("Han gav sin fødselsdato som 15.03.1980", EntityType::BirthDate), vec!["15.03.1980"]);
        assert!(find("firmaets fødselsdag er snart", EntityType::BirthDate).is_empty());
        assert!(find("fødselsdato er ukendt", EntityType::BirthDate).is_empty());
        assert_eq!(find("Jeg er født i Aarhus", EntityType::Location), vec!["Aarhus"]);
        assert_eq!(find("Fødested: Odense", EntityType::Location), vec!["Odense"]);
        assert!(find("Hun er født i Danmark", EntityType::Location).is_empty());
    }

    #[test]
    fn job_titles_need_a_role_word() {
        assert_eq!(find("Titel: Senior Software Engineer", EntityType::JobTitle), vec!["Senior Software Engineer"]);
        assert_eq!(find("Jeg arbejder som sygeplejerske på afdeling 4", EntityType::JobTitle), vec!["sygeplejerske"]);
        assert_eq!(find("She works as a project manager", EntityType::JobTitle), vec!["project manager"]);
        assert!(find("The script works as expected", EntityType::JobTitle).is_empty());
    }

    #[test]
    fn json_labels_and_loose_formats() {
        assert_eq!(find(r#"{"dob": "1979-02-28", "passport": "X9876543"}"#, EntityType::BirthDate), vec!["1979-02-28"]);
        assert_eq!(find(r#"{"dob": "1979-02-28", "passport": "X9876543"}"#, EntityType::IdDocument), vec!["X9876543"]);
        assert_eq!(find(r#""job_title": "Data Engineer""#, EntityType::JobTitle), vec!["Data Engineer"]);
        assert_eq!(find(r#""salary": 720000"#, EntityType::FinancialInfo), vec!["720000"]);
        assert_eq!(find("Arbejdsgiver: LEGO A/S", EntityType::Organization), vec!["LEGO A/S"]);
        assert_eq!(find("Pas: 210456789", EntityType::IdDocument), vec!["210456789"]);
        assert_eq!(find("Ledsagerens pas (nr. 345678901) blev stjålet", EntityType::IdDocument), vec!["345678901"]);
        assert_eq!(find("passport no 21 04 56 789", EntityType::IdDocument), vec!["21 04 56 789"]);
        assert_eq!(find("Kørekort nr: 1234 5678", EntityType::IdDocument), vec!["1234 5678"]);
        assert_eq!(find("born May 14th, 1982", EntityType::BirthDate), vec!["May 14th, 1982"]);
        assert_eq!(find("f. 14-05-1982", EntityType::BirthDate), vec!["14-05-1982"]);
        assert_eq!(find("My income last year was 78 500 EUR.", EntityType::FinancialInfo), vec!["78 500 EUR"]);
        assert_eq!(find("Indkomst 2023: 489.000 kr, formue", EntityType::FinancialInfo), vec!["489.000 kr"]);
        assert_eq!(find("Bruttoløn 52500", EntityType::FinancialInfo), vec!["52500"]);
        assert_eq!(find("salary of around 120k", EntityType::FinancialInfo), vec!["120k"]);
        assert_eq!(find("Hun tjener ca. 40.000 kr/md", EntityType::FinancialInfo), vec!["40.000 kr"]);
        assert!(find("He earned 5000 points", EntityType::FinancialInfo).is_empty());
        assert!(find("passport no 21 04", EntityType::IdDocument).is_empty());
    }

    #[test]
    fn appositive_and_prefixed_roles() {
        assert_eq!(find("Lars Nielsen, afdelingsleder hos Novo Nordisk, har sagt op.", EntityType::JobTitle), vec!["afdelingsleder"]);
        assert_eq!(find("Sofie Madsen — psykolog, Region Hovedstaden", EntityType::JobTitle), vec!["psykolog"]);
        assert_eq!(find("Mette S. | CFO | Carlsberg", EntityType::JobTitle), vec!["CFO"]);
        assert_eq!(find("Peter Holm, direktør i Nordlys Consulting ApS", EntityType::JobTitle), vec!["direktør"]);
        assert_eq!(find("Our CTO Anna Lund joined", EntityType::JobTitle), vec!["CTO"]);
        assert_eq!(find("Hun er sygeplejerske, som er softwareudvikler hos Netcompany", EntityType::JobTitle), vec!["softwareudvikler"]);
        assert!(find("Hej Lars, leder du efter noget?", EntityType::JobTitle).is_empty());
    }

    #[test]
    fn plain_sentences_with_role_and_workplace() {
        let text = "Aviaja Petersen er webudvikler i DI.";
        assert_eq!(find(text, EntityType::JobTitle), vec!["webudvikler"]);
        assert_eq!(find(text, EntityType::Organization), vec!["DI"]);
        let en = "Emily Walker is a senior nurse at Rigshospitalet";
        assert_eq!(find(en, EntityType::JobTitle), vec!["senior nurse"]);
        assert_eq!(find(en, EntityType::Organization), vec!["Rigshospitalet"]);
        assert_eq!(find("Hun arbejder hos Novo Nordisk", EntityType::Organization), vec!["Novo Nordisk"]);
        assert_eq!(find("He works at Maersk", EntityType::Organization), vec!["Maersk"]);
        assert!(find("Hvad er en udvikler?", EntityType::JobTitle).is_empty());
        assert!(find("Jeg er læge", EntityType::JobTitle).is_empty());
        assert!(find("Han arbejder i Danmark", EntityType::Organization).is_empty());
    }

    #[test]
    fn salary_and_debt_amounts() {
        assert_eq!(find("Min løn er 45.000 kr om måneden", EntityType::FinancialInfo), vec!["45.000 kr"]);
        assert_eq!(find("Salary: $85,000", EntityType::FinancialInfo), vec!["$85,000"]);
        assert_eq!(find("Jeg har en gæld på 2 millioner kr", EntityType::FinancialInfo), vec!["2 millioner kr"]);
        assert!(find("Løn 12 timer", EntityType::FinancialInfo).is_empty());
    }

    #[test]
    fn usernames_after_a_keyword() {
        assert_eq!(find("auth: login failed user=karenb ip=1.2.3.4", EntityType::Username), vec!["karenb"]);
        assert_eq!(find("bruger: hj_nielsen kan ikke logge ind", EntityType::Username), vec!["hj_nielsen"]);
        assert_eq!(find("Adgang til intra og brugernavn hj_nielsen", EntityType::Username), vec!["hj_nielsen"]);
        assert_eq!(find("username is mads.k92 and", EntityType::Username), vec!["mads.k92"]);
        assert_eq!(find("File \"C:\\Users\\mlarsen_dev\\work\\main.py\"", EntityType::Username), vec!["mlarsen_dev"]);
        assert_eq!(find("cd /home/karenb/projects", EntityType::Username), vec!["karenb"]);
        // system accounts, words and numbers are not usernames
        assert!(find("user=admin and user=root", EntityType::Username).is_empty());
        assert!(find("user=12345 uid: 1000", EntityType::Username).is_empty());
        assert!(find("brugernavn og password skal udfyldes", EntityType::Username).is_empty());
        assert!(find("C:\\Users\\Public\\Documents\\x", EntityType::Username).is_empty());
    }

    #[test]
    fn handles_need_an_underscore_or_digit() {
        assert_eq!(find("følg mig på @lenelund_dk i dag", EntityType::Username), vec!["@lenelund_dk"]);
        assert_eq!(find("@mads92 skrev det", EntityType::Username), vec!["@mads92"]);
        assert!(find("@Override public void run()", EntityType::Username).is_empty());
        assert!(find("@media (max-width: 600px)", EntityType::Username).is_empty());
        assert!(find("@app.route('/x') og lars@firma.dk", EntityType::Username).is_empty());
        assert!(find("icon@2x.png", EntityType::Username).is_empty());
    }
}

#[cfg(test)]
mod phone_tests {
    use super::*;

    fn phones(text: &str) -> Vec<String> {
        detect_regex(text)
            .into_iter()
            .filter(|s| s.entity_type == EntityType::Phone)
            .map(|s| s.text)
            .collect()
    }

    /// Every phone span the recognizers emit for `text` is exactly `expected`
    /// (duplicates from the generic and the Danish rule are fine).
    fn assert_one_phone(text: &str, expected: &str) {
        let found = phones(text);
        assert!(!found.is_empty(), "no phone in {text:?}");
        for f in &found {
            assert_eq!(f, expected, "in {text:?}, all phones: {found:?}");
        }
    }

    #[test]
    fn danish_prefixed_numbers_need_a_2_to_9_first_digit() {
        // Real Danish subscriber numbers start with 2-9; the Danish rules say so.
        assert_one_phone("Jeg kan kontaktes på +45 50930610.", "+45 50930610");
        assert_one_phone("tlf +45 28 71 40 93 tak", "+45 28 71 40 93");
        assert_one_phone("tlf +4550930610 tak", "+4550930610");
        assert_one_phone("tlf +45-50-93-06-10 tak", "+45-50-93-06-10");
        assert_one_phone("tlf +45 5093 0610 tak", "+45 5093 0610");
        assert_one_phone("tlf +45.50.93.06.10 tak", "+45.50.93.06.10");
        assert_one_phone("tlf 0045 50930610 tak", "0045 50930610");
        assert_one_phone("tlf (+45) 50 93 06 10 tak", "(+45) 50 93 06 10");
        assert_one_phone("Ring +45 28 71 40 93 nu", "+45 28 71 40 93");
        // The Danish rule itself does not accept a 0/1 first digit, with or without prefix.
        // (An unprefixed fragment such as "45 12 34 56" inside "+45 12 34 56 78" may match; it is
        // removed in detect_regex, so only a match starting at the prefix would be a real hit.)
        for text in ["+45 12 34 56 78", "+4512345678", "0045 12345678", "+45 02 34 56 78", "12 34 56 78", "02 34 56 78"] {
            assert!(DK_PHONE_RE.find(text).map_or(true, |m| m.start() > 0), "DK rule matched {text:?}");
        }
        assert!(DK_PHONE_RE.is_match("+45 50930610"));
    }

    #[test]
    fn plus_45_with_a_1_first_digit_is_only_a_generic_international_match() {
        // Not a valid Danish number, but a well-formed "+<cc> ..." one: the generic rule reports the
        // whole number (all four pairs, with the "+") at its lower score 0.70, nothing from the
        // Danish rules (0.80). The TS placeholder filter then decides about "12 34 56 78".
        let spans: Vec<_> = detect_regex("tlf +45 12 34 56 78 tak")
            .into_iter()
            .filter(|s| s.entity_type == EntityType::Phone)
            .collect();
        assert!(!spans.is_empty());
        for s in &spans {
            assert_eq!(s.text, "+45 12 34 56 78");
            assert!((s.score - 0.70).abs() < 1e-9, "{s:?}");
        }
    }

    #[test]
    fn danish_grouped_numbers_without_prefix() {
        assert_one_phone("tlf 20 12 34 56 tak", "20 12 34 56");
        assert_one_phone("Mobilnr.: 20 34 56 78", "20 34 56 78");
        // A 1/0 first digit is not a Danish number: the Danish rules ignore it.
        assert!(DK_PHONE_RE.find("12 34 56 78").is_none());
    }

    #[test]
    fn bare_eight_digit_runs_are_low_score_candidates_with_a_2_to_9_first_digit() {
        // The recognizer emits a bare 8-digit run starting 2-9 at 0.36, but only when a phone cue stands
        // within ~30 characters before it; the pipeline then keeps it via the same-line keyword boost.
        for text in ["tlf 20123456 tak", "tlf 50930610 tak", "ring 50930610"] {
            let spans: Vec<_> = detect_regex(text)
                .into_iter()
                .filter(|s| s.entity_type == EntityType::Phone)
                .collect();
            assert_eq!(spans.len(), 1, "{text:?}: {spans:?}");
            assert!((spans[0].score - BARE_PHONE_SCORE).abs() < 1e-9, "{text:?}: {spans:?}");
        }
        // First digit 0 or 1, or not eight digits: no bare candidate.
        // No cue before the number (an order number, or the word only after it): no candidate at all.
        assert!(phones("ordre 50930610").is_empty());
        assert!(phones("50930610 tlf").is_empty());
        assert!(phones("tlf 12345678 tak").is_empty());
        assert!(phones("tlf 02345678 tak").is_empty());
        assert!(phones("tlf 1234567 tak").is_empty());
        assert!(phones("tlf 123456789 tak").is_empty());
    }

    #[test]
    fn international_numbers_match_in_full() {
        assert_one_phone("Call +49 30 12 34 56 78 now", "+49 30 12 34 56 78");
        assert_one_phone("Call +49 30 12345678 now", "+49 30 12345678");
        assert_one_phone("Call +1 212 555 1234 now", "+1 212 555 1234");
        assert_one_phone("Call +1-212-555-1234 now", "+1-212-555-1234");
        assert_one_phone("Call +44 20 7946 0958 now", "+44 20 7946 0958");
        assert_one_phone("Call +442079460958.", "+442079460958");
    }

    #[test]
    fn international_match_does_not_swallow_neighbours() {
        // +45 numbers have exactly 8 national digits.
        assert_one_phone("+45 12 34 56 78 2024", "+45 12 34 56 78");
        assert_one_phone("tlf +4512345678 90 tak", "+4512345678");
        // Other numbers are capped at 15 digits (E.164).
        let found = phones("+49 30 12 34 56 78 90 12 34 56");
        assert!(!found.is_empty());
        for f in &found {
            assert!(f.chars().filter(|c| c.is_ascii_digit()).count() <= 15, "{f:?}");
        }
    }

    #[test]
    fn plus_followed_by_few_digits_is_not_a_phone() {
        assert!(phones("Score: +1000 points").is_empty());
        assert!(phones("Temperatur +2024 grader").is_empty());
        assert!(phones("Ændring +45 12 34").is_empty());
    }

    #[test]
    fn leading_plus_is_part_of_the_span() {
        let spans = detect_regex("ring +45 12 34 56 78");
        let start = "ring ".len();
        assert!(
            spans
                .iter()
                .filter(|s| s.entity_type == EntityType::Phone)
                .all(|s| s.start == start && s.end == "ring +45 12 34 56 78".len()),
            "{spans:?}"
        );
    }

    #[test]
    fn non_phone_digit_patterns_stay_clean() {
        for text in [
            "Born 1990-01-15 and 2024",
            "Released 12/05/2023",
            "CPR 010170-1234 tak",
            "cpr 0101701234 tak",
            "Reference 300290-1234",
            "konto 1234-1234567890",
            "IBAN DK50 0040 0440 1162 43",
            "order 1234567 shipped",
            "page 12345 of 99999",
            "year 2023 and 2024",
            "ip 192.168.100.1",
            "Kort 4111 1111 1111 1111",
        ] {
            let found: Vec<_> = detect_regex(text)
                .into_iter()
                .filter(|s| s.entity_type == EntityType::Phone)
                .collect();
            // Fragments of IP/IBAN/card/CPR numbers are removed later in the pipeline; here
            // we only assert that nothing phone-shaped carries a "+" or the 0045 prefix.
            assert!(
                found.iter().all(|s| !is_explicit_international(&s.text)),
                "unexpected explicit phone in {text:?}: {found:?}"
            );
        }
    }

    #[test]
    fn trim_international_bounds() {
        assert_eq!(trim_international("+45 12 34 56 78 2024"), Some("+45 12 34 56 78".len()));
        assert_eq!(trim_international("+1000"), None);
        assert_eq!(trim_international("+45123456789"), None);
        assert_eq!(trim_international("(+45) 12 34 56 78"), Some("(+45) 12 34 56 78".len()));
    }
}

#[cfg(test)]
mod email_and_secret_tests {
    use super::*;

    fn find(text: &str, ty: EntityType) -> Vec<String> {
        detect_regex(text)
            .into_iter()
            .filter(|s| s.entity_type == ty)
            .map(|s| s.text)
            .collect()
    }

    #[test]
    fn password_directly_after_keyword() {
        assert_eq!(find("Adgangskoden Køkkenhave#82 stod på en post-it", EntityType::Password), vec!["Køkkenhave#82"]);
        assert_eq!(find("The password Summer2024! was reused", EntityType::Password), vec!["Summer2024!"]);
        assert_eq!(find("Kodeordet Fjord7Bro blev delt", EntityType::Password), vec!["Fjord7Bro"]);
        // The sentence's full stop is not part of the password; a closing "!" is.
        assert_eq!(find("Hun fik adgangskoden ApricotRiver!63.", EntityType::Password), vec!["ApricotRiver!63"]);
        assert_eq!(find("Han skrev adgangskoden Sommer2024!", EntityType::Password), vec!["Sommer2024!"]);
        // Ordinary prose after the keyword has no digit or symbol, or is too short.
        assert!(find("Adgangskoden skal ændres hver sjette måned", EntityType::Password).is_empty());
        assert!(find("password policy was revised in March", EntityType::Password).is_empty());
        assert!(find("Kodeordet udløber snart", EntityType::Password).is_empty());
        assert!(find("pinkode 1234 virker ikke", EntityType::Password).is_empty());
        assert!(find("password reset-link sendt", EntityType::Password).is_empty());
        // Log lines: the keyword inside an identifier, and key=value pairs, are not a password.
        assert!(find("action=login result=bad_password attempt=3", EntityType::Password).is_empty());
        assert!(find("auth failed, password attempt=3 of 5", EntityType::Password).is_empty());
        assert!(find("wrong-password retry4x", EntityType::Password).is_empty());
    }

    #[test]
    fn salary_and_debt_in_more_currencies() {
        assert_eq!(find("Annual salary GBP 47,850 before tax", EntityType::FinancialInfo), vec!["GBP 47,850"]);
        assert_eq!(find("Min gæld er NOK 120.000", EntityType::FinancialInfo), vec!["NOK 120.000"]);
        assert_eq!(find("Månedsløn: 52.000 SEK", EntityType::FinancialInfo), vec!["52.000 SEK"]);
        // A price without a salary/debt keyword stays unflagged.
        assert!(find("The laptop costs GBP 1,299 at Currys", EntityType::FinancialInfo).is_empty());
    }

    #[test]
    fn emails_with_danish_letters() {
        assert_eq!(find("mail søren@firma.dk tak", EntityType::Email), vec!["søren@firma.dk"]);
        assert_eq!(find("mail Bjørn.Æble@firma.dk.", EntityType::Email), vec!["Bjørn.Æble@firma.dk"]);
        assert_eq!(find("mail mads@æble.dk tak", EntityType::Email), vec!["mads@æble.dk"]);
        assert_eq!(find("mail jürgen@münchen.de", EntityType::Email), vec!["jürgen@münchen.de"]);
        // unchanged behaviour
        assert_eq!(find("<a.b@c.dk>, (x@y.dk)", EntityType::Email), vec!["a.b@c.dk", "x@y.dk"]);
        assert!(find("not-an-email@", EntityType::Email).is_empty());
        assert!(find("a@@b.dk og @ gmail.com", EntityType::Email).is_empty());
    }

    #[test]
    fn danish_secret_keywords_with_connectors_and_quotes() {
        assert_eq!(find("Hun ændrede sit kodeord til Sommer2024!", EntityType::Password), vec!["Sommer2024!"]);
        assert_eq!(find("Kunden har oplyst, at hans adgangskode \"Sikker2024!\" er udløbet", EntityType::Password), vec!["Sikker2024!"]);
        assert_eq!(find("Min sikkerhedstoken er Abc123XyZ789", EntityType::Password), vec!["Abc123XyZ789"]);
        assert_eq!(find("Han fik udstedt en sikkerhedskode: AKJ983ZXL72", EntityType::Password), vec!["AKJ983ZXL72"]);
        assert_eq!(find("jeg har glemt min adgangskode og brugte \"Sommer2023!\" sidst", EntityType::Password), vec!["Sommer2023!"]);
        assert_eq!(find("skal opdatere passwordet \"Sikker123!\"", EntityType::Password), vec!["Sikker123!"]);
        assert_eq!(find("adgangskoden til systemet er Kd9#pQr7x", EntityType::Password), vec!["Kd9#pQr7x"]);
        // plain words are not secrets
        assert!(find("kodeord til systemet bliver skiftet i morgen", EntityType::Password).is_empty());
        assert!(find("Husk at skifte adgangskoden hver sjette måned", EntityType::Password).is_empty());
        assert!(find("vi bruger et token som identifikation", EntityType::Password).is_empty());
        assert!(find("password was \"changeme\"", EntityType::Password).is_empty());
    }

    #[test]
    fn url_credentials_are_reported_even_when_the_password_is_a_word() {
        assert_eq!(find("https://user:secretpass@host.dk/x", EntityType::Password), vec!["secretpass"]);
        assert_eq!(find("postgres://app:hunter2@db:5432/x", EntityType::Password), vec!["hunter2"]);
        // keyword assignments still need a secret-looking value
        assert!(find("password: required", EntityType::Password).is_empty());
    }
}

#[cfg(test)]
mod bank_label_tests {
    use super::*;

    /// BANK_ACCOUNT spans at the keyword-anchored score (the old digit-pair rule is 0.40).
    fn labelled_accounts(text: &str) -> Vec<String> {
        detect_regex(text)
            .into_iter()
            .filter(|s| s.entity_type == EntityType::BankAccount && s.score >= 0.85)
            .map(|s| s.text)
            .collect()
    }

    #[test]
    fn written_reg_and_konto_layouts() {
        assert_eq!(labelled_accounts("Reg. 5678 konto 9876543210"), vec!["5678 konto 9876543210"]);
        assert_eq!(labelled_accounts("reg 5678 konto 9876543210 tak"), vec!["5678 konto 9876543210"]);
        assert_eq!(labelled_accounts("Reg.nr. 5678, kontonr. 9876543210."), vec!["5678, kontonr. 9876543210"]);
        assert_eq!(labelled_accounts("Regnr: 5678 og konto nr. 9876543210"), vec!["5678 og konto nr. 9876543210"]);
        assert_eq!(
            labelled_accounts("REGISTRERINGSNUMMER 5678 KONTONUMMER: 9876543210"),
            vec!["5678 KONTONUMMER: 9876543210"]
        );
        assert_eq!(labelled_accounts("Reg. 5678 konto 98765432"), vec!["5678 konto 98765432"]);
        assert_eq!(labelled_accounts("Reg. 5678 konto 987654"), vec!["5678 konto 987654"]);
        assert_eq!(labelled_accounts("Bankkonto\tReg. 5678 konto 9876543210"), vec!["5678 konto 9876543210"]);
    }

    #[test]
    fn reversed_layout_needs_both_keywords() {
        assert_eq!(labelled_accounts("konto 9876543210 reg 5678"), vec!["9876543210 reg 5678"]);
        assert_eq!(labelled_accounts("Kontonr. 9876543210 og reg.nr. 5678"), vec!["9876543210 og reg.nr. 5678"]);
        assert!(labelled_accounts("konto 9876543210").is_empty());
    }

    #[test]
    fn needs_both_keywords_and_the_right_digit_counts() {
        for text in [
            "5678 9876543210",
            "Budget 2026\t125000\t98250.5",
            "5678\t9876543210",
            "CPR 010170-1234",
            "Ordrenummer 12345678",
            "konto 9876543210",
            "reg 5678",
            "Reg. 5678 og noget andet 9876543210",
            "registrering 5678 konto 9876543210",
            "bankreg 5678 konto 9876543210",
            "Reg. 5678 konto 12345",
            "Reg. 5678 konto 12345678901",
            "reg 56789 konto 9876543210",
            "reg 567 konto 9876543210",
        ] {
            assert!(labelled_accounts(text).is_empty(), "{text:?}: {:?}", labelled_accounts(text));
        }
    }

    #[test]
    fn the_extensions_own_generated_account_is_not_reported_again() {
        // "reg 1234 konto 1234567xxx" is what the extension writes when it replaces an account.
        for text in ["Reg. 1234 konto 1234567890", "reg 1234 konto 1234567891", "Reg.nr. 1234 kontonr. 1234567000"] {
            assert!(labelled_accounts(text).is_empty(), "{text:?}: {:?}", labelled_accounts(text));
        }
        assert_eq!(labelled_accounts("Reg. 1234 konto 7654321098"), vec!["1234 konto 7654321098"]);
    }

    #[test]
    fn not_the_extensions_own_account_helper() {
        assert!(!not_the_extensions_own_account("1234 konto 1234567890"));
        assert!(!not_the_extensions_own_account("1234konto1234567999"));
        assert!(not_the_extensions_own_account("5678 konto 9876543210"));
        assert!(not_the_extensions_own_account("1234 konto 7654321098"));
    }
}

#[cfg(test)]
mod phone_noise_tests {
    use super::*;

    fn phones(text: &str) -> Vec<String> {
        detect_regex(text)
            .into_iter()
            .filter(|s| s.entity_type == EntityType::Phone)
            .map(|s| s.text)
            .collect()
    }

    fn assert_no_phone(text: &str) {
        let found = phones(text);
        assert!(found.is_empty(), "unexpected phone(s) {found:?} in {text:?}");
    }

    fn assert_has_phone(text: &str, expected: &str) {
        let found = phones(text);
        assert!(found.iter().any(|f| f == expected), "expected {expected:?} in {text:?}, got {found:?}");
    }

    #[test]
    fn dot_grouped_amounts_are_not_phones() {
        assert_no_phone("Værdipapirer 28.887.000 27.005.000 28.367.000");
        assert_no_phone("Resultat 359.730.631 360.595.706 865.075 Overskud");
        assert_no_phone("Landsbyudviklingspulje 36.645 31.520 29.401 28.020");
        assert_no_phone("Sum 123 456 789");
    }

    #[test]
    fn amounts_with_decimal_comma_or_unit_are_not_phones() {
        assert_no_phone("Saldo 2,08 243 27 pr. måned");
        assert_no_phone("Beløb 61 73,4 77,9 82,8");
        assert_no_phone("Tilskud på 12 345 678 kr til projektet");
        assert_no_phone("Budget 123 456 789 mio. samlet");
        assert_no_phone("Udgift DKK 123.456.789 i alt");
        assert_no_phone("Stigning på 20 34 56 78 %");
    }

    #[test]
    fn case_and_document_numbers_are_not_phones() {
        assert_no_phone("Sagsnr. 31 13 13 67 behandlet");
        assert_no_phone("J.nr.: 26-0198241 modtaget");
        assert_no_phone("Dok-ID 26 40 01 75 vedlagt");
        assert_no_phone("Bilag 20 14 66 17 til punkt 3");
        assert_no_phone("CVR 20814616 og EAN 57980");
        assert_no_phone("Ref. 28 71 40 93 senest");
        assert_no_phone("Matr. nr. 12 34 56 78");
    }

    #[test]
    fn digits_inside_longer_tokens_are_not_phones() {
        assert_no_phone("Plan 03-020-020 - Krebsestien");
        assert_no_phone("Kommuneplan 2025-2037 20 for Ikast");
        assert_no_phone("Perioden 2027 2028 2029 2030 i alt");
        assert_no_phone("sti/28 71 40 93/90 vedlagt");
        assert_no_phone("kode AB-28 71 40 93 gælder");
        assert_no_phone("dato 28-09-2026 183 2");
        assert_no_phone("Ordre S00-18-26 afsluttet");
    }

    #[test]
    fn bare_eight_digits_need_a_phone_cue_before_them() {
        assert_no_phone("Løbenummer 50930610 er oprettet");
        assert_no_phone("50930610 er mit tlf");
        assert_no_phone("Se tlf. i oversigten over alle de mange afdelinger og kontorer. Linje 50930610");
        assert_has_phone("Tlf. 50930610 på kontoret", "50930610");
        assert_has_phone("Ring på 50930610 i dag", "50930610");
        assert_has_phone("mobil: 50930610", "50930610");
        assert_has_phone("Kontakt Mette 50930610", "50930610");
    }

    #[test]
    fn real_phones_still_match() {
        assert_has_phone("Kontakt: +45 12 34 56 78", "+45 12 34 56 78");
        assert_has_phone("tlf 0045 50930610 tak", "0045 50930610");
        assert_has_phone("Tlf. 47 78 40 00 mail@kommune.dk", "47 78 40 00");
        assert_has_phone("TLF. 46 11 47 00 | Skole", "46 11 47 00");
        assert_has_phone("Tlf.nr. 50 93 06 10", "50 93 06 10");
        assert_has_phone("Telefon nr. 50930610", "50930610");
        assert_has_phone("Mobil 20 11 20 20 eller", "20 11 20 20");
        assert_has_phone("Call +1-212-555-1234 now", "+1-212-555-1234");
        assert_has_phone("ring 28 71 40 93.", "28 71 40 93");
        assert_has_phone("Tlf: (030) 1234567", "(030) 1234567");
        assert_has_phone("Tlf. 50930610/20304050 kontoret", "50930610");
        assert_has_phone("Tlf. 50930610,20304050 kontoret", "50930610");
    }
}
