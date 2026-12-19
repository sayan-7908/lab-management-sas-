import {
  apiSuccess,
  parseJsonBody,
  readJsonBody,
  withAuthenticatedApi,
} from "@/server/api/handler";
import { RateLimitError } from "@/server/api/errors";
import {
  assertJsonContentType,
  assertSameOrigin,
  getClientIp,
  getUserAgent,
} from "@/server/api/request";
import { resetUserPasswordByAdmin } from "@/server/auth/password-service";
import { getRateLimiter } from "@/server/rate-limit";
import { resetPasswordApiSchema } from "@/lib/validations/auth";

export const dynamic = "force-dynamic";

export const POST = withAuthenticatedApi(
  async (request, { user, requestId }) => {
    assertSameOrigin(request);
    assertJsonContentType(request);

    const limit = await getRateLimiter().consume(
      `admin-reset:user:${user.id}`,
      30,
      15 * 60,
    );
    if (!limit.allowed) {
      throw new RateLimitError(
        (limit.resetAt.getTime() - Date.now()) / 1000,
        "Too many password reset requests. Please try again later.",
      );
    }

    const body = await readJsonBody(request);
    const input = parseJsonBody(resetPasswordApiSchema, body);

    const result = await resetUserPasswordByAdmin({
      actorId: user.id,
      targetUserId: input.userId,
      context: {
        ipAddress: getClientIp(request.headers),
        userAgent: getUserAgent(request.headers),
        requestId,
      },
    });

    return apiSuccess(result);
  },
  { roles: ["SUPER_ADMIN"] },
);
