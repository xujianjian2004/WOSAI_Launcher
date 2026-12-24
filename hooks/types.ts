import type { Notice } from '../types';

/** Shape of the i18n translate function handed to state hooks. */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

/** Setter for the shell's transient toast (null dismisses it). */
export type Notify = (notice: Notice | null) => void;
