// Source-owned paths copied from Craft and marketplace-owned files preserved on top.
const BASE_COMPONENT_OWNED_PATHS = [
  "plugin.json", "mcp.json", "mcp_config.json", "dist", "bin", "hooks", "assets", ".mcp.json", ".codex-plugin", ".claude-plugin", ".antigravity-plugin", "README.md", "scripts",
];
export const COMPONENT_OWNED_PATHS = Object.freeze(BASE_COMPONENT_OWNED_PATHS);

/**
 * Components whose product is authored source rather than a compiled bundle.
 *
 * `craft-usage` owns its Skill because the MCP server and the Skill are one
 * product. `craft-super-code` is a skill pack: every payload directory is
 * source-owned, so a sync must copy it instead of treating it as a Craft
 * bundle with a marketplace-owned `skills/` overlay.
 */
export const COMPONENT_OWNED_OVERRIDES = Object.freeze({
  "craft-usage": Object.freeze([...BASE_COMPONENT_OWNED_PATHS, "skills"]),
  "craft-codebase": Object.freeze([...BASE_COMPONENT_OWNED_PATHS, "skills"]),
  "craft-super-code": Object.freeze([
    ...BASE_COMPONENT_OWNED_PATHS, "skills", "commands", "agents", "references",
  ]),
});
export function ownedPathsFor(component) {
  return COMPONENT_OWNED_OVERRIDES[component] ?? COMPONENT_OWNED_PATHS;
}
// The Datasec OpenCode adapter was removed: it was built from a source that no longer exists,
// enabled nine rule categories by default, and failed open on Windows. The plugin now ships
// only what the Craft source builds.
export const MARKETPLACE_OWNED_PATHS = Object.freeze({});
export const isGeneratedCacheEntry = (name) => name === "__pycache__" || name.endsWith(".pyc") || name.endsWith(".pyo");
