import { useEffect, useRef } from 'react';

/**
 * 弹窗打开期间监听 Esc 触发关闭；是否允许在忙碌时关闭由调用方的回调决定。
 */
export function useEscapeKey(active: boolean, onEscape: () => void) {
    const handlerRef = useRef(onEscape);
    handlerRef.current = onEscape;

    useEffect(() => {
        if (!active) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            handlerRef.current();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [active]);
}
