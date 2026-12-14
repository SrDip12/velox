//! `SKILL.md` parser and safe folder/path validator (lane V1).
//!
//! Parses YAML frontmatter (`--- ... ---`) plus the Markdown body without adding new crates,
//! and reads skill folders with strict security limits (no path traversal, no symlinks,
//! ≤ 100 files, ≤ 5 MiB total).

use crate::domain::error::{VeloxError, VeloxResult};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

/// Safety limits for imported skill bundles (local folder or GitHub).
pub const MAX_SKILL_TOTAL_BYTES: u64 = 5 * 1024 * 1024;
pub const MAX_SKILL_FILES: usize = 100;
pub const MAX_SKILL_MD_BYTES: usize = 512 * 1024;
pub const MAX_DIR_DEPTH: usize = 8;

/// Marker file written inside agent skill folders managed by Velox.
pub const VELOX_MANAGED_MARKER: &str = ".velox-managed";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedSkill {
    pub name: String,
    pub description: String,
    pub body: String,
    pub raw: String,
    #[serde(default)]
    pub frontmatter: BTreeMap<String, String>,
}

/// A validated skill directory ready to write into the canonical store and agent targets.
#[derive(Debug, Clone)]
pub struct SkillBundle {
    pub parsed: ParsedSkill,
    /// Relative paths (normalized forward-slash-safe `PathBuf`) and raw file bytes.
    pub files: Vec<(PathBuf, Vec<u8>)>,
    pub total_bytes: u64,
}

/// Valid skill slug: `[a-z0-9-]`, 1–64 chars, no leading/trailing dash.
pub fn is_valid_skill_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && !id.starts_with('-')
        && !id.ends_with('-')
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Converts any skill title or folder name into a safe slug (`[a-z0-9-]`, max 56 chars).
pub fn slugify_skill_id(raw: &str) -> String {
    let mut out = String::new();
    for c in raw.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let trimmed: String = out.trim_matches('-').chars().take(56).collect();
    let trimmed = trimmed.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "skill".to_string()
    } else {
        trimmed
    }
}

/// Parses a `SKILL.md` file with YAML frontmatter (`--- ... ---`) and Markdown body.
pub fn parse_skill_md(raw: &str) -> VeloxResult<ParsedSkill> {
    if raw.len() > MAX_SKILL_MD_BYTES {
        return Err(VeloxError::InvalidInput(format!(
            "SKILL.md exceeds the {} KB limit",
            MAX_SKILL_MD_BYTES / 1024
        )));
    }
    let normalized = raw.strip_prefix('\u{feff}').unwrap_or(raw).replace("\r\n", "\n");
    let (frontmatter, body) = split_frontmatter(&normalized)?;
    let name = frontmatter
        .get("name")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            VeloxError::InvalidInput("SKILL.md frontmatter is missing a 'name' field".to_string())
        })?;
    if name.len() > 120 || name.contains(['\r', '\n', '\0']) {
        return Err(VeloxError::InvalidInput(
            "SKILL.md 'name' must be a single line (up to 120 characters)".to_string(),
        ));
    }
    let description = frontmatter
        .get("description")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            VeloxError::InvalidInput(
                "SKILL.md frontmatter is missing a 'description' field".to_string(),
            )
        })?;
    Ok(ParsedSkill {
        name,
        description,
        body: body.trim_start_matches('\n').to_string(),
        raw: raw.to_string(),
        frontmatter,
    })
}

/// Lenient parser used only for discovering external user-created skills on disk (never fails
/// the whole overview if a user has a draft or non-standard `SKILL.md`).
pub fn parse_skill_md_lenient(raw: &str, fallback_name: &str) -> ParsedSkill {
    if let Ok(parsed) = parse_skill_md(raw) {
        return parsed;
    }
    let normalized = raw.strip_prefix('\u{feff}').unwrap_or(raw).replace("\r\n", "\n");
    let (frontmatter, body) = split_frontmatter(&normalized).unwrap_or_else(|_| {
        (BTreeMap::new(), normalized.as_str())
    });
    let name = frontmatter
        .get("name")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback_name.to_string());
    let description = frontmatter
        .get("description")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            body.lines()
                .map(str::trim)
                .find(|l| !l.is_empty() && !l.starts_with('#'))
                .unwrap_or("")
                .chars()
                .take(180)
                .collect()
        });
    ParsedSkill {
        name,
        description,
        body: body.trim_start_matches('\n').to_string(),
        raw: raw.to_string(),
        frontmatter,
    }
}

