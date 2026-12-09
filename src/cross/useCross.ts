import { useSyncExternalStore } from 'react';
import { useLang } from '../state/store';
import { crossEngine, draftStore } from './engine';
import { crossTranslate, type CrossStringKey } from './crossStrings';
import type { CrossLang, CrossSnapshot } from './types';

/** 订阅跨站权威快照（车位 / 车辆 / 订单 / 历史）。 */
export function useCrossSnapshot(): CrossSnapshot {
  return useSyncExternalStore(crossEngine.subscribe, crossEngine.getSnapshot);
}

/** 订阅按单号持久化的办理草稿。 */
export function useDrafts(): Record<string, import('./types').CrossDraft> {
  return useSyncExternalStore(draftStore.subscribe, draftStore.getSnapshot);
}

/** 跨站模块双语翻译（跟随全局语言；本任务编排以中文为主）。 */
export function useCrossT(): (key: CrossStringKey, vars?: Record<string, string | number>) => string {
  const { lang } = useLang();
  return (key, vars) => crossTranslate(lang as CrossLang, key, vars);
}

export { crossEngine, draftStore };
