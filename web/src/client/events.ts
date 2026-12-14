const appEventTypes = [
  "cognitive_snapshot", "cognitive_item_updated", "wiki_proposal_created", "wiki_proposal_updated",
  "radar_briefing_updated", "sentinel_alert", "memory_updated", "research_updated", "watch_updated", "open", "error",
] as const;

export type AppEvent = typeof appEventTypes[number];
type AppEventData = { id?: string; scopeId?: string };

const listeners = new EventTarget();

export function forwardAppEvents(source: EventSource) {
  for (const type of appEventTypes) {
    source.addEventListener(type, (event) => {
      const detail = event instanceof MessageEvent && type !== "research_updated" && type !== "watch_updated" && event.data
        ? JSON.parse(event.data) as AppEventData : {};
      listeners.dispatchEvent(new CustomEvent(type, { detail }));
    });
  }
}

export function subscribeAppEvents(types: readonly AppEvent[], callback: (data: AppEventData) => void) {
  const listener = (event: Event) => callback((event as CustomEvent<AppEventData>).detail);
  for (const type of types) listeners.addEventListener(type, listener);
  return () => {
    for (const type of types) listeners.removeEventListener(type, listener);
  };
}
