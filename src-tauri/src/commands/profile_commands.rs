//! Profiles: several people on one NexQ (you, your partner). Switching loads
//! the profile's own documents; its meetings and search index follow, as
//! their queries read the active profile (see `db::profiles`).

use tauri::{command, State};

use crate::context;
use crate::db;
use crate::state::AppState;

/// The active profile's id ("default" for the first one).
#[command]
pub async fn get_active_profile(state: State<'_, AppState>) -> Result<String, String> {
    let db_arc = state.database.as_ref().ok_or("Database not initialized")?;
    let db_guard = db_arc.lock().map_err(|_| "Database lock poisoned".to_string())?;
    db::profiles::active_profile(db_guard.connection()).map_err(|e| e.to_string())
}

/// Makes `id` the active profile and loads its documents in place of the
/// previous profile's (their files stay on disk). Not during a meeting.
#[command]
pub async fn set_active_profile(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let id = id.trim().to_string();
    if id.is_empty() {
        return Err("A profile needs an id".to_string());
    }
    let db_arc = state.database.as_ref().ok_or("Database not initialized")?;
    let stored = {
        let db_guard = db_arc.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let conn = db_guard.connection();
        db::profiles::set_active_profile(conn, &id).map_err(|e| e.to_string())?;
        db::context::list_context_resources(conn).map_err(|e| e.to_string())?
    };
    if let Some(ctx_arc) = &state.context {
        let mut ctx = ctx_arc.lock().map_err(|_| "Context lock poisoned".to_string())?;
        ctx.unload_all();
        for res in stored {
            let resource = context::ContextResource {
                id: res.id.clone(),
                name: res.name,
                file_type: res.file_type,
                file_path: res.file_path,
                size_bytes: res.size_bytes as u64,
                token_count: res.token_count as usize,
                preview: res.preview,
                loaded_at: res.loaded_at,
            };
            if let Err(e) = ctx.restore_resource(resource) {
                log::warn!("Profile {}: document {} not loaded: {}", id, res.id, e);
            }
        }
        log::info!("Profile {} active: {} document(s) loaded", id, ctx.list_resources().len());
    }
    Ok(())
}
