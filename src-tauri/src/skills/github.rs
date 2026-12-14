//! Strict GitHub skill downloader (lane V1): validates `https://github.com/<owner>/<repo>`
//! URLs and fetches `SKILL.md` plus accompanying folder files using the crate's existing
//! `reqwest` client (no new dependencies), enforcing size/count/depth limits.

use crate::domain::error::{VeloxError, VeloxResult};
use crate::skills::parser::{
    bundle_from_files, parse_skill_md, ParsedSkill, SkillBundle, MAX_DIR_DEPTH, MAX_SKILL_FILES,
    MAX_SKILL_TOTAL_BYTES,
};
use serde::Deserialize;
use std::sync::OnceLock;
use std::time::Duration;

const HTTP_TIMEOUT: Duration = Duration::from_secs(15);
const GITHUB_API_BASE: &str = "https://api.github.com";
const RAW_GITHUB_PREFIX: &str = "https://raw.githubusercontent.com/";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitHubSkillRef {
    pub owner: String,
    pub repo: String,
    pub git_ref: Option<String>,
    /// Empty string means repo root; otherwise forward-slash path like `skills/frontend-design`.
    pub subpath: String,
    pub canonical_url: String,
}

impl GitHubSkillRef {
    /// Suggested slug from the last folder segment (or repo name when at root).
    pub fn suggested_name(&self) -> &str {
        if self.subpath.is_empty() {
            &self.repo
        } else {
            self.subpath.rsplit('/').next().unwrap_or(&self.repo)
        }
    }
}

fn is_valid_github_ident(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && !s.starts_with('.')
        && !s.starts_with('-')
        && !s.contains("..")
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn is_valid_git_ref(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && !s.starts_with('-')
        && !s.starts_with('.')
        && !s.contains("..")
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn is_valid_subpath_segment(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s != "."
        && s != ".."
        && !s.contains("..")
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// Strictly parses a GitHub skill URL:
/// - `https://github.com/<owner>/<repo>`
/// - `https://github.com/<owner>/<repo>/tree/<ref>[/<path>...]`
/// - `https://github.com/<owner>/<repo>/blob/<ref>/[<path>/]SKILL.md`
pub fn parse_github_skill_url(raw: &str) -> VeloxResult<GitHubSkillRef> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.len() > 512 || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(VeloxError::InvalidInput("Invalid GitHub URL".to_string()));
    }
    if trimmed.contains(['?', '#', '@', '\\']) {
        return Err(VeloxError::InvalidInput(
            "GitHub skill URL must not contain query strings, fragments or credentials".to_string(),
        ));
    }
    let Some(rest) = trimmed.strip_prefix("https://github.com/") else {
        return Err(VeloxError::InvalidInput(
            "URL must start with https://github.com/<owner>/<repo>".to_string(),
        ));
    };
    let parts: Vec<&str> = rest.split('/').collect();
    if parts.len() < 2 {
        return Err(VeloxError::InvalidInput(
            "URL must include both owner and repository (https://github.com/<owner>/<repo>)"
                .to_string(),
        ));
    }
    let owner = parts[0];
    let repo = parts[1].strip_suffix(".git").unwrap_or(parts[1]);
    if !is_valid_github_ident(owner) || !is_valid_github_ident(repo) {
        return Err(VeloxError::InvalidInput(
            "Invalid GitHub owner or repository name".to_string(),
        ));
    }

    let (git_ref, subpath) = match parts.get(2).copied() {
        None => (None, String::new()),
        Some("tree") => {
            let Some(ref_name) = parts.get(3).copied() else {
                return Err(VeloxError::InvalidInput(
                    "GitHub /tree/ URL must include a branch or tag".to_string(),
                ));
            };
            if !is_valid_git_ref(ref_name) {
                return Err(VeloxError::InvalidInput(format!(
                    "Invalid Git branch or tag '{ref_name}'"
                )));
            }
            let segs = &parts[4..];
            if segs.len() > MAX_DIR_DEPTH || segs.iter().any(|s| !is_valid_subpath_segment(s)) {
                return Err(VeloxError::InvalidInput(
                    "Invalid folder path inside GitHub URL".to_string(),
                ));
            }
            (Some(ref_name.to_string()), segs.join("/"))
        }
        Some("blob") => {
            let Some(ref_name) = parts.get(3).copied() else {
                return Err(VeloxError::InvalidInput(
                    "GitHub /blob/ URL must include a branch or tag".to_string(),
                ));
            };
            if !is_valid_git_ref(ref_name) {
                return Err(VeloxError::InvalidInput(format!(
                    "Invalid Git branch or tag '{ref_name}'"
                )));
            }
            let segs = &parts[4..];
            if segs.last().copied() != Some("SKILL.md") {
                return Err(VeloxError::InvalidInput(
                    "GitHub /blob/ URL must point to a SKILL.md file".to_string(),
                ));
            }
            let dir_segs = &segs[..segs.len() - 1];
            if dir_segs.len() > MAX_DIR_DEPTH
                || dir_segs.iter().any(|s| !is_valid_subpath_segment(s))
            {
                return Err(VeloxError::InvalidInput(
                    "Invalid folder path inside GitHub URL".to_string(),
                ));
            }
            (Some(ref_name.to_string()), dir_segs.join("/"))
        }
        Some(other) => {
            return Err(VeloxError::InvalidInput(format!(
                "Unsupported GitHub URL segment '{other}' (use repo root, /tree/<ref>/<path> or /blob/<ref>/.../SKILL.md)"
            )));
        }
    };

    let canonical_url = match (&git_ref, subpath.is_empty()) {
        (None, _) => format!("https://github.com/{owner}/{repo}"),
        (Some(r), true) => format!("https://github.com/{owner}/{repo}/tree/{r}"),
        (Some(r), false) => format!("https://github.com/{owner}/{repo}/tree/{r}/{subpath}"),
    };
    Ok(GitHubSkillRef {
        owner: owner.to_string(),
        repo: repo.to_string(),
        git_ref,
        subpath,
        canonical_url,
    })
}

fn http_client() -> VeloxResult<&'static reqwest::Client> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(HTTP_TIMEOUT)
                .user_agent(format!("velox/{}", env!("CARGO_PKG_VERSION")))
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(|e| VeloxError::Mcp(format!("Could not initialize HTTP client: {e}")))
}

