//! Agent skill directories detection and safe `.velox-managed` synchronization (lane V1).
//!
//! | Target                | Skills directory (write)          | Extra read-only discovery |
//! |-----------------------|-----------------------------------|---------------------------|
//! | Claude Code (default) | `~/.claude/skills/<slug>/` (or `$CLAUDE_CONFIG_DIR/skills/<slug>/`) | – |
//! | Claude Code profile   | `~/.claude-<p>/skills/<slug>/`    | – |
//! | Antigravity           | `~/.agents/skills/<slug>/`        | `~/.gemini/antigravity/skills/` |
//! | Codex                 | `~/.codex/skills/<slug>/`         | – |
//! | OpenCode              | `~/.config/opencode/skills/<slug>/` | – |
//!
//! Velox writes a `.velox-managed` marker inside every folder it installs and NEVER overwrites
//! or deletes a user-created skill directory that lacks this marker.

use crate::connectors::targets::TargetKind;
use crate::domain::agent::claude_profile_names;
use crate::domain::error::{VeloxError, VeloxResult};
use crate::skills::parser::{
    parse_skill_md_lenient, slugify_skill_id, ParsedSkill, SkillBundle, VELOX_MANAGED_MARKER,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// One agent skills directory detected on this machine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillTarget {
    /// `claude`, `claude:<profile>`, `antigravity`, `codex`, `opencode`.
    pub id: String,
    pub kind: TargetKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    pub skills_dir: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extra_read_dirs: Vec<String>,
    #[serde(default)]
    pub installed_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillTargetResult {
    pub target: String,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManagedMarker {
    managed_by: String,
    skill_id: String,
    installed_at: String,
}

/// An external (user-created) skill discovered on disk in one or more agent directories.
#[derive(Debug, Clone)]
pub struct DiscoveredSkill {
    pub id: String,
    pub parsed: ParsedSkill,
    pub installed_in: Vec<String>,
    pub first_dir: PathBuf,
}

/// Detects all installed agent targets and their skill directories under `home`.
/// `claude_config_dir` mirrors `CLAUDE_CONFIG_DIR` when explicitly set by the caller.
pub fn detect_skill_targets(home: &Path, claude_config_dir: Option<&Path>) -> Vec<SkillTarget> {
    let mut targets = Vec::new();
    let path_str = |p: PathBuf| p.to_string_lossy().into_owned();

    if let Some(cfg_dir) = claude_config_dir {
        targets.push(SkillTarget {
            id: "claude".to_string(),
            kind: TargetKind::Claude,
            profile: None,
            skills_dir: path_str(cfg_dir.join("skills")),
            extra_read_dirs: Vec::new(),
            installed_count: 0,
        });
    } else if home.join(".claude.json").is_file() || home.join(".claude").is_dir() {
        targets.push(SkillTarget {
            id: "claude".to_string(),
            kind: TargetKind::Claude,
            profile: None,
            skills_dir: path_str(home.join(".claude").join("skills")),
            extra_read_dirs: Vec::new(),
            installed_count: 0,
        });
    }

    for profile in claude_profile_names(home) {
        targets.push(SkillTarget {
            id: format!("claude:{profile}"),
            kind: TargetKind::Claude,
            profile: Some(profile.clone()),
            skills_dir: path_str(home.join(format!(".claude-{profile}")).join("skills")),
            extra_read_dirs: Vec::new(),
            installed_count: 0,
        });
    }

    let agy_agents = home.join(".agents");
    let agy_gemini = home.join(".gemini");
    if agy_agents.is_dir() || agy_gemini.is_dir() {
        let mut extra = Vec::new();
        let legacy_agy = agy_gemini.join("antigravity").join("skills");
        if legacy_agy.is_dir() {
            extra.push(path_str(legacy_agy));
        }
        targets.push(SkillTarget {
            id: "antigravity".to_string(),
            kind: TargetKind::Antigravity,
            profile: None,
            skills_dir: path_str(agy_agents.join("skills")),
            extra_read_dirs: extra,
            installed_count: 0,
        });
    }

    if home.join(".codex").is_dir() {
        targets.push(SkillTarget {
            id: "codex".to_string(),
            kind: TargetKind::Codex,
            profile: None,
            skills_dir: path_str(home.join(".codex").join("skills")),
            extra_read_dirs: Vec::new(),
            installed_count: 0,
        });
    }

    let opencode_dir = home.join(".config").join("opencode");
    if opencode_dir.is_dir() {
        targets.push(SkillTarget {
            id: "opencode".to_string(),
            kind: TargetKind::OpenCode,
            profile: None,
            skills_dir: path_str(opencode_dir.join("skills")),
            extra_read_dirs: Vec::new(),
            installed_count: 0,
        });
    }

    targets
}

/// True only when `dir` is a real directory containing a valid `.velox-managed` marker.
pub fn is_velox_managed(dir: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(dir) else {
        return false;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return false;
    }
    let marker_path = dir.join(VELOX_MANAGED_MARKER);
    let Ok(raw) = std::fs::read_to_string(marker_path) else {
        return false;
    };
    serde_json::from_str::<ManagedMarker>(&raw)
        .is_ok_and(|m| m.managed_by == "velox" && !m.skill_id.is_empty())
}

/// True when Velox's managed copy of `skill_id` is currently present in `skills_dir`.
pub fn has_managed_skill(skills_dir: &Path, skill_id: &str) -> bool {
    let dir = skills_dir.join(skill_id);
    is_velox_managed(&dir) && dir.join("SKILL.md").is_file()
}

/// Writes `bundle` into `skills_dir/<skill_id>` with a `.velox-managed` marker.
/// Refuses to overwrite an existing directory that is not managed by Velox.
pub fn install_to_target(skills_dir: &Path, skill_id: &str, bundle: &SkillBundle) -> VeloxResult<()> {
    let dest = skills_dir.join(skill_id);
    if let Ok(meta) = std::fs::symlink_metadata(&dest) {
        if meta.file_type().is_symlink() || !is_velox_managed(&dest) {
            return Err(VeloxError::InvalidInput(format!(
                "A manually installed skill '{skill_id}' already exists in {}; Velox will not overwrite it",
                skills_dir.display()
            )));
        }
        std::fs::remove_dir_all(&dest)?;
    }
    write_bundle_dir(&dest, bundle)?;
    let marker = ManagedMarker {
        managed_by: "velox".to_string(),
        skill_id: skill_id.to_string(),
        installed_at: Utc::now().to_rfc3339(),
    };
    let marker_json = serde_json::to_string_pretty(&marker)?;
    std::fs::write(dest.join(VELOX_MANAGED_MARKER), marker_json)?;
    Ok(())
}

/// Writes `bundle` files into `dest` (creating parent directories as needed).
pub fn write_bundle_dir(dest: &Path, bundle: &SkillBundle) -> VeloxResult<()> {
    std::fs::create_dir_all(dest)?;
    for (rel, bytes) in &bundle.files {
        let full = dest.join(rel);
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&full, bytes)?;
    }
    Ok(())
}

/// Removes `skills_dir/<skill_id>` ONLY if it is managed by Velox.
/// Never deletes user-created skills; returns `true` if a managed copy was removed.
pub fn remove_from_target(skills_dir: &Path, skill_id: &str) -> VeloxResult<bool> {
    let dest = skills_dir.join(skill_id);
    if !is_velox_managed(&dest) {
        return Ok(false);
    }
    std::fs::remove_dir_all(&dest)?;
    Ok(true)
}

/// Scans all target directories (including `extra_read_dirs`) for non-Velox-managed skills.
pub fn discover_external_skills(targets: &[SkillTarget]) -> Vec<DiscoveredSkill> {
    let mut grouped: BTreeMap<String, DiscoveredSkill> = BTreeMap::new();
    for target in targets {
        let mut dirs_to_scan = vec![PathBuf::from(&target.skills_dir)];
        for extra in &target.extra_read_dirs {
            dirs_to_scan.push(PathBuf::from(extra));
        }
        for root in dirs_to_scan {
            let Ok(entries) = std::fs::read_dir(&root) else {
                continue;
            };
            let mut entries: Vec<_> = entries.flatten().collect();
            entries.sort_by_key(|e| e.file_name());
            for entry in entries {
                let path = entry.path();
                if !path.is_dir() || is_velox_managed(&path) {
                    continue;
                }
                let skill_md = path.join("SKILL.md");
                if !skill_md.is_file() {
                    continue;
                }
                let folder_name = entry.file_name().to_string_lossy().into_owned();
                let id = slugify_skill_id(&folder_name);
                let Ok(raw) = std::fs::read_to_string(&skill_md) else {
                    continue;
                };
                let parsed = parse_skill_md_lenient(&raw, &folder_name);
                grouped
                    .entry(id.clone())
                    .and_modify(|existing| {
                        if !existing.installed_in.contains(&target.id) {
                            existing.installed_in.push(target.id.clone());
                        }
                    })
                    .or_insert_with(|| DiscoveredSkill {
                        id,
                        parsed,
                        installed_in: vec![target.id.clone()],
                        first_dir: path,
                    });
            }
        }
    }
    grouped.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::skills::parser::bundle_from_files;

    fn sample_bundle() -> SkillBundle {
        bundle_from_files(vec![
            (
                "SKILL.md".to_string(),
                b"---\nname: sample\ndescription: A sample skill\n---\n# Body\n".to_vec(),
            ),
            ("references/notes.md".to_string(), b"Some notes".to_vec()),
        ])
        .unwrap()
    }

    #[test]
    fn detects_agents_and_claude_profiles_in_temp_home() {
        let dir = std::env::temp_dir().join(format!("velox-skill-targets-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join(".claude")).unwrap();
        std::fs::create_dir_all(dir.join(".claude-trabajo")).unwrap();
        std::fs::write(dir.join(".claude-trabajo").join(".claude.json"), "{}").unwrap();
        std::fs::create_dir_all(dir.join(".agents").join("skills")).unwrap();
        std::fs::create_dir_all(dir.join(".gemini").join("antigravity").join("skills")).unwrap();
        std::fs::create_dir_all(dir.join(".codex")).unwrap();
        std::fs::create_dir_all(dir.join(".config").join("opencode")).unwrap();

        let targets = detect_skill_targets(&dir, None);
        let ids: Vec<&str> = targets.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["claude", "claude:trabajo", "antigravity", "codex", "opencode"]
        );
        let agy = targets.iter().find(|t| t.id == "antigravity").unwrap();
        assert_eq!(agy.extra_read_dirs.len(), 1);

        // Explicit CLAUDE_CONFIG_DIR override maps default `claude` target there.
        let custom_claude = dir.join("custom-claude-cfg");
        let with_override = detect_skill_targets(&dir, Some(&custom_claude));
        let claude = with_override.iter().find(|t| t.id == "claude").unwrap();
        assert_eq!(
            PathBuf::from(&claude.skills_dir),
            custom_claude.join("skills")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn managed_install_and_remove_never_touches_manual_skills() {
        let dir = std::env::temp_dir().join(format!("velox-skill-sync-{}", uuid::Uuid::new_v4()));
        let skills_dir = dir.join(".claude").join("skills");
        let manual = skills_dir.join("my-manual");
        std::fs::create_dir_all(&manual).unwrap();
        std::fs::write(
            manual.join("SKILL.md"),
            "---\nname: my-manual\ndescription: Created by user\n---\nKeep me!\n",
        )
        .unwrap();

        let bundle = sample_bundle();
        // Refuses to overwrite manual skill with same slug.
        assert!(install_to_target(&skills_dir, "my-manual", &bundle).is_err());
        // Refuses to remove manual skill.
        assert!(!remove_from_target(&skills_dir, "my-manual").unwrap());
        assert!(manual.join("SKILL.md").is_file());

        // Installs and cleanly removes a Velox-managed skill.
        install_to_target(&skills_dir, "sample", &bundle).unwrap();
        assert!(has_managed_skill(&skills_dir, "sample"));
        assert!(skills_dir.join("sample").join("references").join("notes.md").is_file());
        assert!(remove_from_target(&skills_dir, "sample").unwrap());
        assert!(!skills_dir.join("sample").exists());

        // External discovery finds only the manual skill.
        let targets = detect_skill_targets(&dir, None);
        let discovered = discover_external_skills(&targets);
        assert_eq!(discovered.len(), 1);
        assert_eq!(discovered[0].id, "my-manual");
        assert_eq!(discovered[0].installed_in, vec!["claude"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
