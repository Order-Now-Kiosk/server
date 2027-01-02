import createClient from "openapi-fetch";
import type { paths, components } from "./schema";
import { create } from "zustand";
import { QueryClient, useQuery, useMutation } from "@tanstack/react-query";

export type Model = components["schemas"];
export type SettingsData = Model["StoreSettings"];
export class ProfileError extends Error {
  constructor(
    readonly fields: { field?: string; message: string }[],
    readonly conflict: boolean,
  ) {
    super(
      conflict
        ? "다른 곳에서 매장 정보를 바꿨어요. 최신 정보를 확인해 주세요."
        : "입력한 내용을 다시 확인해 주세요.",
    );
  }
}
export class AiKeyRequired extends Error {}
export class RefundClosed extends Error {
  constructor() {
    super("영업일이 지나서 여기서는 환불할 수 없어요.");
  }
}
export type Membership = Model["Me"]["memberships"][number];
type Session = {
  token: string;
  stores: Membership[];
  current?: Membership;
  set: (s: Partial<Session>) => void;
};
export const session = create<Session>((set) => ({
  token: "",
  stores: [],
  set,
}));
export const queries = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 5000, refetchInterval: 30000 },
    mutations: { retry: false },
  },
});
let timer: ReturnType<typeof setTimeout>;
export function scheduleRefresh(tokens: Model["Tokens"]) {
  clearTimeout(timer);
  if (!tokens.refreshToken) return;
  timer = setTimeout(
    async () => {
      if (session.getState().token !== tokens.accessToken) return;
      try {
        const result = await unwrap(
          http.POST("/v1/auth/refresh", {
            params: { header: client },
            body: { refreshToken: tokens.refreshToken! },
          }),
        );
        if (session.getState().token !== tokens.accessToken) return;
        session.setState({ token: result.accessToken });
        scheduleRefresh(result);
      } catch {
        if (session.getState().token === tokens.accessToken) logout();
      }
    },
    Math.max(5000, Date.parse(tokens.expiresAt) - Date.now() - 60000),
  );
}
export function logout() {
  clearTimeout(timer);
  session.setState({ token: "", stores: [], current: undefined });
  queries.clear();
}
const http = createClient<paths>();
http.use({
  onRequest({ request }) {
    const t = session.getState().token;
    if (t) request.headers.set("Authorization", "Bearer " + t);
    return new Request(request, { cache: "no-store" });
  },
  async onResponse({ response, request }) {
    if (response.status === 401) {
      const body = await response
        .clone()
        .json()
        .catch(() => null);
      if (body?.code === "PIN_REJECTED") return;
    }
    if (
      response.status === 401 &&
      request.headers.get("Authorization") ===
        "Bearer " + session.getState().token
    )
      logout();
  },
});
export class PinError extends Error {
  constructor(readonly seconds = 0) {
    super(
      seconds
        ? "PIN 입력이 잠겼어요. 잠시 후 다시 시도해 주세요."
        : "직원 PIN이 일치하지 않아요. 다시 확인해 주세요.",
    );
  }
}
export type RefundBody =
  paths["/v1/orders/{orderId}/refunds"]["post"]["requestBody"]["content"]["application/json"];
