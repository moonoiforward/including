export interface IncludingConfigIssue {
    /** Where the problem is, e.g. `list[0].includes[1]`. */
    path: string;
    /** The entry's model, when it has one. */
    model?: string;
    message: string;
}
/**
 * Thrown (as a rejection) by including() and combining() when the config is
 * invalid. Every problem is listed, and no request has been sent.
 */
export declare class IncludingConfigError extends TypeError {
    issues: IncludingConfigIssue[];
    constructor(issues: IncludingConfigIssue[]);
}
/** Check an including() call before anything is sent. */
export declare function validateIncluding(param: unknown): void;
/** Check a combining() call before anything is sent. */
export declare function validateCombining(param: unknown): void;
