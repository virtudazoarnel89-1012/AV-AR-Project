import { cookies } from "next/headers";
import { asUnit, UNIT_COOKIE, type Unit } from "@/lib/business-unit";

export async function getUnit(): Promise<Unit> {
  const store = await cookies();
  return asUnit(store.get(UNIT_COOKIE)?.value);
}
