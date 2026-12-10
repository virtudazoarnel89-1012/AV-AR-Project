"use client";

import { createContext, createElement, useCallback, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { UNIT_COOKIE, type Unit } from "@/lib/business-unit";

type Ctx = { unit: Unit; setUnit: (u: Unit) => void };
const UnitContext = createContext<Ctx>({ unit: "Parts", setUnit: () => {} });

// Wraps the dashboard. The starting unit comes from the cookie on the server, so the first
// render is already correct; changing it updates the cookie and refreshes server pages.
export function UnitProvider({ initial, children }: { initial: Unit; children: React.ReactNode }) {
  const [unit, setState] = useState<Unit>(initial);
  const router = useRouter();
  const setUnit = useCallback((u: Unit) => {
    document.cookie = `${UNIT_COOKIE}=${encodeURIComponent(u)}; path=/; max-age=31536000; samesite=lax`;
    setState(u);
    router.refresh();
  }, [router]);
  return createElement(UnitContext.Provider, { value: { unit, setUnit } }, children);
}

export const useUnit = (): Unit => useContext(UnitContext).unit;
export const useSetUnit = () => useContext(UnitContext).setUnit;
