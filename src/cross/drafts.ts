/**
 * 跨站办理草稿存储：按单号持久化“说明 + 目标位”。
 * 后退（hashchange）、刷新（整页重载）、书签直开（新文档导航）后都能同步恢复，
 * 不依赖 React 内存状态，因此 300ms 内即可恢复可操作。
 */
import type { CrossDraft } from './types';

const DRAFT_KEY = 'cross-drafts-v1';

type Listener = () => void;

function loadDrafts(): Record<string, CrossDraft> {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CrossDraft>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

class DraftStore {
  private drafts: Record<string, CrossDraft> = loadDrafts();
  private listeners = new Set<Listener>();

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** useSyncExternalStore 快照：变更时替换顶层引用。 */
  getSnapshot = (): Record<string, CrossDraft> => this.drafts;

  get(orderId: string): CrossDraft | undefined {
    return this.drafts[orderId];
  }

  all(): Record<string, CrossDraft> {
    return this.drafts;
  }

  upsert(draft: CrossDraft): void {
    this.drafts = { ...this.drafts, [draft.orderId]: draft };
    this.persist();
    this.listeners.forEach((fn) => fn());
  }

  patch(orderId: string, patch: Partial<Omit<CrossDraft, 'orderId'>>): CrossDraft {
    const prev = this.drafts[orderId];
    const next: CrossDraft = {
      orderId,
      note: prev?.note ?? '',
      targetStationId: prev?.targetStationId ?? null,
      targetSlotId: prev?.targetSlotId ?? null,
      updatedAt: Date.now(),
      ...patch,
    };
    this.upsert(next);
    return next;
  }

  clear(): void {
    this.drafts = {};
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
    this.listeners.forEach((fn) => fn());
  }

  private persist(): void {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(this.drafts));
    } catch {
      /* 存储不可用时仅保留内存态 */
    }
  }
}

export const draftStore = new DraftStore();
