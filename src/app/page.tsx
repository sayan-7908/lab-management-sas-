import { redirect } from "next/navigation";
import { ROLE_HOME_PATH } from "@/lib/auth/roles";
import { getCurrentUser } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  redirect(ROLE_HOME_PATH[user.role]);
}
