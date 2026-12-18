import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import {
  ADMIN_EMAIL,
  DEPOSITO_PADRAO,
  ETAPA_KANBAN_ORDER,
  EXIT_FIELD_LIMITS,
  EtapaKanban,
  ExpiredItem,
  ExpiredItemInput,
  FIELD_LIMITS,
  ImportBatch,
  ItemExit,
  ItemExitInput,
  ItemPhoto,
  ItemPhotoInput,
  MotivoSaida,
  PHOTO_LIMITS,
  StatusTratativa,
  TipoPlanilha,
  VALID_DATE_REGEX,
  normalizeObservacaoStatus,
  normalizeStatusRecolhimento,
  normalizeTipoPlanilha,
  sanitizeItemInput,
} from '../types/inventory';

function generateSafeId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${randomPart}`.slice(0, 64);
}

function roundQuantity(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function subscribeExpiredItems(
  _uid: string,
  _userEmail: string | null | undefined,
  _emailVerified: boolean | undefined,
  onData: (items: ExpiredItem[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const colRef = collection(db, 'expiredItems');
  const q = query(colRef, where('deposito', '==', DEPOSITO_PADRAO));

  return onSnapshot(
    q,
    (snapshot) => {
      const records: ExpiredItem[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          descricao: String(d.descricao ?? ''),
          unidade: 'unidade' in d ? String(d.unidade ?? '') : 'UN',
          marca: typeof d.marca === 'string' ? d.marca : '',
          fornecedor: typeof d.fornecedor === 'string' ? d.fornecedor : '',
          lote: String(d.lote ?? ''),
          dataValidade: String(d.dataValidade ?? ''),
          saldoAtual: Number(d.saldoAtual ?? 0),
          ruaPalete: String(d.ruaPalete ?? ''),
          deposito: DEPOSITO_PADRAO,
          tipoPlanilha: normalizeTipoPlanilha(d.tipoPlanilha),
          statusTratativa: normalizeObservacaoStatus(d.statusTratativa),
          etapaKanban: ETAPA_KANBAN_ORDER.includes(d.etapaKanban as EtapaKanban)
            ? (d.etapaKanban as EtapaKanban)
            : 'lote_ajustado',
          origemCadastro: d.origemCadastro === 'planilha' ? 'planilha' : 'manual',
          observacoes: typeof d.observacoes === 'string' ? d.observacoes : '',
          fotosCount: typeof d.fotosCount === 'number' ? d.fotosCount : 0,
          importBatchId: typeof d.importBatchId === 'string' ? d.importBatchId : undefined,
          ownerId: String(d.ownerId ?? ''),
          createdAt: d.createdAt ?? null,
          updatedAt: d.updatedAt ?? null,
        };
      });
      records.sort((a, b) => {
        const ta = a.createdAt ? a.createdAt.toMillis() : Date.now();
        const tb = b.createdAt ? b.createdAt.toMillis() : Date.now();
        return tb - ta;
      });
      onData(records);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, 'expiredItems');
    },
  );
}

export function subscribeImportBatches(
  _uid: string,
  userEmail: string | null | undefined,
  emailVerified: boolean | undefined,
  onData: (batches: ImportBatch[]) => void,
): () => void {
  const isAdmin = Boolean(emailVerified && userEmail === ADMIN_EMAIL);
  if (!isAdmin) {
    onData([]);
    return () => {};
  }

  const colRef = collection(db, 'importBatches');
  const q = query(colRef, orderBy('createdAt', 'desc'));

  return onSnapshot(
    q,
    (snapshot) => {
      const batches: ImportBatch[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          nomeArquivo: String(d.nomeArquivo ?? ''),
          totalLinhas: Number(d.totalLinhas ?? 0),
          deposito: DEPOSITO_PADRAO,
          tipoPlanilha: normalizeTipoPlanilha(d.tipoPlanilha),
          ownerId: String(d.ownerId ?? ''),
          createdAt: d.createdAt ?? null,
        };
      });
      batches.sort((a, b) => {
        const ta = a.createdAt ? a.createdAt.toMillis() : Date.now();
        const tb = b.createdAt ? b.createdAt.toMillis() : Date.now();
        return tb - ta;
      });
      onData(batches);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'importBatches');
    },
  );
}

export function subscribeItemExits(
  _uid: string,
  _userEmail: string | null | undefined,
  _emailVerified: boolean | undefined,
  onData: (exits: ItemExit[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const colRef = collection(db, 'itemExits');
  const q = query(colRef, where('deposito', '==', DEPOSITO_PADRAO));

  return onSnapshot(
    q,
    (snapshot) => {
      const exits: ItemExit[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          itemId: String(d.itemId ?? ''),
          descricao: String(d.descricao ?? ''),
          unidade: 'unidade' in d ? String(d.unidade ?? '') : 'UN',
          marca: typeof d.marca === 'string' ? d.marca : '',
          fornecedor: typeof d.fornecedor === 'string' ? d.fornecedor : '',
          lote: String(d.lote ?? ''),
          dataValidade: String(d.dataValidade ?? ''),
          ruaPalete: String(d.ruaPalete ?? ''),
          quantidadeSaida: Number(d.quantidadeSaida ?? 0),
          saldoAnterior: Number(d.saldoAnterior ?? 0),
          saldoPosterior: Number(d.saldoPosterior ?? 0),
          motivoSaida: (d.motivoSaida as MotivoSaida) || 'descarte',
          dataSaida: String(d.dataSaida ?? ''),
          responsavel: String(d.responsavel ?? ''),
          documentoRef: typeof d.documentoRef === 'string' ? d.documentoRef : '',
          observacoes: typeof d.observacoes === 'string' ? d.observacoes : '',
          statusRecolhimento: normalizeStatusRecolhimento(d.statusRecolhimento),
          recolhidoPor: typeof d.recolhidoPor === 'string' ? d.recolhidoPor : '',
          recolhidoPorUid: typeof d.recolhidoPorUid === 'string' ? d.recolhidoPorUid : '',
          recolhidoEm: d.recolhidoEm ?? null,
          observacaoRecolhimento:
            typeof d.observacaoRecolhimento === 'string' ? d.observacaoRecolhimento : '',
          deposito: DEPOSITO_PADRAO,
          tipoPlanilha: normalizeTipoPlanilha(d.tipoPlanilha),
          fotosCount: typeof d.fotosCount === 'number' ? d.fotosCount : 0,
          ownerId: String(d.ownerId ?? ''),
          createdAt: d.createdAt ?? null,
          updatedAt: d.updatedAt ?? null,
        };
      });
      exits.sort((a, b) => {
        const ta = a.createdAt ? a.createdAt.toMillis() : Date.now();
        const tb = b.createdAt ? b.createdAt.toMillis() : Date.now();
        return tb - ta;
      });
      onData(exits);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, 'itemExits');
    },
  );
}

export async function createManualExpiredItem(
  uid: string,
  rawInput: ExpiredItemInput,
  tipoPlanilha: TipoPlanilha = 'vencidos',
  photos: ItemPhotoInput[] = [],
  autorNome = 'Operador',
): Promise<string> {
  const data = sanitizeItemInput(rawInput);
  const targetPlanilha = normalizeTipoPlanilha(data.tipoPlanilha || tipoPlanilha);
  const itemId = generateSafeId('item');
  const docRef = doc(db, 'expiredItems', itemId);
  const nowServer = serverTimestamp();

  const validPhotos =
    targetPlanilha === 'avariados' ? photos.slice(0, PHOTO_LIMITS.maxPerItem) : [];

  const payload: Record<string, unknown> = {
    descricao: data.descricao,
    unidade: data.unidade,
    lote: data.lote,
    dataValidade: data.dataValidade,
    saldoAtual: data.saldoAtual,
    ruaPalete: data.ruaPalete,
    deposito: DEPOSITO_PADRAO,
    tipoPlanilha: targetPlanilha,
    statusTratativa: data.statusTratativa,
    etapaKanban: data.etapaKanban || 'lote_ajustado',
    origemCadastro: 'manual',
    ownerId: uid,
    createdAt: nowServer,
    updatedAt: nowServer,
  };

  if (data.marca) {
    payload.marca = data.marca;
  }
  if (data.fornecedor) {
    payload.fornecedor = data.fornecedor;
  }
  if (data.observacoes) {
    payload.observacoes = data.observacoes;
  }
  if (validPhotos.length > 0) {
    payload.fotosCount = validPhotos.length;
  }

  try {
    if (validPhotos.length === 0) {
      await setDoc(docRef, payload);
      return itemId;
    }

    const batch = writeBatch(db);
    batch.set(docRef, payload);

    const cleanAuthor = (autorNome.trim() || 'Operador').slice(0, PHOTO_LIMITS.maxAuthor);
    for (const p of validPhotos) {
      const photoId = generateSafeId('foto');
      const photoRef = doc(db, 'expiredItems', itemId, 'photos', photoId);
      const photoPayload: Record<string, unknown> = {
        dataUrl: p.dataUrl,
        nomeArquivo: (p.nomeArquivo.trim() || 'avaria.jpg').slice(0, PHOTO_LIMITS.maxFilename),
        tamanhoBytes: Math.round(p.dataUrl.length),
        largura: Math.max(1, Math.min(4096, Math.round(p.largura))),
        altura: Math.max(1, Math.min(4096, Math.round(p.altura))),
        autorNome: cleanAuthor,
        ownerId: uid,
        createdAt: nowServer,
      };
      const cleanCaption = p.legenda?.trim().slice(0, PHOTO_LIMITS.maxCaption);
      if (cleanCaption) {
        photoPayload.legenda = cleanCaption;
      }
      batch.set(photoRef, photoPayload);
    }

    await batch.commit();
    return itemId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `expiredItems/${itemId}`);
  }
}

export async function createManualExpiredItemsBatch(
  uid: string,
  rawInputs: ExpiredItemInput[],
  tipoPlanilha: TipoPlanilha = 'vencidos',
): Promise<string[]> {
  if (rawInputs.length === 0) return [];
  const targetPlanilha = normalizeTipoPlanilha(tipoPlanilha);
  const createdIds: string[] = [];
  const CHUNK_SIZE = 380;

  try {
    for (let i = 0; i < rawInputs.length; i += CHUNK_SIZE) {
      const chunk = rawInputs.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      const nowServer = serverTimestamp();

      for (const rawInput of chunk) {
        const data = sanitizeItemInput(rawInput);
        const itemId = generateSafeId('item');
        createdIds.push(itemId);
        const docRef = doc(db, 'expiredItems', itemId);

        const payload: Record<string, unknown> = {
          descricao: data.descricao,
          unidade: data.unidade,
          lote: data.lote,
          dataValidade: data.dataValidade,
          saldoAtual: data.saldoAtual,
          ruaPalete: data.ruaPalete,
          deposito: DEPOSITO_PADRAO,
          tipoPlanilha: normalizeTipoPlanilha(data.tipoPlanilha || targetPlanilha),
          statusTratativa: data.statusTratativa,
          etapaKanban: data.etapaKanban || 'lote_ajustado',
          origemCadastro: 'manual',
          ownerId: uid,
          createdAt: nowServer,
          updatedAt: nowServer,
        };

        if (data.marca) {
          payload.marca = data.marca;
        }
        if (data.fornecedor) {
          payload.fornecedor = data.fornecedor;
        }
        if (data.observacoes) {
          payload.observacoes = data.observacoes;
        }

        batch.set(docRef, payload);
      }

      await batch.commit();
    }

    return createdIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'expiredItems');
  }
}

export function subscribeItemPhotos(
  itemId: string,
  onData: (photos: ItemPhoto[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const photosCol = collection(db, 'expiredItems', itemId, 'photos');
  const q = query(photosCol);

  return onSnapshot(
    q,
    (snapshot) => {
      const photos: ItemPhoto[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          dataUrl: String(d.dataUrl ?? ''),
          nomeArquivo: String(d.nomeArquivo ?? 'avaria.jpg'),
          tamanhoBytes: Number(d.tamanhoBytes ?? 0),
          largura: Number(d.largura ?? 0),
          altura: Number(d.altura ?? 0),
          legenda: typeof d.legenda === 'string' ? d.legenda : '',
          autorNome: String(d.autorNome ?? 'Operador'),
          ownerId: String(d.ownerId ?? ''),
          createdAt: d.createdAt ?? null,
        };
      });
      photos.sort((a, b) => {
        const ta = a.createdAt ? a.createdAt.toMillis() : Date.now();
        const tb = b.createdAt ? b.createdAt.toMillis() : Date.now();
        return ta - tb;
      });
      onData(photos);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, `expiredItems/${itemId}/photos`);
    },
  );
}

export async function addItemPhotos(
  itemId: string,
  uid: string,
  autorNome: string,
  currentFotosCount: number,
  photos: ItemPhotoInput[],
): Promise<void> {
  if (photos.length === 0) return;
  const availableSlots = Math.max(0, PHOTO_LIMITS.maxPerItem - Math.max(0, currentFotosCount));
  if (availableSlots <= 0) {
    throw new Error(`Limite de ${PHOTO_LIMITS.maxPerItem} fotos por item atingido.`);
  }

  const toUpload = photos.slice(0, availableSlots);
  const nextCount = Math.min(20, Math.max(0, currentFotosCount) + toUpload.length);
  const nowServer = serverTimestamp();
  const cleanAuthor = (autorNome.trim() || 'Operador').slice(0, PHOTO_LIMITS.maxAuthor);

  try {
    const batch = writeBatch(db);
    for (const p of toUpload) {
      const photoId = generateSafeId('foto');
      const photoRef = doc(db, 'expiredItems', itemId, 'photos', photoId);
      const photoPayload: Record<string, unknown> = {
        dataUrl: p.dataUrl,
        nomeArquivo: (p.nomeArquivo.trim() || 'avaria.jpg').slice(0, PHOTO_LIMITS.maxFilename),
        tamanhoBytes: Math.round(p.dataUrl.length),
        largura: Math.max(1, Math.min(4096, Math.round(p.largura))),
        altura: Math.max(1, Math.min(4096, Math.round(p.altura))),
        autorNome: cleanAuthor,
        ownerId: uid,
        createdAt: nowServer,
      };
      const cleanCaption = p.legenda?.trim().slice(0, PHOTO_LIMITS.maxCaption);
      if (cleanCaption) {
        photoPayload.legenda = cleanCaption;
      }
      batch.set(photoRef, photoPayload);
    }

    batch.update(doc(db, 'expiredItems', itemId), {
      fotosCount: nextCount,
      updatedAt: nowServer,
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `expiredItems/${itemId}/photos`);
  }
}

export async function deleteItemPhoto(
  itemId: string,
  photoId: string,
  remainingCount: number,
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'expiredItems', itemId, 'photos', photoId));
    batch.update(doc(db, 'expiredItems', itemId), {
      fotosCount: Math.max(0, Math.min(20, Math.round(remainingCount))),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `expiredItems/${itemId}/photos/${photoId}`);
  }
}

export async function updateExpiredItem(itemId: string, rawInput: ExpiredItemInput): Promise<void> {
  const data = sanitizeItemInput(rawInput);
  const docRef = doc(db, 'expiredItems', itemId);

  try {
    await updateDoc(docRef, {
      descricao: data.descricao,
      unidade: data.unidade,
      marca: data.marca || '',
      fornecedor: data.fornecedor || '',
      lote: data.lote,
      dataValidade: data.dataValidade,
      saldoAtual: data.saldoAtual,
      ruaPalete: data.ruaPalete,
      statusTratativa: data.statusTratativa,
      etapaKanban: data.etapaKanban || 'lote_ajustado',
      observacoes: data.observacoes || '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `expiredItems/${itemId}`);
  }
}

export async function updateItemStatus(itemId: string, statusTratativa: StatusTratativa): Promise<void> {
  const docRef = doc(db, 'expiredItems', itemId);
  try {
    await updateDoc(docRef, {
      statusTratativa,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `expiredItems/${itemId}`);
  }
}

export async function updateItemKanbanStage(itemId: string, etapaKanban: EtapaKanban): Promise<void> {
  const docRef = doc(db, 'expiredItems', itemId);
  try {
    await updateDoc(docRef, {
      etapaKanban,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `expiredItems/${itemId}`);
  }
}

export async function bulkUpdateKanbanStage(itemIds: string[], etapaKanban: EtapaKanban): Promise<void> {
  const CHUNK_SIZE = 400;
  try {
    for (let i = 0; i < itemIds.length; i += CHUNK_SIZE) {
      const chunk = itemIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.update(doc(db, 'expiredItems', id), {
          etapaKanban,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'expiredItems');
  }
}

export async function bulkUpdateStatus(itemIds: string[], statusTratativa: StatusTratativa): Promise<void> {
  const CHUNK_SIZE = 400;
  try {
    for (let i = 0; i < itemIds.length; i += CHUNK_SIZE) {
      const chunk = itemIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.update(doc(db, 'expiredItems', id), {
          statusTratativa,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'expiredItems');
  }
}

async function collectItemPhotoRefs(itemIds: string[]): Promise<ReturnType<typeof doc>[]> {
  if (itemIds.length === 0) return [];
  const snaps = await Promise.all(
    itemIds.map((id) => getDocs(collection(db, 'expiredItems', id, 'photos'))),
  );
  return snaps.flatMap((snap) => snap.docs.map((d) => d.ref));
}

async function collectExitPhotoRefs(exitIds: string[]): Promise<ReturnType<typeof doc>[]> {
  if (exitIds.length === 0) return [];
  const snaps = await Promise.all(
    exitIds.map((id) => getDocs(collection(db, 'itemExits', id, 'photos'))),
  );
  return snaps.flatMap((snap) => snap.docs.map((d) => d.ref));
}

export async function deleteExpiredItem(itemId: string): Promise<void> {
  const exitsQuery = query(
    collection(db, 'itemExits'),
    where('deposito', '==', DEPOSITO_PADRAO),
  );
  try {
    const [exitsSnap, photoRefs] = await Promise.all([
      getDocs(exitsQuery),
      collectItemPhotoRefs([itemId]),
    ]);
    const matchingExits = exitsSnap.docs.filter((d) => d.data().itemId === itemId);
    const exitPhotoRefs = await collectExitPhotoRefs(
      matchingExits
        .filter((d) => Number(d.data().fotosCount ?? 0) > 0)
        .map((d) => d.id),
    );
    const refsToDelete = [
      ...photoRefs,
      ...exitPhotoRefs,
      ...matchingExits.map((d) => d.ref),
      doc(db, 'expiredItems', itemId),
    ];

    const CHUNK_SIZE = 400;
    for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
      const chunk = refsToDelete.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `expiredItems/${itemId}`);
  }
}

export async function bulkDeleteExpiredItems(itemIds: string[]): Promise<void> {
  const targetIds = new Set(itemIds);
  const exitsQuery = query(
    collection(db, 'itemExits'),
    where('deposito', '==', DEPOSITO_PADRAO),
  );
  const CHUNK_SIZE = 400;
  try {
    const [exitsSnap, photoRefs] = await Promise.all([
      getDocs(exitsQuery),
      collectItemPhotoRefs(itemIds),
    ]);
    const matchingExits = exitsSnap.docs.filter((d) =>
      targetIds.has(String(d.data().itemId ?? '')),
    );
    const exitPhotoRefs = await collectExitPhotoRefs(
      matchingExits
        .filter((d) => Number(d.data().fotosCount ?? 0) > 0)
        .map((d) => d.id),
    );
    const exitRefs = matchingExits.map((d) => d.ref);
    const itemRefs = itemIds.map((id) => doc(db, 'expiredItems', id));
    const allRefs = [...photoRefs, ...exitPhotoRefs, ...exitRefs, ...itemRefs];

    for (let i = 0; i < allRefs.length; i += CHUNK_SIZE) {
      const chunk = allRefs.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'expiredItems');
  }
}

export async function deleteImportBatch(batchId: string): Promise<{
  deletedItems: number;
  deletedExits: number;
}> {
  const itemsQuery = query(
    collection(db, 'expiredItems'),
    where('deposito', '==', DEPOSITO_PADRAO),
  );
  const exitsQuery = query(
    collection(db, 'itemExits'),
    where('deposito', '==', DEPOSITO_PADRAO),
  );

  try {
    const [itemsSnap, exitsSnap] = await Promise.all([
      getDocs(itemsQuery),
      getDocs(exitsQuery),
    ]);

    const batchItemDocs = itemsSnap.docs.filter((d) => d.data().importBatchId === batchId);
    const batchItemIds = new Set(batchItemDocs.map((d) => d.id));
    const photoItemIds = batchItemDocs
      .filter((d) => normalizeTipoPlanilha(d.data().tipoPlanilha) === 'avariados' || Number(d.data().fotosCount ?? 0) > 0)
      .map((d) => d.id);
    const matchingExits = exitsSnap.docs.filter((d) =>
      batchItemIds.has(String(d.data().itemId ?? '')),
    );
    const [photoRefs, exitPhotoRefs] = await Promise.all([
      collectItemPhotoRefs(photoItemIds),
      collectExitPhotoRefs(
        matchingExits
          .filter((d) => Number(d.data().fotosCount ?? 0) > 0)
          .map((d) => d.id),
      ),
    ]);
    const itemRefs = batchItemDocs.map((d) => d.ref);
    const exitRefs = matchingExits.map((d) => d.ref);

    const refsToDelete = [
      ...photoRefs,
      ...exitPhotoRefs,
      ...exitRefs,
      ...itemRefs,
      doc(db, 'importBatches', batchId),
    ];

    const CHUNK_SIZE = 400;
    for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
      const chunk = refsToDelete.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    return {
      deletedItems: itemRefs.length,
      deletedExits: exitRefs.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `importBatches/${batchId}`);
  }
}

export async function deleteAllSpreadsheetImports(
  tipoPlanilha?: TipoPlanilha,
): Promise<{
  deletedItems: number;
  deletedBatches: number;
  deletedExits: number;
}> {
  const itemsQuery = query(
    collection(db, 'expiredItems'),
    where('deposito', '==', DEPOSITO_PADRAO),
  );
  const exitsQuery = query(
    collection(db, 'itemExits'),
    where('deposito', '==', DEPOSITO_PADRAO),
  );
  const batchesQuery = query(collection(db, 'importBatches'));

  try {
    const [itemsSnap, exitsSnap, batchesSnap] = await Promise.all([
      getDocs(itemsQuery),
      getDocs(exitsQuery),
      getDocs(batchesQuery),
    ]);

    const deletedItemIds = new Set<string>();
    const photoItemIds: string[] = [];
    const itemRefs: ReturnType<typeof doc>[] = [];

    for (const d of itemsSnap.docs) {
      const data = d.data();
      const itemPlanilha = normalizeTipoPlanilha(data.tipoPlanilha);
      if (tipoPlanilha && itemPlanilha !== tipoPlanilha) continue;

      if (data.origemCadastro === 'planilha' || Boolean(data.importBatchId)) {
        itemRefs.push(d.ref);
        deletedItemIds.add(d.id);
        if (itemPlanilha === 'avariados' || Number(data.fotosCount ?? 0) > 0) {
          photoItemIds.push(d.id);
        }
      }
    }

    const matchingExits = exitsSnap.docs.filter((d) =>
      deletedItemIds.has(String(d.data().itemId ?? '')),
    );
    const [photoRefs, exitPhotoRefs] = await Promise.all([
      collectItemPhotoRefs(photoItemIds),
      collectExitPhotoRefs(
        matchingExits
          .filter((d) => Number(d.data().fotosCount ?? 0) > 0)
          .map((d) => d.id),
      ),
    ]);

    const exitRefs = matchingExits.map((d) => d.ref);

    const batchRefs = batchesSnap.docs
      .filter((d) => !tipoPlanilha || normalizeTipoPlanilha(d.data().tipoPlanilha) === tipoPlanilha)
      .map((d) => d.ref);

    const allRefs = [...photoRefs, ...exitPhotoRefs, ...exitRefs, ...itemRefs, ...batchRefs];

    const CHUNK_SIZE = 400;
    for (let i = 0; i < allRefs.length; i += CHUNK_SIZE) {
      const chunk = allRefs.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    return {
      deletedItems: itemRefs.length,
      deletedBatches: batchRefs.length,
      deletedExits: exitRefs.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'importBatches');
  }
}

export async function importSpreadsheetItemsBatch(
  uid: string,
  fileName: string,
  items: ExpiredItemInput[],
  tipoPlanilha: TipoPlanilha = 'vencidos',
): Promise<{ batchId: string; importedCount: number }> {
  const safeFileName = (fileName.trim() || 'planilha.xlsx').slice(0, FIELD_LIMITS.nomeArquivoMax);
  const targetPlanilha = normalizeTipoPlanilha(tipoPlanilha);
  const batchId = generateSafeId('batch');
  const batchDocRef = doc(db, 'importBatches', batchId);

  const CHUNK_SIZE = 380;
  try {
    for (let i = 0; i < items.length; i += CHUNK_SIZE) {
      const chunk = items.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);

      if (i === 0) {
        batch.set(batchDocRef, {
          nomeArquivo: safeFileName,
          totalLinhas: items.length,
          deposito: DEPOSITO_PADRAO,
          tipoPlanilha: targetPlanilha,
          ownerId: uid,
          createdAt: serverTimestamp(),
        });
      }

      for (const rawItem of chunk) {
        const clean = sanitizeItemInput(rawItem);
        const safeDate = VALID_DATE_REGEX.test(clean.dataValidade) ? clean.dataValidade : '';
        const itemId = generateSafeId('item');
        const itemRef = doc(db, 'expiredItems', itemId);
        const payload: Record<string, unknown> = {
          descricao: clean.descricao,
          unidade: clean.unidade,
          lote: clean.lote,
          dataValidade: safeDate,
          saldoAtual: clean.saldoAtual,
          ruaPalete: clean.ruaPalete,
          deposito: DEPOSITO_PADRAO,
          tipoPlanilha: targetPlanilha,
          statusTratativa: clean.statusTratativa,
          etapaKanban: clean.etapaKanban || 'lote_ajustado',
          origemCadastro: 'planilha',
          importBatchId: batchId,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (clean.marca) {
          payload.marca = clean.marca;
        }
        if (clean.fornecedor) {
          payload.fornecedor = clean.fornecedor;
        }
        if (clean.observacoes) {
          payload.observacoes = clean.observacoes;
        }
        batch.set(itemRef, payload);
      }

      await batch.commit();
    }

    return { batchId, importedCount: items.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `importBatches/${batchId}`);
  }
}

export function subscribeExitPhotos(
  exitId: string,
  onData: (photos: ItemPhoto[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const photosCol = collection(db, 'itemExits', exitId, 'photos');
  const q = query(photosCol);

  return onSnapshot(
    q,
    (snapshot) => {
      const photos: ItemPhoto[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          dataUrl: String(d.dataUrl ?? ''),
          nomeArquivo: String(d.nomeArquivo ?? 'saida.jpg'),
          tamanhoBytes: Number(d.tamanhoBytes ?? 0),
          largura: Number(d.largura ?? 0),
          altura: Number(d.altura ?? 0),
          legenda: typeof d.legenda === 'string' ? d.legenda : '',
          autorNome: String(d.autorNome ?? 'Operador'),
          ownerId: String(d.ownerId ?? ''),
          createdAt: d.createdAt ?? null,
        };
      });
      photos.sort((a, b) => {
        const ta = a.createdAt ? a.createdAt.toMillis() : Date.now();
        const tb = b.createdAt ? b.createdAt.toMillis() : Date.now();
        return ta - tb;
      });
      onData(photos);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, `itemExits/${exitId}/photos`);
    },
  );
}

export async function addExitPhotos(
  exitId: string,
  uid: string,
  autorNome: string,
  currentFotosCount: number,
  photos: ItemPhotoInput[],
): Promise<void> {
  if (photos.length === 0) return;
  const availableSlots = Math.max(0, PHOTO_LIMITS.maxPerItem - Math.max(0, currentFotosCount));
  if (availableSlots <= 0) {
    throw new Error(`Limite de ${PHOTO_LIMITS.maxPerItem} fotos por saída atingido.`);
  }

  const toUpload = photos.slice(0, availableSlots);
  const nextCount = Math.min(20, Math.max(0, currentFotosCount) + toUpload.length);
  const nowServer = serverTimestamp();
  const cleanAuthor = (autorNome.trim() || 'Operador').slice(0, PHOTO_LIMITS.maxAuthor);

  try {
    const batch = writeBatch(db);
    for (const p of toUpload) {
      const photoId = generateSafeId('foto');
      const photoRef = doc(db, 'itemExits', exitId, 'photos', photoId);
      const photoPayload: Record<string, unknown> = {
        dataUrl: p.dataUrl,
        nomeArquivo: (p.nomeArquivo.trim() || 'saida.jpg').slice(0, PHOTO_LIMITS.maxFilename),
        tamanhoBytes: Math.round(p.dataUrl.length),
        largura: Math.max(1, Math.min(4096, Math.round(p.largura))),
        altura: Math.max(1, Math.min(4096, Math.round(p.altura))),
        autorNome: cleanAuthor,
        ownerId: uid,
        createdAt: nowServer,
      };
      const cleanCaption = p.legenda?.trim().slice(0, PHOTO_LIMITS.maxCaption);
      if (cleanCaption) {
        photoPayload.legenda = cleanCaption;
      }
      batch.set(photoRef, photoPayload);
    }

    batch.update(doc(db, 'itemExits', exitId), {
      fotosCount: nextCount,
      updatedAt: nowServer,
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `itemExits/${exitId}/photos`);
  }
}

export async function deleteExitPhoto(
  exitId: string,
  photoId: string,
  remainingCount: number,
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'itemExits', exitId, 'photos', photoId));
    batch.update(doc(db, 'itemExits', exitId), {
      fotosCount: Math.max(0, Math.min(20, Math.round(remainingCount))),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `itemExits/${exitId}/photos/${photoId}`);
  }
}

export async function registerItemExit(
  uid: string,
  input: ItemExitInput,
  photos: ItemPhotoInput[] = [],
  autorNome = 'Operador',
): Promise<string> {
  const exitId = generateSafeId('exit');
  const itemRef = doc(db, 'expiredItems', input.itemId);
  const exitRef = doc(db, 'itemExits', exitId);
  const qty = roundQuantity(input.quantidadeSaida);
  const validPhotos = photos.slice(0, PHOTO_LIMITS.maxPerItem);
  const cleanAuthor = (autorNome.trim() || 'Operador').slice(0, PHOTO_LIMITS.maxAuthor);

  try {
    await runTransaction(db, async (transaction) => {
      const itemSnap = await transaction.get(itemRef);
      if (!itemSnap.exists()) {
        throw new Error('Item não encontrado no Depósito 14.');
      }

      const itemData = itemSnap.data();
      const itemPlanilha = normalizeTipoPlanilha(itemData.tipoPlanilha);
      const saldoAnterior = roundQuantity(Number(itemData.saldoAtual ?? 0));
      if (qty <= 0 || qty > saldoAnterior) {
        throw new Error(
          `Quantidade de saída (${qty}) superior ao saldo disponível (${saldoAnterior}).`,
        );
      }

      const saldoPosterior = roundQuantity(Math.max(0, saldoAnterior - qty));
      const nowServer = serverTimestamp();

      const exitPayload: Record<string, unknown> = {
        itemId: input.itemId,
        descricao: String(itemData.descricao ?? '').slice(0, FIELD_LIMITS.descricaoMax),
        unidade: ('unidade' in itemData ? String(itemData.unidade ?? '') : 'UN').slice(
          0,
          FIELD_LIMITS.unidadeMax,
        ),
        lote: String(itemData.lote ?? '').slice(0, FIELD_LIMITS.loteMax),
        dataValidade: String(itemData.dataValidade ?? '').slice(0, 10),
        ruaPalete: String(itemData.ruaPalete ?? '').slice(0, FIELD_LIMITS.ruaPaleteMax),
        quantidadeSaida: qty,
        saldoAnterior,
        saldoPosterior,
        motivoSaida: input.motivoSaida,
        dataSaida: input.dataSaida.trim().slice(0, 10),
        responsavel: input.responsavel.trim().slice(0, EXIT_FIELD_LIMITS.responsavelMax),
        statusRecolhimento: 'aguardando_recolhimento',
        deposito: DEPOSITO_PADRAO,
        tipoPlanilha: itemPlanilha,
        ownerId: uid,
        createdAt: nowServer,
      };

      const marcaText =
        typeof itemData.marca === 'string'
          ? itemData.marca.trim().slice(0, FIELD_LIMITS.marcaMax)
          : '';
      if (marcaText) {
        exitPayload.marca = marcaText;
      }

      const fornecedorText =
        typeof itemData.fornecedor === 'string'
          ? itemData.fornecedor.trim().slice(0, FIELD_LIMITS.fornecedorMax)
          : '';
      if (fornecedorText) {
        exitPayload.fornecedor = fornecedorText;
      }

      const docRefText = input.documentoRef?.trim().slice(0, EXIT_FIELD_LIMITS.documentoRefMax);
      if (docRefText) {
        exitPayload.documentoRef = docRefText;
      }

      const obsText = input.observacoes?.trim().slice(0, EXIT_FIELD_LIMITS.observacoesMax);
      if (obsText) {
        exitPayload.observacoes = obsText;
      }

      if (validPhotos.length > 0) {
        exitPayload.fotosCount = validPhotos.length;
        exitPayload.updatedAt = nowServer;
      }

      transaction.update(itemRef, {
        saldoAtual: saldoPosterior,
        statusTratativa: input.novoStatusTratativa,
        updatedAt: nowServer,
      });

      transaction.set(exitRef, exitPayload);

      for (const p of validPhotos) {
        const photoId = generateSafeId('foto');
        const photoRef = doc(db, 'itemExits', exitId, 'photos', photoId);
        const photoPayload: Record<string, unknown> = {
          dataUrl: p.dataUrl,
          nomeArquivo: (p.nomeArquivo.trim() || 'saida.jpg').slice(0, PHOTO_LIMITS.maxFilename),
          tamanhoBytes: Math.round(p.dataUrl.length),
          largura: Math.max(1, Math.min(4096, Math.round(p.largura))),
          altura: Math.max(1, Math.min(4096, Math.round(p.altura))),
          autorNome: cleanAuthor,
          ownerId: uid,
          createdAt: nowServer,
        };
        const cleanCaption = p.legenda?.trim().slice(0, PHOTO_LIMITS.maxCaption);
        if (cleanCaption) {
          photoPayload.legenda = cleanCaption;
        }
        transaction.set(photoRef, photoPayload);
      }
    });

    return exitId;
  } catch (error) {
    if (error instanceof Error && (error.message.includes('não encontrado') || error.message.includes('superior ao saldo'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `itemExits/${exitId}`);
  }
}

export async function reverseItemExit(exit: ItemExit): Promise<void> {
  const exitRef = doc(db, 'itemExits', exit.id);
  const itemRef = doc(db, 'expiredItems', exit.itemId);

  try {
    const photoRefs = await collectExitPhotoRefs([exit.id]);
    await runTransaction(db, async (transaction) => {
      const itemSnap = await transaction.get(itemRef);
      if (itemSnap.exists()) {
        const currentSaldo = roundQuantity(Number(itemSnap.data().saldoAtual ?? 0));
        const restoredSaldo = roundQuantity(
          Math.min(FIELD_LIMITS.saldoMax, currentSaldo + exit.quantidadeSaida),
        );
        const nextStatus = normalizeObservacaoStatus(itemSnap.data().statusTratativa);

        transaction.update(itemRef, {
          saldoAtual: restoredSaldo,
          statusTratativa: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }

      for (const photoRef of photoRefs) {
        transaction.delete(photoRef);
      }
      transaction.delete(exitRef);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `itemExits/${exit.id}`);
  }
}

export async function deleteItemExit(exitId: string): Promise<void> {
  const exitRef = doc(db, 'itemExits', exitId);
  try {
    const photoRefs = await collectExitPhotoRefs([exitId]);
    if (photoRefs.length === 0) {
      await deleteDoc(exitRef);
      return;
    }
    const batch = writeBatch(db);
    for (const photoRef of photoRefs) {
      batch.delete(photoRef);
    }
    batch.delete(exitRef);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `itemExits/${exitId}`);
  }
}

export async function bulkDeleteItemExits(exitIds: string[]): Promise<void> {
  const CHUNK_SIZE = 400;
  try {
    const photoRefs = await collectExitPhotoRefs(exitIds);
    const exitRefs = exitIds.map((id) => doc(db, 'itemExits', id));
    const allRefs = [...photoRefs, ...exitRefs];
    for (let i = 0; i < allRefs.length; i += CHUNK_SIZE) {
      const chunk = allRefs.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'itemExits');
  }
}

export async function confirmExitCollection(
  exitId: string,
  uid: string,
  recolhidoPor: string,
  observacaoRecolhimento?: string,
): Promise<void> {
  const cleanName = recolhidoPor.trim().slice(0, EXIT_FIELD_LIMITS.recolhidoPorMax);
  if (!cleanName) {
    throw new Error('Informe o nome de quem confirmou o recolhimento.');
  }
  const cleanObs = observacaoRecolhimento
    ? observacaoRecolhimento.trim().slice(0, EXIT_FIELD_LIMITS.observacaoRecolhimentoMax)
    : '';

  const exitRef = doc(db, 'itemExits', exitId);
  const payload: Record<string, unknown> = {
    statusRecolhimento: 'recolhido',
    recolhidoPor: cleanName,
    recolhidoPorUid: uid,
    recolhidoEm: serverTimestamp(),
  };
  if (cleanObs) {
    payload.observacaoRecolhimento = cleanObs;
  }

  try {
    await updateDoc(exitRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `itemExits/${exitId}`);
  }
}

export async function reopenExitCollection(exitId: string): Promise<void> {
  const exitRef = doc(db, 'itemExits', exitId);
  try {
    await updateDoc(exitRef, {
      statusRecolhimento: 'aguardando_recolhimento',
      recolhidoPor: deleteField(),
      recolhidoPorUid: deleteField(),
      recolhidoEm: deleteField(),
      observacaoRecolhimento: deleteField(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `itemExits/${exitId}`);
  }
}

