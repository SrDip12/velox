//! Tauri IPC commands for Agent Skills (`SKILL.md`, lane V1).

use crate::domain::config::velox_config_dir;
use crate::domain::error::{VeloxError, VeloxResult};
use crate::skills::catalog::find_catalog_skill;
use crate::skills::github::{
    fetch_skill_from_github, fetch_skill_md_preview, parse_github_skill_url,
};
use crate::skills::manager::{
    self, InstallMeta, InstallSkillResult, SetSkillTargetsResult, SkillContent, SkillOrigin,
    SkillPaths, SkillsOverview,
};
use std::path::PathBuf;

fn skill_paths() -> VeloxResult<SkillPaths> {
    let home = dirs::home_dir()
        .ok_or_else(|| VeloxError::Config("Home directory not found".to_string()))?;
    let cfg_dir = velox_config_dir();
    let claude_config_dir = std::env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    Ok(SkillPaths {
        home,
        store_dir: cfg_dir.join("skills"),
        registry_path: cfg_dir.join("skills.json"),
        claude_config_dir,
    })
}

/// Curated catalog + Velox-managed installed skills + externally discovered user skills +
/// detected agent targets.
#[tauri::command]
pub async fn list_skills() -> VeloxResult<SkillsOverview> {
    let paths = skill_paths()?;
    tokio::task::spawn_blocking(move || manager::list(&paths))
        .await
        .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Downloads a curated catalog skill from its verified GitHub source and syncs it to `targets`.
#[tauri::command]
pub async fn install_catalog_skill(
    id: String,
    targets: Vec<String>,
) -> VeloxResult<InstallSkillResult> {
    let entry = find_catalog_skill(&id)
        .ok_or_else(|| VeloxError::InvalidInput(format!("Unknown catalog skill: '{id}'")))?;
    let spec = parse_github_skill_url(&entry.source_url)?;
    let bundle = fetch_skill_from_github(&spec).await?;
    let paths = skill_paths()?;
    tokio::task::spawn_blocking(move || {
        manager::install_bundle(
            &paths,
            None,
            &bundle,
            InstallMeta {
                origin: SkillOrigin::Catalog,
                catalog_id: Some(entry.id),
                source_url: Some(entry.source_url),
                source_path: None,
            },
            &targets,
        )
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Downloads and validates a skill from a GitHub URL (`https://github.com/<owner>/<repo>...`)
/// and syncs it to `targets`.
#[tauri::command]
pub async fn install_skill_from_github(
    url: String,
    targets: Vec<String>,
) -> VeloxResult<InstallSkillResult> {
    let spec = parse_github_skill_url(&url)?;
    let bundle = fetch_skill_from_github(&spec).await?;
    let paths = skill_paths()?;
    let id_hint = spec.suggested_name().to_string();
    let canonical_url = spec.canonical_url;
    tokio::task::spawn_blocking(move || {
        manager::install_bundle(
            &paths,
            Some(&id_hint),
            &bundle,
            InstallMeta {
                origin: SkillOrigin::Github,
                catalog_id: None,
                source_url: Some(canonical_url),
                source_path: None,
            },
            &targets,
        )
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Validates and installs a skill from a local folder containing `SKILL.md`.
#[tauri::command]
pub async fn install_skill_from_folder(
    path: String,
    targets: Vec<String>,
) -> VeloxResult<InstallSkillResult> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.contains(['\r', '\n', '\0']) {
        return Err(VeloxError::InvalidInput(
            "Give a valid local skill folder path".to_string(),
        ));
    }
    let folder = PathBuf::from(trimmed);
    let paths = skill_paths()?;
    tokio::task::spawn_blocking(move || manager::install_from_folder(&paths, &folder, &targets))
        .await
        .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Activates/deactivates a Velox-managed skill per agent target without removing it from store.
#[tauri::command]
pub async fn set_skill_targets(
    id: String,
    targets: Vec<String>,
) -> VeloxResult<SetSkillTargetsResult> {
    let paths = skill_paths()?;
    tokio::task::spawn_blocking(move || manager::set_targets(&paths, &id, &targets))
        .await
        .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Uninstalls a Velox-managed skill from all managed agent folders and Velox's canonical store.
/// Never removes externally created user skills.
#[tauri::command]
pub async fn remove_skill(id: String) -> VeloxResult<SkillsOverview> {
    let paths = skill_paths()?;
    tokio::task::spawn_blocking(move || manager::remove(&paths, &id))
        .await
        .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Reads `SKILL.md` frontmatter and Markdown body (local store, discovered external copy,
/// or live preview from GitHub for uninstalled catalog entries).
#[tauri::command]
pub async fn read_skill_content(id: String) -> VeloxResult<SkillContent> {
    let paths = skill_paths()?;
    let id_clone = id.clone();
    let local = tokio::task::spawn_blocking(move || manager::read_local_content(&paths, &id_clone))
        .await
        .map_err(|e| VeloxError::Mcp(e.to_string()))??;
    if let Some(content) = local {
        return Ok(content);
    }
    let entry = find_catalog_skill(&id)
        .ok_or_else(|| VeloxError::InvalidInput(format!("Skill '{id}' was not found")))?;
    let spec = parse_github_skill_url(&entry.source_url)?;
    let parsed = fetch_skill_md_preview(&spec).await?;
    Ok(SkillContent {
        id: entry.id,
        name: parsed.name,
        description: parsed.description,
        raw: parsed.raw,
        body: parsed.body,
        frontmatter: parsed.frontmatter,
        files: vec!["SKILL.md".to_string()],
    })
}