/// Splits leading YAML frontmatter (`---\n...\n---\n`) from the Markdown body.
fn split_frontmatter(text: &str) -> VeloxResult<(BTreeMap<String, String>, &str)> {
    let Some(after_open) = text.strip_prefix("---\n") else {
        return Err(VeloxError::InvalidInput(
            "SKILL.md must start with YAML frontmatter ('---')".to_string(),
        ));
    };
    let mut offset = 0;
    let mut end_range = None;
    for line in after_open.split_inclusive('\n') {
        let trimmed = line.trim_end_matches('\n').trim();
        if trimmed == "---" || trimmed == "..." {
            end_range = Some((offset, offset + line.len()));
            break;
        }
        offset += line.len();
    }
    let Some((yaml_end, body_start)) = end_range else {
        return Err(VeloxError::InvalidInput(
            "SKILL.md YAML frontmatter is missing a closing '---'".to_string(),
        ));
    };
    let yaml_block = &after_open[..yaml_end];
    let body = &after_open[body_start..];
    Ok((parse_simple_yaml(yaml_block), body))
}

/// Lightweight YAML frontmatter parser handling top-level `key: value`, quoted strings,
/// and folded/literal multiline blocks (`>`, `>-`, `|`, `|-`), plus indented continuation lines.
fn parse_simple_yaml(yaml: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let lines: Vec<&str> = yaml.lines().collect();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            i += 1;
            continue;
        }
        // Only top-level keys (column 0). Nested sub-maps are ignored safely.
        if line.starts_with([' ', '\t']) {
            i += 1;
            continue;
        }
        let Some((raw_key, raw_val)) = line.split_once(':') else {
            i += 1;
            continue;
        };
        let key = raw_key.trim().to_string();
        let val = raw_val.trim();
        if key.is_empty() {
            i += 1;
            continue;
        }
        if matches!(val, "|" | "|-" | "|+" | ">" | ">-" | ">+") {
            let folded = val.starts_with('>');
            let mut block_lines = Vec::new();
            i += 1;
            let mut indent: Option<usize> = None;
            while i < lines.len() {
                let next = lines[i];
                if next.trim().is_empty() {
                    block_lines.push("");
                    i += 1;
                    continue;
                }
                let leading = next.len() - next.trim_start_matches(' ').len();
                if leading == 0 {
                    break;
                }
                let strip = *indent.get_or_insert(leading);
                let cut = strip.min(leading);
                block_lines.push(&next[cut..]);
                i += 1;
            }
            let joined = if folded {
                block_lines
                    .into_iter()
                    .map(str::trim)
                    .filter(|l| !l.is_empty())
                    .collect::<Vec<_>>()
                    .join(" ")
            } else {
                block_lines.join("\n").trim_end().to_string()
            };
            map.insert(key, joined);
        } else if val.is_empty() {
            // Indented plain scalar continuation or nested map.
            let mut cont = Vec::new();
            let mut is_nested_map = false;
            i += 1;
            while i < lines.len() {
                let next = lines[i];
                if next.trim().is_empty() {
                    i += 1;
                    continue;
                }
                if !next.starts_with([' ', '\t']) {
                    break;
                }
                let t = next.trim();
                if t.contains(':') && !t.starts_with('-') {
                    is_nested_map = true;
                }
                cont.push(t);
                i += 1;
            }
            if !cont.is_empty() && !is_nested_map {
                map.insert(key, unquote(&cont.join(" ")));
            }
        } else {
            let mut value = unquote(val);
            i += 1;
            // Multi-line unquoted scalar continuation lines (indented, no `: `).
            if !val.starts_with(['"', '\'', '[', '{']) {
                while i < lines.len() {
                    let next = lines[i];
                    if !next.starts_with([' ', '\t']) || next.trim().is_empty() {
                        break;
                    }
                    value.push(' ');
                    value.push_str(next.trim());
                    i += 1;
                }
            }
            map.insert(key, value);
        }
    }
    map
}

