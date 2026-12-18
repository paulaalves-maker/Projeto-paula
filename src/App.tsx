import { useEffect, useMemo, useRef, useState } from 'react';
import { User, onAuthStateChanged, signOut } from 'firebase/auth';
import {
  ArrowUpRight,
  CheckCircle2,
  FileSpreadsheet,
  MapPin,
  Menu,
  PackageMinus,
  Plus,
  X,
} from 'lucide-react';
import { DemandForecastView } from './components/DemandForecastView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExitPhotosModal } from './components/ExitPhotosModal';
import { ExitsHistoryView } from './components/ExitsHistoryView';
import { ImportHistoryView } from './components/ImportHistoryView';
import { InventoryPresetFilter, InventoryTable } from './components/InventoryTable';
import { ItemDetailDrawer } from './components/ItemDetailDrawer';
import { KanbanBoardView } from './components/KanbanBoardView';
import { LoginScreen } from './components/LoginScreen';
import { ManualEntryForm } from './components/ManualEntryForm';
import { RegisterExitModal } from './components/RegisterExitModal';
import { Sidebar, WorkspaceTab } from './components/Sidebar';
import { SpreadsheetImporter } from './components/SpreadsheetImporter';
import { auth } from './firebase';
import {
  bulkDeleteExpiredItems,
  bulkDeleteItemExits,
  bulkUpdateKanbanStage,
  bulkUpdateStatus,
  confirmExitCollection,
  createManualExpiredItem,
  createManualExpiredItemsBatch,
  deleteAllSpreadsheetImports,
  deleteExpiredItem,
  deleteImportBatch,
  deleteItemExit,
  importSpreadsheetItemsBatch,
  registerItemExit,
  reopenExitCollection,
  reverseItemExit,
  subscribeExpiredItems,
  subscribeImportBatches,
  subscribeItemExits,
  updateExpiredItem,
  updateItemKanbanStage,
  updateItemStatus,
} from './services/inventoryService';
import {
  EtapaKanban,
  ExpiredItem,
  ExpiredItemInput,
  ImportBatch,
  ItemExit,
  ItemExitInput,
  ItemPhotoInput,
  StatusTratativa,
  TIPO_PLANILHA_LABELS,
  TIPO_PLANILHA_ORDER,
  TipoPlanilha,
  formatNumberPtBr,
  isUserAdmin,
  normalizeStatusRecolhimento,
  normalizeTipoPlanilha,
} from './types/inventory';

