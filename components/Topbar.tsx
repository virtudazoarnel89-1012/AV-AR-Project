"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, ChevronDown, LogOut, UserCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export default function Topbar({ userEmail }: { userEmail: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const supabase = createClient();

  async function logout() {
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const initials = userEmail ? userEmail.slice(0, 2).toUpperCase() : "??";

  return (
    <div className="flex items-center gap-3 px-5 py-3.5 bg-white border-b border-slate-200 sticky top-0 z-20">
      <div className="ml-auto flex items-center gap-2.5">
        <button className="relative w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center">
          <Bell size={15} />
          <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-red-500" />
        </button>
        <div className="relative">
          <button onClick={() => setOpen(!open)} className="flex items-center gap-1.5">
            <div className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center text-xs font-bold">
              {initials}
            </div>
            <ChevronDown size={14} />
          </button>
          {open && (
            <div className="absolute right-0 top-10 bg-white border border-slate-200 rounded-lg w-48 shadow-xl overflow-hidden">
              <div className="p-3 border-b border-slate-100">
                <div className="text-xs text-slate-500">{userEmail}</div>
              </div>
              <a href="/dashboard/settings" className="flex items-center gap-2 px-3 py-2.5 text-xs hover:bg-slate-50">
                <UserCheck size={13} /> Profile
              </a>
              <button onClick={logout} className="w-full flex items-center gap-2 px-3 py-2.5 text-xs text-red-600 hover:bg-slate-50">
                <LogOut size={13} /> Logout
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
