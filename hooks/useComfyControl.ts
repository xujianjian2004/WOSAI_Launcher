import { useEffect, useRef, useState } from 'react';
import { AppStatus, RunMode } from '../types';
import type { AppSettings } from '../types';
import { errorMessage } from '../services/errorText';
import type { AddLog } from './useLogs';
import type { Notify, Translate } from './types';

export interface ComfyControlOptions {
    settings: AppSettings;
    addLog: AddLog;
    notify: Notify;
    t: Translate;
}

/**
 * ComfyUI process lifecycle: the backend reports the real process state, so the
 * UI never has to guess it from log text. Owns start/stop, the demo-mode
 * fallbacks and the global start/stop hotkey subscription.
 */
export function useComfyControl({ settings, addLog, notify, t }: ComfyControlOptions) {
    const [status, setStatus] = useState<AppStatus>(AppStatus.STOPPED);
    const [mode, setMode] = useState<RunMode>(RunMode.GPU);
    const [crashed, setCrashed] = useState(false);
    // Distinguishes the initial "not running" state from a session that has
    // already been started and is now stopped/crashed.
    const [hasStopped, setHasStopped] = useState(false);

    // The backend tells us exactly when the server is up or down.
    useEffect(() => {
        if (!window.electronAPI?.onComfyStatus) return;
        return window.electronAPI.onComfyStatus((event) => {
            if (event.phase === 'starting') setStatus(AppStatus.STARTING);
            if (event.phase === 'running') {
                setStatus(AppStatus.RUNNING);
                setCrashed(false);
                notify(null);
            }
            if (event.phase === 'stopping') {
                setHasStopped(true);
                setStatus(AppStatus.STOPPING);
            }
            if (event.phase === 'stopped') {
                setHasStopped(true);
                setStatus(AppStatus.STOPPED);
                setCrashed(false);
            }
            if (event.phase === 'crashed') {
                setHasStopped(true);
                setStatus(AppStatus.STOPPED);
                setCrashed(true);
            }
        });
        // Lifecycle stream is registered once; the toast setter is stable.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleStart = async () => {
        // Also ignore while STOPPING: the child process is still alive, so a
        // start request there would race the shutdown and spawn a second server.
        if (status === AppStatus.RUNNING || status === AppStatus.STARTING || status === AppStatus.STOPPING)
            return;

        setCrashed(false);
        notify(null);
        setStatus(AppStatus.STARTING);
        try {
            if (window.electronAPI) {
                await window.electronAPI.startComfy(settings, mode);
            } else {
                addLog(t('app.demoStart'), 'system');
                setTimeout(() => {
                    addLog(t('app.demoStarted'), 'info');
                    setStatus(AppStatus.RUNNING);
                }, 1000);
            }
        } catch (e) {
            const message = errorMessage(e);
            setStatus(AppStatus.STOPPED);
            addLog(t('app.startFailed', { message }), 'error');
            notify({ text: message, tone: 'error' });
        }
    };

    const handleStop = async (): Promise<boolean> => {
        setHasStopped(true);
        setStatus(AppStatus.STOPPING);
        if (!window.electronAPI) {
            setTimeout(() => setStatus(AppStatus.STOPPED), 1000);
            return true;
        }
        try {
            await window.electronAPI.stopComfy();
            // The comfy-status('stopped') push also lands here; only advance when
            // still in STOPPING so we never stomp a newer status event.
            setStatus((prev) => (prev === AppStatus.STOPPING ? AppStatus.STOPPED : prev));
            return true;
        } catch (e) {
            // The backend keeps the live child handle and emits the real current
            // phase (running / stopped) on failure. Forcing STOPPED here would
            // falsely show a still-running ComfyUI as stopped.
            const message = errorMessage(e);
            addLog(t('app.operationFailed', { message }), 'error');
            notify({ text: message, tone: 'error' });
            return false;
        }
    };

    // Global start/stop hotkey (registered in main): the subscription lives once,
    // so it reads the latest handlers/status through refs instead of re-binding.
    const hotkeyRef = useRef({ handleStart, handleStop, status });
    hotkeyRef.current = { handleStart, handleStop, status };
    useEffect(() => {
        if (!window.electronAPI?.onHotkeyStartStop) return;
        return window.electronAPI.onHotkeyStartStop(() => {
            const cur = hotkeyRef.current;
            if (cur.status === AppStatus.RUNNING || cur.status === AppStatus.STARTING) void cur.handleStop();
            else void cur.handleStart();
        });
    }, []);

    const handleOpenCmd = async () => {
        if (window.electronAPI) {
            addLog(t('app.openTerminal'), 'system');
            try {
                await window.electronAPI.openTerminal(settings);
            } catch (e) {
                const message = errorMessage(e);
                addLog(t('app.operationFailed', { message }), 'error');
                notify({ text: message, tone: 'error' });
            }
        } else {
            alert(t('app.terminalDesktopOnly'));
        }
    };

    return { status, mode, setMode, crashed, setCrashed, hasStopped, handleStart, handleStop, handleOpenCmd };
}
