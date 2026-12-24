import {
  enforceLayerTrust,
  type AdmittedContextItem,
  type ContextItemDraft,
  type ContributionValidity,
  type OmissionRecord,
} from './layers.js';
import { compareCodeUnits } from './prefix-stability.js';

export type ReconciliationAction =
  | 'admit'
  | 'deduplicate'
  | 'reconcile_newer_revision'
  | 'reject_obsolete'
  | 'invalidate_revoked'
  | 'block_or_reconcile_conflict'
  | 'renew_prefix_material_change';

export interface ReconciliationCandidate {
  readonly draft: ContextItemDraft;
  readonly validity: ContributionValidity;
}

export interface ReconciliationActionRecord {
  readonly ref: string;
  readonly action: ReconciliationAction;
  readonly reason?: string;
  readonly affectedDependentRefs?: readonly string[];
}

export interface ReconciliationPlan {
  readonly actions: readonly ReconciliationActionRecord[];
  readonly toInsert: readonly ContextItemDraft[];
  readonly toUpdate: readonly ContextItemDraft[];
  readonly toDeleteItemIds: readonly string[];
  readonly keepExisting: readonly AdmittedContextItem[];
  readonly omissions: readonly OmissionRecord[];
  readonly prefixRenewed: boolean;
  readonly prefixRenewalReason: string | null;
  readonly blockedReason: 'revoked_required_l0' | 'revision_conflict_required' | null;
}

const INT_REV_RE = /^v?(\d+)$/;
const SEMVER_REV_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const GIT_CLEAN_REV_RE = /^git:([0-9a-f]{40})$/;
const GIT_DIRTY_REV_RE = /^git:([0-9a-f]{40})\+dirty:([0-9a-f]{12})$/;
const FS_REV_RE = /^fs:([0-9a-f]{12})$/;

export type SourceRevisionComparator = (a: string, b: string) => -1 | 0 | 1 | null;

export type ParsedCtxGitRevision =
  | { readonly kind: 'git_clean'; readonly sha: string }
  | { readonly kind: 'git_dirty'; readonly sha: string; readonly dirtyHash: string }
  | { readonly kind: 'fs'; readonly contentHash: string };

export interface GitRevisionAncestry {
  /** Predicado puro pré-resolvido pelo adapter (ex.: git merge-base --is-ancestor). */
  readonly isAncestor?: ((ancestorSha: string, descendantSha: string) => boolean) | undefined;
  /** Revisão observada diretamente no working tree atual durante este turno. */
  readonly observedFreshRevision?: string | undefined;
}

export function parseCtxGitRevision(revision: string): ParsedCtxGitRevision | null {
  const clean = GIT_CLEAN_REV_RE.exec(revision);
  if (clean?.[1]) {
    return { kind: 'git_clean', sha: clean[1] };
  }
  const dirty = GIT_DIRTY_REV_RE.exec(revision);
  if (dirty?.[1] && dirty[2]) {
    return { kind: 'git_dirty', sha: dirty[1], dirtyHash: dirty[2] };
  }
  const fsRev = FS_REV_RE.exec(revision);
  if (fsRev?.[1]) {
    return { kind: 'fs', contentHash: fsRev[1] };
  }
  return null;
}

export function compareCtxGitRevisions(
  a: string,
  b: string,
  ancestry: GitRevisionAncestry = {},
): -1 | 0 | 1 | null {
  if (a === b) return 0;

  const parsedA = parseCtxGitRevision(a);
  const parsedB = parseCtxGitRevision(b);
  if (parsedA === null || parsedB === null) {
    return compareSourceRevisions(a, b);
  }

  if (parsedA.kind !== 'fs' && parsedB.kind !== 'fs') {
    if (parsedA.sha === parsedB.sha) {
      if (parsedA.kind === 'git_clean' && parsedB.kind === 'git_dirty') return -1;
      if (parsedA.kind === 'git_dirty' && parsedB.kind === 'git_clean') return 1;
      if (ancestry.observedFreshRevision === a) return 1;
      if (ancestry.observedFreshRevision === b) return -1;
      return null;
    }

    if (ancestry.isAncestor?.(parsedA.sha, parsedB.sha)) return -1;
    if (ancestry.isAncestor?.(parsedB.sha, parsedA.sha)) return 1;
    return null;
  }

  if (ancestry.observedFreshRevision === a) return 1;
  if (ancestry.observedFreshRevision === b) return -1;
  return null;
}

