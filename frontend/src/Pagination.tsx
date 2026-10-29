import { useState } from "react";
import { ArrowLeft, ArrowRight } from "@phosphor-icons/react";
import { Button } from "./ui";
import { clampPage, pageFromInput, pageNumbers } from "./page-range";

interface Props {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  label: string;
  disabled?: boolean;
}

export default function Pagination({
  page,
  totalPages,
  onPageChange,
  label,
  disabled = false,
}: Props) {
  const [jump, setJump] = useState("");
  const current = clampPage(page, totalPages);
  const last = Math.max(1, totalPages);
  const go = (next: number) => {
    if (!disabled && next !== current) onPageChange(clampPage(next, last));
  };
  if (last <= 1) return null;
  return (
    <nav
      className="pagination"
      aria-label={`${label}分页`}
      aria-busy={disabled}
    >
      <div className="pagination-pages">
        <Button
          className="pagination-step"
          aria-label={`${label}上一页`}
          disabled={disabled || current === 1}
          onClick={() => go(current - 1)}
        >
          <ArrowLeft size={16} />
          <span>上一页</span>
        </Button>
        {pageNumbers(current, last).map((number) =>
          typeof number === "number" ? (
            <Button
              key={number}
              className="pagination-number"
              aria-label={`${label}第 ${number} 页`}
              aria-current={number === current ? "page" : undefined}
              disabled={disabled}
              onClick={() => go(number)}
            >
              {number}
            </Button>
          ) : (
            <span
              key={number}
              className="pagination-ellipsis"
              aria-hidden="true"
            >
              …
            </span>
          ),
        )}
        <Button
          className="pagination-step"
          aria-label={`${label}下一页`}
          disabled={disabled || current === last}
          onClick={() => go(current + 1)}
        >
          <span>下一页</span>
          <ArrowRight size={16} />
        </Button>
      </div>
      <div className="pagination-jump">
        <span
          className="pagination-status"
          aria-live="polite"
          aria-atomic="true"
        >
          {disabled ? "正在翻页…" : `第 ${current} / ${last} 页`}
        </span>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const target = pageFromInput(jump, last);
            if (target !== null && !disabled) {
              go(target);
              setJump("");
            }
          }}
        >
          <input
            aria-label={`${label}跳转页码`}
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder="页码"
            autoComplete="off"
            value={jump}
            disabled={disabled}
            onChange={(event) => setJump(event.target.value)}
          />
          <Button
            type="submit"
            disabled={disabled || pageFromInput(jump, last) === null}
          >
            前往
          </Button>
        </form>
      </div>
    </nav>
  );
}