function WarehouseWorkspace() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [activePlanilha, setActivePlanilha] = useState<TipoPlanilha>('vencidos');
  const [exitsScope, setExitsScope] = useState<'atual' | 'todas'>('atual');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('lista');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [previewTeamMode, setPreviewTeamMode] = useState(false);

  const [items, setItems] = useState<ExpiredItem[]>([]);
  const [exits, setExits] = useState<ItemExit[]>([]);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [loadingExits, setLoadingExits] = useState(true);
  const [firestoreError, setFirestoreError] = useState<Error | null>(null);

  const [locationFilter, setLocationFilter] = useState('');
  const [showLocationsBar, setShowLocationsBar] = useState(false);
  const [presetFilter, setPresetFilter] = useState<InventoryPresetFilter | null>(null);
  const [inspectingItemId, setInspectingItemId] = useState<string | null>(null);
  const [inspectingExitId, setInspectingExitId] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<ExpiredItem | null>(null);
  const [exitModalOpen, setExitModalOpen] = useState(false);
  const [exitTargetItem, setExitTargetItem] = useState<ExpiredItem | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  function showToast(msg: string) {
    setToastMessage(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2800);
  }

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setItems([]);
        setExits([]);
        setBatches([]);
        setLoadingData(false);
        setLoadingExits(false);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) return;
    setLoadingData(true);
    setLoadingExits(true);
    setFirestoreError(null);

    let unsubItems: (() => void) | undefined;
    let unsubExits: (() => void) | undefined;
    let unsubBatches: (() => void) | undefined;

    try {
      unsubItems = subscribeExpiredItems(
        user.uid,
        user.email,
        user.emailVerified,
        (nextItems) => {
          setItems(nextItems);
          setLoadingData(false);
        },
        (err) => {
          setLoadingData(false);
          setFirestoreError(err instanceof Error ? err : new Error(String(err)));
        },
      );

      unsubExits = subscribeItemExits(
        user.uid,
        user.email,
        user.emailVerified,
        (nextExits) => {
          setExits(nextExits);
          setLoadingExits(false);
        },
        (err) => {
          setLoadingExits(false);
          setFirestoreError(err instanceof Error ? err : new Error(String(err)));
        },
      );

      unsubBatches = subscribeImportBatches(
        user.uid,
        user.email,
        user.emailVerified,
        (nextBatches) => {
          setBatches(nextBatches);
        },
      );
    } catch (err) {
      setLoadingData(false);
      setLoadingExits(false);
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    }

    return () => {
      if (unsubItems) unsubItems();
      if (unsubExits) unsubExits();
      if (unsubBatches) unsubBatches();
    };
  }, [user]);

  if (firestoreError) {
    throw firestoreError;
  }

  const activeItems = useMemo(
    () => items.filter((item) => normalizeTipoPlanilha(item.tipoPlanilha) === activePlanilha),
    [items, activePlanilha],
  );

  const activeExits = useMemo(
    () => exits.filter((ex) => normalizeTipoPlanilha(ex.tipoPlanilha) === activePlanilha),
    [exits, activePlanilha],
  );

  const activeBatches = useMemo(
    () => batches.filter((b) => normalizeTipoPlanilha(b.tipoPlanilha) === activePlanilha),
    [batches, activePlanilha],
  );

  const batchesByPlanilha = useMemo(() => {
    const counts = {} as Record<TipoPlanilha, number>;
    for (const key of TIPO_PLANILHA_ORDER) {
      counts[key] = 0;
    }
    for (const b of batches) {
      const key = normalizeTipoPlanilha(b.tipoPlanilha);
      counts[key] += 1;
    }
    return counts;
  }, [batches]);

  const scopedExits = useMemo(
    () => (exitsScope === 'todas' ? exits : activeExits),
    [exitsScope, exits, activeExits],
  );

  const allPendingExits = useMemo(
    () =>
      exits.filter(
        (ex) => normalizeStatusRecolhimento(ex.statusRecolhimento) === 'aguardando_recolhimento',
      ),
    [exits],
  );

  const planilhaSummary = useMemo(() => {
    const map = new Map<
      TipoPlanilha,
      { itemCount: number; saldoTotal: number; pendingExitsCount: number }
    >();
    for (const key of TIPO_PLANILHA_ORDER) {
      map.set(key, { itemCount: 0, saldoTotal: 0, pendingExitsCount: 0 });
    }
    for (const item of items) {
      const key = normalizeTipoPlanilha(item.tipoPlanilha);
      const entry = map.get(key)!;
      entry.itemCount += 1;
      entry.saldoTotal += item.saldoAtual;
    }
    for (const ex of exits) {
      if (normalizeStatusRecolhimento(ex.statusRecolhimento) === 'aguardando_recolhimento') {
        const key = normalizeTipoPlanilha(ex.tipoPlanilha);
        const entry = map.get(key)!;
        entry.pendingExitsCount += 1;
      }
    }
    return TIPO_PLANILHA_ORDER.map((key) => ({
      key,
      label: TIPO_PLANILHA_LABELS[key],
      ...map.get(key)!,
    }));
  }, [items, exits]);

  const metrics = useMemo(() => {
    let saldoTotal = 0;
    let ocorrencias = 0;
    let hasAvailableForExit = false;
    const locationsMap = new Map<string, { count: number; saldo: number }>();
    const suppliersSet = new Set<string>();

    for (const item of activeItems) {
      saldoTotal += item.saldoAtual;
      if (item.saldoAtual > 0) hasAvailableForExit = true;
      if (
        item.statusTratativa === 'falta' ||
        item.statusTratativa === 'sobra' ||
        item.statusTratativa === 'avaria'
      ) {
        ocorrencias += 1;
      }

      if (item.fornecedor && item.fornecedor.trim()) {
        suppliersSet.add(item.fornecedor.trim());
      }

      const locKey = item.ruaPalete || 'Sem endereço';
      const prev = locationsMap.get(locKey) || { count: 0, saldo: 0 };
      locationsMap.set(locKey, {
        count: prev.count + 1,
        saldo: prev.saldo + item.saldoAtual,
      });
    }

    const totalSaidasQtd = activeExits.reduce((acc, ex) => acc + ex.quantidadeSaida, 0);
    const pendingCollectionCount = activeExits.filter(
      (ex) => normalizeStatusRecolhimento(ex.statusRecolhimento) === 'aguardando_recolhimento',
    ).length;

    const allLocations = Array.from(locationsMap.entries())
      .map(([ruaPalete, stats]) => ({ ruaPalete, ...stats }))
      .sort((a, b) => b.saldo - a.saldo);

    const topLocations = allLocations.slice(0, 8);

    return {
      totalRegistros: activeItems.length,
      saldoTotal,
      ocorrencias,
      totalEnderecos: locationsMap.size,
      totalSaidasQtd,
      pendingCollectionCount,
      hasAvailableForExit,
      topLocations,
      allLocations,
      knownLocations: Array.from(locationsMap.keys()).sort((a, b) =>
        a.localeCompare(b, 'pt-BR'),
      ),
      knownSuppliers: Array.from(suppliersSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    };
  }, [activeItems, activeExits]);

  const inspectingItem = useMemo(
    () => (inspectingItemId ? items.find((i) => i.id === inspectingItemId) || null : null),
    [items, inspectingItemId],
  );

  const inspectingExit = useMemo(
    () => (inspectingExitId ? exits.find((e) => e.id === inspectingExitId) || null : null),
    [exits, inspectingExitId],
  );

  const realIsAdmin = isUserAdmin(user?.email, user?.emailVerified);
  const effectiveIsAdmin = realIsAdmin && !previewTeamMode;

  useEffect(() => {
    if (!effectiveIsAdmin && (activeTab === 'kanban' || activeTab === 'planilha' || activeTab === 'historico')) {
      setActiveTab('lista');
    }
  }, [effectiveIsAdmin, activeTab]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-500">Carregando sessão...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  const tabTitles: Record<WorkspaceTab, string> = {
    lista: 'Itens da Planilha',
    kanban: 'Kanban Operacional',
    saidas: 'Saídas Registradas',
    previsao: 'Previsão de Demanda (Semana)',
    manual: 'Cadastro Manual',
    planilha: 'Extração de Planilha',
    historico: 'Histórico de Importações',
  };

  function handleSelectPlanilha(nextPlanilha: TipoPlanilha) {
    if (nextPlanilha === activePlanilha) return;
    setActivePlanilha(nextPlanilha);
    if (nextPlanilha !== 'recebimentos_matriz' && activeTab === 'previsao') {
      setActiveTab('lista');
    }
    setLocationFilter('');
    setPresetFilter(null);
    setInspectingItemId(null);
    setShowLocationsBar(false);
  }

  async function handleManualCreate(
    data: ExpiredItemInput,
    stagedPhotos?: ItemPhotoInput[],
  ) {
    if (!user) return;
    await createManualExpiredItem(
      user.uid,
      data,
      activePlanilha,
      stagedPhotos || [],
      collectorDisplayName || 'Operador',
    );
    showToast(`Item cadastrado em ${TIPO_PLANILHA_LABELS[activePlanilha]}.`);
  }

  async function handleManualCreateBatch(itemsToCreate: ExpiredItemInput[]) {
    if (!user || itemsToCreate.length === 0) return;
    await createManualExpiredItemsBatch(user.uid, itemsToCreate, activePlanilha);
    showToast(
      `${itemsToCreate.length} ${itemsToCreate.length === 1 ? 'item cadastrado' : 'itens cadastrados'} em ${TIPO_PLANILHA_LABELS[activePlanilha]}.`,
    );
  }

  async function handleEditSave(data: ExpiredItemInput) {
    if (!editingItem) return;
    await updateExpiredItem(editingItem.id, data);
    setEditingItem(null);
    showToast('Cadastro do item atualizado.');
  }

  async function handleSpreadsheetImport(
    fileName: string,
    rows: ExpiredItemInput[],
    targetPlanilha: TipoPlanilha = activePlanilha,
  ) {
    if (!user) return 0;
    const res = await importSpreadsheetItemsBatch(user.uid, fileName, rows, targetPlanilha);
    showToast(
      `${res.importedCount} ${res.importedCount === 1 ? 'item importado' : 'itens importados'} em ${TIPO_PLANILHA_LABELS[targetPlanilha]}.`,
    );
    return res.importedCount;
  }

  function openExitModalForItem(item: ExpiredItem | null) {
    setExitTargetItem(item);
    setExitModalOpen(true);
  }

  async function handleConfirmExit(
    input: ItemExitInput,
    stagedPhotos?: ItemPhotoInput[],
  ) {
    if (!user) return;
    await registerItemExit(
      user.uid,
      input,
      stagedPhotos || [],
      collectorDisplayName || 'Operador',
    );
    showToast('Solicitação de saída registrada; aguardando recolhimento.');
  }

  function applyKpiFilter(status: 'todos' | 'ocorrencias', onlyWithBalance: boolean) {
    setActiveTab('lista');
    setPresetFilter({ status, onlyWithBalance, nonce: Date.now() });
  }

  const collectorDisplayName = user.displayName || user.email || '';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activePlanilha={activePlanilha}
        onSelectPlanilha={handleSelectPlanilha}
        totalItens={activeItems.length}
        totalExits={activeExits.length}
        pendingCollectionCount={metrics.pendingCollectionCount}
        totalBatches={activeBatches.length}
        topLocations={metrics.topLocations}
        activeLocationFilter={locationFilter}
        onSelectLocationFilter={setLocationFilter}
        user={user}
        isAdmin={effectiveIsAdmin}
        realIsAdmin={realIsAdmin}
        previewTeamMode={previewTeamMode}
        onTogglePreviewTeamMode={() => setPreviewTeamMode((v) => !v)}
        onSignOut={() => signOut(auth)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0 sticky top-0 z-20 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu lateral"
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 whitespace-nowrap hidden md:inline">
                Depósito 14
              </span>
              <span className="text-slate-300 hidden md:inline" aria-hidden="true">
                /
              </span>
              <span className="text-slate-700 font-medium whitespace-nowrap hidden sm:inline">
                {TIPO_PLANILHA_LABELS[activePlanilha]}
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-slate-900 truncate">
                {tabTitles[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!metrics.hasAvailableForExit}
              onClick={() => openExitModalForItem(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PackageMinus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Registrar Saída</span>
              <span className="sm:hidden">Saída</span>
            </button>
            {effectiveIsAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('planilha')}
                className={`hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'planilha'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Extrair Planilha</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('manual')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo Cadastro</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1360px] w-full mx-auto space-y-6 print:p-0 print:max-w-none">
          <section aria-label="Planilhas do Depósito 14" className="space-y-2 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <span className="text-xs font-medium text-slate-500">
                Selecione a planilha para consultar, importar ou registrar saídas
              </span>
              <div className="flex flex-wrap items-center gap-3">
                {activePlanilha === 'recebimentos_matriz' && activeTab !== 'previsao' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('previsao')}
                    className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Previsão de Demanda (Semana)
                  </button>
                )}
                {effectiveIsAdmin && activeTab !== 'planilha' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('planilha')}
                    className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Importar em {TIPO_PLANILHA_LABELS[activePlanilha]}
                  </button>
                )}
              </div>
            </div>
            <div className="bg-slate-200 border border-slate-200 rounded-xl overflow-hidden grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-px">
              {planilhaSummary.map((plan) => {
                const isSelected = plan.key === activePlanilha;
                return (
                  <button
                    key={plan.key}
                    type="button"
                    onClick={() => handleSelectPlanilha(plan.key)}
                    aria-pressed={isSelected}
                    className={`px-4 py-3 text-left transition-colors cursor-pointer flex flex-col justify-between gap-1.5 ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{plan.label}</span>
                      {plan.pendingExitsCount > 0 ? (
                        <span
                          className={`text-[11px] font-medium font-mono tabular-nums whitespace-nowrap shrink-0 ${
                            isSelected ? 'text-amber-300' : 'text-amber-700'
                          }`}
                        >
                          {plan.pendingExitsCount} a recolher
                        </span>
                      ) : (
                        isSelected && (
                          <span className="text-[11px] font-medium text-slate-300 whitespace-nowrap shrink-0">
                            Ativa
                          </span>
                        )
                      )}
                    </div>
                    <div
                      className={`flex items-center gap-2 text-[11px] font-mono tabular-nums ${
                        isSelected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      <span>
                        {plan.itemCount} {plan.itemCount === 1 ? 'item' : 'itens'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Saldo {formatNumberPtBr(plan.saldoTotal)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            aria-label={`Resumo da planilha ${TIPO_PLANILHA_LABELS[activePlanilha]}`}
            className="bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden"
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
              <button
                type="button"
                onClick={() => applyKpiFilter('todos', true)}
                title="Filtrar itens com saldo disponível"
                className="p-4 sm:px-5 text-left hover:bg-slate-50 transition-colors group cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500 group-hover:text-slate-700">
                    Saldo Atual em Depósito
                  </p>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-blue-700 transition-colors shrink-0" />
                </div>
                <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {formatNumberPtBr(metrics.saldoTotal)}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('saidas')}
                title="Abrir histórico de saídas e conferência de recolhimento"
                className="p-4 sm:px-5 text-left hover:bg-slate-50 transition-colors group cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500 group-hover:text-slate-700">
                    Saídas Registradas
                  </p>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-blue-700 transition-colors shrink-0" />
                </div>
                <div className="mt-1 flex items-baseline gap-2.5">
                  <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {formatNumberPtBr(metrics.totalSaidasQtd)}
                  </p>
                  {metrics.pendingCollectionCount > 0 && (
                    <span className="text-xs font-medium text-amber-700 whitespace-nowrap">
                      {metrics.pendingCollectionCount}{' '}
                      {metrics.pendingCollectionCount === 1 ? 'a recolher' : 'a recolher'}
                    </span>
                  )}
                </div>
              </button>

              <button
                type="button"
                onClick={() => applyKpiFilter('ocorrencias', false)}
                title="Filtrar itens com falta, sobra ou avaria"
                className="p-4 sm:px-5 text-left hover:bg-slate-50 transition-colors group cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500 group-hover:text-slate-700">
                    Falta / Sobra / Avaria
                  </p>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-amber-700 transition-colors shrink-0" />
                </div>
                <p className="mt-1 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
                  {metrics.ocorrencias}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setShowLocationsBar((v) => !v)}
                aria-expanded={showLocationsBar}
                title="Explorar ruas e paletes ocupados"
                className={`p-4 sm:px-5 text-left transition-colors group cursor-pointer ${
                  showLocationsBar ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500 group-hover:text-slate-700">
                    Ruas / Paletes Ocupados
                  </p>
                  <MapPin
                    className={`w-3.5 h-3.5 transition-colors shrink-0 ${
                      showLocationsBar
                        ? 'text-blue-700'
                        : 'text-slate-300 group-hover:text-blue-700'
                    }`}
                  />
                </div>
                <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {metrics.totalEnderecos}
                </p>
              </button>
            </div>

            {showLocationsBar && metrics.allLocations.length > 0 && (
              <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-600 mr-1">
                  Filtrar por endereço:
                </span>
                {metrics.allLocations.map((loc) => {
                  const selected = locationFilter === loc.ruaPalete;
                  return (
                    <button
                      key={loc.ruaPalete}
                      type="button"
                      onClick={() => {
                        setLocationFilter(selected ? '' : loc.ruaPalete);
                        if (activeTab !== 'lista' && activeTab !== 'kanban') {
                          setActiveTab('lista');
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                        selected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-100/60'
                      }`}
                    >
                      <span className="font-mono">{loc.ruaPalete}</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          selected ? 'text-slate-300' : 'text-slate-400'
                        }`}
                      >
                        {formatNumberPtBr(loc.saldo)}
                      </span>
                    </button>
                  );
                })}
                {locationFilter && (
                  <button
                    type="button"
                    onClick={() => setLocationFilter('')}
                    className="text-xs font-medium text-blue-700 hover:underline ml-1 cursor-pointer"
                  >
                    Limpar filtro
                  </button>
                )}
              </div>
            )}
          </section>

          {activeTab === 'lista' && (
            <InventoryTable
              activePlanilha={activePlanilha}
              items={activeItems}
              allItems={items}
              loading={loadingData}
              locationFilter={locationFilter}
              canEdit={effectiveIsAdmin}
              currentUserLabel={user.displayName || user.email || undefined}
              presetFilter={presetFilter}
              onClearLocationFilter={() => setLocationFilter('')}
              onInspectItem={(item) => setInspectingItemId(item.id)}
              onEditItem={(item) => setEditingItem(item)}
              onRegisterExit={(item) => openExitModalForItem(item)}
              onChangeStatus={async (id, status: StatusTratativa) => {
                await updateItemStatus(id, status);
                showToast('Observação atualizada.');
              }}
              onChangeKanbanStage={async (id, stage: EtapaKanban) => {
                await updateItemKanbanStage(id, stage);
                showToast('Etapa Kanban atualizada.');
              }}
              onDeleteItem={async (id) => {
                await deleteExpiredItem(id);
                showToast('Item excluído.');
              }}
              onBulkUpdateStatus={async (ids, status) => {
                await bulkUpdateStatus(ids, status);
                showToast('Observação atualizada em lote.');
              }}
              onBulkUpdateKanbanStage={async (ids, stage) => {
                await bulkUpdateKanbanStage(ids, stage);
                showToast('Etapa Kanban atualizada em lote.');
              }}
              onBulkDelete={async (ids) => {
                await bulkDeleteExpiredItems(ids);
                showToast('Itens selecionados excluídos.');
              }}
              onGoManual={() => setActiveTab('manual')}
              onGoSpreadsheet={() => setActiveTab('planilha')}
              onOpenDemandForecast={
                activePlanilha === 'recebimentos_matriz'
                  ? () => setActiveTab('previsao')
                  : undefined
              }
            />
          )}

          {activeTab === 'kanban' && effectiveIsAdmin && (
            <KanbanBoardView
              activePlanilha={activePlanilha}
              items={activeItems}
              loading={loadingData}
              locationFilter={locationFilter}
              onClearLocationFilter={() => setLocationFilter('')}
              onInspectItem={(item) => setInspectingItemId(item.id)}
              onMoveStage={async (id, nextStage) => {
                await updateItemKanbanStage(id, nextStage);
                showToast('Cartão movido no Kanban.');
              }}
              onBulkMoveStage={async (ids, nextStage) => {
                await bulkUpdateKanbanStage(ids, nextStage);
                showToast('Cartões movidos em lote.');
              }}
              onEditItem={(item) => setEditingItem(item)}
              onRegisterExit={(item) => openExitModalForItem(item)}
              onGoManual={() => setActiveTab('manual')}
              onGoSpreadsheet={() => setActiveTab('planilha')}
            />
          )}

          {activeTab === 'saidas' && (
            <ExitsHistoryView
              activePlanilha={activePlanilha}
              planilhaScope={exitsScope}
              onChangePlanilhaScope={setExitsScope}
              exits={scopedExits}
              allPendingExits={allPendingExits}
              loading={loadingExits}
              hasAvailableItems={metrics.hasAvailableForExit}
              canReverse={effectiveIsAdmin}
              defaultCollectorName={collectorDisplayName}
              onOpenNewExit={() => openExitModalForItem(null)}
              onOpenExitPhotos={(ex) => setInspectingExitId(ex.id)}
              onOpenDemandForecast={
                activePlanilha === 'recebimentos_matriz'
                  ? () => setActiveTab('previsao')
                  : undefined
              }
              onConfirmCollection={async (exitId, recolhidoPor, observacaoRecolhimento) => {
                await confirmExitCollection(exitId, user.uid, recolhidoPor, observacaoRecolhimento);
                showToast('Recolhimento confirmado pela separação.');
              }}
              onReopenCollection={async (exitId) => {
                await reopenExitCollection(exitId);
                showToast('Conferência de recolhimento reaberta.');
              }}
              onReverseExit={async (ex) => {
                await reverseItemExit(ex);
                showToast('Saída estornada e saldo devolvido.');
              }}
              onDeleteExit={async (exitId) => {
                await deleteItemExit(exitId);
                showToast('Registro de saída excluído.');
              }}
              onBulkDeleteExits={async (exitIds) => {
                await bulkDeleteItemExits(exitIds);
                showToast('Registros de saída excluídos.');
              }}
            />
          )}

          {activeTab === 'previsao' && activePlanilha === 'recebimentos_matriz' && (
            <DemandForecastView
              items={activeItems}
              exits={activeExits}
              loading={loadingData || loadingExits}
              generatedBy={collectorDisplayName || undefined}
              hasAvailableItems={metrics.hasAvailableForExit}
              onOpenNewExit={() => openExitModalForItem(null)}
            />
          )}

          {activeTab === 'manual' && (
            <ManualEntryForm
              activePlanilha={activePlanilha}
              knownLocations={metrics.knownLocations}
              knownSuppliers={metrics.knownSuppliers}
              canManageStatus={effectiveIsAdmin}
              currentUid={user.uid}
              currentUserLabel={collectorDisplayName}
              isAdmin={effectiveIsAdmin}
              onNotify={showToast}
              onSubmit={handleManualCreate}
              onSubmitBatch={handleManualCreateBatch}
            />
          )}

          {activeTab === 'planilha' && effectiveIsAdmin && (
            <SpreadsheetImporter
              activePlanilha={activePlanilha}
              onSelectPlanilha={handleSelectPlanilha}
              existingBatchesCount={activeBatches.length}
              batchesByPlanilha={batchesByPlanilha}
              onImportItems={handleSpreadsheetImport}
              onReplaceAllImports={async (targetPlanilha = activePlanilha) => {
                const res = await deleteAllSpreadsheetImports(targetPlanilha);
                showToast(`Importações anteriores de ${TIPO_PLANILHA_LABELS[targetPlanilha]} removidas.`);
                return res;
              }}
              onCompleteNavigate={() => setActiveTab('lista')}
              onGoHistory={() => setActiveTab('historico')}
            />
          )}

          {activeTab === 'historico' && effectiveIsAdmin && (
            <ImportHistoryView
              activePlanilha={activePlanilha}
              batches={activeBatches}
              items={activeItems}
              exits={activeExits}
              onGoImport={() => setActiveTab('planilha')}
              onDeleteBatch={async (batchId) => {
                const res = await deleteImportBatch(batchId);
                showToast('Importação excluída.');
                return res;
              }}
              onDeleteAllImports={async () => {
                const res = await deleteAllSpreadsheetImports(activePlanilha);
                showToast(`Todas as importações de ${TIPO_PLANILHA_LABELS[activePlanilha]} foram excluídas.`);
                return res;
              }}
            />
          )}
        </main>
      </div>

      <ItemDetailDrawer
        item={inspectingItem}
        exits={exits}
        canEdit={effectiveIsAdmin}
        isAdmin={effectiveIsAdmin}
        currentUid={user.uid}
        defaultCollectorName={collectorDisplayName}
        onClose={() => setInspectingItemId(null)}
        onRegisterExit={(item) => openExitModalForItem(item)}
        onEditItem={(item) => setEditingItem(item)}
        onOpenExitPhotos={(ex) => setInspectingExitId(ex.id)}
        onConfirmExitCollection={async (exitId, recolhidoPor) => {
          await confirmExitCollection(exitId, user.uid, recolhidoPor);
          showToast('Recolhimento confirmado pela separação.');
        }}
        onChangeStatus={async (id, status) => {
          await updateItemStatus(id, status);
          showToast('Observação atualizada.');
        }}
        onChangeKanbanStage={async (id, stage) => {
          await updateItemKanbanStage(id, stage);
          showToast('Etapa Kanban atualizada.');
        }}
        onNotify={showToast}
      />

      {editingItem && effectiveIsAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Editar item"
        >
          <div className="relative w-full max-w-3xl my-8">
            <button
              type="button"
              onClick={() => setEditingItem(null)}
              aria-label="Fechar janela de edição"
              className="absolute right-4 top-4 p-1.5 text-slate-400 hover:text-slate-900 rounded-md z-10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <ManualEntryForm
              activePlanilha={activePlanilha}
              editingItem={editingItem}
              knownLocations={metrics.knownLocations}
              knownSuppliers={metrics.knownSuppliers}
              currentUid={user.uid}
              currentUserLabel={collectorDisplayName}
              isAdmin={effectiveIsAdmin}
              onNotify={showToast}
              onSubmit={handleEditSave}
              onCancel={() => setEditingItem(null)}
            />
          </div>
        </div>
      )}

      {exitModalOpen && (
        <RegisterExitModal
          activePlanilha={activePlanilha}
          items={activeItems}
          initialItem={exitTargetItem}
          defaultResponsavel={user.displayName || user.email || ''}
          onConfirm={handleConfirmExit}
          onClose={() => {
            setExitModalOpen(false);
            setExitTargetItem(null);
          }}
        />
      )}

      <ExitPhotosModal
        exit={inspectingExit}
        currentUid={user.uid}
        authorName={collectorDisplayName || 'Operador'}
        isAdmin={effectiveIsAdmin}
        onClose={() => setInspectingExitId(null)}
        onNotify={showToast}
      />

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 bg-slate-900 text-white text-xs font-medium px-3.5 py-2.5 rounded-lg border border-slate-800 shadow-sm flex items-center gap-2.5 animate-[toastIn_150ms_cubic-bezier(0.16,1,0.3,1)] print:hidden"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            aria-label="Dispensar aviso"
            className="text-slate-400 hover:text-white p-0.5 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WarehouseWorkspace />
    </ErrorBoundary>
  );
}
