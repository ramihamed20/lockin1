import { catalogWorkspaceApi } from "../../api/catalogWorkspace.js";
import { focusApi } from "../../api/focus.js";
import { generateIdempotencyKey } from "../../api/pagination.js";
import { sanitizeStoredAnnotations } from "../storage/workspaceSnapshot.js";
import { isVirtualPageKey, sanitizeVirtualPages } from "./virtualPages.js";
import {
  catalogAnnotationToFocus,
  focusAnnotationSignature,
  focusAnnotationToCatalog,
  isServerSyncableAnnotation
} from "./focusAnnotationAdapter.js";

/**
 * Server sync for one catalog sheet, owned by one signed-in reader.
 *
 * The backend keeps two records, each revisioned and idempotent:
 * - the reader state (page, zoom, notes) in CatalogWorkspaceSnapshot, and
 * - the ink in the Focus annotation collection of the sheet's document version.
 *
 * The device's own store stays the source of truth for editing; this mirrors
 * it. Every request carries an idempotency key that is kept for as long as its
 * payload is unchanged, so a request whose response was lost to a dropped
 * connection is replayed by the server rather than applied twice.
 *
 * Merging is three-way, by id, against the baseline this device last agreed
 * with the server. That is what tells "deleted here" apart from "added on
 * another device" without trusting any clock, and it never touches annotations
 * the server cannot hold (images, triangles, pre-UUID ids).
 */

const MAX_SYNC_MUTATIONS = 100;
const LEGACY_PAGES_PER_READ = 10;
const PAGES_PER_READ = 50;
const TRANSIENT_CODES = new Set(["network_error", "offline", "timeout", "annotation_read_conflict"]);
const BASELINE_PREFIX = "lock-in.catalog-sync.v1";

/** A failure worth retrying once the connection returns. */
export function isTransientSyncError(error) {
  if (error?.code === "invalid_response") return false;
  const status = Number(error?.status);
  return TRANSIENT_CODES.has(error?.code) || status === 429 || status >= 500;
}

/** The server no longer lets this reader write here; stop trying. */
function isAccessError(error) {
  return [401, 403, 404].includes(Number(error?.status));
}

function unavailable(message) {
  return Object.assign(new Error(message), { code: "invalid_response" });
}

/** cyrb53: a compact, stable fingerprint so the baseline stays small. */
export function fingerprint(value) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const annotationPrint = (item) => fingerprint(focusAnnotationSignature(item));
const notePrint = (note) => fingerprint(JSON.stringify(note));
const virtualPrint = (item) => fingerprint(JSON.stringify(item));

/**
 * Three-way merge by id. `base` holds the fingerprints both sides agreed on at
 * the last sync; an id missing from it is new on whichever side holds it.
 * Where both sides changed the same item, this device wins: it is the one in
 * use, and the other change is still on the other device to re-apply.
 * @template {{ id: string }} T
 * @param {{ local: T[], remote: T[], base: Map<string, string>, print: (item: T) => string }} input
 * @returns {{ items: T[], localChanged: boolean }}
 */
export function mergeById({ local, remote, base, print }) {
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  const localIds = new Set(local.map((item) => item.id));
  const items = [];
  let localChanged = false;
  for (const item of local) {
    const other = remoteById.get(item.id);
    const mine = print(item);
    const known = base.get(item.id);
    if (other) {
      const theirs = print(other);
      // Only the other side changed it: take theirs. Equal prints keep this
      // device's richer object (the server drops smoothing, text size, ...).
      if (mine !== theirs && mine === known) { items.push(other); localChanged = true; } else items.push(item);
    } else if (known !== undefined && mine === known) {
      localChanged = true; // Deleted on another device and untouched here.
    } else {
      items.push(item); // New here, or edited here after another device deleted it.
    }
  }
  for (const item of remote) {
    if (localIds.has(item.id)) continue;
    const known = base.get(item.id);
    // Deleted here since the last sync, and not edited elsewhere since: stays deleted.
    if (known !== undefined && known === print(item)) continue;
    items.push(item);
    localChanged = true;
  }
  return { items, localChanged };
}

