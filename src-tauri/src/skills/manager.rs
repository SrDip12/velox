//! Canonical Velox skills store (`%APPDATA%\velox\skills\<id>\` + `skills.json`) and
//! multi-agent synchronization (lane V1).
//!
//! Every path lives in [`SkillPaths`] so tests run 100% inside temp directories and never touch
//! real user agent folders or `%APPDATA%\velox`.

use crate::connectors::catalog::{ConnectorIcon, Localized};
use crate::connectors::custom::{initials, palette_color};
use crate::domain::error::{VeloxError, VeloxResult};
use crate::mcp::share::write_json_atomic;
use crate::skills::catalog::{builtin_skills_catalog, find_catalog_skill};
use crate::skills::parser::{
    is_valid_skill_id, parse_skill_md_lenient, read_skill_folder, slugify_skill_id, SkillBundle,
};
use crate::skills::targets::{
    detect_skill_targets, discover_external_skills, has_managed_skill, install_to_target,
    remove_from_target, write_bundle_dir, SkillTarget, SkillTargetResult,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Serializes read-modify-write mutations to `skills.json` and agent skill folders.
pub(crate) static SKILLS_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone)]
pub struct SkillPaths {
    pub home: PathBuf,
    /// `%APPDATA%\velox\skills`
    pub store_dir: PathBuf,
    /// `%APPDATA%\velox\skills.json`
    pub registry_path: PathBuf,
    /// Optional explicit `CLAUDE_CONFIG_DIR` override (always `None` in unit tests unless tested).
    pub claude_config_dir: Option<PathBuf>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SkillOrigin {
    Catalog,
    Github,
    Local,
    Discovered,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledSkillRecord {
    pub id: String,
    pub name: String,
    pub description: String,
    pub origin: SkillOrigin,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catalog_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_path: Option<String>,
    pub installed_at: String,
    #[serde(default)]
    pub targets: Vec<String>,
    #[serde(default)]
    pub file_count: usize,
    #[serde(default)]
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillsRegistry {
    #[serde(default)]
    pub skills: BTreeMap<String, InstalledSkillRecord>,
}

pub fn load_skills_registry(path: &Path) -> VeloxResult<SkillsRegistry> {
    if !path.is_file() {
        return Ok(SkillsRegistry::default());
    }
    let raw = std::fs::read_to_string(path)?;
    if raw.trim().is_empty() {
        return Ok(SkillsRegistry::default());
    }
    Ok(serde_json::from_str(&raw)?)
}

fn save_skills_registry(path: &Path, registry: &SkillsRegistry) -> VeloxResult<()> {
    write_json_atomic(path, &serde_json::to_value(registry)?, true)
}

/* ---- IPC view types (mirror `src/lib/skillsTypes.ts`) ------------------------------------ */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: Localized,
    pub icon: ConnectorIcon,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default)]
    pub official: bool,
    #[serde(default)]
    pub featured: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    pub origin: SkillOrigin,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_path: Option<String>,
    /// True when stored in Velox's canonical store (can be toggled across agents & removed).
    pub managed: bool,
    /// True when present in at least one agent or in Velox's canonical store.
    pub installed: bool,
    /// True when Velox can uninstall it (false for external user-created skills).
    pub removable: bool,
    /// Target ids where this skill is active right now.
    pub installed_in: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installed_at: Option<String>,
    #[serde(default)]
    pub file_count: usize,
    #[serde(default)]
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillsOverview {
    pub skills: Vec<SkillInfo>,
    pub targets: Vec<SkillTarget>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallSkillResult {
    pub skill_id: String,
    pub targets: Vec<SkillTargetResult>,
    pub overview: SkillsOverview,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSkillTargetsResult {
    pub skill_id: String,
    pub targets: Vec<SkillTargetResult>,
    pub overview: SkillsOverview,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillContent {
    pub id: String,
    pub name: String,
    pub description: String,
    pub raw: String,
    pub body: String,
    pub frontmatter: BTreeMap<String, String>,
    pub files: Vec<String>,
}

/// Metadata supplied when installing a skill bundle into the canonical store.
#[derive(Debug, Clone)]
pub struct InstallMeta {
    pub origin: SkillOrigin,
    pub catalog_id: Option<String>,
    pub source_url: Option<String>,
    pub source_path: Option<String>,
}

fn unique_skill_id(base: &str, taken: &HashSet<String>) -> String {
    if !taken.contains(base) {
        return base.to_string();
    }
    for n in 2.. {
        let candidate = format!("{base}-{n}");
        if !taken.contains(&candidate) {
            return candidate;
        }
    }
    unreachable!()
}

/// Lists catalog skills, Velox-managed installed skills, externally discovered user skills,
/// and all detected agent targets with per-agent counts.
pub fn list(paths: &SkillPaths) -> VeloxResult<SkillsOverview> {
    let registry = load_skills_registry(&paths.registry_path)?;
    let mut targets = detect_skill_targets(&paths.home, paths.claude_config_dir.as_deref());
    let discovered = discover_external_skills(&targets);
    let mut discovered_by_id: BTreeMap<String, _> = discovered
        .into_iter()
        .map(|d| (d.id.clone(), d))
        .collect();

    let live_targets_of = |skill_id: &str| -> Vec<String> {
        targets
            .iter()
            .filter(|t| has_managed_skill(Path::new(&t.skills_dir), skill_id))
            .map(|t| t.id.clone())
            .collect()
    };

    let mut skills = Vec::new();
    let mut seen_managed = HashSet::new();

    // 1. Built-in curated catalog entries (overlaid with managed or discovered state).
    for entry in builtin_skills_catalog() {
        if let Some(rec) = registry.skills.get(&entry.id) {
            seen_managed.insert(entry.id.clone());
            let mut active = live_targets_of(&entry.id);
            if let Some(ext) = discovered_by_id.remove(&entry.id) {
                for tid in ext.installed_in {
                    if !active.contains(&tid) {
                        active.push(tid);
                    }
                }
            }
            skills.push(SkillInfo {
                id: entry.id,
                name: entry.name,
                category: entry.category,
                description: entry.description,
                icon: entry.icon,
                author: Some(entry.author),
                official: entry.official,
                featured: entry.featured,
                tags: entry.tags,
                origin: rec.origin,
                source_url: rec.source_url.clone().or(Some(entry.source_url)),
                source_path: rec.source_path.clone(),
                managed: true,
                installed: true,
                removable: true,
                installed_in: active,
                installed_at: Some(rec.installed_at.clone()),
                file_count: rec.file_count,
                size_bytes: rec.size_bytes,
            });
        } else if let Some(ext) = discovered_by_id.remove(&entry.id) {
            skills.push(SkillInfo {
                id: entry.id,
                name: entry.name,
                category: entry.category,
                description: entry.description,
                icon: entry.icon,
                author: Some(entry.author),
                official: entry.official,
                featured: entry.featured,
                tags: entry.tags,
                origin: SkillOrigin::Discovered,
                source_url: Some(entry.source_url),
                source_path: Some(ext.first_dir.to_string_lossy().into_owned()),
                managed: false,
                installed: true,
                removable: false,
                installed_in: ext.installed_in,
                installed_at: None,
                file_count: 1,
                size_bytes: ext.parsed.raw.len() as u64,
            });
        } else {
            skills.push(SkillInfo {
                id: entry.id,
                name: entry.name,
                category: entry.category,
                description: entry.description,
                icon: entry.icon,
                author: Some(entry.author),
                official: entry.official,
                featured: entry.featured,
                tags: entry.tags,
                origin: SkillOrigin::Catalog,
                source_url: Some(entry.source_url),
                source_path: None,
                managed: false,
                installed: false,
                removable: false,
                installed_in: Vec::new(),
                installed_at: None,
                file_count: 0,
                size_bytes: 0,
            });
        }
    }

    // 2. Non-catalog Velox-managed skills (GitHub / Local).
    for (id, rec) in &registry.skills {
        if seen_managed.contains(id) {
            continue;
        }
        let mut active = live_targets_of(id);
        if let Some(ext) = discovered_by_id.remove(id) {
            for tid in ext.installed_in {
                if !active.contains(&tid) {
                    active.push(tid);
                }
            }
        }
        skills.push(SkillInfo {
            id: id.clone(),
            name: rec.name.clone(),
            category: "custom".to_string(),
            description: Localized {
                en: rec.description.clone(),
                es: rec.description.clone(),
            },
            icon: ConnectorIcon {
                letter: initials(&rec.name),
                color: palette_color(id),
            },
            author: None,
            official: false,
            featured: false,
            tags: Vec::new(),
            origin: rec.origin,
            source_url: rec.source_url.clone(),
            source_path: rec.source_path.clone(),
            managed: true,
            installed: true,
            removable: true,
            installed_in: active,
            installed_at: Some(rec.installed_at.clone()),
            file_count: rec.file_count,
            size_bytes: rec.size_bytes,
        });
    }

    // 3. Remaining external user-created skills discovered across agents.
    for (id, ext) in discovered_by_id {
        let name = ext.parsed.name.clone();
        let desc = ext.parsed.description.clone();
        skills.push(SkillInfo {
            id: id.clone(),
            name: name.clone(),
            category: "custom".to_string(),
            description: Localized {
                en: desc.clone(),
                es: desc,
            },
            icon: ConnectorIcon {
                letter: initials(&name),
                color: palette_color(&id),
            },
            author: None,
            official: false,
            featured: false,
            tags: Vec::new(),
            origin: SkillOrigin::Discovered,
            source_url: None,
            source_path: Some(ext.first_dir.to_string_lossy().into_owned()),
            managed: false,
            installed: true,
            removable: false,
            installed_in: ext.installed_in,
            installed_at: None,
            file_count: 1,
            size_bytes: ext.parsed.raw.len() as u64,
        });
    }

    // Populate per-target installed counts.
    for target in &mut targets {
        target.installed_count = skills
            .iter()
            .filter(|s| s.installed_in.iter().any(|t| t == &target.id))
            .count();
    }

    Ok(SkillsOverview { skills, targets })
}

/// Installs a validated `SkillBundle` into Velox's canonical store and syncs it to `targets`.
pub fn install_bundle(
    paths: &SkillPaths,
    id_hint: Option<&str>,
    bundle: &SkillBundle,
    meta: InstallMeta,
    requested_targets: &[String],
) -> VeloxResult<InstallSkillResult> {
    let _lock = SKILLS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut registry = load_skills_registry(&paths.registry_path)?;
    let detected = detect_skill_targets(&paths.home, paths.claude_config_dir.as_deref());

    let skill_id = match meta.catalog_id.as_deref() {
        Some(cat_id) => {
            if !is_valid_skill_id(cat_id) {
                return Err(VeloxError::InvalidInput(format!(
                    "Invalid catalog skill id: {cat_id}"
                )));
            }
            cat_id.to_string()
        }
        None => {
            let base = slugify_skill_id(id_hint.unwrap_or(&bundle.parsed.name));
            // If reinstalling the exact same GitHub URL or local folder, reuse its id.
            let existing_same = registry.skills.values().find(|r| {
                (meta.source_url.is_some() && r.source_url == meta.source_url)
                    || (meta.source_path.is_some() && r.source_path == meta.source_path)
            });
            if let Some(rec) = existing_same {
                rec.id.clone()
            } else {
                let mut taken: HashSet<String> = builtin_skills_catalog()
                    .into_iter()
                    .map(|c| c.id)
                    .collect();
                taken.extend(registry.skills.keys().cloned());
                unique_skill_id(&base, &taken)
            }
        }
    };

    // Write canonical copy in `%APPDATA%\velox\skills\<skill_id>`.
    let canonical_dir = paths.store_dir.join(&skill_id);
    if canonical_dir.exists() {
        std::fs::remove_dir_all(&canonical_dir)?;
    }
    write_bundle_dir(&canonical_dir, bundle)?;

    let (target_results, active_targets) =
        sync_targets(&detected, &skill_id, bundle, requested_targets);

    let display_name = meta
        .catalog_id
        .as_deref()
        .and_then(find_catalog_skill)
        .map(|c| c.name)
        .unwrap_or_else(|| bundle.parsed.name.clone());

    registry.skills.insert(
        skill_id.clone(),
        InstalledSkillRecord {
            id: skill_id.clone(),
            name: display_name,
            description: bundle.parsed.description.clone(),
            origin: meta.origin,
            catalog_id: meta.catalog_id,
            source_url: meta.source_url,
            source_path: meta.source_path,
            installed_at: Utc::now().to_rfc3339(),
            targets: active_targets,
            file_count: bundle.files.len(),
            size_bytes: bundle.total_bytes,
        },
    );
    save_skills_registry(&paths.registry_path, &registry)?;
    drop(_lock);

    Ok(InstallSkillResult {
        skill_id,
        targets: target_results,
        overview: list(paths)?,
    })
}

/// Installs a skill from a local folder path after strict validation.
pub fn install_from_folder(
    paths: &SkillPaths,
    folder: &Path,
    requested_targets: &[String],
) -> VeloxResult<InstallSkillResult> {
    let bundle = read_skill_folder(folder)?;
    let folder_hint = folder
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty());
    let canonical_source = std::fs::canonicalize(folder)
        .unwrap_or_else(|_| folder.to_path_buf())
        .to_string_lossy()
        .into_owned();
    install_bundle(
        paths,
        folder_hint,
        &bundle,
        InstallMeta {
            origin: SkillOrigin::Local,
            catalog_id: None,
            source_url: None,
            source_path: Some(canonical_source),
        },
        requested_targets,
    )
}

/// Activates/deactivates a Velox-managed skill across the selected agent targets.
pub fn set_targets(
    paths: &SkillPaths,
    id: &str,
    requested_targets: &[String],
) -> VeloxResult<SetSkillTargetsResult> {
    if !is_valid_skill_id(id) {
        return Err(VeloxError::InvalidInput(format!("Invalid skill id: {id}")));
    }
    let _lock = SKILLS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut registry = load_skills_registry(&paths.registry_path)?;
    if !registry.skills.contains_key(id) {
        return Err(VeloxError::InvalidInput(format!(
            "Skill '{id}' is not managed by Velox (install it first)"
        )));
    }
    let canonical_dir = paths.store_dir.join(id);
    let bundle = read_skill_folder(&canonical_dir)?;
    let detected = detect_skill_targets(&paths.home, paths.claude_config_dir.as_deref());
    let (target_results, active_targets) = sync_targets(&detected, id, &bundle, requested_targets);

    if let Some(rec) = registry.skills.get_mut(id) {
        rec.targets = active_targets;
    }
    save_skills_registry(&paths.registry_path, &registry)?;
    drop(_lock);

    Ok(SetSkillTargetsResult {
        skill_id: id.to_string(),
        targets: target_results,
        overview: list(paths)?,
    })
}

fn sync_targets(
    detected: &[SkillTarget],
    skill_id: &str,
    bundle: &SkillBundle,
    requested_targets: &[String],
) -> (Vec<SkillTargetResult>, Vec<String>) {
    let wanted: HashSet<&str> = requested_targets.iter().map(String::as_str).collect();
    let mut results = Vec::new();
    let mut active = Vec::new();

    for req in requested_targets {
        if !detected.iter().any(|t| &t.id == req) {
            results.push(SkillTargetResult {
                target: req.clone(),
                ok: false,
                error: Some(format!("Agent target '{req}' was not found on this computer")),
            });
        }
    }

    for target in detected {
        let dir = Path::new(&target.skills_dir);
        if wanted.contains(target.id.as_str()) {
            match install_to_target(dir, skill_id, bundle) {
                Ok(()) => {
                    active.push(target.id.clone());
                    results.push(SkillTargetResult {
                        target: target.id.clone(),
                        ok: true,
                        error: None,
                    });
                }
                Err(err) => {
                    results.push(SkillTargetResult {
                        target: target.id.clone(),
                        ok: false,
                        error: Some(err.to_string()),
                    });
                }
            }
        } else if let Err(err) = remove_from_target(dir, skill_id) {
            results.push(SkillTargetResult {
                target: target.id.clone(),
                ok: false,
                error: Some(err.to_string()),
            });
        }
    }

    (results, active)
}

/// Removes a Velox-managed skill from all agent targets (only `.velox-managed` copies) and from
/// Velox's canonical store. Never deletes external user skills.
pub fn remove(paths: &SkillPaths, id: &str) -> VeloxResult<SkillsOverview> {
    if !is_valid_skill_id(id) {
        return Err(VeloxError::InvalidInput(format!("Invalid skill id: {id}")));
    }
    let _lock = SKILLS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut registry = load_skills_registry(&paths.registry_path)?;
    if registry.skills.remove(id).is_none() {
        return Err(VeloxError::InvalidInput(format!(
            "Skill '{id}' is not managed by Velox and cannot be deleted here"
        )));
    }
    let detected = detect_skill_targets(&paths.home, paths.claude_config_dir.as_deref());
    for target in &detected {
        let _ = remove_from_target(Path::new(&target.skills_dir), id);
    }
    let canonical_dir = paths.store_dir.join(id);
    if canonical_dir.is_dir() {
        std::fs::remove_dir_all(&canonical_dir)?;
    }
    save_skills_registry(&paths.registry_path, &registry)?;
    drop(_lock);
    list(paths)
}

/// Reads `SKILL.md` content for a managed or externally discovered skill on disk.
/// Returns `Ok(None)` if the skill is an uninstalled catalog entry (caller may fetch preview).
pub fn read_local_content(paths: &SkillPaths, id: &str) -> VeloxResult<Option<SkillContent>> {
    if !is_valid_skill_id(id) {
        return Err(VeloxError::InvalidInput(format!("Invalid skill id: {id}")));
    }
    let canonical_dir = paths.store_dir.join(id);
    if canonical_dir.join("SKILL.md").is_file() {
        let bundle = read_skill_folder(&canonical_dir)?;
        let files = bundle
            .files
            .iter()
            .map(|(p, _)| p.to_string_lossy().replace('\\', "/"))
            .collect();
        return Ok(Some(SkillContent {
            id: id.to_string(),
            name: bundle.parsed.name,
            description: bundle.parsed.description,
            raw: bundle.parsed.raw,
            body: bundle.parsed.body,
            frontmatter: bundle.parsed.frontmatter,
            files,
        }));
    }

    let targets = detect_skill_targets(&paths.home, paths.claude_config_dir.as_deref());
    let discovered = discover_external_skills(&targets);
    if let Some(ext) = discovered.into_iter().find(|d| d.id == id) {
        let raw = std::fs::read_to_string(ext.first_dir.join("SKILL.md"))?;
        let parsed = parse_skill_md_lenient(&raw, &ext.id);
        return Ok(Some(SkillContent {
            id: ext.id,
            name: parsed.name,
            description: parsed.description,
            raw: parsed.raw,
            body: parsed.body,
            frontmatter: parsed.frontmatter,
            files: vec!["SKILL.md".to_string()],
        }));
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempHome {
        dir: PathBuf,
        paths: SkillPaths,
    }

    impl Drop for TempHome {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn temp_home() -> TempHome {
        let dir = std::env::temp_dir().join(format!("velox-skills-mgr-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join(".claude")).unwrap();
        std::fs::create_dir_all(dir.join(".claude-work")).unwrap();
        std::fs::write(dir.join(".claude-work").join(".claude.json"), "{}").unwrap();
        std::fs::create_dir_all(dir.join(".agents")).unwrap();
        std::fs::create_dir_all(dir.join(".codex")).unwrap();
        std::fs::create_dir_all(dir.join(".config").join("opencode")).unwrap();
        let paths = SkillPaths {
            home: dir.clone(),
            store_dir: dir.join("velox").join("skills"),
            registry_path: dir.join("velox").join("skills.json"),
            claude_config_dir: None,
        };
        TempHome { dir, paths }
    }

    #[test]
    fn full_round_trip_install_toggle_read_and_remove_preserves_manual_skills() {
        let h = temp_home();

        // Create a manual user skill in Antigravity that must never be touched.
        let manual_dir = h.dir.join(".agents").join("skills").join("user-custom");
        std::fs::create_dir_all(&manual_dir).unwrap();
        std::fs::write(
            manual_dir.join("SKILL.md"),
            "---\nname: User Custom\ndescription: Hand-crafted skill\n---\n# Keep\n",
        )
        .unwrap();

        // Create a local source folder to import.
        let src = h.dir.join("import-src").join("cool-skill");
        std::fs::create_dir_all(src.join("scripts")).unwrap();
        std::fs::write(
            src.join("SKILL.md"),
            "---\nname: Cool Skill\ndescription: Makes agents awesome\n---\n# Usage\nRun helper.\n",
        )
        .unwrap();
        std::fs::write(src.join("scripts").join("run.txt"), "echo ok").unwrap();

        // 1. Install from folder into Claude + Codex + Antigravity.
        let installed = install_from_folder(
            &h.paths,
            &src,
            &[
                "claude".to_string(),
                "codex".to_string(),
                "antigravity".to_string(),
            ],
        )
        .unwrap();
        assert_eq!(installed.skill_id, "cool-skill");
        assert!(installed.targets.iter().all(|t| t.ok));
        assert!(h.paths.store_dir.join("cool-skill").join("SKILL.md").is_file());
        assert!(h.dir.join(".claude").join("skills").join("cool-skill").join("scripts").join("run.txt").is_file());
        assert!(h.dir.join(".codex").join("skills").join("cool-skill").join("SKILL.md").is_file());
        assert!(h.dir.join(".agents").join("skills").join("cool-skill").join("SKILL.md").is_file());

        // 2. Toggle targets: keep only claude:work + opencode (removes claude/codex/antigravity).
        let toggled = set_targets(
            &h.paths,
            "cool-skill",
            &["claude:work".to_string(), "opencode".to_string()],
        )
        .unwrap();
        assert!(toggled.targets.iter().all(|t| t.ok));
        assert!(!h.dir.join(".claude").join("skills").join("cool-skill").exists());
        assert!(!h.dir.join(".codex").join("skills").join("cool-skill").exists());
        assert!(!h.dir.join(".agents").join("skills").join("cool-skill").exists());
        assert!(h.dir.join(".claude-work").join("skills").join("cool-skill").join("SKILL.md").is_file());
        assert!(h.dir.join(".config").join("opencode").join("skills").join("cool-skill").join("SKILL.md").is_file());
        // Manual skill is untouched!
        assert!(manual_dir.join("SKILL.md").is_file());

        // 3. Read content for both managed and discovered external skills.
        let content = read_local_content(&h.paths, "cool-skill").unwrap().unwrap();
        assert_eq!(content.name, "Cool Skill");
        assert_eq!(content.files, vec!["SKILL.md", "scripts/run.txt"]);
        let ext_content = read_local_content(&h.paths, "user-custom").unwrap().unwrap();
        assert_eq!(ext_content.name, "User Custom");

        // 4. Cannot remove external user skill.
        assert!(remove(&h.paths, "user-custom").is_err());
        assert!(manual_dir.join("SKILL.md").is_file());

        // 5. Remove managed skill cleans targets + canonical store.
        let after = remove(&h.paths, "cool-skill").unwrap();
        assert!(!h.paths.store_dir.join("cool-skill").exists());
        assert!(!h.dir.join(".claude-work").join("skills").join("cool-skill").exists());
        assert!(!h.dir.join(".config").join("opencode").join("skills").join("cool-skill").exists());
        assert!(after.skills.iter().all(|s| s.id != "cool-skill"));
        // External skill still listed as discovered & non-removable.
        let ext = after.skills.iter().find(|s| s.id == "user-custom").unwrap();
        assert_eq!(ext.origin, SkillOrigin::Discovered);
        assert!(!ext.managed && !ext.removable && ext.installed);
    }
}
