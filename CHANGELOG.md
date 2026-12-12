# Changelog

All notable changes to this project are documented here.

## Unreleased

### Changed

- Duplicate model names in a top-level list or among one parent's includes and branches now raise `IncludingConfigError` before any requests start.

### Fixed

- Preserve unmatched relations and array positions during field projection.
- Distinguish nested join paths such as `owner.id` from field names such as `owner-id`.
- Preserve explicit fallback values of `false`, `0` and `""`.
- Classify response body timeouts as `timeout` with code `ETIMEDOUT`.
- Resolve repeated header names case-insensitively in `buildHeaders` results.

### Deprecated

- `Include.buildIncludeQueryList()`, `Include.buildIncludeQueryEach()` and `Include.buildIncludeQueryEachByParams()` remain callable. Use plain `IncludeInterface` objects for new code.

## 0.0.27

- Lowered the minimum Node.js runtime version to 16.20.2.

## 0.0.26

This release establishes the improved public API for new users.

### Added

- Optional `AbortSignal` support to cancel an `including()` or `combining()` call and its requests.
- `onError` callbacks with structured `http`, `timeout`, and `network` errors.
- Per-call request logging through the `log` option without recording headers or bodies.
- Configuration validation through `IncludingConfigError` and `IncludingConfigIssue`.
- Public request error types: `IncludingRequestError`, `IncludingErrorRequest`, and `IncludingErrorCallback`.
- Correct handling of mixed-level `params`, nested array identities, falsy IDs, and static `branches`.
- Field selection and exclusion for branch responses.

### Changed

- All 2xx HTTP responses are successful; non-2xx responses use the structured error shape.
- Empty HTTP responses resolve to `null`, and non-JSON text responses are preserved as text.
- Object and array request bodies are JSON-serialized automatically.
- Query strings are encoded by the built-in serializer and appended without dropping an existing query or URL fragment.
- `branches` with per-row requests preserve every result in input order.
- Sessions are cleaned up after every call, including failures and cancellation.

### Breaking changes

- `params` cannot be combined with `on` or `each`.
- Invalid configurations reject before any HTTP request is sent.
- `Session.isSaveLogs`/`Session.setSaveLogs()` are no longer used; enable logging per call with `log`.
- Consumers must use `error` instead of the previous misspelled `errror` property.
- Query serialization and branch result shapes may differ from earlier releases.

