import { z } from "zod";

const emailValueSchema = z.email({ error: "Enter a valid email address" }).max(254);

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(emailValueSchema);

export const passwordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters long")
  .max(128, "Password must be 128 characters or fewer")
  .regex(/[a-z]/, "Include at least one lowercase letter")
  .regex(/[A-Z]/, "Include at least one uppercase letter")
  .regex(/[0-9]/, "Include at least one number")
  .regex(/[^A-Za-z0-9]/, "Include at least one special character");

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(128, "Password is too long"),
});

export const loginFormSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(128, "Password is too long"),
});

export const changePasswordApiSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required").max(128),
    newPassword: passwordSchema,
  })
  .refine((values) => values.currentPassword !== values.newPassword, {
    message: "New password must be different from the current password",
    path: ["newPassword"],
  });

export const changePasswordFormSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required").max(128),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, "Confirm your new password"),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  })
  .refine((values) => values.currentPassword !== values.newPassword, {
    message: "New password must be different from the current password",
    path: ["newPassword"],
  });

export const resetPasswordApiSchema = z.object({
  userId: z.uuid({ error: "A valid user ID is required" }),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ResetPasswordApiInput = z.infer<typeof resetPasswordApiSchema>;
export type ChangePasswordApiInput = z.infer<typeof changePasswordApiSchema>;
export type ChangePasswordFormInput = z.infer<typeof changePasswordFormSchema>;