const client = { "X-Client": "manager/1.0.0" };
const write = () => ({ ...client, "Idempotency-Key": crypto.randomUUID() });
const version = (n: number) => ({ ...write(), "If-Match": String(n) });
async function unwrap<T>(
  promise: Promise<{ response: Response; data?: T; error?: unknown }>,
): Promise<T> {
  const { data, error, response } = await promise;
  if (!response.ok) {
    const e = error as {
      message?: string;
      code?: string;
      retryAfterSec?: number;
      errors?: { field?: string; message: string }[];
    };
    if (e?.code === "AI_KEY_REQUIRED")
      throw new AiKeyRequired(
        e.errors?.[0]?.message || "사용할 수 있는 AI 키가 없어요.",
      );
    if (e?.errors?.[0]?.field === "key") throw Error(e.errors[0].message);
    if (e?.code === "REFUND_CLOSED") throw new RefundClosed();
    if (e?.code === "PIN_REJECTED") throw new PinError(e.retryAfterSec);
    throw Error(
      (response.status === 409 && e?.code !== "LABEL_CONFLICT") ||
        e?.code === "DRAFT_CHANGED"
        ? "다른 곳에서 바뀌었어요. 최신 내용을 다시 확인해 주세요."
        : e?.errors
            ?.map((x) => (x.field ? x.field + " · " : "") + x.message)
            .join("\n") ||
            e?.message ||
            "서버 요청 실패 (" + response.status + ")",
    );
  }
  return data as T;
}
export const login = (phone: string) =>
  unwrap(
    http.POST("/v1/auth/phone", {
      params: { header: write() },
      body: { phone },
    }),
  );
export const verify = (challengeId: string, code: string) =>
  unwrap(
    http.POST("/v1/auth/phone/verify", {
      params: { header: write() },
      body: { challengeId, code },
    }),
  );
export type StaffInput =
  paths["/v1/stores/{storeId}/staff"]["post"]["requestBody"]["content"]["application/json"];
export type StaffChange =
  paths["/v1/staff/{staffId}"]["patch"]["requestBody"]["content"]["application/json"];