fn friendly_http_error(err: reqwest::Error) -> VeloxError {
    if err.is_timeout() {
        VeloxError::Mcp(format!(
            "GitHub did not answer within {} s",
            HTTP_TIMEOUT.as_secs()
        ))
    } else if err.is_connect() {
        VeloxError::Mcp("Could not connect to GitHub (check your internet connection)".to_string())
    } else {
        VeloxError::Mcp(format!("GitHub request failed: {err}"))
    }
}

#[derive(Debug, Deserialize)]
struct RepoInfo {
    default_branch: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ContentItem {
    name: String,
    path: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    download_url: Option<String>,
}

async fn resolve_ref(client: &reqwest::Client, spec: &GitHubSkillRef) -> String {
    if let Some(r) = &spec.git_ref {
        return r.clone();
    }
    let url = format!("{GITHUB_API_BASE}/repos/{}/{}", spec.owner, spec.repo);
    if let Ok(resp) = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(info) = resp.json::<RepoInfo>().await {
                if let Some(branch) = info.default_branch.filter(|b| is_valid_git_ref(b)) {
                    return branch;
                }
            }
        }
    }
    "main".to_string()
}

fn raw_skill_md_url(spec: &GitHubSkillRef, git_ref: &str) -> String {
    if spec.subpath.is_empty() {
        format!(
            "{RAW_GITHUB_PREFIX}{}/{}/{}/SKILL.md",
            spec.owner, spec.repo, git_ref
        )
    } else {
        format!(
            "{RAW_GITHUB_PREFIX}{}/{}/{}/{}/SKILL.md",
            spec.owner, spec.repo, git_ref, spec.subpath
        )
    }
}