fn unquote(val: &str) -> String {
    let s = val.trim();
    if s.len() >= 2 && s.starts_with('"') && s.ends_with('"') {
        let inner = &s[1..s.len() - 1];
        inner
            .replace("\\\"", "\"")
            .replace("\\n", "\n")
            .replace("\\\\", "\\")
    } else if s.len() >= 2 && s.starts_with('\'') && s.ends_with('\'') {
        s[1..s.len() - 1].replace("''", "'")
    } else {
        s.to_string()
    }
}

/// Validates a relative file path inside a skill bundle: rejects traversal, absolute paths,
/// Windows reserved names, control characters, `.git`, and `.velox-managed`.
pub fn validate_rel_path(rel: &str) -> VeloxResult<PathBuf> {
    if rel.is_empty() || rel.len() > 240 || rel.chars().any(|c| c.is_control()) {
        return Err(VeloxError::InvalidInput(format!(
            "Invalid relative file path in skill: '{rel}'"
        )));
    }
    let normalized = rel.replace('\\', "/");
    if normalized.starts_with('/') || normalized.ends_with('/') {
        return Err(VeloxError::InvalidInput(format!(
            "Skill path must be relative: '{rel}'"
        )));
    }
    let mut out = PathBuf::new();
    let mut depth = 0usize;
    for segment in normalized.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(VeloxError::InvalidInput(format!(
                "Path traversal is not allowed in skill path: '{rel}'"
            )));
        }
        if segment.contains([':', '*', '?', '"', '<', '>', '|']) {
            return Err(VeloxError::InvalidInput(format!(
                "Illegal character in skill path: '{rel}'"
            )));
        }
        let upper = segment
            .split('.')
            .next()
            .unwrap_or(segment)
            .to_ascii_uppercase();
        if matches!(
            upper.as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        ) {
            return Err(VeloxError::InvalidInput(format!(
                "Reserved filename is not allowed in skill path: '{rel}'"
            )));
        }
        if segment == ".git" || segment == VELOX_MANAGED_MARKER {
            return Err(VeloxError::InvalidInput(format!(
                "Reserved entry '{segment}' is not allowed in skill bundle"
            )));
        }
        depth += 1;
        if depth > MAX_DIR_DEPTH + 1 {
            return Err(VeloxError::InvalidInput(format!(
                "Skill directory nesting exceeds maximum depth ({MAX_DIR_DEPTH})"
            )));
        }
        out.push(segment);
    }
    // Sanity check via std::path::Component.
    if out.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(VeloxError::InvalidInput(format!(
            "Invalid skill path component: '{rel}'"
        )));
    }
    Ok(out)
}

/// Reads and validates a local skill folder into a `SkillBundle`.
/// Rejects symlinks (prevents symlink escapes), enforces size (≤ 5 MiB) and count (≤ 100) limits,
/// and validates `SKILL.md` frontmatter.
pub fn read_skill_folder(root: &Path) -> VeloxResult<SkillBundle> {
    let root_meta = std::fs::symlink_metadata(root).map_err(|_| {
        VeloxError::InvalidInput(format!("Skill folder does not exist: {}", root.display()))
    })?;
    if root_meta.file_type().is_symlink() || !root_meta.is_dir() {
        return Err(VeloxError::InvalidInput(format!(
            "Skill path must be a real directory: {}",
            root.display()
        )));
    }
    let canonical_root = std::fs::canonicalize(root)?;
    let mut files: Vec<(PathBuf, Vec<u8>)> = Vec::new();
    let mut total_bytes = 0u64;
    collect_dir(
        &canonical_root,
        &canonical_root,
        Path::new(""),
        0,
        &mut files,
        &mut total_bytes,
    )?;

    let skill_md_bytes = files
        .iter()
        .find(|(p, _)| p == Path::new("SKILL.md"))
        .map(|(_, bytes)| bytes)
        .ok_or_else(|| {
            VeloxError::InvalidInput("Selected folder does not contain a SKILL.md file".to_string())
        })?;
    let skill_md_text = std::str::from_utf8(skill_md_bytes)
        .map_err(|_| VeloxError::InvalidInput("SKILL.md must be valid UTF-8 text".to_string()))?;
    let parsed = parse_skill_md(skill_md_text)?;
    files.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(SkillBundle {
        parsed,
        files,
        total_bytes,
    })
}

