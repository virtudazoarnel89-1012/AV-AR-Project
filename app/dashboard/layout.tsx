import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: profile } = user
    ? await supabase.from("profiles").select("full_name, role").eq("id", user.id).single()
    : { data: null };

  const name = profile?.full_name && profile.full_name !== user?.email ? profile.full_name : undefined;

  return (
    <div className="min-h-screen flex">
      <Sidebar />
      <div className="flex-1 min-w-0 md:ml-[230px] print-full">
        <Topbar userEmail={user?.email ?? ""} userName={name} role={profile?.role} />
        <main className="p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
