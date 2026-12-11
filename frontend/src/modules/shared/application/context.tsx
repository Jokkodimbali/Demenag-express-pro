import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Catalogue, TollPoint, User } from '../domain/model';
import { errorMessage } from './error-message';
import { withCatalogueImages } from './presentation/pdf-settings-images';
import type {
  AccountingDocumentExporter,
  ApplicationApi,
  PlanningWeekExporter,
  QuoteExporter,
  TariffDocumentExporter,
} from './ports';
type AppToast = {
  message: string;
  undo?: () => void;
  type: 'success' | 'error';
  persistent?: boolean;
  toastKey?: string;
};
type AppContextValue = {
  api: ApplicationApi;
  exportQuote: QuoteExporter;
  exportAccounting: AccountingDocumentExporter;
  exportPlanningWeek: PlanningWeekExporter;
  exportTariffDocument: TariffDocumentExporter;
  user: User | null;
  setUser: (value: User | null) => void;
  authLoading: boolean;
  catalogue: Catalogue | null;
  setCatalogue: (value: Catalogue) => void;
  tollPoints: TollPoint[];
  setTollPoints: React.Dispatch<React.SetStateAction<TollPoint[]>>;
  loading: boolean;
  error: string;
  reload: () => void;
  confirmation: ConfirmationRequest | null;
  requestConfirmation: (request: ConfirmationRequest) => Promise<boolean>;
  resolveConfirmation: (confirmed: boolean) => void;
  showSuccessToast: (
    message: string,
    undo?: () => void,
    options?: { persistent?: boolean; toastKey?: string },
  ) => void;
  showErrorToast: (message: string, options?: { persistent?: boolean; toastKey?: string }) => void;
  clearErrorToast: (toastKey: string) => void;
  successToast: AppToast | null;
  closeSuccessToast: () => void;
};
export type ConfirmationRequest = {
  titleId: string;
  eyebrow: string;
  title: string;
  description: string;
  confirmLabel: string;
};
const AppContext = createContext<AppContextValue | null>(null);

function AppSuccessToast({
  message,
  undo,
  type,
  bottomOffset,
  onClose,
}: {
  message: string;
  undo?: () => void;
  type: 'success' | 'error';
  bottomOffset: number;
  onClose: () => void;
}) {
  return (
    <div
      className={`reference-success-toast${type === 'error' ? ' is-error' : ''}`}
      style={{ bottom: `calc(${bottomOffset}px + env(safe-area-inset-bottom))` }}
      role={type === 'error' ? 'alert' : 'status'}
      aria-live={type === 'error' ? 'assertive' : 'polite'}
      aria-atomic="true"
    >
      <span>{message}</span>
      {undo && (
        <button type="button" className="reference-success-toast-undo" onClick={undo}>
          Annuler
        </button>
      )}
      <button
        type="button"
        className="reference-success-toast-close"
        aria-label="Fermer la notification"
        onClick={onClose}
      >
        ×
      </button>
    </div>
  );
}

