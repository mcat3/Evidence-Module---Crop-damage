/** Small building blocks used by both apps, made from the shadcn/ui components in components/ui. */
"use client";

import { CircleNotch } from "@phosphor-icons/react";
import { cn } from "cn";

import Link from "next/link";
import { useId, type ComponentProps, type ReactNode } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge as UiBadge } from "@/components/ui/badge";
import { Button as UiButton } from "@/components/ui/button";
import { Checkbox as UiCheckbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input as UiInput } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select as UiSelect, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider as UiSlider } from "@/components/ui/slider";
import { Table as UiTable } from "@/components/ui/table";
import { useToast } from "@/lib/notify";

export function Spinner() {
  return <CircleNotch className="size-(--icon-sm) shrink-0 animate-spin" aria-hidden />;
}

interface ButtonLook {
  variant?: "default" | "secondary" | "outline" | "ghost" | "destructive";
  size?: "sm" | "default";
  /** Full width. Long labels wrap. */
  block?: boolean;
  icon?: ReactNode;
}

/** Menu items with smaller text and icons than shadcn's defaults. */
export const MENU_ITEM = "text-xs [&_svg:not([class*='size-'])]:size-(--icon)";

const buttonClass = ({ size = "default", block }: ButtonLook, className?: string) => cn(
  "text-[11px]/[14px] tracking-[0.055px] shadow-none [&_svg:not([class*='size-'])]:size-(--icon)", size === "sm" ? "h-6 px-2.5 has-[>svg]:px-2 gap-1.5" : "h-8 px-3",
  block && "h-auto min-h-8 w-full py-1.5 text-balance whitespace-normal", className,
);

type ButtonProps = ButtonLook & Omit<ComponentProps<"button">, "size"> & {
  /** Shows a spinner. The button keeps focus and is announced as busy, but ignores clicks. */
  loading?: boolean;
};

export function Button({ variant = "default", size, block, icon, loading = false, type = "button", onClick, className,
  children, ...rest }: ButtonProps) {
  return (
    <UiButton {...rest} type={type} variant={variant}
      className={buttonClass({ size, block }, cn(
        variant === "outline" && "border-input",
        "aria-busy:cursor-progress aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:text-primary-ink", className))}
      aria-busy={loading || undefined} aria-disabled={loading || undefined}
      onClick={(e) => {
        if (loading) e.preventDefault();
        else onClick?.(e);
      }}>
      {loading ? <Spinner /> : icon}
      {children}
    </UiButton>
  );
}

export function ButtonLink({ variant = "default", size, block, icon, className, children, ...rest }:
  ButtonLook & ComponentProps<typeof Link>) {
  return (
    <UiButton asChild variant={variant} className={buttonClass({ size, block }, cn(variant === "outline" && "border-input", className))}>
      <Link {...rest}>{icon}{children}</Link>
    </UiButton>
  );
}

export type Tone = "neutral" | "primary" | "success" | "warning" | "danger";

const SOFT: Record<Tone, string> = {
  neutral: "bg-secondary text-muted-foreground",
  primary: "bg-primary-soft text-primary-ink",
  success: "bg-success-soft text-success-ink",
  warning: "bg-warning-soft text-warning-ink",
  danger: "bg-destructive-soft text-destructive-ink",
};
const STRONG: Record<Tone, string> = {
  neutral: "bg-accent text-foreground",
  primary: "bg-primary text-white",
  success: "bg-success text-white",
  warning: "bg-warning text-foreground",
  danger: "bg-destructive text-white",
};

/** Static label. The text must make sense without the colour. */
export function Badge({ tone = "neutral", strong, icon, className, children, ...rest }:
  { tone?: Tone; strong?: boolean; icon?: ReactNode } & ComponentProps<"span">) {
  return (
    <UiBadge {...rest} variant="secondary"
      className={cn("rounded-sm px-1.5 py-0 text-[11px] leading-[18px]", (strong ? STRONG : SOFT)[tone], className)}>
      {icon && <span aria-hidden>{icon}</span>}
      {children}
    </UiBadge>
  );
}

/** Coloured dot that always has a text label, so colour is never the only signal. */
export function StatusDot({ tone, label, title, hideLabel }: {
  tone: Tone; label: string; title?: string;
  /** Shows only the dot. The label is still its accessible name. */
  hideLabel?: boolean;
}) {
  const dot = cn("size-2 shrink-0 rounded-full", tone === "neutral" ? "bg-input" : STRONG[tone]);
  if (hideLabel) return <span role="img" aria-label={label} title={title} className={cn("status inline-block", dot)} />;
  return (
    <span className="status inline-flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground" title={title}>
      <span className={dot} aria-hidden />
      {label}
    </span>
  );
}

const NOTE: Record<Tone, string> = {
  neutral: "bg-muted",
  primary: "border-primary/30 bg-primary-soft",
  success: "border-success/40 bg-success-soft",
  warning: "border-warning bg-warning-soft",
  danger: "border-destructive/40 bg-destructive-soft",
};

