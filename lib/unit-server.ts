import { cookies } from "next/headers";
import { asUnit, UNIT_COOKIE, type Unit } from "@/lib/business-unit";
import { createClient } from "@/lib/supabase/server";

// The unit chosen on this device (cookie). With no choice yet, the user's default unit from Settings.
export async function getUnit(): Promise<Unit> {
  const store = await cookies();
  const saved = store.get(UNIT_COOKIE)?.value;
  if (saved) return asUnit(saved);
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return asUnit(null);
    const { data } = await supabase.from("profiles").select("default_unit").eq("id", user.id).maybeSingle();
    return asUnit(data?.default_unit);
  } catch { return asUnit(null); }
}