/// Fetches only `SKILL.md` directly from `raw.githubusercontent.com` (for fast previewing of
/// uninstalled catalog skills without consuming GitHub API quota).
pub async fn fetch_skill_md_preview(spec: &GitHubSkillRef) -> VeloxResult<ParsedSkill> {
    let client = http_client()?;
    let git_ref = resolve_ref(client, spec).await;
    let url = raw_skill_md_url(spec, &git_ref);
    let resp = client.get(&url).send().await.map_err(friendly_http_error)?;
    if resp.status().as_u16() == 404 {
        return Err(VeloxError::InvalidInput(format!(
            "SKILL.md was not found at {}",
            spec.canonical_url
        )));
    }
    if !resp.status().is_success() {
        return Err(VeloxError::Mcp(format!(
            "GitHub returned HTTP {} while reading SKILL.md",
            resp.status().as_u16()
        )));
    }
    let text = resp.text().await.map_err(friendly_http_error)?;
    parse_skill_md(&text)
}

/// Downloads `SKILL.md` and every accompanying file in the GitHub skill folder, enforcing
/// size (≤ 5 MiB), count (≤ 100) and depth limits. Falls back to raw `SKILL.md` if the
/// unauthenticated GitHub Contents API is rate-limited (HTTP 403).
pub async fn fetch_skill_from_github(spec: &GitHubSkillRef) -> VeloxResult<SkillBundle> {
    let client = http_client()?;
    let git_ref = resolve_ref(client, spec).await;
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut total_bytes = 0u64;

    match fetch_dir_recursive(
        client,
        spec,
        &git_ref,
        &spec.subpath,
        "",
        0,
        &mut files,
        &mut total_bytes,
    )
    .await
    {
        Ok(()) => bundle_from_files(files),
        Err(FetchError::RateLimited) => {
            // Resilient fallback: download SKILL.md directly from raw.githubusercontent.com.
            let url = raw_skill_md_url(spec, &git_ref);
            let resp = client.get(&url).send().await.map_err(friendly_http_error)?;
            if !resp.status().is_success() {
                return Err(VeloxError::Mcp(format!(
                    "GitHub API rate limit reached and raw SKILL.md returned HTTP {}",
                    resp.status().as_u16()
                )));
            }
            let bytes = resp.bytes().await.map_err(friendly_http_error)?.to_vec();
            bundle_from_files(vec![("SKILL.md".to_string(), bytes)])
        }
        Err(FetchError::Other(err)) => Err(err),
    }
}

enum FetchError {
    RateLimited,
    Other(VeloxError),
}

