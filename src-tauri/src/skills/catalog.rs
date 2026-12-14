//! Embedded curated catalog of verified skills (`catalog.json`, lane V1).

use crate::connectors::catalog::{ConnectorIcon, Localized};
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

const CATALOG_JSON: &str = include_str!("catalog.json");

/// Valid categories for curated skills (`BRIEF-V1.md`).
pub const SKILL_CATEGORIES: &[&str] = &[
    "coding",
    "frontend",
    "testing",
    "docs",
    "devops",
    "design",
    "productivity",
    "custom",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillCatalogEntry {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: Localized,
    pub icon: ConnectorIcon,
    pub author: String,
    #[serde(default)]
    pub official: bool,
    #[serde(default)]
    pub featured: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    pub source_url: String,
}

#[derive(Debug, Deserialize)]
struct CatalogFile {
    skills: Vec<SkillCatalogEntry>,
}

fn catalog_file() -> &'static CatalogFile {
    static CATALOG: OnceLock<CatalogFile> = OnceLock::new();
    CATALOG.get_or_init(|| {
        serde_json::from_str::<CatalogFile>(CATALOG_JSON)
            .expect("embedded skills catalog is valid JSON")
    })
}

pub fn builtin_skills_catalog() -> Vec<SkillCatalogEntry> {
    catalog_file().skills.clone()
}

pub fn find_catalog_skill(id: &str) -> Option<SkillCatalogEntry> {
    catalog_file().skills.iter().find(|s| s.id == id).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::skills::github::parse_github_skill_url;
    use crate::skills::parser::is_valid_skill_id;

    #[test]
    fn builtin_skills_catalog_is_well_formed() {
        let skills = builtin_skills_catalog();
        assert!((12..=20).contains(&skills.len()), "got {} skills", skills.len());
        let featured = skills.iter().filter(|s| s.featured).count();
        assert!((5..=10).contains(&featured), "{featured} featured");
        let mut ids = std::collections::HashSet::new();
        for s in &skills {
            assert!(is_valid_skill_id(&s.id), "bad id: {}", s.id);
            assert!(ids.insert(s.id.clone()), "duplicate id: {}", s.id);
            assert!(!s.name.trim().is_empty(), "empty name: {}", s.id);
            assert!(
                SKILL_CATEGORIES.contains(&s.category.as_str()) && s.category != "custom",
                "{}: bad category {}",
                s.id,
                s.category
            );
            assert!(
                !s.description.en.is_empty() && !s.description.es.is_empty(),
                "{}: missing localized description",
                s.id
            );
            assert!(!s.author.trim().is_empty(), "{}: empty author", s.id);
            assert!(!s.tags.is_empty(), "{}: empty tags", s.id);
            assert!(
                s.tags.iter().all(|t| !t.is_empty() && *t == t.to_lowercase()),
                "{}: tags must be lowercase",
                s.id
            );
            assert!(
                parse_github_skill_url(&s.source_url).is_ok(),
                "{}: invalid GitHub sourceUrl {}",
                s.id,
                s.source_url
            );
        }
    }
}
