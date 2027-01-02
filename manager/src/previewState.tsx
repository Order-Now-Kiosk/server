import { createContext, useContext, useState, type ReactNode } from "react";
import { useShop } from "./api";
export type StockRule = { itemId: string; targetKeys: string[] };
function useWorkspace() {
  const shop = useShop();
  const parts = shop.storeLabel.trim().match(/^(.+)\s+([^\s]+점)$/);
  const [profile, setProfile] = useState({
    name: parts?.[1] ?? shop.storeLabel,
    branch: parts?.[2] ?? "",
    address: "",
    detail: "",
    phone: "",
    business: "",
    lat: "",
    lng: "",
  });
  const [sampleKey, setSampleKey] = useState("");
  const [seen, setSeen] = useState<string[]>([]);
  const [restored, setRestored] = useState<Record<string, string>>({});
  const [ended, setEnded] = useState<string[]>([]);
  const [version, setVersion] = useState<number>();
  const [rules, setRules] = useState<StockRule[]>();
  const [events, setEvents] = useState<
    {
      time: string;
      title: string;
      kind: string;
      before: string;
      after: string;
      who: string;
    }[]
  >([]);
  function log(kind: string, title: string, before: string, after: string) {
    setEvents((old) => [
      {
        time: new Date().toISOString(),
        title,
        kind,
        before,
        after,
        who: shop.role === "OWNER" ? "나 · 점주" : "나 · 매니저",
      },
      ...old,
    ]);
  }
  return {
    profile,
    setProfile,
    sampleKey,
    setSampleKey,
    seen,
    setSeen,
    restored,
    setRestored,
    ended,
    setEnded,
    version,
    setVersion,
    rules,
    setRules,
    events,
    log,
  };
}
const Context = createContext<ReturnType<typeof useWorkspace> | null>(null);
export const usePreview = () => useContext(Context)!;
export function PreviewProvider({ children }: { children: ReactNode }) {
  const state = useWorkspace();
  return <Context.Provider value={state}>{children}</Context.Provider>;
}
