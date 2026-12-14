import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BRAND_ICONS } from "../src/components/connectors/brandIcons.ts";
import type { ConnectorPack } from "../src/lib/connectorsTypes.ts";

interface CatalogJson {
  connectors: { id: string; category: string; featured?: boolean; transport?: string }[];
  packs: ConnectorPack[];
}

const catalog = JSON.parse(
  readFileSync(new URL("../src-tauri/src/connectors/catalog.json", import.meta.url), "utf8"),
) as CatalogJson;
const ids = new Set(catalog.connectors.map((c) => c.id));

test("catalog.json: every brand logo belongs to a catalog connector", () => {
  for (const id of Object.keys(BRAND_ICONS)) assert.ok(ids.has(id), `logo for unknown connector ${id}`);
});

test("catalog.json: brand logos are valid 24x24 paths with a hex color", () => {
  for (const [id, icon] of Object.entries(BRAND_ICONS)) {
    assert.match(icon.hex, /^#[0-9A-Fa-f]{6}$/, id);
    assert.match(icon.path, /^[Mm][\d.\s,MmLlHhVvCcSsQqTtAaZz-]+$/, id);
  }
});

test("catalog.json: packs only name catalog connectors and have both languages", () => {
  assert.ok(catalog.packs.length >= 5);
  for (const pack of catalog.packs) {
    assert.ok(pack.name.en && pack.name.es && pack.description.en && pack.description.es, pack.id);
    for (const id of pack.connectorIds) assert.ok(ids.has(id), `${pack.id}: ${id}`);
  }
});

test("catalog.json: round 5 metadata the hub filters on", () => {
  assert.ok(catalog.connectors.length >= 45);
  const featured = catalog.connectors.filter((c) => c.featured).length;
  assert.ok(featured >= 8 && featured <= 12, `${featured} featured`);
  for (const c of catalog.connectors) assert.ok(c.transport === "stdio" || c.transport === "remote", c.id);
});