#[allow(clippy::too_many_arguments)]
fn fetch_dir_recursive<'a>(
    client: &'a reqwest::Client,
    spec: &'a GitHubSkillRef,
    git_ref: &'a str,
    repo_path: &'a str,
    rel_prefix: &'a str,
    depth: usize,
    files: &'a mut Vec<(String, Vec<u8>)>,
    total_bytes: &'a mut u64,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), FetchError>> + Send + 'a>> {
    Box::pin(async move {
        if depth > MAX_DIR_DEPTH {
            return Err(FetchError::Other(VeloxError::InvalidInput(format!(
                "GitHub skill folder nesting exceeds maximum depth ({MAX_DIR_DEPTH})"
            ))));
        }
        let api_url = if repo_path.is_empty() {
            format!(
                "{GITHUB_API_BASE}/repos/{}/{}/contents?ref={git_ref}",
                spec.owner, spec.repo
            )
        } else {
            format!(
                "{GITHUB_API_BASE}/repos/{}/{}/contents/{repo_path}?ref={git_ref}",
                spec.owner, spec.repo
            )
        };
        let resp = client
            .get(&api_url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| FetchError::Other(friendly_http_error(e)))?;
        let status = resp.status().as_u16();
        if status == 403 {
            return Err(FetchError::RateLimited);
        }
        if status == 404 {
            return Err(FetchError::Other(VeloxError::InvalidInput(format!(
                "Folder was not found on GitHub: {}",
                spec.canonical_url
            ))));
        }
        if !resp.status().is_success() {
            return Err(FetchError::Other(VeloxError::Mcp(format!(
                "GitHub API returned HTTP {status}"
            ))));
        }
        let items: Vec<ContentItem> = resp.json().await.map_err(|e| {
            FetchError::Other(VeloxError::InvalidInput(format!(
                "Expected a GitHub folder containing SKILL.md ({e})"
            )))
        })?;
        for item in items {
            if item.name == ".git" || item.name == ".DS_Store" {
                continue;
            }
            let rel = if rel_prefix.is_empty() {
                item.name.clone()
            } else {
                format!("{rel_prefix}/{}", item.name)
            };
            match item.kind.as_str() {
                "dir" => {
                    fetch_dir_recursive(
                        client,
                        spec,
                        git_ref,
                        &item.path,
                        &rel,
                        depth + 1,
                        files,
                        total_bytes,
                    )
                    .await?;
                }
                "file" => {
                    if files.len() >= MAX_SKILL_FILES {
                        return Err(FetchError::Other(VeloxError::InvalidInput(format!(
                            "GitHub skill exceeds maximum file count ({MAX_SKILL_FILES} files)"
                        ))));
                    }
                    if total_bytes.saturating_add(item.size) > MAX_SKILL_TOTAL_BYTES {
                        return Err(FetchError::Other(VeloxError::InvalidInput(format!(
                            "GitHub skill exceeds maximum total size ({} MB)",
                            MAX_SKILL_TOTAL_BYTES / (1024 * 1024)
                        ))));
                    }
                    let Some(dl_url) = item.download_url.as_deref() else {
                        continue;
                    };
                    if !dl_url.starts_with(RAW_GITHUB_PREFIX) {
                        return Err(FetchError::Other(VeloxError::InvalidInput(
                            "Refusing non-GitHub file download URL".to_string(),
                        )));
                    }
                    let file_resp = client
                        .get(dl_url)
                        .send()
                        .await
                        .map_err(|e| FetchError::Other(friendly_http_error(e)))?;
                    if !file_resp.status().is_success() {
                        return Err(FetchError::Other(VeloxError::Mcp(format!(
                            "Failed to download '{}' (HTTP {})",
                            rel,
                            file_resp.status().as_u16()
                        ))));
                    }
                    let bytes = file_resp
                        .bytes()
                        .await
                        .map_err(|e| FetchError::Other(friendly_http_error(e)))?
                        .to_vec();
                    *total_bytes = total_bytes.saturating_add(bytes.len() as u64);
                    if *total_bytes > MAX_SKILL_TOTAL_BYTES {
                        return Err(FetchError::Other(VeloxError::InvalidInput(format!(
                            "GitHub skill exceeds maximum total size ({} MB)",
                            MAX_SKILL_TOTAL_BYTES / (1024 * 1024)
                        ))));
                    }
                    files.push((rel, bytes));
                }
                _ => {
                    // Skip symlinks and submodules from GitHub for security.
                }
            }
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_github_skill_urls() {
        let root = parse_github_skill_url("https://github.com/owner/my-skill/").unwrap();
        assert_eq!((root.owner.as_str(), root.repo.as_str()), ("owner", "my-skill"));
        assert_eq!(root.git_ref, None);
        assert_eq!(root.subpath, "");
        assert_eq!(root.suggested_name(), "my-skill");

        let tree = parse_github_skill_url(
            "https://github.com/anthropics/skills/tree/main/skills/frontend-design",
        )
        .unwrap();
        assert_eq!(tree.git_ref.as_deref(), Some("main"));
        assert_eq!(tree.subpath, "skills/frontend-design");
        assert_eq!(tree.suggested_name(), "frontend-design");

        let blob = parse_github_skill_url(
            "https://github.com/vercel-labs/agent-skills/blob/main/skills/react-best-practices/SKILL.md",
        )
        .unwrap();
        assert_eq!(blob.subpath, "skills/react-best-practices");
        assert_eq!(
            blob.canonical_url,
            "https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices"
        );
    }

    #[test]
    fn rejects_non_github_and_traversal_urls() {
        assert!(parse_github_skill_url("http://github.com/a/b").is_err());
        assert!(parse_github_skill_url("https://gitlab.com/a/b").is_err());
        assert!(parse_github_skill_url("https://github.com/a/b/tree/main/../etc").is_err());
        assert!(parse_github_skill_url("https://github.com/a/b/blob/main/README.md").is_err());
        assert!(parse_github_skill_url("https://github.com/a/b?token=123").is_err());
        assert!(parse_github_skill_url("https://user@github.com/a/b").is_err());
        assert!(parse_github_skill_url("https://github.com/only-owner").is_err());
    }
}
