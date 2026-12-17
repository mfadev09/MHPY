import React, {useCallback, useEffect, useState} from 'react';
import type {User} from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  LogOut,
  Presentation,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearWorkspaceAccessToken,
  initWorkspaceAuth,
  signInWithWorkspaceGoogle,
  signOutWorkspace,
} from '../utils/workspaceAuth';
import {
  type CreatedPresentationResult,
  type DriveSlideFile,
  type HybridDeckContext,
  WorkspaceUnauthorizedError,
  createHybridGoogleSlidesDeck,
  exportSheltersToGoogleSheet,
  listDrivePresentations,
  trashDriveFile,
} from '../utils/googleSlidesDeckBuilder';

interface GoogleSlidesModalProps {
  open: boolean;
  onClose: () => void;
  context: Omit<HybridDeckContext, 'title' | 'includeLiveTelemetry'>;
}

export const GoogleSlidesModal: React.FC<GoogleSlidesModalProps> = ({
  open,
  onClose,
  context,
}) => {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [deckTitle, setDeckTitle] = useState(
    `Monitor Hídrico Paraguay — ${context.activeDistrictName} (Presentación Híbrida)`
  );
  const [includeLiveTelemetry, setIncludeLiveTelemetry] = useState(true);

  const [creatingSlides, setCreatingSlides] = useState(false);
  const [createdDeck, setCreatedDeck] =
    useState<CreatedPresentationResult | null>(null);
  const [slidesError, setSlidesError] = useState<string | null>(null);

  const [driveFiles, setDriveFiles] = useState<DriveSlideFile[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);

  const [exportingSheet, setExportingSheet] = useState(false);
  const [createdSheet, setCreatedSheet] = useState<{
    spreadsheetId: string;
    url: string;
    title: string;
  } | null>(null);

  const [confirmTrashFile, setConfirmTrashFile] =
    useState<DriveSlideFile | null>(null);
  const [trashingFileId, setTrashingFileId] = useState<string | null>(null);

  useEffect(() => {
    setDeckTitle(
      `Monitor Hídrico Paraguay — ${context.activeDistrictName} (Presentación Híbrida)`
    );
  }, [context.activeDistrictName]);

  useEffect(() => {
    const unsubscribe = initWorkspaceAuth(
      (signedInUser, token) => {
        setUser(signedInUser);
        setAccessToken(token);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setAccessToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  const handleUnauthorized = useCallback(() => {
    clearWorkspaceAccessToken();
    setAccessToken(null);
    setNeedsAuth(true);
    setAuthNotice(
      'Tu sesión de Google Workspace expiró. Inicia sesión nuevamente para continuar.'
    );
  }, []);

  const loadDriveFiles = useCallback(
    async (token: string) => {
      setDriveLoading(true);
      setDriveError(null);
      try {
        const files = await listDrivePresentations(token);
        setDriveFiles(files);
      } catch (err) {
        if (err instanceof WorkspaceUnauthorizedError) {
          handleUnauthorized();
          return;
        }
        setDriveError(
          err instanceof Error
            ? err.message
            : 'No se pudieron listar las presentaciones de Drive.'
        );
      } finally {
        setDriveLoading(false);
      }
    },
    [handleUnauthorized]
  );

  useEffect(() => {
    if (open && !needsAuth && accessToken) {
      void loadDriveFiles(accessToken);
    }
  }, [open, needsAuth, accessToken, loadDriveFiles]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmTrashFile) {
          setConfirmTrashFile(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, confirmTrashFile, onClose]);

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    setSlidesError(null);
    try {
      const result = await signInWithWorkspaceGoogle();
      setUser(result.user);
      setAccessToken(result.accessToken);
      setNeedsAuth(false);
      await loadDriveFiles(result.accessToken);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo completar el inicio de sesión con Google.';
      setAuthNotice(
        msg.includes('popup')
          ? 'El navegador bloqueó o cerró la ventana de inicio de sesión. Habilita las ventanas emergentes e intenta nuevamente.'
          : msg
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutWorkspace();
    setUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
    setDriveFiles([]);
    setCreatedDeck(null);
    setCreatedSheet(null);
  };

  const handleCreateDeck = async () => {
    if (!accessToken) {
      handleUnauthorized();
      return;
    }
    setCreatingSlides(true);
    setSlidesError(null);
    setCreatedDeck(null);
    try {
      const result = await createHybridGoogleSlidesDeck(accessToken, {
        ...context,
        title: deckTitle,
        includeLiveTelemetry,
      });
      setCreatedDeck(result);
      void loadDriveFiles(accessToken);
    } catch (err) {
      if (err instanceof WorkspaceUnauthorizedError) {
        handleUnauthorized();
        return;
      }
      setSlidesError(
        err instanceof Error
          ? err.message
          : 'No se pudo generar la presentación en Google Slides.'
      );
    } finally {
      setCreatingSlides(false);
    }
  };

  const handleExportSheltersSheet = async () => {
    if (!accessToken) {
      handleUnauthorized();
      return;
    }
    if (context.shelters.length === 0) return;
    setExportingSheet(true);
    setSlidesError(null);
    setCreatedSheet(null);
    try {
      const res = await exportSheltersToGoogleSheet(
        accessToken,
        context.activeDistrictName,
        context.config.riverBaselineM,
        context.shelters
      );
      setCreatedSheet(res);
    } catch (err) {
      if (err instanceof WorkspaceUnauthorizedError) {
        handleUnauthorized();
        return;
      }
      setSlidesError(
        err instanceof Error
          ? err.message
          : 'No se pudo crear la hoja de cálculo en Google Sheets.'
      );
    } finally {
      setExportingSheet(false);
    }
  };

  const handleConfirmedTrash = async () => {
    if (!confirmTrashFile || !accessToken) return;
    setTrashingFileId(confirmTrashFile.id);
    setDriveError(null);
    try {
      await trashDriveFile(accessToken, confirmTrashFile.id);
      setDriveFiles((prev) => prev.filter((f) => f.id !== confirmTrashFile.id));
      if (createdDeck?.presentationId === confirmTrashFile.id) {
        setCreatedDeck(null);
      }
      setConfirmTrashFile(null);
    } catch (err) {
      if (err instanceof WorkspaceUnauthorizedError) {
        setConfirmTrashFile(null);
        handleUnauthorized();
        return;
      }
      setDriveError(
        err instanceof Error
          ? err.message
          : 'No se pudo mover la presentación a la papelera.'
      );
    } finally {
      setTrashingFileId(null);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="google-slides-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center justify-center shrink-0">
              <Presentation className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="google-slides-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate"
              >
                Exportar Presentación Híbrida a Google Slides
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                10 diapositivas (Ejecutiva + Técnica) con Google Slides, Drive y Sheets
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {isCheckingAuth ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-sky-600" aria-hidden="true" />
              <span>Verificando conexión con Google Workspace...</span>
            </div>
          ) : needsAuth ? (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-5 space-y-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Conecta tu cuenta de Google para crear la presentación
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Al iniciar sesión con Google podrás generar automáticamente las 10
                  diapositivas híbridas en <strong>Google Slides</strong> (con datos en
                  vivo del distrito), consultar tus presentaciones en{' '}
                  <strong>Google Drive</strong> y exportar la tabla de refugios a{' '}
                  <strong>Google Sheets</strong>.
                </p>
              </div>

              {authNotice && (
                <div className="rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{authNotice}</span>
                </div>
              )}

              <div className="pt-1 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={isSigningIn}
                  className="gsi-material-button inline-flex items-center justify-center h-10 px-4 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium shadow-xs transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="gsi-material-button-state" />
                  <div className="gsi-material-button-content-wrapper flex items-center gap-2.5">
                    <div className="gsi-material-button-icon w-4 h-4 shrink-0">
                      <svg
                        version="1.1"
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 48 48"
                        style={{display: 'block'}}
                      >
                        <path
                          fill="#EA4335"
                          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                        />
                        <path
                          fill="#4285F4"
                          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                        />
                        <path
                          fill="#34A853"
                          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                        />
                        <path fill="none" d="M0 0h48v48H0z" />
                      </svg>
                    </div>
                    <span className="gsi-material-button-contents">
                      {isSigningIn ? 'Conectando...' : 'Sign in with Google'}
                    </span>
                  </div>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Connected User Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 px-3.5 py-2.5 text-xs">
                <div className="min-w-0">
                  <span className="text-slate-500 dark:text-slate-400">
                    Conectado como{' '}
                  </span>
                  <strong className="text-slate-900 dark:text-slate-100">
                    {user?.displayName ?? user?.email ?? 'Usuario Google'}
                  </strong>
                  {user?.email && user.displayName && (
                    <span className="text-slate-500 dark:text-slate-400 ml-1">
                      ({user.email})
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  Cerrar sesión
                </button>
              </div>

              {/* Deck Configuration */}
              <div className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-900">
                <div>
                  <label
                    htmlFor="slides-deck-title"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
                  >
                    Título de la presentación en Google Slides
                  </label>
                  <input
                    id="slides-deck-title"
                    type="text"
                    value={deckTitle}
                    onChange={(e) => setDeckTitle(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeLiveTelemetry}
                    onChange={(e) => setIncludeLiveTelemetry(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 accent-sky-600"
                  />
                  <span>
                    Incluir datos en vivo de{' '}
                    <strong>{context.activeDistrictName}</strong> (nivel DMH,
                    superficie inundada, cobertura satelital, censo INE y refugios).
                  </span>
                </label>

                <div className="rounded-md bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 p-3 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Estructura de 10 diapositivas (Híbrida: Ejecutiva + Técnica + Notas de orador):
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5">
                    <span>1. Portada ejecutiva y contexto</span>
                    <span>6. Fusión Sentinel-1 SAR + Sentinel-2</span>
                    <span>2. Propuesta de valor y arquitectura</span>
                    <span>7. Pipeline de crecida nueva (4 filtros)</span>
                    <span>3. Fuentes oficiales verificadas</span>
                    <span>8. Lluvias DMH y cruces urbanos</span>
                    <span>4. Alcance distrital e invariancia al zoom</span>
                    <span>9. Viviendas, censo INE y refugios</span>
                    <span>5. Cero CEMIT/UNA y BFS 8-conectado</span>
                    <span>10. Entregables, GEE y límites técnicos</span>
                  </div>
                </div>

                {slidesError && (
                  <div className="rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-800 dark:text-red-300">
                    {slidesError}
                  </div>
                )}

                {createdDeck && (
                  <div className="rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-2 text-xs text-emerald-900 dark:text-emerald-200">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <div className="font-semibold">
                          Presentación creada ({createdDeck.slideCount} diapositivas)
                        </div>
                        <div className="text-[11px] opacity-85">
                          {createdDeck.title}
                        </div>
                      </div>
                    </div>
                    <a
                      href={createdDeck.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      Abrir en Google Slides
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  </div>
                )}

                {createdSheet && (
                  <div className="rounded-md border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-2 text-xs text-sky-900 dark:text-sky-200">
                      <FileSpreadsheet className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <div className="font-semibold">
                          Hoja de refugios exportada a Google Sheets
                        </div>
                        <div className="text-[11px] opacity-85">
                          {createdSheet.title}
                        </div>
                      </div>
                    </div>
                    <a
                      href={createdSheet.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      Abrir en Google Sheets
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleCreateDeck}
                    disabled={creatingSlides}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {creatingSlides ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        Generando 10 diapositivas...
                      </>
                    ) : (
                      <>
                        <Presentation className="w-3.5 h-3.5" aria-hidden="true" />
                        Crear en Google Slides
                      </>
                    )}
                  </button>

                  {context.shelters.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportSheltersSheet}
                      disabled={exportingSheet}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {exportingSheet ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          Exportando...
                        </>
                      ) : (
                        <>
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          Exportar Refugios ({context.shelters.length}) a Sheets
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Recent Presentations in Google Drive */}
              <div className="space-y-2.5 rounded-lg border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <FolderOpen className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                    <span>Tus presentaciones recientes en Google Drive</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => accessToken && void loadDriveFiles(accessToken)}
                    disabled={driveLoading}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${driveLoading ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    Actualizar
                  </button>
                </div>

                {driveError && (
                  <div className="text-xs text-red-600 dark:text-red-400">
                    {driveError}
                  </div>
                )}

                {driveLoading ? (
                  <div className="py-4 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Cargando archivos de Google Drive...</span>
                  </div>
                ) : driveFiles.length === 0 ? (
                  <div className="py-3 text-xs text-slate-500 dark:text-slate-400">
                    No se encontraron presentaciones en tu Google Drive.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                    {driveFiles.map((file) => (
                      <div
                        key={file.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 dark:text-slate-100 truncate">
                            {file.name}
                          </div>
                          {file.modifiedTime && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Modificado:{' '}
                              {new Date(file.modifiedTime).toLocaleDateString('es-PY')}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={
                              file.webViewLink ??
                              `https://docs.google.com/presentation/d/${file.id}/edit`
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Abrir
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                          <button
                            type="button"
                            onClick={() => setConfirmTrashFile(file)}
                            aria-label={`Mover ${file.name} a la papelera`}
                            title="Mover a la papelera de Drive"
                            className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Explicit Confirmation Dialog for Destructive Drive Operations */}
      {confirmTrashFile && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-950/70"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-trash-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h3
                  id="confirm-trash-title"
                  className="text-sm font-bold text-slate-900 dark:text-slate-100"
                >
                  ¿Mover presentación a la papelera de Google Drive?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Se enviará a la papelera el archivo{' '}
                  <strong>"{confirmTrashFile.name}"</strong> en tu Google Drive.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmTrashFile(null)}
                disabled={trashingFileId !== null}
                className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmedTrash}
                disabled={trashingFileId !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {trashingFileId ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    Moviendo...
                  </>
                ) : (
                  'Confirmar y mover a papelera'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
