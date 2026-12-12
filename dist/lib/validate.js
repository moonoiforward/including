"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateCombining = exports.validateIncluding = exports.IncludingConfigError = void 0;
/**
 * Thrown (as a rejection) by including() and combining() when the config is
 * invalid. Every problem is listed, and no request has been sent.
 */
class IncludingConfigError extends TypeError {
    constructor(issues) {
        super("Invalid including config:\n" +
            issues
                .map((issue) => `- ${issue.path}${issue.model ? ` ("${issue.model}")` : ""}: ${issue.message}`)
                .join("\n"));
        this.name = "IncludingConfigError";
        this.issues = issues;
    }
}
exports.IncludingConfigError = IncludingConfigError;
const CALLBACKS = ["onSuccess", "onDone", "onError", "buildQuery", "buildBody", "buildHeaders"];
const isObject = (value) => value != null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";
const given = (value) => value !== undefined && value !== null;
function checkEntry(entry, path, issues) {
    if (!isObject(entry)) {
        issues.push({ path, message: "must be an object" });
        return;
    }
    const model = isText(entry.model) ? entry.model : undefined;
    const fail = (message) => issues.push({ path, model, message });
    if (!model)
        fail("`model` must be a non-empty string");
    if (!isText(entry.url))
        fail("`url` must be a non-empty string");
    if (!isText(entry.method))
        fail("`method` must be a non-empty string, such as \"GET\"");
    if (given(entry.on) && !isText(entry.on))
        fail("`on` must be a non-empty string");
    const each = entry.each === true || (!given(entry.each) && entry.many === true);
    const hasParams = given(entry.params);
    if (hasParams) {
        const params = entry.params;
        if (!Array.isArray(params) || params.length === 0 || !params.every(isText)) {
            fail("`params` must be a non-empty array of field paths");
        }
        else if (isText(entry.url)) {
            // Fewer placeholders is allowed: params can just send one request per
            // row (a POST per row, say). More would leave "$2" in the URL.
            const placeholders = entry.url.split("/").filter((segment) => /\$\d/.test(segment)).length;
            if (placeholders > params.length) {
                fail(`\`url\` has ${placeholders} $ placeholders but \`params\` gives only ${params.length} value(s)`);
            }
        }
        if (given(entry.on)) {
            fail("use either `on` or `params`, not both: `params` sends one request per row with the values in the URL");
        }
        if (each) {
            fail("remove `each`: `params` already sends one request per row");
        }
    }
    else if (each && !given(entry.on)) {
        fail("`each` needs `on`, the field whose value is sent with each request");
    }
    if (given(entry.timeout) && !(typeof entry.timeout === "number" && entry.timeout > 0)) {
        fail("`timeout` must be a positive number of milliseconds");
    }
    for (const name of CALLBACKS) {
        if (given(entry[name]) && typeof entry[name] !== "function")
            fail(`\`${name}\` must be a function`);
    }
    for (const key of ["includes", "branches"]) {
        if (!given(entry[key]))
            continue;
        if (!Array.isArray(entry[key])) {
            fail(`\`${key}\` must be an array`);
            continue;
        }
        entry[key].forEach((child, i) => checkEntry(child, `${path}.${key}[${i}]`, issues));
    }
}
function checkCallOptions(options, issues) {
    if (given(options.onError) && typeof options.onError !== "function") {
        issues.push({ path: "onError", message: "must be a function" });
    }
    if (given(options.timeout) && !(typeof options.timeout === "number" && options.timeout > 0)) {
        issues.push({ path: "timeout", message: "must be a positive number of milliseconds" });
    }
    const { log } = options;
    if (given(log) && typeof log !== "string") {
        issues.push({ path: "log", message: "must be a folder path (string)" });
    }
    const { signal } = options;
    if (given(signal) && !(typeof signal.aborted === "boolean"
        && typeof signal.addEventListener === "function"
        && typeof signal.removeEventListener === "function")) {
        issues.push({ path: "signal", message: "must be an AbortSignal" });
    }
}
/** Check an including() call before anything is sent. */
function validateIncluding(param) {
    const issues = [];
    if (!isObject(param)) {
        issues.push({ path: "options", message: "must be an object with a `list` array" });
    }
    else {
        checkCallOptions(param, issues);
        if (!Array.isArray(param.list))
            issues.push({ path: "list", message: "must be an array" });
        else
            param.list.forEach((entry, i) => checkEntry(entry, `list[${i}]`, issues));
    }
    if (issues.length)
        throw new IncludingConfigError(issues);
}
exports.validateIncluding = validateIncluding;
/** Check a combining() call before anything is sent. */
function validateCombining(param) {
    const issues = [];
    if (!isObject(param)) {
        issues.push({ path: "options", message: "must be an object with an `includes` array" });
    }
    else {
        checkCallOptions(param, issues);
        if (!Array.isArray(param.includes))
            issues.push({ path: "includes", message: "must be an array" });
        else
            param.includes.forEach((entry, i) => checkEntry(entry, `includes[${i}]`, issues));
    }
    if (issues.length)
        throw new IncludingConfigError(issues);
}
exports.validateCombining = validateCombining;