/**
 * Something on the page that couldn't load, or a run that failed. The problem is an error toast, not kept in the
 * notifications log; this quiet line stays in its place, with any "Try again", after the toast closes.
 */
export function LoadFailed({ what, error, onRetry }: {
  /** What couldn't load, as a sentence, such as "These results couldn't be loaded." */
  what: string; error?: string | null; onRetry?: () => void;
}) {
  useToast(error ? `${what} ${error}` : what, { action: onRetry && { label: "Try again", run: onRetry } });
  return (
    <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground" data-testid="load-failed">
      <p className="min-w-0 wrap-anywhere">{what}</p>
      {onRetry && <Button variant="outline" size="sm" className="flex-none" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Message box. It has no role by default: pass role="alert" or role="status" if it should be announced. */
export function Note({ tone = "neutral", action, role, className, children, ...rest }:
  { tone?: Tone; action?: ReactNode } & ComponentProps<"div">) {
  return (
    <Alert {...rest} role={role} className={cn("rounded-md px-3 py-2.5", NOTE[tone], className)}>
      <AlertDescription className="flex w-full items-start justify-between gap-3 text-xs text-foreground">
        <div className="grid min-w-0 flex-1 gap-1 wrap-anywhere">{children}</div>
        {action}
      </AlertDescription>
    </Alert>
  );
}

/** A label above a control. `id` is the control's. */
export function Field({ id, label, hideLabel, children }: { id: string; label: string; hideLabel?: boolean; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className={hideLabel ? "sr-only" : "text-xs leading-4"}>{label}</Label>
      {children}
    </div>
  );
}

export function Input({ label, hideLabel, className, ...rest }:
  { label: string; hideLabel?: boolean } & ComponentProps<"input">) {
  const id = useId();
  return (
    <Field id={id} label={label} hideLabel={hideLabel}>
      <UiInput {...rest} id={id} className={cn("h-8 rounded-md bg-background px-2 text-xs shadow-none md:text-xs", className)} />
    </Field>
  );
}

/** Dropdown list. `options` are [value, label] pairs, and no value can be "". */
export function Select<T extends string>({ label, hideLabel, value, options, onChange, disabled, className, "aria-describedby": describedBy }: {
  label: string; hideLabel?: boolean;
  value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void;
  disabled?: boolean; className?: string; "aria-describedby"?: string;
}) {
  const id = useId();
  return (
    <Field id={id} label={label} hideLabel={hideLabel}>
      {/* In a form, Radix can report "" when the options change, which nobody chose. */}
      <UiSelect value={value} disabled={disabled} onValueChange={(next) => { if (next) onChange(next as T); }}>
        <SelectTrigger id={id} size="sm" aria-describedby={describedBy}
          className={cn("w-full min-w-0 bg-background px-2 text-xs shadow-none [&_svg]:size-(--icon-lg)", className)}>
          {/* Given here so it's there from the start. Otherwise it's blank until the options load. */}
          <SelectValue>{options.find(([id]) => id === value)?.[1]}</SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" className="max-h-72">
          {options.map(([id, text]) => (
            <SelectItem key={id} value={id} className="text-xs [&_svg]:size-(--icon)">{text}</SelectItem>
          ))}
        </SelectContent>
      </UiSelect>
    </Field>
  );
}

/** Thinner and paler than shadcn's slider. */
export function Slider({ className, ...rest }: ComponentProps<typeof UiSlider>) {
  return (
    <UiSlider {...rest} className={cn(
      "[&_[data-slot=slider-track]]:h-1! [&_[data-slot=slider-track]]:bg-accent [&_[data-slot=slider-range]]:bg-primary/40",
      "[&_[data-slot=slider-thumb]]:size-3.5 [&_[data-slot=slider-thumb]]:border-primary/60", className)} />
  );
}

export function Checkbox({ checked, onChange, children }: {
  checked: boolean; onChange: (checked: boolean) => void; children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <UiCheckbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)} className="shadow-none [&_svg]:size-(--icon-sm)" />
      <Label htmlFor={id} className="text-xs font-normal">{children}</Label>
    </div>
  );
}

/** Scrolls sideways on narrow screens instead of stretching the page. `label` names the scrollable area. */
export function Table({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-md border" role="region" aria-label={label} tabIndex={0}>
      <UiTable className="text-xs [&_td]:px-3 [&_td]:align-top [&_td]:whitespace-normal [&_th]:h-8 [&_th]:px-3 [&_th]:whitespace-normal">
        {children}
      </UiTable>
    </div>
  );
}

export function Modal({ open, title, actions, onClose, children }: {
  open: boolean; title: string; actions?: ReactNode; onClose: () => void; children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent showCloseButton={false} aria-describedby={undefined}
        className="flex h-[min(80dvh,900px)] flex-col gap-0 p-0 sm:max-w-[980px]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <DialogTitle className="text-sm">{title}</DialogTitle>
          <div className="actions">
            {actions}
            <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4 text-xs" tabIndex={0}>{children}</div>
      </DialogContent>
    </Dialog>
  );
}
