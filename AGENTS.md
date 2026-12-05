# Development instructions

## Universal execution and delivery protocol

- A direct request to build, add, update, fix, remove or redesign is authorization to execute the requested scope immediately, including commit, merge, normal production deployment and verification. Do not substitute a plan for implementation or request routine approval. Resolve minor ambiguity independently.
- Own the release through production. Resolve build failures and conflicts; use existing Git/CI and deployment paths. A PR, commit or preview is not completion. Verify the production commit and affected stable URL/behavior; use browser and mobile checks when relevant. Never claim unverified success.
- Risk-based validation: routine copy, icons, spacing, styling and layout require only targeted review and minimum relevant checks, not an additional full product QA pass. Features require affected functional/regression checks. Retain required CI/build/security gates and essential auth, billing, tenant isolation, data integrity and migration tests. Never bypass branch or deployment protections. Use pinned tooling and lockfiles; avoid duplicate builds/deployments.
- Favor simple readable code, shared configurable components, consistent design tokens, responsive accessible premium UI and root-cause fixes. Preserve approved behavior, SEO URLs/content, entitlements, owner access and integrations. Avoid unrelated refactors, speculative defects and endless audits.
- Preserve financial limits, quotas, rate limits, secrets and privacy. Do not increase spending, open restricted prelaunch functionality, change reserved DNS cutovers or perform irreversible actions without specific authorization. Ask only for material unresolved ambiguity, missing access or significant unapproved risk. Existing project-specific restrictions remain binding.
- Report actual changes, live status, stable production URL, verification and genuine blockers or material assumptions concisely. Do not append approval assurances or stop at intermediate milestones. Complete feasible work before escalating; close once scope is live and verified.

