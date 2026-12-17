import type { ConversationSourceScope } from "./conversation-sources.ts";
import type { createWikiReviewRefs } from "./wiki-review.ts";
import type { createWikiHttp } from "../runtime/wiki-http.ts";
import type { Hono, MiddlewareHandler } from "hono";
import type { AuthSession } from "./auth.ts";
import type { WebServerConfig, RunningWebServer } from "./server.ts";

export type WebEnv = { Variables: { authSession: AuthSession } };
export type WebApp = Hono<WebEnv>;

export function routerDestination(config: WebServerConfig) {
  return (principalId: string, slotName = "router") => {
    const slot = config.host.config.modelSlots.find((entry) => entry.slotName === slotName &&
      (entry.pool ?? "prod") === "prod" && entry.outboundAuthorized);
    if (!slot) return null;
    const { provider, modelId, baseUrl } = slot;
    return { principalId, scopeId: config.host.config.defaultScopeId ?? "scope:default", provider, modelId, baseUrl: baseUrl.replace(/\/+$/, "") };
  };
}

export interface RouteServices {
  config: WebServerConfig;
  nowFn: () => number;
  projectionHub: RunningWebServer["projectionHub"];
  workflowEnabled: boolean;
  conversationManagement: boolean;
  verifyActiveEpochConversationAccess: (id: string, principalId: string) => boolean;
  countRevokedSourcesForConversation: (scope: ConversationSourceScope) => number;
  canManageSettings: (principalId: string) => boolean;
  checkOperatorSettings: MiddlewareHandler<WebEnv>;
  activeRouterDestination: ReturnType<typeof routerDestination>;
  defaultPrincipalId: string;
  cookieName: string;
  wikiHttp: ReturnType<typeof createWikiHttp>;
  reviewRefs: ReturnType<typeof createWikiReviewRefs>;
  todoStreams: Map<() => void, string>;
  memoryScope: string;
  stageThreeMemory: boolean;
  isMemoryClosing: () => boolean;
  verifyConversationAccess: (epoch: string, id: string, principalId: string) => boolean;
  isWebClosing: () => boolean;
}
