import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import duration from "dayjs/plugin/duration";
import "dayjs/locale/zh-cn";
import { filesize } from "filesize";
dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(duration);
dayjs.locale("zh-cn");
export const formatBytes = (n: number) =>
  filesize(n, { base: 2, standard: "jedec", round: 1 });
export const formatDuration = (n: number) =>
  dayjs
    .duration(Math.max(0, n), "seconds")
    .format(n >= 3600 ? "H:mm:ss" : "m:ss");
export function formatDate(
  value: string | null,
  full = false,
  precision?: string | null,
) {
  if (!value) return "—";
  if (precision === "day") return value.slice(0, 10);
  return dayjs(value)
    .tz("Asia/Shanghai")
    .format(full ? "YYYY-MM-DD HH:mm:ss" : "MM/DD");
}
export const startDate = (date: string) =>
  date ? dayjs.tz(date, "Asia/Shanghai").startOf("day").toISOString() : "";
export const endDate = (date: string) =>
  date
    ? dayjs.tz(date, "Asia/Shanghai").add(1, "day").startOf("day").toISOString()
    : "";
export const dateInput = (date: string | null, exclusive = false) =>
  date
    ? dayjs(date)
        .tz("Asia/Shanghai")
        .subtract(exclusive ? 1 : 0, "day")
        .format("YYYY-MM-DD")
    : "";
