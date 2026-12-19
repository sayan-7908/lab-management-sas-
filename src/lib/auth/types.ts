import type { AppRole } from "@/lib/auth/roles";

export interface ShellUser {
  id: string;
  name: string;
  email: string;
  role: AppRole;
}