export function AppProvider({
  api,
  exportQuote,
  exportAccounting,
  exportPlanningWeek,
  exportTariffDocument,
  children,
}: {
  api: ApplicationApi;
  exportQuote: QuoteExporter;
  exportAccounting: AccountingDocumentExporter;
  exportPlanningWeek: PlanningWeekExporter;
  exportTariffDocument: TariffDocumentExporter;
  children: ReactNode;
}) {
  const [user, setUser] = useState<User | null>(null),
    [authLoading, setAuthLoading] = useState(true);
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0);
  const [tollPoints, setTollPoints] = useState<TollPoint[]>([]);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const [successToast, setSuccessToast] = useState<AppToast | null>(null);
  const successToastRef = useRef<AppToast | null>(null);
  const successToastTimer = useRef<number | null>(null);
  const pendingToastRef = useRef<AppToast[]>([]);
  const confirmationResolver = useRef<((confirmed: boolean) => void) | null>(null);
  const requestConfirmation = useCallback((request: ConfirmationRequest) => {
    return new Promise<boolean>((resolve) => {
      confirmationResolver.current?.(false);
      confirmationResolver.current = resolve;
      setConfirmation(request);
    });
  }, []);
  const resolveConfirmation = useCallback((confirmed: boolean) => {
    setConfirmation(null);
    confirmationResolver.current?.(confirmed);
    confirmationResolver.current = null;
  }, []);
  const displayToast = useCallback((toast: AppToast) => {
    if (successToastTimer.current !== null) window.clearTimeout(successToastTimer.current);
    successToastRef.current = toast;
    setSuccessToast(toast);
    if (toast.persistent) {
      successToastTimer.current = null;
      return;
    }
    successToastTimer.current = window.setTimeout(() => {
      if (successToastRef.current === toast) {
        successToastRef.current = null;
        setSuccessToast(null);
      }
      successToastTimer.current = null;
    }, 7000);
  }, []);
  const displayOrQueueToast = useCallback(
    (toast: AppToast) => {
      if (successToastRef.current?.persistent) {
        if (toast.toastKey && successToastRef.current.toastKey === toast.toastKey) return;
        if (toast.toastKey) {
          pendingToastRef.current = pendingToastRef.current.filter(
            (pending) => pending.toastKey !== toast.toastKey,
          );
        }
        pendingToastRef.current.push(toast);
        return;
      }
      displayToast(toast);
    },
    [displayToast],
  );
  const dismissCurrentToast = useCallback(() => {
    if (successToastTimer.current !== null) window.clearTimeout(successToastTimer.current);
    successToastTimer.current = null;
    const pending = pendingToastRef.current.shift();
    if (pending) {
      displayToast(pending);
      return;
    }
    successToastRef.current = null;
    setSuccessToast(null);
  }, [displayToast]);
  const showSuccessToast = useCallback(
    (
      message: string,
      undo?: () => void,
      options: { persistent?: boolean; toastKey?: string } = {},
    ) => {
      displayOrQueueToast({
        message,
        undo,
        type: 'success',
        persistent: options.persistent === true,
        toastKey: options.toastKey,
      });
    },
    [displayOrQueueToast],
  );
  const showErrorToast = useCallback(
    (message: string, options: { persistent?: boolean; toastKey?: string } = {}) => {
      displayOrQueueToast({
        message,
        type: 'error',
        persistent: options.persistent === true,
        toastKey: options.toastKey,
      });
    },
    [displayOrQueueToast],
  );
  useEffect(() => {
    const receiveSuccess = (event: Event) => {
      if (event instanceof CustomEvent && typeof event.detail === 'string')
        showSuccessToast(event.detail);
    };
    window.addEventListener('demenag:header-success', receiveSuccess);
    return () => window.removeEventListener('demenag:header-success', receiveSuccess);
  }, [showSuccessToast]);
  const closeSuccessToast = dismissCurrentToast;
  const clearErrorToast = useCallback(
    (toastKey: string) => {
      pendingToastRef.current = pendingToastRef.current.filter(
        (toast) => toast.type !== 'error' || toast.toastKey !== toastKey,
      );
      const current = successToastRef.current;
      if (current?.type !== 'error' || current.toastKey !== toastKey) return;
      dismissCurrentToast();
    },
    [dismissCurrentToast],
  );
  useEffect(
    () => () => {
      if (successToastTimer.current !== null) window.clearTimeout(successToastTimer.current);
    },
    [],
  );
  useEffect(() => api.onSessionExpired?.(() => setUser(null)), [api]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setAuthLoading(true);
    setError('');
    void api
      .me()
      .then((currentUser) => {
        if (active) setUser(currentUser);
      })
      .catch((cause: unknown) => {
        if (active) {
          const message = errorMessage(cause);
          setError(message);
          showErrorToast(message);
        }
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    void api
      .catalogue()
      .then((c) => {
        if (active) {
          setCatalogue({
            ...c,
            settings: {
              ...c.settings,
              whatsappPhone: c.settings.whatsappPhone || c.settings.businessPhone || '',
            },
          });
        }
      })
      .catch((e: unknown) => {
        if (active) setError(errorMessage(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    void api
      .tollPoints()
      .then((points) => {
        if (active) setTollPoints(points);
      })
      .catch((cause: unknown) => {
        if (active) {
          setTollPoints([]);
          setError(errorMessage(cause));
        }
      });
    return () => {
      active = false;
    };
  }, [api, retry, showErrorToast]);
  return (
    <AppContext.Provider
      value={{
        api,
        exportQuote: (booking, quote, settings) =>
          exportQuote(booking, quote, withCatalogueImages(settings, catalogue?.settings)),
        exportAccounting,
        exportPlanningWeek,
        exportTariffDocument,
        user,
        setUser,
        authLoading,
        catalogue,
        setCatalogue,
        tollPoints,
        setTollPoints,
        loading,
        error,
        reload: () => setRetry((n) => n + 1),
        confirmation,
        requestConfirmation,
        resolveConfirmation,
        showSuccessToast,
        showErrorToast,
        clearErrorToast,
        successToast,
        closeSuccessToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error('AppProvider manquant');
  return value;
}

export function AppSuccessToastHost() {
  const { successToast, closeSuccessToast } = useApp();
  const [bottomOffset, setBottomOffset] = useState(92);

  useEffect(() => {
    if (!successToast) {
      setBottomOffset(92);
      return;
    }

    const saveBar = document.querySelector('.admin-quote-save-bar');
    if (!saveBar) {
      setBottomOffset(92);
      return;
    }

    const updateOffset = () =>
      setBottomOffset(Math.ceil(saveBar.getBoundingClientRect().height) + 16);
    updateOffset();
    const observer = new ResizeObserver(updateOffset);
    observer.observe(saveBar);
    return () => observer.disconnect();
  }, [successToast]);

  if (!successToast) return null;
  return (
    <AppSuccessToast
      message={successToast.message}
      undo={successToast.undo}
      type={successToast.type}
      bottomOffset={bottomOffset}
      onClose={closeSuccessToast}
    />
  );
}
