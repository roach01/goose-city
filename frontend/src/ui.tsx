import {
  forwardRef,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type ButtonHTMLAttributes,
} from "react";
import SmartImage from "./SmartImage";
import type { AccountUser } from "./types";
import { Toaster, toast } from "sonner";
import * as Dialog from "@radix-ui/react-dialog";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as SelectPrimitive from "@radix-ui/react-select";
import { m } from "motion/react";
import clsx from "clsx";
import {
  X,
  Check,
  WarningCircle,
  FileText,
  Image as ImageIcon,
  VideoCamera,
  Headphones,
  LinkSimple,
  Note,
  FilePdf,
  File,
  WechatLogo,
  InstagramLogo,
  XLogo,
  YoutubeLogo,
  Globe,
  UploadSimple,
  DotsThree,
  CaretDown,
  Eye,
  EyeSlash,
} from "@phosphor-icons/react";
import type { Kind } from "./types";

const notify = (message: string, error = false) =>
  error
    ? toast.error(message, { duration: 7000 })
    : toast.success(message, { duration: 3500 });
export const useToast = () => notify;

export const PasswordInput = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(function PasswordInput(props, ref) {
  const [visible, setVisible] = useState(false);
  const generatedId = useId();
  const id = props.id || generatedId;
  return (
    <span className="password-field">
      <input
        {...props}
        id={id}
        ref={ref}
        type={visible ? "text" : "password"}
      />
      <button
        type="button"
        className="password-toggle"
        aria-label={visible ? "隐藏密码" : "显示密码"}
        aria-controls={id}
        aria-pressed={visible}
        onClick={() => setVisible((value) => !value)}
      >
        {visible ? <EyeSlash size={18} /> : <Eye size={18} />}
      </button>
    </span>
  );
});

