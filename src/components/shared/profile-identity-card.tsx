import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { DetailList } from "@/components/shared/detail-list";
import { StatusBadge } from "@/components/shared/status-badge";
import { ROLE_LABELS, type AppRole } from "@/lib/auth/roles";
import { formatDate, formatDateTime, getInitials } from "@/lib/format";

export interface ProfileIdentity {
  name: string;
  email: string;
  phone: string | null;
  role: AppRole;
  status: string;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export function ProfileIdentityCard({ user }: { user: ProfileIdentity }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Account</CardTitle>
        <CardDescription>
          Your sign-in identity and account status.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex items-center gap-4">
          <Avatar className="size-14">
            <AvatarFallback className="text-base">
              {getInitials(user.name)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-foreground">
              {user.name}
            </p>
            <p className="truncate text-sm text-muted-foreground">{user.email}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{ROLE_LABELS[user.role]}</Badge>
              <StatusBadge status={user.status} />
            </div>
          </div>
        </div>

        <DetailList
          items={[
            { label: "Email", value: user.email },
            { label: "Phone", value: user.phone || "Not provided" },
            { label: "Last sign-in", value: formatDateTime(user.lastLoginAt) },
            { label: "Account created", value: formatDate(user.createdAt) },
          ]}
        />
      </CardContent>
    </Card>
  );
}