export function createCtxGitRevisionComparator(
  ancestry: GitRevisionAncestry = {},
): SourceRevisionComparator {
  return (a: string, b: string) => compareCtxGitRevisions(a, b, ancestry);
}

/**
 * Compara revisões de origem de forma determinística (sem localeCompare):
 * 1. Inteiros ou prefixados v<N>
 * 2. SemVer (major, minor, patch)
 * 3. Igualdade literal
 * 4. Timestamp ISO-8601 UTC válido
 * 5. Caso contrário: null (não ordenável -> conflito se digest divergir).
 */
export function compareSourceRevisions(a: string, b: string): -1 | 0 | 1 | null {
  if (a === b) return 0;

  const intA = INT_REV_RE.exec(a);
  const intB = INT_REV_RE.exec(b);
  if (intA?.[1] !== undefined && intB?.[1] !== undefined) {
    const valA = BigInt(intA[1]);
    const valB = BigInt(intB[1]);
    return valA < valB ? -1 : valA > valB ? 1 : 0;
  }

  const semA = SEMVER_REV_RE.exec(a);
  const semB = SEMVER_REV_RE.exec(b);
  if (
    semA?.[1] !== undefined &&
    semA[2] !== undefined &&
    semA[3] !== undefined &&
    semB?.[1] !== undefined &&
    semB[2] !== undefined &&
    semB[3] !== undefined
  ) {
    const partsA = [BigInt(semA[1]), BigInt(semA[2]), BigInt(semA[3])] as const;
    const partsB = [BigInt(semB[1]), BigInt(semB[2]), BigInt(semB[3])] as const;
    for (let i = 0; i < 3; i += 1) {
      const pa = partsA[i] as bigint;
      const pb = partsB[i] as bigint;
      if (pa < pb) return -1;
      if (pa > pb) return 1;
    }
    return 0;
  }

  if (ISO_TS_RE.test(a) && ISO_TS_RE.test(b)) {
    const msA = Date.parse(a);
    const msB = Date.parse(b);
    if (Number.isFinite(msA) && Number.isFinite(msB)) {
      return msA < msB ? -1 : msA > msB ? 1 : 0;
    }
  }

  return null;
}

function isPrefixLayer(layer: ContextItemDraft['layer']): boolean {
  return layer === 'L0' || layer === 'L1';
}

function sortCandidates(candidates: readonly ReconciliationCandidate[]): ReconciliationCandidate[] {
  return [...candidates].sort((a, b) => {
    const byRef = compareCodeUnits(a.draft.ref, b.draft.ref);
    if (byRef !== 0) return byRef;
    const byId = compareCodeUnits(a.draft.item_id, b.draft.item_id);
    if (byId !== 0) return byId;
    const byRev = compareCodeUnits(a.draft.source_revision, b.draft.source_revision);
    if (byRev !== 0) return byRev;
    return compareCodeUnits(a.draft.digest, b.draft.digest);
  });
}

function collectTransitiveDependents(
  seedRefs: readonly string[],
  reverseDeps: ReadonlyMap<string, readonly string[]>,
): string[] {
  const seedSet = new Set(seedRefs);
  const visited = new Set<string>(seedRefs);
  const queue: string[] = [...seedRefs];
  const dependents: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift() as string;
    const direct = reverseDeps.get(current) ?? [];
    for (const depRef of direct) {
      if (visited.has(depRef)) continue;
      visited.add(depRef);
      if (!seedSet.has(depRef)) {
        dependents.push(depRef);
      }
      queue.push(depRef);
    }
  }

  dependents.sort(compareCodeUnits);
  return dependents;
}

function restoreUriOf(draft: Pick<ContextItemDraft, 'producer' | 'ref' | 'source_revision'>): string {
  return `${draft.producer}:${draft.ref}@${draft.source_revision}`;
}

export interface ReconcileContextItemsInput {
  readonly existingItems: readonly AdmittedContextItem[];
  readonly candidates: readonly ReconciliationCandidate[];
  readonly requiredRefs: readonly string[];
  readonly compareRevisions?: SourceRevisionComparator | undefined;
}

