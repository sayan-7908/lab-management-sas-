import { apiSuccess, withAuthenticatedApi } from "@/server/api/handler";

export const dynamic = "force-dynamic";

export const GET = withAuthenticatedApi(
  async (_request, { user }) => {
    return apiSuccess({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      phone: user.phone,
      avatarUrl: user.avatarUrl,
      mustChangePassword: user.mustChangePassword,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      student: user.student,
      teacher: user.teacher,
    });
  },
  { allowPasswordChangeRequired: true },
);