fn collect_dir(
    canonical_root: &Path,
    current: &Path,
    rel_prefix: &Path,
    depth: usize,
    files: &mut Vec<(PathBuf, Vec<u8>)>,
    total_bytes: &mut u64,
) -> VeloxResult<()> {
    if depth > MAX_DIR_DEPTH {
        return Err(VeloxError::InvalidInput(format!(
            "Skill folder nesting exceeds maximum depth ({MAX_DIR_DEPTH})"
        )));
    }
    let mut entries: Vec<_> = std::fs::read_dir(current)?.collect::<Result<_, _>>()?;
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            return Err(VeloxError::InvalidInput(
                "Skill folder contains a non-UTF-8 filename".to_string(),
            ));
        };
        if name == ".git" || name == VELOX_MANAGED_MARKER || name == ".DS_Store" {
            continue;
        }
        let path = entry.path();
        let meta = std::fs::symlink_metadata(&path)?;
        if meta.file_type().is_symlink() {
            return Err(VeloxError::InvalidInput(format!(
                "Symlinks are not allowed inside skill bundles ({name})"
            )));
        }
        let canonical_entry = std::fs::canonicalize(&path)?;
        if !canonical_entry.starts_with(canonical_root) {
            return Err(VeloxError::InvalidInput(format!(
                "Path escapes skill folder root ({name})"
            )));
        }
        let rel = if rel_prefix.as_os_str().is_empty() {
            PathBuf::from(name)
        } else {
            rel_prefix.join(name)
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let safe_rel = validate_rel_path(&rel_str)?;
        if meta.is_dir() {
            collect_dir(canonical_root, &path, &safe_rel, depth + 1, files, total_bytes)?;
        } else if meta.is_file() {
            if files.len() >= MAX_SKILL_FILES {
                return Err(VeloxError::InvalidInput(format!(
                    "Skill exceeds maximum file count ({MAX_SKILL_FILES} files)"
                )));
            }
            let len = meta.len();
            *total_bytes = total_bytes.saturating_add(len);
            if *total_bytes > MAX_SKILL_TOTAL_BYTES {
                return Err(VeloxError::InvalidInput(format!(
                    "Skill exceeds maximum total size ({} MB)",
                    MAX_SKILL_TOTAL_BYTES / (1024 * 1024)
                )));
            }
            let bytes = std::fs::read(&path)?;
            files.push((safe_rel, bytes));
        }
    }
    Ok(())
}

