//! The user's calendar, read from its secret iCal link (Google Calendar's
//! "Secret address in iCal format", Outlook's published calendar): read
//! only, no sign-in. The frontend parses the events; fetching happens here
//! so the calendar server's CORS rules don't apply.

use std::time::Duration;

use tauri::command;

/// Longest a calendar may take to answer: meetings shouldn't wait on it.
const TIMEOUT: Duration = Duration::from_secs(8);
/// Largest calendar read (a busy multi-year calendar is a few MB).
const MAX_BYTES: usize = 8 * 1024 * 1024;

/// The URL to fetch: `webcal://` (how calendars often share links) is HTTPS.
pub(crate) fn calendar_url(url: &str) -> Result<String, String> {
    let url = url.trim();
    let url = if let Some(rest) = url.strip_prefix("webcal://") {
        format!("https://{rest}")
    } else {
        url.to_string()
    };
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Paste the calendar's iCal link (it starts with https:// or webcal://)".to_string());
    }
    Ok(url)
}

/// The calendar's iCal text, from its link.
#[command]
pub async fn fetch_calendar(url: String) -> Result<String, String> {
    let url = calendar_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .build()
        .map_err(|e| format!("Couldn't reach the calendar: {e}"))?;
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Couldn't reach the calendar: {}", e.without_url()))?;
    if !response.status().is_success() {
        return Err(format!("The calendar answered {}: check the link", response.status()));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("Couldn't read the calendar: {}", e.without_url()))?;
    if bytes.len() > MAX_BYTES {
        return Err("The calendar is too large to read".to_string());
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    if !text.contains("BEGIN:VCALENDAR") {
        return Err("This link isn't an iCal calendar: use its secret iCal address".to_string());
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_calendar_link_is_https_and_webcal_becomes_https() {
        assert_eq!(calendar_url(" webcal://calendar.example/x.ics ").unwrap(), "https://calendar.example/x.ics");
        assert_eq!(calendar_url("https://calendar.google.com/x/basic.ics").unwrap(), "https://calendar.google.com/x/basic.ics");
        assert!(calendar_url("file:///C:/x.ics").is_err());
        assert!(calendar_url("").is_err());
    }
}
