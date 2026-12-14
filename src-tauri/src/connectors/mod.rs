//! Connectors: one-click MCP integrations (GitHub, Linear, Notion…) that run once behind the
//! Velox gateway and are registered in every chosen agent and account.

pub mod catalog;
pub mod custom;
pub mod manager;
pub mod secrets;
pub mod targets;
// Round 5 (lane Q): live runtime (counters, health, redacted logs), tools playground and MCP Registry.
pub mod registry;
pub mod runtime;
pub mod tools;