export function Avatar({
  user,
  large = false,
}: {
  user: AccountUser;
  large?: boolean;
}) {
  const name = user.display_name || user.username;
  const fallback = (
    <span className="avatar-initial">{Array.from(name)[0]?.toUpperCase()}</span>
  );
  return (
    <span
      className={`avatar ${large ? "avatar-large" : ""}`}
      aria-label={`${name} 的头像`}
    >
      {user.avatar_url ? (
        <SmartImage
          src={user.avatar_url}
          alt=""
          mode="avatar"
          loading="eager"
          fallback={fallback}
        />
      ) : (
        fallback
      )}
    </span>
  );
}
export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster
        position="bottom-center"
        closeButton
        offset={28}
        icons={{
          success: <Check size={18} />,
          error: <WarningCircle size={18} />,
          close: <X size={13} />,
        }}
        toastOptions={{
          unstyled: true,
          classNames: {
            toast: "app-toast",
            title: "app-toast-title",
            closeButton: "app-toast-close",
            icon: "app-toast-icon",
            actionButton: "app-toast-action",
          },
        }}
      />
    </>
  );
}
export function Button({
  children,
  className = "",
  tone = "default",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: "default" | "primary" | "danger" | "ghost";
}) {
  return (
    <button className={clsx("button", tone, className)} {...props}>
      {children}
    </button>
  );
}
export function Modal({
  open,
  onOpenChange,
  title,
  children,
  wide = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay asChild>
          <m.div
            className="modal-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.16 }}
          />
        </Dialog.Overlay>
        <Dialog.Content asChild>
          <m.div
            className={clsx("modal", { wide })}
            initial={{ x: "-50%", y: "-48%", scale: 0.985, opacity: 0 }}
            animate={{ x: "-50%", y: "-50%", scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 460, damping: 36 }}
          >
            <div className="modal-head">
              <Dialog.Title>{title}</Dialog.Title>
              <Dialog.Close className="icon-button" aria-label="关闭">
                <X size={20} />
              </Dialog.Close>
            </div>
            <Dialog.Description className="sr-only">{title}</Dialog.Description>
            {children}
          </m.div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Hint({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tooltip" sideOffset={7}>
          {label}
          <Tooltip.Arrow className="tooltip-arrow" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
export function Checkbox({
  checked,
  onCheckedChange,
  label,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="checkbox-label">
      <CheckboxPrimitive.Root
        checked={checked}
        onCheckedChange={(v) => onCheckedChange(v === true)}
        className="checkbox-control"
        aria-label={label}
      >
        <CheckboxPrimitive.Indicator>
          <Check size={12} weight="bold" />
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
      <span>{label}</span>
    </label>
  );
}
export function Switch({
  checked,
  onCheckedChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <label className="switch-label">
      <span>{label}</span>
      <SwitchPrimitive.Root
        checked={checked}
        onCheckedChange={onCheckedChange}
        className="switch-control"
        aria-label={label}
        disabled={disabled}
      >
        <SwitchPrimitive.Thumb className="switch-thumb" />
      </SwitchPrimitive.Root>
    </label>
  );
}
export function Select({
  value,
  onValueChange,
  options,
  label,
  className = "",
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: { value: string; label: string }[];
  label: string;
  className?: string;
}) {
  return (
    <SelectPrimitive.Root
      value={`value:${value}`}
      onValueChange={(next) => onValueChange(next.slice(6))}
    >
      <SelectPrimitive.Trigger
        className={clsx("select-trigger", className)}
        aria-label={label}
      >
        <SelectPrimitive.Value />
        <SelectPrimitive.Icon>
          <CaretDown size={15} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          className="select-content"
          position="popper"
          sideOffset={6}
          collisionPadding={12}
        >
          <SelectPrimitive.ScrollUpButton className="select-scroll">
            ⌃
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport>
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={`value:${option.value}`}
                className="select-option"
              >
                <SelectPrimitive.ItemText>
                  {option.label}
                </SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator>
                  <Check size={15} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="select-scroll">
            ⌄
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
export function Menu({
  children,
  label = "更多操作",
}: {
  children: ReactNode;
  label?: string;
}) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button className="icon-button" aria-label={label}>
          <DotsThree size={22} weight="bold" />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content className="dropdown" align="end" sideOffset={6}>
          {children}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
export function MenuItem({
  children,
  onSelect,
  danger = false,
}: {
  children: ReactNode;
  onSelect: () => void;
  danger?: boolean;
}) {
  return (
    <Dropdown.Item
      className={`menu-item ${danger ? "danger" : ""}`}
      onSelect={onSelect}
    >
      {children}
    </Dropdown.Item>
  );
}
export const MenuSeparator = () => (
  <Dropdown.Separator className="menu-separator" />
);
export function KindIcon({ kind, size = 20 }: { kind: Kind; size?: number }) {
  const Icon =
    {
      article: FileText,
      image: ImageIcon,
      video: VideoCamera,
      audio: Headphones,
      link: LinkSimple,
      note: Note,
      pdf: FilePdf,
      document: FileText,
      file: File,
    }[kind] || File;
  return <Icon size={size} />;
}
export function PlatformIcon({
  platform,
  size = 16,
}: {
  platform: string;
  size?: number;
}) {
  const Icon =
    {
      wechat: WechatLogo,
      instagram: InstagramLogo,
      x: XLogo,
      youtube: YoutubeLogo,
      web: Globe,
      upload: UploadSimple,
      note: Note,
    }[platform] || Globe;
  return <Icon size={size} />;
}
export function Logo({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand ${small ? "small" : ""}`}>
      <span className="brand-mark">
        <img src="/brand/goose-mark-v1.webp" alt="" width={36} height={36} />
      </span>
      {!small && <span>鹅城</span>}
    </span>
  );
}
export function ErrorState({
  message,
  retry,
}: {
  message: string;
  retry?: () => void;
}) {
  return (
    <div className="error-state">
      <WarningCircle size={30} />
      <p>{message}</p>
      {retry && <Button onClick={retry}>重试</Button>}
    </div>
  );
}
