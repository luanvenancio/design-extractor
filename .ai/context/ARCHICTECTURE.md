# Architecture

## Purpose
A highly reliable, AI-assisted data harvesting and processing backend.

## Layer Map
- **core/**: Pure business logic, domain types, and error taxonomies. (Zero dependencies, purely synchronous).
- **app/usecases/**: Async orchestration. Sequences core decisions with infra IO.
- **infra/**: External IO, Playwright interactions, AI model execution, database calls.

## Dependency Rules
- `core/` imports from `shared/` only.
- `app/usecases/` imports from `core/`, `infra/`, `shared/`.
- `infra/` imports from `core/`, `shared/` only. Never from `app/`.

## What is Forbidden
- `async`/`await` in `core/` (unless it's an explicit async utility in shared).
- `throw` outside `infra/` boundary adapters.
- Classes with internal state and singletons representing IO (like `Harvester` and `AIService`) inside `core/`.
- Unhandled Promise rejections. Every fallible operation returns `Result<T, E>`.