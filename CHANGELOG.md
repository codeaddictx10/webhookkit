# Changelog

## 0.1.0 - 2026-05-22

Initial public release.

### Added

- core webhook engine with validation, persistence, replay, prune, and queue orchestration
- built-in CLI for scaffolding, doctor, list-sources, replay, prune, and worker flows
- Express adapter package
- NestJS adapter package
- Prisma store adapter package
- Mongoose store adapter package
- payload-based custom queue contract
- runnable Express + Prisma and NestJS + Prisma examples
- automated example verification and release-check scripts

### Changed

- queue semantics are now fully owned by core
- generated framework scaffolds now use runtime-safe ESM imports
- bootstrap patching covers broader common Express and NestJS layouts

### Fixed

- replay and processing now persist updated attempt counts
- adapters now handle body-less non-processing requests without throwing before method validation
- Prisma adapter typing now accepts a real `PrismaClient` cleanly
