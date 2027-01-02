import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

/** Long enough to read, short enough not to pile up. */
const DEFAULT_DURATION = 5000;

/**
 * One toast.
 *
 * **The timer pauses on hover and on focus.** This is WCAG 2.2.1, not polish: a
 * message that disappears while it is being read is inaccessible to anyone who
 * reads slowly, uses a magnifier, or is listening rather than looking. The
 * remaining time is carried across the pause, so resuming gives the user what
 * they had left rather than a fresh five seconds — which would let a toast be
 * held open indefinitely by resting the pointer on it.
 *
 * **Dismissal is a real button.** A toast that can only expire cannot be closed
 * by a keyboard user, and one that blocks part of the screen should be closable
 * by everyone.
 *
 * **The tone sets the live-region role.** Success and information are
 * `role="status"` (polite — the reader finishes the current sentence first);
 * errors are `role="alert"` (assertive — a failure should not wait its turn).
 */
function ToastItem({ toast, onDismiss }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(toast.duration);

  useEffect(() => {
    if (paused || toast.duration <= 0) return undefined;
    const started = Date.now();
    const timer = window.setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      // Bank what was left, so a pause does not restart the clock.
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [paused, toast.duration, toast.id, onDismiss]);

  const Icon = toast.tone === 'error' ? AlertCircle
    : toast.tone === 'success' ? CheckCircle2
      : Info;

  return (
    <div
      className={`toast toast-${toast.tone}`}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <Icon size={16} aria-hidden="true" className="toast-icon" />
      <span className="toast-message">{toast.message}</span>
      <button
        type="button"
        className="toast-dismiss"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Accessible, transient feedback.
 *
 * This fills a real gap. The product already shows validation errors inline,
 * deliberately and correctly — a refusal belongs next to the field that caused
 * it, and two components in the codebase say so explicitly. What had no home was
 * the outcome of something that finished elsewhere: a dataset uploaded, a
 * deletion confirmed, an export started. Those are not attached to any control,
 * so they had nowhere to be reported.
 *
 * Toasts are for that second case only. They must never replace an inline
 * validation message, because a toast expires and a form error has to still be
 * there when the user looks back at the field.
 */
export function ToastProvider({ children, max = 4 }) {
  const [toasts, setToasts] = useState([]);
  const counter = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback((message, options = {}) => {
    if (!message) return null;
    counter.current += 1;
    const id = counter.current;
    const toast = {
      id,
      message,
      tone: options.tone || 'info',
      duration: options.duration === undefined ? DEFAULT_DURATION : options.duration,
    };
    // Oldest first out. Without a cap, a burst of events would stack toasts
    // until they covered the page they are reporting on.
    setToasts((current) => [...current, toast].slice(-max));
    return id;
  }, [max]);

  const api = useMemo(() => ({
    push,
    dismiss,
    success: (message, options) => push(message, { ...options, tone: 'success' }),
    error: (message, options) => push(message, { ...options, tone: 'error' }),
    info: (message, options) => push(message, { ...options, tone: 'info' }),
  }), [push, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/*
        One fixed viewport containing two live regions, so a polite queue and an
        assertive one cannot interfere but still stack in the same place. Two
        separately positioned containers would sit on top of each other.
        `aria-atomic="false"` means inserting a toast announces that toast, not
        the whole stack.

        The viewport itself takes no pointer events; only the toasts do. Without
        that, an empty fixed region would silently swallow clicks on whatever
        sits beneath it.
      */}
      <div className="toast-viewport">
        <div className="toast-region" aria-live="polite" aria-atomic="false">
          {toasts.filter((t) => t.tone !== 'error').map((toast) => (
            <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
        <div className="toast-region" aria-live="assertive" aria-atomic="false">
          {toasts.filter((t) => t.tone === 'error').map((toast) => (
            <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

/**
 * The toast API.
 *
 * Throws outside a provider rather than returning a no-op. A silent fallback
 * would mean a forgotten wrapper shows no feedback and no error, which is the
 * worst of both: the user is not told anything and neither is the developer.
 */
export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used inside a <ToastProvider>');
  }
  return context;
}

/** Stable id helper for callers that need to reference a specific toast. */
export function useToastId() {
  return useId();
}
