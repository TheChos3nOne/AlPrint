import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Download, ExternalLink, RefreshCw, X } from "lucide-react";
import { Sidebar } from "./components/Sidebar";
import { api } from "./lib/api";
import { DashboardView } from "./views/DashboardView";
import { DiagnosticsView } from "./views/DiagnosticsView";
import { PrintDocumentsView } from "./views/PrintDocumentsView";
import { PrintPhotosView } from "./views/PrintPhotosView";
import { ScanView } from "./views/ScanView";
import { ShortcutsView } from "./views/ShortcutsView";
import type {
  ActivityEntry,
  PrinterInfo,
  ScanPage,
  ScannerInfo,
  ShortcutConfig,
  TabId,
  UpdateCheckResult,
} from "./types";

function isVirtualPrinter(p: PrinterInfo): boolean {
  const n = p.name.toLowerCase();
  return (
    n.includes("microsoft print to pdf") ||
    n.includes("onenote") ||
    n.includes("anydesk") ||
    n.includes("microsoft xps") ||
    p.port_name === "PORTPROMPT:" ||
    p.port_name === "nul:" ||
    p.port_name === "AD_Port"
  );
}

function printerPriority(p: PrinterInfo): number {
  const offline = Boolean(p.is_offline || p.status === "Offline");
  if (offline) return 3;
  if (isVirtualPrinter(p)) return 2;
  // Prefer dedicated/vendor driver (e.g. HP Smart Tank 580-590 PCL-3) over generic IPP class ghost
  if (p.driver_name === "Microsoft IPP Class Driver" && p.port_name.startsWith("WSD")) return 1;
  return 0;
}

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>("dashboard");
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved =
        localStorage.getItem("alprint-theme") ?? localStorage.getItem("printdesk-theme");
      if (saved === "dark") return true;
      if (saved === "light") return false;
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    } catch {
      return false;
    }
  });

  const [printers, setPrinters] = useState<PrinterInfo[]>([]);
  const [showOfflinePrinters, setShowOfflinePrinters] = useState(false);
  const [scanners, setScanners] = useState<ScannerInfo[]>([]);
  const [selectedPrinterName, setSelectedPrinterName] = useState("");
  const [selectedScannerId, setSelectedScannerId] = useState("");
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [connectingDevice, setConnectingDevice] = useState<string | null>(null);

  const [shortcuts, setShortcuts] = useState<ShortcutConfig[]>([]);
  const [recentActivity, setRecentActivity] = useState<ActivityEntry[]>([]);

  const sessionId = useMemo(() => `session-${Date.now()}`, []);
  const [scanPages, setScanPages] = useState<ScanPage[]>([]);
  const [incomingPrintPages, setIncomingPrintPages] = useState<ScanPage[]>([]);

  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);

  const [appVersion, setAppVersion] = useState("0.1.3");
  const [autoCheckUpdates, setAutoCheckUpdates] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("alprint-auto-check-updates");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);

  const notify = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError });
  }, []);

  const handleCheckUpdates = useCallback(
    async (silent = false) => {
      setCheckingUpdates(true);
      setUpdateError(null);
      try {
        const res = await api.checkForUpdates();
        setUpdateInfo(res);
        if (res.update_available) {
          notify(`AlPrint v${res.latest_version} is available!`);
        } else if (!silent) {
          notify(`You're on the latest version (v${res.current_version}).`);
        }
      } catch (e) {
        const msg = String(e);
        setUpdateError(msg);
        if (!silent) notify(msg, true);
      } finally {
        setCheckingUpdates(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    api
      .getAppVersion()
      .then((v) => setAppVersion(v))
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("alprint-auto-check-updates", String(autoCheckUpdates));
    } catch {
      // Ignore storage failures
    }
  }, [autoCheckUpdates]);

  useEffect(() => {
    if (!autoCheckUpdates) return;
    handleCheckUpdates(true);
    // Run once on startup when enabled
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    try {
      localStorage.setItem("alprint-theme", darkMode ? "dark" : "light");
    } catch {
      // Ignore storage failures
    }
  }, [darkMode]);

  const refreshDevices = useCallback(async () => {
    setLoadingDevices(true);
    setConnectingDevice("Scanning local devices...");
    try {
      const [rawPrinters, sList] = await Promise.all([api.listPrinters(), api.listScanners()]);
      const pList = [...rawPrinters].sort((a, b) => printerPriority(a) - printerPriority(b));
      setPrinters(pList);
      setScanners(sList);

      const onlinePrinters = pList.filter((p) => !p.is_offline && p.status !== "Offline");
      setSelectedPrinterName((prev) => {
        if (prev && onlinePrinters.some((p) => p.name === prev)) return prev;
        const hpOnline = onlinePrinters.find(
          (p) => p.name.toLowerCase().includes("smart tank") && printerPriority(p) === 0
        );
        const physicalOnline = onlinePrinters.find((p) => !isVirtualPrinter(p));
        const defOnline = onlinePrinters.find((p) => p.is_default);
        return (
          (hpOnline ?? physicalOnline ?? defOnline ?? onlinePrinters[0] ?? pList[0])?.name ?? ""
        );
      });

      setSelectedScannerId((prev) => {
        if (prev && sList.some((s) => s.id === prev)) return prev;
        return sList[0]?.id ?? "";
      });
    } catch (e) {
      notify(String(e), true);
    } finally {
      setLoadingDevices(false);
      setConnectingDevice(null);
    }
  }, [notify]);

  // Lazily fetch PrinterSettings capabilities ONLY for the selected online printer
  useEffect(() => {
    if (!selectedPrinterName) return;
    const target = printers.find((p) => p.name === selectedPrinterName);
    if (!target || target.capabilities_loaded || target.is_offline) return;

    let cancelled = false;
    setConnectingDevice(`Connecting to ${selectedPrinterName}...`);
    api
      .getPrinterCapabilities(selectedPrinterName)
      .then((updated) => {
        if (cancelled) return;
        setPrinters((prev) => prev.map((p) => (p.name === updated.name ? updated : p)));
      })
      .catch(() => {
        if (cancelled) return;
        setPrinters((prev) =>
          prev.map((p) =>
            p.name === selectedPrinterName ? { ...p, capabilities_loaded: true } : p
          )
        );
      })
      .finally(() => {
        if (!cancelled) setConnectingDevice(null);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPrinterName, printers]);

  // Lazily probe WIA scanner capabilities only when user visits the Scan tab
  useEffect(() => {
    if (activeTab !== "scan" || !selectedScannerId) return;
    const target = scanners.find((s) => s.id === selectedScannerId);
    if (!target || target.backend !== "wia" || target.capabilities_loaded) return;

    let cancelled = false;
    setConnectingDevice(`Connecting to ${target.name}...`);
    api
      .probeScannerCapabilities(selectedScannerId)
      .then((updated) => {
        if (cancelled) return;
        setScanners((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      })
      .catch(() => {
        if (cancelled) return;
        setScanners((prev) =>
          prev.map((s) =>
            s.id === selectedScannerId ? { ...s, capabilities_loaded: true } : s
          )
        );
      })
      .finally(() => {
        if (!cancelled) setConnectingDevice(null);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, selectedScannerId, scanners]);

  const refreshAppState = useCallback(async () => {
    try {
      const st = await api.getAppState();
      setShortcuts(st.shortcuts);
      setRecentActivity(st.recent_activity);
    } catch (e) {
      notify(String(e), true);
    }
  }, [notify]);

  const handleClearActivity = useCallback(async () => {
    try {
      await api.clearActivity();
      setRecentActivity([]);
      notify("Recent local activity cleared.");
    } catch (e) {
      notify(String(e), true);
    }
  }, [notify]);

  useEffect(() => {
    refreshDevices();
    refreshAppState();
  }, [refreshDevices, refreshAppState]);

  const handleSendToPrint = (pages: ScanPage[]) => {
    setIncomingPrintPages(pages);
    setActiveTab("print-docs");
  };

  const offlinePrinterCount = useMemo(
    () => printers.filter((p) => p.is_offline || p.status === "Offline").length,
    [printers]
  );

  const visiblePrinters = useMemo(
    () =>
      showOfflinePrinters
        ? printers
        : printers.filter((p) => !p.is_offline && p.status !== "Offline"),
    [printers, showOfflinePrinters]
  );

  return (
    <div className="h-screen w-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        printers={printers}
        scanners={scanners}
        selectedPrinterName={selectedPrinterName}
        selectedScannerId={selectedScannerId}
        loadingDevices={loadingDevices}
        connectingDevice={connectingDevice}
        onRefreshDevices={refreshDevices}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        appVersion={appVersion}
        updateAvailable={Boolean(updateInfo?.update_available)}
        autoCheckUpdates={autoCheckUpdates}
        onOpenUpdates={() => setShowUpdateModal(true)}
      />

      <main className="flex-1 min-w-0 h-full overflow-hidden relative">
        {activeTab === "dashboard" && (
          <DashboardView
            printers={visiblePrinters}
            offlinePrinterCount={offlinePrinterCount}
            showOfflinePrinters={showOfflinePrinters}
            onToggleShowOfflinePrinters={() => setShowOfflinePrinters((v) => !v)}
            scanners={scanners}
            selectedPrinterName={selectedPrinterName}
            onSelectPrinter={setSelectedPrinterName}
            selectedScannerId={selectedScannerId}
            onSelectScanner={setSelectedScannerId}
            connectingDevice={connectingDevice}
            recentActivity={recentActivity}
            onClearActivity={handleClearActivity}
            onNavigate={setActiveTab}
            onNotify={notify}
            onImportShortcutTrigger={() => setActiveTab("scan")}
          />
        )}

        {activeTab === "scan" && (
          <ScanView
            sessionId={sessionId}
            scanners={scanners}
            selectedScannerId={selectedScannerId}
            onSelectScanner={setSelectedScannerId}
            onRefreshScanners={refreshDevices}
            pages={scanPages}
            onSetPages={setScanPages}
            onSendToPrint={handleSendToPrint}
            onNotify={notify}
            onActivityUpdated={refreshAppState}
          />
        )}

        {activeTab === "print-docs" && (
          <PrintDocumentsView
            sessionId={sessionId}
            printers={visiblePrinters}
            selectedPrinterName={selectedPrinterName}
            onSelectPrinter={setSelectedPrinterName}
            incomingPages={incomingPrintPages}
            onClearIncoming={() => setIncomingPrintPages([])}
            onNotify={notify}
            onActivityUpdated={refreshAppState}
          />
        )}

        {activeTab === "print-photos" && (
          <PrintPhotosView
            sessionId={sessionId}
            printers={visiblePrinters}
            selectedPrinterName={selectedPrinterName}
            onSelectPrinter={setSelectedPrinterName}
            onNotify={notify}
            onActivityUpdated={refreshAppState}
          />
        )}

        {activeTab === "shortcuts" && (
          <ShortcutsView
            sessionId={sessionId}
            shortcuts={shortcuts}
            onShortcutsChanged={setShortcuts}
            scanners={scanners}
            selectedScannerId={selectedScannerId}
            printers={visiblePrinters}
            selectedPrinterName={selectedPrinterName}
            onNotify={notify}
            onActivityUpdated={refreshAppState}
          />
        )}

        {activeTab === "diagnostics" && (
          <DiagnosticsView
            printers={printers}
            selectedPrinterName={selectedPrinterName}
            onSelectPrinter={setSelectedPrinterName}
            onNotify={notify}
            onRefreshDevices={refreshDevices}
          />
        )}

        {showUpdateModal && (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    AlPrint v{appVersion}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    GNU GPLv3 · by Almoukhtar Amiouni
                  </p>
                </div>
                <button
                  onClick={() => setShowUpdateModal(false)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Automatically check for updates
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Checks GitHub Releases on startup. Turn off to stay 100% offline.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={autoCheckUpdates}
                  onChange={(e) => setAutoCheckUpdates(e.target.checked)}
                  className="h-4 w-4 rounded accent-indigo-600 shrink-0"
                />
              </label>

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 text-xs space-y-2">
                {checkingUpdates ? (
                  <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-medium">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Checking GitHub Releases...
                  </div>
                ) : updateError ? (
                  <div className="text-rose-600 dark:text-rose-400 break-words">
                    {updateError}
                  </div>
                ) : updateInfo?.update_available ? (
                  <div className="space-y-2">
                    <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                      Update available: v{updateInfo.latest_version}
                    </div>
                    {updateInfo.release_notes && (
                      <pre className="whitespace-pre-wrap font-sans text-[11px] text-slate-600 dark:text-slate-300 max-h-36 overflow-y-auto bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2.5">
                        {updateInfo.release_notes}
                      </pre>
                    )}
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => api.openPathOrUrl(updateInfo.download_url)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                      >
                        <Download className="w-3.5 h-3.5" /> Download Installer
                      </button>
                      <button
                        onClick={() => api.openPathOrUrl(updateInfo.release_url)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> GitHub
                      </button>
                    </div>
                  </div>
                ) : updateInfo ? (
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-medium">
                    <CheckCircle2 className="w-4 h-4" />
                    You're up to date (v{updateInfo.current_version}).
                  </div>
                ) : (
                  <div className="text-slate-500 dark:text-slate-400">
                    No update check run yet.
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setShowUpdateModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700"
                >
                  Close
                </button>
                <button
                  onClick={() => handleCheckUpdates(false)}
                  disabled={checkingUpdates}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? "animate-spin" : ""}`} />
                  Check Now
                </button>
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 max-w-md rounded-2xl px-4 py-3 shadow-xl border flex items-center gap-3 text-xs font-medium ${
              toast.isError
                ? "bg-rose-50 dark:bg-rose-950 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
                : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100"
            }`}
          >
            {toast.isError ? (
              <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            )}
            <span className="break-words flex-1">{toast.msg}</span>
            <button onClick={() => setToast(null)} className="opacity-60 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