/// Builds a `SkillBundle` from raw `(relative_path, bytes)` pairs (e.g. GitHub downloads),
/// enforcing all path, count, size and `SKILL.md` invariants.
pub fn bundle_from_files(raw_files: Vec<(String, Vec<u8>)>) -> VeloxResult<SkillBundle> {
    if raw_files.len() > MAX_SKILL_FILES {
        return Err(VeloxError::InvalidInput(format!(
            "Skill exceeds maximum file count ({MAX_SKILL_FILES} files)"
        )));
    }
    let mut files = Vec::with_capacity(raw_files.len());
    let mut total_bytes = 0u64;
    let mut seen = std::collections::HashSet::new();
    for (rel, bytes) in raw_files {
        let safe = validate_rel_path(&rel)?;
        if !seen.insert(safe.clone()) {
            return Err(VeloxError::InvalidInput(format!(
                "Duplicate file in skill bundle: {rel}"
            )));
        }
        total_bytes = total_bytes.saturating_add(bytes.len() as u64);
        if total_bytes > MAX_SKILL_TOTAL_BYTES {
            return Err(VeloxError::InvalidInput(format!(
                "Skill exceeds maximum total size ({} MB)",
                MAX_SKILL_TOTAL_BYTES / (1024 * 1024)
            )));
        }
        files.push((safe, bytes));
    }
    let skill_md = files
        .iter()
        .find(|(p, _)| p == Path::new("SKILL.md"))
        .map(|(_, b)| b)
        .ok_or_else(|| {
            VeloxError::InvalidInput("Skill bundle does not contain a SKILL.md file".to_string())
        })?;
    let text = std::str::from_utf8(skill_md)
        .map_err(|_| VeloxError::InvalidInput("SKILL.md must be valid UTF-8 text".to_string()))?;
    let parsed = parse_skill_md(text)?;
    files.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(SkillBundle {
        parsed,
        files,
        total_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_quoted_and_multiline_frontmatter() {
        let md = "---\nname: \"my-skill\"\ndescription: >\n  Helps with testing\n  across every agent.\nlicense: MIT\n---\n\n# My Skill\n\nFollow these steps.\n";
        let parsed = parse_skill_md(md).unwrap();
        assert_eq!(parsed.name, "my-skill");
        assert_eq!(parsed.description, "Helps with testing across every agent.");
        assert_eq!(parsed.frontmatter.get("license").map(String::as_str), Some("MIT"));
        assert!(parsed.body.starts_with("# My Skill"));
    }

    #[test]
    fn rejects_missing_frontmatter_or_required_fields() {
        assert!(parse_skill_md("# No frontmatter").is_err());
        assert!(parse_skill_md("---\nname: only-name\n---\nBody").is_err());
        assert!(parse_skill_md("---\ndescription: only-desc\n---\nBody").is_err());
        assert!(parse_skill_md("---\nname: unclosed\ndescription: x\n").is_err());
    }

    #[test]
    fn validates_relative_paths_against_traversal_and_reserved_names() {
        assert_eq!(
            validate_rel_path("references/guide.md").unwrap(),
            PathBuf::from("references").join("guide.md")
        );
        assert!(validate_rel_path("../escape.md").is_err());
        assert!(validate_rel_path("a/../../b.md").is_err());
        assert!(validate_rel_path("/etc/passwd").is_err());
        assert!(validate_rel_path("C:\\Windows\\win.ini").is_err());
        assert!(validate_rel_path(".velox-managed").is_err());
        assert!(validate_rel_path(".git/config").is_err());
        assert!(validate_rel_path("sub/CON.txt").is_err());
        assert!(validate_rel_path("bad\0name.md").is_err());
    }

    #[test]
    fn read_skill_folder_enforces_limits_and_reads_nested_resources() {
        let dir = std::env::temp_dir().join(format!("velox-skill-parse-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("references")).unwrap();
        std::fs::write(
            dir.join("SKILL.md"),
            "---\nname: demo\ndescription: Demo skill\n---\n# Hello\n",
        )
        .unwrap();
        std::fs::write(dir.join("references").join("tips.md"), "Tips").unwrap();

        let bundle = read_skill_folder(&dir).unwrap();
        assert_eq!(bundle.parsed.name, "demo");
        assert_eq!(bundle.files.len(), 2);

        // Exceeding file count fails cleanly.
        for i in 0..MAX_SKILL_FILES {
            std::fs::write(dir.join(format!("extra-{i}.txt")), "x").unwrap();
        }
        assert!(read_skill_folder(&dir).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bundle_from_files_enforces_size_limit() {
        let huge = vec![b'a'; (MAX_SKILL_TOTAL_BYTES as usize) + 1];
        let res = bundle_from_files(vec![
            (
                "SKILL.md".to_string(),
                b"---\nname: x\ndescription: y\n---\nhi".to_vec(),
            ),
            ("big.bin".to_string(), huge),
        ]);
        assert!(res.is_err());
    }
}