export function api(storeId: string) {
  const path = { storeId },
    params = { path, header: client };
  const device = (deviceId: string) => ({
    path: { deviceId },
    header: write(),
  });
  return {
    profile: () => unwrap(http.GET("/v1/stores/{storeId}/profile", { params })),
    accepting: () =>
      unwrap(http.GET("/v1/stores/{storeId}/accepting", { params })),
    saveProfile: async (body: Model["StoreProfile"]) => {
      const result = await http.PUT("/v1/stores/{storeId}/profile", {
        params: { path, header: version(body.revision) },
        body,
      });
      const e = result.error as
        | { code?: string; errors?: { field?: string; message: string }[] }
        | undefined;
      if (e?.code === "INVALID_REQUEST" || e?.code === "DRAFT_CHANGED")
        throw new ProfileError(e.errors ?? [], e.code === "DRAFT_CHANGED");
      return unwrap<Model["StoreProfile"]>(Promise.resolve(result));
    },
    aiKey: () => unwrap(http.GET("/v1/stores/{storeId}/ai-key", { params })),
    saveAiKey: (key: string | null) =>
      unwrap(
        http.PUT("/v1/stores/{storeId}/ai-key", {
          params: { path, header: write() },
          body: { key },
        }),
      ),
    suggestAliases: (
      body: paths["/v1/stores/{storeId}/aliases/suggest"]["post"]["requestBody"]["content"]["application/json"],
      signal: AbortSignal,
    ) =>
      unwrap(
        http.POST("/v1/stores/{storeId}/aliases/suggest", {
          params: { path, header: write() },
          body,
          signal,
        }),
      ),
    easyNames: () =>
      unwrap(http.GET("/v1/stores/{storeId}/easy-names", { params })),
    saveName: (entry: Model["EasyLabel"], label: string | null) =>
      unwrap(
        http.PUT("/v1/stores/{storeId}/easy-names/{targetKey}", {
          params: {
            path: { storeId, targetKey: entry.sourceKey },
            header: version(entry.revision),
          },
          body: { label },
        }),
      ),
    importItems: (body: string, dryRun: boolean) =>
      unwrap(
        http.POST("/v1/stores/{storeId}/items/import", {
          params: { path, query: { dryRun }, header: write() },
          headers: { "Content-Type": "text/csv" },
          body,
          bodySerializer: (text) => text,
        }),
      ),
    staff: () => unwrap(http.GET("/v1/stores/{storeId}/staff", { params })),
    addStaff: (body: StaffInput) =>
      unwrap(
        http.POST("/v1/stores/{storeId}/staff", {
          params: { path, header: write() },
          body,
        }),
      ),
    updateStaff: (staffId: string, body: StaffChange) =>
      unwrap(
        http.PATCH("/v1/staff/{staffId}", {
          params: { path: { staffId }, header: write() },
          body,
        }),
      ),
    startPhoto: (
      body: paths["/v1/stores/{storeId}/photos"]["post"]["requestBody"]["content"]["application/json"],
      signal: AbortSignal,
    ) =>
      unwrap(
        http.POST("/v1/stores/{storeId}/photos", {
          body,
          params: { path, header: write() },
          signal,
        }),
      ),
    finishPhoto: (photoId: string, signal: AbortSignal) =>
      unwrap(
        http.POST("/v1/photos/{photoId}/complete", {
          params: { path: { photoId }, header: write() },
          signal,
        }),
      ),
    photo: (photoId: string, signal: AbortSignal) =>
      unwrap(
        http.GET("/v1/photos/{photoId}", {
          params: { path: { photoId }, header: client },
          signal,
        }),
      ),
    settings: () =>
      unwrap<SettingsData>(
        http.GET("/v1/stores/{storeId}/settings", { params }),
      ),
    saveSettings: (body: SettingsData) =>
      unwrap(
        http.PUT("/v1/stores/{storeId}/settings", {
          params: { path, header: version(body.revision) },
          body,
        }),
      ),
    stock: () => unwrap(http.GET("/v1/stores/{storeId}/stock", { params })),
    stockChange: (targetKey: string, soldOut: boolean) =>
      unwrap(
        http.PUT("/v1/stores/{storeId}/stock/{targetKey}", {
          params: { path: { storeId, targetKey }, header: write() },
          body: { soldOut },
        }),
      ),
    catalog: () => unwrap(http.GET("/v1/stores/{storeId}/catalog", { params })),
    draft: () =>
      unwrap(http.GET("/v1/stores/{storeId}/catalog-draft", { params })),
    item: (body: Model["Item"], rev: number) =>
      unwrap(
        http.PUT("/v1/stores/{storeId}/items/{itemId}", {
          params: {
            path: { storeId, itemId: body.itemId },
            header: version(rev),
          },
          body,
        }),
      ),
    group: (body: Model["OptionGroup"], rev: number) =>
      unwrap(
        http.PUT("/v1/stores/{storeId}/option-groups/{groupId}", {
          params: {
            path: { storeId, groupId: body.groupId },
            header: version(rev),
          },
          body,
        }),
      ),
    categories: (categories: Model["Category"][], rev: number) =>
      unwrap(
        http.PUT("/v1/stores/{storeId}/categories", {
          params: { path, header: version(rev) },
          body: { categories },
        }),
      ),
    publish: (expectedCatalogVersion: number) =>
      unwrap(
        http.POST("/v1/stores/{storeId}/catalog/publish", {
          params: { path, header: write() },
          body: { expectedCatalogVersion },
        }),
      ),
    layout: () =>
      unwrap(http.GET("/v1/stores/{storeId}/layout-draft", { params })),
    saveLayout: (layout: Model["Layout"], rev: number) =>
      unwrap(
        http.PUT("/v1/stores/{storeId}/layout-draft", {
          params: { path, header: version(rev) },
          body: { layout },
        }),
      ),
    publishLayout: (d: Model["LayoutDraft"], catalogVersion: number) =>
      unwrap(
        http.POST("/v1/stores/{storeId}/layouts/publish", {
          params: { path, header: write() },
          body: {
            draftRevision: d.draftRevision,
            expectedLayoutVersion: d.baseLayoutVersion,
            catalogVersion,
          },
        }),
      ),
    devices: () => unwrap(http.GET("/v1/stores/{storeId}/devices", { params })),
    register: (
      kind: Model["Device"]["kind"],
      label: string,
      place: string,
      terminalId: string,
    ) =>
      unwrap(
        http.POST("/v1/stores/{storeId}/device-codes", {
          params: { path, header: write() },
          body: {
            kind,
            label,
            ...(place ? { place } : {}),
            ...(terminalId ? { terminalId } : {}),
          },
        }),
      ),
    update: (
      id: string,
      body: Partial<
        Pick<Model["Device"], "label" | "paused" | "place" | "terminalId">
      >,
    ) =>
      unwrap(
        http.PATCH("/v1/devices/{deviceId}", { params: device(id), body }),
      ),
    remove: (id: string) =>
      unwrap(http.DELETE("/v1/devices/{deviceId}", { params: device(id) })),
    command: (id: string, orderId?: string) =>
      unwrap(
        http.POST("/v1/devices/{deviceId}/commands", {
          parseAs: "text",
          params: device(id),
          body: orderId ? { type: "REPRINT", orderId } : { type: "RESTART" },
        }),
      ),
    report: (businessDate: string) =>
      unwrap(
        http.GET("/v1/stores/{storeId}/reports/daily", {
          params: { ...params, query: { businessDate } },
        }),
      ),
    orders: (
      status: "ACTIVE" | "PICKED_UP" | "CANCELLED",
      businessDate: string,
    ) =>
      unwrap(
        http.GET("/v1/stores/{storeId}/orders", {
          params: { ...params, query: { status, businessDate } },
        }),
      ),
    order: async (orderId: string) => {
      const order = await unwrap(
        http.GET("/v1/orders/{orderId}", {
          params: { path: { orderId }, header: client },
        }),
      );
      if (order.storeId !== storeId || order.orderId !== orderId)
        throw Error("선택한 매장의 주문을 확인해 주세요.");
      return order;
    },
    refund: (orderId: string, body: RefundBody) =>
      unwrap(
        http.POST("/v1/orders/{orderId}/refunds", {
          params: { path: { orderId }, header: write() },
          body,
        }),
      ),
    cashReturned: (refundId: string) =>
      unwrap(
        http.POST("/v1/refunds/{refundId}/result", {
          params: { path: { refundId }, header: write() },
          body: { result: "CASH_RETURNED" },
        }),
      ),
    unresolved: () =>
      unwrap(http.GET("/v1/stores/{storeId}/payments/unresolved", { params })),
    resolve: async (
      p: Model["PaymentAttempt"],
      outcome: "SUCCEEDED" | "FAILED",
      note: string,
      pin: string,
      terminalTxId: string,
    ) => {
      const { attemptId, orderId } = p;
      const latest = await unwrap(
        http.GET("/v1/stores/{storeId}/payments/unresolved", { params }),
      );
      if (
        !latest.attempts.some(
          (a) =>
            a.attemptId === attemptId &&
            a.orderId === orderId &&
            a.status === "UNKNOWN",
        )
      )
        throw Error("이미 처리됐거나 결제 상태가 바뀌었어요.");
      return unwrap(
        http.POST("/v1/orders/{orderId}/payments/{attemptId}/resolve", {
          params: { path: { orderId, attemptId }, header: write() },
          body: {
            outcome,
            note,
            pin,
            ...(terminalTxId ? { terminalTxId } : {}),
          },
        }),
      );
    },
  };
}
export const useShop = () => session((s) => s.current!);
export function useData<T>(
  key: string,
  fetcher: (a: ReturnType<typeof api>) => Promise<T>,
) {
  const { storeId } = useShop();
  return useQuery({
    queryKey: [storeId, key],
    queryFn: () => fetcher(api(storeId)),
  });
}
export function useSave() {
  const { storeId } = useShop();
  return useMutation({
    mutationFn: (action: (a: ReturnType<typeof api>) => Promise<unknown>) =>
      action(api(storeId)),
    onSettled: () => queries.invalidateQueries({ queryKey: [storeId] }),
  });
}