export function reconcileContextItems(input: ReconcileContextItemsInput): ReconciliationPlan {
  const compareRev = input.compareRevisions ?? compareSourceRevisions;
  const requiredSet = new Set(input.requiredRefs);
  const existingByRef = new Map<string, AdmittedContextItem>();
  for (const item of input.existingItems) {
    existingByRef.set(item.ref, item);
  }

  const actions: ReconciliationActionRecord[] = [];
  const omissions: OmissionRecord[] = [];
  const toInsert: ContextItemDraft[] = [];
  const toUpdate: ContextItemDraft[] = [];
  const deleteItemIdSet = new Set<string>();
  const keepExistingByRef = new Map<string, AdmittedContextItem>(existingByRef);

  const revokedRefs = new Set<string>();
  const updatedRefs = new Set<string>();

  let prefixRenewed = false;
  let prefixRenewalReason: string | null = null;
  let blockedReason: 'revoked_required_l0' | 'revision_conflict_required' | null = null;

  const setBlocked = (reason: 'revoked_required_l0' | 'revision_conflict_required'): void => {
    // revoked_required_l0 tem precedência máxima sobre revision_conflict_required.
    if (blockedReason === null || reason === 'revoked_required_l0') {
      blockedReason = reason;
    }
  };

  const markPrefixRenewed = (ref: string): void => {
    prefixRenewed = true;
    if (prefixRenewalReason === null) {
      prefixRenewalReason = 'prefix_renewed_material_change';
    }
    actions.push({
      ref,
      action: 'renew_prefix_material_change',
      reason: 'prefix_renewed_material_change',
    });
    omissions.push({
      ref,
      reason: 'prefix_renewed_material_change',
      restore_uri: `prefix:renew:${ref}`,
    });
  };

  // Agrupa candidatos por ref em ordem determinística.
  const candidatesByRef = new Map<string, ReconciliationCandidate[]>();
  for (const candidate of sortCandidates(input.candidates)) {
    const bucket = candidatesByRef.get(candidate.draft.ref);
    if (bucket) {
      bucket.push(candidate);
    } else {
      candidatesByRef.set(candidate.draft.ref, [candidate]);
    }
  }

  const sortedRefs = [...candidatesByRef.keys()].sort(compareCodeUnits);
  const selectedNewByRef = new Map<string, ContextItemDraft>();
  const selectedUpdateByRef = new Map<string, ContextItemDraft>();

  for (const ref of sortedRefs) {
    const group = candidatesByRef.get(ref) as ReconciliationCandidate[];
    const existing = existingByRef.get(ref);

    // 1. Revogação tem precedência para qualquer revisão igual, mais nova ou não ordenável.
    const revokedCandidates = group.filter((c) => c.validity === 'revoked');
    if (revokedCandidates.length > 0) {
      let revocationApplies = existing === undefined;
      let chosenRevoked = revokedCandidates[0] as ReconciliationCandidate;
      for (const revCand of revokedCandidates) {
        if (!existing) {
          chosenRevoked = revCand;
          revocationApplies = true;
          break;
        }
        const cmp = compareRev(revCand.draft.source_revision, existing.source_revision);
        if (cmp === null || cmp >= 0) {
          chosenRevoked = revCand;
          revocationApplies = true;
        }
      }

      if (revocationApplies) {
        revokedRefs.add(ref);
        actions.push({
          ref,
          action: 'invalidate_revoked',
          reason: 'revoked_contribution',
        });
        omissions.push({
          ref,
          reason: 'revoked_contribution',
          restore_uri: `${ref}@${chosenRevoked.draft.source_revision}`,
        });
        if (existing) {
          deleteItemIdSet.add(existing.item_id);
          keepExistingByRef.delete(ref);
          if (existing.layer === 'L0' || requiredSet.has(ref)) {
            setBlocked('revoked_required_l0');
          } else if (isPrefixLayer(existing.layer)) {
            markPrefixRenewed(ref);
          }
        } else if (chosenRevoked.draft.layer === 'L0' || requiredSet.has(ref)) {
          setBlocked('revoked_required_l0');
        }
        continue;
      }

      // Revogação estritamente obsoleta em relação à revisão persistida mais recente.
      actions.push({
        ref,
        action: 'reject_obsolete',
        reason: 'obsolete_revision',
      });
      omissions.push({
        ref,
        reason: 'obsolete_revision',
        restore_uri: restoreUriOf(chosenRevoked.draft),
      });
    }

    // 2. Filtra candidatos válidos por invariante de confiança L0.
    const validCandidates: ContextItemDraft[] = [];
    for (const cand of group) {
      if (cand.validity === 'revoked') continue;
      const trustCheck = enforceLayerTrust(cand.draft);
      if (!trustCheck.allowed) {
        omissions.push(trustCheck.omission);
        continue;
      }
      validCandidates.push(cand.draft);
    }

    if (validCandidates.length === 0) {
      continue;
    }

    // 3. Reduz múltiplos candidatos válidos para a mesma ref deterministicamente.
    let winner: ContextItemDraft = validCandidates[0] as ContextItemDraft;
    let intraBatchConflict = false;
    let conflictCandidate: ContextItemDraft | null = null;

    for (let i = 1; i < validCandidates.length; i += 1) {
      const next = validCandidates[i] as ContextItemDraft;
      const cmp = compareRev(next.source_revision, winner.source_revision);
      if (cmp === 0) {
        if (next.digest !== winner.digest) {
          intraBatchConflict = true;
          conflictCandidate = next;
        }
        continue;
      }
      if (cmp === null) {
        if (next.digest !== winner.digest) {
          intraBatchConflict = true;
          conflictCandidate = next;
        }
        continue;
      }
      if (cmp > 0) {
        winner = next;
        intraBatchConflict = false;
        conflictCandidate = null;
      }
      // cmp < 0: descarta obsoleto no próprio lote.
    }

    if (intraBatchConflict && conflictCandidate !== null) {
      actions.push({
        ref,
        action: 'block_or_reconcile_conflict',
        reason: 'revision_conflict',
      });
      omissions.push({
        ref,
        reason: 'revision_conflict',
        restore_uri: restoreUriOf(conflictCandidate),
      });
      if (
        existing?.layer === 'L0' ||
        winner.layer === 'L0' ||
        conflictCandidate.layer === 'L0' ||
        requiredSet.has(ref)
      ) {
        setBlocked('revision_conflict_required');
      }
      continue;
    }

    // 4. Novo item (ref ausente em existingItems).
    if (!existing) {
      selectedNewByRef.set(ref, winner);
      actions.push({ ref, action: 'admit' });
      continue;
    }

    // 5. Reconciliação contra item persistido.
    const cmp = compareRev(winner.source_revision, existing.source_revision);
    if (cmp === 0) {
      if (winner.digest === existing.digest) {
        actions.push({ ref, action: 'deduplicate' });
      } else {
        // Mesma revisão com digest divergente: jamais sobrescrever silenciosamente.
        actions.push({
          ref,
          action: 'block_or_reconcile_conflict',
          reason: 'revision_conflict',
        });
        omissions.push({
          ref,
          reason: 'revision_conflict',
          restore_uri: restoreUriOf(winner),
        });
        if (existing.layer === 'L0' || winner.layer === 'L0' || requiredSet.has(ref)) {
          setBlocked('revision_conflict_required');
        }
      }
      continue;
    }

    if (cmp === null) {
      actions.push({
        ref,
        action: 'block_or_reconcile_conflict',
        reason: 'revision_conflict',
      });
      omissions.push({
        ref,
        reason: 'revision_conflict',
        restore_uri: restoreUriOf(winner),
      });
      if (existing.layer === 'L0' || winner.layer === 'L0' || requiredSet.has(ref)) {
        setBlocked('revision_conflict_required');
      }
      continue;
    }

    if (cmp < 0) {
      actions.push({
        ref,
        action: 'reject_obsolete',
        reason: 'obsolete_revision',
      });
      omissions.push({
        ref,
        reason: 'obsolete_revision',
        restore_uri: restoreUriOf(winner),
      });
      continue;
    }

    // cmp > 0: revisão válida estritamente mais nova.
    // Requisito selado L0 não pode ser rebaixado silenciosamente para camada inferior.
    if (existing.layer === 'L0' && winner.layer !== 'L0') {
      actions.push({
        ref,
        action: 'block_or_reconcile_conflict',
        reason: 'revision_conflict',
      });
      omissions.push({
        ref,
        reason: 'revision_conflict',
        restore_uri: restoreUriOf(winner),
      });
      setBlocked('revision_conflict_required');
      continue;
    }

    updatedRefs.add(ref);
    selectedUpdateByRef.set(ref, winner);
    keepExistingByRef.delete(ref);
    actions.push({ ref, action: 'reconcile_newer_revision' });

    if (isPrefixLayer(existing.layer) || isPrefixLayer(winner.layer)) {
      markPrefixRenewed(ref);
    }
  }

  // 6. Grafo reverso de dependências sobre itens persistidos + novos candidatos.
  const reverseDeps = new Map<string, string[]>();
  const addReverseEdge = (parentRef: string, dependentRef: string): void => {
    const list = reverseDeps.get(parentRef);
    if (list) {
      if (!list.includes(dependentRef)) list.push(dependentRef);
    } else {
      reverseDeps.set(parentRef, [dependentRef]);
    }
  };

  for (const item of input.existingItems) {
    for (const dep of item.depends_on_refs ?? []) {
      addReverseEdge(dep, item.ref);
    }
  }
  for (const draft of selectedNewByRef.values()) {
    for (const dep of draft.depends_on_refs ?? []) {
      addReverseEdge(dep, draft.ref);
    }
  }
  for (const draft of selectedUpdateByRef.values()) {
    for (const dep of draft.depends_on_refs ?? []) {
      addReverseEdge(dep, draft.ref);
    }
  }

  // 7. Invalidação transitiva de dependentes por revogação (sempre vence).
  if (revokedRefs.size > 0) {
    const revokedDependents = collectTransitiveDependents([...revokedRefs], reverseDeps);
    for (const depRef of revokedDependents) {
      if (revokedRefs.has(depRef)) continue;
      // Remove novo candidato ou update pendente cuja dependência foi revogada.
      selectedNewByRef.delete(depRef);
      selectedUpdateByRef.delete(depRef);
      updatedRefs.delete(depRef);

      const existingDep = existingByRef.get(depRef);
      if (existingDep) {
        deleteItemIdSet.add(existingDep.item_id);
        keepExistingByRef.delete(depRef);
        omissions.push({
          ref: depRef,
          reason: 'dependency_invalidated',
          restore_uri: restoreUriOf(existingDep),
        });
        actions.push({
          ref: depRef,
          action: 'invalidate_revoked',
          reason: 'dependency_invalidated',
          affectedDependentRefs: [depRef],
        });
        if (existingDep.layer === 'L0' || requiredSet.has(depRef)) {
          setBlocked('revoked_required_l0');
        } else if (isPrefixLayer(existingDep.layer)) {
          markPrefixRenewed(depRef);
        }
      } else {
        omissions.push({
          ref: depRef,
          reason: 'dependency_invalidated',
          restore_uri: `dependency:${depRef}`,
        });
        actions.push({
          ref: depRef,
          action: 'invalidate_revoked',
          reason: 'dependency_invalidated',
        });
        if (requiredSet.has(depRef)) {
          setBlocked('revoked_required_l0');
        }
      }
    }
  }

  // 8. Invalidação transitiva de dependentes persistidos quando o pai sofre reconcile_newer_revision.
  if (updatedRefs.size > 0) {
    const updatedDependents = collectTransitiveDependents([...updatedRefs], reverseDeps);
    for (const depRef of updatedDependents) {
      // Se o dependente também foi reconciliado neste turno ou já foi revogado, preserva sua reconciliação.
      if (revokedRefs.has(depRef) || updatedRefs.has(depRef)) continue;
      const existingDep = existingByRef.get(depRef);
      if (!existingDep) continue;
      deleteItemIdSet.add(existingDep.item_id);
      keepExistingByRef.delete(depRef);
      omissions.push({
        ref: depRef,
        reason: 'dependency_invalidated',
        restore_uri: restoreUriOf(existingDep),
      });
      actions.push({
        ref: depRef,
        action: 'invalidate_revoked',
        reason: 'dependency_invalidated',
      });
      if (existingDep.layer === 'L0' || requiredSet.has(depRef)) {
        setBlocked('revoked_required_l0');
      } else if (isPrefixLayer(existingDep.layer)) {
        markPrefixRenewed(depRef);
      }
    }
  }

  for (const ref of [...selectedNewByRef.keys()].sort(compareCodeUnits)) {
    const draft = selectedNewByRef.get(ref);
    if (draft) toInsert.push(draft);
  }
  for (const ref of [...selectedUpdateByRef.keys()].sort(compareCodeUnits)) {
    const draft = selectedUpdateByRef.get(ref);
    if (draft) toUpdate.push(draft);
  }

  const keepExisting = [...keepExistingByRef.values()].sort(
    (a, b) =>
      compareCodeUnits(a.layer, b.layer) ||
      a.position - b.position ||
      compareCodeUnits(a.item_id, b.item_id),
  );

  const toDeleteItemIds = [...deleteItemIdSet].sort(compareCodeUnits);

  return {
    actions,
    toInsert,
    toUpdate,
    toDeleteItemIds,
    keepExisting,
    omissions,
    prefixRenewed,
    prefixRenewalReason,
    blockedReason,
  };
}
