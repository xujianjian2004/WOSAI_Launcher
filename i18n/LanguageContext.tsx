import React, { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import zhShell from './zh/shell.json';
import zhSettings from './zh/settings.json';
import zhSystem from './zh/system.json';
import { interpolate } from './interpolate';

// 支持的语言类型
export type Language = 'zh' | 'zh-TW' | 'en';

// 翻译资源按命名空间分组存放在 i18n/<语言>/{shell,settings,system}.json，
// 加载后浅合并为同一份嵌套词典。默认语言随包内联，其余语言按需分片动态
// 加载（整包约 32KB，三语全量进首包会让入口白白胖一倍）。
const zh = { ...zhShell, ...zhSettings, ...zhSystem };
type Dict = typeof zh;

// 动态 import 的 JSON 模块在 Vite 下带 default；其它环境可能直接是对象。
const unpack = (mod: unknown): Record<string, unknown> =>
    ((mod as { default?: Record<string, unknown> }).default ?? mod) as Record<string, unknown>;

const loadLocale = (...loads: Array<Promise<unknown>>): Promise<Dict> =>
    Promise.all(loads).then((parts) => Object.assign({}, ...parts.map(unpack)) as Dict);

const dictionaries: Record<Language, Dict | null> = { zh, 'zh-TW': null, en: null };
const loaders: Record<Language, () => Promise<Dict>> = {
    zh: async () => zh,
    'zh-TW': () =>
        loadLocale(
            import('./zh-TW/shell.json'),
            import('./zh-TW/settings.json'),
            import('./zh-TW/system.json')
        ),
    en: () => loadLocale(import('./en/shell.json'), import('./en/settings.json'), import('./en/system.json'))
};

// <html lang> per locale: it decides which glyph forms the font picks, so the
// Taiwanese build must not render 骨/角 with mainland shapes.
const HTML_LANG: Record<Language, string> = { zh: 'zh-CN', 'zh-TW': 'zh-TW', en: 'en' };

// Context 类型定义
interface LanguageContextType {
    language: Language;
    setLanguage: (lang: Language) => void;
    t: (key: string, params?: Record<string, string | number>) => string;
}

// 创建 Context
const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

// 存储 key
const STORAGE_KEY = 'launcher_language';

// localStorage 在受限存储策略下读写都可能抛异常，兜底回落默认语言即可。
function readStoredLanguage(): string | null {
    try {
        return localStorage.getItem(STORAGE_KEY);
    } catch (_error) {
        return null;
    }
}

function writeStoredLanguage(lang: Language): void {
    try {
        localStorage.setItem(STORAGE_KEY, lang);
    } catch (_error) {
        /* 存储不可用时仅保持内存中的语言状态 */
    }
}

// Provider 组件
export const LanguageProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    // 从 localStorage 读取，默认中文
    const [language, setLanguageState] = useState<Language>(() => {
        const saved = readStoredLanguage();
        // Earlier builds stored a two-language value; anything that is not a
        // known locale falls back to Simplified rather than breaking the UI.
        if (saved === 'en' || saved === 'zh' || saved === 'zh-TW') return saved;
        if (saved === 'zh_tw' || saved === 'zh-Hant') return 'zh-TW';
        return 'zh';
    });

    // 当前生效词典：未加载完的语言先回落到中文，加载完成后整体重渲染。
    const [dict, setDict] = useState<Dict>(() => dictionaries[language] ?? zh);
    const requestedRef = useRef<Language>(language);

    useEffect(() => {
        if (dictionaries[language]) {
            setDict(dictionaries[language]!);
            return;
        }
        requestedRef.current = language;
        let alive = true;
        loaders[language]()
            .then((d) => {
                dictionaries[language] = d;
                // 快速连续切换时只应用最后一次请求的词典。
                if (alive && requestedRef.current === language) setDict(d);
            })
            .catch(() => {
                /* 加载失败保持中文回落 */
            });
        return () => {
            alive = false;
        };
    }, [language]);

    // 切换语言时保存到 localStorage
    const setLanguage = (lang: Language) => {
        setLanguageState(lang);
        writeStoredLanguage(lang);
    };

    useEffect(() => {
        document.documentElement.lang = HTML_LANG[language];
        // The window title belongs to the interface language too, otherwise it
        // stays Chinese in the English and Taiwanese builds.
        document.title = dict.app.title;
    }, [language, dict]);

    // 翻译函数：支持嵌套 key 和参数替换
    // 身份随语言而定：稳定的引用让依赖它的 effect 不会在每次渲染时重跑。
    const t = useCallback(
        (key: string, params?: Record<string, string | number>): string => {
            const keys = key.split('.');
            let result: unknown = dict;

            for (const k of keys) {
                if (result && typeof result === 'object' && k in result) {
                    result = (result as Record<string, unknown>)[k];
                } else {
                    // 找不到翻译，返回 key 本身作为 fallback
                    console.warn(`[i18n] Missing translation: ${key}`);
                    return key;
                }
            }

            const text = typeof result === 'string' ? result : key;
            return interpolate(text, params);
        },
        [dict]
    );

    return (
        <LanguageContext.Provider value={{ language, setLanguage, t }}>{children}</LanguageContext.Provider>
    );
};

// 自定义 Hook
export const useTranslation = () => {
    const context = useContext(LanguageContext);
    if (!context) {
        throw new Error('useTranslation must be used within a LanguageProvider');
    }
    return context;
};

// 导出默认语言
export default LanguageContext;
