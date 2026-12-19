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
import { changeOwnPassword } from "@/server/auth/password-service";
import { getRateLimiter } from "@/server/rate-limit";
import { changePasswordApiSchema } from "@/lib/validations/auth";

export const dynamic = "force-dynamic";

export const POST = withAuthenticatedApi(
  async (request, { user, requestId }) => {
    assertSameOrigin(request);
    assertJsonContentType(request);

    const limit = await getRateLimiter().consume(
      `password-change:user:${user.id}`,
      5,
      15 * 60,
    );
    if (!limit.allowed) {
      throw new RateLimitError(
        (limit.resetAt.getTime() - Date.now()) / 1000,
        "Too many password change attempts. Please try again later.",
      );
    }

    const body = await readJsonBody(request);
    const input = parseJsonBody(changePasswordApiSchema, body);

    const result = await changeOwnPassword({
      userId: user.id,
      currentPassword: input.currentPassword,
      newPassword: input.newPassword,
      context: {
        ipAddress: getClientIp(request.headers),
        userAgent: getUserAgent(request.headers),
        requestId,
      },
    });

    return apiSuccess(result);
  },
  { allowPasswordChangeRequired: true },
);
