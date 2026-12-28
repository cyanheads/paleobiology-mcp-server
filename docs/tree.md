# paleobiology-mcp-server - Directory Structure

Generated on: 2026-12-28 03:15:32

```text
paleobiology-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   ├── 0.5.x/
│   ├── 0.6.x/
│   ├── 0.7.x/
│   └── template.md
├── docs/
│   ├── design.md
│   └── idea.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── paleobiology-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   ├── canvas-default.ts
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   ├── prompts/
│   │   │   └── definitions/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   │       ├── index.ts
│   │   │       ├── occurrence.resource.ts
│   │   │       ├── reference.resource.ts
│   │   │       └── taxon.resource.ts
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── dataframe-describe.tool.ts
│   │       │   ├── dataframe-drop.tool.ts
│   │       │   ├── dataframe-query.tool.ts
│   │       │   ├── get-diversity.tool.ts
│   │       │   ├── get-references.tool.ts
│   │       │   ├── get-taxon.tool.ts
│   │       │   ├── index.ts
│   │       │   ├── list-intervals.tool.ts
│   │       │   ├── search-collections.tool.ts
│   │       │   └── search-occurrences.tool.ts
│   │       ├── blank-as-unset.ts
│   │       ├── country-filter.ts
│   │       ├── occurrence-selection.ts
│   │       ├── one-line.ts
│   │       ├── paging.ts
│   │       └── pbdb-notices.ts
│   ├── services/
│   │   ├── intervals/
│   │   │   ├── interval-index.ts
│   │   │   └── time-scale-data.ts
│   │   ├── pbdb/
│   │   │   ├── diversity-summary.ts
│   │   │   ├── pbdb-service.ts
│   │   │   └── types.ts
│   │   └── canvas-accessor.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   └── canvas-default.test.ts
│   ├── fixtures/
│   │   └── pbdb-refs-list.json
│   ├── helpers/
│   │   ├── expect-error.ts
│   │   ├── pbdb-refs.ts
│   │   └── surface-bytes.ts
│   ├── prompts/
│   ├── resources/
│   │   ├── occurrence.resource.test.ts
│   │   ├── reference.resource.test.ts
│   │   └── taxon.resource.test.ts
│   ├── scripts/
│   │   └── packaging.test.ts
│   ├── services/
│   │   ├── interval-index.test.ts
│   │   ├── pbdb-filters.test.ts
│   │   ├── pbdb-normalizers.test.ts
│   │   ├── pbdb-not-found.test.ts
│   │   ├── record-contracts.test.ts
│   │   ├── reference-text-cost.test.ts
│   │   └── taxon-homonyms.test.ts
│   └── tools/
│       ├── blank-as-unset.test.ts
│       ├── country-filter.test.ts
│       ├── dataframe.tool.test.ts
│       ├── get-diversity.tool.test.ts
│       ├── get-references.tool.test.ts
│       ├── get-taxon.tool.test.ts
│       ├── linked-records.test.ts
│       ├── list-intervals.tool.test.ts
│       ├── occurrence-canvas.test.ts
│       ├── occurrence-records.test.ts
│       ├── occurrence-timeout.test.ts
│       ├── one-line.test.ts
│       ├── output-policy.test.ts
│       ├── pbdb-analysis-contracts.test.ts
│       ├── pbdb-deadline.test.ts
│       ├── search-collections.tool.test.ts
│       ├── search-locality-filters.test.ts
│       ├── search-occurrences.tool.test.ts
│       ├── search-page-limits.test.ts
│       ├── selector-cost.test.ts
│       ├── selector-notices.test.ts
│       └── tool-registration.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CITATION.cff
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
