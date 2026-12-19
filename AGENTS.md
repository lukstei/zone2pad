## Domain Calibration

Training targets, progress metrics and their rationale: CALIBRATION.md

## Pad BLE Protocol

Measured UREVO pad protocol and every issue hit so far: docs/evidence/urevo/PAD_BLE.md. Evidence for any pad is collected with [docs/evidence/PLAYBOOK.md](docs/evidence/PLAYBOOK.md).

## Code Quality & Architecture Standards

### Architecture & Boundaries
* **Pure Core, Imperative Shell:** Keep outer callers (the imperative shell) responsible for I/O, optionality, retries, and edge-case handling, while keeping inner domain functions (the pure core) deterministic, strict, and focused purely on core business logic.

### State & Data Modeling
* **No derivable state:** Compute values inline from existing state or props instead of syncing them via effects or extra state variables. Only store state if it is an expensive memoized calculation or an editable draft initialized from props.
* **Discriminated unions over duck-typing:** Model mutually exclusive domain states with explicit literal tag fields (e.g., `{ status: 'ok'; data: Data } | { status: 'error'; error: string }`) rather than checking optional property presence or truthiness.
* **Strict optionality:** Only mark parameters, fields, or return types as optional/nullable if absence is a real domain state. Resolve "might be missing" at the caller boundary rather than pushing defensive null-checks deep into functions (excluding idiomatic UI component props).

### Type Safety & Runtime Checks
* **Ban `any`; confine `unknown` to boundaries:** Never use `any`. Only use `unknown` at untrusted I/O boundaries (network, filesystem, storage, `JSON.parse`, `catch`) and narrow it before domain use. Generic pass-through plumbing (e.g., loggers, telemetry) is exempt.
* **Justify all type casts:** Avoid `as T`, `as unknown as T`, and non-null assertions (`!`). Prefer type narrowing or better types. When a cast is genuinely unavoidable, document the invariant directly above it with `// type-safe: <reason>`. (`as const` and `satisfies` are exempt.)
* **Trust static types:** Do not write runtime checks for invariants already guaranteed by TypeScript signatures (e.g., `if (!Array.isArray(items))` on an `Item[]` parameter). Reserve runtime assertions for domain invariants the type system cannot express or for untrusted I/O boundaries.

### Control Flow & Error Handling
* **Explicit discriminators over heuristics:** Branch on structured fields or error codes (e.g., `user.role === 'admin'`, `error.code === 'NOT_FOUND'`) rather than indirect string matching or substrings. If a third-party SDK forces heuristic matching, isolate it at the adapter boundary and mark it with `// edge case: <reason>`.
* **No silent fallbacks or invented defaults:** Do not mask missing required domain data with fallback values (`??`, `||`, default parameters) or hardcode defaults for business decisions the caller should make explicitly. Technical configuration defaults (e.g., page size, backoff) and documented domain constants are fine.
* **Preserve error causes and failures:** Never swallow unexpected errors by logging and returning fake empty/success values. When catching and rethrowing, always preserve the original error via `{ cause: e }`.
* **Document non-intuitive branches:** Any workaround or branch that contradicts normal domain expectations must include a `// edge case: <reason>` (domain/external quirk) or `// smell: <reason>` (known internal debt) comment.

### Modularity & DRY
* **No speculative compatibility:** Do not add parameters, union branches, or adapters for hypothetical future use cases or dead versions. Only support active callers in the repo (or documented production migrations marked with `// edge case:`).
* **Single source of business truth:** Centralize domain calculations, validations, and classifications. Do not duplicate business logic across modules.
* **Eliminate structural & type duplication:** Extract shared multi-step orchestration flows (e.g., validate -> transform -> persist) into reusable helpers/wrappers, and derive overlapping types via `Pick`, `Omit`, or base interfaces rather than copy-pasting field lists.
* **Strict encapsulation:** Keep module internals private. Only `export` symbols consumed by other modules, part of a public entry point, or marked `/** @internal */` for direct unit testing.

Version control: GitButler
