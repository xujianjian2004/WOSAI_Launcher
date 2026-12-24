/**
 * Literal `{{param}}` interpolation.
 *
 * Implemented with split/join instead of String.replace(pattern, replacementString)
 * because replacement strings treat `$&`, `$'`, `` $` `` and `$$` as special patterns:
 * a Windows folder name containing `$&` would otherwise corrupt the translated text.
 */
export function interpolate(text: string, params?: Record<string, string | number>): string {
    if (!params) return text;
    let out = text;
    for (const [key, value] of Object.entries(params)) {
        out = out.split(`{{${key}}}`).join(String(value));
    }
    return out;
}
