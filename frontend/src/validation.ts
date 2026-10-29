import { z } from "zod";
export const MIN_PASSWORD_LENGTH = 8;
export const loginSchema = z.object({
  username: z.string().trim().min(1, "请输入账号").max(100),
  password: z.string().min(1, "请输入密码").max(1000),
  remember: z.boolean(),
});
export type LoginValues = z.infer<typeof loginSchema>;
export const httpUrlSchema = z.url({
  protocol: /^https?$/,
  error: "请输入完整的 HTTP 或 HTTPS 链接",
});
export const collectionSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "请输入合集名称")
    .max(100, "名称不能超过 100 个字"),
  color: z.enum(["sage", "blue", "rose", "amber", "gray"]),
});
