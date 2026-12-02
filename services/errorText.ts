/**
 * Error codes the main process reports are machine codes (MISSING_PYTHON,
 * PIP_FAILED, ROBOCOPY_FAILED, …). Each group of them has its own i18n
 * namespace, so a single resolver turns a code into a sentence the user can
 * act on.
 *
 * A code with no translation falls back to the caller's generic wording: an
 * unknown code must never surface as a raw identifier.
 */
export type Translate = (key: string) => string;

export function resolveError(
    group: string,
    code: string | undefined,
    fallback: string,
    t: Translate
): string {
    if (!code) return fallback;
    const key = `${group}.${code}`;
    const text = t(key);
    return text === key ? fallback : text;
}