function readBaseline(storage, key) {
  try {
    const stored = JSON.parse(storage?.getItem(key) || "null");
    return {
      annotations: new Map(Object.entries(stored?.annotations || {})),
      notes: new Map(Object.entries(stored?.notes || {})),
      virtualPages: new Map(Object.entries(stored?.virtualPages || {}).map(([id, print]) => [Number(id), print])),
      virtualAnnotations: new Map(Object.entries(stored?.virtualAnnotations || {}))
    };
  } catch {
    return { annotations: new Map(), notes: new Map(), virtualPages: new Map(), virtualAnnotations: new Map() };
  }
}

/**
 * @param {{ documentId: string, documentVersionId: string, workspaceDocumentId?: string | null, scope?: {edition?: string, view?: string} | null, owner: string, storage?: Storage | null, catalog?: any, focus?: any, idFactory?: () => string }} options
 */
export function createCatalogServerSync({
  documentId,
  documentVersionId,
  // Which of the sheet's PDFs these marks belong to. One version publishes
  // two editions and each of their summaries, so the version alone does not
  // identify the document the reader is marking.
  scope = null,
  // The catalog document whose reader state (notes, last page, zoom) is stored
  // server-side. A Sheet Summary has annotations but no catalog row of its own,
  // so it passes null and syncs its marks alone.
  workspaceDocumentId = documentId,
  owner,
  storage = globalThis.localStorage ?? null,
  catalog = catalogWorkspaceApi,
  focus = focusApi,
  idFactory = generateIdempotencyKey
}) {
  const baselineKey = `${BASELINE_PREFIX}.${String(owner || "anonymous").replace(/[^a-zA-Z0-9_-]/g, "_")}.${documentId}`;
  const hasWorkspace = Boolean(workspaceDocumentId);
  let workspaceRevision = null;
  let collectionRevision = 0;
  let remote = null;
  /** @type {Map<string, string>} annotation id -> fingerprint the server holds */
  const syncedAnnotations = new Map();
  /** @type {Map<string, string>} note id -> fingerprint the server holds */
  let syncedNotes = new Map();
  let syncedVirtualPages = new Map();
  let syncedVirtualAnnotations = new Map();
  let syncedView = null;
  const workspaceSyncKey = { current: null };
  const annotationSyncKey = { current: null };
  let disabled = false;
  let latest = null;
  let inFlight = null;
  let refreshInFlight = null;
  let pending = false;

  function keyFor(slot, payload) {
    const digest = JSON.stringify(payload);
    if (slot.current?.digest !== digest) slot.current = { digest, key: idFactory() };
    return slot.current.key;
  }

  function saveBaseline() {
    try {
      storage?.setItem(baselineKey, JSON.stringify({
        annotations: Object.fromEntries(syncedAnnotations),
        notes: Object.fromEntries(syncedNotes),
        virtualPages: Object.fromEntries(syncedVirtualPages),
        virtualAnnotations: Object.fromEntries(syncedVirtualAnnotations)
      }));
    } catch {
      // Without a baseline the next merge treats both sides as additions, which
      // keeps everything; nothing is lost, a deletion may simply return.
    }
  }

  async function readCollectionPass(pageCount) {
    const annotations = [];
    let revision = null;
    let batchSize = PAGES_PER_READ;
    let first = 1;
    while (first <= pageCount) {
      const pages = Array.from({ length: Math.min(batchSize, pageCount - first + 1) }, (_, index) => first + index);
      const wide = pages.length > LEGACY_PAGES_PER_READ;
      let restart = false;
      for (let page = 1; ; page += 1) {
        let result;
        try {
          result = await focus.getAnnotations(documentVersionId, { pages, page, pageSize: 250, scope, wide });
        } catch (error) {
          // During a rolling deployment an older backend rejects wide batches.
          // Retry the same range, not the next range, with the legacy limit.
          if (!wide || page !== 1 || error?.status !== 400) throw error;
          batchSize = LEGACY_PAGES_PER_READ;
          restart = true;
          break;
        }
        if (revision !== null && revision !== result.collection_revision) return null;
        revision = result.collection_revision;
        annotations.push(...result.results);
        if (!result.next) break;
      }
      if (!restart) first += pages.length;
    }
    return { revision: revision ?? 0, annotations };
  }

  async function readCollection(pageCount) {
    // A concurrent edit can move offsets within a batch or change an earlier
    // batch. A higher revision cannot describe the rows already downloaded.
    const collection = await readCollectionPass(pageCount) ?? await readCollectionPass(pageCount);
    if (collection) return collection;
    throw Object.assign(new Error("Annotations changed while they were loading."), {
      code: "annotation_read_conflict"
    });
  }

  /**
   * Reads what the server holds for this sheet.
   * @param {{ pageCount: number }} options
   */
  async function load({ pageCount }) {
    const workspace = hasWorkspace ? await catalog.get(workspaceDocumentId) : null;
    if (hasWorkspace && (!workspace || typeof workspace.revision !== "number" || !workspace.state || typeof workspace.state !== "object")) {
      throw unavailable("The catalog workspace response was incomplete.");
    }
    const collection = await readCollection(Math.max(1, Math.floor(pageCount) || 1));
    const annotations = collection.annotations.map(focusAnnotationToCatalog).filter(Boolean);
    const notes = Array.isArray(workspace?.state?.notes) ? workspace.state.notes.filter((note) => typeof note?.id === "string") : [];
    const virtualPages = sanitizeVirtualPages(workspace?.state?.virtual_pages);
    const virtualIds = new Set(virtualPages.map((item) => item.id));
    const virtualAnnotations = sanitizeStoredAnnotations(workspace?.state?.virtual_annotations)
      .filter((item) => isVirtualPageKey(item.page) && virtualIds.has(item.page));
    workspaceRevision = workspace ? workspace.revision : 0;
    collectionRevision = collection.revision;
    syncedAnnotations.clear();
    for (const item of annotations) syncedAnnotations.set(item.id, annotationPrint(item));
    syncedNotes = new Map(notes.map((note) => [note.id, notePrint(note)]));
    syncedVirtualPages = new Map(virtualPages.map((item) => [item.id, virtualPrint(item)]));
    syncedVirtualAnnotations = new Map(virtualAnnotations.map((item) => [item.id, virtualPrint(item)]));
    syncedView = JSON.stringify({ view: workspace?.state?.view ?? null, virtualPages, virtualAnnotations });
    lastPushedAnnotations = null;
    remote = { annotations, notes, virtualPages, virtualAnnotations };
  }

  let lastPushedAnnotations = null;

  /**
   * Merges this device's content with the server's copy read by `load`.
   * @param {{ annotations: any[], notes: any[], virtualPages?: any[] }} local
   * @returns {{ annotations: any[], notes: any[], virtualPages: any[], localChanged: boolean }}
   */
  function reconcile(local) {
    if (!remote) return { annotations: local.annotations, notes: local.notes, virtualPages: local.virtualPages || [], localChanged: false };
    const base = readBaseline(storage, baselineKey);
    const deviceOnly = local.annotations.filter((item) => !isVirtualPageKey(item.page) && !isServerSyncableAnnotation(item));
    const annotations = mergeById({
      local: local.annotations.filter(isServerSyncableAnnotation),
      remote: remote.annotations,
      base: base.annotations,
      print: annotationPrint
    });
    const notes = mergeById({ local: local.notes, remote: remote.notes, base: base.notes, print: notePrint });
    const virtualPages = mergeById({ local: sanitizeVirtualPages(local.virtualPages), remote: remote.virtualPages, base: base.virtualPages, print: virtualPrint });
    const validVirtualIds = new Set(virtualPages.items.map((item) => item.id));
    const virtualAnnotations = mergeById({
      local: local.annotations.filter((item) => isVirtualPageKey(item.page)),
      remote: remote.virtualAnnotations,
      base: base.virtualAnnotations,
      print: virtualPrint
    });
    remote = null;
    return {
      annotations: [...annotations.items, ...deviceOnly, ...virtualAnnotations.items.filter((item) => validVirtualIds.has(item.page))],
      notes: notes.items.filter((item) => !isVirtualPageKey(item.page) || validVirtualIds.has(item.page)),
      virtualPages: virtualPages.items,
      localChanged: annotations.localChanged || notes.localChanged || virtualPages.localChanged || virtualAnnotations.localChanged
    };
  }

  async function sendAnnotations(annotations, deletedIds) {
    const expected = collectionRevision;
    const idempotencyKey = keyFor(annotationSyncKey, { expected, annotations, deletedIds });
    const result = await focus.syncAnnotations(documentVersionId, {
      scope,
      expectedCollectionRevision: expected,
      idempotencyKey,
      annotations,
      deletedIds
    });
    if (typeof result?.collection_revision !== "number") throw unavailable("The annotation sync response was incomplete.");
    annotationSyncKey.current = null;
    collectionRevision = result.collection_revision;
  }

  async function pushAnnotations(annotations) {
    if (annotations && annotations === lastPushedAnnotations) return;
    const current = new Map();
    for (const item of annotations || []) if (isServerSyncableAnnotation(item)) current.set(item.id, item);
    const mutations = [];
    for (const [id, item] of current) {
      const print = annotationPrint(item);
      if (syncedAnnotations.get(id) !== print) mutations.push({ id, print, wire: catalogAnnotationToFocus(item) });
    }
    for (const id of syncedAnnotations.keys()) if (!current.has(id)) mutations.push({ id, print: null, wire: null });
    for (let start = 0; start < mutations.length;) {
      // Keep media batches under the request limit, including JSON overhead.
      const batch = [];
      let bytes = 0;
      while (start < mutations.length && batch.length < MAX_SYNC_MUTATIONS) {
        const entry = mutations[start];
        const size = entry.wire ? JSON.stringify(entry.wire).length : 40;
        if (batch.length && bytes + size > 900000) break;
        batch.push(entry);
        bytes += size;
        start++;
      }
      try {
        await sendAnnotations(
          batch.filter((item) => item.wire).map((item) => item.wire),
          batch.filter((item) => !item.wire).map((item) => item.id)
        );
      } catch (error) {
        lastPushedAnnotations = null;
        throw error;
      }
      for (const item of batch) {
        if (item.wire) syncedAnnotations.set(item.id, item.print);
        else syncedAnnotations.delete(item.id);
      }
      saveBaseline();
    }
    // Also when nothing was sent: the merged content now matches the server,
    // and that agreement is the baseline the next merge needs. This only runs
    // from `push`, after the caller has applied the merge locally.
    lastPushedAnnotations = annotations || null;
    saveBaseline();
  }

  async function pushReaderState(snapshot) {
    // Nothing to write for a document the catalog does not carry reader state
    // for; its annotations have already been pushed.
    if (!hasWorkspace) return;
    const notes = Array.isArray(snapshot.notes) ? snapshot.notes : [];
    const view = snapshot.view ? { page: Number(snapshot.view.page) || 1, zoom: Number(snapshot.view.zoom) || 1 } : null;
    const notePrints = new Map(notes.map((note) => [note.id, notePrint(note)]));
    const notesChanged = notePrints.size !== syncedNotes.size || [...notePrints].some(([id, print]) => syncedNotes.get(id) !== print);
    const virtualPages = sanitizeVirtualPages(snapshot.virtualPages);
    const virtualIds = new Set(virtualPages.map((item) => item.id));
    const virtualAnnotations = sanitizeStoredAnnotations(snapshot.annotations)
      .filter((item) => isVirtualPageKey(item.page) && virtualIds.has(item.page));
    const readerPrint = JSON.stringify({ view, virtualPages, virtualAnnotations });
    if (!notesChanged && readerPrint === syncedView) return;
    const state = { savedAt: snapshot.savedAt, view, notes, virtual_pages: virtualPages, virtual_annotations: virtualAnnotations };
    const expected = workspaceRevision;
    const idempotencyKey = keyFor(workspaceSyncKey, { expected, state });
    const result = await catalog.save(workspaceDocumentId, expected, state, idempotencyKey);
    if (typeof result?.revision !== "number") throw unavailable("The catalog workspace response was incomplete.");
    workspaceSyncKey.current = null;
    workspaceRevision = result.revision;
    syncedNotes = notePrints;
    syncedVirtualPages = new Map(virtualPages.map((item) => [item.id, virtualPrint(item)]));
    syncedVirtualAnnotations = new Map(virtualAnnotations.map((item) => [item.id, virtualPrint(item)]));
    syncedView = readerPrint;
    saveBaseline();
  }

  async function drain() {
    while (latest) {
      if (refreshInFlight) await refreshInFlight;
      if (disabled) return { status: "unavailable" };
      const snapshot = latest;
      if (!snapshot) break;
      latest = null;
      try {
        await pushAnnotations(snapshot.annotations);
        await pushReaderState(snapshot);
      } catch (error) {
        // Keep the newest unsent snapshot for the next attempt.
        latest = latest || snapshot;
        if (isAccessError(error)) disabled = true;
        return { status: isTransientSyncError(error) ? "offline" : "failed", error };
      }
    }
    pending = false;
    return { status: "synced" };
  }

  /**
   * Mirrors a local snapshot. Calls made while a sync runs are coalesced into
   * one follow-up push of the newest snapshot.
   * @param {{ savedAt: string, view: any, notes: any[], annotations: any[], virtualPages?: any[] }} snapshot
   */
  function push(snapshot) {
    if (disabled || workspaceRevision === null) return Promise.resolve({ status: "unavailable" });
    latest = snapshot;
    pending = true;
    if (!inFlight) inFlight = drain().finally(() => { inFlight = null; });
    return inFlight;
  }

  /** Re-sends the newest unsent snapshot, for example when the connection returns. */
  function retry() {
    return latest && !inFlight ? push(latest) : Promise.resolve({ status: pending ? "offline" : "synced" });
  }

  /** Check revisions cheaply, downloading full state only when they moved. */
  function refresh({ pageCount, local, getLocal }) {
    if (disabled || workspaceRevision === null) return Promise.resolve({ changed: false, unavailable: true });
    if (refreshInFlight) return refreshInFlight;
    const run = (async () => {
      if (inFlight) await inFlight;
      if (disabled || workspaceRevision === null) return { changed: false, unavailable: true };
      if (!hasWorkspace) {
        // One page is enough to read the collection's revision, which is the only
        // thing that can have moved for an annotations-only document.
        const probe = await focus.getAnnotations(documentVersionId, { pages: [1], page: 1, pageSize: 1, scope });
        if (typeof probe?.collection_revision !== "number") throw unavailable("The Focus annotation response was incomplete.");
        if (probe.collection_revision === collectionRevision) return { changed: false };
        await load({ pageCount });
        return { changed: true, ...reconcile(getLocal ? getLocal() : local) };
      }
      const result = await catalog.probe(workspaceDocumentId);
      if (
        typeof result?.revision !== "number"
        || typeof result?.collection_revision !== "number"
        || typeof result?.document_version_id !== "string"
      ) throw unavailable("The catalog workspace probe was incomplete.");
      if (result.document_version_id !== documentVersionId) {
        return { changed: false, documentChanged: true };
      }
      if (
        result.revision === workspaceRevision
        && result.collection_revision === collectionRevision
      ) return { changed: false };
      await load({ pageCount });
      // Read the editing state after the last await: a stroke, deletion or note
      // made during the download must participate in the three-way merge.
      return { changed: true, ...reconcile(getLocal ? getLocal() : local) };
    })();
    refreshInFlight = run.finally(() => { refreshInFlight = null; });
    return refreshInFlight;
  }

  return {
    load,
    reconcile,
    push,
    retry,
    refresh,
    hasPending: () => pending,
    isLoaded: () => workspaceRevision !== null && !disabled
  };
}
