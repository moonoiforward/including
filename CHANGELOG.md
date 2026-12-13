# Changelog

All notable changes to this project are documented here.

## 0.1.2

### Added

- Added `buildDefault()` for unmatched batch targets and `buildError()` for failed top-level `list` and nested `includes` requests. Both callbacks are synchronous.
- Added per-entry `acceptStatusCodes` to accept additional HTTP statuses alongside 2xx.

## 0.1.1

### Performance

- Merge per-row results for `each` and `params` into a fresh accumulator per include.
- Index repeated scalar lookups with `local`, retaining the first matching row. Array joins keep response order.
- Use a Set for `duplicate: false` and skip flattening when a response has no children.

### Fixed

- Preserve unrelated JSON fields, including nested mixed arrays, null positions, numeric object keys and literal dots. Join paths now locate targets while updates apply to a copy of the response.
- Report the model and expected array shape when batch mapping receives an object. Check `at` for wrapped lists.

### Upgrade notes

- Invalid `selects`, `excludes`, `local` and `foreign` now cause an `IncludingConfigError` before requests start. Use arrays of non-empty field paths for projections and non-empty strings for join fields.
- Added regression tests, an offline comparison benchmark and README guidance on matching, session scope and limitations.

## 0.1.0

### Breaking changes

- Both `including()` and `combining()` reject invalid configurations with `IncludingConfigError` before sending any requests. Use unique model names in the top-level list and across each parent's includes and branches. Choose either `selects` or `excludes` per entry.
- An include or branch that writes to an existing field replaces the entire previous value. Use a different model name if you need to keep the original data.

### Security

- Fixed all three static `Include` query builders so `headerIs` values stay in headers. Earlier versions could send credentials in query strings and request bodies. If you passed credentials through these builders, review request logs for exposure.
- Entry headers now override shared headers regardless of capitalization, preventing duplicate `Authorization` values.

### Fixed

- Keep unmatched relations as `null` and preserve array positions during field projection. Rows with no remaining fields become `{}`.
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

