//! Profiles: several people using NexQ on one computer (you, your partner),
//! each with their own CV and documents, search index and meetings. The
//! active profile is kept in `app_state`; the queries for documents,
//! meetings and the search index read it through [`CURRENT_PROFILE`], so
//! callers don't pass it around.

use rusqlite::{params, Connection, OptionalExtension};

use super::DatabaseError;

/// The profile that everything before profiles existed belongs to.
pub const DEFAULT_PROFILE: &str = "default";

/// SQL for the active profile's id, to use inside a query.
pub const CURRENT_PROFILE: &str = "COALESCE((SELECT value FROM app_state WHERE key = 'active_profile'), 'default')";

/// SQL condition: the search-index chunk source in column `file_id` (e.g.
/// "c.file_id") belongs to the active profile, as one of its documents or
/// meetings.
pub fn chunk_in_profile(file_id: &str) -> String {
    format!(
        "({file_id} IN (SELECT id FROM context_resources WHERE profile_id = {p}) \
         OR {file_id} IN (SELECT id FROM meetings WHERE profile_id = {p}))",
        p = CURRENT_PROFILE
    )
}

/// The active profile's id.
pub fn active_profile(conn: &Connection) -> Result<String, DatabaseError> {
    let value: Option<Option<String>> = conn
        .query_row("SELECT value FROM app_state WHERE key = 'active_profile'", [], |row| row.get(0))
        .optional()?;
    Ok(value.flatten().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| DEFAULT_PROFILE.to_string()))
}

/// Makes `id` the active profile.
pub fn set_active_profile(conn: &Connection, id: &str) -> Result<(), DatabaseError> {
    conn.execute(
        "INSERT INTO app_state (key, value) VALUES ('active_profile', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{context, meetings, migrations, rag};

    fn doc(id: &str) -> context::ContextResource {
        context::ContextResource {
            id: id.to_string(),
            name: format!("{id}.pdf"),
            file_type: "pdf".to_string(),
            file_path: format!("C:/x/{id}.pdf"),
            size_bytes: 1,
            token_count: 1,
            preview: String::new(),
            loaded_at: "2026-11-11T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn each_profile_sees_only_its_own_documents_meetings_and_index() {
        let conn = Connection::open_in_memory().unwrap();
        migrations::run(&conn).unwrap();
        assert_eq!(active_profile(&conn).unwrap(), DEFAULT_PROFILE);

        // What exists before profiles is the default profile's.
        context::add_context_resource(&conn, &doc("cv-hicham")).unwrap();
        let mine = meetings::create_meeting(&conn, "Entrevue SOQUIJ").unwrap();
        conn.execute(
            "INSERT INTO rag_chunks (chunk_id, file_id, chunk_index, text, token_count, created_at) VALUES ('c1', 'cv-hicham', 0, 'architecte', 1, 'now')",
            [],
        )
        .unwrap();

        set_active_profile(&conn, "wife").unwrap();
        assert_eq!(active_profile(&conn).unwrap(), "wife");
        assert!(context::list_context_resources(&conn).unwrap().is_empty());
        assert!(meetings::list_meetings(&conn, 50, 0).unwrap().is_empty());
        assert_eq!(rag::get_index_status(&conn).unwrap().total_chunks, 0);
        context::add_context_resource(&conn, &doc("cv-wife")).unwrap();
        meetings::create_meeting(&conn, "Entrevue Desjardins").unwrap();
        // Clearing her index leaves the other profile's.
        rag::clear_all_chunks(&conn).unwrap();

        set_active_profile(&conn, DEFAULT_PROFILE).unwrap();
        let docs: Vec<String> = context::list_context_resources(&conn).unwrap().into_iter().map(|d| d.id).collect();
        assert_eq!(docs, vec!["cv-hicham".to_string()]);
        let list = meetings::list_meetings(&conn, 50, 0).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, mine.id);
        assert_eq!(rag::get_index_status(&conn).unwrap().total_chunks, 1);
    }
}
