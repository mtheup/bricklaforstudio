import { useEffect, useState, useRef } from "react";
import { Info, X } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useLanguage } from "../contexts/LanguageContext";

// Global state for dialogs
export let showCustomAlert: (message: string) => void = () => {};
export let showCustomConfirm: (message: string) => Promise<boolean> = () =>
  Promise.resolve(false);
export let showCustomPrompt: (message: string, defaultValue?: string) => Promise<string | null> = () =>
  Promise.resolve(null);

interface AlertState {
  id: string;
  message: string;
}

interface ConfirmState {
  message: string;
  resolve: (value: boolean) => void;
}

interface PromptState {
  message: string;
  defaultValue?: string;
  resolve: (value: string | null) => void;
}

export function CustomDialogs() {
  const [alerts, setAlerts] = useState<AlertState[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [promptState, setPromptState] = useState<PromptState | null>(null);
  const [promptValue, setPromptValue] = useState<string>("");
  const inputRef = useRef<HTMLInputElement>(null);
  const { language } = useLanguage();
  const isPt = language === "pt";

  useEffect(() => {
    showCustomAlert = (message: string) => {
      const id = Math.random().toString(36).substr(2, 9);
      setAlerts((prev) => [...prev, { id, message }]);
      setTimeout(() => {
        setAlerts((prev) => prev.filter((a) => a.id !== id));
      }, 4000);
    };

    showCustomConfirm = (message: string) => {
      return new Promise<boolean>((resolve) => {
        setConfirmState({ message, resolve });
      });
    };

    showCustomPrompt = (message: string, defaultValue = "") => {
      return new Promise<string | null>((resolve) => {
        setPromptValue(defaultValue || "");
        setPromptState({ message, defaultValue: defaultValue || "", resolve });
      });
    };

    // Override global window functions
    window.alert = showCustomAlert;
    window.prompt = showCustomPrompt as any;
    (window as any).customConfirm = showCustomConfirm;
    (window as any).customPrompt = showCustomPrompt;
  }, []);

  // Auto-focus input when prompt opens
  useEffect(() => {
    if (promptState) {
      setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select();
        }
      }, 50);
    }
  }, [promptState]);

  // Global escape key listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (promptState) {
          handlePromptCancel();
        } else if (confirmState) {
          handleConfirm(false);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [promptState, confirmState]);

  const handleConfirm = (value: boolean) => {
    if (confirmState) {
      confirmState.resolve(value);
      setConfirmState(null);
    }
  };

  const handlePromptSubmit = () => {
    if (promptState) {
      promptState.resolve(promptValue);
      setPromptState(null);
    }
  };

  const handlePromptCancel = () => {
    if (promptState) {
      promptState.resolve(null);
      setPromptState(null);
    }
  };

  return (
    <>
      {/* Toasts / Alerts */}
      <div className="fixed bottom-4 right-4 z-[9999] flex flex-col gap-2 pointer-events-none">
        <AnimatePresence>
          {alerts.map((alert) => (
            <motion.div
              key={alert.id}
              initial={{ opacity: 0, y: 50, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 20, scale: 0.9 }}
              className="bg-gray-800 text-white px-4 py-3 rounded shadow-lg border border-gray-700 flex items-center gap-3 pointer-events-auto max-w-sm"
            >
              <Info className="w-5 h-5 text-blue-400 shrink-0" />
              <p className="text-sm">{alert.message}</p>
              <button
                onClick={() =>
                  setAlerts((prev) => prev.filter((a) => a.id !== alert.id))
                }
                className="ml-auto text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Confirm Modal */}
      <AnimatePresence>
        {confirmState && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) handleConfirm(false);
            }}
            className="win7 fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="window active is-bright glass relative !opacity-100 !visible"
              aria-labelledby="confirm-dialog-title"
              style={{ maxWidth: '380px', width: '100%', minWidth: '280px', zIndex: 10001 }}
            >
              <div className="title-bar">
                <div className="title-bar-text" id="confirm-dialog-title">
                  {isPt ? "Confirmação" : "Confirm"}
                </div>
                <div className="title-bar-controls">
                  <button aria-label="Close" onClick={() => handleConfirm(false)}></button>
                </div>
              </div>
              <div className="window-body has-space">
                <p style={{ margin: '8px 0', fontSize: '12px', lineHeight: '1.4' }}>{confirmState.message}</p>
              </div>
              <footer style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px', padding: '8px' }}>
                <button className="default" onClick={() => handleConfirm(true)}>OK</button>
                <button onClick={() => handleConfirm(false)}>{isPt ? "Cancelar" : "Cancel"}</button>
              </footer>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Prompt Modal */}
      <AnimatePresence>
        {promptState && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) handlePromptCancel();
            }}
            className="win7 fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="window active is-bright glass relative !opacity-100 !visible"
              aria-labelledby="prompt-dialog-title"
              style={{ maxWidth: '420px', width: '100%', minWidth: '300px', zIndex: 10001 }}
            >
              <div className="title-bar">
                <div className="title-bar-text" id="prompt-dialog-title">
                  {isPt ? "Entrada" : "Prompt"}
                </div>
                <div className="title-bar-controls">
                  <button aria-label="Close" onClick={handlePromptCancel}></button>
                </div>
              </div>
              <div className="window-body has-space">
                <label htmlFor="promptInput" style={{ display: 'block', marginBottom: '8px', fontSize: '12px', fontWeight: 'bold' }}>
                  {promptState.message}
                </label>
                <input
                  ref={inputRef}
                  id="promptInput"
                  type="text"
                  value={promptValue}
                  onChange={(e) => setPromptValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handlePromptSubmit();
                    if (e.key === "Escape") handlePromptCancel();
                  }}
                  style={{ width: '100%', boxSizing: 'border-box' }}
                  autoFocus
                />
              </div>
              <footer style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px', padding: '8px' }}>
                <button className="default" onClick={handlePromptSubmit}>
                  {isPt ? "Enviar" : "OK"}
                </button>
                <button onClick={handlePromptCancel}>
                  {isPt ? "Cancelar" : "Cancel"}
                </button>
              </footer>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
